/**
 * Minimal Google Gemini API adapter (browser + Node test compatible).
 * Supports Gemini 4 Neon / Hydrogen / Helium / Carbon and legacy Gemini models,
 * both new `AQ.` Auth keys and legacy `AIza` keys, JSON Schema structured outputs,
 * optional PDF inlineData, and timeout/abort control.
 */
(function (root, factory) {
  const api = factory();
  if (root) root.GeminiClient = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
  const DEFAULT_MODEL = 'gemini-4-neon';
  const DEFAULT_TIMEOUT_MS = 90000;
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
    const opts = options || {};
    const model = String(opts.model || '').trim() || DEFAULT_MODEL;
    const apiKey = String(opts.apiKey || '').trim();
    const parts = [{ text: String(opts.userPrompt || '') }];

    if (opts.inlineData && opts.inlineData.mimeType && opts.inlineData.data) {
      parts.push({
        inlineData: {
          mimeType: opts.inlineData.mimeType,
          data: opts.inlineData.data
        }
      });
    }

    const generationConfig = isGemini4Model(model)
      ? {
          maxOutputTokens: Math.max(opts.maxTokens || 0, 8192),
          thinkingConfig: { thinkingLevel: opts.thinkingLevel || 'low' }
        }
      : {
          temperature: 0.7,
          maxOutputTokens: Math.max(opts.maxTokens || 0, 2048)
        };

    if (opts.responseMimeType) {
      generationConfig.responseMimeType = opts.responseMimeType;
    }
    if (opts.responseSchema && typeof opts.responseSchema === 'object') {
      generationConfig.responseSchema = opts.responseSchema;
      if (!generationConfig.responseMimeType) {
        generationConfig.responseMimeType = 'application/json';
      }
    }

    const body = {
      contents: [{ role: 'user', parts }],
      generationConfig
    };

    if (opts.systemPrompt) {
      body.systemInstruction = { parts: [{ text: String(opts.systemPrompt) }] };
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

  async function generateContent(options) {
    const opts = options || {};
    const req = buildGenerateRequest(opts);
    const fetchImpl = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchImpl) {
      throw new Error('当前运行环境不支持 fetch 请求');
    }

    const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : DEFAULT_TIMEOUT_MS;
    const externalSignal = opts.signal || null;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false;
    let timer = null;

    const onExternalAbort = () => {
      if (controller && !controller.signal.aborted) {
        controller.abort();
      }
    };

    if (controller) {
      if (externalSignal) {
        if (externalSignal.aborted) {
          const err = new Error('已取消生成');
          err.name = 'AbortError';
          err.isAborted = true;
          throw err;
        }
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
      timer = setTimeout(() => {
        timedOut = true;
        if (!controller.signal.aborted) {
          controller.abort();
        }
      }, timeoutMs);
    }

    let response;
    try {
      response = await fetchImpl(req.url, {
        method: req.method,
        headers: req.headers,
        body: JSON.stringify(req.body),
        signal: controller ? controller.signal : undefined
      });
    } catch (networkErr) {
      if (timedOut) {
        throw new Error(`请求超时（超过 ${Math.round(timeoutMs / 1000)} 秒），请检查网络代理或切换更快模型`);
      }
      if ((externalSignal && externalSignal.aborted) || (networkErr && networkErr.name === 'AbortError')) {
        const err = new Error('已取消生成');
        err.name = 'AbortError';
        err.isAborted = true;
        throw err;
      }
      throw new Error('无法连接到 generativelanguage.googleapis.com，请检查代理与网络');
    } finally {
      if (timer) clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }

    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(describeError(response.status, data));
    }
    if (!data) {
      throw new Error('Gemini 接口返回的不是有效 JSON');
    }

    return extractText(data);
  }

  return {
    BASE_URL,
    DEFAULT_MODEL,
    DEFAULT_TIMEOUT_MS,
    MODELS,
    VALID_KEY_PREFIXES,
    validateApiKey,
    isGemini4Model,
    buildGenerateRequest,
    extractText,
    describeError,
    generateContent
  };
});
