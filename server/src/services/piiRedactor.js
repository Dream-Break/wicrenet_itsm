const { queryOne, execute, parseJson, nowIso } = require('../db');

const RE_SECRET = /\b(?:sk-[a-zA-Z0-9_\-]{8,}|Bearer\s+[a-zA-Z0-9._\-]{12,})/gi;
const RE_ID_CARD = /\b[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]\b/g;
const RE_EMAIL = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g;
const RE_PHONE = /\b1[3-9]\d{9}\b/g;

function getPiiConfig() {
  const row = queryOne("SELECT value_json FROM system_settings WHERE setting_key = 'ai.pii_redaction'");
  return parseJson(row?.value_json, {
    enabled: true,
    maskPhone: true,
    maskEmail: true,
    maskIdCard: true,
    maskSecret: true,
  });
}

function redactText(input, cfgOverride = null) {
  const cfg = cfgOverride || getPiiConfig();
  if (!cfg.enabled || typeof input !== 'string' || !input) {
    return { redacted: input, count: 0, mappings: [], lookup: {} };
  }
  let out = input;
  const mappings = [];
  const lookup = {};
  const counters = {};

  const applyRule = (re, category) => {
    out = out.replace(re, (match) => {
      counters[category] = (counters[category] || 0) + 1;
      const token = `[${category}_${counters[category]}]`;
      lookup[token] = match;
      const preview = match.length >= 6 ? `${match.slice(0, 2)}***${match.slice(-2)}` : '***';
      mappings.push({ token, category, preview });
      return token;
    });
  };

  if (cfg.maskSecret !== false) applyRule(RE_SECRET, 'SECRET');
  if (cfg.maskIdCard !== false) applyRule(RE_ID_CARD, 'ID_CARD');
  if (cfg.maskEmail !== false) applyRule(RE_EMAIL, 'EMAIL');
  if (cfg.maskPhone !== false) applyRule(RE_PHONE, 'PHONE');

  return { redacted: out, count: mappings.length, mappings, lookup };
}

function redactMessages(messages, cfgOverride = null) {
  const cfg = cfgOverride || getPiiConfig();
  if (!cfg.enabled || !Array.isArray(messages)) {
    return { messages, totalRedacted: 0, lookup: {} };
  }
  let totalRedacted = 0;
  const combinedLookup = {};
  const out = messages.map((m) => {
    if (typeof m?.content !== 'string') return m;
    const res = redactText(m.content, cfg);
    totalRedacted += res.count;
    Object.assign(combinedLookup, res.lookup);
    return { ...m, content: res.redacted };
  });
  return { messages: out, totalRedacted, lookup: combinedLookup };
}

function restoreText(text, lookup) {
  if (typeof text !== 'string' || !lookup) return text;
  let out = text;
  for (const [tok, raw] of Object.entries(lookup)) {
    out = out.split(tok).join(raw);
  }
  return out;
}

function logAiUsage({
  feature = 'ai_sandbox',
  modelName = '',
  modelId = '',
  promptTokens = 0,
  completionTokens = 0,
  totalTokens = 0,
  piiRedactedCount = 0,
  latencyMs = 0,
  status = 'ok',
  actorName = '系统',
  tenantId = 'default',
}) {
  try {
    execute(
      `INSERT INTO ai_usage_logs (
        tenant_id, feature, model_name, model_id, prompt_tokens, completion_tokens,
        total_tokens, pii_redacted_count, latency_ms, status, actor_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      tenantId,
      feature,
      modelName,
      modelId,
      Number(promptTokens || 0),
      Number(completionTokens || 0),
      Number(totalTokens || (Number(promptTokens || 0) + Number(completionTokens || 0))),
      Number(piiRedactedCount || 0),
      Number(latencyMs || 0),
      status,
      actorName,
      nowIso()
    );
  } catch (err) {
    console.error('[ai_usage_logs] insert error:', err.message);
  }
}

module.exports = {
  getPiiConfig,
  redactText,
  redactMessages,
  restoreText,
  logAiUsage,
};
