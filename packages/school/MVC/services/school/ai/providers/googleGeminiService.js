const { GoogleGenAI } = require('@google/genai');

const PROVIDER_ID = 'google-gemini';
const PROVIDER_LABEL = 'Google Gemini';
const DEFAULT_TIMEOUT_MS = 60000;
const MODEL_LIST_CACHE_TTL_MS = 5 * 60 * 1000;

const MODEL_PREFERENCE = Object.freeze([
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-2.0-flash',
  'gemini-1.5-pro',
  'gemini-1.5-flash'
]);
const GEMINI_HTTP_RETRY_STATUS_CODES = Object.freeze([408, 429, 500, 502, 503, 504]);
const GEMINI_RESPONSE_SCHEMA_UNSUPPORTED_KEYS = new Set([
  'additionalProperties'
]);

const clientCache = new Map();
let cachedModelRows = null;
let cachedModelRowsAt = 0;
let cachedDefaultModelId = null;

function now() {
  return Date.now();
}

function s(value) {
  return String(value ?? '').trim();
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeModelId(value) {
  return s(value).replace(/^models\//i, '');
}

function firstNonEmpty(values = []) {
  for (const value of values) {
    const normalized = s(value);
    if (normalized) return normalized;
  }
  return '';
}

function resolveApiKey(credentials = {}) {
  return firstNonEmpty([
    credentials.apiKey,
    process.env.IELTS_GEMINI_API_KEY,
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_API_KEY
  ]);
}

function resolveConfiguredModelId() {
  return normalizeModelId(
    firstNonEmpty([
      process.env.IELTS_GEMINI_MODEL_ID,
      process.env.GEMINI_MODEL_ID
    ])
  );
}

function assertApiKey(credentials = {}) {
  const apiKey = resolveApiKey(credentials);
  if (!apiKey) {
    const err = new Error('Gemini API key is missing. Provide credentials.apiKey or configure IELTS_GEMINI_API_KEY / GEMINI_API_KEY.');
    err.code = 'MISSING_API_KEY';
    throw err;
  }
  return apiKey;
}

function getClient(credentials = {}) {
  const apiKey = assertApiKey(credentials);
  if (clientCache.has(apiKey)) return clientCache.get(apiKey);
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: {
      retryOptions: {
        attempts: 5,
        httpStatusCodes: GEMINI_HTTP_RETRY_STATUS_CODES.slice()
      }
    }
  });
  clientCache.set(apiKey, client);
  return client;
}

function getProviderId() {
  return PROVIDER_ID;
}

function getDefaultGenerationConfig() {
  return {
    temperature: 0,
    topP: 1,
    topK: 1,
    candidateCount: 1,
    maxOutputTokens: 8192
  };
}

function buildFallbackModelRows() {
  return MODEL_PREFERENCE.map((id) => ({
    id,
    name: id,
    provider: PROVIDER_ID,
    supportsGenerateContent: true,
    isDefaultCandidate: true
  }));
}

function normalizeModelRow(row = {}) {
  const id = normalizeModelId(row.name || row.id);
  if (!id) return null;

  const supportsGenerateContent = Array.isArray(row.supportedGenerationMethods)
    ? row.supportedGenerationMethods.includes('generateContent')
    : true;

  return {
    id,
    name: s(row.displayName) || id,
    provider: PROVIDER_ID,
    supportsGenerateContent,
    isDefaultCandidate: MODEL_PREFERENCE.includes(id)
  };
}

function sortModelsByPreference(rows = []) {
  return rows.slice().sort((a, b) => {
    const ai = MODEL_PREFERENCE.indexOf(a.id);
    const bi = MODEL_PREFERENCE.indexOf(b.id);
    const aRank = ai === -1 ? Number.MAX_SAFE_INTEGER : ai;
    const bRank = bi === -1 ? Number.MAX_SAFE_INTEGER : bi;
    if (aRank !== bRank) return aRank - bRank;
    return s(a.id).localeCompare(s(b.id));
  });
}

async function fetchModelRows(credentials = {}, options = {}) {
  const forceRefresh = Boolean(options.forceRefresh);
  const useSharedCache = !s(credentials.apiKey);

  if (useSharedCache) {
    const hasFreshCache = cachedModelRows && (now() - cachedModelRowsAt) < MODEL_LIST_CACHE_TTL_MS;
    if (!forceRefresh && hasFreshCache) return cachedModelRows.slice();
  }

  const apiKey = resolveApiKey(credentials);
  if (!apiKey) {
    const fallback = buildFallbackModelRows();
    if (useSharedCache) {
      cachedModelRows = fallback;
      cachedModelRowsAt = now();
    }
    return fallback.slice();
  }

  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1/models?key=${encodeURIComponent(apiKey)}`);
    if (!response.ok) throw new Error(`Model listing failed with status ${response.status}.`);
    const payload = await response.json();
    const normalizedRows = Array.isArray(payload?.models)
      ? payload.models.map(normalizeModelRow).filter(Boolean)
      : [];
    const sorted = sortModelsByPreference(normalizedRows);
    if (sorted.length) {
      if (useSharedCache) {
        cachedModelRows = sorted;
        cachedModelRowsAt = now();
      }
      return sorted.slice();
    }
  } catch (error) {
    const fallback = buildFallbackModelRows();
    if (useSharedCache) {
      cachedModelRows = fallback;
      cachedModelRowsAt = now();
    }
    return fallback.slice();
  }

  const fallback = buildFallbackModelRows();
  if (useSharedCache) {
    cachedModelRows = fallback;
    cachedModelRowsAt = now();
  }
  return fallback.slice();
}

async function listAvailableModels(credentials = {}) {
  return await fetchModelRows(credentials, { forceRefresh: false });
}

async function resolveDefaultModelInternal(preferredModelId = null, credentials = {}, options = {}) {
  const explicit = normalizeModelId(preferredModelId);
  if (explicit) return explicit;

  const forceRefresh = Boolean(options.forceRefresh);
  const ignoreConfigured = Boolean(options.ignoreConfigured);
  const canUseCache = !s(credentials.apiKey);
  if (canUseCache && !forceRefresh && cachedDefaultModelId) return cachedDefaultModelId;

  const configuredModelId = ignoreConfigured ? '' : resolveConfiguredModelId();
  const models = await fetchModelRows(credentials, { forceRefresh });
  const supports = models.filter((row) => row.supportsGenerateContent !== false);
  const availableIds = supports.map((row) => row.id);

  const candidateOrder = [];
  if (configuredModelId) candidateOrder.push(configuredModelId);
  candidateOrder.push(...MODEL_PREFERENCE);
  candidateOrder.push(...availableIds);

  const seen = new Set();
  const firstMatch = candidateOrder.find((candidate) => {
    const id = normalizeModelId(candidate);
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return availableIds.includes(id);
  });

  const resolved = firstMatch
    || configuredModelId
    || normalizeModelId(availableIds[0])
    || MODEL_PREFERENCE[0];

  if (canUseCache) cachedDefaultModelId = resolved;
  return resolved;
}

async function resolveDefaultModel(preferredModelId = null, credentials = {}) {
  return await resolveDefaultModelInternal(preferredModelId, credentials, { forceRefresh: false, ignoreConfigured: false });
}

function normalizeRole(role) {
  const normalized = s(role).toLowerCase();
  if (normalized === 'assistant' || normalized === 'model') return 'assistant';
  if (normalized === 'system') return 'system';
  return 'user';
}

function normalizeMessagePart(part) {
  if (part === undefined || part === null) return null;
  if (typeof part === 'string' || typeof part === 'number' || typeof part === 'boolean') {
    const text = s(part);
    return text ? { text } : null;
  }
  if (!isPlainObject(part)) return null;

  const textValue = s(part.text);
  if (textValue) return { text: textValue };

  const inlineData = isPlainObject(part.inlineData) ? part.inlineData : null;
  const inlineMimeType = s(inlineData?.mimeType);
  const inlineBase64 = s(inlineData?.data);
  if (inlineMimeType && inlineBase64) {
    return {
      inlineData: {
        mimeType: inlineMimeType,
        data: inlineBase64
      }
    };
  }

  const fileData = isPlainObject(part.fileData) ? part.fileData : null;
  const fileMimeType = s(fileData?.mimeType);
  const fileUri = s(fileData?.fileUri);
  if (fileMimeType && fileUri) {
    return {
      fileData: {
        mimeType: fileMimeType,
        fileUri
      }
    };
  }

  return null;
}

function normalizeMessageParts(content) {
  if (Array.isArray(content)) {
    return content.map(normalizeMessagePart).filter(Boolean);
  }
  const single = normalizeMessagePart(content);
  if (single) return [single];
  if (isPlainObject(content)) {
    try {
      const text = JSON.stringify(content, null, 2);
      return text ? [{ text }] : [];
    } catch (_) {
      return [];
    }
  }
  const fallback = s(content);
  return fallback ? [{ text: fallback }] : [];
}

function collectTextFromParts(parts = []) {
  return (Array.isArray(parts) ? parts : [])
    .map((part) => s(part?.text))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function normalizeMessages(messages = []) {
  const list = Array.isArray(messages) ? messages : [];
  if (!list.length) throw new Error('sendMessage requires a non-empty messages array.');

  const normalized = list.map((item) => ({
    role: normalizeRole(item?.role),
    parts: normalizeMessageParts(item?.content)
  })).filter((item) => item.parts.length > 0);
  if (!normalized.length) throw new Error('No usable message content was provided.');

  const systemInstruction = normalized
    .filter((item) => item.role === 'system')
    .map((item) => collectTextFromParts(item.parts))
    .filter(Boolean)
    .join('\n\n')
    .trim();

  const chatMessages = normalized.filter((item) => item.role !== 'system');
  if (!chatMessages.length) throw new Error('At least one user/assistant message is required after system messages.');

  const last = chatMessages[chatMessages.length - 1];
  if (last.role !== 'user') {
    throw new Error('The last non-system message must have role="user".');
  }

  const history = chatMessages.slice(0, -1).map((item) => ({
    role: item.role === 'assistant' ? 'model' : 'user',
    parts: item.parts
  }));

  return {
    systemInstruction: systemInstruction || undefined,
    history,
    lastMessageParts: last.parts,
    normalizedMessages: normalized
  };
}

function toGeminiSystemInstruction(content) {
  const text = s(content);
  if (!text) return undefined;
  return { parts: [{ text }] };
}

function sanitizeGeminiResponseSchema(value) {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(sanitizeGeminiResponseSchema);
  const out = {};
  Object.entries(value).forEach(([key, nested]) => {
    if (GEMINI_RESPONSE_SCHEMA_UNSUPPORTED_KEYS.has(key)) return;
    out[key] = sanitizeGeminiResponseSchema(nested);
  });
  return out;
}

function buildGenerationConfig(options = {}) {
  const base = getDefaultGenerationConfig();
  const provided = options && typeof options === 'object' ? { ...options } : {};
  delete provided.reasoningEffort;
  delete provided.reasoning_effort;
  delete provided.reasoning;
  const config = { ...base, ...provided };

  if (s(options.responseMimeType)) config.responseMimeType = s(options.responseMimeType);
  if (options.responseSchema && typeof options.responseSchema === 'object') {
    config.responseSchema = sanitizeGeminiResponseSchema(options.responseSchema);
  }

  return config;
}

function sanitizeGenerationConfigForMeta(config = {}) {
  const clone = { ...config };
  if (clone.responseSchema) clone.responseSchema = '[provided]';
  return clone;
}

function extractUsage(response) {
  const usage = response?.usageMetadata || null;
  if (!usage || typeof usage !== 'object') return null;
  return {
    promptTokenCount: usage.promptTokenCount ?? null,
    candidatesTokenCount: usage.candidatesTokenCount ?? null,
    totalTokenCount: usage.totalTokenCount ?? null,
    cachedContentTokenCount: usage.cachedContentTokenCount ?? null
  };
}

function extractGroundingCitations(response) {
  const meta = response?.candidates?.[0]?.groundingMetadata
    || response?.groundingMetadata
    || null;
  if (!meta || typeof meta !== 'object') return [];
  const chunks = Array.isArray(meta.groundingChunks) ? meta.groundingChunks : [];
  const support = Array.isArray(meta.groundingSupports) ? meta.groundingSupports : [];
  const fromChunks = chunks.map((chunk) => {
    const web = chunk?.web && typeof chunk.web === 'object' ? chunk.web : {};
    const title = s(web.title || chunk?.title);
    const uri = s(web.uri || web.url || chunk?.uri);
    if (!uri && !title) return null;
    return { title, uri, source: 'google_search' };
  }).filter(Boolean);
  const fromSupport = support.map((row) => {
    const indices = Array.isArray(row?.groundingChunkIndices) ? row.groundingChunkIndices : [];
    const first = Number.isFinite(Number(indices[0])) ? chunks[Number(indices[0])] : null;
    if (!first) return null;
    const web = first?.web && typeof first.web === 'object' ? first.web : {};
    const title = s(web.title || first?.title);
    const uri = s(web.uri || web.url);
    if (!uri && !title) return null;
    return { title, uri, source: 'google_search' };
  }).filter(Boolean);
  const merged = [...fromChunks, ...fromSupport];
  const seen = new Set();
  return merged.filter((row) => {
    const key = `${row.uri}|${row.title}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 20);
}

function shouldUseGeminiGrounding(options = {}) {
  const invokeOptions = options?.invokeOptions && typeof options.invokeOptions === 'object'
    ? options.invokeOptions
    : {};
  return invokeOptions.useGeminiGrounding === true
    || String(invokeOptions.grounding || '').toLowerCase() === 'google_search';
}

function isModelNotFoundError(error) {
  const text = s(error?.message).toLowerCase();
  return text.includes('404') || text.includes('model not found') || text.includes('not found');
}

function withTimeout(promise, timeoutMs, label) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const timeoutError = new Error(`Gemini request timed out after ${timeoutMs}ms${label ? ` (${label})` : ''}.`);
      timeoutError.code = 'AI_TIMEOUT';
      reject(timeoutError);
    }, timeoutMs);

    promise.then((value) => {
      clearTimeout(timer);
      resolve(value);
    }).catch((error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function buildNoCacheHeaders(options = {}) {
  if (!options?.disableCache) return null;
  return {
    'Cache-Control': 'no-store, max-age=0',
    Pragma: 'no-cache'
  };
}

function buildRequestMeta({
  requestLabel,
  timeoutMs,
  generationConfig,
  normalizedPayload,
  retriedFromModel,
  disableCache
}) {
  return {
    providerId: PROVIDER_ID,
    providerLabel: PROVIDER_LABEL,
    requestLabel: s(requestLabel) || null,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : null,
    messageCount: Array.isArray(normalizedPayload?.normalizedMessages) ? normalizedPayload.normalizedMessages.length : 0,
    historyCount: Array.isArray(normalizedPayload?.history) ? normalizedPayload.history.length : 0,
    hasSystemInstruction: Boolean(normalizedPayload?.systemInstruction),
    generationConfig: sanitizeGenerationConfigForMeta(generationConfig),
    retriedFromModel: retriedFromModel || null,
    disableCache: Boolean(disableCache),
    timestamp: new Date().toISOString()
  };
}

async function sendMessage(messages, options = {}) {
  const credentials = options?.credentials || {};
  const explicitModelId = normalizeModelId(options?.modelId);
  const modelWasExplicitlyForced = Boolean(explicitModelId);
  const generationConfig = buildGenerationConfig({
    ...(options?.generationConfig || {}),
    responseMimeType: options?.responseMimeType,
    responseSchema: options?.responseSchema
  });
  const disableCache = Boolean(options?.disableCache);
  const timeoutMs = Number(options?.timeoutMs || DEFAULT_TIMEOUT_MS);
  const normalizedPayload = normalizeMessages(messages);
  const requestHeaders = buildNoCacheHeaders({ disableCache });

  let modelToUse = await resolveDefaultModelInternal(explicitModelId, credentials, {
    forceRefresh: disableCache,
    ignoreConfigured: false
  });

  const executeRequest = async (activeModelId, retriedFromModel = null) => {
    const client = getClient(credentials);
    const chatConfig = { ...generationConfig };
    if (normalizedPayload.systemInstruction) {
      chatConfig.systemInstruction = toGeminiSystemInstruction(normalizedPayload.systemInstruction);
    }
    if (shouldUseGeminiGrounding(options)) {
      chatConfig.tools = [{ googleSearch: {} }];
    }
    if (requestHeaders) {
      chatConfig.httpOptions = { headers: requestHeaders };
    }

    const chat = client.chats.create({
      model: activeModelId,
      history: normalizedPayload.history,
      config: chatConfig
    });

    const sendConfig = {};
    const sendHttpOptions = {};
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      sendHttpOptions.timeout = timeoutMs;
    }
    if (requestHeaders) {
      sendHttpOptions.headers = requestHeaders;
    }
    if (Object.keys(sendHttpOptions).length) {
      sendConfig.httpOptions = sendHttpOptions;
    }
    if (options?.abortSignal) {
      sendConfig.abortSignal = options.abortSignal;
    }

    const run = async () => {
      try {
        return await chat.sendMessage({
          message: normalizedPayload.lastMessageParts,
          config: Object.keys(sendConfig).length ? sendConfig : undefined
        });
      } catch (error) {
        const isAbort =
          String(error?.name || '').toLowerCase() === 'aborterror' ||
          String(error?.message || '').toLowerCase().includes('aborted');
        if (isAbort) {
          const abortErr = new Error('Gemini request aborted by caller.');
          abortErr.name = 'AbortError';
          abortErr.code = 'RUN_CANCELLED';
          throw abortErr;
        }
        throw error;
      }
    };

    const response = await withTimeout(run(), timeoutMs, s(options?.requestLabel));
    const textValue = response?.text;
    const text = typeof textValue === 'string'
      ? textValue
      : (typeof textValue === 'function' ? String(textValue.call(response) || '') : '');
    return {
      provider: PROVIDER_ID,
      modelUsed: activeModelId,
      text: String(text || ''),
      raw: response,
      usage: extractUsage(response),
      groundingCitations: extractGroundingCitations(response),
      requestMeta: buildRequestMeta({
        requestLabel: options?.requestLabel,
        timeoutMs,
        generationConfig,
        normalizedPayload,
        retriedFromModel,
        disableCache
      })
    };
  };

  try {
    return await executeRequest(modelToUse, null);
  } catch (error) {
    if (isModelNotFoundError(error)) {
      if (modelWasExplicitlyForced) {
        const explicitError = new Error(`Gemini model "${explicitModelId}" was not found. Choose a valid model ID or leave modelId empty to auto-resolve.`);
        explicitError.code = 'INVALID_MODEL';
        throw explicitError;
      }

      const retriedModel = await resolveDefaultModelInternal(null, credentials, {
        forceRefresh: true,
        ignoreConfigured: true
      });

      if (retriedModel && retriedModel !== modelToUse) {
        if (!s(credentials.apiKey) && !disableCache) cachedDefaultModelId = retriedModel;
        return await executeRequest(retriedModel, modelToUse);
      }

      const invalidError = new Error(`Gemini default model "${modelToUse}" is unavailable and no alternative model could be resolved.`);
      invalidError.code = 'INVALID_MODEL';
      throw invalidError;
    }

    throw error;
  }
}

function healthCheck(options = {}) {
  const credentials = options?.credentials || {};
  const apiKey = resolveApiKey(credentials);
  return {
    provider: PROVIDER_ID,
    status: apiKey ? 'ready' : 'missing_api_key',
    hasApiKey: Boolean(apiKey),
    configuredModelId: resolveConfiguredModelId() || null,
    cachedDefaultModelId: cachedDefaultModelId || null,
    cache: {
      modelListCached: Boolean(cachedModelRows),
      modelListAgeMs: cachedModelRowsAt ? Math.max(0, now() - cachedModelRowsAt) : null
    },
    checkedAt: new Date().toISOString()
  };
}

module.exports = {
  getProviderId,
  getDefaultGenerationConfig,
  listAvailableModels,
  resolveDefaultModel,
  normalizeMessages,
  sendMessage,
  healthCheck
};
