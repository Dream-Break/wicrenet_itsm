const express = require('express');
const { queryAll, queryOne } = require('../db');
const { requireAuth, hasPermission } = require('../middleware/auth');
const { evaluateSlaStatus } = require('../services/slaEngine');
const { loadExtensions } = require('../services/extensionLoader');

const router = express.Router();

router.get('/console', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'console:access')) {
    return res.status(403).json({ error: '无权访问运维工作台首页' });
  }
  const tenantId = req.user.tenant_id || 'default';
  const ext = loadExtensions();
  const warnPct = Number(ext.workflowRules?.slaWarningThresholdPercent || 80);

  const openIncidents = queryAll(
    `SELECT i.*, u.full_name AS requester_name, a.full_name AS assignee_name,
            sg.name AS support_group_name, c.name AS category_name
     FROM incidents i
     LEFT JOIN users u ON u.id = i.requester_id
     LEFT JOIN users a ON a.id = i.assignee_id
     LEFT JOIN support_groups sg ON sg.id = i.support_group_id
     LEFT JOIN categories c ON c.id = i.category_id
     WHERE i.tenant_id = ? AND i.status NOT IN ('closed', 'cancelled')
     ORDER BY CASE i.priority WHEN 'P1' THEN 1 WHEN 'P2' THEN 2 WHEN 'P3' THEN 3 ELSE 4 END, i.created_at DESC`,
    tenantId
  );

  let slaBreachedCount = 0;
  let slaAtRiskCount = 0;
  const slaAlerts = [];

  for (const inc of openIncidents) {
    if (inc.status === 'resolved') continue;
    const resSla = evaluateSlaStatus(inc.sla_resolution_due, inc.created_at, {
      pausedAt: inc.sla_paused_at,
      warningPct: warnPct,
    });
    inc.slaState = resSla;
    if (resSla.state === 'breached' || inc.sla_resolution_breached) {
      slaBreachedCount += 1;
      slaAlerts.push({ ...inc, slaState: { ...resSla, state: 'breached' } });
    } else if (resSla.state === 'warning') {
      slaAtRiskCount += 1;
      slaAlerts.push(inc);
    }
  }

  const activeIncidents = openIncidents.filter((i) => i.status !== 'resolved');
  const myIncidents = activeIncidents.filter((i) => Number(i.assignee_id) === Number(req.user.id));
  const myGroupIds = new Set(req.user.supportGroupIds || []);
  const groupUnassigned = activeIncidents.filter(
    (i) => !i.assignee_id && (!i.support_group_id || myGroupIds.size === 0 || myGroupIds.has(Number(i.support_group_id)))
  );

  const openRequests = queryAll(
    `SELECT sr.*, o.name AS offering_name, u.full_name AS requester_name, sg.name AS support_group_name
     FROM service_requests sr
     LEFT JOIN service_offerings o ON o.id = sr.offering_id
     LEFT JOIN users u ON u.id = sr.requester_id
     LEFT JOIN support_groups sg ON sg.id = sr.support_group_id
     WHERE sr.tenant_id = ? AND sr.status NOT IN ('fulfilled', 'closed', 'cancelled', 'rejected')
     ORDER BY sr.created_at DESC`,
    tenantId
  );

  const myApprovals = queryAll(
    `SELECT a.id AS approval_id, a.step_name, a.created_at AS approval_created_at,
            sr.id, sr.ticket_no, sr.title, o.name AS offering_name, u.full_name AS requester_name
     FROM approvals a
     JOIN service_requests sr ON sr.id = a.entity_id
     LEFT JOIN service_offerings o ON o.id = sr.offering_id
     LEFT JOIN users u ON u.id = sr.requester_id
     WHERE a.approver_id = ? AND a.status = 'pending'
     ORDER BY a.created_at ASC`,
    req.user.id
  );

  const myTasks = queryAll(
    `SELECT t.*, sg.name AS support_group_name, a.full_name AS assignee_name
     FROM tasks t
     LEFT JOIN support_groups sg ON sg.id = t.support_group_id
     LEFT JOIN users a ON a.id = t.assignee_id
     WHERE t.tenant_id = ? AND t.status IN ('open', 'in_progress')
     ORDER BY t.created_at DESC LIMIT 12`,
    tenantId
  );

  const priorityDist = ['P1', 'P2', 'P3', 'P4'].map((p) => ({
    priority: p,
    count: activeIncidents.filter((i) => i.priority === p).length,
  }));

  const statusDist = ['new', 'assigned', 'in_progress', 'pending', 'resolved'].map((st) => ({
    status: st,
    count: openIncidents.filter((i) => i.status === st).length,
  }));

  const csatRow = queryOne(
    `SELECT AVG(csat_score) AS avg_score, COUNT(csat_score) AS cnt FROM (
       SELECT csat_score FROM incidents WHERE tenant_id = ? AND csat_score IS NOT NULL
       UNION ALL
       SELECT csat_score FROM service_requests WHERE tenant_id = ? AND csat_score IS NOT NULL
     )`,
    tenantId,
    tenantId
  );

  res.json({
    stats: {
      activeIncidents: activeIncidents.length,
      p1p2Active: activeIncidents.filter((i) => i.priority === 'P1' || i.priority === 'P2').length,
      myIncidentsCount: myIncidents.length,
      groupUnassignedCount: groupUnassigned.length,
      openRequestsCount: openRequests.length,
      pendingApprovalsCount: myApprovals.length,
      openTasksCount: myTasks.length,
      slaBreachedCount,
      slaAtRiskCount,
      csatAvg: csatRow?.avg_score ? Number(csatRow.avg_score).toFixed(1) : '5.0',
      csatCount: Number(csatRow?.cnt || 0),
    },
    priorityDist,
    statusDist,
    queues: {
      myIncidents: myIncidents.slice(0, 8),
      groupUnassigned: groupUnassigned.slice(0, 8),
      slaAlerts: slaAlerts.slice(0, 8),
      myApprovals: myApprovals.slice(0, 8),
      openRequests: openRequests.slice(0, 8),
      myTasks: myTasks.slice(0, 8),
    },
  });
});

router.get('/portal', requireAuth, (req, res) => {
  const tenantId = req.user.tenant_id || 'default';
  const featuredOfferings = queryAll(
    `SELECT o.*, c.name AS category_name
     FROM service_offerings o
     LEFT JOIN service_catalog_categories c ON c.id = o.catalog_category_id
     WHERE o.tenant_id = ? AND o.is_active = 1
     ORDER BY o.is_featured DESC, o.sort_order ASC LIMIT 6`,
    tenantId
  );

  const myIncidents = queryAll(
    `SELECT id, ticket_no, title, status, priority, created_at, updated_at, 'incident' AS ticket_type
     FROM incidents WHERE tenant_id = ? AND requester_id = ?
     ORDER BY updated_at DESC LIMIT 8`,
    tenantId,
    req.user.id
  );
  const myRequests = queryAll(
    `SELECT sr.id, sr.ticket_no, sr.title, sr.status, o.name AS offering_name, sr.created_at, sr.updated_at, 'service_request' AS ticket_type
     FROM service_requests sr
     LEFT JOIN service_offerings o ON o.id = sr.offering_id
     WHERE sr.tenant_id = ? AND (sr.requester_id = ? OR sr.requested_for_id = ?)
     ORDER BY sr.updated_at DESC LIMIT 8`,
    tenantId,
    req.user.id,
    req.user.id
  );

  const myRecentTickets = [...myIncidents, ...myRequests]
    .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
    .slice(0, 8);

  const pendingApprovalsCount = Number(
    queryOne(`SELECT COUNT(*) AS cnt FROM approvals WHERE approver_id = ? AND status = 'pending'`, req.user.id)?.cnt || 0
  );
  const activeTicketsCount =
    myIncidents.filter((i) => !['closed', 'cancelled'].includes(i.status)).length +
    myRequests.filter((r) => !['closed', 'cancelled', 'rejected'].includes(r.status)).length;

  res.json({
    summary: {
      activeTicketsCount,
      pendingApprovalsCount,
      myIncidentsCount: myIncidents.length,
      myRequestsCount: myRequests.length,
    },
    featuredOfferings,
    myRecentTickets,
  });
});

// Active time-windowed Portal Announcements (managed in Console Admin)
router.get('/announcements', requireAuth, (req, res) => {
  const tenantId = req.user.tenant_id || 'default';
  const now = new Date().toISOString();
  const rows = queryAll(
    `SELECT * FROM portal_announcements
     WHERE tenant_id = ? AND is_active = 1
       AND (start_at IS NULL OR start_at = '' OR start_at <= ?)
       AND (end_at IS NULL OR end_at = '' OR end_at >= ?)
     ORDER BY is_pinned DESC, created_at DESC`,
    tenantId,
    now,
    now
  );
  res.json({ announcements: rows });
});

module.exports = router;
