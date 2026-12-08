const vm = require('node:vm');
const crypto = require('node:crypto');
const { CONSOLE_ORIGIN } = require('../config');
const { queryOne, queryAll, execute, parseJson, nowIso } = require('../db');
const { nextTicketNo } = require('../db/schema');
const { getActiveLlmModel, callChatWithTools } = require('./llmClient');
const { calculateRequestSla } = require('./slaEngine');
const { dispatchEventNotification } = require('./notificationService');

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

function resolveNodeApprovers(nodeConfig = {}, srRow = null, tenantId = 'default') {
  const type = nodeConfig.approver_type || 'direct_manager';
  const requester = srRow?.requester_id ? queryOne('SELECT * FROM users WHERE id = ?', srRow.requester_id) : null;

  if (type === 'direct_manager' && requester?.manager_id) {
    return [Number(requester.manager_id)];
  }
  if (type === 'support_group_lead' && nodeConfig.support_group_code) {
    const sg = queryOne('SELECT lead_user_id FROM support_groups WHERE tenant_id = ? AND code = ?', tenantId, nodeConfig.support_group_code);
    if (sg?.lead_user_id) return [Number(sg.lead_user_id)];
  }
  if (type === 'approval_group' && nodeConfig.support_group_code) {
    const sg = queryOne('SELECT id, lead_user_id FROM support_groups WHERE tenant_id = ? AND code = ?', tenantId, nodeConfig.support_group_code);
    if (sg) {
      const members = queryAll('SELECT user_id FROM support_group_members WHERE support_group_id = ?', sg.id).map((m) => Number(m.user_id));
      if (members.length > 0) return members;
      if (sg.lead_user_id) return [Number(sg.lead_user_id)];
    }
  }
  if (type === 'specific_user' && nodeConfig.user_id) {
    return [Number(nodeConfig.user_id)];
  }
  const fallback = queryOne("SELECT id FROM users WHERE username IN ('lead','admin') ORDER BY id ASC LIMIT 1");
  return fallback ? [Number(fallback.id)] : [];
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

  const isRealSr = inst.entity_type === 'service_request' && Boolean(inst.entity_id);
  const queue = [...queueNodeIds];
  let safety = 0;

  while (queue.length > 0 && safety < 50) {
    safety += 1;
    const nodeId = queue.shift();
    const node = nodeMap.get(nodeId);
    if (!node || completed.has(nodeId)) continue;

    const t0 = Date.now();
    const ts = nowIso();
    const outEdges = edges.filter((e) => e.source === nodeId);

    if (node.type === 'start' || node.type === 'parallel_split') {
      completed.add(nodeId);
      waiting.delete(nodeId);
      execute(
        `INSERT INTO wf_step_logs (instance_id, node_id, node_type, node_label, status, actor_name, output_json, duration_ms, created_at)
         VALUES (?, ?, ?, ?, 'completed', ?, ?, ?, ?)`,
        inst.id, node.id, node.type, node.label || node.type, user?.full_name || '系统',
        JSON.stringify({ next: outEdges.map((e) => e.target) }), Date.now() - t0, ts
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
        inst.id, node.id, node.type, node.label || '并行汇聚', Date.now() - t0, ts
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
        Date.now() - t0, ts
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
        whRes.ok ? 'completed' : 'failed', JSON.stringify(whRes), Date.now() - t0, ts
      );
      if (isRealSr) {
        execute(
          `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_name, is_public, created_at)
           VALUES (?, 'service_request', ?, 'system_event', ?, 'DAG 流程引擎', 1, ?)`,
          inst.tenant_id, inst.entity_id, `流程节点「${node.label}」执行完成（${whRes.note || whRes.status || 'OK'}）。`, ts
        );
      }
      for (const e of outEdges) queue.push(e.target);
    } else if (node.type === 'ai_agent') {
      completed.add(nodeId);
      waiting.delete(nodeId);
      const summary = `AI 节点已完成分析（${node.config?.prompt || '智能研判'}），上下文：${JSON.stringify(context).slice(0, 160)}`;
      context.ai_summary = summary;
      execute(
        `INSERT INTO wf_step_logs (instance_id, node_id, node_type, node_label, status, actor_name, output_json, duration_ms, created_at)
         VALUES (?, ?, ?, ?, 'completed', 'AI Agent', ?, ?, ?)`,
        inst.id, node.id, node.type, node.label || 'AI 智能节点',
        JSON.stringify({ summary }), Date.now() - t0, ts
      );
      for (const e of outEdges) queue.push(e.target);
    } else if (node.type === 'approval') {
      waiting.add(nodeId);
      if (isRealSr) {
        const srRow = queryOne('SELECT * FROM service_requests WHERE id = ?', inst.entity_id);
        const existingApp = queryOne("SELECT id FROM approvals WHERE wf_instance_id = ? AND wf_node_id = ? AND status = 'pending'", inst.id, node.id);
        if (srRow && !existingApp) {
          const approverIds = resolveNodeApprovers(node.config, srRow, inst.tenant_id);
          const stepOrder = Number(queryOne('SELECT COALESCE(MAX(step_order), 0) AS m FROM approvals WHERE entity_type = ? AND entity_id = ?', 'service_request', srRow.id)?.m || 0) + 1;
          const mode = node.config?.mode || (node.config?.approver_type === 'approval_group' ? 'any' : 'serial');
          const expIso = new Date(Date.now() + 7 * 86400000).toISOString();
          const requester = queryOne('SELECT full_name FROM users WHERE id = ?', srRow.requester_id);
          for (const uid of approverIds) {
            const tok = crypto.randomBytes(18).toString('hex');
            execute(
              `INSERT INTO approvals (tenant_id, entity_type, entity_id, step_order, step_name, mode, approver_id, status, action_token, token_expires_at, group_code, wf_instance_id, wf_node_id, created_at)
               VALUES (?, 'service_request', ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)`,
              inst.tenant_id, srRow.id, stepOrder, node.label || '流程审批', mode, uid, tok, expIso,
              node.config?.support_group_code || '', inst.id, node.id, ts
            );
            await dispatchEventNotification({
              eventCode: 'request.approval_needed',
              recipientUserIds: [uid],
              vars: {
                ticket_no: srRow.ticket_no,
                title: srRow.title,
                offering_name: context.offering_name || '',
                requester: requester?.full_name || '',
                approval_url: `${CONSOLE_ORIGIN}/?approveToken=${tok}`,
              },
              entityType: 'service_request',
              entityId: srRow.id,
              tenantId: inst.tenant_id,
            });
          }
          execute(
            `UPDATE service_requests SET status = 'pending_approval', approval_status = 'pending', current_approval_step = ?, updated_at = ? WHERE id = ?`,
            stepOrder, ts, srRow.id
          );
        }
      }
      execute(
        `INSERT INTO wf_step_logs (instance_id, node_id, node_type, node_label, status, actor_name, output_json, duration_ms, created_at)
         VALUES (?, ?, ?, ?, 'waiting', '待审批人处理', ?, ?, ?)`,
        inst.id, node.id, node.type, node.label || '审批节点', JSON.stringify({ config: node.config || {} }), Date.now() - t0, ts
      );
    } else if (node.type === 'sub_task') {
      waiting.add(nodeId);
      if (isRealSr) {
        const srRow = queryOne('SELECT * FROM service_requests WHERE id = ?', inst.entity_id);
        const existingTask = queryOne('SELECT id FROM tasks WHERE wf_instance_id = ? AND wf_node_id = ?', inst.id, node.id);
        if (srRow && !existingTask) {
          // Recalculate fulfillment SLA cleanly once moving out of approval!
          if (srRow.status !== 'in_fulfillment') {
            const offering = queryOne('SELECT * FROM service_offerings WHERE id = ?', srRow.offering_id);
            const freshSla = calculateRequestSla(offering?.sla_policy_id || srRow.sla_policy_id, offering?.estimated_delivery_hours || 24, new Date(), srRow.tenant_id);
            execute(
              `UPDATE service_requests SET status = 'in_fulfillment', approval_status = 'approved', sla_due = ?, sla_breached = 0, updated_at = ? WHERE id = ?`,
              freshSla.sla_due, ts, srRow.id
            );
          }
          const sg = node.config?.support_group_code
            ? queryOne('SELECT id FROM support_groups WHERE tenant_id = ? AND code = ?', inst.tenant_id, node.config.support_group_code)
            : null;
          const sgId = sg?.id || srRow.support_group_id || null;
          const taskNo = nextTicketNo('TSK');
          const seq = Number(queryOne("SELECT COUNT(*) AS c FROM tasks WHERE parent_type = 'service_request' AND parent_id = ?", srRow.id)?.c || 0) + 1;
          execute(
            `INSERT INTO tasks (
              tenant_id, task_no, title, description, parent_type, parent_id, seq_order,
              execution_mode, status, priority, support_group_id, wf_instance_id, wf_node_id,
              created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'service_request', ?, ?, 'parallel', 'open', 'P3', ?, ?, ?, ?, ?, ?)`,
            inst.tenant_id, taskNo, node.config?.task_title || node.label || '流程履约任务',
            `由 DAG 流程节点「${node.label}」自动派发`, srRow.id, seq, sgId, inst.id, node.id,
            srRow.created_by || 1, ts, ts
          );
          execute(
            `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_name, is_public, created_at)
             VALUES (?, 'service_request', ?, 'system_event', ?, 'DAG 流程引擎', 1, ?)`,
            inst.tenant_id, srRow.id, `DAG 流程已自动派发履约任务 ${taskNo}：${node.config?.task_title || node.label}。`, ts
          );
        }
      }
      execute(
        `INSERT INTO wf_step_logs (instance_id, node_id, node_type, node_label, status, actor_name, output_json, duration_ms, created_at)
         VALUES (?, ?, ?, ?, 'waiting', '待支持组执行', ?, ?, ?)`,
        inst.id, node.id, node.type, node.label || '运维子任务', JSON.stringify({ config: node.config || {} }), Date.now() - t0, ts
      );
    } else if (node.type === 'end') {
      completed.add(nodeId);
      waiting.clear();
      execute(
        `INSERT INTO wf_step_logs (instance_id, node_id, node_type, node_label, status, actor_name, output_json, duration_ms, created_at)
         VALUES (?, ?, ?, ?, 'completed', '系统', '{"finished":true}', ?, ?)`,
        inst.id, node.id, node.type, node.label || '流程结束', Date.now() - t0, ts
      );
      if (isRealSr) {
        const srRow = queryOne('SELECT * FROM service_requests WHERE id = ?', inst.entity_id);
        if (srRow && !['fulfilled', 'closed', 'cancelled', 'rejected'].includes(srRow.status)) {
          execute(
            `UPDATE service_requests SET status = 'fulfilled', approval_status = 'approved', fulfilled_at = ?, updated_at = ? WHERE id = ?`,
            ts, ts, srRow.id
          );
          execute(
            `INSERT INTO work_logs (tenant_id, entity_type, entity_id, log_type, content, author_name, is_public, created_at)
             VALUES (?, 'service_request', ?, 'status_change', 'DAG 流程引擎全部节点已执行完毕，服务请求自动标记为「已交付」。', 'DAG 流程引擎', 1, ?)`,
            inst.tenant_id, srRow.id, ts
          );
          await dispatchEventNotification({
            eventCode: 'request.fulfilled',
            recipientUserIds: [srRow.requester_id],
            vars: { ticket_no: srRow.ticket_no, title: srRow.title },
            entityType: 'service_request',
            entityId: srRow.id,
            tenantId: inst.tenant_id,
          });
        }
      }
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
  const def = queryOne('SELECT dag_json, version, name FROM wf_definitions WHERE id = ?', inst.definition_id);
  const logs = queryAll('SELECT * FROM wf_step_logs WHERE instance_id = ? ORDER BY id ASC', inst.id).map((l) => ({
    ...l,
    output: parseJson(l.output_json, {}),
  }));
  return {
    ...inst,
    dag: parseJson(def?.dag_json, { nodes: [], edges: [] }),
    wf_version: def?.version || 1,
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
