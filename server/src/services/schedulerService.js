const { IS_SANDBOX } = require('../config');
const { queryAll, queryOne, execute, nowIso } = require('../db');
const { evaluateSlaStatus } = require('./slaEngine');
const { loadExtensions } = require('./extensionLoader');
const { dispatchEventNotification } = require('./notificationService');

const timers = new Map();

async function runSlaPatrol() {
  const ext = loadExtensions();
  const warnPct = Number(ext.workflowRules?.slaWarningThresholdPercent || 80);
  const openIncidents = queryAll(
    `SELECT * FROM incidents WHERE status NOT IN ('resolved', 'closed', 'cancelled')`
  );
  let breachedCount = 0;
  let warnedCount = 0;
  const ts = nowIso();

  for (const inc of openIncidents) {
    // Check response SLA
    if (!inc.first_response_at && inc.sla_response_due && !inc.sla_response_breached) {
      const respEval = evaluateSlaStatus(inc.sla_response_due, inc.created_at, {
        pausedAt: inc.sla_paused_at,
        warningPct: warnPct,
      });
      if (respEval.state === 'breached') {
        execute('UPDATE incidents SET sla_response_breached = 1, updated_at = ? WHERE id = ?', ts, inc.id);
        breachedCount += 1;
      }
    }

    // Check resolution SLA
    if (inc.sla_resolution_due) {
      const resEval = evaluateSlaStatus(inc.sla_resolution_due, inc.created_at, {
        pausedAt: inc.sla_paused_at,
        warningPct: warnPct,
      });
      if (resEval.state === 'breached' && !inc.sla_resolution_breached) {
        execute('UPDATE incidents SET sla_resolution_breached = 1, updated_at = ? WHERE id = ?', ts, inc.id);
        breachedCount += 1;
      }
      if ((resEval.state === 'warning' || resEval.state === 'breached') && !inc.sla_warning_sent) {
        execute('UPDATE incidents SET sla_warning_sent = 1, updated_at = ? WHERE id = ?', ts, inc.id);
        warnedCount += 1;
        const recipients = [inc.assignee_id].filter(Boolean);
        if (recipients.length === 0 && inc.support_group_id) {
          const sg = queryOne('SELECT lead_user_id FROM support_groups WHERE id = ?', inc.support_group_id);
          if (sg?.lead_user_id) recipients.push(sg.lead_user_id);
        }
        await dispatchEventNotification({
          eventCode: 'incident.sla_warning',
          recipientUserIds: recipients,
          vars: { ticket_no: inc.ticket_no, title: inc.title },
          entityType: 'incident',
          entityId: inc.id,
          tenantId: inc.tenant_id,
        });
      }
    }
  }

  // Also check Service Requests SLA (ONLY after approval completes — never penalize IT during pending_approval!)
  const openReqs = queryAll(
    `SELECT * FROM service_requests WHERE status IN ('approved', 'in_fulfillment') AND sla_breached = 0`
  );
  for (const sr of openReqs) {
    if (sr.sla_due && new Date(sr.sla_due).getTime() < Date.now()) {
      execute('UPDATE service_requests SET sla_breached = 1, updated_at = ? WHERE id = ?', ts, sr.id);
      breachedCount += 1;
    }
  }

  return `扫描 ${openIncidents.length} 条事件与 ${openReqs.length} 条请求，新标记违约 ${breachedCount} 条，发送预警 ${warnedCount} 条。`;
}

async function runAutoCloseResolved() {
  const ext = loadExtensions();
  const days = Number(ext.workflowRules?.autoCloseResolvedDays || 5);
  const cutoffIso = new Date(Date.now() - days * 86400000).toISOString();
  const candidates = queryAll(
    `SELECT * FROM incidents WHERE status = 'resolved' AND resolved_at IS NOT NULL AND resolved_at <= ?`,
    cutoffIso
  );
  const ts = nowIso();
  for (const inc of candidates) {
    execute(
      `UPDATE incidents SET status = 'closed', closed_at = ?, updated_at = ? WHERE id = ?`,
      ts,
      ts,
      inc.id
    );
    execute(
      `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_name, is_public, created_at)
       VALUES (?, 'incident', ?, 'status_change', ?, '定时任务', 1, ?)`,
      inc.tenant_id,
      inc.id,
      `已解决超过 ${days} 天无异议，系统自动关闭事件。`,
      ts
    );
  }
  return `检查阈值 ${days} 天，自动关闭 ${candidates.length} 条已解决事件。`;
}

async function runApprovalReminder() {
  const cutoffIso = new Date(Date.now() - 24 * 3600000).toISOString();
  const pending = queryAll(
    `SELECT a.*, sr.ticket_no, sr.title, o.name AS offering_name, u.full_name AS requester_name
     FROM approvals a
     JOIN service_requests sr ON sr.id = a.entity_id
     LEFT JOIN service_offerings o ON o.id = sr.offering_id
     LEFT JOIN users u ON u.id = sr.requester_id
     WHERE a.entity_type = 'service_request' AND a.status = 'pending' AND a.created_at <= ?`,
    cutoffIso
  );
  for (const item of pending) {
    await dispatchEventNotification({
      eventCode: 'request.approval_needed',
      recipientUserIds: [item.approver_id],
      vars: {
        ticket_no: item.ticket_no,
        title: `[催办] ${item.title}`,
        offering_name: item.offering_name || '',
        requester: item.requester_name || '',
      },
      entityType: 'service_request',
      entityId: item.entity_id,
      tenantId: item.tenant_id,
    });
  }
  return `扫描超时待审批节点 ${pending.length} 条，已发送提醒。`;
}

const JOB_HANDLERS = {
  sla_patrol: runSlaPatrol,
  auto_close_resolved: runAutoCloseResolved,
  approval_reminder: runApprovalReminder,
};

async function executeJob(jobCode) {
  const handler = JOB_HANDLERS[jobCode];
  if (!handler) throw new Error(`未知定时任务: ${jobCode}`);
  const startedAt = nowIso();
  const t0 = Date.now();
  try {
    const summary = await handler();
    const durationMs = Date.now() - t0;
    const finishedAt = nowIso();
    execute(
      `UPDATE scheduled_jobs SET last_run_at = ?, last_status = 'success', last_result = ?, run_count = run_count + 1, updated_at = ? WHERE code = ?`,
      finishedAt,
      summary,
      finishedAt,
      jobCode
    );
    execute(
      `INSERT INTO job_runs (job_code, status, summary, duration_ms, started_at, finished_at) VALUES (?, 'success', ?, ?, ?, ?)`,
      jobCode,
      summary,
      durationMs,
      startedAt,
      finishedAt
    );
    return { ok: true, summary, durationMs };
  } catch (err) {
    const durationMs = Date.now() - t0;
    const finishedAt = nowIso();
    execute(
      `UPDATE scheduled_jobs SET last_run_at = ?, last_status = 'error', last_result = ?, run_count = run_count + 1, updated_at = ? WHERE code = ?`,
      finishedAt,
      err.message,
      finishedAt,
      jobCode
    );
    execute(
      `INSERT INTO job_runs (job_code, status, summary, duration_ms, started_at, finished_at) VALUES (?, 'error', ?, ?, ?, ?)`,
      jobCode,
      err.message,
      durationMs,
      startedAt,
      finishedAt
    );
    return { ok: false, error: err.message, durationMs };
  }
}

function startScheduler() {
  if (IS_SANDBOX) return;
  stopScheduler();
  const jobs = queryAll('SELECT * FROM scheduled_jobs WHERE enabled = 1');
  for (const job of jobs) {
    const ms = Math.max(15000, Number(job.interval_seconds || 300) * 1000);
    const handle = setInterval(() => {
      executeJob(job.code).catch((e) => console.error(`[scheduler] ${job.code}:`, e.message));
    }, ms);
    handle.unref();
    timers.set(job.code, handle);
  }
}

function stopScheduler() {
  for (const handle of timers.values()) clearInterval(handle);
  timers.clear();
}

module.exports = {
  executeJob,
  startScheduler,
  stopScheduler,
};
