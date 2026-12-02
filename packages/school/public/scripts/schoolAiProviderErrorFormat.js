(function (global) {
  'use strict';

  function s(value, max) {
    const text = String(value ?? '').trim();
    if (!text) return '';
    const limit = Number.isFinite(max) && max > 0 ? max : 4000;
    return text.length > limit ? `${text.slice(0, limit)}…` : text;
  }

  function tryParseJsonObject(text) {
    const raw = s(text, 20000);
    if (!raw.startsWith('{')) return null;
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function extractNestedApiError(errorLike) {
    if (!errorLike || typeof errorLike !== 'object') return null;
    if (errorLike.error && typeof errorLike.error === 'object') return errorLike.error;
    return errorLike;
  }

  function resolveStatusCode(nested, fallback) {
    const code = nested.code ?? nested.statusCode ?? nested.status;
    if (Number.isFinite(Number(code))) return Number(code);
    const fb = s(fallback).toLowerCase();
    if (fb === 'unavailable') return 503;
    return null;
  }

  function isTemporaryCapacityIssue(nested, messageText) {
    const code = resolveStatusCode(nested || {}, nested?.status);
    const text = s(messageText, 2000).toLowerCase();
    return (
      code === 503
      || code === 429
      || s(nested?.status).toLowerCase() === 'unavailable'
      || text.includes('high demand')
      || text.includes('try again later')
      || text.includes('resource exhausted')
      || text.includes('overloaded')
    );
  }

  function capacityGuidance() {
    return [
      'This is usually temporary on Google\'s side.',
      'Wait a minute and run the test again.',
      'If it keeps happening, assign Gemini 2.5 Flash (instead of Pro) under AI Assist → Service assignments.',
      'Wisdom of the Day with search grounding uses more capacity; Flash is often enough for sandbox tests.'
    ].join(' ');
  }

  function formatProviderErrorForUser(error) {
    let message = '';
    let nested = null;

    if (error instanceof Error) {
      message = s(error.message);
      if (error.error && typeof error.error === 'object') {
        nested = extractNestedApiError(error);
      }
    } else if (typeof error === 'string') {
      message = s(error);
    } else if (error && typeof error === 'object') {
      nested = extractNestedApiError(error);
      message = s(nested?.message || error.message);
    }

    if (!nested) {
      const parsed = tryParseJsonObject(message);
      if (parsed) {
        nested = extractNestedApiError(parsed);
        if (nested?.message) message = s(nested.message);
      }
    }

    if (!message && nested?.message) {
      message = s(nested.message);
    }

    if (!message) {
      return 'The AI provider request failed. Check your provider key, model assignment, and try again.';
    }

    if (isTemporaryCapacityIssue(nested || {}, message)) {
      const lead = message.endsWith('.') ? message : `${message}.`;
      return `${lead}\n\n${capacityGuidance()}`;
    }

    const code = resolveStatusCode(nested || {}, nested?.status);
    if (code === 401 || code === 403) {
      return `${message} Verify the API key under AI Assist → Providers.`;
    }
    if (code === 404 || /model not found/i.test(message)) {
      return `${message} Pick a valid model under AI Assist → Service assignments.`;
    }

    return message;
  }

  global.SchoolAiAssistErrorFormat = {
    format: formatProviderErrorForUser
  };
}(typeof window !== 'undefined' ? window : globalThis));