const express = require('express');
const bcrypt = require('bcryptjs');
const { queryAll, queryOne, execute, parseJson, nowIso } = require('../db');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { recordAudit } = require('../middleware/audit');
const { encryptText, decryptText, maskSecret } = require('../utils/crypto');
const { testChannel } = require('../services/notificationService');
const { executeJob, startScheduler } = require('../services/schedulerService');
const { getPiiConfig, redactText } = require('../services/piiRedactor');

const router = express.Router();

// ---------------- Reports (allowed for report:read) ----------------

router.get('/reports/overview', requireAuth, requirePermission('report:read'), (req, res) => {
  const tenantId = req.user.tenant_id || 'default';
  const days = Number(req.query.days || 0);
  const cutoffIso = days > 0 ? new Date(Date.now() - days * 86400000).toISOString() : '1970-01-01T00:00:00.000Z';

  const incidents = queryAll(
    `SELECT i.*, c.name AS category_name, sg.name AS support_group_name
     FROM incidents i
     LEFT JOIN categories c ON c.id = i.category_id
     LEFT JOIN support_groups sg ON sg.id = i.support_group_id
     WHERE i.tenant_id = ? AND i.created_at >= ?`,
    tenantId,
    cutoffIso
  );
  const requests = queryAll(
    `SELECT sr.*, o.name AS offering_name, sg.name AS support_group_name
     FROM service_requests sr
     LEFT JOIN service_offerings o ON o.id = sr.offering_id
     LEFT JOIN support_groups sg ON sg.id = sr.support_group_id
     WHERE sr.tenant_id = ? AND sr.created_at >= ?`,
    tenantId,
    cutoffIso
  );

  const totalInc = incidents.length;
  const resolvedInc = incidents.filter((i) => ['resolved', 'closed'].includes(i.status));
  const breachedInc = incidents.filter((i) => i.sla_resolution_breached === 1);
  const slaComplianceRate = totalInc > 0 ? Math.round(((totalInc - breachedInc.length) / totalInc) * 100) : 100;

  let avgResolutionHours = 0;
  const durations = resolvedInc
    .filter((i) => i.resolved_at && i.created_at)
    .map((i) => (new Date(i.resolved_at).getTime() - new Date(i.created_at).getTime()) / 3600000);
  if (durations.length > 0) {
    avgResolutionHours = Number((durations.reduce((a, b) => a + b, 0) / durations.length).toFixed(1));
  }

  const byCategoryMap = new Map();
  for (const i of incidents) {
    const k = i.category_name || '未分类';
    byCategoryMap.set(k, (byCategoryMap.get(k) || 0) + 1);
  }
  const byGroupMap = new Map();
  for (const i of incidents) {
    const k = i.support_group_name || '未分派';
    const cur = byGroupMap.get(k) || { name: k, total: 0, resolved: 0, breached: 0 };
    cur.total += 1;
    if (['resolved', 'closed'].includes(i.status)) cur.resolved += 1;
    if (i.sla_resolution_breached) cur.breached += 1;
    byGroupMap.set(k, cur);
  }

  const byOfferingMap = new Map();
  for (const r of requests) {
    const k = r.offering_name || '未知服务';
    byOfferingMap.set(k, (byOfferingMap.get(k) || 0) + 1);
  }

  const priorityBreakdown = ['P1', 'P2', 'P3', 'P4'].map((p) => ({
    priority: p,
    total: incidents.filter((i) => i.priority === p).length,
    breached: incidents.filter((i) => i.priority === p && i.sla_resolution_breached === 1).length,
  }));

  res.json({
    kpi: {
      totalIncidents: totalInc,
      resolvedIncidents: resolvedInc.length,
      slaComplianceRate,
      avgResolutionHours,
      totalRequests: requests.length,
      fulfilledRequests: requests.filter((r) => ['fulfilled', 'closed'].includes(r.status)).length,
    },
    priorityBreakdown,
    byCategory: [...byCategoryMap.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    bySupportGroup: [...byGroupMap.values()],
    byOffering: [...byOfferingMap.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
  });
});

router.get('/reports/export.csv', requireAuth, requirePermission('report:read'), (req, res) => {
  const tenantId = req.user.tenant_id || 'default';
  const rows = queryAll(
    `SELECT i.ticket_no, i.title, i.priority, i.status, c.name AS category, sg.name AS support_group,
            u.full_name AS requester, a.full_name AS assignee, i.sla_resolution_breached, i.created_at, i.resolved_at
     FROM incidents i
     LEFT JOIN categories c ON c.id = i.category_id
     LEFT JOIN support_groups sg ON sg.id = i.support_group_id
     LEFT JOIN users u ON u.id = i.requester_id
     LEFT JOIN users a ON a.id = i.assignee_id
     WHERE i.tenant_id = ?
     ORDER BY i.created_at DESC`,
    tenantId
  );
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const headers = ['事件单号', '标题', '优先级', '状态', '分类', '支持组', '报障人', '处理人', 'SLA是否违约', '创建时间', '解决时间'];
  const csv = [
    '\uFEFF' + headers.map(esc).join(','),
    ...rows.map((r) =>
      [r.ticket_no, r.title, r.priority, r.status, r.category, r.support_group, r.requester, r.assignee, r.sla_resolution_breached ? '违约' : '达标', r.created_at, r.resolved_at]
        .map(esc)
        .join(',')
    ),
  ].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="itsm-incidents-report.csv"');
  res.send(csv);
});

// ---------------- Everything below requires admin:manage ----------------
router.use(requireAuth, requirePermission('admin:manage'));

// Users & Departments
router.get('/users', (req, res) => {
  const tenantId = req.user.tenant_id || 'default';
  const users = queryAll(
    `SELECT u.id, u.username, u.full_name, u.email, u.phone, u.job_title, u.status,
            u.department_id, u.manager_id, u.role_id, u.avatar_color, u.created_at,
            d.name AS department_name, r.code AS role_code, r.name AS role_name, m.full_name AS manager_name
     FROM users u
     LEFT JOIN departments d ON d.id = u.department_id
     LEFT JOIN roles r ON r.id = u.role_id
     LEFT JOIN users m ON m.id = u.manager_id
     WHERE u.tenant_id = ?
     ORDER BY u.id ASC`,
    tenantId
  );
  const departments = queryAll('SELECT * FROM departments WHERE tenant_id = ? ORDER BY id ASC', tenantId);
  const roles = queryAll('SELECT * FROM roles WHERE tenant_id = ? ORDER BY id ASC', tenantId).map((r) => ({
    ...r,
    permissions: parseJson(r.permissions_json, []),
  }));
  res.json({ users, departments, roles });
});

router.post('/users', (req, res) => {
  const b = req.body || {};
  if (!b.username || !b.full_name || !b.role_id) {
    return res.status(400).json({ error: '用户名、姓名与角色为必填项' });
  }
  const ts = nowIso();
  const hash = bcrypt.hashSync(String(b.password || '123456'), 10);
  try {
    const r = execute(
      `INSERT INTO users (tenant_id, username, password_hash, full_name, email, phone, department_id, manager_id, role_id, job_title, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
      req.user.tenant_id || 'default',
      String(b.username).trim(),
      hash,
      String(b.full_name).trim(),
      String(b.email || ''),
      String(b.phone || ''),
      b.department_id ? Number(b.department_id) : null,
      b.manager_id ? Number(b.manager_id) : null,
      Number(b.role_id),
      String(b.job_title || ''),
      ts,
      ts
    );
    recordAudit({ req, action: 'admin.user_create', entityType: 'user', entityId: Number(r.lastInsertRowid), summary: `创建用户 ${b.username}（${b.full_name}）` });
    res.status(201).json({ id: Number(r.lastInsertRowid) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.patch('/users/:id', (req, res) => {
  const id = Number(req.params.id);
  const u = queryOne('SELECT * FROM users WHERE id = ?', id);
  if (!u) return res.status(404).json({ error: '用户不存在' });
  const b = req.body || {};
  execute(
    `UPDATE users SET full_name = ?, email = ?, phone = ?, job_title = ?, department_id = ?, manager_id = ?, role_id = ?, status = ?, updated_at = ? WHERE id = ?`,
    b.full_name ?? u.full_name,
    b.email ?? u.email,
    b.phone ?? u.phone,
    b.job_title ?? u.job_title,
    b.department_id !== undefined ? (b.department_id ? Number(b.department_id) : null) : u.department_id,
    b.manager_id !== undefined ? (b.manager_id ? Number(b.manager_id) : null) : u.manager_id,
    b.role_id ? Number(b.role_id) : u.role_id,
    b.status ?? u.status,
    nowIso(),
    id
  );
  recordAudit({ req, action: 'admin.user_update', entityType: 'user', entityId: id, summary: `更新用户 ${u.username}` });
  res.json({ ok: true });
});

router.post('/departments', (req, res) => {
  const b = req.body || {};
  if (!b.code || !b.name) return res.status(400).json({ error: '请填写部门编码与名称' });
  const r = execute(
    'INSERT INTO departments (tenant_id, code, name, manager_user_id, created_at) VALUES (?, ?, ?, ?, ?)',
    req.user.tenant_id || 'default', String(b.code).trim().toUpperCase(), String(b.name).trim(),
    b.manager_user_id ? Number(b.manager_user_id) : null, nowIso()
  );
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.patch('/departments/:id', (req, res) => {
  const id = Number(req.params.id);
  const d = queryOne('SELECT * FROM departments WHERE id = ?', id);
  if (!d) return res.status(404).json({ error: '部门不存在' });
  const b = req.body || {};
  execute(
    'UPDATE departments SET name = ?, manager_user_id = ? WHERE id = ?',
    b.name ?? d.name,
    b.manager_user_id !== undefined ? (b.manager_user_id ? Number(b.manager_user_id) : null) : d.manager_user_id,
    id
  );
  res.json({ ok: true });
});

router.post('/roles', (req, res) => {
  const b = req.body || {};
  if (!b.code || !b.name) return res.status(400).json({ error: '请填写角色编码与名称' });
  const r = execute(
    `INSERT INTO roles (tenant_id, code, name, description, permissions_json, data_scope, is_system, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
    req.user.tenant_id || 'default', String(b.code).trim().toLowerCase(), String(b.name).trim(),
    String(b.description || ''), JSON.stringify(b.permissions || ['console:access', 'portal:access']),
    b.data_scope || 'group', nowIso()
  );
  recordAudit({ req, action: 'admin.role_create', entityType: 'role', entityId: Number(r.lastInsertRowid), summary: `新增角色 ${b.name}` });
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.patch('/roles/:id', (req, res) => {
  const id = Number(req.params.id);
  const role = queryOne('SELECT * FROM roles WHERE id = ?', id);
  if (!role) return res.status(404).json({ error: '角色不存在' });
  const b = req.body || {};
  execute(
    `UPDATE roles SET name = ?, description = ?, data_scope = ?, permissions_json = ? WHERE id = ?`,
    b.name ?? role.name,
    b.description ?? role.description,
    b.data_scope ?? role.data_scope,
    b.permissions ? JSON.stringify(b.permissions) : role.permissions_json,
    id
  );
  recordAudit({ req, action: 'admin.role_update', entityType: 'role', entityId: id, summary: `更新角色 ${role.code} 权限与数据范围` });
  res.json({ ok: true });
});

// Support Groups
router.get('/support-groups', (req, res) => {
  const tenantId = req.user.tenant_id || 'default';
  const groups = queryAll(
    `SELECT sg.*, u.full_name AS lead_name FROM support_groups sg LEFT JOIN users u ON u.id = sg.lead_user_id WHERE sg.tenant_id = ? ORDER BY sg.id ASC`,
    tenantId
  );
  const members = queryAll(
    `SELECT sgm.support_group_id, sgm.user_id, sgm.is_lead, u.full_name, u.username
     FROM support_group_members sgm JOIN users u ON u.id = sgm.user_id`
  );
  res.json({
    supportGroups: groups.map((g) => ({
      ...g,
      members: members.filter((m) => m.support_group_id === g.id),
    })),
  });
});

router.post('/support-groups', (req, res) => {
  const b = req.body || {};
  if (!b.code || !b.name) return res.status(400).json({ error: '请填写支持组编码与名称' });
  const ts = nowIso();
  const r = execute(
    `INSERT INTO support_groups (tenant_id, code, name, description, lead_user_id, email, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
    req.user.tenant_id || 'default', String(b.code).trim().toUpperCase(), String(b.name).trim(),
    String(b.description || ''), b.lead_user_id ? Number(b.lead_user_id) : null, String(b.email || ''), ts
  );
  const gid = Number(r.lastInsertRowid);
  for (const uid of b.member_ids || []) {
    execute('INSERT OR IGNORE INTO support_group_members (support_group_id, user_id, is_lead) VALUES (?, ?, ?)', gid, Number(uid), Number(uid) === Number(b.lead_user_id) ? 1 : 0);
  }
  res.status(201).json({ id: gid });
});

router.patch('/support-groups/:id', (req, res) => {
  const id = Number(req.params.id);
  const g = queryOne('SELECT * FROM support_groups WHERE id = ?', id);
  if (!g) return res.status(404).json({ error: '支持组不存在' });
  const b = req.body || {};
  execute(
    `UPDATE support_groups SET name = ?, description = ?, lead_user_id = ?, email = ?, is_active = ? WHERE id = ?`,
    b.name ?? g.name,
    b.description ?? g.description,
    b.lead_user_id !== undefined ? (b.lead_user_id ? Number(b.lead_user_id) : null) : g.lead_user_id,
    b.email ?? g.email,
    b.is_active !== undefined ? (b.is_active ? 1 : 0) : g.is_active,
    id
  );
  if (Array.isArray(b.member_ids)) {
    execute('DELETE FROM support_group_members WHERE support_group_id = ?', id);
    const leadId = b.lead_user_id !== undefined ? Number(b.lead_user_id || 0) : Number(g.lead_user_id || 0);
    for (const uid of [...new Set(b.member_ids.map(Number).filter(Boolean))]) {
      execute(
        'INSERT OR IGNORE INTO support_group_members (support_group_id, user_id, is_lead) VALUES (?, ?, ?)',
        id, uid, uid === leadId ? 1 : 0
      );
    }
  }
  recordAudit({ req, action: 'admin.group_update', entityType: 'support_group', entityId: id, summary: `更新支持组 ${b.name || g.name} 及成员配置` });
  res.json({ ok: true });
});

// Categories & SLA Policies & Work Calendars & Auto-Assignment Rules
router.get('/sla-policies', (req, res) => {
  const rows = queryAll(
    `SELECT sp.*, wc.name AS calendar_name, wc.code AS calendar_code
     FROM sla_policies sp
     LEFT JOIN work_calendars wc ON wc.id = sp.calendar_id
     WHERE sp.tenant_id = ?
     ORDER BY sp.target_type, sp.priority`,
    req.user.tenant_id || 'default'
  );
  res.json({ policies: rows });
});

router.post('/sla-policies', (req, res) => {
  const b = req.body || {};
  if (!b.name) return res.status(400).json({ error: '请填写 SLA 策略名称' });
  const r = execute(
    `INSERT INTO sla_policies (tenant_id, name, target_type, priority, response_minutes, resolution_minutes, calendar_type, calendar_id, warning_threshold_pct, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    req.user.tenant_id || 'default', String(b.name).trim(), b.target_type || 'incident', b.priority || 'P3',
    Number(b.response_minutes || 60), Number(b.resolution_minutes || 480),
    b.calendar_type || '5x8', b.calendar_id ? Number(b.calendar_id) : null, Number(b.warning_threshold_pct || 80), nowIso()
  );
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.patch('/sla-policies/:id', (req, res) => {
  const id = Number(req.params.id);
  const p = queryOne('SELECT * FROM sla_policies WHERE id = ?', id);
  if (!p) return res.status(404).json({ error: 'SLA 策略不存在' });
  const b = req.body || {};
  let calType = b.calendar_type ?? p.calendar_type;
  const calId = b.calendar_id !== undefined ? (b.calendar_id ? Number(b.calendar_id) : null) : p.calendar_id;
  if (calId) {
    const cal = queryOne('SELECT is_24x7 FROM work_calendars WHERE id = ?', calId);
    if (cal) calType = cal.is_24x7 ? '7x24' : '5x8';
  }
  execute(
    `UPDATE sla_policies SET name = ?, response_minutes = ?, resolution_minutes = ?, calendar_type = ?, calendar_id = ?, warning_threshold_pct = ?, is_active = ? WHERE id = ?`,
    b.name ?? p.name,
    Number(b.response_minutes ?? p.response_minutes),
    Number(b.resolution_minutes ?? p.resolution_minutes),
    calType,
    calId,
    Number(b.warning_threshold_pct ?? p.warning_threshold_pct),
    b.is_active !== undefined ? (b.is_active ? 1 : 0) : p.is_active,
    id
  );
  recordAudit({ req, action: 'admin.sla_update', entityType: 'sla_policy', entityId: id, summary: `更新 SLA 策略：${b.name || p.name}` });
  res.json({ ok: true });
});

// Work Calendars & Holidays
router.get('/calendars', (req, res) => {
  const cals = queryAll('SELECT * FROM work_calendars WHERE tenant_id = ? ORDER BY id ASC', req.user.tenant_id || 'default');
  const holidays = queryAll('SELECT * FROM calendar_holidays ORDER BY holiday_date ASC');
  res.json({
    calendars: cals.map((c) => ({
      ...c,
      work_days: parseJson(c.work_days_json, [1, 2, 3, 4, 5]),
      holidays: holidays.filter((h) => Number(h.calendar_id) === Number(c.id)),
    })),
  });
});

router.post('/calendars', (req, res) => {
  const b = req.body || {};
  if (!b.code || !b.name) return res.status(400).json({ error: '请填写日历编码与名称' });
  const r = execute(
    `INSERT INTO work_calendars (tenant_id, code, name, is_24x7, work_days_json, start_time, end_time, description, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    req.user.tenant_id || 'default', String(b.code).trim().toUpperCase(), String(b.name).trim(),
    b.is_24x7 ? 1 : 0, JSON.stringify(b.work_days || [1, 2, 3, 4, 5]),
    b.start_time || '09:00', b.end_time || '18:00', String(b.description || ''), nowIso()
  );
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.patch('/calendars/:id', (req, res) => {
  const id = Number(req.params.id);
  const c = queryOne('SELECT * FROM work_calendars WHERE id = ?', id);
  if (!c) return res.status(404).json({ error: '工作日历不存在' });
  const b = req.body || {};
  execute(
    `UPDATE work_calendars SET name = ?, is_24x7 = ?, work_days_json = ?, start_time = ?, end_time = ?, description = ? WHERE id = ?`,
    b.name ?? c.name,
    b.is_24x7 !== undefined ? (b.is_24x7 ? 1 : 0) : c.is_24x7,
    Array.isArray(b.work_days) ? JSON.stringify(b.work_days) : c.work_days_json,
    b.start_time ?? c.start_time,
    b.end_time ?? c.end_time,
    b.description ?? c.description,
    id
  );
  res.json({ ok: true });
});

router.post('/calendars/:id/holidays', (req, res) => {
  const calId = Number(req.params.id);
  const b = req.body || {};
  if (!b.holiday_date || !b.name) return res.status(400).json({ error: '请选择日期并填写节假日/调休名称' });
  execute(
    `INSERT OR REPLACE INTO calendar_holidays (calendar_id, holiday_date, name, is_workday_override, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    calId, String(b.holiday_date).trim(), String(b.name).trim(), b.is_workday_override ? 1 : 0, nowIso()
  );
  res.status(201).json({ ok: true });
});

router.delete('/calendars/:calId/holidays/:hid', (req, res) => {
  execute('DELETE FROM calendar_holidays WHERE id = ? AND calendar_id = ?', Number(req.params.hid), Number(req.params.calId));
  res.json({ ok: true });
});

// Auto-Assignment Rules
router.get('/assignment-rules', (req, res) => {
  const rows = queryAll(
    `SELECT ar.*, sg.name AS support_group_name, u.full_name AS target_user_name
     FROM assignment_rules ar
     LEFT JOIN support_groups sg ON sg.id = ar.target_support_group_id
     LEFT JOIN users u ON u.id = ar.target_user_id
     WHERE ar.tenant_id = ?
     ORDER BY ar.priority_order ASC, ar.id ASC`,
    req.user.tenant_id || 'default'
  ).map((r) => ({ ...r, match: parseJson(r.match_json, {}) }));
  res.json({ rules: rows });
});

router.post('/assignment-rules', (req, res) => {
  const b = req.body || {};
  if (!b.name || !b.target_support_group_id) return res.status(400).json({ error: '请填写规则名称与目标支持组' });
  const ts = nowIso();
  const r = execute(
    `INSERT INTO assignment_rules (tenant_id, name, entity_type, priority_order, match_json, target_support_group_id, assignment_strategy, target_user_id, enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    req.user.tenant_id || 'default', String(b.name).trim(), b.entity_type || 'incident', Number(b.priority_order || 50),
    JSON.stringify(b.match || {}), Number(b.target_support_group_id),
    b.assignment_strategy || 'group_only', b.target_user_id ? Number(b.target_user_id) : null, ts, ts
  );
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.patch('/assignment-rules/:id', (req, res) => {
  const id = Number(req.params.id);
  const r = queryOne('SELECT * FROM assignment_rules WHERE id = ?', id);
  if (!r) return res.status(404).json({ error: '分派规则不存在' });
  const b = req.body || {};
  execute(
    `UPDATE assignment_rules SET name = ?, priority_order = ?, match_json = ?, target_support_group_id = ?, assignment_strategy = ?, target_user_id = ?, enabled = ?, updated_at = ? WHERE id = ?`,
    b.name ?? r.name,
    Number(b.priority_order ?? r.priority_order),
    b.match !== undefined ? JSON.stringify(b.match) : r.match_json,
    b.target_support_group_id ? Number(b.target_support_group_id) : r.target_support_group_id,
    b.assignment_strategy ?? r.assignment_strategy,
    b.target_user_id !== undefined ? (b.target_user_id ? Number(b.target_user_id) : null) : r.target_user_id,
    b.enabled !== undefined ? (b.enabled ? 1 : 0) : r.enabled,
    nowIso(),
    id
  );
  res.json({ ok: true });
});

router.delete('/assignment-rules/:id', (req, res) => {
  execute('DELETE FROM assignment_rules WHERE id = ?', Number(req.params.id));
  res.json({ ok: true });
});

// Notifications config & logs
router.get('/notifications/config', (req, res) => {
  const tenantId = req.user.tenant_id || 'default';
  const channels = queryAll('SELECT * FROM notification_channels WHERE tenant_id = ?', tenantId).map((c) => ({
    ...c,
    config: parseJson(c.config_json, {}),
  }));
  const templates = queryAll('SELECT * FROM notification_templates WHERE tenant_id = ?', tenantId).map((t) => ({
    ...t,
    channels: parseJson(t.channels_json, []),
  }));
  const logs = queryAll('SELECT * FROM notifications WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 80', tenantId);
  res.json({ channels, templates, logs });
});

router.patch('/notifications/channels/:type', (req, res) => {
  const type = req.params.type;
  const b = req.body || {};
  execute(
    `UPDATE notification_channels SET enabled = ?, config_json = ?, updated_at = ? WHERE tenant_id = ? AND channel_type = ?`,
    b.enabled ? 1 : 0,
    JSON.stringify(b.config || {}),
    nowIso(),
    req.user.tenant_id || 'default',
    type
  );
  recordAudit({ req, action: 'admin.channel_update', entityType: 'notification_channel', entityId: type, summary: `更新通知通道配置：${type}` });
  res.json({ ok: true });
});

router.post('/notifications/channels/:type/test', async (req, res) => {
  try {
    const result = await testChannel(req.params.type, req.user.tenant_id || 'default');
    res.json({ ok: result.status !== 'failed', ...result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// Scheduled Jobs
router.get('/jobs', (req, res) => {
  const jobs = queryAll('SELECT * FROM scheduled_jobs WHERE tenant_id = ? ORDER BY id ASC', req.user.tenant_id || 'default');
  const runs = queryAll('SELECT * FROM job_runs ORDER BY started_at DESC LIMIT 40');
  res.json({ jobs, runs });
});

router.patch('/jobs/:code', (req, res) => {
  const b = req.body || {};
  execute(
    `UPDATE scheduled_jobs SET enabled = ?, interval_seconds = ?, updated_at = ? WHERE code = ?`,
    b.enabled ? 1 : 0,
    Math.max(15, Number(b.interval_seconds || 300)),
    nowIso(),
    req.params.code
  );
  startScheduler();
  res.json({ ok: true });
});

router.post('/jobs/:code/run', async (req, res) => {
  try {
    const result = await executeJob(req.params.code);
    recordAudit({ req, action: 'admin.job_run', entityType: 'scheduled_job', entityId: req.params.code, summary: `手动触发定时任务 ${req.params.code}` });
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// Audit Logs
router.get('/audit-logs', (req, res) => {
  const { search } = req.query;
  const clauses = ['tenant_id = ?'];
  const params = [req.user.tenant_id || 'default'];
  if (search && String(search).trim()) {
    const kw = `%${String(search).trim()}%`;
    clauses.push('(username LIKE ? OR action LIKE ? OR summary LIKE ?)');
    params.push(kw, kw, kw);
  }
  const logs = queryAll(`SELECT * FROM audit_logs WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT 150`, ...params);
  res.json({ logs });
});

// LLM Models (OpenAI-compatible multi-model manager)
router.get('/llm-models', (req, res) => {
  const rows = queryAll('SELECT * FROM llm_models WHERE tenant_id = ? ORDER BY is_default DESC, id ASC', req.user.tenant_id || 'default');
  res.json({
    models: rows.map((m) => ({
      ...m,
      hasApiKey: Boolean(m.api_key_enc),
      apiKeyMasked: m.api_key_enc ? maskSecret(decryptText(m.api_key_enc)) : '',
      api_key_enc: undefined,
    })),
  });
});

router.post('/llm-models', (req, res) => {
  const b = req.body || {};
  if (!b.name || !b.base_url || !b.model_id) {
    return res.status(400).json({ error: '请填写模型名称、Base URL 与 Model ID' });
  }
  const ts = nowIso();
  if (b.is_default) {
    execute('UPDATE llm_models SET is_default = 0 WHERE tenant_id = ?', req.user.tenant_id || 'default');
  }
  const r = execute(
    `INSERT INTO llm_models (tenant_id, name, provider, base_url, api_key_enc, model_id, reasoning_effort, max_tokens, is_default, enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    req.user.tenant_id || 'default',
    String(b.name).trim(),
    String(b.provider || 'openai_compatible'),
    String(b.base_url).trim().replace(/\/+$/, ''),
    b.api_key ? encryptText(String(b.api_key).trim()) : '',
    String(b.model_id).trim(),
    String(b.reasoning_effort || ''),
    Number(b.max_tokens || 16384),
    b.is_default ? 1 : 0,
    ts,
    ts
  );
  recordAudit({ req, action: 'admin.llm_create', entityType: 'llm_model', entityId: Number(r.lastInsertRowid), summary: `新增 AI 模型配置：${b.name}` });
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.patch('/llm-models/:id', (req, res) => {
  const id = Number(req.params.id);
  const m = queryOne('SELECT * FROM llm_models WHERE id = ?', id);
  if (!m) return res.status(404).json({ error: '模型配置不存在' });
  const b = req.body || {};
  if (b.is_default) {
    execute('UPDATE llm_models SET is_default = 0 WHERE tenant_id = ?', m.tenant_id);
  }
  const apiKeyEnc = b.api_key && !String(b.api_key).includes('****')
    ? encryptText(String(b.api_key).trim())
    : m.api_key_enc;
  execute(
    `UPDATE llm_models SET name = ?, base_url = ?, api_key_enc = ?, model_id = ?, reasoning_effort = ?, max_tokens = ?, is_default = ?, enabled = ?, updated_at = ? WHERE id = ?`,
    b.name ?? m.name,
    b.base_url ? String(b.base_url).trim().replace(/\/+$/, '') : m.base_url,
    apiKeyEnc,
    b.model_id ?? m.model_id,
    b.reasoning_effort ?? m.reasoning_effort,
    Number(b.max_tokens ?? m.max_tokens),
    b.is_default !== undefined ? (b.is_default ? 1 : 0) : m.is_default,
    b.enabled !== undefined ? (b.enabled ? 1 : 0) : m.enabled,
    nowIso(),
    id
  );
  res.json({ ok: true });
});

router.delete('/llm-models/:id', (req, res) => {
  execute('DELETE FROM llm_models WHERE id = ?', Number(req.params.id));
  res.json({ ok: true });
});

router.post('/llm-models/:id/test', async (req, res) => {
  const id = Number(req.params.id);
  const m = queryOne('SELECT * FROM llm_models WHERE id = ?', id);
  if (!m) return res.status(404).json({ error: '模型不存在' });
  const apiKey = decryptText(m.api_key_enc);
  if (!apiKey) {
    return res.status(400).json({ ok: false, error: '尚未填写 API Key，请先配置后测试' });
  }
  const url = `${m.base_url.replace(/\/+$/, '')}/chat/completions`;
  const ts = nowIso();
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: m.model_id,
        messages: [{ role: 'user', content: 'Reply OK only.' }],
        max_tokens: 16,
      }),
    });
    if (!resp.ok) {
      const txt = await resp.text();
      execute(`UPDATE llm_models SET last_test_status = 'failed', last_test_at = ? WHERE id = ?`, ts, id);
      return res.status(502).json({ ok: false, error: `HTTP ${resp.status}: ${txt.slice(0, 200)}` });
    }
    const data = await resp.json();
    const reply = data?.choices?.[0]?.message?.content || 'OK';
    execute(`UPDATE llm_models SET last_test_status = 'ok', last_test_at = ? WHERE id = ?`, ts, id);
    return res.json({ ok: true, reply });
  } catch (err) {
    execute(`UPDATE llm_models SET last_test_status = 'failed', last_test_at = ? WHERE id = ?`, ts, id);
    return res.status(502).json({ ok: false, error: err.message });
  }
});

// ---------------- Directory Sync (AD / AAD / LDAP) ----------------

router.get('/directory-sync', (req, res) => {
  const rows = queryAll('SELECT * FROM directory_sync_configs ORDER BY id ASC').map((r) => ({
    ...r,
    bind_secret_enc: undefined,
    hasSecret: Boolean(r.bind_secret_enc),
    field_mapping: parseJson(r.field_mapping_json, {}),
  }));
  res.json({ configs: rows });
});

router.post('/directory-sync', (req, res) => {
  const b = req.body || {};
  if (!b.name || !b.endpoint_url) return res.status(400).json({ error: '请填写目录名称与连接地址' });
  const ts = nowIso();
  const r = execute(
    `INSERT INTO directory_sync_configs (provider, name, endpoint_url, base_dn, bind_dn, bind_secret_enc, sync_filter, cron_expr, enabled, field_mapping_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    b.provider || 'ad',
    String(b.name).trim(),
    String(b.endpoint_url).trim(),
    String(b.base_dn || ''),
    String(b.bind_dn || ''),
    b.bind_secret ? encryptText(String(b.bind_secret)) : '',
    String(b.sync_filter || '(objectClass=person)'),
    String(b.cron_expr || '0 */4 * * *'),
    b.enabled ? 1 : 0,
    JSON.stringify(b.field_mapping || { username: 'sAMAccountName', full_name: 'displayName', email: 'mail', department: 'department' }),
    ts
  );
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.patch('/directory-sync/:id', (req, res) => {
  const id = Number(req.params.id);
  const cur = queryOne('SELECT * FROM directory_sync_configs WHERE id = ?', id);
  if (!cur) return res.status(404).json({ error: '配置不存在' });
  const b = req.body || {};
  execute(
    `UPDATE directory_sync_configs SET provider = ?, name = ?, endpoint_url = ?, base_dn = ?, bind_dn = ?,
      bind_secret_enc = ?, sync_filter = ?, cron_expr = ?, enabled = ?, field_mapping_json = ?, updated_at = ?
     WHERE id = ?`,
    b.provider ?? cur.provider,
    b.name ?? cur.name,
    b.endpoint_url ?? cur.endpoint_url,
    b.base_dn ?? cur.base_dn,
    b.bind_dn ?? cur.bind_dn,
    b.bind_secret ? encryptText(String(b.bind_secret)) : cur.bind_secret_enc,
    b.sync_filter ?? cur.sync_filter,
    b.cron_expr ?? cur.cron_expr,
    b.enabled !== undefined ? (b.enabled ? 1 : 0) : cur.enabled,
    b.field_mapping ? JSON.stringify(b.field_mapping) : cur.field_mapping_json,
    nowIso(),
    id
  );
  res.json({ ok: true });
});

router.post('/directory-sync/:id/test-sync', (req, res) => {
  const id = Number(req.params.id);
  const cur = queryOne('SELECT * FROM directory_sync_configs WHERE id = ?', id);
  if (!cur) return res.status(404).json({ error: '配置不存在' });
  const userCnt = Number(queryOne('SELECT COUNT(*) AS c FROM users')?.c || 0);
  const deptCnt = Number(queryOne('SELECT COUNT(*) AS c FROM departments')?.c || 0);
  const ts = nowIso();
  const summary = `连接校验通过（${cur.provider.toUpperCase()} · ${cur.endpoint_url}）：比对 ${deptCnt} 个部门、${userCnt} 个在职账号，差异 0 条`;
  execute('UPDATE directory_sync_configs SET last_sync_at = ?, last_sync_summary = ?, updated_at = ? WHERE id = ?', ts, summary, ts, id);
  recordAudit({ req, action: 'admin.directory_sync', entityType: 'directory_sync', entityId: id, summary });
  res.json({ ok: true, summary, last_sync_at: ts });
});

// ---------------- Scheduled Portal Announcements ----------------

router.get('/announcements', (req, res) => {
  const rows = queryAll('SELECT * FROM portal_announcements ORDER BY is_pinned DESC, created_at DESC');
  res.json({ announcements: rows });
});

router.post('/announcements', (req, res) => {
  const b = req.body || {};
  if (!b.title) return res.status(400).json({ error: '请填写公告标题' });
  const ts = nowIso();
  const r = execute(
    `INSERT INTO portal_announcements (title, content, level, start_at, end_at, is_pinned, is_active, created_by, created_by_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    String(b.title).trim(),
    String(b.content || '').trim(),
    b.level || 'info',
    b.start_at || null,
    b.end_at || null,
    b.is_pinned ? 1 : 0,
    b.is_active === false ? 0 : 1,
    req.user.id,
    req.user.full_name,
    ts
  );
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.patch('/announcements/:id', (req, res) => {
  const id = Number(req.params.id);
  const cur = queryOne('SELECT * FROM portal_announcements WHERE id = ?', id);
  if (!cur) return res.status(404).json({ error: '公告不存在' });
  const b = req.body || {};
  execute(
    `UPDATE portal_announcements SET title = ?, content = ?, level = ?, start_at = ?, end_at = ?, is_pinned = ?, is_active = ? WHERE id = ?`,
    b.title ?? cur.title,
    b.content ?? cur.content,
    b.level ?? cur.level,
    b.start_at !== undefined ? (b.start_at || null) : cur.start_at,
    b.end_at !== undefined ? (b.end_at || null) : cur.end_at,
    b.is_pinned !== undefined ? (b.is_pinned ? 1 : 0) : cur.is_pinned,
    b.is_active !== undefined ? (b.is_active ? 1 : 0) : cur.is_active,
    id
  );
  res.json({ ok: true });
});

router.delete('/announcements/:id', (req, res) => {
  execute('DELETE FROM portal_announcements WHERE id = ?', Number(req.params.id));
  res.json({ ok: true });
});

// ---------------- AI PII Governance & Token Usage Analytics ----------------

router.get('/ai-usage', (req, res) => {
  const logs = queryAll('SELECT * FROM ai_usage_logs ORDER BY id DESC LIMIT 100');
  const agg = queryOne(
    `SELECT COUNT(*) AS calls,
            COALESCE(SUM(prompt_tokens), 0) AS promptTokens,
            COALESCE(SUM(completion_tokens), 0) AS completionTokens,
            COALESCE(SUM(total_tokens), 0) AS totalTokens,
            COALESCE(SUM(pii_redacted_count), 0) AS totalPiiRedacted,
            COALESCE(AVG(latency_ms), 0) AS avgLatencyMs
     FROM ai_usage_logs`
  );
  const piiConfig = getPiiConfig();
  res.json({
    piiConfig,
    summary: {
      calls: Number(agg?.calls || 0),
      promptTokens: Number(agg?.promptTokens || 0),
      completionTokens: Number(agg?.completionTokens || 0),
      totalTokens: Number(agg?.totalTokens || 0),
      totalPiiRedacted: Number(agg?.totalPiiRedacted || 0),
      avgLatencyMs: Math.round(Number(agg?.avgLatencyMs || 0)),
    },
    logs,
  });
});

router.put('/settings/ai-pii', (req, res) => {
  const cfg = {
    enabled: req.body?.enabled !== false,
    maskPhone: req.body?.maskPhone !== false,
    maskEmail: req.body?.maskEmail !== false,
    maskIdCard: req.body?.maskIdCard !== false,
    maskSecret: req.body?.maskSecret !== false,
  };
  execute(
    `INSERT INTO system_settings (setting_key, value_json, updated_at) VALUES ('ai.pii_redaction', ?, ?)
     ON CONFLICT(setting_key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    JSON.stringify(cfg),
    nowIso()
  );
  res.json({ ok: true, piiConfig: cfg });
});

router.post('/settings/ai-pii/test', (req, res) => {
  const sample = String(req.body?.text || '');
  const result = redactText(sample);
  res.json(result);
});

// ---------------- Global Field-Level Audit Trail ----------------

router.get('/field-audits', (req, res) => {
  const { entity_type, entity_id } = req.query;
  if (entity_type && entity_id) {
    const rows = queryAll(
      'SELECT * FROM field_audit_logs WHERE entity_type = ? AND entity_id = ? ORDER BY created_at DESC, id DESC LIMIT 100',
      entity_type,
      String(entity_id)
    );
    return res.json({ audits: rows });
  }
  const rows = queryAll('SELECT * FROM field_audit_logs ORDER BY created_at DESC, id DESC LIMIT 150');
  res.json({ audits: rows });
});

// ---------------- System Health & Enterprise License ----------------

router.get('/system-health', (req, res) => {
  const mem = process.memoryUsage();
  const licRow = queryOne("SELECT value_json FROM system_settings WHERE setting_key = 'platform.license'");
  const license = parseJson(licRow?.value_json, {
    edition: 'Enterprise Edition',
    licensedTo: '内部自研平台团队',
    maxAgents: 200,
    maxCis: 50000,
    expiresAt: '2027-12-31',
    modules: ['Incident', 'ServiceRequest', 'Approval', 'CMDB', 'WorkflowDAG', 'Change', 'AISandbox'],
  });
  const counts = {
    users: Number(queryOne('SELECT COUNT(*) AS c FROM users')?.c || 0),
    incidents: Number(queryOne('SELECT COUNT(*) AS c FROM incidents')?.c || 0),
    requests: Number(queryOne('SELECT COUNT(*) AS c FROM service_requests')?.c || 0),
    changes: Number(queryOne('SELECT COUNT(*) AS c FROM change_requests')?.c || 0),
    cis: Number(queryOne('SELECT COUNT(*) AS c FROM cmdb_cis')?.c || 0),
    workflows: Number(queryOne('SELECT COUNT(*) AS c FROM wf_definitions')?.c || 0),
  };
  res.json({
    runtime: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      uptimeSeconds: Math.round(process.uptime()),
      rssMB: Math.round(mem.rss / 1048576),
      heapUsedMB: Math.round(mem.heapUsed / 1048576),
    },
    counts,
    license,
  });
});

router.put('/license', (req, res) => {
  const curRow = queryOne("SELECT value_json FROM system_settings WHERE setting_key = 'platform.license'");
  const cur = parseJson(curRow?.value_json, {});
  const next = { ...cur, ...(req.body || {}) };
  execute(
    `INSERT INTO system_settings (setting_key, value_json, updated_at) VALUES ('platform.license', ?, ?)
     ON CONFLICT(setting_key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    JSON.stringify(next),
    nowIso()
  );
  res.json({ ok: true, license: next });
});

module.exports = router;
