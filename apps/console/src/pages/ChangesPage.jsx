import React, { useEffect, useState } from 'react';
import {
  GitPullRequest,
  Plus,
  Search,
  RefreshCw,
  ShieldAlert,
  Bookmark,
  X,
  Server,
} from 'lucide-react';
import { apiFetch } from '../api';
import { NiceSelect, AvatarChip, formatDateTime } from '../components/UiBits';
import { showToast } from '../components/AppDialog';

const CATEGORY_META = {
  emergency: { label: '紧急变更', cls: 'bg-rose-600 text-white' },
  normal: { label: '常规变更', cls: 'bg-indigo-600 text-white' },
  standard: { label: '标准变更', cls: 'bg-emerald-600 text-white' },
};

const STATE_META = {
  draft: { label: '草稿', cls: 'bg-slate-100 text-slate-600' },
  assess: { label: '评估中', cls: 'bg-sky-50 text-sky-700' },
  cab_approval: { label: 'CAB 审批中', cls: 'bg-amber-50 text-amber-800 border border-amber-200' },
  scheduled: { label: '已排期', cls: 'bg-blue-50 text-brand' },
  implementing: { label: '实施中', cls: 'bg-indigo-50 text-indigo-700' },
  pir_review: { label: '复盘验收', cls: 'bg-teal-50 text-teal-700' },
  closed: { label: '已关闭', cls: 'bg-emerald-50 text-emerald-700' },
  rolled_back: { label: '已回退', cls: 'bg-rose-50 text-rose-700' },
  cancelled: { label: '已取消', cls: 'bg-slate-100 text-slate-400' },
};

const RISK_META = {
  critical: { label: '极高风险', cls: 'text-rose-700 bg-rose-50' },
  high: { label: '高风险', cls: 'text-amber-800 bg-amber-50' },
  medium: { label: '中风险', cls: 'text-blue-700 bg-blue-50' },
  low: { label: '低风险', cls: 'text-emerald-700 bg-emerald-50' },
};

export default function ChangesPage({ lookups, openCreateSignal = 0, onNavigate }) {
  const [changes, setChanges] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [cis, setCis] = useState([]);
  const [category, setCategory] = useState('all');
  const [status, setStatus] = useState('active');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const [showCreate, setShowCreate] = useState(Boolean(openCreateSignal));
  const [form, setForm] = useState({
    title: '', description: '', category: 'normal', risk_level: 'medium', priority: 'P3',
    owner_group_id: '', implementation_plan: '', rollback_plan: '', ci_ids: [],
  });
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (openCreateSignal > 0) setShowCreate(true);
  }, [openCreateSignal]);

  async function load() {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ category, status });
      if (search.trim()) qs.set('search', search.trim());
      const [cRes, tRes, ciRes] = await Promise.all([
        apiFetch(`/api/changes?${qs.toString()}`),
        apiFetch('/api/changes/templates').catch(() => ({ templates: [] })),
        apiFetch('/api/cmdb/cis').catch(() => ({ cis: [] })),
      ]);
      setChanges(cRes.changes || []);
      setTemplates(tRes.templates || []);
      setCis(ciRes.cis || []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [category, status]);

  function applyTemplate(tpl) {
    setForm((prev) => ({
      ...prev,
      title: tpl.title_template,
      category: tpl.category,
      risk_level: tpl.risk_level,
      implementation_plan: tpl.implementation_plan,
      rollback_plan: tpl.rollback_plan,
    }));
    showToast(`已套用模板「${tpl.name}」`, 'info');
  }

  async function handleCreate(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const r = await apiFetch('/api/changes', { method: 'POST', body: form });
      showToast(`已创建变更单 ${r.change_no}`, 'success');
      setShowCreate(false);
      setForm({ title: '', description: '', category: 'normal', risk_level: 'medium', priority: 'P3', owner_group_id: '', implementation_plan: '', rollback_plan: '', ci_ids: [] });
      onNavigate('change-detail', { id: r.id, ticketNo: r.change_no });
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="h-full flex flex-col min-h-0 bg-white">
      {/* Header Bar */}
      <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-1.5 flex-wrap">
          {[
            { id: 'all', st: 'active', label: '全部活跃变更' },
            { id: 'emergency', st: 'active', label: '紧急变更' },
            { id: 'normal', st: 'active', label: '常规变更 (CAB)' },
            { id: 'standard', st: 'active', label: '标准变更' },
            { id: 'all', st: 'all', label: '全部历史' },
          ].map((v) => {
            const active = category === v.id && status === v.st;
            return (
              <button
                key={`${v.id}-${v.st}`}
                onClick={() => { setCategory(v.id); setStatus(v.st); }}
                className={`px-3 py-1 rounded-md text-xs font-medium transition ${active ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
              >
                {v.label}
              </button>
            );
          })}
          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 ml-1">
            {changes.length} 单
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="relative w-52">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && load()}
              placeholder="搜索 CHG 单号或摘要..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:border-brand"
            />
          </div>
          <button onClick={load} className="p-1.5 rounded-md border border-slate-200 text-slate-500 hover:bg-slate-50">
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button onClick={() => setShowCreate(true)} className="px-3 py-1.5 text-xs font-medium rounded-md btn-brand flex items-center gap-1">
            <Plus className="w-3.5 h-3.5" /> 新建变更 (CHG)
          </button>
        </div>
      </div>

      {/* Change Data Grid */}
      <div className="flex-1 overflow-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
            <tr>
              <th className="py-2 pl-4 pr-3">变更单号</th>
              <th className="py-2 px-3">类型</th>
              <th className="py-2 px-3">变更摘要</th>
              <th className="py-2 px-3">状态</th>
              <th className="py-2 px-3">风险级别</th>
              <th className="py-2 px-3">暂存 CI / 爆炸半径</th>
              <th className="py-2 px-3">责任支持组 / 实施人</th>
              <th className="py-2 pl-3 pr-4">创建时间</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td colSpan={8} className="p-10 text-center text-slate-400">正在加载变更记录...</td></tr>
            ) : changes.length === 0 ? (
              <tr><td colSpan={8} className="p-12 text-center text-slate-400">暂无符合条件的变更单</td></tr>
            ) : (
              changes.map((c) => {
                const cm = CATEGORY_META[c.category] || CATEGORY_META.normal;
                const sm = STATE_META[c.status] || { label: c.status, cls: 'bg-slate-100 text-slate-600' };
                const rm = RISK_META[c.risk_level] || RISK_META.medium;
                return (
                  <tr
                    key={c.id}
                    onClick={() => onNavigate('change-detail', { id: c.id, ticketNo: c.change_no })}
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td className="py-2.5 pl-4 pr-3 font-mono font-semibold text-brand whitespace-nowrap">{c.change_no}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${cm.cls}`}>{cm.label}</span>
                    </td>
                    <td className="py-2.5 px-3 font-medium text-slate-900 max-w-md truncate">{c.title}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${sm.cls}`}>{sm.label}</span>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className={`px-2 py-0.5 rounded text-[11px] font-medium ${rm.cls}`}>{rm.label}</span>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px] inline-flex items-center gap-1">
                          <Server className="w-3 h-3" /> {c.staged_ci_count || 0} CI
                        </span>
                        {c.blast_radius_count > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 font-mono text-[10px] inline-flex items-center gap-0.5">
                            <ShieldAlert className="w-3 h-3" /> 波及 {c.blast_radius_count}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {c.assignee_name ? <AvatarChip name={c.assignee_name} /> : <span className="text-slate-400">{c.owner_group_name || '-'}</span>}
                    </td>
                    <td className="py-2.5 pl-3 pr-4 text-[11px] text-slate-500 tabular-nums whitespace-nowrap">{formatDateTime(c.created_at)}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Create Change Modal with Templates + Multi-CI Picker */}
      {showCreate && (
        <div className="absolute inset-0 z-20 bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[90vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <GitPullRequest className="w-4 h-4 text-brand" />
                <h3 className="text-sm font-semibold text-slate-900">新建变更单 (Change Request)</h3>
              </div>
              <button onClick={() => setShowCreate(false)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <form onSubmit={handleCreate} className="p-5 overflow-y-auto space-y-4 text-xs">
              {templates.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-slate-500 flex items-center gap-1">
                    <Bookmark className="w-3 h-3" /> 快速套用变更模板
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {templates.map((tpl) => (
                      <button
                        type="button"
                        key={tpl.id}
                        onClick={() => applyTemplate(tpl)}
                        className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-blue-50 hover:text-brand text-slate-700 transition"
                      >
                        {tpl.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">变更标题 *</label>
                <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="例如：核心订单数据库升级补丁至 16.4" className="w-full px-3 py-2 border border-slate-200 rounded-md" />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">变更类型</label>
                  <NiceSelect value={form.category} onChange={(v) => setForm({ ...form, category: v })} placeholder="" options={[{ value: 'normal', label: '常规变更 (需 CAB)' }, { value: 'standard', label: '标准变更 (预审批)' }, { value: 'emergency', label: '紧急变更 (应急通道)' }]} />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">风险等级</label>
                  <NiceSelect value={form.risk_level} onChange={(v) => setForm({ ...form, risk_level: v })} placeholder="" options={[{ value: 'low', label: '低风险' }, { value: 'medium', label: '中风险' }, { value: 'high', label: '高风险' }, { value: 'critical', label: '极高风险' }]} />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">责任支持组</label>
                  <NiceSelect value={form.owner_group_id} onChange={(v) => setForm({ ...form, owner_group_id: v })} placeholder="选择支持组" options={(lookups?.supportGroups || []).map((g) => ({ value: String(g.id), label: g.name }))} />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1.5">勾选关联 CMDB 配置项（自动计算爆炸半径）</label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-36 overflow-y-auto p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  {cis.map((ci) => {
                    const checked = form.ci_ids.includes(ci.id);
                    return (
                      <label key={ci.id} className="flex items-center gap-1.5 p-1 rounded hover:bg-white cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next = e.target.checked ? [...form.ci_ids, ci.id] : form.ci_ids.filter((x) => x !== ci.id);
                            setForm({ ...form, ci_ids: next });
                          }}
                        />
                        <span className="truncate font-mono text-[11px]">{ci.ci_code}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">实施方案</label>
                  <textarea rows={3} value={form.implementation_plan} onChange={(e) => setForm({ ...form, implementation_plan: e.target.value })} placeholder="分步实施步骤与验证指标..." className="w-full px-3 py-2 border border-slate-200 rounded-md" />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">回退预案 (Rollback Plan)</label>
                  <textarea rows={3} value={form.rollback_plan} onChange={(e) => setForm({ ...form, rollback_plan: e.target.value })} placeholder="异常触发条件与回退命令..." className="w-full px-3 py-2 border border-slate-200 rounded-md" />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button type="button" onClick={() => setShowCreate(false)} className="px-3.5 py-1.5 text-slate-600 hover:bg-slate-100 rounded-md">取消</button>
                <button type="submit" disabled={submitting} className="px-4 py-1.5 font-medium rounded-md btn-brand">
                  {submitting ? '创建中...' : '创建变更单'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
