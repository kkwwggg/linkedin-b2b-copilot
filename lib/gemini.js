/**
 * Minimal Google Gemini API adapter (browser + Node test compatible).
 * Supports Gemini 4 Neon / Hydrogen / Helium / Carbon and legacy Gemini models,
 * both new `AQ.` Auth keys and legacy `AIza` keys, and optional PDF inlineData.
 */
(function (root, factory) {
  const api = factory();
  if (root) root.GeminiClient = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
  const DEFAULT_MODEL = 'gemini-4-neon';
  const MODELS = [
    'gemini-4-neon',
    'gemini-4-hydrogen',
    'gemini-helium',
    'gemini-4-carbon',
    'gemini-2.5-flash'
  ];
  const VALID_KEY_PREFIXES = ['AQ.', 'AIza'];

  function validateApiKey(apiKey) {
    const key = String(apiKey || '').trim();
    if (!key) {
      return { valid: false, message: '请先在「资料与设置」中填写 Google Gemini API Key' };
    }
    if (!VALID_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) {
      return {
        valid: false,
        message: 'API Key 格式异常，Google AI Studio 密钥应以 "AQ." 或 "AIza" 开头'
      };
    }
    return { valid: true, key };
  }

  function isGemini4Model(model) {
    return /^gemini-(4-|helium)/i.test(String(model || '').trim());
  }

  function buildGenerateRequest(options) {
    const model = String(options.model || '').trim() || DEFAULT_MODEL;
    const apiKey = String(options.apiKey || '').trim();
    const parts = [{ text: String(options.userPrompt || '') }];

    if (options.inlineData && options.inlineData.mimeType && options.inlineData.data) {
      parts.push({
        inlineData: {
          mimeType: options.inlineData.mimeType,
          data: options.inlineData.data
        }
      });
    }

    const generationConfig = isGemini4Model(model)
      ? {
          maxOutputTokens: Math.max(options.maxTokens || 0, 8192),
          thinkingConfig: { thinkingLevel: options.thinkingLevel || 'low' }
        }
      : {
          temperature: 0.7,
          maxOutputTokens: Math.max(options.maxTokens || 0, 2048)
        };

    const body = {
      contents: [{ role: 'user', parts }],
      generationConfig
    };

    if (options.systemPrompt) {
      body.systemInstruction = { parts: [{ text: String(options.systemPrompt) }] };
    }

    return {
      url: `${BASE_URL}/models/${encodeURIComponent(model)}:generateContent`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body
    };
  }

  function extractText(data) {
    const candidate = data && data.candidates && data.candidates[0];
    const parts = candidate && candidate.content && candidate.content.parts;
    if (Array.isArray(parts)) {
      const text = parts
        .filter((part) => part && !part.thought)
        .map((part) => part.text || '')
        .join('')
        .trim();
      if (text) return text;
    }

    if (candidate && candidate.finishReason === 'MAX_TOKENS') {
      throw new Error('模型输出被截断，请减少上传文档字数或重试');
    }

    const apiError = data && data.error && data.error.message;
    throw new Error(apiError || '模型返回了空内容');
  }

  function describeError(status, data) {
    const detail = data && data.error && data.error.message ? `（${data.error.message}）` : '';
    if (status === 400) return `请求参数被拒绝，请检查模型名称是否正确${detail}`;
    if (status === 401) return `API Key 认证失败，请核对密钥是否复制完整${detail}`;
    if (status === 403) return `权限不足或未开通付费层（gemini-4-neon 需付费层，免费 Key 请改用 gemini-4-hydrogen）${detail}`;
    if (status === 404) return `找不到该模型，请检查模型名称${detail}`;
    if (status === 429) return `超出配额或触发限速，请稍后再试或检查计费状态${detail}`;
    return `Gemini 接口返回 HTTP ${status}${detail}`;
  }

  return {
    BASE_URL,
    DEFAULT_MODEL,
    MODELS,
    VALID_KEY_PREFIXES,
    validateApiKey,
    isGemini4Model,
    buildGenerateRequest,
    extractText,
    describeError
  };
});
