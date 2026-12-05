import React, { useEffect, useState } from 'react';
import { Plus, Search, CheckCircle2, XCircle, X, Layers, Sparkles, RefreshCw } from 'lucide-react';
import { apiFetch } from '../api';
import { StatusBadge, SlaBadge, DynamicFieldsForm, formatDateTime } from '../components/UiBits';
import { showToast, openPrompt } from '../components/AppDialog';
import SavedViewsBar from '../components/SavedViewsBar';

export default function RequestsPage({ user, extensions, lookups, openCreateSignal = 0, onNavigate, onOpenAiForPage }) {
  const [tab, setTab] = useState('all');
  const [customConditions, setCustomConditions] = useState([]);
  const [search, setSearch] = useState('');
  const [requests, setRequests] = useState([]);
  const [myApprovals, setMyApprovals] = useState([]);
  const [loading, setLoading] = useState(true);

  const [showCreate, setShowCreate] = useState(false);
  const [catalog, setCatalog] = useState({ categories: [], offerings: [] });
  const [selectedOffering, setSelectedOffering] = useState(null);
  const [formData, setFormData] = useState({});
  const [customFields, setCustomFields] = useState({});
  const [requesterId, setRequesterId] = useState('');
  const [createErr, setCreateErr] = useState('');

  async function load() {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      qs.set('view', tab === 'pending_approvals' ? 'all' : tab);
      if (search.trim()) qs.set('search', search.trim());
      if (customConditions.length > 0) qs.set('filters', JSON.stringify(customConditions));
      const [reqRes, appRes] = await Promise.all([
        apiFetch(`/api/requests?${qs.toString()}`),
        apiFetch('/api/approvals/pending'),
      ]);
      setRequests(reqRes.requests || []);
      setMyApprovals(appRes.approvals || []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [tab, customConditions]);

  useEffect(() => {
    if (openCreateSignal > 0) openCreateModal();
  }, [openCreateSignal]);

  async function openCreateModal() {
    setShowCreate(true);
    setCreateErr('');
    if ((catalog.offerings || []).length === 0) {
      const c = await apiFetch('/api/catalog');
      setCatalog(c);
    }
  }

  async function submitRequest(e) {
    e.preventDefault();
    if (!selectedOffering) return;
    setCreateErr('');
    try {
      const res = await apiFetch('/api/requests', {
        method: 'POST',
        body: {
          offering_id: selectedOffering.id,
          requester_id: requesterId || undefined,
          form_data: formData,
          custom_fields: customFields,
        },
      });
      setShowCreate(false);
      setSelectedOffering(null);
      setFormData({});
      setCustomFields({});
      onNavigate('request-detail', { id: res.request.id, ticketNo: res.request.ticket_no });
    } catch (err) {
      setCreateErr(err.message);
    }
  }

  async function quickDecide(approvalId, action) {
    let comment = '同意办理';
    if (action === 'reject') {
      const val = await openPrompt({ title: '驳回审批', placeholder: '请输入驳回理由...', confirmText: '确认驳回', required: true });
      if (val === null) return;
      comment = val;
    }
    try {
      await apiFetch(`/api/approvals/${approvalId}/decide`, { method: 'POST', body: { action, comment } });
      showToast(action === 'approve' ? '审批已通过' : '已驳回', 'success');
      load();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  const defaultViews = [
    { id: 'all', label: '全部服务请求', shortLabel: '全部请求' },
    { id: 'pending_approvals', label: `待我审批 (${myApprovals.length})`, shortLabel: `待我审批(${myApprovals.length})` },
    { id: 'pending_approval', label: '全量审批中', shortLabel: '审批中' },
    { id: 'in_fulfillment', label: '履行办理中', shortLabel: '履行中' },
  ];

  const filterFieldDefs = [
    {
      key: 'status',
      label: '状态',
      options: [
        { value: 'pending_approval', label: '审批中' },
        { value: 'in_fulfillment', label: '履行中' },
        { value: 'fulfilled', label: '已交付' },
        { value: 'rejected', label: '已驳回' },
        { value: 'closed', label: '已关闭' },
      ],
    },
    {
      key: 'support_group_id',
      label: '履行组',
      options: (lookups?.supportGroups || []).map((g) => ({ value: String(g.id), label: g.name })),
    },
    {
      key: 'sla_breached',
      label: 'SLA 已违约',
      options: [{ value: '1', label: '是（已超期）' }],
    },
    { key: 'created_within_days', label: '近 N 天申请', placeholder: '输入天数，如 7' },
    { key: 'title', label: '标题关键词', placeholder: '输入关键词' },
  ];

  return (
    <div className="h-full flex flex-col min-h-0 bg-white">
      {/* Unified Single-Row Saved Views & Action Toolbar */}
      <div className="px-4 py-2.5 border-b border-slate-200 bg-white flex flex-wrap items-start justify-between gap-2.5 shrink-0">
        <div className="flex items-start gap-2 min-w-0">
          <SavedViewsBar
            entityType="service_request"
            defaultViews={defaultViews}
            activeViewKey={tab}
            onSelectDefaultView={setTab}
            customConditions={customConditions}
            onApplyConditions={setCustomConditions}
            fieldDefs={filterFieldDefs}
            user={user}
          />
          <span className="text-[11px] font-mono px-1.5 py-1 rounded bg-slate-100 text-slate-500 tabular-nums shrink-0 mt-0.5">
            {tab === 'pending_approvals' ? myApprovals.length : requests.length} 条
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="relative w-48">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && load()}
              placeholder="搜索单号、标题..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:border-brand"
            />
          </div>
          <button onClick={load} className="p-1.5 rounded-md border border-slate-200 text-slate-500 hover:bg-slate-50" title="刷新">
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          {user?.role_code === 'admin' && (
            <button onClick={() => onOpenAiForPage('requests')} className="px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-md hover:border-brand hover:text-brand flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5" /> 定制表单
            </button>
          )}
          <button onClick={openCreateModal} className="px-3 py-1.5 text-xs font-medium rounded-md btn-brand flex items-center gap-1">
            <Plus className="w-3.5 h-3.5" /> 代客提单
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-auto">
        {tab === 'pending_approvals' ? (
          <div className="p-4 space-y-3 max-w-5xl">
            {myApprovals.length === 0 ? (
              <div className="p-12 text-center text-xs text-slate-400">暂无待您审批的服务请求</div>
            ) : (
              myApprovals.map((item) => (
                <div key={item.approval_id} className="panel p-4 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <button onClick={() => onNavigate('request-detail', { id: item.request_id, ticketNo: item.ticket_no })} className="font-mono text-xs font-bold text-brand hover:underline">
                        {item.ticket_no}
                      </button>
                      <span className="px-1.5 py-0.5 text-[11px] rounded bg-amber-50 text-amber-800 border border-amber-200">{item.step_name}</span>
                      <span className="text-sm font-semibold text-slate-900">{item.title}</span>
                    </div>
                    <div className="text-xs text-slate-500">
                      申请人：{item.requester_name} ({item.requester_department || '-'}) · {item.offering_name} · {formatDateTime(item.created_at)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button onClick={() => quickDecide(item.approval_id, 'reject')} className="px-3 py-1.5 text-xs font-medium rounded-md border border-rose-200 text-rose-700 bg-rose-50 hover:bg-rose-100 flex items-center gap-1">
                      <XCircle className="w-3.5 h-3.5" /> 驳回
                    </button>
                    <button onClick={() => quickDecide(item.approval_id, 'approve')} className="px-3.5 py-1.5 text-xs font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-700 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" /> 同意
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-50/95 border-b border-slate-200">
              <tr className="text-[11px] font-semibold text-slate-500">
                <th className="py-2 pl-4 pr-3">请求单号</th>
                <th className="py-2 px-3">标题</th>
                <th className="py-2 px-3">服务目录项</th>
                <th className="py-2 px-3">状态</th>
                <th className="py-2 px-3">申请人</th>
                <th className="py-2 px-3">履行组</th>
                <th className="py-2 px-3">交付 SLA</th>
                <th className="py-2 px-3">提交时间</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={8} className="p-10 text-center text-xs text-slate-400">加载中...</td></tr>
              ) : requests.length === 0 ? (
                <tr><td colSpan={8} className="p-12 text-center text-xs text-slate-400">暂无符合条件的服务请求</td></tr>
              ) : (
                requests.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => onNavigate('request-detail', { id: r.id, ticketNo: r.ticket_no })}
                    className="hover:bg-slate-50/90 cursor-pointer"
                  >
                    <td className="py-2.5 pl-4 pr-3 font-mono text-xs font-semibold text-brand whitespace-nowrap">{r.ticket_no}</td>
                    <td className="py-2.5 px-3 text-[13px] font-medium text-slate-800 max-w-sm truncate">{r.title}</td>
                    <td className="py-2.5 px-3 text-xs text-slate-600 whitespace-nowrap">{r.offering_name}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap"><StatusBadge status={r.status} type="request" /></td>
                    <td className="py-2.5 px-3 text-xs text-slate-600 whitespace-nowrap">{r.requester_name}</td>
                    <td className="py-2.5 px-3 text-xs text-slate-600 whitespace-nowrap">{r.support_group_name || '-'}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap"><SlaBadge sla={r.slaState} showBar /></td>
                    <td className="py-2.5 px-3 text-[11px] text-slate-500 tabular-nums whitespace-nowrap">{formatDateTime(r.created_at)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Create Service Request Overlay inside tab canvas so top multi-tabs stay clickable! */}
      {showCreate && (
        <div className="absolute inset-0 z-20 bg-slate-900/35 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[90vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-brand" />
                <h3 className="text-sm font-semibold text-slate-900">
                  {selectedOffering ? `发起请求：${selectedOffering.name}` : '选择服务目录项（支持切去其他标签查看资料不丢失）'}
                </h3>
              </div>
              <button onClick={() => setShowCreate(false)} className="p-1 rounded hover:bg-slate-100">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto">
              {!selectedOffering ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {(catalog.offerings || []).map((o) => (
                    <button
                      key={o.id}
                      onClick={() => setSelectedOffering(o)}
                      className="p-3.5 rounded-lg border border-slate-200 hover:border-brand hover:bg-blue-50/30 text-left transition"
                    >
                      <div className="text-xs font-semibold text-slate-900">{o.name}</div>
                      <div className="text-[11px] text-slate-500 mt-1 line-clamp-2">{o.short_desc}</div>
                      <div className="text-[10px] text-slate-400 mt-2 flex items-center gap-2">
                        <span>预计 {o.estimated_delivery_hours}h</span>
                        <span>·</span>
                        <span>{o.approval_flow?.length ? `${o.approval_flow.length} 级审批` : '免审批'}</span>
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <form onSubmit={submitRequest} className="space-y-4">
                  {createErr && <div className="p-2.5 rounded bg-rose-50 text-xs text-rose-700">{createErr}</div>}
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">申请人（代客提单可选）</label>
                    <select value={requesterId} onChange={(e) => setRequesterId(e.target.value)} className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white">
                      <option value="">当前用户 ({user?.full_name})</option>
                      {(lookups?.allUsers || []).map((u) => (
                        <option key={u.id} value={u.id}>{u.full_name} ({u.department_name || u.username})</option>
                      ))}
                    </select>
                  </div>
                  <DynamicFieldsForm fields={selectedOffering.form_schema || []} values={formData} onChange={setFormData} />
                  {(extensions?.requestSchema?.customFields || []).length > 0 && (
                    <div className="pt-2 border-t border-slate-200">
                      <DynamicFieldsForm fields={extensions.requestSchema.customFields} values={customFields} onChange={setCustomFields} />
                    </div>
                  )}
                  <div className="flex justify-between pt-3 border-t border-slate-200">
                    <button type="button" onClick={() => setSelectedOffering(null)} className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-md">
                      ← 重选服务项
                    </button>
                    <button type="submit" className="px-4 py-1.5 text-xs font-medium rounded-md btn-brand">
                      提交服务请求
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
