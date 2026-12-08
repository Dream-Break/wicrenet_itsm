const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const multer = require('multer');
const { UPLOADS_DIR } = require('../config');
const { queryAll, queryOne, execute, parseJson, nowIso } = require('../db');
const { nextTicketNo } = require('../db/schema');
const { requireAuth, hasPermission, buildTicketScopeClause } = require('../middleware/auth');
const { recordAudit } = require('../middleware/audit');
const {
  computePriority,
  calculateIncidentSla,
  evaluateSlaStatus,
  resumePausedSla,
} = require('../services/slaEngine');
const { loadExtensions, runIncidentHook } = require('../services/extensionLoader');
const { dispatchEventNotification } = require('../services/notificationService');
const { applyCustomFilters } = require('../utils/filterBuilder');
const { resolveAutoAssignment } = require('../services/assignmentEngine');
const { computeImpactAnalysis } = require('../services/cmdbEngine');
const { recordFieldChanges, getFieldAudits } = require('../services/fieldAuditService');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
const upload = multer({
  dest: UPLOADS_DIR,
  limits: { fileSize: 15 * 1024 * 1024 },
});

const router = express.Router();

function resolveAutoSupportGroup(categoryId, tenantId = 'default') {
  if (!categoryId) return null;
  const cat = queryOne('SELECT * FROM categories WHERE id = ?', categoryId);
  if (!cat) return null;

  // 1. Check extension workflow.rules.json autoAssignmentRules
  const ext = loadExtensions();
  const rules = ext.workflowRules?.autoAssignmentRules || [];
  for (const rule of rules) {
    if (!rule.enabled) continue;
    const prefix = rule.match?.categoryCodePrefix;
    if (prefix && String(cat.code || '').startsWith(prefix) && rule.targetSupportGroupCode) {
      const sg = queryOne(
        'SELECT id FROM support_groups WHERE tenant_id = ? AND code = ? AND is_active = 1',
        tenantId,
        rule.targetSupportGroupCode
      );
      if (sg) return sg.id;
    }
  }
  return cat.default_support_group_id || null;
}

function enrichIncident(row, warnPct = 80) {
  if (!row) return null;
  const isDone = ['resolved', 'closed', 'cancelled'].includes(row.status);
  return {
    ...row,
    custom_fields: parseJson(row.custom_fields_json, {}),
    responseSla: evaluateSlaStatus(row.sla_response_due, row.created_at, {
      pausedAt: row.sla_paused_at,
      completedAt: row.first_response_at || (isDone ? row.resolved_at || row.updated_at : null),
      warningPct: warnPct,
    }),
    resolutionSla: evaluateSlaStatus(row.sla_resolution_due, row.created_at, {
      pausedAt: row.sla_paused_at,
      completedAt: isDone ? row.resolved_at || row.closed_at || row.updated_at : null,
      warningPct: warnPct,
    }),
  };
}

router.get('/', requireAuth, (req, res) => {
  const { view = 'all', status, priority, category_id, support_group_id, search } = req.query;
  const scope = buildTicketScopeClause(req.user, 'i');
  const clauses = [scope.sql];
  const params = [...scope.params];

  if (view === 'mine') {
    clauses.push('i.assignee_id = ?');
    params.push(req.user.id);
  } else if (view === 'my_submitted') {
    clauses.push('i.requester_id = ?');
    params.push(req.user.id);
  } else if (view === 'unassigned') {
    clauses.push("i.assignee_id IS NULL AND i.status NOT IN ('resolved', 'closed', 'cancelled')");
  } else if (view === 'group') {
    const gids = req.user.supportGroupIds || [];
    if (gids.length > 0) {
      clauses.push(`i.support_group_id IN (${gids.map(() => '?').join(',')})`);
      params.push(...gids);
    }
  } else if (view === 'major') {
    clauses.push('i.is_major = 1');
  } else if (view === 'sla_breached') {
    clauses.push("(i.sla_resolution_breached = 1 OR (i.status NOT IN ('resolved','closed','cancelled','pending') AND i.sla_resolution_due < ?))");
    params.push(nowIso());
  }

  if (status && status !== 'all') {
    if (status === 'active') {
      clauses.push("i.status NOT IN ('closed', 'cancelled')");
    } else {
      clauses.push('i.status = ?');
      params.push(status);
    }
  }
  if (priority && priority !== 'all') {
    clauses.push('i.priority = ?');
    params.push(priority);
  }
  if (category_id) {
    clauses.push('i.category_id = ?');
    params.push(Number(category_id));
  }
  if (support_group_id) {
    clauses.push('i.support_group_id = ?');
    params.push(Number(support_group_id));
  }
  if (search && String(search).trim()) {
    const kw = `%${String(search).trim()}%`;
    clauses.push('(i.ticket_no LIKE ? OR i.title LIKE ? OR i.description LIKE ?)');
    params.push(kw, kw, kw);
  }
  if (req.query.filters) {
    applyCustomFilters(req.query.filters, {
      alias: 'i',
      slaCol: 'incident',
      allowedColumns: new Set([
        'status', 'priority', 'impact', 'urgency', 'category_id',
        'support_group_id', 'assignee_id', 'requester_id', 'source', 'is_major', 'title',
      ]),
      clauses,
      params,
    });
  }

  const rows = queryAll(
    `SELECT i.*, u.full_name AS requester_name, u.email AS requester_email,
            a.full_name AS assignee_name, sg.name AS support_group_name,
            c.name AS category_name, c.code AS category_code,
            m.ticket_no AS master_ticket_no
     FROM incidents i
     LEFT JOIN users u ON u.id = i.requester_id
     LEFT JOIN users a ON a.id = i.assignee_id
     LEFT JOIN support_groups sg ON sg.id = i.support_group_id
     LEFT JOIN categories c ON c.id = i.category_id
     LEFT JOIN incidents m ON m.id = i.master_incident_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY CASE i.status WHEN 'closed' THEN 2 WHEN 'cancelled' THEN 3 ELSE 1 END,
              CASE i.priority WHEN 'P1' THEN 1 WHEN 'P2' THEN 2 WHEN 'P3' THEN 3 ELSE 4 END,
              i.created_at DESC
     LIMIT 200`,
    ...params
  );

  const ext = loadExtensions();
  const warnPct = Number(ext.workflowRules?.slaWarningThresholdPercent || 80);
  res.json({ incidents: rows.map((r) => enrichIncident(r, warnPct)) });
});

router.post('/', requireAuth, async (req, res) => {
  try {
    const body = req.body || {};
    const title = String(body.title || '').trim();
    if (!title) return res.status(400).json({ error: '请输入事件摘要标题' });

    const impact = ['high', 'medium', 'low'].includes(body.impact) ? body.impact : 'medium';
    const urgency = ['high', 'medium', 'low'].includes(body.urgency) ? body.urgency : 'medium';
    const priority = computePriority(impact, urgency);
    const categoryId = body.category_id ? Number(body.category_id) : null;
    const tenantId = req.user.tenant_id || 'default';

    const autoAssign = (!body.support_group_id || !body.assignee_id)
      ? resolveAutoAssignment({ entityType: 'incident', categoryId, priority, tenantId })
      : { support_group_id: null, assignee_id: null, matchedRule: null };

    let supportGroupId = body.support_group_id
      ? Number(body.support_group_id)
      : (autoAssign.support_group_id || resolveAutoSupportGroup(categoryId, tenantId));
    if (!supportGroupId) {
      const desk = queryOne("SELECT id FROM support_groups WHERE tenant_id = ? AND code = 'SG-DESK'", tenantId);
      supportGroupId = desk?.id || null;
    }

    const assigneeId = body.assignee_id ? Number(body.assignee_id) : (autoAssign.assignee_id || null);
    const requesterId = body.requester_id && hasPermission(req.user, 'console:access')
      ? Number(body.requester_id)
      : req.user.id;

    // Validate required custom fields from incident.schema.json
    const ext = loadExtensions();
    const customFields = body.custom_fields && typeof body.custom_fields === 'object' ? body.custom_fields : {};
    for (const f of ext.incidentSchema?.customFields || []) {
      if (f.required) {
        const val = customFields[f.key];
        if (val === undefined || val === null || String(val).trim() === '') {
          return res.status(400).json({ error: `请填写必填字段：${f.label}` });
        }
      }
    }

    let draft = {
      title,
      description: String(body.description || '').trim(),
      impact,
      urgency,
      priority,
      is_major: body.is_major ? 1 : 0,
      master_incident_id: body.master_incident_id ? Number(body.master_incident_id) : null,
      category_id: categoryId,
      requester_id: requesterId,
      support_group_id: supportGroupId,
      assignee_id: assigneeId,
      source: body.source || (hasPermission(req.user, 'console:access') ? 'console' : 'portal'),
      custom_fields: customFields,
    };

    const hookRes = runIncidentHook('beforeCreate', draft, { user: req.user });
    if (hookRes && hookRes.ok === false) {
      return res.status(400).json({ error: hookRes.error || '事件创建校验未通过' });
    }
    if (hookRes?.draft) draft = hookRes.draft;

    const now = new Date();
    const ts = now.toISOString();
    const sla = calculateIncidentSla(draft.priority, now, tenantId);
    const ticketNo = nextTicketNo('INC');
    const initialStatus = draft.assignee_id ? 'assigned' : 'new';

    const r = execute(
      `INSERT INTO incidents (
        tenant_id, ticket_no, title, description, status, impact, urgency, priority,
        is_major, master_incident_id, category_id, requester_id, support_group_id, assignee_id,
        source, sla_policy_id, sla_response_due, sla_resolution_due, custom_fields_json,
        created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      tenantId, ticketNo, draft.title, draft.description, initialStatus,
      draft.impact, draft.urgency, draft.priority, draft.is_major ? 1 : 0, draft.master_incident_id,
      draft.category_id, draft.requester_id, draft.support_group_id, draft.assignee_id,
      draft.source, sla.policy?.id || null, sla.sla_response_due, sla.sla_resolution_due,
      JSON.stringify(draft.custom_fields || {}), req.user.id, ts, ts
    );
    const incId = Number(r.lastInsertRowid);

    const sgRow = draft.support_group_id ? queryOne('SELECT name, lead_user_id FROM support_groups WHERE id = ?', draft.support_group_id) : null;
    execute(
      `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
       VALUES (?, 'incident', ?, 'system_event', ?, ?, ?, 1, ?)`,
      tenantId, incId,
      `事件 ${ticketNo} 已创建（${draft.priority}，影响度:${draft.impact} / 紧急度:${draft.urgency}），分派支持组：${sgRow?.name || '未指定'}。`,
      req.user.id, req.user.full_name, ts
    );

    if (draft.master_incident_id) {
      execute(
        `INSERT INTO ticket_relations (tenant_id, source_type, source_id, target_type, target_id, target_label, relation_type, created_by, created_at)
         VALUES (?, 'incident', ?, 'incident', ?, ?, 'master_child', ?, ?)`,
        tenantId, draft.master_incident_id, incId, ticketNo, req.user.id, ts
      );
    }

    const recipients = [draft.requester_id, draft.assignee_id, sgRow?.lead_user_id].filter(Boolean);
    await dispatchEventNotification({
      eventCode: 'incident.created',
      recipientUserIds: recipients,
      vars: {
        ticket_no: ticketNo,
        title: draft.title,
        priority: draft.priority,
        support_group: sgRow?.name || '待分派',
      },
      entityType: 'incident',
      entityId: incId,
      tenantId,
    });

    recordAudit({ req, action: 'incident.create', entityType: 'incident', entityId: incId, summary: `创建事件 ${ticketNo}：${draft.title}` });

    const created = queryOne('SELECT * FROM incidents WHERE id = ?', incId);
    return res.status(201).json({ incident: enrichIncident(created) });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const inc = queryOne(
    `SELECT i.*, u.full_name AS requester_name, u.email AS requester_email, u.phone AS requester_phone,
            d.name AS requester_department,
            a.full_name AS assignee_name, sg.name AS support_group_name,
            c.name AS category_name, c.code AS category_code,
            sp.name AS sla_policy_name, sp.calendar_type AS sla_calendar_type,
            m.ticket_no AS master_ticket_no, m.title AS master_title
     FROM incidents i
     LEFT JOIN users u ON u.id = i.requester_id
     LEFT JOIN departments d ON d.id = u.department_id
     LEFT JOIN users a ON a.id = i.assignee_id
     LEFT JOIN support_groups sg ON sg.id = i.support_group_id
     LEFT JOIN categories c ON c.id = i.category_id
     LEFT JOIN sla_policies sp ON sp.id = i.sla_policy_id
     LEFT JOIN incidents m ON m.id = i.master_incident_id
     WHERE i.id = ?`,
    id
  );
  if (!inc) return res.status(404).json({ error: '事件不存在' });

  const isAgent = hasPermission(req.user, 'console:access');
  if (!isAgent && Number(inc.requester_id) !== Number(req.user.id) && Number(inc.created_by) !== Number(req.user.id)) {
    return res.status(403).json({ error: '无权查看此事件' });
  }

  const workLogs = queryAll(
    `SELECT * FROM work_logs WHERE entity_type = 'incident' AND entity_id = ? ${isAgent ? '' : 'AND is_public = 1'} ORDER BY created_at ASC`,
    id
  );
  const attachments = queryAll(
    `SELECT * FROM attachments WHERE entity_type = 'incident' AND entity_id = ? ORDER BY created_at DESC`,
    id
  );
  const childIncidents = queryAll(
    `SELECT id, ticket_no, title, status, priority, created_at FROM incidents WHERE master_incident_id = ? ORDER BY created_at DESC`,
    id
  );
  const relations = queryAll(
    `SELECT * FROM ticket_relations WHERE (source_type = 'incident' AND source_id = ?) OR (target_type = 'incident' AND target_id = ?) ORDER BY created_at DESC`,
    id,
    id
  );
  const tasks = queryAll(
    `SELECT t.*, sg.name AS support_group_name, a.full_name AS assignee_name
     FROM tasks t
     LEFT JOIN support_groups sg ON sg.id = t.support_group_id
     LEFT JOIN users a ON a.id = t.assignee_id
     WHERE t.parent_type = 'incident' AND t.parent_id = ?
     ORDER BY t.seq_order ASC, t.id ASC`,
    id
  );

  const ext = loadExtensions();
  const warnPct = Number(ext.workflowRules?.slaWarningThresholdPercent || 80);
  const ciImpact = inc.ci_id ? computeImpactAnalysis(inc.ci_id, 5, inc.tenant_id) : null;
  const fieldAudits = getFieldAudits('incident', id, 40);
  res.json({
    incident: enrichIncident(inc, warnPct),
    workLogs,
    attachments,
    childIncidents,
    relations,
    tasks,
    ciImpact,
    fieldAudits,
  });
});

router.patch('/:id', requireAuth, async (req, res) => {
  if (!hasPermission(req.user, 'incident:update')) {
    return res.status(403).json({ error: '无权编辑事件属性' });
  }
  const id = Number(req.params.id);
  const inc = queryOne('SELECT * FROM incidents WHERE id = ?', id);
  if (!inc) return res.status(404).json({ error: '事件不存在' });

  const body = req.body || {};
  const ts = nowIso();
  const updates = [];
  const params = [];
  const changes = [];

  if (body.title !== undefined && String(body.title).trim()) {
    updates.push('title = ?');
    params.push(String(body.title).trim());
  }
  if (body.description !== undefined) {
    updates.push('description = ?');
    params.push(String(body.description));
  }
  if (body.category_id !== undefined) {
    updates.push('category_id = ?');
    params.push(body.category_id ? Number(body.category_id) : null);
  }
  if (body.is_major !== undefined) {
    updates.push('is_major = ?');
    params.push(body.is_major ? 1 : 0);
  }
  if (body.master_incident_id !== undefined) {
    updates.push('master_incident_id = ?');
    params.push(body.master_incident_id ? Number(body.master_incident_id) : null);
  }
  if (body.ci_id !== undefined) {
    updates.push('ci_id = ?');
    params.push(body.ci_id ? Number(body.ci_id) : null);
  }

  // Impact / Urgency -> Priority + SLA recalculation
  const nextImpact = body.impact || inc.impact;
  const nextUrgency = body.urgency || inc.urgency;
  if (body.impact !== undefined || body.urgency !== undefined) {
    const nextPriority = computePriority(nextImpact, nextUrgency);
    updates.push('impact = ?', 'urgency = ?', 'priority = ?');
    params.push(nextImpact, nextUrgency, nextPriority);
    if (nextPriority !== inc.priority) {
      const sla = calculateIncidentSla(nextPriority, inc.created_at, inc.tenant_id);
      updates.push('sla_policy_id = ?', 'sla_response_due = ?', 'sla_resolution_due = ?');
      params.push(sla.policy?.id || null, sla.sla_response_due, sla.sla_resolution_due);
      changes.push(`优先级由 ${inc.priority} 调整为 ${nextPriority}（已重算 SLA）`);
    }
  }

  let newlyAssignedTo = null;
  if (body.support_group_id !== undefined) {
    const gid = body.support_group_id ? Number(body.support_group_id) : null;
    updates.push('support_group_id = ?');
    params.push(gid);
    if (gid !== inc.support_group_id) {
      const sg = gid ? queryOne('SELECT name FROM support_groups WHERE id = ?', gid) : null;
      changes.push(`支持组变更为「${sg?.name || '未指定'}」`);
    }
  }
  if (body.assignee_id !== undefined) {
    const aid = body.assignee_id ? Number(body.assignee_id) : null;
    updates.push('assignee_id = ?');
    params.push(aid);
    if (aid && aid !== inc.assignee_id) {
      newlyAssignedTo = aid;
      const u = queryOne('SELECT full_name FROM users WHERE id = ?', aid);
      changes.push(`处理人指派给「${u?.full_name || aid}」`);
      if (inc.status === 'new') {
        updates.push("status = 'assigned'");
      }
      if (!inc.first_response_at) {
        updates.push('first_response_at = ?');
        params.push(ts);
      }
    }
  }
  if (body.custom_fields && typeof body.custom_fields === 'object') {
    const merged = { ...parseJson(inc.custom_fields_json, {}), ...body.custom_fields };
    updates.push('custom_fields_json = ?');
    params.push(JSON.stringify(merged));
  }

  if (updates.length === 0) {
    return res.json({ incident: enrichIncident(inc) });
  }

  updates.push('updated_at = ?');
  params.push(ts, id);
  execute(`UPDATE incidents SET ${updates.join(', ')} WHERE id = ?`, ...params);

  const afterRow = queryOne('SELECT * FROM incidents WHERE id = ?', id);
  recordFieldChanges({
    entityType: 'incident',
    entityId: id,
    entityNo: inc.ticket_no,
    before: inc,
    after: afterRow || {},
    fieldLabels: {
      title: '摘要',
      impact: '影响度',
      urgency: '紧急度',
      priority: '优先级',
      category_id: '分类 ID',
      support_group_id: '支持组 ID',
      assignee_id: '处理人 ID',
      ci_id: '关联 CMDB 配置项',
    },
    user: req.user,
    tenantId: inc.tenant_id,
  });

  if (changes.length > 0) {
    execute(
      `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
       VALUES (?, 'incident', ?, 'system_event', ?, ?, ?, 1, ?)`,
      inc.tenant_id, id, changes.join('；'), req.user.id, req.user.full_name, ts
    );
  }

  if (newlyAssignedTo) {
    const assignee = queryOne('SELECT full_name FROM users WHERE id = ?', newlyAssignedTo);
    await dispatchEventNotification({
      eventCode: 'incident.assigned',
      recipientUserIds: [newlyAssignedTo],
      vars: {
        ticket_no: inc.ticket_no,
        title: inc.title,
        priority: inc.priority,
        assignee: assignee?.full_name || '',
      },
      entityType: 'incident',
      entityId: id,
      tenantId: inc.tenant_id,
    });
  }

  recordAudit({ req, action: 'incident.update', entityType: 'incident', entityId: id, summary: `更新事件 ${inc.ticket_no}：${changes.join('；') || '编辑属性'}` });
  const updated = queryOne('SELECT * FROM incidents WHERE id = ?', id);
  res.json({ incident: enrichIncident(updated) });
});

router.post('/:id/transition', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const inc = queryOne('SELECT * FROM incidents WHERE id = ?', id);
  if (!inc) return res.status(404).json({ error: '事件不存在' });

  const body = req.body || {};
  const toStatus = String(body.toStatus || body.status || '').trim();
  const isRequesterConfirmOrReopen =
    Number(inc.requester_id) === Number(req.user.id) &&
    inc.status === 'resolved' &&
    (toStatus === 'closed' || toStatus === 'in_progress');

  if (!isRequesterConfirmOrReopen && !hasPermission(req.user, 'incident:update')) {
    return res.status(403).json({ error: '无权流转此事件状态' });
  }

  const ext = loadExtensions();
  const allowed = ext.workflowRules?.incidentTransitions?.[inc.status] || [];
  if (!allowed.includes(toStatus)) {
    return res.status(400).json({ error: `不允许从状态「${inc.status}」流转到「${toStatus}」` });
  }

  const mergedCustom = {
    ...parseJson(inc.custom_fields_json, {}),
    ...(body.custom_fields && typeof body.custom_fields === 'object' ? body.custom_fields : {}),
  };

  // Validate extension customFields requiredOnStatus
  for (const f of ext.incidentSchema?.customFields || []) {
    if (Array.isArray(f.requiredOnStatus) && f.requiredOnStatus.includes(toStatus)) {
      const val = mergedCustom[f.key];
      if (val === undefined || val === null || String(val).trim() === '') {
        return res.status(400).json({ error: `流转到该状态前必须填写：${f.label}` });
      }
    }
  }

  const transition = {
    fromStatus: inc.status,
    toStatus,
    pending_reason: body.pending_reason || '',
    resolution_code: body.resolution_code || '',
    resolution_notes: body.resolution_notes || '',
    resolveChildren: Boolean(body.resolveChildren),
  };

  const hookRes = runIncidentHook('beforeTransition', inc, transition, { user: req.user });
  if (hookRes && hookRes.ok === false) {
    return res.status(400).json({ error: hookRes.error || '状态流转校验未通过' });
  }

  const ts = nowIso();
  const fields = ['status = ?', 'custom_fields_json = ?', 'updated_at = ?'];
  const params = [toStatus, JSON.stringify(mergedCustom), ts];

  if (!inc.first_response_at && hasPermission(req.user, 'console:access')) {
    fields.push('first_response_at = ?');
    params.push(ts);
  }
  if (!inc.assignee_id && hasPermission(req.user, 'console:access') && ['in_progress', 'resolved'].includes(toStatus)) {
    fields.push('assignee_id = ?');
    params.push(req.user.id);
  }

  // Handle SLA pause / resume
  if (toStatus === 'pending') {
    fields.push('pending_reason = ?', 'sla_paused_at = ?');
    params.push(transition.pending_reason, ts);
  } else if (inc.status === 'pending') {
    const resumed = resumePausedSla(inc);
    fields.push('pending_reason = ?', 'sla_paused_at = ?', 'sla_paused_seconds = ?', 'sla_resolution_due = ?', 'sla_response_due = ?');
    params.push('', null, resumed.sla_paused_seconds, resumed.sla_resolution_due, resumed.sla_response_due);
  }

  if (toStatus === 'resolved') {
    fields.push('resolution_code = ?', 'resolution_notes = ?', 'resolved_at = ?');
    params.push(transition.resolution_code, transition.resolution_notes, ts);
  }
  if (toStatus === 'closed') {
    fields.push('closed_at = ?');
    params.push(ts);
  }

  params.push(id);
  execute(`UPDATE incidents SET ${fields.join(', ')} WHERE id = ?`, ...params);

  const labelMap = {
    new: '新建', assigned: '已分派', in_progress: '处理中', pending: '挂起',
    resolved: '已解决', closed: '已关闭', cancelled: '已取消',
  };
  let logText = `状态由「${labelMap[inc.status] || inc.status}」变更为「${labelMap[toStatus] || toStatus}」`;
  if (toStatus === 'pending' && transition.pending_reason) {
    logText += `（挂起原因：${transition.pending_reason}，SLA 已暂停计时）`;
  }
  if (toStatus === 'resolved') {
    logText += `（解决代码：${transition.resolution_code}）。解决方案：${transition.resolution_notes}`;
  }
  execute(
    `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
     VALUES (?, 'incident', ?, 'status_change', ?, ?, ?, 1, ?)`,
    inc.tenant_id, id, logText, req.user.id, req.user.full_name, ts
  );

  // Batch resolve child incidents if master resolved with resolveChildren
  let resolvedChildrenCount = 0;
  if (toStatus === 'resolved' && transition.resolveChildren) {
    const children = queryAll(
      `SELECT * FROM incidents WHERE master_incident_id = ? AND status NOT IN ('resolved', 'closed', 'cancelled')`,
      id
    );
    for (const ch of children) {
      execute(
        `UPDATE incidents SET status = 'resolved', resolution_code = 'resolved_by_master', resolution_notes = ?, resolved_at = ?, updated_at = ? WHERE id = ?`,
        `随主事件 ${inc.ticket_no} 批量解决：${transition.resolution_notes}`, ts, ts, ch.id
      );
      execute(
        `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
         VALUES (?, 'incident', ?, 'status_change', ?, ?, ?, 1, ?)`,
        ch.tenant_id, ch.id, `随主事件 ${inc.ticket_no} 批量标记为「已解决」。`, req.user.id, req.user.full_name, ts
      );
      resolvedChildrenCount += 1;
    }
  }

  if (toStatus === 'resolved') {
    runIncidentHook('afterResolve', { ...inc, status: 'resolved' }, { user: req.user });
    await dispatchEventNotification({
      eventCode: 'incident.resolved',
      recipientUserIds: [inc.requester_id],
      vars: {
        ticket_no: inc.ticket_no,
        title: inc.title,
        actor: req.user.full_name,
        resolution_notes: transition.resolution_notes,
      },
      entityType: 'incident',
      entityId: id,
      tenantId: inc.tenant_id,
    });
  }

  recordAudit({ req, action: 'incident.transition', entityType: 'incident', entityId: id, summary: `事件 ${inc.ticket_no} ${logText}` });
  const updated = queryOne('SELECT * FROM incidents WHERE id = ?', id);
  res.json({ incident: enrichIncident(updated), resolvedChildrenCount });
});

router.post('/:id/logs', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const inc = queryOne('SELECT * FROM incidents WHERE id = ?', id);
  if (!inc) return res.status(404).json({ error: '事件不存在' });

  const isAgent = hasPermission(req.user, 'console:access');
  if (!isAgent && Number(inc.requester_id) !== Number(req.user.id)) {
    return res.status(403).json({ error: '无权在此事件下留言' });
  }

  const content = String(req.body?.content || '').trim();
  if (!content) return res.status(400).json({ error: '请输入工作日志内容' });

  const isPublic = isAgent ? (req.body?.is_public === false ? 0 : 1) : 1;
  const logType = isPublic ? 'public_comment' : 'internal_note';
  const ts = nowIso();

  const r = execute(
    `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
     VALUES (?, 'incident', ?, ?, ?, ?, ?, ?, ?)`,
    inc.tenant_id, id, logType, content, req.user.id, req.user.full_name, isPublic, ts
  );

  if (isAgent && !inc.first_response_at) {
    execute('UPDATE incidents SET first_response_at = ?, updated_at = ? WHERE id = ?', ts, ts, id);
  } else {
    execute('UPDATE incidents SET updated_at = ? WHERE id = ?', ts, id);
  }

  const log = queryOne('SELECT * FROM work_logs WHERE id = ?', Number(r.lastInsertRowid));
  res.status(201).json({ log });
});

router.post('/:id/attachments', requireAuth, upload.single('file'), (req, res) => {
  const id = Number(req.params.id);
  const inc = queryOne('SELECT * FROM incidents WHERE id = ?', id);
  if (!inc) return res.status(404).json({ error: '事件不存在' });
  if (!req.file) return res.status(400).json({ error: '请上传附件文件' });

  const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
  const ts = nowIso();
  const r = execute(
    `INSERT INTO attachments (tenant_id, entity_type, entity_id, original_name, stored_name, mime_type, size_bytes, uploaded_by, uploaded_by_name, created_at)
     VALUES (?, 'incident', ?, ?, ?, ?, ?, ?, ?, ?)`,
    inc.tenant_id, id, originalName, req.file.filename, req.file.mimetype, req.file.size,
    req.user.id, req.user.full_name, ts
  );
  const att = queryOne('SELECT * FROM attachments WHERE id = ?', Number(r.lastInsertRowid));
  res.status(201).json({ attachment: att });
});

router.post('/:id/relations', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'incident:update')) {
    return res.status(403).json({ error: '无权管理关联信息' });
  }
  const id = Number(req.params.id);
  const inc = queryOne('SELECT * FROM incidents WHERE id = ?', id);
  if (!inc) return res.status(404).json({ error: '事件不存在' });

  const { target_type = 'related', target_id = null, target_ref = '', target_label = '', relation_type = 'related' } = req.body || {};
  if (!target_label && !target_ref && !target_id) {
    return res.status(400).json({ error: '请填写关联对象标识或名称' });
  }
  const ts = nowIso();
  const r = execute(
    `INSERT INTO ticket_relations (tenant_id, source_type, source_id, target_type, target_id, target_ref, target_label, relation_type, created_by, created_at)
     VALUES (?, 'incident', ?, ?, ?, ?, ?, ?, ?, ?)`,
    inc.tenant_id, id, target_type, target_id ? Number(target_id) : null, target_ref, target_label || target_ref, relation_type, req.user.id, ts
  );
  const rel = queryOne('SELECT * FROM ticket_relations WHERE id = ?', Number(r.lastInsertRowid));
  res.status(201).json({ relation: rel });
});

router.post('/:id/csat', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const inc = queryOne('SELECT * FROM incidents WHERE id = ?', id);
  if (!inc) return res.status(404).json({ error: '事件不存在' });
  const score = Math.min(5, Math.max(1, Number(req.body?.score || 5)));
  const comment = String(req.body?.comment || '').trim();
  const ts = nowIso();
  const nextStatus = inc.status === 'resolved' ? 'closed' : inc.status;
  execute(
    `UPDATE incidents SET csat_score = ?, csat_comment = ?, status = ?, closed_at = COALESCE(closed_at, ?), updated_at = ? WHERE id = ?`,
    score, comment, nextStatus, nextStatus === 'closed' ? ts : null, ts, id
  );
  execute(
    `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
     VALUES (?, 'incident', ?, 'system_event', ?, ?, ?, 1, ?)`,
    inc.tenant_id, id, `用户提交了满意度评价：${score} 星${comment ? `（${comment}）` : ''}。`, req.user.id, req.user.full_name, ts
  );
  res.json({ ok: true });
});

router.post('/bulk-assign', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'incident:assign')) {
    return res.status(403).json({ error: '无权批量分派' });
  }
  const { ids = [], support_group_id = null, assignee_id = null } = req.body || {};
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: '请选择至少一条事件' });
  }
  const ts = nowIso();
  for (const rawId of ids) {
    const inc = queryOne('SELECT * FROM incidents WHERE id = ?', Number(rawId));
    if (!inc) continue;
    const nextStatus = inc.status === 'new' && assignee_id ? 'assigned' : inc.status;
    execute(
      `UPDATE incidents SET support_group_id = COALESCE(?, support_group_id), assignee_id = ?, status = ?, updated_at = ? WHERE id = ?`,
      support_group_id ? Number(support_group_id) : null,
      assignee_id ? Number(assignee_id) : null,
      nextStatus,
      ts,
      inc.id
    );
  }
  recordAudit({ req, action: 'incident.bulk_assign', entityType: 'incident', entityId: ids.join(','), summary: `批量分派 ${ids.length} 条事件` });
  res.json({ ok: true, updated: ids.length });
});

// Bulk link selected incidents as children of a Master Incident
router.post('/bulk-merge-master', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'incident:update')) {
    return res.status(403).json({ error: '无权合并关联主事件' });
  }
  const { ids = [], master_incident_id } = req.body || {};
  const masterId = Number(master_incident_id);
  const master = queryOne('SELECT * FROM incidents WHERE id = ?', masterId);
  if (!master) return res.status(404).json({ error: '目标主事件不存在' });
  const targetIds = ids.map(Number).filter((x) => x && x !== masterId);
  if (targetIds.length === 0) return res.status(400).json({ error: '请选择至少一条非主事件本身的子事件' });

  const ts = nowIso();
  execute('UPDATE incidents SET is_major = 1, updated_at = ? WHERE id = ?', ts, masterId);
  for (const cid of targetIds) {
    const ch = queryOne('SELECT * FROM incidents WHERE id = ?', cid);
    if (!ch) continue;
    execute('UPDATE incidents SET master_incident_id = ?, updated_at = ? WHERE id = ?', masterId, ts, cid);
    execute(
      `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
       VALUES (?, 'incident', ?, 'system_event', ?, ?, ?, 1, ?)`,
      ch.tenant_id, cid, `已批量合并关联至主事件 ${master.ticket_no}（${master.title}）。`, req.user.id, req.user.full_name, ts
    );
  }
  recordAudit({ req, action: 'incident.bulk_merge_master', entityType: 'incident', entityId: masterId, summary: `批量关联 ${targetIds.length} 条子事件至主事件 ${master.ticket_no}` });
  res.json({ ok: true, merged: targetIds.length, masterTicketNo: master.ticket_no });
});

// Launch Major Incident War Room (Feishu/WeCom emergency bridge)
router.post('/:id/war-room', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const inc = queryOne('SELECT * FROM incidents WHERE id = ?', id);
  if (!inc) return res.status(404).json({ error: '事件不存在' });
  const ts = nowIso();
  const roomCode = `WAR-${inc.ticket_no}`;
  execute('UPDATE incidents SET is_major = 1, updated_at = ? WHERE id = ?', ts, id);
  execute(
    `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
     VALUES (?, 'incident', ?, 'system_event', ?, ?, ?, 1, ?)`,
    inc.tenant_id, id,
    `已由 ${req.user.full_name} 拉起重大事件应急协同群「${roomCode}」，并同步向相关支持组负责人与值班团队推送应急告警。`,
    req.user.id, req.user.full_name, ts
  );
  const agents = queryAll("SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code IN ('admin','group_lead','engineer') AND u.status = 'active'");
  await dispatchEventNotification({
    eventCode: 'incident.sla_warning',
    recipientUserIds: agents.map((a) => a.id),
    vars: { ticket_no: inc.ticket_no, title: `[应急群 ${roomCode}] ${inc.title}` },
    entityType: 'incident',
    entityId: id,
    tenantId: inc.tenant_id,
  });
  recordAudit({ req, action: 'incident.war_room', entityType: 'incident', entityId: id, summary: `拉起重大事件应急协同群 ${roomCode}` });
  res.json({ ok: true, roomCode });
});

module.exports = router;
