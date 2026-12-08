const vm = require('node:vm');
const { queryOne, queryAll, execute, parseJson, nowIso } = require('../db');
const { nextTicketNo } = require('../db/schema');
const { getActiveLlmModel, callChatWithTools } = require('./llmClient');

function evalConditionExpr(expr, ctx = {}) {
  if (!expr || !String(expr).trim()) return true;
  try {
    const sandbox = { ...ctx };
    const script = new vm.Script(`Boolean(${expr})`, { filename: 'wf-condition.js' });
    return Boolean(script.runInContext(vm.createContext(sandbox), { timeout: 100 }));
  } catch {
    return false;
  }
}

async function runWebhookNode(node, context) {
  const cfg = node.config || {};
  const url = String(cfg.url || '').trim();
  if (!url) return { ok: true, simulated: true, note: '未配置 URL，跳过发送' };
  if (cfg.simulate || /demo|example\.com/i.test(url)) {
    return { ok: true, simulated: true, status: 200, url, note: '已按安全演示模式模拟投递 Webhook' };
  }
  try {
    const resp = await fetch(url, {
      method: cfg.method || 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'nova_itsm.workflow', node: node.label, context }),
      signal: AbortSignal.timeout(5000),
    });
    return { ok: resp.ok, status: resp.status, url };
  } catch (err) {
    return { ok: false, error: err.message, url };
  }
}

/**
 * Starts and advances a DAG workflow instance until it hits an approval/manual gate or reaches END.
 */
async function startWorkflowInstance({
  definitionId,
  entityType = 'custom',
  entityId = null,
  entityNo = '',
  context = {},
  user = null,
  tenantId = 'default',
}) {
  const def = queryOne('SELECT * FROM wf_definitions WHERE id = ?', Number(definitionId));
  if (!def) throw new Error('流程定义不存在');
  const dag = parseJson(def.dag_json, { nodes: [], edges: [], variables: [] });
  const nodes = dag.nodes || [];
  const edges = dag.edges || [];
  const startNode = nodes.find((n) => n.type === 'start') || nodes[0];
  if (!startNode) throw new Error('流程定义缺少开始节点');

  const mergedCtx = {};
  for (const v of dag.variables || []) {
    if (v.name) mergedCtx[v.name] = v.defaultValue;
  }
  Object.assign(mergedCtx, context || {});

  const ts = nowIso();
  const instanceNo = nextTicketNo('WFI');
  const r = execute(
    `INSERT INTO wf_instances (
      tenant_id, instance_no, definition_id, wf_key, wf_name, entity_type, entity_id, entity_no,
      status, current_node_ids_json, completed_node_ids_json, context_json, started_by, started_by_name, started_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'running', '[]', '[]', ?, ?, ?, ?)`,
    tenantId,
    instanceNo,
    def.id,
    def.wf_key,
    def.name,
    entityType,
    entityId,
    entityNo || instanceNo,
    JSON.stringify(mergedCtx),
    user?.id || null,
    user?.full_name || '系统',
    ts
  );
  const instId = Number(r.lastInsertRowid);
  return advanceInstance(instId, [startNode.id], user);
}

async function advanceInstance(instanceId, queueNodeIds = [], user = null) {
  const inst = queryOne('SELECT * FROM wf_instances WHERE id = ?', Number(instanceId));
  if (!inst) throw new Error('流程实例不存在');
  const def = queryOne('SELECT * FROM wf_definitions WHERE id = ?', inst.definition_id);
  const dag = parseJson(def?.dag_json, { nodes: [], edges: [] });
  const nodeMap = new Map((dag.nodes || []).map((n) => [n.id, n]));
  const edges = dag.edges || [];

  const completed = new Set(parseJson(inst.completed_node_ids_json, []));
  const waiting = new Set(parseJson(inst.current_node_ids_json, []));
  const context = parseJson(inst.context_json, {});

  const queue = [...queueNodeIds];
  let safety = 0;

  while (queue.length > 0 && safety < 40) {
    safety += 1;
    const nodeId = queue.shift();
    const node = nodeMap.get(nodeId);
    if (!node || completed.has(nodeId)) continue;

    const t0 = Date.now();
    const outEdges = edges.filter((e) => e.source === nodeId);

    if (node.type === 'start' || node.type === 'parallel_split') {
      completed.add(nodeId);
      waiting.delete(nodeId);
      execute(
        `INSERT INTO wf_step_logs (instance_id, node_id, node_type, node_label, status, actor_name, output_json, duration_ms, created_at)
         VALUES (?, ?, ?, ?, 'completed', ?, ?, ?, ?)`,
        inst.id, node.id, node.type, node.label || node.type, user?.full_name || '系统',
        JSON.stringify({ next: outEdges.map((e) => e.target) }), Date.now() - t0, nowIso()
      );
      for (const e of outEdges) queue.push(e.target);
    } else if (node.type === 'parallel_join') {
      const inEdges = edges.filter((e) => e.target === nodeId);
      const allDone = inEdges.every((e) => completed.has(e.source));
      if (!allDone) {
        waiting.add(nodeId);
        continue;
      }
      completed.add(nodeId);
      waiting.delete(nodeId);
      execute(
        `INSERT INTO wf_step_logs (instance_id, node_id, node_type, node_label, status, actor_name, output_json, duration_ms, created_at)
         VALUES (?, ?, ?, ?, 'completed', '系统', '{"joined":true}', ?, ?)`,
        inst.id, node.id, node.type, node.label || '并行汇聚', Date.now() - t0, nowIso()
      );
      for (const e of outEdges) queue.push(e.target);
    } else if (node.type === 'condition') {
      const passed = evalConditionExpr(node.config?.expression, context);
      completed.add(nodeId);
      waiting.delete(nodeId);
      const chosen = outEdges.filter((e) => {
        if (!e.condition) return true;
        return String(e.condition).toLowerCase() === String(passed);
      });
      const nextTargets = (chosen.length > 0 ? chosen : outEdges.slice(0, 1)).map((e) => e.target);
      execute(
        `INSERT INTO wf_step_logs (instance_id, node_id, node_type, node_label, status, actor_name, output_json, duration_ms, created_at)
         VALUES (?, ?, ?, ?, 'completed', '规则引擎', ?, ?, ?)`,
        inst.id, node.id, node.type, node.label || '条件分支',
        JSON.stringify({ expression: node.config?.expression || '', result: passed, next: nextTargets }),
        Date.now() - t0, nowIso()
      );
      for (const tgt of nextTargets) queue.push(tgt);
    } else if (node.type === 'webhook') {
      const whRes = await runWebhookNode(node, context);
      completed.add(nodeId);
      waiting.delete(nodeId);
      execute(
        `INSERT INTO wf_step_logs (instance_id, node_id, node_type, node_label, status, actor_name, output_json, duration_ms, created_at)
         VALUES (?, ?, ?, ?, ?, 'Webhook 连接器', ?, ?, ?)`,
        inst.id, node.id, node.type, node.label || 'Webhook',
        whRes.ok ? 'completed' : 'failed', JSON.stringify(whRes), Date.now() - t0, nowIso()
      );
      for (const e of outEdges) queue.push(e.target);
    } else if (node.type === 'ai_agent') {
      completed.add(nodeId);
      waiting.delete(nodeId);
      const summary = `AI 节点已完成分析（${node.config?.prompt || '智能研判'}），上下文变量：${JSON.stringify(context)}`;
      context.ai_summary = summary;
      execute(
        `INSERT INTO wf_step_logs (instance_id, node_id, node_type, node_label, status, actor_name, output_json, duration_ms, created_at)
         VALUES (?, ?, ?, ?, 'completed', 'AI Agent', ?, ?, ?)`,
        inst.id, node.id, node.type, node.label || 'AI 智能节点',
        JSON.stringify({ summary }), Date.now() - t0, nowIso()
      );
      for (const e of outEdges) queue.push(e.target);
    } else if (node.type === 'approval' || node.type === 'sub_task') {
      // Pause at human gate!
      waiting.add(nodeId);
      execute(
        `INSERT INTO wf_step_logs (instance_id, node_id, node_type, node_label, status, actor_name, output_json, duration_ms, created_at)
         VALUES (?, ?, ?, ?, 'waiting', ?, ?, ?, ?)`,
        inst.id, node.id, node.type, node.label || node.type,
        node.type === 'approval' ? '待审批人处理' : '待支持组执行',
        JSON.stringify({ config: node.config || {} }), Date.now() - t0, nowIso()
      );
    } else if (node.type === 'end') {
      completed.add(nodeId);
      waiting.clear();
      execute(
        `INSERT INTO wf_step_logs (instance_id, node_id, node_type, node_label, status, actor_name, output_json, duration_ms, created_at)
         VALUES (?, ?, ?, ?, 'completed', '系统', '{"finished":true}', ?, ?)`,
        inst.id, node.id, node.type, node.label || '流程结束', Date.now() - t0, nowIso()
      );
    }
  }

  const endReached = (dag.nodes || []).some((n) => n.type === 'end' && completed.has(n.id));
  const nextStatus = endReached ? 'completed' : waiting.size > 0 ? 'waiting_approval' : 'completed';
  execute(
    `UPDATE wf_instances SET status = ?, current_node_ids_json = ?, completed_node_ids_json = ?, context_json = ?, completed_at = ? WHERE id = ?`,
    nextStatus,
    JSON.stringify(Array.from(waiting)),
    JSON.stringify(Array.from(completed)),
    JSON.stringify(context),
    nextStatus === 'completed' ? nowIso() : null,
    inst.id
  );
  return getInstanceDetail(inst.id);
}

async function completeWaitingNode(instanceId, nodeId, decision = 'approve', user = null) {
  const inst = queryOne('SELECT * FROM wf_instances WHERE id = ?', Number(instanceId));
  if (!inst) throw new Error('流程实例不存在');
  const def = queryOne('SELECT * FROM wf_definitions WHERE id = ?', inst.definition_id);
  const dag = parseJson(def?.dag_json, { nodes: [], edges: [] });
  const node = (dag.nodes || []).find((n) => n.id === nodeId);
  if (!node) throw new Error('节点不存在');

  const completed = new Set(parseJson(inst.completed_node_ids_json, []));
  const waiting = new Set(parseJson(inst.current_node_ids_json, []));
  waiting.delete(nodeId);

  if (decision === 'reject') {
    execute(
      `INSERT INTO wf_step_logs (instance_id, node_id, node_type, node_label, status, actor_name, output_json, duration_ms, created_at)
       VALUES (?, ?, ?, ?, 'failed', ?, '{"decision":"rejected"}', 0, ?)`,
      inst.id, node.id, node.type, node.label, user?.full_name || '审批人', nowIso()
    );
    execute(
      `UPDATE wf_instances SET status = 'rejected', current_node_ids_json = '[]', completed_at = ? WHERE id = ?`,
      nowIso(), inst.id
    );
    return getInstanceDetail(inst.id);
  }

  completed.add(nodeId);
  execute(
    `INSERT INTO wf_step_logs (instance_id, node_id, node_type, node_label, status, actor_name, output_json, duration_ms, created_at)
     VALUES (?, ?, ?, ?, 'completed', ?, '{"decision":"approved"}', 0, ?)`,
    inst.id, node.id, node.type, node.label, user?.full_name || '处理人', nowIso()
  );
  execute(
    `UPDATE wf_instances SET current_node_ids_json = ?, completed_node_ids_json = ? WHERE id = ?`,
    JSON.stringify(Array.from(waiting)),
    JSON.stringify(Array.from(completed)),
    inst.id
  );

  const outEdges = (dag.edges || []).filter((e) => e.source === nodeId);
  return advanceInstance(inst.id, outEdges.map((e) => e.target), user);
}

function getInstanceDetail(instanceId) {
  const inst = queryOne('SELECT * FROM wf_instances WHERE id = ?', Number(instanceId));
  if (!inst) return null;
  const logs = queryAll('SELECT * FROM wf_step_logs WHERE instance_id = ? ORDER BY id ASC', inst.id).map((l) => ({
    ...l,
    output: parseJson(l.output_json, {}),
  }));
  return {
    ...inst,
    current_node_ids: parseJson(inst.current_node_ids_json, []),
    completed_node_ids: parseJson(inst.completed_node_ids_json, []),
    context: parseJson(inst.context_json, {}),
    logs,
  };
}

async function draftWorkflowFromPrompt(prompt, user = null) {
  const model = getActiveLlmModel();
  if (model && model.isConfigured) {
    try {
      const sys = `你是 ITSM 流程架构师。根据用户的自然语言需求输出一个严格 JSON 对象（不要 markdown 代码块），结构如下：
{
  "name": "流程名称",
  "wf_key": "wf.custom.xxx",
  "module_type": "service_request|change|incident|custom",
  "description": "简短说明",
  "dag": {
    "variables": [{"name":"risk_level","type":"string","defaultValue":"medium"}],
    "nodes": [
      {"id":"n_start","type":"start","label":"开始","position":{"x":60,"y":160},"config":{}},
      {"id":"n_1","type":"approval|condition|parallel_split|parallel_join|sub_task|webhook|ai_agent","label":"节点名","position":{"x":280,"y":160},"config":{}},
      {"id":"n_end","type":"end","label":"结束","position":{"x":900,"y":160},"config":{}}
    ],
    "edges": [{"id":"e1","source":"n_start","target":"n_1","label":"","condition":""}]
  }
}`;
      const { message } = await callChatWithTools({
        model,
        messages: [
          { role: 'system', content: sys },
          { role: 'user', content: prompt },
        ],
        feature: 'workflow_ai_draft',
        actorName: user?.full_name || '管理员',
      });
      const raw = String(message.content || '').replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      const parsed = JSON.parse(raw);
      if (parsed?.dag?.nodes?.length >= 2) return { ...parsed, engine: model.name };
    } catch (err) {
      console.warn('[workflow ai-draft] LLM fallback:', err.message);
    }
  }

  // Crisp deterministic fallback when LLM key is absent
  const isParallel = /并行|同时|分派/.test(prompt);
  const hasWebhook = /webhook|飞书|企微|通知|推送|短信/i.test(prompt);
  const title = prompt.slice(0, 22).replace(/[。！？.!?]+$/, '') || '智能生成审批与履约流';
  const nodes = [
    { id: 'n_start', type: 'start', label: '提交申请', position: { x: 60, y: 160 }, config: {} },
    { id: 'n_app1', type: 'approval', label: '直属主管审批', position: { x: 260, y: 160 }, config: { approver_type: 'direct_manager' } },
  ];
  const edges = [{ id: 'e1', source: 'n_start', target: 'n_app1' }];
  let lastId = 'n_app1';
  let x = 480;

  if (isParallel) {
    nodes.push(
      { id: 'n_split', type: 'parallel_split', label: '并行分发', position: { x, y: 160 }, config: {} },
      { id: 'n_t1', type: 'sub_task', label: '权限与账号开通', position: { x: x + 210, y: 70 }, config: { support_group_code: 'SG-APP' } },
      { id: 'n_t2', type: 'sub_task', label: '设备与环境准备', position: { x: x + 210, y: 250 }, config: { support_group_code: 'SG-DESK' } },
      { id: 'n_join', type: 'parallel_join', label: '并行汇聚', position: { x: x + 430, y: 160 }, config: {} }
    );
    edges.push(
      { id: 'e2', source: lastId, target: 'n_split' },
      { id: 'e3', source: 'n_split', target: 'n_t1' },
      { id: 'e4', source: 'n_split', target: 'n_t2' },
      { id: 'e5', source: 'n_t1', target: 'n_join' },
      { id: 'e6', source: 'n_t2', target: 'n_join' }
    );
    lastId = 'n_join';
    x += 640;
  } else {
    nodes.push({ id: 'n_t1', type: 'sub_task', label: '运维工程师履约执行', position: { x, y: 160 }, config: { support_group_code: 'SG-DESK' } });
    edges.push({ id: 'e2', source: lastId, target: 'n_t1' });
    lastId = 'n_t1';
    x += 230;
  }

  if (hasWebhook) {
    nodes.push({ id: 'n_wh', type: 'webhook', label: 'Webhook 自动通知', position: { x, y: 160 }, config: { url: 'https://open.feishu.cn/open-apis/bot/v2/hook/demo', method: 'POST', simulate: true } });
    edges.push({ id: 'e_wh', source: lastId, target: 'n_wh' });
    lastId = 'n_wh';
    x += 230;
  }

  nodes.push({ id: 'n_end', type: 'end', label: '办结归档', position: { x, y: 160 }, config: {} });
  edges.push({ id: 'e_end', source: lastId, target: 'n_end' });

  return {
    name: title,
    wf_key: `wf.ai.${Date.now().toString(36)}`,
    module_type: /变更|发布|升级/.test(prompt) ? 'change' : 'service_request',
    description: `基于指令自动生成的 DAG 流程：${prompt}`,
    dag: { variables: [], nodes, edges },
    engine: 'builtin_planner',
  };
}

module.exports = {
  startWorkflowInstance,
  advanceInstance,
  completeWaitingNode,
  getInstanceDetail,
  draftWorkflowFromPrompt,
  runWebhookNode,
};
