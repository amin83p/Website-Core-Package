'use strict';

const aiProviderService = require('./ai/aiProviderService');
const schoolAiTokenUsageDataService = require('./schoolAiTokenUsageDataService');
const { formatProviderErrorForUser } = require('./schoolAiProviderErrorService');

function tokenSummary(response = {}) {
  const usage = response?.usage && typeof response.usage === 'object' ? response.usage : {};
  return {
    promptTokenCount: usage.promptTokenCount ?? null,
    completionTokenCount: usage.candidatesTokenCount ?? usage.completionTokenCount ?? null,
    totalTokenCount: usage.totalTokenCount ?? null
  };
}

function normalizeGroundingCitations(response = {}) {
  const fromTop = Array.isArray(response.groundingCitations) ? response.groundingCitations : [];
  if (fromTop.length) return fromTop;
  const fromOutput = response?.outputPayload?.groundingCitations;
  return Array.isArray(fromOutput) ? fromOutput : [];
}

async function sendTextPrompt({
  binding,
  prompt,
  requestingUser,
  systemPrompt,
  requestLabel,
  timeoutMs,
  usageMeta,
  inputPayload,
  accessContext,
  invokeOptions,
  responseMimeType,
  responseSchema
} = {}) {
  if (!binding) throw new Error('AI binding is required.');
  const started = Date.now();
  const traceId = `school-ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const usageExtras = usageMeta && typeof usageMeta === 'object' ? { ...usageMeta } : {};
  const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 60000;
  try {
    const response = await aiProviderService.sendTextPrompt({
      prompt,
      systemPrompt,
      providerId: binding.providerId,
      modelId: binding.modelId,
      credentials: binding.credentials,
      requestLabel: requestLabel || binding.serviceKey,
      timeoutMs: effectiveTimeout,
      invokeOptions,
      responseMimeType,
      responseSchema
    });
    const usage = tokenSummary(response);
    const groundingCitations = normalizeGroundingCitations(response);
    const outputPayload = groundingCitations.length
      ? { groundingCitations }
      : null;
    const usageRecord = await schoolAiTokenUsageDataService.recordCall({
      orgId: binding.orgId,
      userId: binding.userId,
      serviceKey: binding.serviceKey,
      providerRecordId: binding.providerRecordId,
      providerId: binding.providerId,
      modelId: response.modelUsed || binding.modelId,
      status: 'success',
      traceId,
      durationMs: Date.now() - started,
      requestSummary: String(prompt || '').slice(0, 500),
      responseSummary: String(response?.text || '').slice(0, 500),
      usage,
      inputPayload,
      outputPayload,
      accessContext,
      ...usageExtras
    }, requestingUser);
    return {
      ...response,
      traceId,
      usageRecordId: usageRecord?.id || null,
      groundingCitations: normalizeGroundingCitations(response)
    };
  } catch (error) {
    const usageRecord = await schoolAiTokenUsageDataService.recordCall({
      orgId: binding.orgId,
      userId: binding.userId,
      serviceKey: binding.serviceKey,
      providerRecordId: binding.providerRecordId,
      providerId: binding.providerId,
      modelId: binding.modelId,
      status: 'failed',
      errorMessage: error?.message || 'AI request failed',
      traceId,
      durationMs: Date.now() - started,
      requestSummary: String(prompt || '').slice(0, 500),
      inputPayload,
      accessContext,
      ...usageExtras
    }, requestingUser);
    const failed = error instanceof Error ? error : new Error(String(error));
    failed.usageRecordId = usageRecord?.id || null;
    failed.message = formatProviderErrorForUser(failed);
    throw failed;
  }
}

module.exports = {
  sendTextPrompt,
  getAvailableProviders: aiProviderService.getAvailableProviders,
  listAvailableModels: aiProviderService.listAvailableModels,
  getProviderHealth: aiProviderService.getProviderHealth
};