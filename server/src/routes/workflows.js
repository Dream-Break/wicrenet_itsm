const express = require('express');
const { queryAll, queryOne, execute, parseJson, nowIso } = require('../db');
const { requireAuth, hasPermission } = require('../middleware/auth');
const { recordAudit } = require('../middleware/audit');
const {
  startWorkflowInstance,
  completeWaitingNode,
  getInstanceDetail,
  draftWorkflowFromPrompt,
  runWebhookNode,
} = require('../services/workflowEngine');

const router = express.Router();

router.get('/definitions', requireAuth, (req, res) => {
  const tenantId = req.user.tenant_id || 'default';
  const rows = queryAll('SELECT * FROM wf_definitions WHERE tenant_id = ? ORDER BY updated_at DESC, id DESC', tenantId).map((d) => ({
    ...d,
    dag: parseJson(d.dag_json, { nodes: [], edges: [], variables: [] }),
  }));
  res.json({ definitions: rows });
});

router.post('/definitions', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'console:access')) return res.status(403).json({ error: '无权限' });
  const b = req.body || {};
  if (!b.name) return res.status(400).json({ error: '请填写流程名称' });
  const wfKey = (b.wf_key && String(b.wf_key).trim()) || `wf.custom.${Date.now().toString(36)}`;
  const ts = nowIso();
  const dag = b.dag || {
    variables: [],
    nodes: [
      { id: 'n_start', type: 'start', label: '开始', position: { x: 80, y: 160 }, config: {} },
      { id: 'n_end', type: 'end', label: '结束', position: { x: 420, y: 160 }, config: {} },
    ],
    edges: [{ id: 'e1', source: 'n_start', target: 'n_end' }],
  };
  try {
    const r = execute(
      `INSERT INTO wf_definitions (
        tenant_id, wf_key, name, module_type, description, version, status, dag_json, bound_entity_ref,
        created_by, created_by_name, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`,
      req.user.tenant_id || 'default',
      wfKey,
      String(b.name).trim(),
      b.module_type || 'service_request',
      String(b.description || ''),
      b.status || 'draft',
      JSON.stringify(dag),
      String(b.bound_entity_ref || ''),
      req.user.id,
      req.user.full_name,
      ts,
      ts
    );
    const id = Number(r.lastInsertRowid);
    recordAudit({ req, action: 'workflow.create', entityType: 'wf_definition', entityId: id, summary: `新建 DAG 流程：${b.name}` });
    res.status(201).json({ id, wf_key: wfKey });
  } catch (err) {
    res.status(400).json({ error: `流程保存失败（可能 Key 重复）: ${err.message}` });
  }
});

router.patch('/definitions/:id', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'console:access')) return res.status(403).json({ error: '无权限' });
  const id = Number(req.params.id);
  const cur = queryOne('SELECT * FROM wf_definitions WHERE id = ?', id);
  if (!cur) return res.status(404).json({ error: '流程定义不存在' });
  const b = req.body || {};
  const nextVersion = b.status === 'published' ? Number(cur.version || 1) + 1 : Number(cur.version || 1);
  execute(
    `UPDATE wf_definitions SET name = ?, module_type = ?, description = ?, status = ?, version = ?,
      dag_json = ?, bound_entity_ref = ?, updated_at = ? WHERE id = ?`,
    b.name ?? cur.name,
    b.module_type ?? cur.module_type,
    b.description ?? cur.description,
    b.status ?? cur.status,
    nextVersion,
    b.dag ? JSON.stringify(b.dag) : cur.dag_json,
    b.bound_entity_ref ?? cur.bound_entity_ref,
    nowIso(),
    id
  );
  recordAudit({ req, action: 'workflow.update', entityType: 'wf_definition', entityId: id, summary: `更新 DAG 流程「${b.name ?? cur.name}」(v${nextVersion})` });
  res.json({ ok: true, version: nextVersion });
});

router.delete('/definitions/:id', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'console:access')) return res.status(403).json({ error: '无权限' });
  const id = Number(req.params.id);
  execute('DELETE FROM wf_step_logs WHERE instance_id IN (SELECT id FROM wf_instances WHERE definition_id = ?)', id);
  execute('DELETE FROM wf_instances WHERE definition_id = ?', id);
  execute('DELETE FROM wf_definitions WHERE id = ?', id);
  res.json({ ok: true });
});

router.post('/ai-draft', requireAuth, async (req, res) => {
  const prompt = String(req.body?.prompt || '').trim();
  if (!prompt) return res.status(400).json({ error: '请描述您希望编排的流程需求' });
  try {
    const draft = await draftWorkflowFromPrompt(prompt, req.user);
    res.json({ draft });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/test-webhook', requireAuth, async (req, res) => {
  const { url, method = 'POST', simulate = false } = req.body || {};
  const result = await runWebhookNode({ label: '连通性测试', config: { url, method, simulate } }, { test: true, actor: req.user.full_name });
  res.json(result);
});

router.get('/instances', requireAuth, (req, res) => {
  const tenantId = req.user.tenant_id || 'default';
  const defId = req.query.definition_id ? Number(req.query.definition_id) : null;
  const rows = defId
    ? queryAll('SELECT * FROM wf_instances WHERE tenant_id = ? AND definition_id = ? ORDER BY id DESC LIMIT 30', tenantId, defId)
    : queryAll('SELECT * FROM wf_instances WHERE tenant_id = ? ORDER BY id DESC LIMIT 30', tenantId);
  res.json({
    instances: rows.map((r) => ({
      ...r,
      current_node_ids: parseJson(r.current_node_ids_json, []),
      completed_node_ids: parseJson(r.completed_node_ids_json, []),
      context: parseJson(r.context_json, {}),
    })),
  });
});

router.post('/instances/start', requireAuth, async (req, res) => {
  try {
    const { definition_id, entity_type, entity_id, entity_no, context } = req.body || {};
    const inst = await startWorkflowInstance({
      definitionId: definition_id,
      entityType: entity_type || 'custom',
      entityId: entity_id || null,
      entityNo: entity_no || '',
      context: context || {},
      user: req.user,
      tenantId: req.user.tenant_id || 'default',
    });
    res.status(201).json({ instance: inst });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/instances/:id', requireAuth, (req, res) => {
  const inst = getInstanceDetail(Number(req.params.id));
  if (!inst) return res.status(404).json({ error: '流程实例不存在' });
  res.json({ instance: inst });
});

router.post('/instances/:id/nodes/:nodeId/complete', requireAuth, async (req, res) => {
  try {
    const inst = await completeWaitingNode(
      Number(req.params.id),
      req.params.nodeId,
      req.body?.decision || 'approve',
      req.user
    );
    res.json({ instance: inst });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

module.exports = router;
