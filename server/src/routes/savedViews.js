const express = require('express');
const { queryAll, queryOne, execute, parseJson, nowIso } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { getActiveLlmModel, callChatWithTools } = require('../services/llmClient');

const router = express.Router();
router.use(requireAuth);

router.get('/', (req, res) => {
  const tenantId = req.user.tenant_id || 'default';
  const entityType = String(req.query.entity_type || 'incident');
  const rows = queryAll(
    `SELECT * FROM saved_views
     WHERE tenant_id = ? AND entity_type = ? AND (visibility = 'shared' OR created_by = ?)
     ORDER BY visibility DESC, created_at DESC`,
    tenantId,
    entityType,
    req.user.id
  ).map((r) => ({
    ...r,
    conditions: parseJson(r.conditions_json, []),
  }));
  res.json({ views: rows });
});

router.post('/', (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) return res.status(400).json({ error: '请输入视图名称' });
  const entityType = b.entity_type === 'service_request' ? 'service_request' : 'incident';
  const visibility = b.visibility === 'shared' ? 'shared' : 'private';
  const baseView = String(b.base_view || 'all');
  const conditions = Array.isArray(b.conditions) ? b.conditions : [];
  const ts = nowIso();
  const r = execute(
    `INSERT INTO saved_views (tenant_id, entity_type, name, visibility, base_view, conditions_json, created_by, created_by_name, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    req.user.tenant_id || 'default',
    entityType,
    name,
    visibility,
    baseView,
    JSON.stringify(conditions),
    req.user.id,
    req.user.full_name,
    ts,
    ts
  );
  const created = queryOne('SELECT * FROM saved_views WHERE id = ?', Number(r.lastInsertRowid));
  res.status(201).json({ view: { ...created, conditions } });
});

router.patch('/:id', (req, res) => {
  const id = Number(req.params.id);
  const row = queryOne('SELECT * FROM saved_views WHERE id = ?', id);
  if (!row) return res.status(404).json({ error: '视图不存在' });
  if (Number(row.created_by) !== Number(req.user.id) && req.user.role_code !== 'admin') {
    return res.status(403).json({ error: '仅创建人或管理员可修改该视图' });
  }
  const b = req.body || {};
  execute(
    `UPDATE saved_views SET name = ?, visibility = ?, base_view = ?, conditions_json = ?, updated_at = ? WHERE id = ?`,
    b.name ? String(b.name).trim() : row.name,
    b.visibility === 'shared' ? 'shared' : b.visibility === 'private' ? 'private' : row.visibility,
    b.base_view !== undefined ? String(b.base_view) : row.base_view,
    Array.isArray(b.conditions) ? JSON.stringify(b.conditions) : row.conditions_json,
    nowIso(),
    id
  );
  const updated = queryOne('SELECT * FROM saved_views WHERE id = ?', id);
  res.json({ view: { ...updated, conditions: parseJson(updated.conditions_json, []) } });
});

router.delete('/:id', (req, res) => {
  const id = Number(req.params.id);
  const row = queryOne('SELECT * FROM saved_views WHERE id = ?', id);
  if (!row) return res.status(404).json({ error: '视图不存在' });
  if (Number(row.created_by) !== Number(req.user.id) && req.user.role_code !== 'admin') {
    return res.status(403).json({ error: '仅创建人或管理员可删除该视图' });
  }
  execute('DELETE FROM saved_views WHERE id = ?', id);
  res.json({ ok: true });
});

/**
 * Translates natural language query into structured filter conditions.
 * Uses configured real LLM when available, otherwise fast deterministic Chinese parser.
 */
router.post('/parse-nl', async (req, res) => {
  const { query = '', entity_type = 'incident' } = req.body || {};
  const text = String(query || '').trim();
  if (!text) return res.status(400).json({ error: '请输入筛选描述' });

  const tenantId = req.user.tenant_id || 'default';
  const supportGroups = queryAll('SELECT id, code, name FROM support_groups WHERE tenant_id = ?', tenantId);
  const users = queryAll('SELECT id, username, full_name FROM users WHERE tenant_id = ?', tenantId);
  const categories = queryAll('SELECT id, code, name FROM categories WHERE tenant_id = ?', tenantId);

  // Try real LLM if configured
  const llmModel = getActiveLlmModel(null, tenantId);
  if (llmModel && llmModel.isConfigured) {
    try {
      const prompt = `你是 ITSM 筛选条件解析器。把用户自然语言转为 JSON：{"conditions":[{"field":"...","op":"...","value":"..."}],"summary":"..."}。
可用字段(${entity_type}):
- status (op: eq/neq/in; values for incident: new,assigned,in_progress,pending,resolved,closed,cancelled; for service_request: submitted,pending_approval,approved,rejected,in_fulfillment,fulfilled,closed)
- priority (op: eq/in; values: P1,P2,P3,P4)
- support_group_id (op: eq; 可选: ${supportGroups.map((g) => `${g.id}=${g.name}`).join(', ')})
- assignee_id (op: eq/is_null; 可选: ${users.map((u) => `${u.id}=${u.full_name}`).join(', ')})
- category_id (op: eq; 可选: ${categories.map((c) => `${c.id}=${c.name}`).join(', ')})
- sla_breached (op: eq; value: "1")
- is_major (op: eq; value: "1")
- created_within_days (op: lte; value: 天数数字字符串如 "7")
- title (op: contains; value: 关键词)
只输出纯 JSON，不要任何解释文字。用户输入：${text}`;
      const { message } = await callChatWithTools({
        model: llmModel,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0,
      });
      const raw = String(message.content || '').replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.conditions)) {
        return res.json({ engine: llmModel.name, conditions: parsed.conditions, summary: parsed.summary || 'AI 已解析筛选条件' });
      }
    } catch {}
  }

  // Deterministic Chinese NLP fallback (instant, zero latency)
  const conditions = [];
  const prios = [];
  if (/P1|紧急/i.test(text)) prios.push('P1');
  if (/P2|高优|高优先级/i.test(text)) prios.push('P2');
  if (/P3|中优/i.test(text)) prios.push('P3');
  if (/P4|低优/i.test(text)) prios.push('P4');
  if (prios.length === 1) conditions.push({ field: 'priority', op: 'eq', value: prios[0] });
  else if (prios.length > 1) conditions.push({ field: 'priority', op: 'in', value: prios.join(',') });

  if (entity_type === 'incident') {
    if (/未关闭|活跃|未完/i.test(text)) conditions.push({ field: 'status', op: 'neq', value: 'closed' });
    else if (/挂起|等待/i.test(text)) conditions.push({ field: 'status', op: 'eq', value: 'pending' });
    else if (/已解决/i.test(text)) conditions.push({ field: 'status', op: 'eq', value: 'resolved' });
    else if (/处理中/i.test(text)) conditions.push({ field: 'status', op: 'eq', value: 'in_progress' });
    else if (/新建|待受理/i.test(text)) conditions.push({ field: 'status', op: 'eq', value: 'new' });
  } else {
    if (/审批中|待审批/i.test(text)) conditions.push({ field: 'status', op: 'eq', value: 'pending_approval' });
    else if (/履行中|办理中/i.test(text)) conditions.push({ field: 'status', op: 'eq', value: 'in_fulfillment' });
    else if (/已交付|已完成/i.test(text)) conditions.push({ field: 'status', op: 'eq', value: 'fulfilled' });
    else if (/驳回/i.test(text)) conditions.push({ field: 'status', op: 'eq', value: 'rejected' });
  }

  if (/未认领|未指派|无人/i.test(text)) {
    conditions.push({ field: 'assignee_id', op: 'is_null', value: '1' });
  }
  if (/违约|超期|超时|SLA/i.test(text)) {
    conditions.push({ field: 'sla_breached', op: 'eq', value: '1' });
  }
  if (/重大|major/i.test(text)) {
    conditions.push({ field: 'is_major', op: 'eq', value: '1' });
  }

  const dayMatch = text.match(/近\s*(\d+)\s*天|最近\s*(\d+)\s*天|(\d+)\s*天内/);
  if (dayMatch) {
    const days = dayMatch[1] || dayMatch[2] || dayMatch[3];
    conditions.push({ field: 'created_within_days', op: 'lte', value: String(days) });
  } else if (/今天|今日/.test(text)) {
    conditions.push({ field: 'created_within_days', op: 'lte', value: '1' });
  }

  for (const g of supportGroups) {
    const short = g.name.replace(/支持组|运维组|组/g, '');
    if (text.includes(g.name) || (short.length >= 2 && text.includes(short))) {
      conditions.push({ field: 'support_group_id', op: 'eq', value: String(g.id) });
      break;
    }
  }
  for (const u of users) {
    if (text.includes(u.full_name)) {
      conditions.push({ field: 'assignee_id', op: 'eq', value: String(u.id) });
      break;
    }
  }
  if (conditions.length === 0) {
    conditions.push({ field: 'title', op: 'contains', value: text });
  }

  res.json({ engine: 'smart_parser', conditions, summary: `已自动解析出 ${conditions.length} 条筛选条件` });
});

module.exports = router;
