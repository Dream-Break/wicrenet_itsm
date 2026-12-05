const { queryOne, queryAll, execute, parseJson, nowIso } = require('../db');
const { nextTicketNo } = require('../db/schema');
const { dispatchEventNotification } = require('./notificationService');
const { calculateRequestSla } = require('./slaEngine');

async function startRequestFulfillment(requestId, offeringRow) {
  const reqRow = queryOne('SELECT * FROM service_requests WHERE id = ?', requestId);
  if (!reqRow) return;
  const offering = offeringRow || queryOne('SELECT * FROM service_offerings WHERE id = ?', reqRow.offering_id);
  const template = parseJson(offering?.fulfillment_template_json, []);
  const now = new Date();
  const ts = now.toISOString();

  // ITIL Best Practice: Fulfillment SLA clock starts ONLY after approvals complete!
  const freshSla = calculateRequestSla(
    offering?.sla_policy_id || reqRow.sla_policy_id,
    offering?.estimated_delivery_hours || 24,
    now,
    reqRow.tenant_id || 'default'
  );

  execute(
    `UPDATE service_requests SET status = 'in_fulfillment', sla_due = ?, sla_breached = 0, updated_at = ? WHERE id = ?`,
    freshSla.sla_due,
    ts,
    requestId
  );

  if (!Array.isArray(template) || template.length === 0) {
    execute(
      `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_name, is_public, created_at)
       VALUES (?, 'service_request', ?, 'system_event', '服务请求已进入履行阶段，已分派至对应支持组直接办理。', '系统', 1, ?)`,
      reqRow.tenant_id,
      requestId,
      ts
    );
    return;
  }

  const sorted = [...template].sort((a, b) => Number(a.seq_order || 1) - Number(b.seq_order || 1));
  const minSeq = Number(sorted[0].seq_order || 1);

  for (const item of sorted) {
    const seq = Number(item.seq_order || 1);
    const sg = item.support_group_code
      ? queryOne(
          'SELECT id FROM support_groups WHERE tenant_id = ? AND code = ?',
          reqRow.tenant_id,
          item.support_group_code
        )
      : null;
    const taskNo = nextTicketNo('TSK');
    const initialStatus = seq === minSeq ? 'open' : 'blocked';
    execute(
      `INSERT INTO tasks (
        tenant_id, task_no, title, description, parent_type, parent_id,
        seq_order, execution_mode, status, support_group_id, due_at, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'service_request', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      reqRow.tenant_id,
      taskNo,
      item.title || '履行子任务',
      item.description || '',
      requestId,
      seq,
      item.execution_mode || 'serial',
      initialStatus,
      sg?.id || reqRow.support_group_id || null,
      reqRow.sla_due || null,
      reqRow.created_by,
      ts,
      ts
    );
  }

  execute(
    `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_name, is_public, created_at)
     VALUES (?, 'service_request', ?, 'system_event', ?, '系统', 1, ?)`,
    reqRow.tenant_id,
    requestId,
    `审批已完成，系统按履行模板自动拆解为 ${sorted.length} 个子任务并启动第 1 阶段办理。`,
    ts
  );
}

/**
 * Called whenever a fulfillment task is marked completed/cancelled.
 * Unlocks next serial stage or auto-fulfills the parent Service Request!
 */
async function onTaskStatusChanged(taskId, actor) {
  const task = queryOne('SELECT * FROM tasks WHERE id = ?', taskId);
  if (!task || task.parent_type !== 'service_request' || !task.parent_id) return;
  if (!['completed', 'cancelled'].includes(task.status)) return;

  const allTasks = queryAll(
    `SELECT * FROM tasks WHERE parent_type = 'service_request' AND parent_id = ? ORDER BY seq_order ASC, id ASC`,
    task.parent_id
  );
  if (allTasks.length === 0) return;

  const currentSeqTasks = allTasks.filter((t) => Number(t.seq_order) === Number(task.seq_order));
  const currentSeqAllDone = currentSeqTasks.every((t) => ['completed', 'cancelled'].includes(t.status));
  const ts = nowIso();

  if (currentSeqAllDone) {
    const blockedTasks = allTasks.filter((t) => t.status === 'blocked');
    if (blockedTasks.length > 0) {
      const nextSeq = Math.min(...blockedTasks.map((t) => Number(t.seq_order)));
      execute(
        `UPDATE tasks SET status = 'open', updated_at = ?
         WHERE parent_type = 'service_request' AND parent_id = ? AND seq_order = ? AND status = 'blocked'`,
        ts,
        task.parent_id,
        nextSeq
      );
      execute(
        `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_name, is_public, created_at)
         VALUES (?, 'service_request', ?, 'system_event', ?, '系统', 1, ?)`,
        task.tenant_id,
        task.parent_id,
        `第 ${task.seq_order} 阶段履行子任务已全部完成，自动解锁第 ${nextSeq} 阶段任务。`,
        ts
      );
      return;
    }
  }

  const allDone = allTasks.every((t) => ['completed', 'cancelled'].includes(t.status));
  if (allDone) {
    const reqRow = queryOne('SELECT * FROM service_requests WHERE id = ?', task.parent_id);
    if (reqRow && !['fulfilled', 'closed', 'cancelled'].includes(reqRow.status)) {
      execute(
        `UPDATE service_requests SET status = 'fulfilled', fulfilled_at = ?, updated_at = ? WHERE id = ?`,
        ts,
        ts,
        reqRow.id
      );
      execute(
        `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
         VALUES (?, 'service_request', ?, 'status_change', '所有履行子任务已完成，服务请求自动标记为「已交付」。', ?, ?, 1, ?)`,
        reqRow.tenant_id,
        reqRow.id,
        actor?.id || null,
        actor?.full_name || '系统',
        ts
      );
      await dispatchEventNotification({
        eventCode: 'request.fulfilled',
        recipientUserIds: [reqRow.requester_id],
        vars: { ticket_no: reqRow.ticket_no, title: reqRow.title },
        entityType: 'service_request',
        entityId: reqRow.id,
        tenantId: reqRow.tenant_id,
      });
    }
  }
}

module.exports = {
  startRequestFulfillment,
  onTaskStatusChanged,
};
