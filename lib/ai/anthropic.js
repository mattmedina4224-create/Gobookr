'use strict';

// Server-side Claude client. The API key is read from the environment here and nowhere else;
// it is never sent to the browser or written to logs.
//
// Providers:
//   ANTHROPIC_API_KEY set           → real Claude API calls.
//   AI_PROVIDER=demo (preview only) → deterministic simulated output, clearly labelled in the UI.
//   neither                         → AI is off; callers show a "not switched on yet" state.

const API_URL = 'https://api.anthropic.com/v1/messages';
const DEFAULT_TEXT_MODEL = 'claude-haiku-5-5';
// USD per million tokens for prompts up to 100K tokens (our prompts are far smaller).
// Source: https://platform.claude.com/docs/en/about-claude/pricing (checked 2026-12-03).
const PRICES = { 'claude-haiku-5-5': { input: 0.10, output: 0.50 } };
const DEFAULT_TIMEOUT_MS = 25000;

function apiKey() { return String(process.env.ANTHROPIC_API_KEY || '').trim(); }
function textModel() { return String(process.env.AI_TEXT_MODEL || DEFAULT_TEXT_MODEL).trim(); }

function providerMode() {
  if (apiKey()) return 'live';
  // Demo output is only allowed outside production, so it can never reach real customers.
  if (String(process.env.AI_PROVIDER || '') === 'demo' && process.env.VERCEL_ENV !== 'production') return 'demo';
  return 'off';
}

// Cost in millionths of a dollar, rounded up so tracking never under-counts.
function costMicrousd(model, inputTokens, outputTokens) {
  const price = PRICES[model] || PRICES[DEFAULT_TEXT_MODEL];
  return Math.ceil((Number(inputTokens) || 0) * price.input + (Number(outputTokens) || 0) * price.output);
}

class AiError extends Error {
  constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); }
}

// Calls Claude with a single tool and forces it, so the reply is structured JSON matching `schema`.
async function callTool({ system, prompt, toolName, toolDescription, schema, maxTokens = 1500, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch }) {
  const model = textModel();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  let response;
  try {
    response = await fetchImpl(API_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey(), 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        temperature: 0.2,
        system,
        tools: [{ name: toolName, description: toolDescription, input_schema: schema }],
        tool_choice: { type: 'tool', name: toolName },
        messages: [{ role: 'user', content: prompt }],
      }),
    });
  } catch (err) {
    clearTimeout(timer);
    const latencyMs = Date.now() - started;
    if (err && err.name === 'AbortError') throw new AiError('timeout', 'The AI service took too long to respond.', { model, latencyMs });
    throw new AiError('error', 'The AI service could not be reached.', { model, latencyMs });
  }
  clearTimeout(timer);
  const latencyMs = Date.now() - started;
  let data = null;
  try { data = await response.json(); } catch (_) { data = null; }
  if (!response.ok) {
    const type = data && data.error && data.error.type ? String(data.error.type) : `http_${response.status}`;
    throw new AiError('error', 'The AI service returned an error.', { model, latencyMs, detail: type.slice(0, 80) });
  }
  const usage = (data && data.usage) || {};
  const inputTokens = Number(usage.input_tokens) || 0;
  const outputTokens = Number(usage.output_tokens) || 0;
  const block = data && Array.isArray(data.content) ? data.content.find((c) => c && c.type === 'tool_use' && c.name === toolName) : null;
  const meta = { model, inputTokens, outputTokens, latencyMs, costMicrousd: costMicrousd(model, inputTokens, outputTokens) };
  if (!block || !block.input || typeof block.input !== 'object') throw new AiError('invalid_output', 'The AI reply could not be read.', meta);
  return { output: block.input, ...meta };
}

module.exports = { callTool, providerMode, costMicrousd, textModel, AiError, PRICES, DEFAULT_TEXT_MODEL };
