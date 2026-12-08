import React, { useCallback, useEffect, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  Handle,
  Position,
  MarkerType,
  addEdge,
  useNodesState,
  useEdgesState,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import dagre from '@dagrejs/dagre';
import {
  Play,
  Flag,
  Stamp,
  GitBranch,
  GitFork,
  GitMerge,
  CheckSquare,
  Webhook,
  Bot,
  Sparkles,
  Save,
  UploadCloud,
  Trash2,
  Plus,
  LayoutGrid,
  CheckCircle2,
  XCircle,
  Clock,
  Activity,
  Send,
} from 'lucide-react';
import { apiFetch } from '../api';
import { NiceSelect, formatDateTime } from '../components/UiBits';
import { showToast, openConfirm, openPrompt } from '../components/AppDialog';

const NODE_CATALOG = [
  { type: 'start', label: '流程开始', icon: Play, color: 'bg-emerald-600', light: 'bg-emerald-50 border-emerald-200 text-emerald-700' },
  { type: 'approval', label: '审批 / 会签', icon: Stamp, color: 'bg-amber-500', light: 'bg-amber-50 border-amber-200 text-amber-800' },
  { type: 'condition', label: '条件分支', icon: GitBranch, color: 'bg-violet-600', light: 'bg-violet-50 border-violet-200 text-violet-700' },
  { type: 'parallel_split', label: '并行分叉', icon: GitFork, color: 'bg-sky-600', light: 'bg-sky-50 border-sky-200 text-sky-700' },
  { type: 'parallel_join', label: '并行汇聚', icon: GitMerge, color: 'bg-sky-600', light: 'bg-sky-50 border-sky-200 text-sky-700' },
  { type: 'sub_task', label: '运维子任务', icon: CheckSquare, color: 'bg-blue-600', light: 'bg-blue-50 border-blue-200 text-blue-700' },
  { type: 'webhook', label: 'HTTP Webhook', icon: Webhook, color: 'bg-indigo-600', light: 'bg-indigo-50 border-indigo-200 text-indigo-700' },
  { type: 'ai_agent', label: 'AI 智能节点', icon: Bot, color: 'bg-fuchsia-600', light: 'bg-fuchsia-50 border-fuchsia-200 text-fuchsia-700' },
  { type: 'end', label: '流程结束', icon: Flag, color: 'bg-slate-800', light: 'bg-slate-100 border-slate-300 text-slate-700' },
];

const NODE_META_MAP = Object.fromEntries(NODE_CATALOG.map((n) => [n.type, n]));

function DagNode({ data, selected }) {
  const meta = NODE_META_MAP[data.nodeType] || NODE_META_MAP.sub_task;
  const Icon = meta.icon;
  const rt = data.runtimeStatus; // completed | waiting | idle

  return (
    <div
      className={`min-w-[178px] max-w-[220px] rounded-xl bg-white border transition-all shadow-sm overflow-hidden ${
        rt === 'waiting'
          ? 'border-amber-500 ring-4 ring-amber-400/30 shadow-md'
          : rt === 'completed'
            ? 'border-emerald-500 ring-2 ring-emerald-400/20'
            : selected
              ? 'border-brand ring-2 ring-brand/25 shadow-md'
              : 'border-slate-200 hover:border-slate-400'
      }`}
    >
      {data.nodeType !== 'start' && <Handle type="target" position={Position.Left} className="!w-2.5 !h-2.5 !bg-slate-400 !border-white" />}
      <div className={`h-1 w-full ${rt === 'completed' ? 'bg-emerald-500' : rt === 'waiting' ? 'bg-amber-500' : meta.color}`} />
      <div className="px-3 py-2.5 flex items-center gap-2.5">
        <div className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${meta.light}`}>
          <Icon className="w-3.5 h-3.5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[10px] text-slate-400 font-medium">{meta.label}</div>
          <div className="text-xs font-semibold text-slate-900 truncate">{data.label}</div>
        </div>
        {rt === 'completed' && <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />}
        {rt === 'waiting' && <Clock className="w-4 h-4 text-amber-500 animate-pulse shrink-0" />}
      </div>
      {data.nodeType !== 'end' && <Handle type="source" position={Position.Right} className="!w-2.5 !h-2.5 !bg-slate-400 !border-white" />}
    </div>
  );
}

const RF_NODE_TYPES = { dagNode: DagNode };

function autoLayoutLR(nodes, edges) {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: 'LR', nodesep: 55, ranksep: 75, marginx: 30, marginy: 30 });
  for (const n of nodes) g.setNode(n.id, { width: 195, height: 64 });
  for (const e of edges) g.setEdge(e.source, e.target);
  dagre.layout(g);
  return nodes.map((n) => {
    const p = g.node(n.id);
    return p ? { ...n, position: { x: p.x - 98, y: p.y - 32 } } : n;
  });
}

function toReactFlow(dag, activeInstance = null) {
  const doneSet = new Set(activeInstance?.completed_node_ids || []);
  const waitSet = new Set(activeInstance?.current_node_ids || []);

  const rfNodes = (dag?.nodes || []).map((n) => ({
    id: n.id,
    type: 'dagNode',
    position: n.position || { x: 100, y: 120 },
    data: {
      nodeType: n.type,
      label: n.label || NODE_META_MAP[n.type]?.label || n.type,
      config: n.config || {},
      runtimeStatus: waitSet.has(n.id) ? 'waiting' : doneSet.has(n.id) ? 'completed' : 'idle',
    },
  }));
  const rfEdges = (dag?.edges || []).map((e) => {
    const hot = doneSet.has(e.source) && (doneSet.has(e.target) || waitSet.has(e.target));
    return {
      id: e.id || `e-${e.source}-${e.target}`,
      source: e.source,
      target: e.target,
      label: e.label || '',
      data: { condition: e.condition || '' },
      type: 'smoothstep',
      animated: hot,
      style: { stroke: hot ? '#10b981' : '#94a3b8', strokeWidth: hot ? 2.2 : 1.5 },
      labelStyle: { fontSize: 10, fill: '#475569' },
      labelBgStyle: { fill: '#ffffff', fillOpacity: 0.9 },
      markerEnd: { type: MarkerType.ArrowClosed, color: hot ? '#10b981' : '#94a3b8', width: 14, height: 14 },
    };
  });
  return { rfNodes, rfEdges };
}

export default function WorkflowsPage({ lookups }) {
  const [defs, setDefs] = useState([]);
  const [activeDefId, setActiveDefId] = useState('');
  const [meta, setMeta] = useState({ name: '', module_type: 'service_request', description: '', status: 'draft' });
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [selectedNodeId, setSelectedNodeId] = useState('');

  const [rightTab, setRightTab] = useState('inspector'); // inspector | instances
  const [instances, setInstances] = useState([]);
  const [activeInst, setActiveInst] = useState(null);
  const [saving, setSaving] = useState(false);
  const [aiDrafting, setAiDrafting] = useState(false);

  async function loadDefs(selectId = null) {
    const res = await apiFetch('/api/workflows/definitions');
    const list = res.definitions || [];
    setDefs(list);
    const targetId = selectId || activeDefId || (list[0]?.id ? String(list[0].id) : '');
    if (targetId) selectDef(list.find((d) => String(d.id) === String(targetId)) || list[0]);
  }

  async function loadInstances(defId) {
    if (!defId) return;
    const res = await apiFetch(`/api/workflows/instances?definition_id=${defId}`);
    setInstances(res.instances || []);
  }

  function selectDef(def, inst = null) {
    if (!def) return;
    setActiveDefId(String(def.id));
    setMeta({ name: def.name, module_type: def.module_type, description: def.description || '', status: def.status });
    const { rfNodes, rfEdges } = toReactFlow(def.dag, inst);
    setNodes(rfNodes);
    setEdges(rfEdges);
    setSelectedNodeId('');
    setActiveInst(inst);
    loadInstances(def.id);
  }

  useEffect(() => {
    loadDefs();
  }, []);

  const onConnect = useCallback(
    (params) =>
      setEdges((eds) =>
        addEdge(
          {
            ...params,
            type: 'smoothstep',
            style: { stroke: '#94a3b8', strokeWidth: 1.5 },
            markerEnd: { type: MarkerType.ArrowClosed, color: '#94a3b8', width: 14, height: 14 },
          },
          eds
        )
      ),
    []
  );

  function addNode(type) {
    const item = NODE_META_MAP[type] || NODE_META_MAP.sub_task;
    const id = `n_${type}_${Date.now().toString(36).slice(-4)}`;
    const newNode = {
      id,
      type: 'dagNode',
      position: { x: 180 + nodes.length * 40, y: 120 + (nodes.length % 3) * 70 },
      data: { nodeType: type, label: item.label, config: {}, runtimeStatus: 'idle' },
    };
    setNodes((nds) => [...nds, newNode]);
    setSelectedNodeId(id);
    setRightTab('inspector');
  }

  function serializeDag() {
    return {
      variables: [{ name: 'risk_level', type: 'string', defaultValue: 'high' }],
      nodes: nodes.map((n) => ({
        id: n.id,
        type: n.data.nodeType,
        label: n.data.label,
        position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
        config: n.data.config || {},
      })),
      edges: edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        label: e.label || '',
        condition: e.data?.condition || '',
      })),
    };
  }

  async function saveDefinition(statusOverride = null) {
    if (!activeDefId) return;
    setSaving(true);
    try {
      const dag = serializeDag();
      await apiFetch(`/api/workflows/definitions/${activeDefId}`, {
        method: 'PATCH',
        body: { ...meta, status: statusOverride || meta.status, dag },
      });
      showToast(statusOverride === 'published' ? '流程已发布上线（版本 +1）' : '流程草稿已保存', 'success');
      await loadDefs(activeDefId);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function createNewBlank() {
    const name = await openPrompt({ title: '新建 DAG 流程定义', placeholder: '输入流程名称，如：高风险数据库变更审批流', confirmText: '创建', required: true });
    if (!name) return;
    const res = await apiFetch('/api/workflows/definitions', { method: 'POST', body: { name, module_type: 'service_request', status: 'draft' } });
    showToast('已新建空白流程画布', 'success');
    await loadDefs(String(res.id));
  }

  async function handleAiDraft() {
    const prompt = await openPrompt({
      title: '✨ AI 一句话生成 DAG 流程图',
      placeholder: '例：员工申请 VPN 权限，先直属主管审批，再并行分派网络开通和资产登记，完成后推送飞书 Webhook 通知',
      confirmText: 'AI 立即编排',
      required: true,
    });
    if (!prompt) return;
    setAiDrafting(true);
    try {
      const { draft } = await apiFetch('/api/workflows/ai-draft', { method: 'POST', body: { prompt } });
      const created = await apiFetch('/api/workflows/definitions', {
        method: 'POST',
        body: { name: draft.name, wf_key: draft.wf_key, module_type: draft.module_type, description: draft.description, dag: draft.dag, status: 'draft' },
      });
      showToast(`AI (${draft.engine}) 已自动生成 DAG 流程图，可继续拖拽微调`, 'success');
      await loadDefs(String(created.id));
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setAiDrafting(false);
    }
  }

  async function handleStartTrialRun() {
    if (!activeDefId) return;
    await saveDefinition();
    const res = await apiFetch('/api/workflows/instances/start', {
      method: 'POST',
      body: { definition_id: Number(activeDefId), context: { risk_level: 'high' } },
    });
    const inst = res.instance;
    const curDef = defs.find((d) => String(d.id) === String(activeDefId));
    const { rfNodes, rfEdges } = toReactFlow(curDef ? { ...curDef.dag, ...serializeDag() } : serializeDag(), inst);
    setNodes(rfNodes);
    setEdges(rfEdges);
    setActiveInst(inst);
    setRightTab('instances');
    loadInstances(activeDefId);
    showToast(`已启动试运行实例 ${inst.instance_no}（当前状态：${inst.status}）`, 'success');
  }

  async function handleCompleteNode(nodeId, decision = 'approve') {
    if (!activeInst) return;
    const res = await apiFetch(`/api/workflows/instances/${activeInst.id}/nodes/${nodeId}/complete`, {
      method: 'POST',
      body: { decision },
    });
    const inst = res.instance;
    const { rfNodes, rfEdges } = toReactFlow(serializeDag(), inst);
    setNodes(rfNodes);
    setEdges(rfEdges);
    setActiveInst(inst);
    loadInstances(activeDefId);
    showToast(decision === 'approve' ? '节点已推进，流程继续流转' : '节点已驳回，流程终止', decision === 'approve' ? 'success' : 'info');
  }

  async function handleDeleteDef() {
    if (!activeDefId) return;
    const ok = await openConfirm({ title: '删除流程定义', message: `确定删除流程「${meta.name}」及其所有试运行实例吗？`, confirmText: '删除', danger: true });
    if (!ok) return;
    await apiFetch(`/api/workflows/definitions/${activeDefId}`, { method: 'DELETE' });
    setActiveDefId('');
    setActiveInst(null);
    showToast('已删除流程定义', 'info');
    loadDefs();
  }

  const selectedNode = nodes.find((n) => n.id === selectedNodeId);

  function updateSelectedNode(patch) {
    setNodes((nds) =>
      nds.map((n) =>
        n.id === selectedNodeId ? { ...n, data: { ...n.data, ...patch, config: { ...(n.data.config || {}), ...(patch.config || {}) } } } : n
      )
    );
  }

  function deleteSelectedNode() {
    setNodes((nds) => nds.filter((n) => n.id !== selectedNodeId));
    setEdges((eds) => eds.filter((e) => e.source !== selectedNodeId && e.target !== selectedNodeId));
    setSelectedNodeId('');
  }

  return (
    <div className="h-full flex flex-col min-h-0 bg-white">
      {/* Top Studio Header */}
      <div className="px-4 py-2 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0 bg-white">
        <div className="flex items-center gap-2 min-w-0">
          <GitBranch className="w-4 h-4 text-brand shrink-0" />
          <span className="text-sm font-semibold text-slate-900">可视化 DAG 流程引擎</span>
          <NiceSelect
            size="xs"
            className="w-64"
            value={activeDefId}
            onChange={(id) => selectDef(defs.find((d) => String(d.id) === String(id)))}
            placeholder="选择流程定义"
            options={defs.map((d) => ({ value: String(d.id), label: `[v${d.version}·${d.status === 'published' ? '已发布' : '草稿'}] ${d.name}` }))}
          />
          <button onClick={createNewBlank} className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 hover:bg-slate-50 flex items-center gap-1">
            <Plus className="w-3.5 h-3.5" /> 新建
          </button>
          <button
            disabled={aiDrafting}
            onClick={handleAiDraft}
            className="px-2.5 py-1 text-xs font-medium rounded-md bg-indigo-50 border border-indigo-200 text-indigo-700 hover:bg-indigo-100 flex items-center gap-1"
          >
            <Sparkles className="w-3.5 h-3.5" /> {aiDrafting ? 'AI 编排中...' : 'AI 一句话生成'}
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => setNodes((nds) => autoLayoutLR(nds, edges))}
            className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 hover:bg-slate-50 flex items-center gap-1"
          >
            <LayoutGrid className="w-3.5 h-3.5" /> 自动排版
          </button>
          <button
            onClick={handleStartTrialRun}
            className="px-2.5 py-1.5 text-xs font-medium rounded-md bg-amber-50 border border-amber-200 text-amber-800 hover:bg-amber-100 flex items-center gap-1"
          >
            <Play className="w-3.5 h-3.5" /> 试运行实例
          </button>
          <button
            disabled={saving}
            onClick={() => saveDefinition()}
            className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 hover:bg-slate-50 flex items-center gap-1"
          >
            <Save className="w-3.5 h-3.5" /> 保存
          </button>
          <button
            disabled={saving}
            onClick={() => saveDefinition('published')}
            className="px-3 py-1.5 text-xs font-semibold rounded-md btn-brand flex items-center gap-1"
          >
            <UploadCloud className="w-3.5 h-3.5" /> 发布上线
          </button>
          <button onClick={handleDeleteDef} className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50" title="删除流程">
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main 3-Pane Studio Canvas */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Palette */}
        <aside className="w-48 border-r border-slate-200 bg-slate-50/70 p-3 overflow-y-auto shrink-0 space-y-2 hidden md:block">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-1">点击添加流程节点</div>
          <div className="space-y-1.5">
            {NODE_CATALOG.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.type}
                  onClick={() => addNode(item.type)}
                  className="w-full px-2.5 py-2 rounded-lg bg-white border border-slate-200 hover:border-brand hover:shadow-2xs flex items-center gap-2 text-xs font-medium text-slate-700 transition text-left"
                >
                  <span className={`w-6 h-6 rounded-md border flex items-center justify-center shrink-0 ${item.light}`}>
                    <Icon className="w-3.5 h-3.5" />
                  </span>
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="pt-3 border-t border-slate-200/80 text-[11px] text-slate-500 space-y-1 px-1">
            <div className="font-semibold text-slate-700">操作提示</div>
            <p>1. 点击上方节点加入画布；</p>
            <p>2. 拖动节点右侧圆点连线；</p>
            <p>3. 点「试运行」可实时高亮推进节点。</p>
          </div>
        </aside>

        {/* Center ReactFlow DAG Canvas */}
        <div className="flex-1 min-w-0 bg-slate-50 relative">
          {activeInst && (
            <div className="absolute top-3 left-3 z-10 px-3 py-1.5 rounded-lg bg-slate-900/90 text-white text-xs flex items-center gap-2.5 shadow-lg">
              <Activity className="w-3.5 h-3.5 text-emerald-400" />
              <span>运行追踪：<strong className="font-mono">{activeInst.instance_no}</strong></span>
              <span className="px-1.5 py-0.5 rounded bg-white/15 text-[10px]">{activeInst.status}</span>
              <button
                onClick={() => {
                  setActiveInst(null);
                  setNodes((nds) => nds.map((n) => ({ ...n, data: { ...n.data, runtimeStatus: 'idle' } })));
                }}
                className="text-slate-300 hover:text-white underline text-[11px]"
              >
                退出追踪
              </button>
            </div>
          )}
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={RF_NODE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_, n) => { setSelectedNodeId(n.id); setRightTab('inspector'); }}
            fitView
            fitViewOptions={{ padding: 0.18 }}
          >
            <Background gap={16} size={1} color="#cbd5e1" />
            <Controls />
            <MiniMap maskColor="rgba(241,245,249,0.75)" />
          </ReactFlow>
        </div>

        {/* Right Property Inspector & Runtime Instances Panel */}
        <aside className="w-80 xl:w-96 border-l border-slate-200 bg-white flex flex-col min-h-0 shrink-0">
          <div className="px-3 border-b border-slate-200 flex items-center gap-1 bg-slate-50/70 shrink-0">
            {[
              { id: 'inspector', label: '节点与流程属性' },
              { id: 'instances', label: `运行实例 (${instances.length})` },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setRightTab(t.id)}
                className={`px-3 py-2.5 text-xs font-medium border-b-2 transition ${
                  rightTab === t.id ? 'border-brand text-slate-900 bg-white' : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
            {rightTab === 'inspector' ? (
              selectedNode ? (
                <div className="space-y-3.5">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                    <div>
                      <div className="text-[10px] font-mono text-slate-400">{selectedNode.id}</div>
                      <div className="font-semibold text-slate-900">编辑节点：{NODE_META_MAP[selectedNode.data.nodeType]?.label}</div>
                    </div>
                    <button onClick={deleteSelectedNode} className="px-2 py-1 rounded text-rose-600 hover:bg-rose-50 text-[11px] flex items-center gap-1">
                      <Trash2 className="w-3 h-3" /> 删除节点
                    </button>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">节点显示名称</label>
                    <input
                      value={selectedNode.data.label}
                      onChange={(e) => updateSelectedNode({ label: e.target.value })}
                      className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md"
                    />
                  </div>

                  {selectedNode.data.nodeType === 'approval' && (
                    <>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">审批人策略</label>
                        <NiceSelect
                          value={selectedNode.data.config?.approver_type || 'direct_manager'}
                          onChange={(v) => updateSelectedNode({ config: { approver_type: v } })}
                          placeholder=""
                          options={[
                            { value: 'direct_manager', label: '申请人直属主管' },
                            { value: 'support_group_lead', label: '支持组负责人' },
                            { value: 'approval_group', label: '审批委员会（如 CAB 会签/或签）' },
                          ]}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">指定审批/支持组</label>
                        <NiceSelect
                          value={selectedNode.data.config?.support_group_code || ''}
                          onChange={(v) => updateSelectedNode({ config: { support_group_code: v } })}
                          placeholder="自动匹配"
                          options={(lookups?.supportGroups || []).map((g) => ({ value: g.code, label: `${g.name} (${g.code})` }))}
                        />
                      </div>
                    </>
                  )}

                  {selectedNode.data.nodeType === 'condition' && (
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">条件表达式（JS 布尔表达式）</label>
                      <input
                        value={selectedNode.data.config?.expression || ''}
                        onChange={(e) => updateSelectedNode({ config: { expression: e.target.value } })}
                        placeholder="如 risk_level == 'high' || risk_level == 'critical'"
                        className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md font-mono"
                      />
                    </div>
                  )}

                  {selectedNode.data.nodeType === 'sub_task' && (
                    <>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">派发支持组</label>
                        <NiceSelect
                          value={selectedNode.data.config?.support_group_code || ''}
                          onChange={(v) => updateSelectedNode({ config: { support_group_code: v } })}
                          placeholder="选择执行支持组"
                          options={(lookups?.supportGroups || []).map((g) => ({ value: g.code, label: g.name }))}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">任务说明</label>
                        <textarea
                          rows={2}
                          value={selectedNode.data.config?.task_title || ''}
                          onChange={(e) => updateSelectedNode({ config: { task_title: e.target.value } })}
                          className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md"
                        />
                      </div>
                    </>
                  )}

                  {selectedNode.data.nodeType === 'webhook' && (
                    <>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Webhook URL</label>
                        <input
                          value={selectedNode.data.config?.url || ''}
                          onChange={(e) => updateSelectedNode({ config: { url: e.target.value } })}
                          placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
                          className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md font-mono"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          const r = await apiFetch('/api/workflows/test-webhook', {
                            method: 'POST',
                            body: { url: selectedNode.data.config?.url || '', simulate: Boolean(selectedNode.data.config?.simulate) },
                          });
                          showToast(r.ok ? `Webhook 测试通过 (${r.note || r.status})` : `测试失败: ${r.error}`, r.ok ? 'success' : 'error');
                        }}
                        className="w-full py-1.5 rounded-md border border-indigo-200 bg-indigo-50 text-indigo-700 font-medium hover:bg-indigo-100 flex items-center justify-center gap-1"
                      >
                        <Send className="w-3.5 h-3.5" /> 测试 Webhook 连通性
                      </button>
                    </>
                  )}

                  {selectedNode.data.nodeType === 'ai_agent' && (
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">AI Agent 研判提示词</label>
                      <textarea
                        rows={3}
                        value={selectedNode.data.config?.prompt || ''}
                        onChange={(e) => updateSelectedNode({ config: { prompt: e.target.value } })}
                        placeholder="描述 AI 节点需要分析的内容..."
                        className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md"
                      />
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="font-semibold text-slate-800">流程基本信息</div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">流程名称</label>
                    <input value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">绑定业务模块</label>
                    <NiceSelect
                      value={meta.module_type}
                      onChange={(v) => setMeta({ ...meta, module_type: v })}
                      placeholder=""
                      options={[
                        { value: 'service_request', label: '服务请求 (Service Request)' },
                        { value: 'change', label: '变更管理 (Change)' },
                        { value: 'incident', label: '事件管理 (Incident)' },
                        { value: 'custom', label: '通用编排 (Custom)' },
                      ]}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">说明</label>
                    <textarea rows={3} value={meta.description} onChange={(e) => setMeta({ ...meta, description: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-500">
                    点击画布中任意节点即可配置该节点的审批策略、条件表达式或 Webhook 连接器。
                  </div>
                </div>
              )
            ) : (
              <div className="space-y-3">
                {activeInst && (
                  <div className="p-3 rounded-xl border border-blue-200 bg-blue-50/40 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-brand">{activeInst.instance_no}</span>
                      <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[10px] font-semibold">
                        {activeInst.status}
                      </span>
                    </div>
                    {(activeInst.current_node_ids || []).length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold text-amber-800">待人工推进节点：</div>
                        {activeInst.current_node_ids.map((nid) => {
                          const nd = nodes.find((x) => x.id === nid);
                          return (
                            <div key={nid} className="p-2 rounded-lg bg-white border border-amber-200 flex items-center justify-between gap-2">
                              <span className="font-medium text-slate-800 truncate">{nd?.data?.label || nid}</span>
                              <div className="flex gap-1 shrink-0">
                                <button onClick={() => handleCompleteNode(nid, 'approve')} className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-medium hover:bg-emerald-700">
                                  通过/完成
                                </button>
                                <button onClick={() => handleCompleteNode(nid, 'reject')} className="px-2 py-0.5 rounded border border-rose-200 text-rose-600 text-[10px] hover:bg-rose-50">
                                  驳回
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <div className="space-y-1 pt-2 border-t border-blue-100">
                      <div className="text-[11px] font-semibold text-slate-700">执行步骤日志</div>
                      {(activeInst.logs || []).map((lg) => (
                        <div key={lg.id} className="flex items-center justify-between gap-2 text-[11px] py-1 border-b border-slate-100 last:border-0">
                          <span className="flex items-center gap-1.5 truncate">
                            {lg.status === 'completed' ? <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" /> : lg.status === 'failed' ? <XCircle className="w-3 h-3 text-rose-600 shrink-0" /> : <Clock className="w-3 h-3 text-amber-500 shrink-0" />}
                            <span className="font-medium text-slate-800 truncate">{lg.node_label}</span>
                          </span>
                          <span className="text-[10px] text-slate-400 shrink-0">{lg.actor_name}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500">历史运行实例</div>
                  {instances.length === 0 ? (
                    <div className="p-6 text-center text-slate-400 border border-dashed border-slate-200 rounded-lg">
                      暂无试运行记录，点击顶部「试运行实例」体验实时流转高亮
                    </div>
                  ) : (
                    instances.map((ins) => (
                      <button
                        key={ins.id}
                        onClick={async () => {
                          const detailRes = await apiFetch(`/api/workflows/instances/${ins.id}`);
                          const full = detailRes.instance;
                          const { rfNodes, rfEdges } = toReactFlow(serializeDag(), full);
                          setNodes(rfNodes);
                          setEdges(rfEdges);
                          setActiveInst(full);
                        }}
                        className={`w-full p-2.5 rounded-lg border text-left transition ${
                          activeInst?.id === ins.id ? 'border-brand bg-blue-50/40' : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex justify-between">
                          <span className="font-mono font-semibold text-brand">{ins.instance_no}</span>
                          <span className="text-[10px] text-slate-500">{ins.status}</span>
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5">{ins.started_by_name} · {formatDateTime(ins.started_at)}</div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
