import React, { useEffect, useState } from 'react';
import { Download, BarChart3, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { apiFetch, getToken, getSandboxSessionId } from '../api';
import { PriorityBadge, NiceSelect, SvgDonut } from '../components/UiBits';
import { showToast, openConfirm } from '../components/AppDialog';

function CustomReportCard({ report, onDelete }) {
  const rows = report.result?.rows || [];
  const maxVal = Math.max(1, ...rows.map((r) => Number(r.value || 0)));
  const unit = report.metric === 'sla_rate' ? '%' : report.metric === 'avg_hours' ? 'h' : report.metric === 'csat' ? '★' : '';

  return (
    <div className="panel p-4 space-y-3 flex flex-col">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-slate-900">{report.name}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            {report.description || `${report.data_source} · 近 ${report.date_range_days} 天 · 共 ${report.result?.total ?? 0} 条`}
          </div>
        </div>
        {onDelete && (
          <button onClick={() => onDelete(report.id)} className="p-1 text-slate-400 hover:text-rose-600 rounded" title="删除自定义报表">
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {rows.length === 0 ? (
        <div className="p-6 text-center text-xs text-slate-400">暂无统计数据</div>
      ) : report.chart_type === 'table' ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] text-slate-500">
                <th className="py-1.5">统计维度</th>
                <th className="py-1.5 text-right">总量</th>
                <th className="py-1.5 text-right">已完成</th>
                <th className="py-1.5 text-right">违约</th>
                <th className="py-1.5 text-right">SLA 达成率</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.label}>
                  <td className="py-2 font-medium text-slate-800">{r.label}</td>
                  <td className="py-2 text-right font-mono">{r.count}</td>
                  <td className="py-2 text-right font-mono">{r.resolved}</td>
                  <td className={`py-2 text-right font-mono ${r.breached > 0 ? 'text-rose-600 font-semibold' : ''}`}>{r.breached}</td>
                  <td className="py-2 text-right font-mono font-semibold text-emerald-700">{r.slaRate}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : report.chart_type === 'donut' ? (
        <div className="flex items-center gap-6 py-2">
          <SvgDonut
            percent={report.metric === 'sla_rate' ? (rows[0]?.slaRate ?? 100) : Math.round(((rows[0]?.value || 0) / Math.max(1, report.result?.total || 1)) * 100)}
            color="#2563eb"
            label={rows[0]?.label?.slice(0, 6) || 'Top1'}
          />
          <div className="flex-1 space-y-1.5 text-xs">
            {rows.slice(0, 5).map((r) => (
              <div key={r.label} className="flex justify-between">
                <span className="text-slate-600 truncate max-w-[140px]">{r.label}</span>
                <span className="font-mono font-semibold text-slate-800">{r.value}{unit}</span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {rows.slice(0, 8).map((r) => (
            <div key={r.label} className="space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-700 font-medium truncate max-w-[200px]">{r.label}</span>
                <span className="font-mono text-slate-600">{r.value}{unit}</span>
              </div>
              <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                <div className="h-full bg-brand rounded-full" style={{ width: `${Math.round((Number(r.value || 0) / maxVal) * 100)}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function ReportsPage() {
  const [data, setData] = useState(null);
  const [rangeDays, setRangeDays] = useState(30);
  const [customReports, setCustomReports] = useState([]);
  const [showBuilder, setShowBuilder] = useState(false);

  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [draft, setDraft] = useState({
    name: '',
    description: '',
    visibility: 'shared',
    data_source: 'incidents',
    group_by: 'support_group_name',
    metric: 'count',
    chart_type: 'bar',
    date_range_days: 30,
  });
  const [preview, setPreview] = useState(null);

  async function load(days = rangeDays) {
    const [ov, cus] = await Promise.all([
      apiFetch(`/api/admin/reports/overview?days=${days}`),
      apiFetch('/api/reports/custom').catch(() => ({ reports: [] })),
    ]);
    setData(ov);
    setCustomReports(cus.reports || []);
  }

  useEffect(() => {
    load(rangeDays);
  }, [rangeDays]);

  async function runPreview(cfg = draft) {
    const res = await apiFetch('/api/reports/run', { method: 'POST', body: cfg });
    setPreview(res);
  }

  async function handleAiDraft(e) {
    e.preventDefault();
    if (!aiPrompt.trim() || aiLoading) return;
    setAiLoading(true);
    try {
      const res = await apiFetch('/api/reports/ai-draft', { method: 'POST', body: { prompt: aiPrompt.trim() } });
      setDraft((prev) => ({ ...prev, ...(res.draft || {}) }));
      setPreview(res.preview || null);
    } finally {
      setAiLoading(false);
    }
  }

  async function saveCustomReport() {
    if (!draft.name.trim()) {
      showToast('请填写报表名称', 'error');
      return;
    }
    await apiFetch('/api/reports/custom', { method: 'POST', body: draft });
    setShowBuilder(false);
    setAiPrompt('');
    setPreview(null);
    showToast('自定义报表已保存到看板', 'success');
    load();
  }

  async function deleteCustomReport(id) {
    const ok = await openConfirm({ title: '删除自定义报表', message: '确定删除此自定义报表吗？', confirmText: '删除', danger: true });
    if (!ok) return;
    await apiFetch(`/api/reports/custom/${id}`, { method: 'DELETE' });
    showToast('已删除报表', 'info');
    load();
  }

  if (!data) return <div className="p-8 text-xs text-slate-500">正在加载运维运营报表...</div>;
  const kpi = data.kpi || {};
  const qs = new URLSearchParams({ token: getToken() });
  if (getSandboxSessionId()) qs.set('sandboxSession', getSandboxSessionId());

  return (
    <div className="w-full space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-brand" /> 运维分析报表
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">支持内置 SLA 绩效视图与 AI 一句话自定义多维报表看板</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Time Range Switcher */}
          <div className="flex items-center bg-slate-100 p-0.5 rounded-md text-xs">
            {[
              { d: 7, label: '近 7 天' },
              { d: 30, label: '近 30 天' },
              { d: 90, label: '近 90 天' },
              { d: 0, label: '全部历史' },
            ].map((opt) => (
              <button
                key={opt.d}
                onClick={() => setRangeDays(opt.d)}
                className={`px-2.5 py-1 rounded font-medium transition ${
                  rangeDays === opt.d ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            onClick={() => { setShowBuilder(true); runPreview(draft); }}
            className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white hover:border-brand hover:text-brand flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> 新增自定义报表
          </button>
          <a href={`/api/admin/reports/export.csv?${qs.toString()}`} className="px-3.5 py-1.5 text-xs font-medium rounded-md btn-brand flex items-center gap-1.5">
            <Download className="w-3.5 h-3.5" /> 导出 CSV
          </a>
        </div>
      </div>

      {/* Unified KPI Strip (Accurate SLA Color Semantics: >=90% green, 75-89% amber, <75% rose!) */}
      <div className="panel grid grid-cols-2 lg:grid-cols-6 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        {[
          { label: '事件总数', value: kpi.totalIncidents },
          { label: '已解决/关闭', value: kpi.resolvedIncidents },
          {
            label: 'SLA 达成率',
            value: `${kpi.slaComplianceRate}%`,
            toneCls:
              Number(kpi.slaComplianceRate) >= 90
                ? 'text-emerald-600'
                : Number(kpi.slaComplianceRate) >= 75
                  ? 'text-amber-600'
                  : 'text-rose-600',
          },
          { label: '平均解决耗时', value: `${kpi.avgResolutionHours}h` },
          { label: '服务请求总数', value: kpi.totalRequests },
          { label: '已交付请求', value: kpi.fulfilledRequests },
        ].map((c) => (
          <div key={c.label} className="p-4">
            <div className="text-[11px] text-slate-500">{c.label}</div>
            <div className={`text-2xl font-bold mt-1 tabular-nums ${c.toneCls || 'text-slate-900'}`}>{c.value}</div>
          </div>
        ))}
      </div>

      {/* Custom Saved Reports Grid */}
      {customReports.length > 0 && (
        <div className="space-y-2.5">
          <div className="text-xs font-semibold text-slate-700">自定义报表看板 ({customReports.length})</div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {customReports.map((r) => (
              <CustomReportCard key={r.id} report={r} onDelete={deleteCustomReport} />
            ))}
          </div>
        </div>
      )}

      {/* Built-in Operational Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="panel p-4 space-y-3">
          <div className="text-xs font-semibold text-slate-800">按优先级 SLA 违约分布</div>
          <div className="space-y-2">
            {(data.priorityBreakdown || []).map((row) => (
              <div key={row.priority} className="flex items-center justify-between p-2.5 rounded-md bg-slate-50 text-xs">
                <PriorityBadge priority={row.priority} showFull />
                <div className="flex items-center gap-4 tabular-nums">
                  <span className="text-slate-600">总计 <strong>{row.total}</strong></span>
                  <span className={row.breached > 0 ? 'text-rose-600 font-semibold' : 'text-emerald-600'}>违约 {row.breached}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="panel p-4 space-y-3">
          <div className="text-xs font-semibold text-slate-800">热门服务目录申请排行</div>
          <div className="space-y-2.5">
            {(data.byOffering || []).map((row) => {
              const max = Math.max(1, ...(data.byOffering || []).map((x) => x.count));
              return (
                <div key={row.name} className="space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-700 font-medium">{row.name}</span>
                    <span className="font-mono text-slate-500">{row.count} 单</span>
                  </div>
                  <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div className="h-full bg-brand rounded-full" style={{ width: `${Math.round((row.count / max) * 100)}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Custom Report Builder Modal */}
      {showBuilder && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[90vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">新增自定义报表</h3>
              <button onClick={() => setShowBuilder(false)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <form onSubmit={handleAiDraft} className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                <div className="text-xs font-semibold text-indigo-700 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" /> AI 一句话生成报表配置
                </div>
                <div className="flex gap-2">
                  <input
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    placeholder="例如：统计近 30 天各支持组的事件数量与 SLA 达成率，用表格展示"
                    className="flex-1 px-3 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
                  />
                  <button type="submit" disabled={aiLoading} className="px-3.5 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 shrink-0">
                    {aiLoading ? '生成中...' : 'AI 生成'}
                  </button>
                </div>
              </form>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">报表名称 *</label>
                  <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="输入报表标题" className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md" />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">数据源</label>
                  <NiceSelect
                    value={draft.data_source}
                    onChange={(v) => { const next = { ...draft, data_source: v }; setDraft(next); runPreview(next); }}
                    placeholder=""
                    options={[
                      { value: 'incidents', label: '事件管理 (Incidents)' },
                      { value: 'service_requests', label: '服务请求 (Service Requests)' },
                      { value: 'tasks', label: '运维任务 (Tasks)' },
                      { value: 'approvals', label: '审批记录 (Approvals)' },
                    ]}
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">统计维度 (Group By)</label>
                  <NiceSelect
                    value={draft.group_by}
                    onChange={(v) => { const next = { ...draft, group_by: v }; setDraft(next); runPreview(next); }}
                    placeholder=""
                    options={[
                      { value: 'support_group_name', label: '支持组' },
                      { value: 'priority', label: '优先级' },
                      { value: 'status', label: '状态' },
                      { value: 'category_name', label: '事件分类' },
                      { value: 'assignee_name', label: '处理人' },
                      { value: 'offering_name', label: '服务目录项' },
                      { value: 'approver_name', label: '审批人' },
                      { value: 'created_date', label: '按日期趋势' },
                      { value: 'custom_fields.affected_system', label: '扩展字段：受影响业务系统' },
                    ]}
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">统计指标</label>
                  <NiceSelect
                    value={draft.metric}
                    onChange={(v) => { const next = { ...draft, metric: v }; setDraft(next); runPreview(next); }}
                    placeholder=""
                    options={[
                      { value: 'count', label: '工单/记录数量' },
                      { value: 'sla_rate', label: 'SLA 达成率 (%)' },
                      { value: 'breached', label: 'SLA 违约数' },
                      { value: 'avg_hours', label: '平均耗时 (小时)' },
                      { value: 'csat', label: '平均满意度 (CSAT)' },
                    ]}
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">图表展示形态</label>
                  <NiceSelect
                    value={draft.chart_type}
                    onChange={(v) => setDraft({ ...draft, chart_type: v })}
                    placeholder=""
                    options={[
                      { value: 'bar', label: '横向柱状图' },
                      { value: 'table', label: '交叉明细对比表' },
                      { value: 'donut', label: '环形占比图' },
                    ]}
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">统计时间范围</label>
                  <NiceSelect
                    value={String(draft.date_range_days)}
                    onChange={(v) => { const next = { ...draft, date_range_days: Number(v) }; setDraft(next); runPreview(next); }}
                    placeholder=""
                    options={[
                      { value: '7', label: '近 7 天' },
                      { value: '30', label: '近 30 天' },
                      { value: '90', label: '近 90 天' },
                      { value: '0', label: '全部历史' },
                    ]}
                  />
                </div>
              </div>

              {preview && (
                <div className="pt-2 border-t border-slate-100">
                  <div className="text-[11px] text-slate-400 mb-2">实时数据预览</div>
                  <CustomReportCard report={{ ...draft, name: draft.name || '报表实时预览', result: preview }} />
                </div>
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2 bg-slate-50/70">
              <button onClick={() => setShowBuilder(false)} className="px-3 py-1.5 text-xs text-slate-600 rounded-md hover:bg-slate-200/70">取消</button>
              <button onClick={saveCustomReport} className="px-4 py-1.5 text-xs font-semibold rounded-md btn-brand">保存至报表看板</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
