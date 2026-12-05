import React, { useEffect, useState } from 'react';
import { Plus, Search, Users, Sparkles, X, RefreshCw, UserPlus, GitMerge } from 'lucide-react';
import { apiFetch } from '../api';
import {
  StatusBadge,
  PriorityBadge,
  PRIORITY_META,
  SlaBadge,
  AvatarChip,
  DynamicFieldsForm,
  NiceSelect,
  formatDateTime,
} from '../components/UiBits';
import { showToast } from '../components/AppDialog';
import SavedViewsBar from '../components/SavedViewsBar';

const VIEWS = [
  { id: 'all', label: '全部活跃事件', shortLabel: '全部活跃', status: 'active' },
  { id: 'mine', label: '指派给我的', shortLabel: '指派给我', status: 'active' },
  { id: 'unassigned', label: '未认领队列', shortLabel: '未认领', status: 'active' },
  { id: 'sla_breached', label: 'SLA 违约与超期', shortLabel: 'SLA 违约', status: 'active', danger: true },
  { id: 'group', label: '本支持组队列', shortLabel: '本支持组', status: 'active' },
  { id: 'major', label: '重大事件 (Major)', shortLabel: '重大事件', status: 'all' },
  { id: 'closed_all', label: '全部历史工单', shortLabel: '全部历史', status: 'all' },
];

export default function IncidentsPage({
  user,
  extensions,
  lookups,
  openCreateSignal = 0,
  onNavigate,
  onOpenAiForPage,
}) {
  const [view, setView] = useState('all');
  const [customConditions, setCustomConditions] = useState([]);
  const [search, setSearch] = useState('');
  const [incidents, setIncidents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkGroup, setBulkGroup] = useState('');
  const [bulkAssignee, setBulkAssignee] = useState('');
  const [bulkMasterId, setBulkMasterId] = useState('');
  const [showCreate, setShowCreate] = useState(Boolean(openCreateSignal));

  useEffect(() => {
    if (openCreateSignal > 0) setShowCreate(true);
  }, [openCreateSignal]);

  const [form, setForm] = useState({
    title: '',
    description: '',
    impact: 'medium',
    urgency: 'medium',
    category_id: '',
    support_group_id: '',
    assignee_id: '',
    requester_id: '',
    is_major: false,
    custom_fields: {},
  });
  const [createErr, setCreateErr] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const vObj = VIEWS.find((v) => v.id === view) || VIEWS[0];
      const qs = new URLSearchParams();
      qs.set('view', view === 'closed_all' ? 'all' : view);
      qs.set('status', vObj.status);
      if (customConditions.length > 0) qs.set('filters', JSON.stringify(customConditions));
      if (search.trim()) qs.set('search', search.trim());
      const data = await apiFetch(`/api/incidents?${qs.toString()}`);
      setIncidents(data.incidents || []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [view, customConditions]);

  const matrix = extensions?.workflowRules?.priorityMatrix || {
    high: { high: 'P1', medium: 'P2', low: 'P3' },
    medium: { high: 'P2', medium: 'P3', low: 'P3' },
    low: { high: 'P3', medium: 'P4', low: 'P4' },
  };
  const computedPriority = matrix?.[form.impact]?.[form.urgency] || 'P3';

  const incidentSchema = extensions?.incidentSchema || {};
  const DEFAULT_COLUMNS = [
    { key: 'ticket_no', label: '事件单号' },
    { key: 'title', label: '摘要' },
    { key: 'priority', label: '优先级' },
    { key: 'status', label: '状态' },
    { key: 'category_name', label: '分类' },
    { key: 'support_group_name', label: '支持组' },
    { key: 'assignee_name', label: '处理人' },
    { key: 'sla_resolution_due', label: '解决 SLA' },
    { key: 'created_at', label: '创建时间' },
  ];
  const configuredColumns = (incidentSchema.listColumns || []).filter((c) => c.visible !== false);
  const listColumns = configuredColumns.length > 0 ? configuredColumns : DEFAULT_COLUMNS;
  const createCustomFields = (incidentSchema.customFields || []).filter((f) => f.section !== 'resolution');

  async function handleCreate(e) {
    e.preventDefault();
    setCreateErr('');
    setSubmitting(true);
    try {
      const res = await apiFetch('/api/incidents', {
        method: 'POST',
        body: {
          ...form,
          category_id: form.category_id || undefined,
          support_group_id: form.support_group_id || undefined,
          assignee_id: form.assignee_id || undefined,
          requester_id: form.requester_id || undefined,
        },
      });
      setShowCreate(false);
      setForm({
        title: '', description: '', impact: 'medium', urgency: 'medium',
        category_id: '', support_group_id: '', assignee_id: '', requester_id: '', is_major: false, custom_fields: {},
      });
      onNavigate('incident-detail', { id: res.incident.id, ticketNo: res.incident.ticket_no });
    } catch (err) {
      setCreateErr(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleBulkAssign(overrideAssignee = null) {
    if (selectedIds.length === 0) return;
    await apiFetch('/api/incidents/bulk-assign', {
      method: 'POST',
      body: { ids: selectedIds, support_group_id: bulkGroup || null, assignee_id: overrideAssignee || bulkAssignee || null },
    });
    showToast(`已批量分派 ${selectedIds.length} 条事件`, 'success');
    setSelectedIds([]);
    setBulkGroup('');
    setBulkAssignee('');
    load();
  }

  async function handleBulkMergeMaster() {
    if (selectedIds.length === 0 || !bulkMasterId) {
      showToast('请先选择目标主事件', 'error');
      return;
    }
    try {
      const r = await apiFetch('/api/incidents/bulk-merge-master', {
        method: 'POST',
        body: { ids: selectedIds, master_incident_id: Number(bulkMasterId) },
      });
      showToast(`已将 ${r.merged} 条事件合并关联至主事件 ${r.masterTicketNo}`, 'success');
      setSelectedIds([]);
      setBulkMasterId('');
      load();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function quickClaimRow(incId, e) {
    e.stopPropagation();
    await apiFetch(`/api/incidents/${incId}`, { method: 'PATCH', body: { assignee_id: user.id } });
    showToast('已认领该事件并指派给您', 'success');
    load();
  }

  function renderCell(inc, col) {
    if (col.key.startsWith('custom_fields.')) {
      const k = col.key.slice('custom_fields.'.length);
      return <span className="text-xs text-slate-600">{inc.custom_fields?.[k] || '-'}</span>;
    }
    switch (col.key) {
      case 'ticket_no':
        return <span className="font-mono text-xs font-semibold text-brand">{inc.ticket_no}</span>;
      case 'title':
        return (
          <div className="flex items-center gap-1.5 max-w-sm">
            {inc.is_major === 1 && (
              <span className="px-1 py-0.5 text-[9px] font-bold uppercase tracking-wide bg-rose-600 text-white rounded shrink-0">
                P1 Major
              </span>
            )}
            <span className="text-[13px] font-medium text-slate-800 truncate">{inc.title}</span>
          </div>
        );
      case 'priority':
        return <PriorityBadge priority={inc.priority} />;
      case 'status':
        return <StatusBadge status={inc.status} />;
      case 'assignee_name':
        return inc.assignee_name ? (
          <AvatarChip name={inc.assignee_name} />
        ) : (
          <div className="inline-flex items-center gap-2">
            <span className="text-xs text-slate-400">未指派</span>
            <button
              type="button"
              onClick={(e) => quickClaimRow(inc.id, e)}
              className="opacity-0 group-hover:opacity-100 px-2 py-0.5 rounded border border-brand/40 bg-blue-50 text-brand text-[11px] font-medium inline-flex items-center gap-1 hover:bg-brand hover:text-white transition"
            >
              <UserPlus className="w-3 h-3" /> 认领
            </button>
          </div>
        );
      case 'sla_resolution_due':
        return <SlaBadge sla={inc.resolutionSla} showBar />;
      case 'created_at':
        return <span className="text-[11px] text-slate-500 tabular-nums">{formatDateTime(inc.created_at)}</span>;
      default:
        return <span className="text-xs text-slate-600">{inc[col.key] || '-'}</span>;
    }
  }

  const toggleSelect = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const filterFieldDefs = [
    {
      key: 'priority',
      label: '优先级',
      options: [
        { value: 'P1', label: 'P1 紧急' },
        { value: 'P2', label: 'P2 高' },
        { value: 'P3', label: 'P3 中' },
        { value: 'P4', label: 'P4 低' },
      ],
    },
    {
      key: 'status',
      label: '状态',
      options: [
        { value: 'new', label: '新建' },
        { value: 'assigned', label: '已分派' },
        { value: 'in_progress', label: '处理中' },
        { value: 'pending', label: '挂起' },
        { value: 'resolved', label: '已解决' },
        { value: 'closed', label: '已关闭' },
      ],
    },
    {
      key: 'support_group_id',
      label: '支持组',
      options: (lookups?.supportGroups || []).map((g) => ({ value: String(g.id), label: g.name })),
    },
    {
      key: 'assignee_id',
      label: '处理人',
      options: (lookups?.agents || []).map((a) => ({ value: String(a.id), label: a.full_name })),
    },
    {
      key: 'category_id',
      label: '事件分类',
      options: (lookups?.categories || []).filter((c) => c.type === 'incident').map((c) => ({ value: String(c.id), label: c.name })),
    },
    {
      key: 'sla_breached',
      label: 'SLA 已违约',
      options: [{ value: '1', label: '是（已超期）' }],
    },
    {
      key: 'is_major',
      label: '重大事件',
      options: [{ value: '1', label: '是 (Major)' }],
    },
    { key: 'created_within_days', label: '近 N 天创建', placeholder: '输入天数，如 7' },
    { key: 'title', label: '摘要关键词', placeholder: '输入关键词' },
    ...(incidentSchema.customFields || []).map((cf) => ({
      key: `custom_fields.${cf.key}`,
      label: `扩展：${cf.label}`,
      options: Array.isArray(cf.options) ? cf.options.map((o) => ({ value: o, label: o })) : undefined,
      placeholder: `输入${cf.label}`,
    })),
  ];

  return (
    <div className="h-full flex flex-col min-h-0 bg-white">
      {/* Crisp Single-Row Smart IT / Ivanti View & Saved Filter Bar */}
      <div className="px-4 py-2.5 border-b border-slate-200 bg-white flex flex-wrap items-start justify-between gap-2.5 shrink-0">
        <div className="flex items-start gap-2 min-w-0">
          <SavedViewsBar
            entityType="incident"
            defaultViews={VIEWS}
            activeViewKey={view}
            onSelectDefaultView={setView}
            customConditions={customConditions}
            onApplyConditions={setCustomConditions}
            fieldDefs={filterFieldDefs}
            user={user}
          />
          <span className="text-[11px] font-mono px-1.5 py-1 rounded bg-slate-100 text-slate-500 tabular-nums shrink-0 mt-0.5">
            {incidents.length} 条
          </span>
        </div>

        {/* Right: Search + Actions */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="relative w-48">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && load()}
              placeholder="搜索单号、摘要..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:border-brand"
            />
          </div>
          <button onClick={load} className="p-1.5 rounded-md border border-slate-200 text-slate-500 hover:bg-slate-50" title="刷新列表">
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          {user?.role_code === 'admin' && (
            <button
              onClick={() => onOpenAiForPage('incidents')}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-md hover:border-brand hover:text-brand flex items-center gap-1"
              title="在 AI 配置沙盒中自定义字段或列表列"
            >
              <Sparkles className="w-3.5 h-3.5" /> 定制列
            </button>
          )}
          <button
            onClick={() => setShowCreate(true)}
            className="px-3 py-1.5 text-xs font-medium rounded-md btn-brand flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> 新建事件
          </button>
        </div>
      </div>

      {/* Enhanced Floating Bulk Action Toolbar (Claim / Assign / Merge to Master Incident) */}
      {selectedIds.length > 0 && (
        <div className="px-4 py-2 bg-blue-50/90 border-b border-blue-200 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="text-xs font-semibold text-blue-950 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-brand" /> 已选中 {selectedIds.length} 条事件
            </span>
            <button
              onClick={() => handleBulkAssign(user.id)}
              className="px-2.5 py-1 text-xs font-medium rounded bg-white border border-blue-200 text-brand hover:bg-blue-100 inline-flex items-center gap-1"
            >
              <UserPlus className="w-3.5 h-3.5" /> 批量认领给我
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <NiceSelect
              size="xs"
              className="w-36"
              value={bulkGroup}
              onChange={setBulkGroup}
              placeholder="转派支持组..."
              options={(lookups?.supportGroups || []).map((g) => ({ value: String(g.id), label: g.name }))}
            />
            <NiceSelect
              size="xs"
              className="w-32"
              value={bulkAssignee}
              onChange={setBulkAssignee}
              placeholder="指派处理人..."
              options={(lookups?.agents || []).map((a) => ({ value: String(a.id), label: a.full_name }))}
            />
            <button onClick={() => handleBulkAssign()} className="px-3 py-1 text-xs font-medium rounded btn-brand">
              批量转派
            </button>
            <span className="h-4 w-px bg-blue-200 mx-0.5" />
            <NiceSelect
              size="xs"
              className="w-44"
              value={bulkMasterId}
              onChange={setBulkMasterId}
              placeholder="合并至主事件..."
              options={incidents.map((i) => ({ value: String(i.id), label: `${i.ticket_no} ${i.title.slice(0, 12)}` }))}
            />
            <button
              onClick={handleBulkMergeMaster}
              className="px-2.5 py-1 text-xs font-medium rounded bg-slate-900 text-white hover:bg-slate-800 inline-flex items-center gap-1"
            >
              <GitMerge className="w-3 h-3" /> 合并关联
            </button>
          </div>
        </div>
      )}

      {/* Full-Width Dense Data Grid */}
      <div className="flex-1 overflow-auto">
        <table className="w-full text-left border-collapse">
          <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur border-b border-slate-200">
            <tr className="text-[11px] font-semibold text-slate-500">
              <th className="py-2 pl-4 pr-2 w-10">
                <input
                  type="checkbox"
                  checked={incidents.length > 0 && selectedIds.length === incidents.length}
                  onChange={(e) => setSelectedIds(e.target.checked ? incidents.map((i) => i.id) : [])}
                />
              </th>
              {listColumns.map((col) => (
                <th key={col.key} className="py-2 px-3 whitespace-nowrap">{col.label}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td colSpan={listColumns.length + 1} className="p-10 text-center text-xs text-slate-400">正在加载工单数据...</td></tr>
            ) : incidents.length === 0 ? (
              <tr><td colSpan={listColumns.length + 1} className="p-12 text-center text-xs text-slate-400">当前筛选条件下暂无事件记录</td></tr>
            ) : (
              incidents.map((inc) => {
                const prioMeta = PRIORITY_META[inc.priority] || PRIORITY_META.P3;
                return (
                  <tr key={inc.id} className="hover:bg-slate-50/90 transition group">
                    <td className="py-2.5 pl-4 pr-2 relative" onClick={(e) => e.stopPropagation()}>
                      <span className={`absolute left-0 top-0.5 bottom-0.5 w-[3px] ${prioMeta.bar}`} />
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(inc.id)}
                        onChange={() => toggleSelect(inc.id)}
                      />
                    </td>
                    {listColumns.map((col) => (
                      <td
                        key={col.key}
                        onClick={() => onNavigate('incident-detail', { id: inc.id, ticketNo: inc.ticket_no })}
                        className="py-2.5 px-3 cursor-pointer whitespace-nowrap"
                      >
                        {renderCell(inc, col)}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Create Incident Drawer/Overlay inside tab canvas so top multi-tabs stay clickable! */}
      {showCreate && (
        <div className="absolute inset-0 z-20 bg-slate-900/35 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[90vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">新建事件单 (Incident)</h3>
                <p className="text-[11px] text-slate-500">系统将按影响度×紧急度矩阵自动计算优先级并匹配路由与 SLA</p>
              </div>
              <button onClick={() => setShowCreate(false)} className="p-1 rounded hover:bg-slate-100">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="p-5 overflow-y-auto space-y-4">
              {createErr && <div className="p-2.5 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-700">{createErr}</div>}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">事件摘要 <span className="text-rose-500">*</span></label>
                <input
                  required
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="简要说明故障现象，如：生产 ERP 订单接口 504 超时"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:border-brand"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">故障详细描述</label>
                <textarea
                  rows={3}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="报错信息、发生时间、影响范围..."
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:border-brand"
                />
              </div>

              <div className="grid grid-cols-3 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">影响度 (Impact)</label>
                  <select value={form.impact} onChange={(e) => setForm({ ...form, impact: e.target.value })} className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white">
                    <option value="high">高（全公司/核心业务）</option>
                    <option value="medium">中（部门/团队）</option>
                    <option value="low">低（个人/局部）</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">紧急度 (Urgency)</label>
                  <select value={form.urgency} onChange={(e) => setForm({ ...form, urgency: e.target.value })} className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white">
                    <option value="high">高（业务中断无替代）</option>
                    <option value="medium">中（性能下降/有规避）</option>
                    <option value="low">低（日常咨询/轻微）</option>
                  </select>
                </div>
                <div className="flex flex-col justify-center items-center bg-white rounded-md border border-slate-200 p-2">
                  <span className="text-[10px] text-slate-400 mb-1">计算优先级</span>
                  <PriorityBadge priority={computedPriority} showFull />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">事件分类</label>
                  <select value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })} className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white">
                    <option value="">请选择分类</option>
                    {(lookups?.categories || []).filter((c) => c.type === 'incident').map((c) => (
                      <option key={c.id} value={c.id}>{c.parent_id ? `  └ ${c.name}` : c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">报障人</label>
                  <select value={form.requester_id} onChange={(e) => setForm({ ...form, requester_id: e.target.value })} className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white">
                    <option value="">默认当前人 ({user?.full_name})</option>
                    {(lookups?.allUsers || []).map((u) => (
                      <option key={u.id} value={u.id}>{u.full_name} ({u.department_name || u.username})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">支持组（留空按分类路由）</label>
                  <select value={form.support_group_id} onChange={(e) => setForm({ ...form, support_group_id: e.target.value })} className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white">
                    <option value="">自动路由</option>
                    {(lookups?.supportGroups || []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">处理人</label>
                  <select value={form.assignee_id} onChange={(e) => setForm({ ...form, assignee_id: e.target.value })} className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white">
                    <option value="">进入支持组未认领队列</option>
                    {(lookups?.agents || []).map((a) => <option key={a.id} value={a.id}>{a.full_name}</option>)}
                  </select>
                </div>
              </div>

              {createCustomFields.length > 0 && (
                <div className="pt-3 border-t border-slate-200">
                  <div className="text-xs font-semibold text-slate-700 mb-2">扩展业务信息</div>
                  <DynamicFieldsForm fields={createCustomFields} values={form.custom_fields} onChange={(cf) => setForm({ ...form, custom_fields: cf })} />
                </div>
              )}

              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input type="checkbox" checked={form.is_major} onChange={(e) => setForm({ ...form, is_major: e.target.checked })} />
                标记为重大事件（Major Incident）
              </label>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => setShowCreate(false)} className="px-3.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-md">取消</button>
                <button type="submit" disabled={submitting} className="px-4 py-1.5 text-xs font-medium rounded-md btn-brand">
                  {submitting ? '正在创建...' : '创建事件单'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
