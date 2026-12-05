const express = require('express');
const { queryAll, queryOne, execute, parseJson, nowIso } = require('../db');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { getActiveLlmModel, callChatWithTools } = require('../services/llmClient');

const router = express.Router();
router.use(requireAuth, requirePermission('report:read'));

function runStructuredReport({ data_source = 'incidents', group_by = 'priority', metric = 'count', date_range_days = 30 }, tenantId = 'default') {
  const cutoffIso = date_range_days > 0 ? new Date(Date.now() - Number(date_range_days) * 86400000).toISOString() : '1970-01-01T00:00:00.000Z';
  let rawRows = [];

  if (data_source === 'incidents') {
    rawRows = queryAll(
      `SELECT i.*, c.name AS category_name, sg.name AS support_group_name, a.full_name AS assignee_name
       FROM incidents i
       LEFT JOIN categories c ON c.id = i.category_id
       LEFT JOIN support_groups sg ON sg.id = i.support_group_id
       LEFT JOIN users a ON a.id = i.assignee_id
       WHERE i.tenant_id = ? AND i.created_at >= ?`,
      tenantId,
      cutoffIso
    ).map((r) => ({ ...r, custom_fields: parseJson(r.custom_fields_json, {}) }));
  } else if (data_source === 'service_requests') {
    rawRows = queryAll(
      `SELECT sr.*, o.name AS offering_name, sg.name AS support_group_name, u.full_name AS requester_name
       FROM service_requests sr
       LEFT JOIN service_offerings o ON o.id = sr.offering_id
       LEFT JOIN support_groups sg ON sg.id = sr.support_group_id
       LEFT JOIN users u ON u.id = sr.requester_id
       WHERE sr.tenant_id = ? AND sr.created_at >= ?`,
      tenantId,
      cutoffIso
    ).map((r) => ({ ...r, custom_fields: parseJson(r.custom_fields_json, {}), sla_resolution_breached: r.sla_breached }));
  } else if (data_source === 'tasks') {
    rawRows = queryAll(
      `SELECT t.*, sg.name AS support_group_name, a.full_name AS assignee_name
       FROM tasks t
       LEFT JOIN support_groups sg ON sg.id = t.support_group_id
       LEFT JOIN users a ON a.id = t.assignee_id
       WHERE t.tenant_id = ? AND t.created_at >= ?`,
      tenantId,
      cutoffIso
    );
  } else if (data_source === 'approvals') {
    rawRows = queryAll(
      `SELECT a.*, u.full_name AS approver_name
       FROM approvals a
       LEFT JOIN users u ON u.id = a.approver_id
       WHERE a.tenant_id = ? AND a.created_at >= ?`,
      tenantId,
      cutoffIso
    );
  }

  const buckets = new Map();
  for (const row of rawRows) {
    let keyVal = '未填写';
    if (group_by.startsWith('custom_fields.')) {
      const ck = group_by.slice('custom_fields.'.length);
      keyVal = row.custom_fields?.[ck] || '未填写';
    } else if (group_by === 'created_date') {
      keyVal = String(row.created_at || '').slice(0, 10) || '未知';
    } else {
      keyVal = row[group_by] || '未分配/未知';
    }
    const label = String(keyVal);
    const cur = buckets.get(label) || { label, count: 0, breached: 0, resolved: 0, durationSum: 0, durationCnt: 0, csatSum: 0, csatCnt: 0 };
    cur.count += 1;
    if (row.sla_resolution_breached === 1 || row.sla_breached === 1) cur.breached += 1;
    if (['resolved', 'closed', 'fulfilled', 'completed', 'approved'].includes(row.status)) cur.resolved += 1;
    const endTime = row.resolved_at || row.fulfilled_at || row.completed_at || row.decided_at;
    if (endTime && row.created_at) {
      cur.durationSum += Math.max(0, (new Date(endTime).getTime() - new Date(row.created_at).getTime()) / 3600000);
      cur.durationCnt += 1;
    }
    if (row.csat_score) {
      cur.csatSum += Number(row.csat_score);
      cur.csatCnt += 1;
    }
    buckets.set(label, cur);
  }

  const rows = [...buckets.values()].map((b) => {
    const slaRate = b.count > 0 ? Math.round(((b.count - b.breached) / b.count) * 100) : 100;
    const avgHours = b.durationCnt > 0 ? Number((b.durationSum / b.durationCnt).toFixed(1)) : 0;
    const csatAvg = b.csatCnt > 0 ? Number((b.csatSum / b.csatCnt).toFixed(1)) : 0;
    const value =
      metric === 'breached' ? b.breached :
      metric === 'sla_rate' ? slaRate :
      metric === 'avg_hours' ? avgHours :
      metric === 'csat' ? csatAvg :
      b.count;
    return { label: b.label, count: b.count, resolved: b.resolved, breached: b.breached, slaRate, avgHours, csatAvg, value };
  }).sort((a, b) => b.value - a.value);

  return { total: rawRows.length, rows };
}

router.get('/custom', (req, res) => {
  const tenantId = req.user.tenant_id || 'default';
  const defs = queryAll(
    `SELECT * FROM custom_reports WHERE tenant_id = ? AND (visibility = 'shared' OR created_by = ?) ORDER BY created_at DESC`,
    tenantId,
    req.user.id
  );
  const reports = defs.map((def) => ({
    ...def,
    result: runStructuredReport(def, tenantId),
  }));
  res.json({ reports });
});

router.post('/run', (req, res) => {
  const result = runStructuredReport(req.body || {}, req.user.tenant_id || 'default');
  res.json(result);
});

router.post('/custom', (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (!name) return res.status(400).json({ error: '请输入报表名称' });
  const r = execute(
    `INSERT INTO custom_reports (tenant_id, name, description, visibility, data_source, group_by, metric, chart_type, date_range_days, filters_json, created_by, created_by_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    req.user.tenant_id || 'default',
    name,
    String(b.description || ''),
    b.visibility === 'private' ? 'private' : 'shared',
    String(b.data_source || 'incidents'),
    String(b.group_by || 'priority'),
    String(b.metric || 'count'),
    String(b.chart_type || 'bar'),
    Number(b.date_range_days || 30),
    JSON.stringify(b.filters || []),
    req.user.id,
    req.user.full_name,
    nowIso()
  );
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.delete('/custom/:id', (req, res) => {
  const row = queryOne('SELECT * FROM custom_reports WHERE id = ?', Number(req.params.id));
  if (!row) return res.status(404).json({ error: '报表不存在' });
  if (Number(row.created_by) !== Number(req.user.id) && req.user.role_code !== 'admin') {
    return res.status(403).json({ error: '无权删除该报表' });
  }
  execute('DELETE FROM custom_reports WHERE id = ?', row.id);
  res.json({ ok: true });
});

router.post('/ai-draft', async (req, res) => {
  const prompt = String(req.body?.prompt || '').trim();
  if (!prompt) return res.status(400).json({ error: '请输入想要统计的报表需求' });

  const tenantId = req.user.tenant_id || 'default';
  const llm = getActiveLlmModel(null, tenantId);
  if (llm && llm.isConfigured) {
    try {
      const sys = `你是 ITSM 报表配置生成器。将自然语言转为纯 JSON（无 markdown）：
{"name":"报表名","description":"简述","data_source":"incidents|service_requests|tasks|approvals","group_by":"priority|status|support_group_name|category_name|assignee_name|offering_name|approver_name|created_date|custom_fields.affected_system","metric":"count|breached|sla_rate|avg_hours|csat","chart_type":"bar|donut|table|kpi","date_range_days":30}`;
      const { message } = await callChatWithTools({
        model: llm,
        messages: [{ role: 'system', content: sys }, { role: 'user', content: prompt }],
        temperature: 0,
      });
      const raw = String(message.content || '').replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      const draft = JSON.parse(raw);
      return res.json({ engine: llm.name, draft, preview: runStructuredReport(draft, tenantId) });
    } catch {}
  }

  // Deterministic Chinese NLP report generator
  const data_source = /服务请求|目录|申请/.test(prompt) ? 'service_requests' : /任务/.test(prompt) ? 'tasks' : /审批/.test(prompt) ? 'approvals' : 'incidents';
  const group_by =
    /业务系统|受影响系统|系统/.test(prompt) ? 'custom_fields.affected_system' :
    /支持组|团队|组/.test(prompt) ? 'support_group_name' :
    /分类/.test(prompt) ? 'category_name' :
    /服务项|目录/.test(prompt) ? 'offering_name' :
    /处理人|工程师|个人/.test(prompt) ? 'assignee_name' :
    /审批人/.test(prompt) ? 'approver_name' :
    /状态/.test(prompt) ? 'status' :
    /天|日期|趋势/.test(prompt) ? 'created_date' : 'priority';
  const metric =
    /达成率|合规率/.test(prompt) ? 'sla_rate' :
    /违约|超期/.test(prompt) ? 'breached' :
    /耗时|时长|MTTR/i.test(prompt) ? 'avg_hours' :
    /满意|CSAT/i.test(prompt) ? 'csat' : 'count';
  const chart_type =
    /表格|明细|对比表/.test(prompt) ? 'table' :
    /环|饼|占比/.test(prompt) ? 'donut' :
    /卡片|指标/.test(prompt) ? 'kpi' : 'bar';
  const dayM = prompt.match(/(\d+)\s*天/);
  const date_range_days = dayM ? Number(dayM[1]) : 30;

  const draft = {
    name: prompt.slice(0, 22),
    description: prompt,
    data_source,
    group_by,
    metric,
    chart_type,
    date_range_days,
  };
  res.json({ engine: 'smart_report', draft, preview: runStructuredReport(draft, tenantId) });
});

module.exports = router;
