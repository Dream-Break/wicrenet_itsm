const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const SERVER_DIR = path.resolve(__dirname, '..');
const PORT = 3198;
const BASE = `http://127.0.0.1:${PORT}`;
const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-itsm-test-'));

let serverProc = null;

async function api(urlPath, { method = 'GET', token = '', headers = {}, body } = {}) {
  const res = await fetch(`${BASE}${urlPath}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, ok: res.ok, json, text, headers: res.headers };
}

async function login(username) {
  const r = await api('/api/auth/login', { method: 'POST', body: { username, password: '123456' } });
  assert.equal(r.status, 200, `login failed for ${username}: ${r.text}`);
  return r.json.token;
}

test.before(async () => {
  serverProc = spawn(process.execPath, [path.join(SERVER_DIR, 'src', 'index.js')], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(PORT),
      DATA_DIR: TMP_DATA,
      DB_PATH: path.join(TMP_DATA, 'test.db'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errOut = '';
  serverProc.stderr.on('data', (d) => { errOut += d.toString(); });
  serverProc.stdout.on('data', (d) => { errOut += d.toString(); });
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Test server did not start in time. Output:\n' + errOut);
});

test.after(() => {
  if (serverProc) serverProc.kill();
  setTimeout(() => {
    try { fs.rmSync(TMP_DATA, { recursive: true, force: true }); } catch {}
  }, 500);
});

test('1. Health & Auth & Console/Portal Dashboards', async () => {
  const health = await api('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.mode, 'production');

  const adminToken = await login('admin');
  const empToken = await login('emp1');

  const consoleDash = await api('/api/dashboard/console', { token: adminToken });
  assert.equal(consoleDash.status, 200);
  assert.ok(consoleDash.json.stats.activeIncidents >= 4);

  // Employee cannot access console dashboard
  const empConsole = await api('/api/dashboard/console', { token: empToken });
  assert.equal(empConsole.status, 403);

  const portalDash = await api('/api/dashboard/portal', { token: empToken });
  assert.equal(portalDash.status, 200);
  assert.ok(portalDash.json.featuredOfferings.length >= 4);
});

test('2. Incident full lifecycle: Create (Priority Matrix) -> Pending (SLA Pause) -> Resolve -> CSAT Close', async () => {
  const adminToken = await login('admin');
  const empToken = await login('emp1');

  // Create incident as employee
  const created = await api('/api/incidents', {
    method: 'POST',
    token: empToken,
    body: {
      title: '测试 ERP 报错无法提交报销',
      description: '点击提交报 500 错误',
      impact: 'high',
      urgency: 'high',
      source: 'portal',
      custom_fields: { affected_system: 'ERP 核心系统' },
    },
  });
  assert.equal(created.status, 201, created.text);
  assert.equal(created.json.incident.priority, 'P1');
  const incId = created.json.incident.id;

  // Transition to pending WITHOUT pending_reason must fail via incidentHooks.js
  const badPending = await api(`/api/incidents/${incId}/transition`, {
    method: 'POST',
    token: adminToken,
    body: { toStatus: 'pending' },
  });
  assert.equal(badPending.status, 400);

  // Valid pending pauses SLA
  const okPending = await api(`/api/incidents/${incId}/transition`, {
    method: 'POST',
    token: adminToken,
    body: { toStatus: 'pending', pending_reason: 'awaiting_customer' },
  });
  assert.equal(okPending.status, 200, okPending.text);
  assert.ok(okPending.json.incident.sla_paused_at);

  // Resume to in_progress
  const resumed = await api(`/api/incidents/${incId}/transition`, {
    method: 'POST',
    token: adminToken,
    body: { toStatus: 'in_progress' },
  });
  assert.equal(resumed.status, 200);
  assert.equal(resumed.json.incident.sla_paused_at, null);

  // Resolve requires root_cause_category (from incident.schema.json) + resolution_code + resolution_notes
  const badResolve = await api(`/api/incidents/${incId}/transition`, {
    method: 'POST',
    token: adminToken,
    body: { toStatus: 'resolved', resolution_code: 'fixed_permanently', resolution_notes: '已修复' },
  });
  assert.equal(badResolve.status, 400);

  const okResolve = await api(`/api/incidents/${incId}/transition`, {
    method: 'POST',
    token: adminToken,
    body: {
      toStatus: 'resolved',
      resolution_code: 'fixed_permanently',
      resolution_notes: '已扩容连接池并重启节点',
      custom_fields: { root_cause_category: '软件缺陷' },
    },
  });
  assert.equal(okResolve.status, 200, okResolve.text);
  assert.equal(okResolve.json.incident.status, 'resolved');

  // Employee submits CSAT -> auto-closes incident
  const csat = await api(`/api/incidents/${incId}/csat`, {
    method: 'POST',
    token: empToken,
    body: { score: 5, comment: '非常高效！' },
  });
  assert.equal(csat.status, 200);
});

test('3. Service Request end-to-end: Submit -> Multi-level Approval -> Serial/Parallel Tasks -> Auto-Fulfill', async () => {
  const empToken = await login('emp1');
  const managerToken = await login('manager');
  const leadToken = await login('lead');
  const agentToken = await login('agent1');

  const catalog = await api('/api/catalog', { token: empToken });
  const onboard = catalog.json.offerings.find((o) => o.code === 'SR-ONBOARD');
  assert.ok(onboard);

  const created = await api('/api/requests', {
    method: 'POST',
    token: empToken,
    body: {
      offering_id: onboard.id,
      form_data: {
        employee_name: '测试新员工',
        start_date: '2026-12-20',
        work_location: '北京总部',
        laptop_spec: '研发高配 (32G/1T MacBook Pro)',
        need_vpn: '需要',
      },
    },
  });
  assert.equal(created.status, 201, created.text);
  const srId = created.json.request.id;
  assert.equal(created.json.request.status, 'pending_approval');

  // Manager approves step 1
  const mgrPending = await api('/api/approvals/pending', { token: managerToken });
  const step1 = mgrPending.json.approvals.find((a) => a.request_id === srId);
  assert.ok(step1, 'manager should have pending step 1');
  const dec1 = await api(`/api/approvals/${step1.approval_id}/decide`, {
    method: 'POST',
    token: managerToken,
    body: { action: 'approve', comment: '同意入职申请' },
  });
  assert.equal(dec1.status, 200);
  assert.equal(dec1.json.status, 'moved_to_next_step');

  // Lead approves step 2 -> spawns 3 fulfillment tasks (2 open parallel + 1 blocked serial)
  const leadPending = await api('/api/approvals/pending', { token: leadToken });
  const step2 = leadPending.json.approvals.find((a) => a.request_id === srId);
  assert.ok(step2, 'lead should have pending step 2');
  const dec2 = await api(`/api/approvals/${step2.approval_id}/decide`, {
    method: 'POST',
    token: leadToken,
    body: { action: 'approve', comment: 'IT 复核通过' },
  });
  assert.equal(dec2.status, 200);
  assert.equal(dec2.json.status, 'approved_and_fulfilling');

  const detail1 = await api(`/api/requests/${srId}`, { token: agentToken });
  assert.equal(detail1.json.request.status, 'in_fulfillment');
  assert.ok(detail1.json.workflowInstance, 'SR-ONBOARD is now driven by live DAG workflow instance');
  const openTasks = detail1.json.tasks.filter((t) => t.status === 'open');
  assert.equal(openTasks.length, 2, 'DAG parallel_split should spawn 2 open parallel tasks');

  // Complete both parallel tasks -> DAG parallel_join unlocks & spawns VPN task!
  for (const t of openTasks) {
    const r = await api(`/api/tasks/${t.id}`, {
      method: 'PATCH',
      token: agentToken,
      body: { status: 'completed', completion_notes: '已完成' },
    });
    assert.equal(r.status, 200);
  }

  const detail2 = await api(`/api/requests/${srId}`, { token: agentToken });
  const stage2 = detail2.json.tasks.find((t) => t.status === 'open');
  assert.ok(stage2, 'DAG parallel_join must spawn the downstream VPN task automatically');

  // Complete stage 2 task -> DAG reaches END and parent Service Request auto-transitions to fulfilled!
  const comp2 = await api(`/api/tasks/${stage2.id}`, {
    method: 'PATCH',
    token: agentToken,
    body: { status: 'completed', completion_notes: 'VPN 已开通' },
  });
  assert.equal(comp2.status, 200);

  const detail3 = await api(`/api/requests/${srId}`, { token: agentToken });
  assert.equal(detail3.json.request.status, 'fulfilled');
  assert.equal(detail3.json.workflowInstance.status, 'completed');
});

test('4. AI Git Sandbox: Create -> AI Chat Edit -> Isolated Preview Proxy -> Merge Hot-Apply -> Rollback', async () => {
  const adminToken = await login('admin');

  // Production initial theme is #2563eb
  const prodBefore = await api('/api/extensions/bundle');
  assert.equal(prodBefore.json.theme.primaryColor, '#2563eb');
  const initialCommit = prodBefore.json.gitCommit;

  // Create Git worktree sandbox session
  const created = await api('/api/ai-sandbox/sessions', {
    method: 'POST',
    token: adminToken,
    body: { title: '换翡翠绿主题并新增业务字段' },
  });
  assert.equal(created.status, 201, created.text);
  const sbxId = created.json.session.id;

  // Send natural language edit instruction
  const chatRes = await api(`/api/ai-sandbox/sessions/${sbxId}/chat`, {
    method: 'POST',
    token: adminToken,
    body: { instruction: '把主题主色改成翡翠绿，并给事件表单加一个「应急联系人」必填字段', force_demo: true },
  });
  assert.equal(chatRes.status, 200, chatRes.text);
  assert.ok(chatRes.json.diff.files.length >= 2);
  assert.ok(chatRes.json.diff.files.some((f) => f.path === 'config/theme.json'));
  assert.ok(chatRes.json.diff.files.some((f) => f.path === 'config/incident.schema.json'));

  // Verify LIVE SANDBOX preview via X-Sandbox-Session proxy shows emerald green (#059669)!
  const sbxBundle = await api('/api/extensions/bundle', { headers: { 'X-Sandbox-Session': sbxId } });
  assert.equal(sbxBundle.status, 200);
  assert.equal(sbxBundle.json.isSandbox, true);
  assert.equal(sbxBundle.json.theme.primaryColor, '#059669');
  assert.ok(sbxBundle.json.incidentSchema.customFields.some((f) => f.label === '应急联系人'));

  // Verify PRODUCTION is STILL UNTOUCHED (#2563eb)!
  const prodDuring = await api('/api/extensions/bundle');
  assert.equal(prodDuring.json.theme.primaryColor, '#2563eb');

  // Verify sandbox incident creation writes ONLY to sandbox DB & intercepts notifications
  const sbxInc = await api('/api/incidents', {
    method: 'POST',
    token: adminToken,
    headers: { 'X-Sandbox-Session': sbxId },
    body: { title: '仅在沙盒存在的测试事件', impact: 'low', urgency: 'low', custom_fields: { [sbxBundle.json.incidentSchema.customFields.find((f) => f.label === '应急联系人').key]: '张工 13800001111' } },
  });
  assert.equal(sbxInc.status, 201, sbxInc.text);
  const prodList = await api('/api/incidents?search=仅在沙盒存在的测试事件', { token: adminToken });
  assert.equal(prodList.json.incidents.length, 0, 'sandbox incident must NEVER pollute production DB');

  const sbxNotifs = await api(`/api/ai-sandbox/sessions/${sbxId}/notifications`, { token: adminToken });
  assert.ok(sbxNotifs.json.notifications.some((n) => n.status === 'sandbox_intercepted'));

  // Confirm Merge to main -> Production hot-reloads IMMEDIATELY!
  const mergeRes = await api(`/api/ai-sandbox/sessions/${sbxId}/merge`, {
    method: 'POST',
    token: adminToken,
    body: { title: '发布翡翠绿主题与应急联系人字段' },
  });
  assert.equal(mergeRes.status, 200, mergeRes.text);

  const prodAfterMerge = await api('/api/extensions/bundle');
  assert.equal(prodAfterMerge.json.theme.primaryColor, '#059669');
  assert.ok(prodAfterMerge.json.incidentSchema.customFields.some((f) => f.label === '应急联系人'));

  // One-click Rollback back to initialCommit -> Production reverts IMMEDIATELY!
  const rbRes = await api('/api/ai-sandbox/rollback', {
    method: 'POST',
    token: adminToken,
    body: { commitHash: initialCommit },
  });
  assert.equal(rbRes.status, 200, rbRes.text);

  const prodAfterRollback = await api('/api/extensions/bundle');
  assert.equal(prodAfterRollback.json.theme.primaryColor, '#2563eb');
});

test('5. Platform Admin: Scheduled Jobs, Notification Test, Reports & CSV Export, Master/Child Batch Resolve, LLM Config', async () => {
  const adminToken = await login('admin');

  // Scheduled job manual run
  const jobRun = await api('/api/admin/jobs/sla_patrol/run', { method: 'POST', token: adminToken });
  assert.equal(jobRun.status, 200, jobRun.text);
  assert.equal(jobRun.json.ok, true);

  // Notification channel dry-run test
  const chTest = await api('/api/admin/notifications/channels/feishu/test', { method: 'POST', token: adminToken });
  assert.equal(chTest.status, 200, chTest.text);
  assert.equal(chTest.json.status, 'simulated');

  // Reports overview & CSV export
  const report = await api('/api/admin/reports/overview', { token: adminToken });
  assert.equal(report.status, 200);
  assert.ok(report.json.kpi.totalIncidents >= 7);

  const csv = await api('/api/admin/reports/export.csv', { token: adminToken });
  assert.equal(csv.status, 200);
  assert.ok(csv.text.includes('事件单号'));

  // Master / Child batch resolve
  const master = await api('/api/incidents', {
    method: 'POST',
    token: adminToken,
    body: { title: '主故障-核心交换机抖动', impact: 'high', urgency: 'high', is_major: true },
  });
  const child = await api('/api/incidents', {
    method: 'POST',
    token: adminToken,
    body: { title: '子故障-3楼办公区断网', impact: 'medium', urgency: 'medium', master_incident_id: master.json.incident.id },
  });
  const resMaster = await api(`/api/incidents/${master.json.incident.id}/transition`, {
    method: 'POST',
    token: adminToken,
    body: {
      toStatus: 'resolved',
      resolution_code: 'fixed_permanently',
      resolution_notes: '已切换主备核心交换机',
      resolveChildren: true,
      custom_fields: { root_cause_category: '网络/链路抖动' },
    },
  });
  assert.equal(resMaster.status, 200, resMaster.text);
  assert.equal(resMaster.json.resolvedChildrenCount, 1);

  const childAfter = await api(`/api/incidents/${child.json.incident.id}`, { token: adminToken });
  assert.equal(childAfter.json.incident.status, 'resolved');

  // LLM model encrypted storage & masking
  const createLlm = await api('/api/admin/llm-models', {
    method: 'POST',
    token: adminToken,
    body: { name: 'DeepSeek V3', base_url: 'https://api.deepseek.com/v1', api_key: 'sk-test-secret-998877', model_id: 'deepseek-chat', is_default: false },
  });
  assert.equal(createLlm.status, 201);
  const llmList = await api('/api/admin/llm-models', { token: adminToken });
  const added = llmList.json.models.find((m) => m.name === 'DeepSeek V3');
  assert.ok(added);
  assert.equal(added.hasApiKey, true);
  assert.ok(added.apiKeyMasked.includes('****'));
  assert.equal(added.api_key_enc, undefined);
});

test('6. Saved Views CRUD, Natural Language Filter Parser, and Multi-Condition Filtering', async () => {
  const adminToken = await login('admin');

  // Natural language filter parse
  const nl = await api('/api/saved-views/parse-nl', {
    method: 'POST',
    token: adminToken,
    body: { query: '近7天未关闭的 P1 P2 超期事件', entity_type: 'incident' },
  });
  assert.equal(nl.status, 200, nl.text);
  assert.ok(nl.json.conditions.some((c) => c.field === 'priority' && c.value.includes('P1')));
  assert.ok(nl.json.conditions.some((c) => c.field === 'sla_breached'));

  // Save custom shared view
  const saved = await api('/api/saved-views', {
    method: 'POST',
    token: adminToken,
    body: {
      entity_type: 'incident',
      name: '高优P1重点关注',
      visibility: 'shared',
      base_view: 'all',
      conditions: [{ field: 'priority', op: 'eq', value: 'P1' }],
    },
  });
  assert.equal(saved.status, 201, saved.text);
  const viewId = saved.json.view.id;

  const listViews = await api('/api/saved-views?entity_type=incident', { token: adminToken });
  assert.ok(listViews.json.views.some((v) => v.id === viewId && v.name === '高优P1重点关注'));

  // Execute multi-condition filter on incidents (including custom_fields JSON query!)
  const filtered = await api(
    `/api/incidents?filters=${encodeURIComponent(JSON.stringify([{ field: 'priority', op: 'eq', value: 'P1' }]))}`,
    { token: adminToken }
  );
  assert.equal(filtered.status, 200);
  assert.ok(filtered.json.incidents.length >= 1);
  assert.ok(filtered.json.incidents.every((i) => i.priority === 'P1'));

  const del = await api(`/api/saved-views/${viewId}`, { method: 'DELETE', token: adminToken });
  assert.equal(del.status, 200);
});

test('7. Approval Central (External Token & Callback), Work Calendar Holidays, Auto-Assignment, Custom Reports & Task Detail', async () => {
  const adminToken = await login('admin');
  const managerToken = await login('manager');

  // 1. Approval Center & External Zero-Login Signed Link Approval
  const center = await api('/api/approvals/center?tab=pending', { token: managerToken });
  assert.equal(center.status, 200, center.text);
  const firstPending = center.json.approvals.find((a) => a.action_token);
  assert.ok(firstPending, 'seeded pending approval must have external action_token');

  // Public GET without JWT works with valid token
  const extPreview = await api(`/api/approvals/external/${firstPending.action_token}`);
  assert.equal(extPreview.status, 200, extPreview.text);
  assert.equal(extPreview.json.approval.approval_id, firstPending.approval_id);

  // Public POST decides via Feishu/Email token & consumes token idempotently
  const extDecide = await api(`/api/approvals/external/${firstPending.action_token}/decide`, {
    method: 'POST',
    body: { action: 'approve', comment: '通过邮件链接一键批准', source_channel: 'email_link' },
  });
  assert.equal(extDecide.status, 200, extDecide.text);
  const replay = await api(`/api/approvals/external/${firstPending.action_token}/decide`, {
    method: 'POST',
    body: { action: 'approve' },
  });
  assert.equal(replay.status, 404, 'consumed token must not be replayable');

  // 2. Work Calendars & Holidays CRUD
  const cals = await api('/api/admin/calendars', { token: adminToken });
  assert.equal(cals.status, 200);
  assert.ok(cals.json.calendars.length >= 2);
  const cal58 = cals.json.calendars.find((c) => c.code === 'CAL-5X8');
  assert.ok(cal58.holidays.length >= 5);

  const addHol = await api(`/api/admin/calendars/${cal58.id}/holidays`, {
    method: 'POST',
    token: adminToken,
    body: { holiday_date: '2026-06-19', name: '端午节放假', is_workday_override: 0 },
  });
  assert.equal(addHol.status, 201);

  // 3. Auto-Assignment Rules (least_loaded automatically picks assignee!)
  const rules = await api('/api/admin/assignment-rules', { token: adminToken });
  assert.equal(rules.status, 200);
  assert.ok(rules.json.rules.length >= 4);

  const lookups = await api('/api/auth/lookups', { token: adminToken });
  const netCat = lookups.json.categories.find((c) => c.code === 'NET-VPN');
  const autoInc = await api('/api/incidents', {
    method: 'POST',
    token: adminToken,
    body: { title: '测试自动负载均衡分派', category_id: netCat.id, impact: 'medium', urgency: 'medium' },
  });
  assert.equal(autoInc.status, 201);
  assert.ok(autoInc.json.incident.support_group_id, 'should auto-assign support group');
  assert.ok(autoInc.json.incident.assignee_id, 'least_loaded rule should auto-assign an engineer');

  // 4. AI Custom Reports Draft & Run
  const aiRep = await api('/api/reports/ai-draft', {
    method: 'POST',
    token: adminToken,
    body: { prompt: '统计近 30 天各支持组的事件数量与 SLA 达成率，用表格展示' },
  });
  assert.equal(aiRep.status, 200, aiRep.text);
  assert.equal(aiRep.json.draft.chart_type, 'table');
  assert.ok(aiRep.json.preview.rows.length > 0);

  // 5. Task Detail & Incident Child Task Creation
  const incTask = await api('/api/tasks', {
    method: 'POST',
    token: adminToken,
    body: { title: '排查核心路由表', parent_type: 'incident', parent_id: autoInc.json.incident.id, priority: 'P2' },
  });
  assert.equal(incTask.status, 201);
  const taskDetail = await api(`/api/tasks/${incTask.json.task.id}`, { token: adminToken });
  assert.equal(taskDetail.status, 200);
  assert.equal(taskDetail.json.task.inc_ticket_no, autoInc.json.incident.ticket_no);
});

test('8. CMDB Topology & Cycle Guard, Visual DAG Workflow Engine, Change Management + CMDB Staging Commit & Enterprise Governance', async () => {
  const adminToken = await login('admin');

  // 1. CMDB Topology, Multi-hop Impact & Cycle Guard
  const topo = await api('/api/cmdb/topology', { token: adminToken });
  assert.equal(topo.status, 200, topo.text);
  assert.ok(topo.json.cis.length >= 10);
  const dbCi = topo.json.cis.find((c) => c.ci_code === 'DB-PG-CORE');
  const paySvc = topo.json.cis.find((c) => c.ci_code === 'SVC-PAYMENT');
  assert.ok(dbCi && paySvc);

  const impact = await api(`/api/cmdb/cis/${dbCi.id}/impact`, { token: adminToken });
  assert.equal(impact.status, 200, impact.text);
  assert.ok(impact.json.blastRadiusCount >= 4, 'DB failure should impact upstream apps and business services');
  assert.ok(impact.json.impactedBusinessServices.some((s) => s.ci_code === 'SVC-PAYMENT'));

  // Cycle Guard: DB-PG-CORE -> SVC-PAYMENT would create a cycle and MUST be rejected with 400
  const cycleTry = await api('/api/cmdb/relations', {
    method: 'POST',
    token: adminToken,
    body: { source_ci_id: dbCi.id, target_ci_id: paySvc.id, relation_type: 'DEPENDS_ON' },
  });
  assert.equal(cycleTry.status, 400, 'Cycle guard must block circular dependency');

  // 2. Visual DAG Workflow: AI draft -> save -> start trial run -> advance waiting node -> completed
  const aiWf = await api('/api/workflows/ai-draft', {
    method: 'POST',
    token: adminToken,
    body: { prompt: '员工申请 VPN，先直属主管审批，再并行分派开通，最后推送 Webhook 通知' },
  });
  assert.equal(aiWf.status, 200, aiWf.text);
  assert.ok(aiWf.json.draft.dag.nodes.length >= 5);

  const createdWf = await api('/api/workflows/definitions', {
    method: 'POST',
    token: adminToken,
    body: { name: aiWf.json.draft.name, dag: aiWf.json.draft.dag, status: 'published' },
  });
  assert.equal(createdWf.status, 201, createdWf.text);

  const started = await api('/api/workflows/instances/start', {
    method: 'POST',
    token: adminToken,
    body: { definition_id: createdWf.json.id, context: { risk_level: 'high' } },
  });
  assert.equal(started.status, 201, started.text);
  assert.equal(started.json.instance.status, 'waiting_approval');
  const waitNodeId = started.json.instance.current_node_ids[0];
  assert.ok(waitNodeId);

  const adv1 = await api(`/api/workflows/instances/${started.json.instance.id}/nodes/${waitNodeId}/complete`, {
    method: 'POST',
    token: adminToken,
    body: { decision: 'approve' },
  });
  assert.equal(adv1.status, 200, adv1.text);
  assert.ok(adv1.json.instance.completed_node_ids.includes(waitNodeId));

  // 3. Change Management + Staged CMDB CI Commit + Field Audit
  const createdChg = await api('/api/changes', {
    method: 'POST',
    token: adminToken,
    body: { title: 'Redis 集群升级 7.2.5', category: 'standard', risk_level: 'low', ci_ids: [dbCi.id] },
  });
  assert.equal(createdChg.status, 201, createdChg.text);
  const chgId = createdChg.json.id;

  const staged = await api(`/api/changes/${chgId}/stage-ci`, {
    method: 'POST',
    token: adminToken,
    body: { ci_id: dbCi.id, staged_changes: { version: '16.5-test' } },
  });
  assert.equal(staged.status, 200, staged.text);
  assert.ok(staged.json.blast.blastRadiusCount >= 4);

  const impl = await api(`/api/changes/${chgId}/transition`, {
    method: 'POST',
    token: adminToken,
    body: { toStatus: 'implementing' },
  });
  assert.equal(impl.status, 200, impl.text);

  const closed = await api(`/api/changes/${chgId}/transition`, {
    method: 'POST',
    token: adminToken,
    body: { toStatus: 'closed', commitStagedCis: true },
  });
  assert.equal(closed.status, 200, closed.text);
  assert.equal(closed.json.committedCount, 1);

  const dbAfter = await api(`/api/cmdb/cis/${dbCi.id}`, { token: adminToken });
  assert.equal(dbAfter.json.ci.version, '16.5-test');
  assert.ok(dbAfter.json.fieldAudits.some((a) => a.new_value === '16.5-test'));

  // 4. Enterprise Governance: PII Redactor, Directory Sync, Scheduled Announcements, System Health
  const piiRes = await api('/api/admin/settings/ai-pii/test', {
    method: 'POST',
    token: adminToken,
    body: { text: '手机 13800138001，邮箱 test@corp.local，密钥 sk-abc123456789' },
  });
  assert.equal(piiRes.status, 200);
  assert.equal(piiRes.json.count, 3);
  assert.ok(!piiRes.json.redacted.includes('13800138001'));

  const annPub = await api('/api/dashboard/announcements', { token: adminToken });
  assert.equal(annPub.status, 200);
  assert.ok(annPub.json.announcements.length >= 1);

  const health = await api('/api/admin/system-health', { token: adminToken });
  assert.equal(health.status, 200);
  assert.ok(health.json.counts.cis >= 10);

  // 5. CMDB Custom Class Schema Inheritance & Required Field Validation
  const rootCls = topo.json.classes.find((c) => c.code === 'CI_ROOT');
  const newCls = await api('/api/cmdb/classes', {
    method: 'POST',
    token: adminToken,
    body: {
      code: 'LOAD_BALANCER',
      name: '负载均衡器',
      layer: 'infra',
      parent_id: rootCls.id,
      schema: [{ key: 'vip_address', label: '虚拟 VIP', type: 'text', required: true }],
    },
  });
  assert.equal(newCls.status, 201, newCls.text);
  const badCi = await api('/api/cmdb/cis', {
    method: 'POST',
    token: adminToken,
    body: { ci_code: 'LB-SH-01', name: '上海 F5 负载均衡', class_id: newCls.json.id, attributes: {} },
  });
  assert.equal(badCi.status, 400, 'missing required class field must be blocked');
  const goodCi = await api('/api/cmdb/cis', {
    method: 'POST',
    token: adminToken,
    body: { ci_code: 'LB-SH-01', name: '上海 F5 负载均衡', class_id: newCls.json.id, attributes: { vip_address: '10.99.0.1', owner_dept: '基础设施部' } },
  });
  assert.equal(goodCi.status, 201, goodCi.text);

  // 6. Service Request fully driven by DAG Workflow Engine (Submit -> Approval -> Task -> Auto-Fulfill)
  const empToken = await login('emp1');
  const mgrToken = await login('manager');
  const cat = await api('/api/catalog', { token: empToken });
  const vpnOff = cat.json.offerings.find((o) => o.code === 'SR-VPN');
  assert.ok(vpnOff && vpnOff.workflow_definition_id, 'SR-VPN should be bound to DAG workflow');

  const dagSr = await api('/api/requests', {
    method: 'POST',
    token: empToken,
    body: { offering_id: vpnOff.id, form_data: { access_scope: '研发内网', duration: '30 天', reason: 'DAG 闭环测试' } },
  });
  assert.equal(dagSr.status, 201, dagSr.text);
  const dagSrId = dagSr.json.request.id;
  assert.ok(dagSr.json.request.workflow_instance_id, 'SR must hold live workflow_instance_id');
  assert.equal(dagSr.json.request.status, 'pending_approval');

  const dagSrDetail1 = await api(`/api/requests/${dagSrId}`, { token: adminToken });
  assert.ok(dagSrDetail1.json.workflowInstance);
  const pendingApp = dagSrDetail1.json.approvals.find((a) => a.status === 'pending');
  assert.ok(pendingApp && pendingApp.wf_instance_id);

  // Approve -> DAG advances to sub_task and spawns real Task
  const appDecide = await api(`/api/approvals/${pendingApp.id}/decide`, {
    method: 'POST',
    token: mgrToken,
    body: { action: 'approve', comment: '同意开通' },
  });
  assert.equal(appDecide.status, 200, appDecide.text);

  const dagSrDetail2 = await api(`/api/requests/${dagSrId}`, { token: adminToken });
  assert.equal(dagSrDetail2.json.request.status, 'in_fulfillment');
  assert.equal(dagSrDetail2.json.tasks.length, 1);

  // Complete Task -> DAG reaches END and auto-fulfills SR!
  const doneTask = await api(`/api/tasks/${dagSrDetail2.json.tasks[0].id}`, {
    method: 'PATCH',
    token: adminToken,
    body: { status: 'completed', completion_notes: 'VPN 策略已下发' },
  });
  assert.equal(doneTask.status, 200, doneTask.text);

  const dagSrDetail3 = await api(`/api/requests/${dagSrId}`, { token: adminToken });
  assert.equal(dagSrDetail3.json.request.status, 'fulfilled');
  assert.equal(dagSrDetail3.json.workflowInstance.status, 'completed');
});


