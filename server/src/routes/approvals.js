const express = require('express');
const { CONSOLE_ORIGIN } = require('../config');
const { queryAll, queryOne, parseJson } = require('../db');
const { requireAuth, hasPermission } = require('../middleware/auth');
const { recordAudit } = require('../middleware/audit');
const { processApprovalDecision, delegateApproval } = require('../services/approvalEngine');
const { dispatchEventNotification } = require('../services/notificationService');

const router = express.Router();

// ---------------- PUBLIC External Zero-Login Signed Approval Links & Callbacks ----------------

router.get('/external/:token', (req, res) => {
  const token = String(req.params.token || '').trim();
  if (!token) return res.status(400).json({ error: '缺少审批令牌' });
  const row = queryOne(
    `SELECT a.id AS approval_id, a.step_order, a.step_name, a.status, a.token_expires_at, a.mode,
            sr.id AS request_id, sr.ticket_no, sr.title, sr.description, sr.form_data_json, sr.created_at,
            o.name AS offering_name, o.form_schema_json,
            reqU.full_name AS requester_name, d.name AS requester_department,
            appU.full_name AS approver_name, appU.email AS approver_email
     FROM approvals a
     JOIN service_requests sr ON sr.id = a.entity_id
     LEFT JOIN service_offerings o ON o.id = sr.offering_id
     LEFT JOIN users reqU ON reqU.id = sr.requester_id
     LEFT JOIN departments d ON d.id = reqU.department_id
     LEFT JOIN users appU ON appU.id = a.approver_id
     WHERE a.action_token = ?`,
    token
  );
  if (!row) return res.status(404).json({ error: '审批链接无效或已被使用' });
  if (row.status !== 'pending') return res.status(410).json({ error: '该审批已被处理完成' });
  if (row.token_expires_at && new Date(row.token_expires_at).getTime() < Date.now()) {
    return res.status(410).json({ error: '审批链接已过期，请登录 ITSM 审批中心处理' });
  }
  res.json({
    approval: {
      ...row,
      form_data: parseJson(row.form_data_json, {}),
      form_schema: parseJson(row.form_schema_json, []),
    },
  });
});

router.post('/external/:token/decide', async (req, res) => {
  try {
    const token = String(req.params.token || '').trim();
    const row = queryOne('SELECT * FROM approvals WHERE action_token = ?', token);
    if (!row) return res.status(404).json({ error: '审批链接无效或已被使用' });
    if (row.status !== 'pending') return res.status(410).json({ error: '该审批已处理，请勿重复操作' });
    if (row.token_expires_at && new Date(row.token_expires_at).getTime() < Date.now()) {
      return res.status(410).json({ error: '审批链接已过期' });
    }
    const action = req.body?.action === 'reject' ? 'reject' : 'approve';
    const comment = String(req.body?.comment || '').trim();
    const sourceChannel = String(req.body?.source_channel || 'email_link');
    const approver = queryOne('SELECT id, username, full_name, role_id FROM users WHERE id = ?', row.approver_id);

    const result = await processApprovalDecision(row.id, { action, comment, sourceChannel }, { ...approver, role_code: 'approver' });
    recordAudit({
      user: approver,
      action: `approval.external_${action}`,
      entityType: 'service_request',
      entityId: result.requestId,
      summary: `${approver.full_name} 通过外部通道(${sourceChannel})${action === 'approve' ? '同意' : '驳回'}了审批`,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Unified Webhook Callback for Feishu Interactive Card / WeCom Card / Inbound Email Reply
router.post('/external/callback', async (req, res) => {
  try {
    const { action_token, action = 'approve', comment = '', channel = 'feishu_card', sender_email = '' } = req.body || {};
    let row = null;
    if (action_token) {
      row = queryOne('SELECT * FROM approvals WHERE action_token = ?', String(action_token).trim());
    } else if (sender_email && req.body?.approval_id) {
      const u = queryOne('SELECT id FROM users WHERE LOWER(email) = LOWER(?)', String(sender_email).trim());
      if (u) {
        row = queryOne("SELECT * FROM approvals WHERE id = ? AND approver_id = ? AND status = 'pending'", Number(req.body.approval_id), u.id);
      }
    }
    if (!row) return res.status(404).json({ error: '未匹配到有效的待审批节点（令牌无效或发件人无权限）' });

    const approver = queryOne('SELECT id, username, full_name FROM users WHERE id = ?', row.approver_id);
    const result = await processApprovalDecision(
      row.id,
      { action: action === 'reject' ? 'reject' : 'approve', comment: String(comment || '').trim(), sourceChannel: channel },
      { ...approver, role_code: 'approver' }
    );
    res.json({ ok: true, card_update: { status: action === 'reject' ? '已驳回' : '已同意', operator: approver.full_name }, ...result });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// ---------------- Authenticated Approval Central APIs ----------------

router.get('/center', requireAuth, (req, res) => {
  const { tab = 'pending' } = req.query; // pending | completed | all
  const isAdmin = hasPermission(req.user, 'admin:manage') || req.user.role_code === 'group_lead';
  const clauses = ['a.tenant_id = ?'];
  const params = [req.user.tenant_id || 'default'];

  if (tab === 'pending') {
    clauses.push("a.approver_id = ? AND a.status = 'pending'");
    params.push(req.user.id);
  } else if (tab === 'completed') {
    clauses.push("a.approver_id = ? AND a.status IN ('approved', 'rejected')");
    params.push(req.user.id);
  } else if (tab === 'all') {
    if (!isAdmin) {
      clauses.push('a.approver_id = ?');
      params.push(req.user.id);
    }
  }

  const rows = queryAll(
    `SELECT a.id AS approval_id, a.entity_type, a.entity_id AS request_id, a.step_order, a.step_name, a.mode,
            a.approver_id, a.status AS approval_status, a.comment, a.source_channel, a.action_token,
            a.decided_at, a.created_at AS approval_created_at,
            COALESCE(sr.ticket_no, cr.change_no) AS ticket_no,
            COALESCE(sr.title, cr.title) AS title,
            COALESCE(sr.status, cr.status) AS request_status,
            COALESCE(sr.form_data_json, '{}') AS form_data_json,
            COALESCE(sr.created_at, cr.created_at) AS created_at,
            COALESCE(o.name, CASE WHEN a.entity_type = 'change' THEN 'CAB 生产变更审批' ELSE '' END) AS offering_name,
            COALESCE(o.form_schema_json, '[]') AS form_schema_json,
            reqU.full_name AS requester_name, d.name AS requester_department,
            appU.full_name AS approver_name, appU.email AS approver_email
     FROM approvals a
     LEFT JOIN service_requests sr ON a.entity_type = 'service_request' AND sr.id = a.entity_id
     LEFT JOIN change_requests cr ON a.entity_type = 'change' AND cr.id = a.entity_id
     LEFT JOIN service_offerings o ON o.id = sr.offering_id
     LEFT JOIN users reqU ON reqU.id = COALESCE(sr.requester_id, cr.requester_id)
     LEFT JOIN departments d ON d.id = reqU.department_id
     LEFT JOIN users appU ON appU.id = a.approver_id
     WHERE ${clauses.join(' AND ')} AND COALESCE(sr.id, cr.id) IS NOT NULL
     ORDER BY CASE a.status WHEN 'pending' THEN 1 WHEN 'waiting' THEN 2 ELSE 3 END, a.created_at DESC
     LIMIT 150`,
    ...params
  ).map((r) => ({
    ...r,
    form_data: parseJson(r.form_data_json, {}),
    form_schema: parseJson(r.form_schema_json, []),
    external_link: r.action_token ? `${CONSOLE_ORIGIN}/?approveToken=${r.action_token}` : '',
  }));

  const stats = {
    myPending: Number(queryOne("SELECT COUNT(*) AS c FROM approvals WHERE approver_id = ? AND status = 'pending'", req.user.id)?.c || 0),
    myCompleted: Number(queryOne("SELECT COUNT(*) AS c FROM approvals WHERE approver_id = ? AND status IN ('approved','rejected')", req.user.id)?.c || 0),
    allPending: Number(queryOne("SELECT COUNT(*) AS c FROM approvals WHERE status = 'pending'")?.c || 0),
  };

  res.json({ approvals: rows, stats, canMonitorAll: isAdmin });
});

router.post('/batch-decide', requireAuth, async (req, res) => {
  const { ids = [], action = 'approve', comment = '' } = req.body || {};
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: '请选择至少一条审批记录' });
  }
  let succeeded = 0;
  const errors = [];
  for (const id of ids) {
    try {
      await processApprovalDecision(Number(id), { action, comment, sourceChannel: 'console' }, req.user);
      succeeded += 1;
    } catch (err) {
      errors.push(`#${id}: ${err.message}`);
    }
  }
  recordAudit({ req, action: `approval.batch_${action}`, entityType: 'approval', entityId: ids.join(','), summary: `批量${action === 'approve' ? '同意' : '驳回'} ${succeeded} 条审批` });
  res.json({ ok: true, succeeded, errors });
});

router.post('/:id/delegate', requireAuth, (req, res) => {
  try {
    const { target_user_id, reason = '' } = req.body || {};
    const result = delegateApproval(Number(req.params.id), target_user_id, req.user, reason);
    recordAudit({ req, action: 'approval.delegate', entityType: 'approval', entityId: req.params.id, summary: `转审审批 #${req.params.id} 给 ${result.targetName}` });
    res.json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.post('/:id/remind', requireAuth, async (req, res) => {
  const row = queryOne(
    `SELECT a.*, sr.ticket_no, sr.title, o.name AS offering_name, u.full_name AS requester_name
     FROM approvals a
     JOIN service_requests sr ON sr.id = a.entity_id
     LEFT JOIN service_offerings o ON o.id = sr.offering_id
     LEFT JOIN users u ON u.id = sr.requester_id
     WHERE a.id = ? AND a.status = 'pending'`,
    Number(req.params.id)
  );
  if (!row) return res.status(404).json({ error: '待审批记录不存在' });
  await dispatchEventNotification({
    eventCode: 'request.approval_needed',
    recipientUserIds: [row.approver_id],
    vars: {
      ticket_no: row.ticket_no,
      title: `[人工催办] ${row.title}`,
      offering_name: row.offering_name || '',
      requester: row.requester_name || '',
      approval_url: row.action_token ? `${CONSOLE_ORIGIN}/?approveToken=${row.action_token}` : '',
    },
    entityType: 'service_request',
    entityId: row.entity_id,
    tenantId: row.tenant_id,
  });
  res.json({ ok: true });
});

module.exports = router;
