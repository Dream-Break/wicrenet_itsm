const express = require('express');
const crypto = require('node:crypto');
const { queryAll, queryOne, execute, parseJson, nowIso } = require('../db');
const { nextTicketNo } = require('../db/schema');
const { requireAuth, hasPermission } = require('../middleware/auth');
const { recordAudit } = require('../middleware/audit');
const { recordFieldChanges, getFieldAudits } = require('../services/fieldAuditService');
const { computeMultiCiBlastRadius } = require('../services/cmdbEngine');

const router = express.Router();

const ALLOWED_TRANSITIONS = {
  draft: ['assess', 'cab_approval', 'scheduled', 'cancelled'],
  assess: ['cab_approval', 'scheduled', 'cancelled'],
  cab_approval: ['scheduled', 'draft', 'cancelled'],
  scheduled: ['implementing', 'cancelled'],
  implementing: ['pir_review', 'closed', 'rolled_back'],
  pir_review: ['closed', 'rolled_back'],
  rolled_back: ['closed', 'draft'],
  closed: [],
  cancelled: [],
};

function recalcChangeBlastRadius(changeId, tenantId = 'default') {
  const staged = queryAll('SELECT ci_id FROM change_ci_staging WHERE change_id = ?', Number(changeId));
  const blast = computeMultiCiBlastRadius(staged.map((s) => s.ci_id), tenantId);
  execute('UPDATE change_requests SET blast_radius_count = ?, updated_at = ? WHERE id = ?', blast.blastRadiusCount, nowIso(), Number(changeId));
  return blast;
}

router.get('/templates', requireAuth, (req, res) => {
  const rows = queryAll('SELECT * FROM change_templates WHERE tenant_id = ? ORDER BY id ASC', req.user.tenant_id || 'default');
  res.json({ templates: rows });
});

router.post('/templates', requireAuth, (req, res) => {
  const b = req.body || {};
  if (!b.name || !b.title_template) return res.status(400).json({ error: '请填写模板名称与标题模板' });
  const r = execute(
    `INSERT INTO change_templates (tenant_id, name, category, risk_level, title_template, implementation_plan, rollback_plan, is_public, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    req.user.tenant_id || 'default',
    String(b.name).trim(),
    b.category || 'normal',
    b.risk_level || 'medium',
    String(b.title_template).trim(),
    String(b.implementation_plan || ''),
    String(b.rollback_plan || ''),
    b.is_public === false ? 0 : 1,
    req.user.id,
    nowIso()
  );
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.get('/', requireAuth, (req, res) => {
  const tenantId = req.user.tenant_id || 'default';
  const { category, status, search } = req.query;
  const clauses = ['cr.tenant_id = ?'];
  const params = [tenantId];
  if (category && category !== 'all') { clauses.push('cr.category = ?'); params.push(category); }
  if (status && status !== 'all') {
    if (status === 'active') clauses.push("cr.status NOT IN ('closed','cancelled')");
    else { clauses.push('cr.status = ?'); params.push(status); }
  }
  if (search && String(search).trim()) {
    const kw = `%${String(search).trim()}%`;
    clauses.push('(cr.change_no LIKE ? OR cr.title LIKE ? OR cr.description LIKE ?)');
    params.push(kw, kw, kw);
  }
  const rows = queryAll(
    `SELECT cr.*, u.full_name AS requester_name, a.full_name AS assignee_name, sg.name AS owner_group_name,
            (SELECT COUNT(*) FROM change_ci_staging s WHERE s.change_id = cr.id) AS staged_ci_count
     FROM change_requests cr
     LEFT JOIN users u ON u.id = cr.requester_id
     LEFT JOIN users a ON a.id = cr.assignee_id
     LEFT JOIN support_groups sg ON sg.id = cr.owner_group_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY CASE cr.status WHEN 'closed' THEN 2 WHEN 'cancelled' THEN 3 ELSE 1 END, cr.created_at DESC`,
    ...params
  );
  res.json({ changes: rows });
});

router.post('/', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'console:access')) return res.status(403).json({ error: '无权限' });
  const b = req.body || {};
  if (!b.title) return res.status(400).json({ error: '请填写变更标题' });
  const tenantId = req.user.tenant_id || 'default';
  const changeNo = nextTicketNo('CHG');
  const ts = nowIso();
  const category = ['standard', 'normal', 'emergency'].includes(b.category) ? b.category : 'normal';
  const initialStatus = category === 'standard' ? 'scheduled' : 'draft';
  const r = execute(
    `INSERT INTO change_requests (
      tenant_id, change_no, title, description, category, status, risk_level, priority,
      requester_id, owner_group_id, assignee_id, planned_start, planned_end,
      implementation_plan, rollback_plan, blast_radius_count, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    tenantId,
    changeNo,
    String(b.title).trim(),
    String(b.description || ''),
    category,
    initialStatus,
    b.risk_level || 'medium',
    b.priority || 'P3',
    req.user.id,
    b.owner_group_id ? Number(b.owner_group_id) : null,
    b.assignee_id ? Number(b.assignee_id) : req.user.id,
    b.planned_start || null,
    b.planned_end || null,
    String(b.implementation_plan || ''),
    String(b.rollback_plan || ''),
    ts,
    ts
  );
  const id = Number(r.lastInsertRowid);
  if (Array.isArray(b.ci_ids)) {
    for (const cid of b.ci_ids) {
      execute('INSERT OR IGNORE INTO change_ci_staging (change_id, ci_id, staged_changes_json, applied) VALUES (?, ?, ?, 0)', id, Number(cid), '{}');
    }
    recalcChangeBlastRadius(id, tenantId);
  }
  execute(
    `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
     VALUES (?, 'change', ?, 'system_event', ?, ?, ?, 1, ?)`,
    tenantId, id, `变更单 ${changeNo} 已创建（类型：${category}，风险：${b.risk_level || 'medium'}）。`, req.user.id, req.user.full_name, ts
  );
  recordAudit({ req, action: 'change.create', entityType: 'change', entityId: id, summary: `创建变更单 ${changeNo}：${b.title}` });
  res.status(201).json({ id, change_no: changeNo });
});

router.get('/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const change = queryOne(
    `SELECT cr.*, u.full_name AS requester_name, a.full_name AS assignee_name, sg.name AS owner_group_name
     FROM change_requests cr
     LEFT JOIN users u ON u.id = cr.requester_id
     LEFT JOIN users a ON a.id = cr.assignee_id
     LEFT JOIN support_groups sg ON sg.id = cr.owner_group_id
     WHERE cr.id = ?`,
    id
  );
  if (!change) return res.status(404).json({ error: '变更单不存在' });
  const stagedCis = queryAll(
    `SELECT s.*, c.ci_code, c.name AS ci_name, c.layer, c.env_tier, c.version AS current_version, c.ip_address, c.attributes_json
     FROM change_ci_staging s
     JOIN cmdb_cis c ON c.id = s.ci_id
     WHERE s.change_id = ? ORDER BY s.id ASC`,
    id
  ).map((s) => ({
    ...s,
    staged_changes: parseJson(s.staged_changes_json, {}),
    current_attributes: parseJson(s.attributes_json, {}),
  }));
  const blast = computeMultiCiBlastRadius(stagedCis.map((s) => s.ci_id), change.tenant_id);
  const approvals = queryAll(
    `SELECT a.*, u.full_name AS approver_name
     FROM approvals a
     LEFT JOIN users u ON u.id = a.approver_id
     WHERE a.entity_type = 'change' AND a.entity_id = ?
     ORDER BY a.step_order ASC, a.id ASC`,
    id
  );
  const workLogs = queryAll(
    `SELECT * FROM work_logs WHERE entity_type = 'change' AND entity_id = ? ORDER BY created_at ASC`,
    id
  );
  const fieldAudits = getFieldAudits('change', id, 40);
  res.json({ change, stagedCis, blast, approvals, workLogs, fieldAudits, allowedTransitions: ALLOWED_TRANSITIONS[change.status] || [] });
});

router.patch('/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const cur = queryOne('SELECT * FROM change_requests WHERE id = ?', id);
  if (!cur) return res.status(404).json({ error: '变更单不存在' });
  const b = req.body || {};
  const next = {
    title: b.title ?? cur.title,
    description: b.description ?? cur.description,
    category: b.category ?? cur.category,
    risk_level: b.risk_level ?? cur.risk_level,
    priority: b.priority ?? cur.priority,
    owner_group_id: b.owner_group_id !== undefined ? (b.owner_group_id ? Number(b.owner_group_id) : null) : cur.owner_group_id,
    assignee_id: b.assignee_id !== undefined ? (b.assignee_id ? Number(b.assignee_id) : null) : cur.assignee_id,
    planned_start: b.planned_start ?? cur.planned_start,
    planned_end: b.planned_end ?? cur.planned_end,
    implementation_plan: b.implementation_plan ?? cur.implementation_plan,
    rollback_plan: b.rollback_plan ?? cur.rollback_plan,
    pir_notes: b.pir_notes ?? cur.pir_notes,
  };
  execute(
    `UPDATE change_requests SET title = ?, description = ?, category = ?, risk_level = ?, priority = ?,
      owner_group_id = ?, assignee_id = ?, planned_start = ?, planned_end = ?,
      implementation_plan = ?, rollback_plan = ?, pir_notes = ?, updated_at = ? WHERE id = ?`,
    next.title, next.description, next.category, next.risk_level, next.priority,
    next.owner_group_id, next.assignee_id, next.planned_start, next.planned_end,
    next.implementation_plan, next.rollback_plan, next.pir_notes, nowIso(), id
  );
  recordFieldChanges({
    entityType: 'change',
    entityId: id,
    entityNo: cur.change_no,
    before: cur,
    after: next,
    fieldLabels: {
      title: '标题',
      category: '变更类型',
      risk_level: '风险等级',
      priority: '优先级',
      planned_start: '计划开始时间',
      planned_end: '计划结束时间',
    },
    user: req.user,
  });
  res.json({ ok: true });
});

// Add or update a staged CMDB CI on this Change Request
router.post('/:id/stage-ci', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const cur = queryOne('SELECT * FROM change_requests WHERE id = ?', id);
  if (!cur) return res.status(404).json({ error: '变更单不存在' });
  const { ci_id, staged_changes = {} } = req.body || {};
  if (!ci_id) return res.status(400).json({ error: '请选择要关联的配置项 CI' });
  const existing = queryOne('SELECT id FROM change_ci_staging WHERE change_id = ? AND ci_id = ?', id, Number(ci_id));
  if (existing) {
    execute('UPDATE change_ci_staging SET staged_changes_json = ? WHERE id = ?', JSON.stringify(staged_changes), existing.id);
  } else {
    execute('INSERT INTO change_ci_staging (change_id, ci_id, staged_changes_json, applied) VALUES (?, ?, ?, 0)', id, Number(ci_id), JSON.stringify(staged_changes));
  }
  const blast = recalcChangeBlastRadius(id, cur.tenant_id);
  res.json({ ok: true, blast });
});

router.delete('/:id/stage-ci/:ciId', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const cur = queryOne('SELECT * FROM change_requests WHERE id = ?', id);
  if (!cur) return res.status(404).json({ error: '变更单不存在' });
  execute('DELETE FROM change_ci_staging WHERE change_id = ? AND ci_id = ?', id, Number(req.params.ciId));
  const blast = recalcChangeBlastRadius(id, cur.tenant_id);
  res.json({ ok: true, blast });
});

// Change Lifecycle Transition + Auto CAB Approval + Transactional CMDB Commit!
router.post('/:id/transition', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const cur = queryOne('SELECT * FROM change_requests WHERE id = ?', id);
  if (!cur) return res.status(404).json({ error: '变更单不存在' });
  const { toStatus, note = '', commitStagedCis = true } = req.body || {};
  const allowed = ALLOWED_TRANSITIONS[cur.status] || [];
  if (!allowed.includes(toStatus)) {
    return res.status(400).json({ error: `不允许从 ${cur.status} 流转至 ${toStatus}` });
  }
  const ts = nowIso();
  let committedCount = 0;

  if (toStatus === 'cab_approval') {
    const existingPending = queryOne("SELECT id FROM approvals WHERE entity_type = 'change' AND entity_id = ? AND status = 'pending'", id);
    if (!existingPending) {
      const cab = queryOne("SELECT id, lead_user_id FROM support_groups WHERE code = 'SG-CAB'");
      const approverId = cab?.lead_user_id || req.user.id;
      const tok = crypto.randomBytes(18).toString('hex');
      execute(
        `INSERT INTO approvals (entity_type, entity_id, step_order, step_name, mode, group_code, approver_id, status, action_token, token_expires_at, created_at)
         VALUES ('change', ?, 1, 'CAB 变更委员会审批', 'any', 'SG-CAB', ?, 'pending', ?, ?, ?)`,
        id, approverId, tok, new Date(Date.now() + 7 * 86400000).toISOString(), ts
      );
    }
  }

  // Transactional CMDB Staged CI Commit when entering PIR Review or Closed!
  if ((toStatus === 'pir_review' || toStatus === 'closed') && commitStagedCis) {
    const stagedList = queryAll('SELECT * FROM change_ci_staging WHERE change_id = ? AND applied = 0', id);
    for (const s of stagedList) {
      const ci = queryOne('SELECT * FROM cmdb_cis WHERE id = ?', s.ci_id);
      if (!ci) continue;
      const delta = parseJson(s.staged_changes_json, {});
      if (Object.keys(delta).length === 0) {
        execute('UPDATE change_ci_staging SET applied = 1, applied_at = ? WHERE id = ?', ts, s.id);
        continue;
      }
      const attrs = parseJson(ci.attributes_json, {});
      const nextVersion = delta.version !== undefined ? String(delta.version) : ci.version;
      const nextIp = delta.ip_address !== undefined ? String(delta.ip_address) : ci.ip_address;
      const nextAttrs = { ...attrs };
      for (const [k, v] of Object.entries(delta)) {
        if (k !== 'version' && k !== 'ip_address') nextAttrs[k] = v;
      }
      execute(
        'UPDATE cmdb_cis SET version = ?, ip_address = ?, attributes_json = ?, updated_at = ? WHERE id = ?',
        nextVersion, nextIp, JSON.stringify(nextAttrs), ts, ci.id
      );
      execute('UPDATE change_ci_staging SET applied = 1, applied_at = ? WHERE id = ?', ts, s.id);
      recordFieldChanges({
        entityType: 'cmdb_ci',
        entityId: ci.id,
        entityNo: ci.ci_code,
        before: { version: ci.version, ip_address: ci.ip_address, attributes: attrs },
        after: { version: nextVersion, ip_address: nextIp, attributes: nextAttrs },
        fieldLabels: { version: '版本 (变更回写)', ip_address: 'IP 地址', attributes: '配置属性' },
        user: req.user,
      });
      committedCount += 1;
    }
  }

  execute("UPDATE change_requests SET status = ?, pir_notes = CASE WHEN ? != '' THEN ? ELSE pir_notes END, updated_at = ? WHERE id = ?", toStatus, note, note, ts, id);
  recordFieldChanges({
    entityType: 'change',
    entityId: id,
    entityNo: cur.change_no,
    before: { status: cur.status },
    after: { status: toStatus },
    fieldLabels: { status: '变更状态' },
    user: req.user,
  });
  execute(
    `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
     VALUES (?, 'change', ?, 'status_change', ?, ?, ?, 1, ?)`,
    cur.tenant_id, id,
    `状态变更为「${toStatus}」${committedCount > 0 ? `，已自动将 ${committedCount} 个暂存 CI 属性事务回写至 CMDB` : ''}${note ? `。备注：${note}` : ''}`,
    req.user.id, req.user.full_name, ts
  );
  res.json({ ok: true, status: toStatus, committedCount });
});

router.post('/:id/logs', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const cur = queryOne('SELECT * FROM change_requests WHERE id = ?', id);
  if (!cur) return res.status(404).json({ error: '变更单不存在' });
  const content = String(req.body?.content || '').trim();
  if (!content) return res.status(400).json({ error: '请输入记录内容' });
  execute(
    `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
     VALUES (?, 'change', ?, 'public_comment', ?, ?, ?, 1, ?)`,
    cur.tenant_id, id, content, req.user.id, req.user.full_name, nowIso()
  );
  res.status(201).json({ ok: true });
});

module.exports = router;
