const crypto = require('node:crypto');
const { CONSOLE_ORIGIN } = require('../config');
const { queryOne, queryAll, execute, parseJson, nowIso } = require('../db');
const { dispatchEventNotification } = require('./notificationService');
const { startRequestFulfillment } = require('./fulfillmentEngine');
const { runRequestHook } = require('./extensionLoader');

function generateActionToken() {
  return crypto.randomBytes(18).toString('hex');
}

function tokenExpiryIso() {
  return new Date(Date.now() + 7 * 86400000).toISOString();
}

/**
 * Dynamic Approver Resolver supporting:
 * - direct_manager: requester's direct line manager
 * - assignee_manager: executor/assignee's direct line manager
 * - support_group_lead: lead of target support group
 * - approval_group: ALL active members of a group (e.g. SG-CAB, supports mode='any' 或签 / 'all' 会签!)
 * - role: all active users with a given role_code
 * - specific_user: fixed user id(s)
 */
function resolveApproverUserIds(step, { requester, assignee = null }, tenantId = 'default') {
  if (step.approver_type === 'direct_manager') {
    if (requester?.manager_id) return [Number(requester.manager_id)];
    if (requester?.department_id) {
      const dept = queryOne('SELECT manager_user_id FROM departments WHERE id = ?', requester.department_id);
      if (dept?.manager_user_id && Number(dept.manager_user_id) !== Number(requester.id)) {
        return [Number(dept.manager_user_id)];
      }
    }
    const lead = queryOne(
      "SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE u.tenant_id = ? AND r.code IN ('group_lead','admin') ORDER BY u.id ASC LIMIT 1",
      tenantId
    );
    return lead ? [Number(lead.id)] : [];
  }

  if (step.approver_type === 'assignee_manager') {
    if (assignee?.manager_id) return [Number(assignee.manager_id)];
    const lead = queryOne(
      "SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE u.tenant_id = ? AND r.code IN ('group_lead','admin') ORDER BY u.id ASC LIMIT 1",
      tenantId
    );
    return lead ? [Number(lead.id)] : [];
  }

  if (step.approver_type === 'support_group_lead') {
    const sg = queryOne(
      'SELECT lead_user_id FROM support_groups WHERE tenant_id = ? AND code = ?',
      tenantId,
      step.support_group_code
    );
    return sg?.lead_user_id ? [Number(sg.lead_user_id)] : [];
  }

  if (step.approver_type === 'approval_group') {
    const sg = queryOne(
      'SELECT id FROM support_groups WHERE tenant_id = ? AND code = ?',
      tenantId,
      step.support_group_code || 'SG-CAB'
    );
    if (!sg) return [];
    const members = queryAll(
      `SELECT u.id FROM support_group_members sgm JOIN users u ON u.id = sgm.user_id WHERE sgm.support_group_id = ? AND u.status = 'active'`,
      sg.id
    );
    return members.map((m) => Number(m.id));
  }

  if (step.approver_type === 'role') {
    const rows = queryAll(
      'SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE u.tenant_id = ? AND r.code = ? AND u.status = "active"',
      tenantId,
      step.role_code
    );
    return rows.map((r) => Number(r.id));
  }

  if (step.approver_type === 'specific_user') {
    if (Array.isArray(step.approver_user_ids)) return step.approver_user_ids.map(Number).filter(Boolean);
    if (step.approver_user_id) return [Number(step.approver_user_id)];
  }
  return [];
}

async function initiateRequestApprovals(requestRow, offering) {
  const flow = parseJson(offering?.approval_flow_json, []);
  if (!Array.isArray(flow) || flow.length === 0) {
    execute(
      `UPDATE service_requests SET approval_status = 'not_required', status = 'approved', updated_at = ? WHERE id = ?`,
      nowIso(),
      requestRow.id
    );
    await startRequestFulfillment(requestRow.id, offering);
    return { requiresApproval: false };
  }

  const requester = queryOne('SELECT * FROM users WHERE id = ?', requestRow.requester_id);
  const assignee = requestRow.assignee_id ? queryOne('SELECT * FROM users WHERE id = ?', requestRow.assignee_id) : null;
  const ts = nowIso();
  const sortedSteps = [...flow].sort((a, b) => Number(a.step_order || 1) - Number(b.step_order || 1));
  const firstOrder = Number(sortedSteps[0].step_order || 1);
  const firstStepRecords = [];

  for (const step of sortedSteps) {
    const stepOrder = Number(step.step_order || 1);
    const approverIds = resolveApproverUserIds(step, { requester, assignee }, requestRow.tenant_id);
    const isFirst = stepOrder === firstOrder;
    const mode = step.mode || (step.approver_type === 'approval_group' ? 'any' : 'serial');
    for (const uid of approverIds) {
      const tok = isFirst ? generateActionToken() : '';
      const exp = isFirst ? tokenExpiryIso() : null;
      execute(
        `INSERT INTO approvals (tenant_id, entity_type, entity_id, step_order, step_name, mode, approver_id, status, action_token, token_expires_at, group_code, created_at)
         VALUES (?, 'service_request', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        requestRow.tenant_id || 'default',
        requestRow.id,
        stepOrder,
        step.step_name || `第 ${stepOrder} 级审批`,
        mode,
        uid,
        isFirst ? 'pending' : 'waiting',
        tok,
        exp,
        step.support_group_code || '',
        ts
      );
      if (isFirst) firstStepRecords.push({ uid, tok });
    }
  }

  if (firstStepRecords.length === 0) {
    execute(
      `UPDATE service_requests SET approval_status = 'approved', status = 'approved', updated_at = ? WHERE id = ?`,
      ts,
      requestRow.id
    );
    await startRequestFulfillment(requestRow.id, offering);
    return { requiresApproval: false };
  }

  execute(
    `UPDATE service_requests SET status = 'pending_approval', approval_status = 'pending', current_approval_step = ?, updated_at = ? WHERE id = ?`,
    firstOrder,
    ts,
    requestRow.id
  );

  for (const rec of firstStepRecords) {
    await dispatchEventNotification({
      eventCode: 'request.approval_needed',
      recipientUserIds: [rec.uid],
      vars: {
        ticket_no: requestRow.ticket_no,
        title: requestRow.title,
        offering_name: offering?.name || '',
        requester: requester?.full_name || '',
        approval_url: `${CONSOLE_ORIGIN}/?approveToken=${rec.tok}`,
      },
      entityType: 'service_request',
      entityId: requestRow.id,
      tenantId: requestRow.tenant_id,
    });
  }

  return { requiresApproval: true, firstStepApprovers: firstStepRecords.map((r) => r.uid) };
}

async function processApprovalDecision(approvalId, { action, comment = '', sourceChannel = 'console' }, actor) {
  const approval = queryOne('SELECT * FROM approvals WHERE id = ?', approvalId);
  if (!approval) {
    const err = new Error('审批记录不存在');
    err.status = 404;
    throw err;
  }
  if (approval.status !== 'pending') {
    const err = new Error('该审批节点已处理或尚未到达');
    err.status = 400;
    throw err;
  }
  if (actor && Number(approval.approver_id) !== Number(actor.id) && actor.role_code !== 'admin') {
    const err = new Error('您不是该节点的指定审批人');
    err.status = 403;
    throw err;
  }

  // Handle Change Request CAB Approval cleanly
  if (approval.entity_type === 'change') {
    const ts = nowIso();
    const decidedStatus = action === 'reject' ? 'rejected' : 'approved';
    execute(
      `UPDATE approvals SET status = ?, comment = ?, source_channel = ?, decided_at = ? WHERE id = ?`,
      decidedStatus, comment, sourceChannel, ts, approval.id
    );
    const nextChangeStatus = decidedStatus === 'approved' ? 'scheduled' : 'draft';
    execute('UPDATE change_requests SET status = ?, updated_at = ? WHERE id = ?', nextChangeStatus, ts, approval.entity_id);
    execute(
      `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
       VALUES (?, 'change', ?, 'status_change', ?, ?, ?, 1, ?)`,
      approval.tenant_id || 'default',
      approval.entity_id,
      `CAB 审批「${approval.step_name}」${decidedStatus === 'approved' ? '已同意，变更进入已排期状态' : '已驳回，退回草稿修改'}${comment ? `。意见：${comment}` : ''}`,
      actor?.id || null,
      actor?.full_name || 'CAB 审批人',
      ts
    );
    return { entityType: 'change', requestId: approval.entity_id, finalStatus: nextChangeStatus };
  }

  // Handle DAG-Workflow-Driven Service Request Approval!
  if (approval.wf_instance_id && approval.wf_node_id) {
    const { completeWaitingNode } = require('./workflowEngine');
    const ts = nowIso();
    const sr = queryOne('SELECT * FROM service_requests WHERE id = ?', approval.entity_id);
    if (!sr) throw new Error('关联服务请求不存在');
    const decidedStatus = action === 'reject' ? 'rejected' : 'approved';
    execute(
      `UPDATE approvals SET status = ?, comment = ?, source_channel = ?, decided_at = ? WHERE id = ?`,
      decidedStatus, comment, sourceChannel, ts, approval.id
    );
    execute(
      `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
       VALUES (?, 'service_request', ?, 'status_change', ?, ?, ?, 1, ?)`,
      sr.tenant_id, sr.id,
      `DAG 审批节点「${approval.step_name}」${decidedStatus === 'approved' ? '已同意' : '已驳回'}${comment ? `（意见：${comment}）` : ''}。`,
      actor?.id || null, actor?.full_name || '审批人', ts
    );

    if (decidedStatus === 'rejected') {
      execute(`UPDATE approvals SET status = 'skipped' WHERE wf_instance_id = ? AND wf_node_id = ? AND status = 'pending'`, approval.wf_instance_id, approval.wf_node_id);
      execute(`UPDATE service_requests SET status = 'rejected', approval_status = 'rejected', updated_at = ? WHERE id = ?`, ts, sr.id);
      await completeWaitingNode(approval.wf_instance_id, approval.wf_node_id, 'reject', actor);
      await dispatchEventNotification({
        eventCode: 'request.rejected',
        recipientUserIds: [sr.requester_id],
        vars: { ticket_no: sr.ticket_no, title: sr.title, actor: actor?.full_name || '审批人', comment: comment || '无' },
        entityType: 'service_request',
        entityId: sr.id,
        tenantId: sr.tenant_id,
      });
      return { requestId: sr.id, status: 'rejected', finalStatus: 'rejected' };
    }

    const siblings = queryAll(
      `SELECT * FROM approvals WHERE wf_instance_id = ? AND wf_node_id = ?`,
      approval.wf_instance_id, approval.wf_node_id
    );
    const isAllMode = approval.mode === 'all';
    const nodeSatisfied = isAllMode ? siblings.every((s) => s.status === 'approved') : true;
    if (nodeSatisfied) {
      if (!isAllMode) {
        execute(
          `UPDATE approvals SET status = 'skipped' WHERE wf_instance_id = ? AND wf_node_id = ? AND status = 'pending' AND id != ?`,
          approval.wf_instance_id, approval.wf_node_id, approval.id
        );
      }
      await completeWaitingNode(approval.wf_instance_id, approval.wf_node_id, 'approve', actor);
    }
    const latestSr = queryOne('SELECT status FROM service_requests WHERE id = ?', sr.id);
    const status = latestSr?.status === 'pending_approval' ? 'moved_to_next_step' : 'approved_and_fulfilling';
    return { requestId: sr.id, status, finalStatus: latestSr?.status || 'in_fulfillment' };
  }

  const approverUser = actor || queryOne('SELECT id, full_name FROM users WHERE id = ?', approval.approver_id);
  const reqRow = queryOne('SELECT * FROM service_requests WHERE id = ?', approval.entity_id);
  if (!reqRow) {
    const err = new Error('关联服务请求不存在');
    err.status = 404;
    throw err;
  }

  const hookRes = runRequestHook('beforeApprovalDecision', reqRow, { action, comment }, { actor: approverUser });
  if (hookRes && hookRes.ok === false) {
    const err = new Error(hookRes.error || '审批校验未通过');
    err.status = 400;
    throw err;
  }

  const ts = nowIso();
  const channelLabelMap = {
    console: '运维台',
    portal: 'DWP 门户',
    email_link: '邮件快捷链接',
    email_reply: '邮件回复',
    feishu_card: '飞书卡片',
    wecom_card: '企业微信卡片',
  };
  const chTag = channelLabelMap[sourceChannel] ? `（经由${channelLabelMap[sourceChannel]}）` : '';

  if (action === 'reject') {
    execute(
      `UPDATE approvals SET status = 'rejected', comment = ?, source_channel = ?, action_token = '', decided_at = ? WHERE id = ?`,
      comment,
      sourceChannel,
      ts,
      approval.id
    );
    execute(
      `UPDATE approvals SET status = 'skipped', action_token = '', decided_at = ? WHERE entity_type = ? AND entity_id = ? AND status IN ('pending', 'waiting')`,
      ts,
      approval.entity_type,
      approval.entity_id
    );
    execute(
      `UPDATE service_requests SET status = 'rejected', approval_status = 'rejected', updated_at = ? WHERE id = ?`,
      ts,
      reqRow.id
    );
    execute(
      `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
       VALUES (?, 'service_request', ?, 'status_change', ?, ?, ?, 1, ?)`,
      reqRow.tenant_id,
      reqRow.id,
      `审批节点「${approval.step_name}」已被 ${approverUser.full_name} 驳回${chTag}。理由：${comment}`,
      approverUser.id,
      approverUser.full_name,
      ts
    );

    await dispatchEventNotification({
      eventCode: 'request.rejected',
      recipientUserIds: [reqRow.requester_id],
      vars: { ticket_no: reqRow.ticket_no, title: reqRow.title, actor: approverUser.full_name, comment },
      entityType: 'service_request',
      entityId: reqRow.id,
      tenantId: reqRow.tenant_id,
    });
    return { status: 'rejected', requestId: reqRow.id, sourceChannel };
  }

  // Approve
  execute(
    `UPDATE approvals SET status = 'approved', comment = ?, source_channel = ?, action_token = '', decided_at = ? WHERE id = ?`,
    comment || '同意',
    sourceChannel,
    ts,
    approval.id
  );
  execute(
    `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
     VALUES (?, 'service_request', ?, 'status_change', ?, ?, ?, 1, ?)`,
    reqRow.tenant_id,
    reqRow.id,
    `审批节点「${approval.step_name}」已由 ${approverUser.full_name} 审批通过${chTag}${comment ? `（意见：${comment}）` : ''}。`,
    approverUser.id,
    approverUser.full_name,
    ts
  );

  // If mode === 'any' (或签), skip sibling pending approvals at same step
  if (approval.mode === 'any') {
    execute(
      `UPDATE approvals SET status = 'skipped', action_token = '', decided_at = ? WHERE entity_type = ? AND entity_id = ? AND step_order = ? AND status = 'pending'`,
      ts,
      approval.entity_type,
      approval.entity_id,
      approval.step_order
    );
  }

  const remainingCurrent = queryAll(
    `SELECT * FROM approvals WHERE entity_type = ? AND entity_id = ? AND step_order = ? AND status = 'pending'`,
    approval.entity_type,
    approval.entity_id,
    approval.step_order
  );

  if (remainingCurrent.length > 0) {
    return { status: 'pending_more_approvers', requestId: reqRow.id, sourceChannel };
  }

  // Unlock next waiting step if any
  const nextStepRow = queryOne(
    `SELECT MIN(step_order) AS next_order FROM approvals WHERE entity_type = ? AND entity_id = ? AND status = 'waiting'`,
    approval.entity_type,
    approval.entity_id
  );

  if (nextStepRow && nextStepRow.next_order !== null) {
    const nextOrder = Number(nextStepRow.next_order);
    const waitingRows = queryAll(
      `SELECT id, approver_id FROM approvals WHERE entity_type = ? AND entity_id = ? AND step_order = ? AND status = 'waiting'`,
      approval.entity_type,
      approval.entity_id,
      nextOrder
    );
    const exp = tokenExpiryIso();
    const requester = queryOne('SELECT full_name FROM users WHERE id = ?', reqRow.requester_id);
    const offering = queryOne('SELECT name FROM service_offerings WHERE id = ?', reqRow.offering_id);

    for (const w of waitingRows) {
      const tok = generateActionToken();
      execute(
        `UPDATE approvals SET status = 'pending', action_token = ?, token_expires_at = ? WHERE id = ?`,
        tok,
        exp,
        w.id
      );
      await dispatchEventNotification({
        eventCode: 'request.approval_needed',
        recipientUserIds: [w.approver_id],
        vars: {
          ticket_no: reqRow.ticket_no,
          title: reqRow.title,
          offering_name: offering?.name || '',
          requester: requester?.full_name || '',
          approval_url: `${CONSOLE_ORIGIN}/?approveToken=${tok}`,
        },
        entityType: 'service_request',
        entityId: reqRow.id,
        tenantId: reqRow.tenant_id,
      });
    }
    execute(
      `UPDATE service_requests SET current_approval_step = ?, updated_at = ? WHERE id = ?`,
      nextOrder,
      ts,
      reqRow.id
    );
    return { status: 'moved_to_next_step', nextOrder, requestId: reqRow.id, sourceChannel };
  }

  execute(
    `UPDATE service_requests SET approval_status = 'approved', status = 'approved', updated_at = ? WHERE id = ?`,
    ts,
    reqRow.id
  );
  await dispatchEventNotification({
    eventCode: 'request.approved',
    recipientUserIds: [reqRow.requester_id],
    vars: { ticket_no: reqRow.ticket_no, title: reqRow.title },
    entityType: 'service_request',
    entityId: reqRow.id,
    tenantId: reqRow.tenant_id,
  });

  const offering = queryOne('SELECT * FROM service_offerings WHERE id = ?', reqRow.offering_id);
  const { IS_SANDBOX } = require('../config');
  runRequestHook(
    'afterApproved',
    { ...reqRow, form_data: parseJson(reqRow.form_data_json, {}), custom_fields: parseJson(reqRow.custom_fields_json, {}) },
    offering,
    {
      actor: approverUser,
      sendExternalMessage({ channel = 'sms', to = '', title = '系统通知', content = '' }) {
        execute(
          `INSERT INTO notifications (tenant_id, user_id, recipient_label, channel, event_code, title, content, entity_type, entity_id, status, error_msg, created_at)
           VALUES (?, ?, ?, ?, 'hook.external_message', ?, ?, 'service_request', ?, ?, ?, ?)`,
          reqRow.tenant_id || 'default',
          reqRow.requester_id,
          String(to || '外部接收人'),
          String(channel || 'sms'),
          String(title),
          String(content),
          reqRow.id,
          IS_SANDBOX ? 'sandbox_intercepted' : 'simulated',
          IS_SANDBOX ? '沙盒预览模式已安全拦截外发短信/消息' : '已触发外发消息队列',
          nowIso()
        );
      },
    }
  );
  await startRequestFulfillment(reqRow.id, offering);
  return { status: 'approved_and_fulfilling', requestId: reqRow.id, sourceChannel };
}

function delegateApproval(approvalId, targetUserId, actor, reason = '') {
  const approval = queryOne('SELECT * FROM approvals WHERE id = ?', approvalId);
  if (!approval || approval.status !== 'pending') {
    const err = new Error('审批节点不存在或不可转审');
    err.status = 400;
    throw err;
  }
  if (Number(approval.approver_id) !== Number(actor.id) && actor.role_code !== 'admin') {
    const err = new Error('无权转审该节点');
    err.status = 403;
    throw err;
  }
  const target = queryOne('SELECT id, full_name FROM users WHERE id = ? AND status = "active"', Number(targetUserId));
  if (!target) {
    const err = new Error('目标转审人不存在');
    err.status = 404;
    throw err;
  }
  const newTok = generateActionToken();
  execute(
    `UPDATE approvals SET approver_id = ?, delegated_from_id = ?, action_token = ?, token_expires_at = ? WHERE id = ?`,
    target.id,
    approval.approver_id,
    newTok,
    tokenExpiryIso(),
    approval.id
  );
  execute(
    `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
     VALUES (?, ?, ?, 'status_change', ?, ?, ?, 1, ?)`,
    approval.tenant_id,
    approval.entity_type,
    approval.entity_id,
    `${actor.full_name} 将审批节点「${approval.step_name}」转审给 ${target.full_name}${reason ? `（说明：${reason}）` : ''}。`,
    actor.id,
    actor.full_name,
    nowIso()
  );
  return { ok: true, targetName: target.full_name };
}

module.exports = {
  initiateRequestApprovals,
  processApprovalDecision,
  delegateApproval,
  generateActionToken,
};
