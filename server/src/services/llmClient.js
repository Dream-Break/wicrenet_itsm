const { queryOne } = require('../db');
const { decryptText } = require('../utils/crypto');
const { redactMessages, restoreText, logAiUsage } = require('./piiRedactor');

function getActiveLlmModel(modelId = null, tenantId = 'default') {
  const row = modelId
    ? queryOne('SELECT * FROM llm_models WHERE id = ? AND enabled = 1', Number(modelId))
    : queryOne(
        'SELECT * FROM llm_models WHERE tenant_id = ? AND enabled = 1 ORDER BY is_default DESC, id ASC LIMIT 1',
        tenantId
      );
  if (!row) return null;
  const apiKey = decryptText(row.api_key_enc);
  return {
    ...row,
    apiKey,
    isConfigured: Boolean(apiKey && row.base_url && row.model_id),
  };
}

async function callChatWithTools({
  model,
  messages,
  tools = [],
  temperature = 0.2,
  feature = 'ai_sandbox',
  actorName = '系统',
}) {
  const t0 = Date.now();
  const { messages: safeMessages, totalRedacted, lookup } = redactMessages(messages);

  const url = `${model.base_url.replace(/\/+$/, '')}/chat/completions`;
  const payload = {
    model: model.model_id,
    messages: safeMessages,
    max_tokens: Number(model.max_tokens || 8192),
    temperature,
  };
  if (Array.isArray(tools) && tools.length > 0) {
    payload.tools = tools;
    payload.tool_choice = 'auto';
  }
  if (model.reasoning_effort) {
    payload.reasoning_effort = model.reasoning_effort;
    delete payload.temperature;
  }

  let resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${model.apiKey}`,
    },
    body: JSON.stringify(payload),
  });

  if (resp.status === 400) {
    const errText = await resp.text();
    let retried = false;
    if (payload.reasoning_effort && /reasoning|unknown|extra/i.test(errText)) {
      delete payload.reasoning_effort;
      retried = true;
    }
    if (/max_tokens/i.test(errText) && payload.max_tokens > 4096) {
      payload.max_tokens = 4096;
      retried = true;
    }
    if (retried) {
      resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${model.apiKey}`,
        },
        body: JSON.stringify(payload),
      });
    } else {
      logAiUsage({
        feature, modelName: model.name, modelId: model.model_id,
        piiRedactedCount: totalRedacted, latencyMs: Date.now() - t0, status: 'error', actorName,
      });
      throw new Error(`LLM HTTP 400: ${errText.slice(0, 300)}`);
    }
  }

  if (!resp.ok) {
    const txt = await resp.text();
    logAiUsage({
      feature, modelName: model.name, modelId: model.model_id,
      piiRedactedCount: totalRedacted, latencyMs: Date.now() - t0, status: 'error', actorName,
    });
    throw new Error(`LLM HTTP ${resp.status}: ${txt.slice(0, 300)}`);
  }

  const data = await resp.json();
  const choice = data?.choices?.[0];
  if (!choice?.message) {
    throw new Error('LLM 未返回有效 message');
  }

  const msg = { ...choice.message };
  if (typeof msg.content === 'string' && totalRedacted > 0) {
    msg.content = restoreText(msg.content, lookup);
  }

  const usage = data.usage || {};
  logAiUsage({
    feature,
    modelName: model.name,
    modelId: model.model_id,
    promptTokens: usage.prompt_tokens || 0,
    completionTokens: usage.completion_tokens || 0,
    totalTokens: usage.total_tokens || 0,
    piiRedactedCount: totalRedacted,
    latencyMs: Date.now() - t0,
    status: 'ok',
    actorName,
  });

  return {
    message: msg,
    usage: data.usage || null,
    piiRedactedCount: totalRedacted,
  };
}

module.exports = {
  getActiveLlmModel,
  callChatWithTools,
};
