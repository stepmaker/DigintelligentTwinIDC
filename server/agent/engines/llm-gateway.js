/**
 * LLM 分发网关（P1 AI Agent 运行时）
 *
 * 提供商链：Ollama（默认） → OpenAI 兼容端点（回退）
 * 两个都不可用时抛出 AGT-LLM-UNAVAILABLE，供上层摘要/查询走模板降级。
 *
 * 统一返回：{ text, tokensIn, tokensOut, latencyMs, model, provider, degraded }
 */
const crypto = require('node:crypto');
const { createLogger } = require('../../logger');

const logger = createLogger({ module: 'agent.llm' });

const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL || 'http://localhost:11434';
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'qwen2.5-coder:3b';

const OPENAI_BASE_URL = process.env.OPENAI_BASE_URL || '';
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';

const PROVIDERS = Object.freeze([
  { key: 'ollama', name: 'Ollama', enabled: true },
  { key: 'openai', name: 'OpenAI-Compat', enabled: Boolean(OPENAI_BASE_URL && OPENAI_API_KEY) },
]);

let activeModelOverride = null;

function getActiveModel() {
  if (activeModelOverride) return activeModelOverride;
  const primary = PROVIDERS[0];
  return {
    name: OLLAMA_MODEL,
    provider: primary.key,
    level: 'local',
    tts_est: 30, // 字符/秒粗估
  };
}

function parseJsonSafe(text) {
  try {
    return JSON.parse(text);
  } catch (_e) {
    return null;
  }
}

async function callOllama(payload) {
  const { prompt, system, model, maxTokens, temperature } = payload;
  const startedAt = Date.now();
  const url = `${OLLAMA_BASE_URL}/api/generate`;
  const body = {
    model: model || OLLAMA_MODEL,
    prompt,
    system: system || '',
    stream: false,
    options: {
      num_predict: maxTokens || 512,
      temperature: temperature !== undefined ? temperature : 0.3,
    },
  };
  const controller = new AbortController();
  const timeoutMs = Number(process.env.LLM_TIMEOUT_MS) || 60000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!response.ok) {
      throw new Error(`Ollama HTTP ${response.status}`);
    }
    const data = parseJsonSafe(await response.text());
    if (!data) throw new Error('Ollama 返回非 JSON');
    return {
      text: data.response || '',
      tokensIn: data.prompt_eval_count || 0,
      tokensOut: data.eval_count || 0,
      latencyMs: Date.now() - startedAt,
      model: data.model || body.model,
      provider: 'ollama',
      degraded: false,
    };
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

async function callOpenAI(payload) {
  const { prompt, system, model, maxTokens, temperature } = payload;
  if (!OPENAI_BASE_URL || !OPENAI_API_KEY) {
    throw new Error('OpenAI 兼容端点未配置');
  }
  const startedAt = Date.now();
  const url = `${OPENAI_BASE_URL.replace(/\/+$/, '')}/v1/chat/completions`;
  const body = {
    model: model || process.env.OPENAI_MODEL || 'gpt-4o-mini',
    messages: [
      { role: 'system', content: system || '' },
      { role: 'user', content: prompt },
    ],
    max_tokens: maxTokens || 512,
    temperature: temperature !== undefined ? temperature : 0.3,
    stream: false,
  };
  const controller = new AbortController();
  const timeoutMs = Number(process.env.LLM_TIMEOUT_MS) || 60000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Authorization: `Bearer ${OPENAI_API_KEY}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!response.ok) {
      throw new Error(`OpenAI-Compat HTTP ${response.status}`);
    }
    const data = parseJsonSafe(await response.text());
    if (!data) throw new Error('OpenAI-Compat 返回非 JSON');
    const content = (data.choices && data.choices[0] && data.choices[0].message)
      ? data.choices[0].message.content
      : '';
    return {
      text: content || '',
      tokensIn: (data.usage && data.usage.prompt_tokens) || 0,
      tokensOut: (data.usage && data.usage.completion_tokens) || 0,
      latencyMs: Date.now() - startedAt,
      model: data.model || body.model,
      provider: 'openai',
      degraded: false,
    };
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

async function callLLM(payload) {
  const errors = [];
  try {
    return await callOllama(payload);
  } catch (err) {
    errors.push({ provider: 'ollama', message: err.message });
    logger.warn('Ollama 调用失败，尝试 OpenAI 回退', { error: err.message });
  }
  if (PROVIDERS[1].enabled) {
    try {
      return await callOpenAI(payload);
    } catch (err) {
      errors.push({ provider: 'openai', message: err.message });
      logger.warn('OpenAI 回退也失败', { error: err.message });
    }
  }
  const err = new Error('全部 LLM 提供商不可用');
  err.code = 'AGT-LLM-UNAVAILABLE';
  err.fallback_template = true;
  err.details = errors;
  throw err;
}

async function callLLMStream(payload) {
  const { prompt, system, model, onChunk } = payload;
  if (typeof onChunk !== 'function') {
    throw new Error('onChunk 必须为函数');
  }
  const errors = [];
  // Ollama 优先流式
  try {
    const url = `${OLLAMA_BASE_URL}/api/generate`;
    const body = {
      model: model || OLLAMA_MODEL,
      prompt,
      system: system || '',
      stream: true,
      options: { temperature: 0.3 },
    };
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok || !response.body) {
      throw new Error(`Ollama 流式 HTTP ${response.status}`);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const json = parseJsonSafe(trimmed);
        if (json && typeof json.response === 'string') {
          onChunk(json.response);
          fullText += json.response;
        }
      }
    }
    return { text: fullText, provider: 'ollama' };
  } catch (err) {
    errors.push({ provider: 'ollama', message: err.message });
    logger.warn('Ollama 流式失败，回退到非流式');
  }
  // 回退：走非流式 callLLM
  const result = await callLLM(payload);
  onChunk(result.text);
  return { text: result.text, provider: result.provider };
}

async function testLLM() {
  const errors = [];
  // Ollama 健康探测
  try {
    const response = await fetch(`${OLLAMA_BASE_URL}/api/tags`);
    if (response.ok) {
      return { ok: true, provider: 'ollama', url: OLLAMA_BASE_URL };
    }
  } catch (err) {
    errors.push({ provider: 'ollama', message: err.message });
  }
  if (PROVIDERS[1].enabled) {
    try {
      const response = await fetch(
        `${OPENAI_BASE_URL.replace(/\/+$/, '')}/v1/models`,
        { headers: { Authorization: `Bearer ${OPENAI_API_KEY}` } },
      );
      if (response.ok) {
        return { ok: true, provider: 'openai', url: OPENAI_BASE_URL };
      }
    } catch (err) {
      errors.push({ provider: 'openai', message: err.message });
    }
  }
  return { ok: false, errors };
}

/** 供 A2/A3 生成 digest 使用的 sha1 切片 */
function sha1Short(input) {
  return crypto.createHash('sha1').update(String(input)).digest('hex').slice(0, 16);
}

module.exports = {
  callLLM,
  callLLMStream,
  testLLM,
  getActiveModel,
  sha1Short,
  PROVIDERS,
  // 测试用：允许在模块内覆盖活跃模型
  _setActiveModel: (m) => { activeModelOverride = m; },
};
