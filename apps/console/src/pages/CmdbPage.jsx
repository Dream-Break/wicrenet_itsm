import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  Handle,
  Position,
  MarkerType,
  useNodesState,
  useEdgesState,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import dagre from '@dagrejs/dagre';
import {
  Globe,
  Cpu,
  Database,
  Zap,
  Boxes,
  Server,
  Laptop,
  Layers,
  Flame,
  AlertTriangle,
  Plus,
  Link2,
  RefreshCw,
  X,
  Search,
  LayoutGrid,
  GitBranch,
  Trash2,
  ArrowUpRight,
  ShieldAlert,
  RotateCcw,
  Edit3,
  Settings2,
} from 'lucide-react';
import { apiFetch } from '../api';
import { NiceSelect, StatusBadge, PriorityBadge, formatDateTime } from '../components/UiBits';
import { showToast, openConfirm } from '../components/AppDialog';

const LAYER_META = {
  business: { label: '业务服务层', bar: 'bg-emerald-500', pill: 'bg-emerald-50 text-emerald-700 border-emerald-200', ring: 'border-emerald-400' },
  application: { label: '应用服务层', bar: 'bg-blue-500', pill: 'bg-blue-50 text-blue-700 border-blue-200', ring: 'border-blue-400' },
  middleware: { label: '中间件与数据层', bar: 'bg-amber-500', pill: 'bg-amber-50 text-amber-800 border-amber-200', ring: 'border-amber-400' },
  infra: { label: '基础设施算力层', bar: 'bg-slate-600', pill: 'bg-slate-100 text-slate-700 border-slate-300', ring: 'border-slate-400' },
};

const ICON_MAP = { Globe, Cpu, Database, Zap, Boxes, Server, Laptop, Layers };

function CiTopoNode({ data }) {
  const { ci, impactRole, hop, selected } = data;
  const lm = LAYER_META[ci.layer] || LAYER_META.application;
  const Icon = ICON_MAP[ci.class_icon] || Server;

  const isRoot = impactRole === 'root';
  const isImpacted = impactRole === 'impacted';
  const isDimmed = impactRole === 'dimmed';

  return (
    <div
      className={`w-[216px] rounded-xl bg-white border transition-all select-none overflow-hidden ${
        isRoot
          ? 'border-rose-600 ring-4 ring-rose-500/25 shadow-lg'
          : isImpacted
            ? 'border-amber-500 ring-2 ring-amber-400/30 shadow-md'
            : selected
              ? 'border-brand ring-2 ring-brand/25 shadow-md'
              : 'border-slate-200/95 shadow-sm hover:border-slate-400'
      } ${isDimmed ? 'opacity-35' : 'opacity-100'}`}
    >
      <Handle type="target" position={Position.Top} className="!w-2 !h-2 !bg-slate-400 !border-white" />
      <div className={`h-1 w-full ${isRoot ? 'bg-rose-600' : isImpacted ? 'bg-amber-500' : lm.bar}`} />
      <div className="p-2.5 space-y-1.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
              isRoot ? 'bg-rose-50 border-rose-200 text-rose-600' : isImpacted ? 'bg-amber-50 border-amber-200 text-amber-700' : 'bg-slate-50 border-slate-200 text-slate-700'
            }`}>
              <Icon className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0">
              <div className="font-mono text-[10px] font-semibold text-slate-500 truncate">{ci.ci_code}</div>
              <div className="text-xs font-semibold text-slate-900 truncate leading-tight">{ci.name}</div>
            </div>
          </div>
          {isRoot && (
            <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-bold shrink-0">故障源</span>
          )}
          {isImpacted && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[9px] font-bold shrink-0">波及 {hop}跳</span>
          )}
        </div>

        <div className="flex items-center justify-between gap-1 text-[10px] text-slate-500 pt-1 border-t border-slate-100">
          <span className="truncate">{ci.version || ci.ip_address || lm.label}</span>
          <div className="flex items-center gap-1 shrink-0">
            {ci.active_incidents_count > 0 && (
              <span className="px-1 py-0.5 rounded bg-rose-50 text-rose-600 font-semibold">
                {ci.active_incidents_count} 告警
              </span>
            )}
            <span className={`w-1.5 h-1.5 rounded-full ${ci.lifecycle_status === 'active' ? 'bg-emerald-500' : 'bg-amber-400'}`} />
          </div>
        </div>
      </div>
      <Handle type="source" position={Position.Bottom} className="!w-2 !h-2 !bg-slate-400 !border-white" />
    </div>
  );
}

const NODE_TYPES = { ciNode: CiTopoNode };

function buildLayeredGraph(cis, relations, impactData, selectedCiId) {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: 'TB', nodesep: 55, ranksep: 88, marginx: 30, marginy: 30 });

  for (const ci of cis) {
    g.setNode(String(ci.id), { width: 220, height: 84 });
  }
  for (const rel of relations) {
    g.setEdge(String(rel.source_ci_id), String(rel.target_ci_id));
  }
  dagre.layout(g);

  const impactedIds = new Set(impactData?.impactedNodeIds || []);
  const hopMap = new Map((impactData?.impactedNodes || []).map((n) => [Number(n.id), n.hop]));
  const impactedEdges = new Set(impactData?.impactedEdgeIds || []);
  const rootId = impactData?.rootCi?.id ? Number(impactData.rootCi.id) : null;

  const rfNodes = cis.map((ci) => {
    const pos = g.node(String(ci.id)) || { x: 100, y: 100 };
    let impactRole = 'normal';
    if (rootId) {
      if (Number(ci.id) === rootId) impactRole = 'root';
      else if (impactedIds.has(Number(ci.id))) impactRole = 'impacted';
      else impactRole = 'dimmed';
    }
    return {
      id: String(ci.id),
      type: 'ciNode',
      position: { x: pos.x - 110, y: pos.y - 42 },
      data: {
        ci,
        impactRole,
        hop: hopMap.get(Number(ci.id)) || 0,
        selected: Number(selectedCiId) === Number(ci.id),
      },
    };
  });

  const rfEdges = relations.map((rel) => {
    const hot = impactedEdges.has(rel.id);
    const dimmed = Boolean(rootId && !hot);
    return {
      id: `rel-${rel.id}`,
      source: String(rel.source_ci_id),
      target: String(rel.target_ci_id),
      type: 'smoothstep',
      animated: hot,
      label: rel.relation_type === 'HOSTED_ON' ? '部署于' : rel.relation_type === 'CONNECTS_TO' ? '连接' : '依赖',
      labelStyle: { fontSize: 10, fill: hot ? '#b91c1c' : '#64748b', fontWeight: hot ? 600 : 500 },
      labelBgStyle: { fill: hot ? '#fef2f2' : '#ffffff', fillOpacity: 0.92 },
      labelBgPadding: [4, 2],
      labelBgBorderRadius: 4,
      style: {
        stroke: hot ? '#e11d48' : '#94a3b8',
        strokeWidth: hot ? 2.4 : 1.4,
        opacity: dimmed ? 0.2 : 1,
      },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: hot ? '#e11d48' : '#94a3b8',
        width: 14,
        height: 14,
      },
    };
  });

  return { rfNodes, rfEdges };
}

export default function CmdbPage({ lookups, initialFocusCiId = null, onNavigate }) {
  const [subTab, setSubTab] = useState('topology'); // topology | inventory | ontology
  const [topo, setTopo] = useState({ classes: [], cis: [], relations: [], stats: {} });
  const [loading, setLoading] = useState(true);

  const [selectedCiId, setSelectedCiId] = useState(initialFocusCiId ? Number(initialFocusCiId) : null);
  const [ciDetail, setCiDetail] = useState(null);
  const [impactMode, setImpactMode] = useState(false);

  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);

  // Inventory filters
  const [search, setSearch] = useState('');
  const [layerFilter, setLayerFilter] = useState('all');
  const [classFilter, setClassFilter] = useState('');

  // Modals: Create/Edit CI, Create/Edit CI Class Schema, Create Relation
  const [showCreateCi, setShowCreateCi] = useState(false);
  const [editingCiId, setEditingCiId] = useState(null);
  const [ciForm, setCiForm] = useState({
    ci_code: '', name: '', class_id: '', env_tier: 'prod', lifecycle_status: 'active', region: '华东-上海', ip_address: '', version: '', owner_group_id: '', description: '', attributes: {},
  });
  const [editingClass, setEditingClass] = useState(null);
  const [showCreateRel, setShowCreateRel] = useState(false);
  const [relForm, setRelForm] = useState({ source_ci_id: '', target_ci_id: '', relation_type: 'DEPENDS_ON', description: '' });

  async function loadTopology() {
    setLoading(true);
    try {
      const data = await apiFetch('/api/cmdb/topology');
      setTopo(data);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  async function loadCiDetail(ciId, enableImpact = true) {
    if (!ciId) {
      setCiDetail(null);
      setImpactMode(false);
      return;
    }
    setSelectedCiId(Number(ciId));
    try {
      const res = await apiFetch(`/api/cmdb/cis/${ciId}`);
      setCiDetail(res);
      setImpactMode(enableImpact);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  useEffect(() => {
    loadTopology();
  }, []);

  useEffect(() => {
    if (initialFocusCiId) {
      setSubTab('topology');
      loadCiDetail(initialFocusCiId, true);
    }
  }, [initialFocusCiId]);

  useEffect(() => {
    if (!topo.cis.length) return;
    const { rfNodes, rfEdges } = buildLayeredGraph(
      topo.cis,
      topo.relations,
      impactMode ? ciDetail?.impact : null,
      selectedCiId
    );
    setNodes(rfNodes);
    setEdges(rfEdges);
  }, [topo, impactMode, ciDetail, selectedCiId]);

  const onNodeClick = useCallback((_, node) => {
    loadCiDetail(Number(node.id), true);
  }, []);

  function simulateByCode(code) {
    const target = topo.cis.find((c) => c.ci_code === code);
    if (!target) return showToast(`未找到配置项 ${code}`, 'error');
    setSubTab('topology');
    loadCiDetail(target.id, true);
  }

  function openNewCiModal(defaultClassId = '') {
    setEditingCiId(null);
    const firstNonRoot = (topo.classes || []).find((c) => c.code !== 'CI_ROOT');
    setCiForm({
      ci_code: '',
      name: '',
      class_id: defaultClassId ? String(defaultClassId) : String(firstNonRoot?.id || ''),
      env_tier: 'prod',
      lifecycle_status: 'active',
      region: '华东-上海',
      ip_address: '',
      version: '',
      owner_group_id: '',
      description: '',
      attributes: {},
    });
    setShowCreateCi(true);
  }

  function openEditCiModal(ci) {
    setEditingCiId(ci.id);
    setCiForm({
      ci_code: ci.ci_code || '',
      name: ci.name || '',
      class_id: String(ci.class_id || ''),
      env_tier: ci.env_tier || 'prod',
      lifecycle_status: ci.lifecycle_status || 'active',
      region: ci.region || '华东-上海',
      ip_address: ci.ip_address || '',
      version: ci.version || '',
      owner_group_id: ci.owner_group_id ? String(ci.owner_group_id) : '',
      description: ci.description || '',
      attributes: { ...(ci.attributes || {}) },
    });
    setShowCreateCi(true);
  }

  async function handleSaveCi(e) {
    e.preventDefault();
    try {
      if (editingCiId) {
        await apiFetch(`/api/cmdb/cis/${editingCiId}`, { method: 'PATCH', body: ciForm });
        showToast(`已更新配置项 ${ciForm.ci_code}（变更已写入字段审计）`, 'success');
      } else {
        await apiFetch('/api/cmdb/cis', { method: 'POST', body: ciForm });
        showToast(`已新增配置项 ${ciForm.ci_code.toUpperCase()}`, 'success');
      }
      setShowCreateCi(false);
      setEditingCiId(null);
      await loadTopology();
      if (editingCiId && selectedCiId === editingCiId) {
        await loadCiDetail(editingCiId, impactMode);
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function openClassEditor(cls = null) {
    const rootCls = (topo.classes || []).find((c) => c.code === 'CI_ROOT');
    if (cls) {
      setEditingClass({
        id: cls.id,
        code: cls.code,
        name: cls.name,
        layer: cls.layer || 'application',
        parent_id: cls.parent_id ? String(cls.parent_id) : '',
        icon: cls.icon || 'Server',
        traitsText: (cls.traits || []).join(', '),
        description: cls.description || '',
        schema: (cls.schema || []).map((f) => ({
          key: f.key || '',
          label: f.label || '',
          type: f.type || 'text',
          required: Boolean(f.required),
          optionsText: Array.isArray(f.options) ? f.options.join(', ') : '',
          placeholder: f.placeholder || '',
        })),
      });
    } else {
      setEditingClass({
        id: null,
        code: '',
        name: '',
        layer: 'application',
        parent_id: rootCls ? String(rootCls.id) : '',
        icon: 'Server',
        traitsText: 'Monitorable',
        description: '',
        schema: [
          { key: 'owner_contact', label: '运维接口人', type: 'text', required: false, optionsText: '', placeholder: '姓名或工号' },
        ],
      });
    }
  }

  async function handleSaveClass(e) {
    e.preventDefault();
    if (!editingClass) return;
    const payload = {
      code: editingClass.code,
      name: editingClass.name,
      layer: editingClass.layer,
      parent_id: editingClass.parent_id ? Number(editingClass.parent_id) : null,
      icon: editingClass.icon,
      traits: editingClass.traitsText.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
      description: editingClass.description,
      schema: (editingClass.schema || [])
        .filter((f) => f.key.trim() && f.label.trim())
        .map((f) => ({
          key: f.key.trim(),
          label: f.label.trim(),
          type: f.type || 'text',
          required: Boolean(f.required),
          placeholder: f.placeholder || '',
          ...(f.type === 'select' ? { options: (f.optionsText || '').split(/[,，]/).map((s) => s.trim()).filter(Boolean) } : {}),
        })),
    };
    try {
      if (editingClass.id) {
        await apiFetch(`/api/cmdb/classes/${editingClass.id}`, { method: 'PATCH', body: payload });
        showToast(`已保存类模型「${payload.name}」的字段配置`, 'success');
      } else {
        await apiFetch('/api/cmdb/classes', { method: 'POST', body: payload });
        showToast(`已新建 CMDB 模型类「${payload.name}」`, 'success');
      }
      setEditingClass(null);
      loadTopology();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function handleCreateRel(e) {
    e.preventDefault();
    try {
      await apiFetch('/api/cmdb/relations', { method: 'POST', body: relForm });
      showToast('已新增拓扑依赖关系并校验无环', 'success');
      setShowCreateRel(false);
      setRelForm({ source_ci_id: '', target_ci_id: '', relation_type: 'DEPENDS_ON', description: '' });
      loadTopology();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function handleDeleteCi(ci) {
    const ok = await openConfirm({
      title: `删除配置项 ${ci.ci_code}`,
      message: `确定删除「${ci.name}」及其关联拓扑边吗？`,
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    await apiFetch(`/api/cmdb/cis/${ci.id}`, { method: 'DELETE' });
    showToast('已删除配置项', 'success');
    if (selectedCiId === ci.id) { setSelectedCiId(null); setCiDetail(null); setImpactMode(false); }
    loadTopology();
  }

  const filteredCis = useMemo(() => {
    return (topo.cis || []).filter((c) => {
      if (layerFilter !== 'all' && c.layer !== layerFilter) return false;
      if (classFilter && String(c.class_id) !== String(classFilter)) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        return c.ci_code.toLowerCase().includes(q) || c.name.toLowerCase().includes(q) || (c.ip_address || '').includes(q);
      }
      return true;
    });
  }, [topo.cis, layerFilter, classFilter, search]);

  return (
    <div className="h-full flex flex-col min-h-0 bg-[#f4f6f9]">
      {/* Compact Header Bar */}
      <div className="bg-white border-b border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-semibold text-slate-900">CMDB 配置本体与动态拓扑</h1>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-blue-50 text-brand border border-blue-100">
                {topo.stats?.ciCount || 0} 个配置项
              </span>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                {topo.stats?.relationCount || 0} 条依赖边
              </span>
              <span className="hidden md:inline text-[11px] font-mono px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-100">
                {topo.stats?.closureCount || 0} 条 5 跳影响闭包
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1 ml-2 bg-slate-100 p-0.5 rounded-lg text-xs">
            {[
              { id: 'topology', label: '动态拓扑与影响面', icon: GitBranch },
              { id: 'inventory', label: 'CI 资产台账', icon: LayoutGrid },
              { id: 'ontology', label: '类模型与字段配置', icon: Layers },
            ].map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  onClick={() => setSubTab(t.id)}
                  className={`px-2.5 py-1 rounded-md font-medium flex items-center gap-1 transition ${
                    subTab === t.id ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" /> {t.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setShowCreateRel(true)}
            className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white hover:border-brand hover:text-brand flex items-center gap-1"
          >
            <Link2 className="w-3.5 h-3.5" /> 新增依赖边
          </button>
          <button
            onClick={() => openNewCiModal()}
            className="px-3 py-1.5 text-xs font-medium rounded-md btn-brand flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> 新建 CI
          </button>
          <button onClick={loadTopology} className="p-1.5 rounded-md border border-slate-200 bg-white text-slate-500 hover:bg-slate-50" title="刷新拓扑">
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* TAB 1: INTERACTIVE LAYERED TOPOLOGY & FAULT SIMULATION */}
      {subTab === 'topology' && (
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          <div className="flex-1 min-w-0 flex flex-col min-h-0 relative">
            {/* Simulation Strip */}
            <div className="px-4 py-2 bg-white/95 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => simulateByCode('DB-PG-CORE')}
                  className="px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-amber-800 hover:bg-amber-100 font-medium inline-flex items-center gap-1"
                >
                  <Flame className="w-3.5 h-3.5 text-amber-600" /> 一键推演：核心数据库故障
                </button>
                <button
                  onClick={() => simulateByCode('VM-SH-DB-01')}
                  className="px-2.5 py-1 rounded-md bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-100 font-medium inline-flex items-center gap-1"
                >
                  <AlertTriangle className="w-3.5 h-3.5" /> 一键推演：宿主机宕机
                </button>
                <button
                  onClick={() => simulateByCode('K8S-SH-PROD-01')}
                  className="px-2.5 py-1 rounded-md bg-slate-100 border border-slate-200 text-slate-700 hover:bg-slate-200 font-medium inline-flex items-center gap-1"
                >
                  <Boxes className="w-3.5 h-3.5" /> 推演：K8s 集群异常
                </button>
                {impactMode && (
                  <button
                    onClick={() => { setImpactMode(false); setSelectedCiId(null); setCiDetail(null); }}
                    className="px-2.5 py-1 rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" /> 清除推演
                  </button>
                )}
              </div>

              <div className="hidden xl:flex items-center gap-3 text-[11px] text-slate-500">
                {Object.entries(LAYER_META).map(([k, m]) => (
                  <span key={k} className="inline-flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-full ${m.bar}`} /> {m.label}
                  </span>
                ))}
              </div>
            </div>

            <div className="flex-1 min-h-[420px] bg-slate-50">
              {loading ? (
                <div className="h-full flex items-center justify-center text-xs text-slate-400">正在加载拓扑画布...</div>
              ) : (
                <ReactFlow
                  nodes={nodes}
                  edges={edges}
                  nodeTypes={NODE_TYPES}
                  onNodesChange={onNodesChange}
                  onEdgesChange={onEdgesChange}
                  onNodeClick={onNodeClick}
                  fitView
                  fitViewOptions={{ padding: 0.16 }}
                  minZoom={0.4}
                  maxZoom={1.6}
                >
                  <Background gap={18} size={1} color="#cbd5e1" />
                  <Controls />
                  <MiniMap
                    nodeColor={(n) => {
                      if (n.data?.impactRole === 'root') return '#e11d48';
                      if (n.data?.impactRole === 'impacted') return '#f59e0b';
                      return '#64748b';
                    }}
                    maskColor="rgba(241,245,249,0.7)"
                  />
                </ReactFlow>
              )}
            </div>
          </div>

          {/* Right Impact & CI Inspector Drawer */}
          {ciDetail?.ci && (
            <aside className="lg:w-[370px] xl:w-[400px] bg-white border-t lg:border-t-0 lg:border-l border-slate-200 flex flex-col min-h-0 shrink-0">
              <div className="px-4 py-3 border-b border-slate-200 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-xs font-bold text-brand">{ciDetail.ci.ci_code}</span>
                    <span className={`text-[10px] px-1.5 py-0.5 rounded border ${(LAYER_META[ciDetail.ci.layer] || LAYER_META.application).pill}`}>
                      {(LAYER_META[ciDetail.ci.layer] || LAYER_META.application).label}
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-slate-900 mt-0.5 truncate">{ciDetail.ci.name}</div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => openEditCiModal(ciDetail.ci)}
                    className="px-2 py-1 rounded text-[11px] font-medium border border-slate-200 hover:border-brand hover:text-brand inline-flex items-center gap-1"
                  >
                    <Edit3 className="w-3 h-3" /> 编辑
                  </button>
                  <button onClick={() => { setSelectedCiId(null); setCiDetail(null); setImpactMode(false); }} className="p-1 rounded hover:bg-slate-100 text-slate-400">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
                {/* Blast Radius Summary */}
                <div className={`p-3.5 rounded-xl border ${ciDetail.impact.blastRadiusCount > 0 ? 'bg-rose-50/70 border-rose-200' : 'bg-emerald-50/60 border-emerald-200'}`}>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                      <ShieldAlert className={`w-4 h-4 ${ciDetail.impact.blastRadiusCount > 0 ? 'text-rose-600' : 'text-emerald-600'}`} />
                      故障向上传导影响面
                    </span>
                    <span className="font-mono font-bold text-rose-700">
                      波及 {ciDetail.impact.blastRadiusCount} 个节点
                    </span>
                  </div>
                  {ciDetail.impact.impactedBusinessServices.length > 0 ? (
                    <div className="mt-2.5 space-y-1.5">
                      <div className="text-[11px] text-rose-800 font-medium">受波及核心业务服务：</div>
                      <div className="flex flex-wrap gap-1.5">
                        {ciDetail.impact.impactedBusinessServices.map((svc) => (
                          <span key={svc.id} className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[11px] font-medium">
                            {svc.name} ({svc.hop}跳)
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="text-[11px] text-slate-600 mt-1.5">该节点位于顶层或无上游依赖，无进一步传导波及。</div>
                  )}

                  {ciDetail.impact.impactedNodes.length > 0 && (
                    <div className="mt-2.5 pt-2 border-t border-rose-200/70 space-y-1 max-h-36 overflow-y-auto">
                      {ciDetail.impact.impactedNodes.map((n) => (
                        <button
                          key={n.id}
                          onClick={() => loadCiDetail(n.id, true)}
                          className="w-full px-2 py-1 rounded hover:bg-white/80 flex items-center justify-between text-left"
                        >
                          <span className="truncate text-slate-800">
                            <span className="font-mono text-[10px] text-slate-500 mr-1.5">{n.ci_code}</span>
                            {n.name}
                          </span>
                          <span className="text-[10px] font-mono text-amber-700 shrink-0">{n.hop} 跳</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* CI Core Properties */}
                <div className="grid grid-cols-2 gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                  <div><div className="text-[10px] text-slate-400">所属分类</div><div className="font-medium text-slate-800 mt-0.5">{ciDetail.ci.class_name}</div></div>
                  <div><div className="text-[10px] text-slate-400">当前版本</div><div className="font-mono font-medium text-slate-800 mt-0.5">{ciDetail.ci.version || '-'}</div></div>
                  <div><div className="text-[10px] text-slate-400">IP / 端点</div><div className="font-mono text-slate-700 mt-0.5">{ciDetail.ci.ip_address || '-'}</div></div>
                  <div><div className="text-[10px] text-slate-400">区域 / 环境</div><div className="text-slate-700 mt-0.5">{ciDetail.ci.region} · {ciDetail.ci.env_tier.toUpperCase()}</div></div>
                  <div><div className="text-[10px] text-slate-400">责任支持组</div><div className="text-slate-700 mt-0.5">{ciDetail.ci.owner_group_name || '-'}</div></div>
                  <div><div className="text-[10px] text-slate-400">负责人</div><div className="text-slate-700 mt-0.5">{ciDetail.ci.owner_user_name || '-'}</div></div>
                </div>

                {Object.keys(ciDetail.ci.attributes || {}).length > 0 && (
                  <div className="space-y-1.5">
                    <div className="font-semibold text-slate-700">扩展配置属性</div>
                    <div className="grid grid-cols-2 gap-2">
                      {Object.entries(ciDetail.ci.attributes).map(([k, v]) => (
                        <div key={k} className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200">
                          <div className="text-[10px] text-slate-400 font-mono">{k}</div>
                          <div className="font-medium text-slate-800">{String(v)}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Linked Incidents */}
                <div className="space-y-1.5">
                  <div className="font-semibold text-slate-700">关联事件 ({(ciDetail.incidents || []).length})</div>
                  {(ciDetail.incidents || []).length === 0 ? (
                    <div className="text-slate-400 py-2">暂无关联事件单</div>
                  ) : (
                    <div className="space-y-1.5">
                      {ciDetail.incidents.map((inc) => (
                        <button
                          key={inc.id}
                          onClick={() => onNavigate('incident-detail', { id: inc.id, ticketNo: inc.ticket_no })}
                          className="w-full p-2.5 rounded-lg border border-slate-200 hover:border-brand text-left flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-semibold text-brand">{inc.ticket_no}</span>
                              <PriorityBadge priority={inc.priority} />
                            </div>
                            <div className="text-slate-700 truncate mt-0.5">{inc.title}</div>
                          </div>
                          <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Linked Changes */}
                <div className="space-y-1.5">
                  <div className="font-semibold text-slate-700">关联变更 ({(ciDetail.changes || []).length})</div>
                  {(ciDetail.changes || []).length === 0 ? (
                    <div className="text-slate-400 py-2">暂无关联变更记录</div>
                  ) : (
                    <div className="space-y-1.5">
                      {ciDetail.changes.map((chg) => (
                        <button
                          key={chg.id}
                          onClick={() => onNavigate('change-detail', { id: chg.id, ticketNo: chg.change_no })}
                          className="w-full p-2.5 rounded-lg border border-slate-200 hover:border-brand text-left space-y-1"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-mono font-semibold text-brand">{chg.change_no}</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{chg.status}</span>
                          </div>
                          <div className="text-slate-700 truncate">{chg.title}</div>
                          {Object.keys(chg.staged_changes || {}).length > 0 && (
                            <div className="text-[10px] font-mono text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded">
                              暂存变更: {JSON.stringify(chg.staged_changes)} {chg.applied ? '(已回写)' : '(待提交)'}
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Field Audit Trail */}
                {(ciDetail.fieldAudits || []).length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-slate-100">
                    <div className="font-semibold text-slate-700">字段变更审计</div>
                    <div className="space-y-1.5">
                      {ciDetail.fieldAudits.slice(0, 6).map((fa) => (
                        <div key={fa.id} className="p-2 rounded bg-slate-50 border border-slate-100 text-[11px]">
                          <div className="flex justify-between text-slate-500">
                            <span className="font-medium text-slate-700">{fa.field_label}</span>
                            <span>{fa.actor_name} · {formatDateTime(fa.created_at)}</span>
                          </div>
                          <div className="mt-0.5 font-mono text-[10px]">
                            <span className="text-slate-400 line-through mr-1.5">{fa.old_value || '(空)'}</span>
                            <span className="text-emerald-700 font-semibold">→ {fa.new_value || '(空)'}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </aside>
          )}
        </div>
      )}

      {/* TAB 2: CI INVENTORY WITH CLASS TREE */}
      {subTab === 'inventory' && (
        <div className="flex-1 min-h-0 flex overflow-hidden">
          <aside className="w-60 bg-white border-r border-slate-200 p-3 overflow-y-auto shrink-0 hidden md:block">
            <div className="text-[11px] font-semibold uppercase text-slate-400 px-2 mb-2">CMDB 类继承树</div>
            <button
              onClick={() => setClassFilter('')}
              className={`w-full px-2.5 py-1.5 rounded-md text-xs text-left flex justify-between ${!classFilter ? 'bg-slate-900 text-white font-medium' : 'text-slate-600 hover:bg-slate-100'}`}
            >
              <span>全部配置项类</span>
              <span className="font-mono text-[10px] opacity-80">{topo.cis.length}</span>
            </button>
            <div className="mt-1 space-y-0.5">
              {(topo.classes || []).filter((c) => c.code !== 'CI_ROOT').map((cls) => {
                const cnt = topo.cis.filter((x) => Number(x.class_id) === Number(cls.id)).length;
                const active = String(classFilter) === String(cls.id);
                return (
                  <button
                    key={cls.id}
                    onClick={() => setClassFilter(String(cls.id))}
                    className={`w-full px-2.5 py-1.5 rounded-md text-xs text-left flex items-center justify-between ${active ? 'bg-blue-50 text-brand font-semibold' : 'text-slate-600 hover:bg-slate-50'}`}
                  >
                    <span className="truncate">└ {cls.name}</span>
                    <span className="font-mono text-[10px] text-slate-400">{cnt}</span>
                  </button>
                );
              })}
            </div>
          </aside>

          <div className="flex-1 min-w-0 flex flex-col bg-white">
            <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {[{ id: 'all', label: '全部层级' }, ...Object.entries(LAYER_META).map(([id, m]) => ({ id, label: m.label }))].map((l) => (
                  <button
                    key={l.id}
                    onClick={() => setLayerFilter(l.id)}
                    className={`px-2.5 py-1 rounded text-xs font-medium ${layerFilter === l.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
              <div className="relative w-56">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索 CI 编码、名称、IP..."
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:border-brand"
                />
              </div>
            </div>

            <div className="flex-1 overflow-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                  <tr>
                    <th className="py-2 pl-4 pr-3">CI 编码</th>
                    <th className="py-2 px-3">名称</th>
                    <th className="py-2 px-3">架构层级</th>
                    <th className="py-2 px-3">分类</th>
                    <th className="py-2 px-3">IP / 区域</th>
                    <th className="py-2 px-3">版本</th>
                    <th className="py-2 px-3">责任支持组</th>
                    <th className="py-2 pl-3 pr-4 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCis.map((ci) => {
                    const lm = LAYER_META[ci.layer] || LAYER_META.application;
                    return (
                      <tr key={ci.id} className="hover:bg-slate-50">
                        <td className="py-2.5 pl-4 pr-3 font-mono font-semibold text-brand">{ci.ci_code}</td>
                        <td className="py-2.5 px-3 font-medium text-slate-900">{ci.name}</td>
                        <td className="py-2.5 px-3">
                          <span className={`px-2 py-0.5 rounded border text-[10px] font-medium ${lm.pill}`}>{lm.label}</span>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">{ci.class_name}</td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500">{ci.ip_address || '-'} · {ci.region}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-700">{ci.version || '-'}</td>
                        <td className="py-2.5 px-3 text-slate-600">{ci.owner_group_name || '-'}</td>
                        <td className="py-2.5 pl-3 pr-4 text-right space-x-2">
                          <button
                            onClick={() => openEditCiModal(ci)}
                            className="text-slate-600 hover:text-brand font-medium"
                          >
                            编辑
                          </button>
                          <button
                            onClick={() => { setSubTab('topology'); loadCiDetail(ci.id, true); }}
                            className="text-brand hover:underline font-medium"
                          >
                            拓扑影响面
                          </button>
                          <button onClick={() => handleDeleteCi(ci)} className="text-slate-400 hover:text-rose-600">
                            <Trash2 className="w-3.5 h-3.5 inline" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: ONTOLOGY, CLASS FIELD SCHEMA MANAGER & RELATION GUARDRAILS */}
      {subTab === 'ontology' && (
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">CMDB 类继承模型与自定义字段配置（{topo.classes.length} 个类）</h2>
              <p className="text-xs text-slate-500 mt-0.5">子类自动继承父类的自定义属性字段，新建或编辑 CI 时将按所属类动态渲染表单并校验必填项</p>
            </div>
            <button onClick={() => openClassEditor(null)} className="px-3 py-1.5 text-xs font-medium rounded-md btn-brand flex items-center gap-1">
              <Plus className="w-3.5 h-3.5" /> 新建 CI 模型类
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {(topo.classes || []).map((cls) => {
              const lm = LAYER_META[cls.layer] || LAYER_META.infra;
              const ownFields = cls.schema || [];
              const effFields = cls.effectiveSchema || ownFields;
              return (
                <div key={cls.id} className="panel p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold text-slate-900">{cls.code}</span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded border ${lm.pill}`}>{lm.label}</span>
                    </div>
                    <div className="text-sm font-semibold text-slate-900">{cls.name}</div>
                    <div className="text-[11px] font-mono text-slate-400 truncate" title={cls.path}>路径：{cls.path}</div>
                    <div className="flex flex-wrap gap-1">
                      {(cls.traits || []).map((tr) => (
                        <span key={tr} className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono">
                          +{tr}
                        </span>
                      ))}
                    </div>
                    <div className="pt-2 border-t border-slate-100 space-y-1">
                      <div className="text-[10px] font-semibold text-slate-500">
                        模型字段（自有 {ownFields.length} / 含继承共 {effFields.length} 项）
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {effFields.length === 0 ? (
                          <span className="text-[10px] text-slate-400">暂无自定义字段</span>
                        ) : (
                          effFields.map((f) => (
                            <span
                              key={f.key}
                              className={`text-[10px] px-1.5 py-0.5 rounded border ${
                                f.inheritedFrom
                                  ? 'bg-slate-50 border-slate-200 text-slate-500'
                                  : 'bg-blue-50/70 border-blue-200 text-brand font-medium'
                              }`}
                              title={f.inheritedFrom ? `继承自 ${f.inheritedFrom}` : `自有字段 (${f.key})`}
                            >
                              {f.label}{f.required ? '*' : ''}
                            </span>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                    <button onClick={() => openClassEditor(cls)} className="text-brand hover:underline font-medium inline-flex items-center gap-1">
                      <Settings2 className="w-3.5 h-3.5" /> 配置字段
                    </button>
                    {cls.code !== 'CI_ROOT' && (
                      <button onClick={() => openNewCiModal(cls.id)} className="text-slate-500 hover:text-slate-900">
                        + 建此类型 CI
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="panel p-4 space-y-2">
            <div className="text-xs font-semibold text-slate-800">拓扑依赖关系清单与防环护栏（{topo.relations.length} 条）</div>
            <div className="divide-y divide-slate-100 text-xs max-h-80 overflow-y-auto">
              {topo.relations.map((r) => {
                const s = topo.cis.find((c) => Number(c.id) === Number(r.source_ci_id));
                const t = topo.cis.find((c) => Number(c.id) === Number(r.target_ci_id));
                return (
                  <div key={r.id} className="py-2 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-slate-800">{s?.ci_code || r.source_ci_id}</span>
                      <span className="text-slate-500">({s?.name})</span>
                      <span className="px-1.5 py-0.5 rounded bg-blue-50 text-brand font-mono text-[10px]">--{r.relation_type}→</span>
                      <span className="font-mono font-semibold text-slate-800">{t?.ci_code || r.target_ci_id}</span>
                      <span className="text-slate-500">({t?.name})</span>
                    </div>
                    <button
                      onClick={async () => { await apiFetch(`/api/cmdb/relations/${r.id}`, { method: 'DELETE' }); loadTopology(); }}
                      className="text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: CREATE / EDIT CI (WITH DYNAMIC CLASS SCHEMA FIELDS!) */}
      {showCreateCi && (() => {
        const selectedCls = (topo.classes || []).find((c) => String(c.id) === String(ciForm.class_id));
        const dynamicFields = selectedCls?.effectiveSchema || selectedCls?.schema || [];
        return (
          <div className="fixed inset-0 z-40 bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[90vh] flex flex-col">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {editingCiId ? `编辑配置项：${ciForm.ci_code}` : '新建 CMDB 配置项 (CI)'}
                  </h3>
                  <p className="text-[11px] text-slate-500">选择模型类后将自动加载该类与父类的全部动态扩展属性字段</p>
                </div>
                <button onClick={() => setShowCreateCi(false)}><X className="w-4 h-4 text-slate-400" /></button>
              </div>
              <form onSubmit={handleSaveCi} className="p-5 overflow-y-auto space-y-4 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">CI 编码 *</label>
                    <input required disabled={Boolean(editingCiId)} placeholder="如 APP-BILLING-01" value={ciForm.ci_code} onChange={(e) => setCiForm({ ...ciForm, ci_code: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md font-mono disabled:bg-slate-50" />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">配置项名称 *</label>
                    <input required placeholder="如 账务计费引擎" value={ciForm.name} onChange={(e) => setCiForm({ ...ciForm, name: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">所属模型类 *</label>
                    <NiceSelect
                      value={ciForm.class_id}
                      onChange={(v) => setCiForm({ ...ciForm, class_id: v })}
                      placeholder="选择配置项类"
                      options={(topo.classes || []).filter((c) => c.code !== 'CI_ROOT').map((c) => ({ value: String(c.id), label: `${c.name} (${LAYER_META[c.layer]?.label || c.layer})` }))}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">环境层级 / 状态</label>
                    <div className="grid grid-cols-2 gap-2">
                      <NiceSelect
                        value={ciForm.env_tier}
                        onChange={(v) => setCiForm({ ...ciForm, env_tier: v })}
                        placeholder=""
                        options={[{ value: 'prod', label: 'PROD' }, { value: 'staging', label: 'STAGING' }, { value: 'dev', label: 'DEV' }]}
                      />
                      <NiceSelect
                        value={ciForm.lifecycle_status}
                        onChange={(v) => setCiForm({ ...ciForm, lifecycle_status: v })}
                        placeholder=""
                        options={[{ value: 'active', label: '运行中' }, { value: 'maintenance', label: '维护中' }, { value: 'retired', label: '已下线' }]}
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">IP / 端点地址</label>
                    <input placeholder="10.20.x.x" value={ciForm.ip_address} onChange={(e) => setCiForm({ ...ciForm, ip_address: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md font-mono" />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">当前版本</label>
                    <input placeholder="v1.0.0" value={ciForm.version} onChange={(e) => setCiForm({ ...ciForm, version: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md font-mono" />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">所在区域</label>
                    <input value={ciForm.region} onChange={(e) => setCiForm({ ...ciForm, region: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">责任支持组</label>
                    <NiceSelect
                      value={ciForm.owner_group_id}
                      onChange={(v) => setCiForm({ ...ciForm, owner_group_id: v })}
                      placeholder="选择责任支持组"
                      options={(lookups?.supportGroups || []).map((g) => ({ value: String(g.id), label: g.name }))}
                    />
                  </div>
                </div>

                {/* Dynamic Class-Specific + Inherited Attributes Section */}
                {dynamicFields.length > 0 && (
                  <div className="pt-3 border-t border-slate-200 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800">
                        「{selectedCls?.name}」动态属性字段（含继承共 {dynamicFields.length} 项）
                      </span>
                      <button
                        type="button"
                        onClick={() => { setShowCreateCi(false); openClassEditor(selectedCls); }}
                        className="text-[11px] text-brand hover:underline"
                      >
                        自定义该类字段 →
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                      {dynamicFields.map((f) => (
                        <div key={f.key}>
                          <label className="block text-[11px] text-slate-600 mb-1">
                            {f.label}
                            {f.required && <span className="text-rose-500 ml-0.5">*</span>}
                            {f.inheritedFrom && <span className="ml-1 text-[10px] text-slate-400">({f.inheritedFrom}继承)</span>}
                          </label>
                          {f.type === 'select' ? (
                            <NiceSelect
                              value={String(ciForm.attributes?.[f.key] ?? '')}
                              onChange={(v) => setCiForm({ ...ciForm, attributes: { ...ciForm.attributes, [f.key]: v } })}
                              placeholder={`请选择${f.label}`}
                              options={f.options || []}
                            />
                          ) : (
                            <input
                              type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                              required={Boolean(f.required)}
                              placeholder={f.placeholder || ''}
                              value={ciForm.attributes?.[f.key] ?? ''}
                              onChange={(e) => setCiForm({ ...ciForm, attributes: { ...ciForm.attributes, [f.key]: e.target.value } })}
                              className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md bg-white"
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                  <button type="button" onClick={() => setShowCreateCi(false)} className="px-3 py-1.5 text-slate-600 rounded-md hover:bg-slate-100">取消</button>
                  <button type="submit" className="px-4 py-1.5 font-medium rounded-md btn-brand">
                    {editingCiId ? '保存修改' : '创建配置项'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* MODAL: CREATE / EDIT CMDB CLASS & CUSTOM FIELD SCHEMA */}
      {editingClass && (
        <div className="fixed inset-0 z-40 bg-slate-900/45 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {editingClass.id ? `编辑 CMDB 模型类与字段：${editingClass.name} (${editingClass.code})` : '新建 CMDB 模型类'}
                </h3>
                <p className="text-[11px] text-slate-500">支持单继承父类字段，并可自由增删当前类的动态属性字段与下拉枚举</p>
              </div>
              <button onClick={() => setEditingClass(null)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <form onSubmit={handleSaveClass} className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">类编码 *</label>
                  <input required disabled={Boolean(editingClass.id)} placeholder="如 LOAD_BALANCER" value={editingClass.code} onChange={(e) => setEditingClass({ ...editingClass, code: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md font-mono disabled:bg-slate-50" />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">类名称 *</label>
                  <input required placeholder="如 负载均衡器" value={editingClass.name} onChange={(e) => setEditingClass({ ...editingClass, name: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">架构层级</label>
                  <NiceSelect
                    value={editingClass.layer}
                    onChange={(v) => setEditingClass({ ...editingClass, layer: v })}
                    placeholder=""
                    options={Object.entries(LAYER_META).map(([k, m]) => ({ value: k, label: m.label }))}
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">继承父类</label>
                  <NiceSelect
                    value={editingClass.parent_id}
                    onChange={(v) => setEditingClass({ ...editingClass, parent_id: v })}
                    placeholder="无（根类）"
                    options={(topo.classes || []).filter((c) => c.id !== editingClass.id).map((c) => ({ value: String(c.id), label: `${c.name} (${c.code})` }))}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">图标</label>
                  <NiceSelect
                    value={editingClass.icon}
                    onChange={(v) => setEditingClass({ ...editingClass, icon: v })}
                    placeholder=""
                    options={Object.keys(ICON_MAP).map((k) => ({ value: k, label: k }))}
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Traits 能力标签（逗号分隔）</label>
                  <input value={editingClass.traitsText} onChange={(e) => setEditingClass({ ...editingClass, traitsText: e.target.value })} placeholder="Monitorable, HighAvailability" className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md font-mono" />
                </div>
              </div>

              {/* Dynamic Field Schema Editor */}
              <div className="space-y-2.5 pt-2 border-t border-slate-200">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800">当前类自定义属性字段 ({editingClass.schema.length})</span>
                  <button
                    type="button"
                    onClick={() =>
                      setEditingClass({
                        ...editingClass,
                        schema: [...editingClass.schema, { key: `attr_${editingClass.schema.length + 1}`, label: '', type: 'text', required: false, optionsText: '', placeholder: '' }],
                      })
                    }
                    className="px-2.5 py-1 rounded-md border border-slate-200 hover:border-brand hover:text-brand font-medium inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> 新增字段
                  </button>
                </div>

                <div className="space-y-2">
                  {editingClass.schema.length === 0 ? (
                    <div className="p-5 text-center text-slate-400 border border-dashed border-slate-200 rounded-lg">
                      暂无自有字段，点击右上角「新增字段」即可为该类扩展属性
                    </div>
                  ) : (
                    editingClass.schema.map((f, idx) => (
                      <div key={idx} className="p-3 rounded-lg bg-slate-50 border border-slate-200 grid grid-cols-12 gap-2 items-center">
                        <input
                          placeholder="字段 Key (英文)"
                          value={f.key}
                          onChange={(e) => {
                            const next = [...editingClass.schema];
                            next[idx] = { ...f, key: e.target.value };
                            setEditingClass({ ...editingClass, schema: next });
                          }}
                          className="col-span-3 px-2 py-1.5 border border-slate-200 rounded bg-white font-mono"
                        />
                        <input
                          placeholder="中文显示名称"
                          value={f.label}
                          onChange={(e) => {
                            const next = [...editingClass.schema];
                            next[idx] = { ...f, label: e.target.value };
                            setEditingClass({ ...editingClass, schema: next });
                          }}
                          className="col-span-3 px-2 py-1.5 border border-slate-200 rounded bg-white"
                        />
                        <div className="col-span-2">
                          <NiceSelect
                            size="xs"
                            value={f.type}
                            onChange={(v) => {
                              const next = [...editingClass.schema];
                              next[idx] = { ...f, type: v };
                              setEditingClass({ ...editingClass, schema: next });
                            }}
                            placeholder=""
                            options={[
                              { value: 'text', label: '文本' },
                              { value: 'number', label: '数字' },
                              { value: 'select', label: '下拉选择' },
                              { value: 'date', label: '日期' },
                            ]}
                          />
                        </div>
                        <label className="col-span-2 flex items-center gap-1 text-[11px] text-slate-600 justify-center">
                          <input
                            type="checkbox"
                            checked={Boolean(f.required)}
                            onChange={(e) => {
                              const next = [...editingClass.schema];
                              next[idx] = { ...f, required: e.target.checked };
                              setEditingClass({ ...editingClass, schema: next });
                            }}
                          />
                          必填
                        </label>
                        <div className="col-span-2 flex justify-end">
                          <button
                            type="button"
                            onClick={() => setEditingClass({ ...editingClass, schema: editingClass.schema.filter((_, i) => i !== idx) })}
                            className="p-1 text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        {f.type === 'select' && (
                          <input
                            placeholder="下拉选项（逗号分隔，如：主从同步, MGR 集群, 单节点）"
                            value={f.optionsText || ''}
                            onChange={(e) => {
                              const next = [...editingClass.schema];
                              next[idx] = { ...f, optionsText: e.target.value };
                              setEditingClass({ ...editingClass, schema: next });
                            }}
                            className="col-span-12 px-2 py-1.5 border border-slate-200 rounded bg-white"
                          />
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button type="button" onClick={() => setEditingClass(null)} className="px-3.5 py-1.5 text-slate-600 rounded-md hover:bg-slate-100">取消</button>
                <button type="submit" className="px-4 py-1.5 font-medium rounded-md btn-brand">保存类模型与字段</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: CREATE RELATION (WITH CYCLE GUARD) */}
      {showCreateRel && (
        <div className="fixed inset-0 z-40 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">新增拓扑依赖关系（内置防环护栏）</h3>
              <button onClick={() => setShowCreateRel(false)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <form onSubmit={handleCreateRel} className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">上游配置项（调用方 / 应用）</label>
                <NiceSelect
                  value={relForm.source_ci_id}
                  onChange={(v) => setRelForm({ ...relForm, source_ci_id: v })}
                  placeholder="选择上游 CI"
                  options={topo.cis.map((c) => ({ value: String(c.id), label: `${c.ci_code} · ${c.name}` }))}
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">关系类型</label>
                <NiceSelect
                  value={relForm.relation_type}
                  onChange={(v) => setRelForm({ ...relForm, relation_type: v })}
                  placeholder=""
                  options={[
                    { value: 'DEPENDS_ON', label: 'DEPENDS_ON（强依赖）' },
                    { value: 'HOSTED_ON', label: 'HOSTED_ON（部署承载于）' },
                    { value: 'CONNECTS_TO', label: 'CONNECTS_TO（网络/消息连接）' },
                  ]}
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">下游配置项（被依赖方 / 基础设施）</label>
                <NiceSelect
                  value={relForm.target_ci_id}
                  onChange={(v) => setRelForm({ ...relForm, target_ci_id: v })}
                  placeholder="选择下游 CI"
                  options={topo.cis.map((c) => ({ value: String(c.id), label: `${c.ci_code} · ${c.name}` }))}
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button type="button" onClick={() => setShowCreateRel(false)} className="px-3 py-1.5 text-slate-600 rounded-md hover:bg-slate-100">取消</button>
                <button type="submit" className="px-4 py-1.5 font-medium rounded-md btn-brand">校验并创建</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
