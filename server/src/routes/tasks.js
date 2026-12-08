const express = require('express');
const { queryAll, queryOne, execute, nowIso } = require('../db');
const { nextTicketNo } = require('../db/schema');
const { requireAuth, hasPermission } = require('../middleware/auth');
const { recordAudit } = require('../middleware/audit');
const { onTaskStatusChanged } = require('../services/fulfillmentEngine');
const { applyCustomFilters } = require('../utils/filterBuilder');

const router = express.Router();

router.get('/', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'task:read')) {
    return res.status(403).json({ error: '无权查看任务列表' });
  }
  const { view = 'all', status, parent_type, search, filters } = req.query;
  const clauses = ['t.tenant_id = ?'];
  const params = [req.user.tenant_id || 'default'];

  if (view === 'mine') {
    clauses.push('t.assignee_id = ?');
    params.push(req.user.id);
  } else if (view === 'unassigned') {
    clauses.push("t.assignee_id IS NULL AND t.status IN ('open', 'in_progress')");
  } else if (view === 'blocked') {
    clauses.push("t.status = 'blocked'");
  } else if (view === 'overdue') {
    clauses.push("t.status NOT IN ('completed','cancelled') AND t.due_at IS NOT NULL AND t.due_at < ?");
    params.push(nowIso());
  } else if (view === 'active') {
    clauses.push("t.status NOT IN ('completed','cancelled')");
  }

  if (status && status !== 'all') {
    clauses.push('t.status = ?');
    params.push(status);
  }
  if (parent_type && parent_type !== 'all') {
    clauses.push('t.parent_type = ?');
    params.push(parent_type);
  }
  if (search && String(search).trim()) {
    const kw = `%${String(search).trim()}%`;
    clauses.push('(t.task_no LIKE ? OR t.title LIKE ? OR t.description LIKE ?)');
    params.push(kw, kw, kw);
  }
  if (filters) {
    applyCustomFilters(filters, {
      alias: 't',
      slaCol: 'request',
      allowedColumns: new Set(['status', 'priority', 'parent_type', 'support_group_id', 'assignee_id', 'title']),
      clauses,
      params,
    });
  }

  const rows = queryAll(
    `SELECT t.*, sg.name AS support_group_name, a.full_name AS assignee_name,
            sr.ticket_no AS sr_ticket_no, sr.title AS sr_title,
            inc.ticket_no AS inc_ticket_no, inc.title AS inc_title
     FROM tasks t
     LEFT JOIN support_groups sg ON sg.id = t.support_group_id
     LEFT JOIN users a ON a.id = t.assignee_id
     LEFT JOIN service_requests sr ON t.parent_type = 'service_request' AND sr.id = t.parent_id
     LEFT JOIN incidents inc ON t.parent_type = 'incident' AND inc.id = t.parent_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY CASE t.status WHEN 'in_progress' THEN 1 WHEN 'open' THEN 2 WHEN 'pending' THEN 3 WHEN 'blocked' THEN 4 ELSE 5 END, t.created_at DESC
     LIMIT 200`,
    ...params
  );
  res.json({ tasks: rows });
});

router.get('/:id', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'task:read')) {
    return res.status(403).json({ error: '无权查看任务详情' });
  }
  const id = Number(req.params.id);
  const task = queryOne(
    `SELECT t.*, sg.name AS support_group_name, a.full_name AS assignee_name, c.full_name AS creator_name,
            sr.ticket_no AS sr_ticket_no, sr.title AS sr_title, sr.status AS sr_status,
            inc.ticket_no AS inc_ticket_no, inc.title AS inc_title, inc.status AS inc_status
     FROM tasks t
     LEFT JOIN support_groups sg ON sg.id = t.support_group_id
     LEFT JOIN users a ON a.id = t.assignee_id
     LEFT JOIN users c ON c.id = t.created_by
     LEFT JOIN service_requests sr ON t.parent_type = 'service_request' AND sr.id = t.parent_id
     LEFT JOIN incidents inc ON t.parent_type = 'incident' AND inc.id = t.parent_id
     WHERE t.id = ?`,
    id
  );
  if (!task) return res.status(404).json({ error: '任务不存在' });

  const siblingTasks = task.parent_id
    ? queryAll(
        `SELECT id, task_no, title, seq_order, execution_mode, status FROM tasks WHERE parent_type = ? AND parent_id = ? ORDER BY seq_order ASC, id ASC`,
        task.parent_type,
        task.parent_id
      )
    : [];
  const workLogs = queryAll(
    `SELECT * FROM work_logs WHERE entity_type = 'task' AND entity_id = ? ORDER BY created_at ASC`,
    id
  );
  res.json({ task, siblingTasks, workLogs });
});

router.post('/', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'task:create')) {
    return res.status(403).json({ error: '无权创建任务' });
  }
  const b = req.body || {};
  const title = String(b.title || '').trim();
  if (!title) return res.status(400).json({ error: '请输入任务标题' });
  const ts = nowIso();
  const taskNo = nextTicketNo('TSK');
  const r = execute(
    `INSERT INTO tasks (
      tenant_id, task_no, title, description, parent_type, parent_id,
      seq_order, execution_mode, status, priority, estimated_minutes,
      support_group_id, assignee_id, due_at, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?)`,
    req.user.tenant_id || 'default',
    taskNo,
    title,
    String(b.description || ''),
    b.parent_type || 'standalone',
    b.parent_id ? Number(b.parent_id) : null,
    Number(b.seq_order || 1),
    b.execution_mode || 'parallel',
    ['P1', 'P2', 'P3', 'P4'].includes(b.priority) ? b.priority : 'P3',
    Number(b.estimated_minutes || 60),
    b.support_group_id ? Number(b.support_group_id) : null,
    b.assignee_id ? Number(b.assignee_id) : null,
    b.due_at || null,
    req.user.id,
    ts,
    ts
  );
  const taskId = Number(r.lastInsertRowid);
  execute(
    `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
     VALUES (?, 'task', ?, 'system_event', ?, ?, ?, 1, ?)`,
    req.user.tenant_id || 'default', taskId, `任务 ${taskNo} 已创建。`, req.user.id, req.user.full_name, ts
  );
  const task = queryOne('SELECT * FROM tasks WHERE id = ?', taskId);
  recordAudit({ req, action: 'task.create', entityType: 'task', entityId: task.id, summary: `创建任务 ${taskNo}：${title}` });
  res.status(201).json({ task });
});

router.patch('/:id', requireAuth, async (req, res) => {
  if (!hasPermission(req.user, 'task:update')) {
    return res.status(403).json({ error: '无权更新任务' });
  }
  const id = Number(req.params.id);
  const task = queryOne('SELECT * FROM tasks WHERE id = ?', id);
  if (!task) return res.status(404).json({ error: '任务不存在' });

  const b = req.body || {};
  const nextStatus = b.status || task.status;
  if (task.status === 'blocked' && nextStatus !== 'blocked' && nextStatus !== 'cancelled') {
    return res.status(400).json({ error: '前置串行任务尚未完成，当前任务处于锁定状态' });
  }

  const ts = nowIso();
  const isCompleted = nextStatus === 'completed';
  execute(
    `UPDATE tasks SET
      status = ?,
      priority = ?,
      estimated_minutes = ?,
      actual_minutes = ?,
      due_at = ?,
      support_group_id = COALESCE(?, support_group_id),
      assignee_id = ?,
      completion_notes = ?,
      completed_at = ?,
      updated_at = ?
     WHERE id = ?`,
    nextStatus,
    b.priority || task.priority || 'P3',
    b.estimated_minutes !== undefined ? Number(b.estimated_minutes) : (task.estimated_minutes || 60),
    b.actual_minutes !== undefined ? Number(b.actual_minutes) : (task.actual_minutes || 0),
    b.due_at !== undefined ? (b.due_at || null) : task.due_at,
    b.support_group_id ? Number(b.support_group_id) : null,
    b.assignee_id !== undefined ? (b.assignee_id ? Number(b.assignee_id) : null) : (isCompleted && !task.assignee_id ? req.user.id : task.assignee_id),
    b.completion_notes !== undefined ? String(b.completion_notes) : task.completion_notes,
    isCompleted ? ts : task.completed_at,
    ts,
    id
  );

  if (nextStatus !== task.status) {
    execute(
      `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
       VALUES (?, 'task', ?, 'status_change', ?, ?, ?, 1, ?)`,
      task.tenant_id, id, `任务状态变更为 ${nextStatus}${b.completion_notes ? `（${b.completion_notes}）` : ''}`, req.user.id, req.user.full_name, ts
    );
  }

  if (['completed', 'cancelled'].includes(nextStatus)) {
    if (task.wf_instance_id && task.wf_node_id) {
      const { completeWaitingNode } = require('../services/workflowEngine');
      await completeWaitingNode(task.wf_instance_id, task.wf_node_id, 'approve', req.user);
    } else {
      await onTaskStatusChanged(id, req.user);
    }
  }
  recordAudit({ req, action: 'task.update', entityType: 'task', entityId: id, summary: `更新任务 ${task.task_no} 状态为 ${nextStatus}` });
  res.json({ task: queryOne('SELECT * FROM tasks WHERE id = ?', id) });
});

router.post('/:id/logs', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const task = queryOne('SELECT * FROM tasks WHERE id = ?', id);
  if (!task) return res.status(404).json({ error: '任务不存在' });
  const content = String(req.body?.content || '').trim();
  if (!content) return res.status(400).json({ error: '请输入工作笔记内容' });
  const ts = nowIso();
  const r = execute(
    `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
     VALUES (?, 'task', ?, 'internal_note', ?, ?, ?, 0, ?)`,
    task.tenant_id, id, content, req.user.id, req.user.full_name, ts
  );
  res.status(201).json({ log: queryOne('SELECT * FROM work_logs WHERE id = ?', Number(r.lastInsertRowid)) });
});

module.exports = router;
