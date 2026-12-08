const express = require('express');
const { queryAll, queryOne, execute, parseJson, nowIso } = require('../db');
const { nextTicketNo } = require('../db/schema');
const { requireAuth, hasPermission, buildTicketScopeClause } = require('../middleware/auth');
const { recordAudit } = require('../middleware/audit');
const { calculateRequestSla, evaluateSlaStatus } = require('../services/slaEngine');
const { initiateRequestApprovals, processApprovalDecision } = require('../services/approvalEngine');
const { runRequestHook } = require('../services/extensionLoader');
const { dispatchEventNotification } = require('../services/notificationService');
const { applyCustomFilters } = require('../utils/filterBuilder');
const { getActiveLlmModel, callChatWithTools } = require('../services/llmClient');
const { startWorkflowInstance, getInstanceDetail } = require('../services/workflowEngine');

const router = express.Router();

// ---------------- Service Catalog ----------------

router.get('/catalog', requireAuth, (req, res) => {
  const tenantId = req.user.tenant_id || 'default';
  const includeInactive = req.query.all === 'true' && hasPermission(req.user, 'admin:manage');
  const categories = queryAll(
    `SELECT * FROM service_catalog_categories WHERE tenant_id = ? ${includeInactive ? '' : 'AND is_active = 1'} ORDER BY sort_order ASC`,
    tenantId
  );
  const offerings = queryAll(
    `SELECT o.*, c.name AS category_name, sg.name AS support_group_name,
            wf.name AS workflow_name, wf.wf_key AS workflow_key
     FROM service_offerings o
     LEFT JOIN service_catalog_categories c ON c.id = o.catalog_category_id
     LEFT JOIN support_groups sg ON sg.id = o.default_support_group_id
     LEFT JOIN wf_definitions wf ON wf.id = o.workflow_definition_id
     WHERE o.tenant_id = ? ${includeInactive ? '' : 'AND o.is_active = 1'}
     ORDER BY o.sort_order ASC, o.id ASC`,
    tenantId
  ).map((o) => ({
    ...o,
    form_schema: parseJson(o.form_schema_json, []),
    approval_flow: parseJson(o.approval_flow_json, []),
    fulfillment_template: parseJson(o.fulfillment_template_json, []),
  }));
  res.json({ categories, offerings });
});

router.post('/catalog/ai-draft', requireAuth, async (req, res) => {
  if (!hasPermission(req.user, 'admin:manage')) {
    return res.status(403).json({ error: '仅管理员可使用 AI 生成服务目录项' });
  }
  const prompt = String(req.body?.prompt || '').trim();
  if (!prompt) return res.status(400).json({ error: '请描述你要新增的服务请求' });

  const tenantId = req.user.tenant_id || 'default';
  const categories = queryAll('SELECT id, code, name FROM service_catalog_categories WHERE tenant_id = ?', tenantId);
  const groups = queryAll('SELECT id, code, name FROM support_groups WHERE tenant_id = ?', tenantId);

  const llm = getActiveLlmModel(null, tenantId);
  if (llm && llm.isConfigured) {
    try {
      const sys = `你是 ITSM 服务目录架构师。根据管理员描述生成一个服务目录项 JSON（不要 markdown 代码块）：
{
  "code": "SR-XXXX",
  "name": "服务项名称",
  "short_desc": "一句话简介",
  "description": "详细说明",
  "catalog_category_id": ${categories[0]?.id || 1},
  "default_support_group_id": ${groups[0]?.id || 1},
  "estimated_delivery_hours": 16,
  "form_schema": [{"key":"field_1","label":"字段名","type":"text|select|textarea|date","required":true,"options":["可选1","可选2"],"placeholder":""}],
  "approval_flow": [{"step_order":1,"step_name":"直属主管审批","approver_type":"direct_manager","mode":"serial"}],
  "fulfillment_template": [{"seq_order":1,"execution_mode":"serial|parallel","title":"任务标题","support_group_code":"SG-APP","description":"任务说明"}]
}
可选目录分类: ${categories.map((c) => `${c.id}=${c.name}`).join(', ')}
可选支持组: ${groups.map((g) => `${g.id}/${g.code}=${g.name}`).join(', ')}
approver_type 可选: direct_manager | support_group_lead`;
      const { message } = await callChatWithTools({
        model: llm,
        messages: [
          { role: 'system', content: sys },
          { role: 'user', content: prompt },
        ],
        temperature: 0.2,
      });
      const raw = String(message.content || '').replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      const parsed = JSON.parse(raw);
      return res.json({ engine: llm.name, draft: parsed });
    } catch {}
  }

  // Built-in intelligent fallback generator so it works out of the box
  const nameMatch = prompt.match(/[「『"']([^「『"'」』]{2,24})[」』"']/) || prompt.match(/(?:新增|创建|加一个|添加)(?:一个)?([^\s，,。]{3,18})/);
  const name = (nameMatch ? nameMatch[1] : prompt.slice(0, 18)).replace(/服务请求|服务$/g, '').trim() + '申请';
  const isNetwork = /VPN|网络|防火墙|域名|端口/i.test(prompt);
  const isHardware = /电脑|显示器|设备|手机|硬件|办公/i.test(prompt);
  const isApp = /Git|ERP|OA|CRM|数据库|仓库|系统|账号|权限/i.test(prompt);

  const sgCode = isNetwork ? 'SG-NET' : isHardware ? 'SG-DESK' : isApp ? 'SG-APP' : 'SG-DESK';
  const sgRow = groups.find((g) => g.code === sgCode) || groups[0];
  const catCode = isHardware ? 'CAT-HARDWARE' : isNetwork || isApp ? 'CAT-ACCESS' : 'CAT-COLLAB';
  const catRow = categories.find((c) => c.code === catCode) || categories[0];

  const needTwoLevel = /(二级|两级|主管.*负责人|复核|安全审批|应用负责人)/i.test(prompt);
  const noApproval = /(免审批|无需审批|直接办理)/i.test(prompt);

  const draft = {
    code: `SR-${Date.now().toString(36).slice(-4).toUpperCase()}`,
    name,
    short_desc: prompt.slice(0, 60),
    description: `基于业务需求自动生成：${prompt}`,
    catalog_category_id: catRow?.id || 1,
    default_support_group_id: sgRow?.id || 1,
    estimated_delivery_hours: isHardware ? 48 : 16,
    is_featured: true,
    form_schema: [
      { key: 'target_name', label: isApp ? '目标系统 / 仓库名称' : '申请对象名称', type: 'text', required: true, placeholder: '请填写具体名称' },
      { key: 'access_level', label: isHardware ? '规格要求' : '权限级别 / 可见性', type: 'select', required: true, options: isHardware ? ['标准配置', '高性能配置'] : ['只读 / 内部可见', '读写 / 开发者', '管理员权限'] },
      { key: 'expected_date', label: '期望完成日期', type: 'date', required: false },
      { key: 'reason', label: '业务申请理由', type: 'textarea', required: true, placeholder: '简述业务背景与使用说明' },
    ],
    approval_flow: noApproval
      ? []
      : [
          { step_order: 1, step_name: '直属主管审批', approver_type: 'direct_manager', mode: 'serial' },
          ...(needTwoLevel
            ? [{ step_order: 2, step_name: 'IT 专业组负责人审批', approver_type: 'support_group_lead', support_group_code: sgCode, mode: 'serial' }]
            : []),
        ],
    fulfillment_template: [
      { seq_order: 1, execution_mode: 'serial', title: `执行${name}资源配置与开通`, support_group_code: sgCode, description: '按申请表单核对规范并完成配置。' },
      { seq_order: 2, execution_mode: 'serial', title: '通知申请人验收并确认生效', support_group_code: sgCode, description: '发送使用指引并确认权限或资源正常可用。' },
    ],
  };

  res.json({ engine: 'smart_draft', draft });
});

router.post('/catalog/offerings', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'admin:manage')) {
    return res.status(403).json({ error: '仅管理员可维护服务目录' });
  }
  const b = req.body || {};
  if (!b.name || !b.code || !b.catalog_category_id) {
    return res.status(400).json({ error: '请填写服务项名称、编码与所属目录分类' });
  }
  const ts = nowIso();
  const r = execute(
    `INSERT INTO service_offerings (
      tenant_id, catalog_category_id, code, name, short_desc, description, icon,
      estimated_delivery_hours, default_support_group_id, workflow_definition_id, form_schema_json,
      approval_flow_json, fulfillment_template_json, is_featured, is_active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    req.user.tenant_id || 'default',
    Number(b.catalog_category_id),
    String(b.code).trim().toUpperCase(),
    String(b.name).trim(),
    String(b.short_desc || ''),
    String(b.description || ''),
    String(b.icon || 'FileCheck'),
    Number(b.estimated_delivery_hours || 24),
    b.default_support_group_id ? Number(b.default_support_group_id) : null,
    b.workflow_definition_id ? Number(b.workflow_definition_id) : null,
    JSON.stringify(b.form_schema || []),
    JSON.stringify(b.approval_flow || []),
    JSON.stringify(b.fulfillment_template || []),
    b.is_featured ? 1 : 0,
    ts,
    ts
  );
  recordAudit({ req, action: 'catalog.create', entityType: 'service_offering', entityId: Number(r.lastInsertRowid), summary: `新增服务目录项：${b.name}` });
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.patch('/catalog/offerings/:id', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'admin:manage')) {
    return res.status(403).json({ error: '仅管理员可维护服务目录' });
  }
  const id = Number(req.params.id);
  const b = req.body || {};
  const existing = queryOne('SELECT * FROM service_offerings WHERE id = ?', id);
  if (!existing) return res.status(404).json({ error: '服务项不存在' });

  execute(
    `UPDATE service_offerings SET
      catalog_category_id = ?, name = ?, short_desc = ?, description = ?, icon = ?,
      estimated_delivery_hours = ?, default_support_group_id = ?, workflow_definition_id = ?,
      form_schema_json = ?, approval_flow_json = ?, fulfillment_template_json = ?,
      is_featured = ?, is_active = ?, updated_at = ?
     WHERE id = ?`,
    b.catalog_category_id ? Number(b.catalog_category_id) : existing.catalog_category_id,
    b.name !== undefined ? String(b.name) : existing.name,
    b.short_desc !== undefined ? String(b.short_desc) : existing.short_desc,
    b.description !== undefined ? String(b.description) : existing.description,
    b.icon !== undefined ? String(b.icon) : existing.icon,
    b.estimated_delivery_hours !== undefined ? Number(b.estimated_delivery_hours) : existing.estimated_delivery_hours,
    b.default_support_group_id !== undefined ? (b.default_support_group_id ? Number(b.default_support_group_id) : null) : existing.default_support_group_id,
    b.workflow_definition_id !== undefined ? (b.workflow_definition_id ? Number(b.workflow_definition_id) : null) : existing.workflow_definition_id,
    b.form_schema !== undefined ? JSON.stringify(b.form_schema) : existing.form_schema_json,
    b.approval_flow !== undefined ? JSON.stringify(b.approval_flow) : existing.approval_flow_json,
    b.fulfillment_template !== undefined ? JSON.stringify(b.fulfillment_template) : existing.fulfillment_template_json,
    b.is_featured !== undefined ? (b.is_featured ? 1 : 0) : existing.is_featured,
    b.is_active !== undefined ? (b.is_active ? 1 : 0) : existing.is_active,
    nowIso(),
    id
  );
  recordAudit({ req, action: 'catalog.update', entityType: 'service_offering', entityId: id, summary: `更新服务目录项：${b.name || existing.name}` });
  res.json({ ok: true });
});

// ---------------- Service Requests ----------------

function enrichRequest(row) {
  if (!row) return null;
  const isDone = ['fulfilled', 'closed', 'cancelled', 'rejected'].includes(row.status);
  const isWaitingApproval = ['submitted', 'pending_approval'].includes(row.status);
  return {
    ...row,
    form_data: parseJson(row.form_data_json, {}),
    custom_fields: parseJson(row.custom_fields_json, {}),
    slaState: isWaitingApproval
      ? { state: 'paused', remainingMs: null, percentUsed: 0, pauseLabel: '审批中(未计SLA)' }
      : evaluateSlaStatus(row.sla_due, row.created_at, {
          completedAt: isDone ? row.fulfilled_at || row.closed_at || row.updated_at : null,
        }),
  };
}

router.get('/requests', requireAuth, (req, res) => {
  const { view = 'all', status, search } = req.query;
  const scope = buildTicketScopeClause(req.user, 'sr');
  const clauses = [scope.sql];
  const params = [...scope.params];

  if (view === 'my_submitted') {
    clauses.push('(sr.requester_id = ? OR sr.requested_for_id = ?)');
    params.push(req.user.id, req.user.id);
  } else if (view === 'mine') {
    clauses.push('sr.assignee_id = ?');
    params.push(req.user.id);
  } else if (view === 'pending_approval') {
    clauses.push("sr.status = 'pending_approval'");
  } else if (view === 'in_fulfillment') {
    clauses.push("sr.status = 'in_fulfillment'");
  }

  if (status && status !== 'all') {
    clauses.push('sr.status = ?');
    params.push(status);
  }
  if (search && String(search).trim()) {
    const kw = `%${String(search).trim()}%`;
    clauses.push('(sr.ticket_no LIKE ? OR sr.title LIKE ? OR o.name LIKE ?)');
    params.push(kw, kw, kw);
  }
  if (req.query.filters) {
    applyCustomFilters(req.query.filters, {
      alias: 'sr',
      slaCol: 'request',
      allowedColumns: new Set([
        'status', 'offering_id', 'support_group_id', 'assignee_id', 'requester_id', 'approval_status', 'title',
      ]),
      clauses,
      params,
    });
  }

  const rows = queryAll(
    `SELECT sr.*, o.name AS offering_name, o.code AS offering_code, o.icon AS offering_icon,
            u.full_name AS requester_name, a.full_name AS assignee_name, sg.name AS support_group_name
     FROM service_requests sr
     LEFT JOIN service_offerings o ON o.id = sr.offering_id
     LEFT JOIN users u ON u.id = sr.requester_id
     LEFT JOIN users a ON a.id = sr.assignee_id
     LEFT JOIN support_groups sg ON sg.id = sr.support_group_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY sr.created_at DESC
     LIMIT 200`,
    ...params
  );

  res.json({ requests: rows.map(enrichRequest) });
});

router.post('/requests', requireAuth, async (req, res) => {
  try {
    const b = req.body || {};
    const offeringId = Number(b.offering_id);
    const offering = queryOne('SELECT * FROM service_offerings WHERE id = ? AND is_active = 1', offeringId);
    if (!offering) return res.status(404).json({ error: '所选服务目录项不存在或已下线' });

    const parsedOffering = {
      ...offering,
      form_schema: parseJson(offering.form_schema_json, []),
      approval_flow: parseJson(offering.approval_flow_json, []),
      fulfillment_template: parseJson(offering.fulfillment_template_json, []),
    };

    const formData = b.form_data && typeof b.form_data === 'object' ? b.form_data : {};
    const customFields = b.custom_fields && typeof b.custom_fields === 'object' ? b.custom_fields : {};
    const requesterId = b.requester_id && hasPermission(req.user, 'console:access')
      ? Number(b.requester_id)
      : req.user.id;
    const requestedForId = b.requested_for_id ? Number(b.requested_for_id) : requesterId;
    const requesterUser = queryOne('SELECT full_name FROM users WHERE id = ?', requesterId);

    let draft = {
      title: String(b.title || `${offering.name} - ${requesterUser?.full_name || req.user.full_name}`).trim(),
      description: String(b.description || '').trim(),
      form_data: formData,
      custom_fields: customFields,
    };

    const hookCtx = {
      user: req.user,
      findUser(queryText) {
        const q = String(queryText || '').trim();
        if (!q) return null;
        return queryOne(
          "SELECT id, username, full_name, email, phone, department_id FROM users WHERE status = 'active' AND (full_name = ? OR username = ? OR email = ?)",
          q, q, q
        );
      },
    };
    const hookRes = runRequestHook('beforeCreate', draft, parsedOffering, hookCtx);
    if (hookRes && hookRes.ok === false) {
      return res.status(400).json({ error: hookRes.error || '服务请求表单校验未通过' });
    }
    if (hookRes?.draft) draft = hookRes.draft;

    const now = new Date();
    const ts = now.toISOString();
    const tenantId = req.user.tenant_id || 'default';
    const sla = calculateRequestSla(offering.sla_policy_id, offering.estimated_delivery_hours, now, tenantId);
    const ticketNo = nextTicketNo('REQ');

    const r = execute(
      `INSERT INTO service_requests (
        tenant_id, ticket_no, title, description, offering_id, status,
        requester_id, requested_for_id, support_group_id, form_data_json,
        custom_fields_json, sla_policy_id, sla_due, approval_status,
        created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'submitted', ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
      tenantId, ticketNo, draft.title, draft.description, offering.id,
      requesterId, requestedForId, offering.default_support_group_id || null,
      JSON.stringify(draft.form_data), JSON.stringify(draft.custom_fields),
      sla.policy?.id || null, sla.sla_due, req.user.id, ts, ts
    );
    const reqId = Number(r.lastInsertRowid);

    execute(
      `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
       VALUES (?, 'service_request', ?, 'system_event', ?, ?, ?, 1, ?)`,
      tenantId, reqId, `服务请求 ${ticketNo}（${offering.name}）已提交。`, req.user.id, req.user.full_name, ts
    );

    const createdRow = queryOne('SELECT * FROM service_requests WHERE id = ?', reqId);
    if (offering.workflow_definition_id) {
      const wfInst = await startWorkflowInstance({
        definitionId: offering.workflow_definition_id,
        entityType: 'service_request',
        entityId: reqId,
        entityNo: ticketNo,
        context: {
          ...draft.form_data,
          offering_code: offering.code,
          offering_name: offering.name,
          requester_id: requesterId,
          requested_for_id: requestedForId,
        },
        user: req.user,
        tenantId,
      });
      execute('UPDATE service_requests SET workflow_instance_id = ? WHERE id = ?', wfInst.id, reqId);
    } else {
      await initiateRequestApprovals(createdRow, offering);
    }

    recordAudit({ req, action: 'request.create', entityType: 'service_request', entityId: reqId, summary: `提交服务请求 ${ticketNo}：${draft.title}` });
    const latest = queryOne('SELECT * FROM service_requests WHERE id = ?', reqId);
    return res.status(201).json({ request: enrichRequest(latest) });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/requests/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const row = queryOne(
    `SELECT sr.*, o.name AS offering_name, o.code AS offering_code, o.form_schema_json,
            u.full_name AS requester_name, u.email AS requester_email, d.name AS requester_department,
            rf.full_name AS requested_for_name,
            a.full_name AS assignee_name, sg.name AS support_group_name
     FROM service_requests sr
     LEFT JOIN service_offerings o ON o.id = sr.offering_id
     LEFT JOIN users u ON u.id = sr.requester_id
     LEFT JOIN departments d ON d.id = u.department_id
     LEFT JOIN users rf ON rf.id = sr.requested_for_id
     LEFT JOIN users a ON a.id = sr.assignee_id
     LEFT JOIN support_groups sg ON sg.id = sr.support_group_id
     WHERE sr.id = ?`,
    id
  );
  if (!row) return res.status(404).json({ error: '服务请求不存在' });

  const isAgent = hasPermission(req.user, 'console:access');
  const isApprover = Boolean(
    queryOne(`SELECT 1 FROM approvals WHERE entity_type = 'service_request' AND entity_id = ? AND approver_id = ?`, id, req.user.id)
  );
  if (!isAgent && !isApprover && Number(row.requester_id) !== Number(req.user.id)) {
    return res.status(403).json({ error: '无权查看此服务请求' });
  }

  const approvals = queryAll(
    `SELECT a.*, u.full_name AS approver_name, u.job_title AS approver_title
     FROM approvals a
     LEFT JOIN users u ON u.id = a.approver_id
     WHERE a.entity_type = 'service_request' AND a.entity_id = ?
     ORDER BY a.step_order ASC, a.id ASC`,
    id
  );
  const tasks = queryAll(
    `SELECT t.*, sg.name AS support_group_name, a.full_name AS assignee_name
     FROM tasks t
     LEFT JOIN support_groups sg ON sg.id = t.support_group_id
     LEFT JOIN users a ON a.id = t.assignee_id
     WHERE t.parent_type = 'service_request' AND t.parent_id = ?
     ORDER BY t.seq_order ASC, t.id ASC`,
    id
  );
  const workLogs = queryAll(
    `SELECT * FROM work_logs WHERE entity_type = 'service_request' AND entity_id = ? ${isAgent ? '' : 'AND is_public = 1'} ORDER BY created_at ASC`,
    id
  );

  const workflowInstance = row.workflow_instance_id ? getInstanceDetail(row.workflow_instance_id) : null;

  res.json({
    request: {
      ...enrichRequest(row),
      offering_form_schema: parseJson(row.form_schema_json, []),
    },
    approvals,
    tasks,
    workLogs,
    workflowInstance,
  });
});

router.patch('/requests/:id', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'request:update')) {
    return res.status(403).json({ error: '无权更新服务请求' });
  }
  const id = Number(req.params.id);
  const row = queryOne('SELECT * FROM service_requests WHERE id = ?', id);
  if (!row) return res.status(404).json({ error: '服务请求不存在' });

  const b = req.body || {};
  const ts = nowIso();
  execute(
    `UPDATE service_requests SET
      support_group_id = COALESCE(?, support_group_id),
      assignee_id = ?,
      updated_at = ?
     WHERE id = ?`,
    b.support_group_id ? Number(b.support_group_id) : null,
    b.assignee_id !== undefined ? (b.assignee_id ? Number(b.assignee_id) : null) : row.assignee_id,
    ts,
    id
  );
  res.json({ ok: true });
});

router.post('/requests/:id/fulfill', requireAuth, async (req, res) => {
  if (!hasPermission(req.user, 'request:fulfill')) {
    return res.status(403).json({ error: '无权完成履行' });
  }
  const id = Number(req.params.id);
  const row = queryOne('SELECT * FROM service_requests WHERE id = ?', id);
  if (!row) return res.status(404).json({ error: '服务请求不存在' });
  const notes = String(req.body?.notes || '服务请求已办理完成并交付。').trim();
  const ts = nowIso();
  execute(
    `UPDATE service_requests SET status = 'fulfilled', fulfilled_at = ?, assignee_id = COALESCE(assignee_id, ?), updated_at = ? WHERE id = ?`,
    ts, req.user.id, ts, id
  );
  execute(
    `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
     VALUES (?, 'service_request', ?, 'status_change', ?, ?, ?, 1, ?)`,
    row.tenant_id, id, `已标记为「已交付」：${notes}`, req.user.id, req.user.full_name, ts
  );
  await dispatchEventNotification({
    eventCode: 'request.fulfilled',
    recipientUserIds: [row.requester_id],
    vars: { ticket_no: row.ticket_no, title: row.title },
    entityType: 'service_request',
    entityId: id,
    tenantId: row.tenant_id,
  });
  recordAudit({ req, action: 'request.fulfill', entityType: 'service_request', entityId: id, summary: `完成服务请求 ${row.ticket_no}` });
  res.json({ ok: true });
});

router.post('/requests/:id/logs', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const row = queryOne('SELECT * FROM service_requests WHERE id = ?', id);
  if (!row) return res.status(404).json({ error: '服务请求不存在' });
  const content = String(req.body?.content || '').trim();
  if (!content) return res.status(400).json({ error: '请输入留言内容' });
  const isAgent = hasPermission(req.user, 'console:access');
  const isPublic = isAgent ? (req.body?.is_public === false ? 0 : 1) : 1;
  const ts = nowIso();
  const r = execute(
    `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
     VALUES (?, 'service_request', ?, ?, ?, ?, ?, ?, ?)`,
    row.tenant_id, id, isPublic ? 'public_comment' : 'internal_note', content, req.user.id, req.user.full_name, isPublic, ts
  );
  res.status(201).json({ log: queryOne('SELECT * FROM work_logs WHERE id = ?', Number(r.lastInsertRowid)) });
});

router.post('/requests/:id/csat', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const row = queryOne('SELECT * FROM service_requests WHERE id = ?', id);
  if (!row) return res.status(404).json({ error: '服务请求不存在' });
  const score = Math.min(5, Math.max(1, Number(req.body?.score || 5)));
  const comment = String(req.body?.comment || '').trim();
  const ts = nowIso();
  execute(
    `UPDATE service_requests SET csat_score = ?, csat_comment = ?, status = 'closed', closed_at = COALESCE(closed_at, ?), updated_at = ? WHERE id = ?`,
    score, comment, ts, ts, id
  );
  res.json({ ok: true });
});

router.post('/requests/:id/cancel', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const row = queryOne('SELECT * FROM service_requests WHERE id = ?', id);
  if (!row) return res.status(404).json({ error: '服务请求不存在' });
  if (Number(row.requester_id) !== Number(req.user.id) && req.user.role_code !== 'admin') {
    return res.status(403).json({ error: '仅申请人或管理员可撤回申请' });
  }
  if (!['submitted', 'pending_approval'].includes(row.status)) {
    return res.status(400).json({ error: '当前状态不可撤回（已进入办理或已完成）' });
  }
  const ts = nowIso();
  execute(`UPDATE service_requests SET status = 'cancelled', approval_status = 'cancelled', updated_at = ? WHERE id = ?`, ts, id);
  execute(`UPDATE approvals SET status = 'skipped', action_token = '', decided_at = ? WHERE entity_type = 'service_request' AND entity_id = ? AND status IN ('pending','waiting')`, ts, id);
  execute(
    `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
     VALUES (?, 'service_request', ?, 'status_change', ?, ?, ?, 1, ?)`,
    row.tenant_id, id, `${req.user.full_name} 主动撤回了此服务申请。`, req.user.id, req.user.full_name, ts
  );
  res.json({ ok: true });
});

// ---------------- Approvals ----------------

router.get('/approvals/pending', requireAuth, (req, res) => {
  const rows = queryAll(
    `SELECT a.id AS approval_id, a.step_order, a.step_name, a.status AS approval_status, a.created_at AS approval_created_at,
            sr.id AS request_id, sr.ticket_no, sr.title, sr.description, sr.form_data_json, sr.created_at,
            o.name AS offering_name, o.form_schema_json,
            u.full_name AS requester_name, d.name AS requester_department
     FROM approvals a
     JOIN service_requests sr ON sr.id = a.entity_id
     LEFT JOIN service_offerings o ON o.id = sr.offering_id
     LEFT JOIN users u ON u.id = sr.requester_id
     LEFT JOIN departments d ON d.id = u.department_id
     WHERE a.approver_id = ? AND a.status = 'pending'
     ORDER BY a.created_at ASC`,
    req.user.id
  ).map((r) => ({
    ...r,
    form_data: parseJson(r.form_data_json, {}),
    form_schema: parseJson(r.form_schema_json, []),
  }));
  res.json({ approvals: rows });
});

router.post('/approvals/:id/decide', requireAuth, async (req, res) => {
  try {
    const action = req.body?.action === 'reject' ? 'reject' : 'approve';
    const comment = String(req.body?.comment || '').trim();
    const result = await processApprovalDecision(Number(req.params.id), { action, comment }, req.user);
    recordAudit({
      req,
      action: `approval.${action}`,
      entityType: 'service_request',
      entityId: result.requestId,
      summary: `${req.user.full_name} ${action === 'approve' ? '同意' : '驳回'}了服务请求审批`,
    });
    return res.json({ ok: true, ...result });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
  }
});

module.exports = router;
