import React, { useEffect, useState } from 'react';
import {
  RefreshCw,
  CheckCircle2,
  XCircle,
  ArrowRight,
  AlertTriangle,
  UserPlus,
} from 'lucide-react';
import { apiFetch } from '../api';
import { showToast, openPrompt } from '../components/AppDialog';
import {
  StatusBadge,
  PriorityBadge,
  PRIORITY_META,
  SlaBadge,
  AvatarChip,
  SvgDonut,
  formatDateTime,
  WidgetSlot,
} from '../components/UiBits';

export default function DashboardPage({ user, widgets, onNavigate }) {
  const [data, setData] = useState(null);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activeQueue, setActiveQueue] = useState(null);

  async function load() {
    setLoading(true);
    try {
      const [dash, rep] = await Promise.all([
        apiFetch('/api/dashboard/console'),
        apiFetch('/api/admin/reports/overview').catch(() => null),
      ]);
      setData(dash);
      setReport(rep);
      setActiveQueue((cur) => {
        if (cur) return cur;
        const q = dash?.queues || {};
        if ((q.myIncidents || []).length > 0) return 'myIncidents';
        if ((q.slaAlerts || []).length > 0) return 'slaAlerts';
        if ((q.groupUnassigned || []).length > 0) return 'groupUnassigned';
        if ((q.openRequests || []).length > 0) return 'openRequests';
        return 'myIncidents';
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function quickClaimIncident(incId, e) {
    e.stopPropagation();
    await apiFetch(`/api/incidents/${incId}`, { method: 'PATCH', body: { assignee_id: user.id } });
    load();
  }

  async function quickApprove(approvalId, action) {
    let comment = '同意办理';
    if (action === 'reject') {
      const val = await openPrompt({ title: '驳回服务请求', placeholder: '请输入驳回理由...', confirmText: '确认驳回', required: true });
      if (val === null) return;
      comment = val;
    }
    await apiFetch(`/api/approvals/${approvalId}/decide`, { method: 'POST', body: { action, comment } });
    showToast(action === 'approve' ? '已同意该审批' : '已驳回该审批', 'success');
    load();
  }

  if (loading && !data) {
    return <div className="p-6 text-xs text-slate-500">正在加载运维概览...</div>;
  }

  const stats = data?.stats || {};
  const queues = data?.queues || {};
  const slaRate = report?.kpi?.slaComplianceRate ?? 100;

  const queueTabs = [
    { id: 'slaAlerts', label: '组内超期/预警', count: (queues.slaAlerts || []).length, danger: true },
    { id: 'groupUnassigned', label: '本组未认领', count: (queues.groupUnassigned || []).length },
    { id: 'myIncidents', label: '指派给我', count: (queues.myIncidents || []).length },
    { id: 'openRequests', label: '活跃请求', count: (queues.openRequests || []).length },
    { id: 'myTasks', label: '履行任务', count: (queues.myTasks || []).length },
  ];

  const currentQueueKey = activeQueue || 'slaAlerts';
  const currentList = queues[currentQueueKey] || [];

  return (
    <div className="w-full space-y-4">
      {/* Compact Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-base font-semibold text-slate-900">服务台运营指挥中心</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {user?.full_name} · {user?.department_name || 'IT 运维部'} · 实时监控工单队列与 SLA 履约状态
          </p>
        </div>
        <button
          onClick={load}
          className="px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-50 flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" /> 刷新数据
        </button>
      </div>

      {/* Dynamic Banner Slot */}
      <WidgetSlot widgets={widgets} name="ConsoleDashboardBanner" props={{ stats, user }} />

      {/* Unified Hairline-Divided Executive Metric Band */}
      <div className="panel grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        {[
          {
            label: '活跃事件总量',
            value: stats.activeIncidents ?? 0,
            meta: `其中 P1/P2 高优 ${stats.p1p2Active ?? 0} 条`,
            accent: 'border-l-blue-600',
            onClick: () => onNavigate('incidents'),
          },
          {
            label: 'SLA 超期 / 预警',
            value: `${stats.slaBreachedCount ?? 0} / ${stats.slaAtRiskCount ?? 0}`,
            meta: (stats.slaBreachedCount || 0) > 0 ? '存在违约需立即调度' : '当前时效健康',
            danger: (stats.slaBreachedCount || 0) > 0,
            onClick: () => onNavigate('incidents'),
          },
          {
            label: '本组未认领',
            value: stats.groupUnassignedCount ?? 0,
            meta: `指派给我 ${stats.myIncidentsCount ?? 0} 条`,
            onClick: () => setActiveQueue('groupUnassigned'),
          },
          {
            label: '进行中服务请求',
            value: stats.openRequestsCount ?? 0,
            meta: `待我审批 ${stats.pendingApprovalsCount ?? 0} 条`,
            onClick: () => onNavigate('requests'),
          },
          {
            label: '平均解决耗时 / CSAT',
            value: `${report?.kpi?.avgResolutionHours ?? 0}h`,
            meta: `满意度 ${stats.csatAvg ?? '5.0'} / 5.0（${stats.csatCount ?? 0} 评）`,
            onClick: () => onNavigate('reports'),
          },
        ].map((m) => (
          <button
            key={m.label}
            onClick={m.onClick}
            className="p-4 text-left hover:bg-slate-50/80 transition flex flex-col justify-between"
          >
            <span className="text-[11px] font-medium text-slate-500">{m.label}</span>
            <div className={`text-2xl font-bold tabular-nums mt-1.5 ${m.danger ? 'text-rose-600' : 'text-slate-900'}`}>
              {m.value}
            </div>
            <span className="text-[11px] text-slate-400 mt-1">{m.meta}</span>
          </button>
        ))}
      </div>

      {/* Main Split: Left Work Queue + Right SLA & Approvals Sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left 8 Cols: Operational Queue + Analytics Strip */}
        <div className="lg:col-span-8 space-y-4">
          {/* Operational Queue Table */}
          <div className="panel overflow-hidden">
            <div className="px-4 pt-2.5 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {queueTabs.map((t) => {
                  const active = currentQueueKey === t.id;
                  return (
                    <button
                      key={t.id}
                      onClick={() => setActiveQueue(t.id)}
                      className={`px-3 py-2 text-xs font-medium border-b-2 transition flex items-center gap-1.5 whitespace-nowrap ${
                        active ? 'border-brand text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      {t.label}
                      <span className={`text-[10px] px-1.5 py-0.5 rounded tabular-nums ${t.danger && t.count > 0 ? 'bg-rose-100 text-rose-700 font-semibold' : active ? 'bg-blue-50 text-brand font-semibold' : 'bg-slate-100 text-slate-500'}`}>
                        {t.count}
                      </span>
                    </button>
                  );
                })}
              </div>
              <button
                onClick={() => onNavigate(activeQueue === 'openRequests' ? 'requests' : activeQueue === 'myTasks' ? 'tasks' : 'incidents')}
                className="text-[11px] font-medium text-slate-500 hover:text-brand flex items-center gap-0.5 pb-1"
              >
                全部列表 <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            {currentList.length === 0 ? (
              <div className="p-12 text-center text-xs text-slate-400">当前队列已清空，暂无待办工单</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50/80 border-b border-slate-200 text-[11px] font-medium text-slate-500">
                      <th className="py-2 pl-4 pr-2 w-36 whitespace-nowrap">单号</th>
                      <th className="py-2 px-2">摘要</th>
                      <th className="py-2 px-2 w-24">状态</th>
                      <th className="py-2 px-2 w-28">处理人 / 支持组</th>
                      <th className="py-2 pl-2 pr-4 w-32 text-right">时效 / 操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {currentList.map((item) => {
                      if (activeQueue === 'openRequests') {
                        return (
                          <tr
                            key={item.id}
                            onClick={() => onNavigate('request-detail', { id: item.id, ticketNo: item.ticket_no })}
                            className="hover:bg-slate-50 cursor-pointer"
                          >
                            <td className="py-2.5 pl-4 pr-2 font-mono font-semibold text-brand">{item.ticket_no}</td>
                            <td className="py-2.5 px-2">
                              <div className="font-medium text-slate-800 truncate max-w-sm">{item.title}</div>
                              <div className="text-[11px] text-slate-400">{item.offering_name} · 申请人 {item.requester_name}</div>
                            </td>
                            <td className="py-2.5 px-2"><StatusBadge status={item.status} type="request" /></td>
                            <td className="py-2.5 px-2 text-slate-600">{item.support_group_name || '-'}</td>
                            <td className="py-2.5 pl-2 pr-4 text-right text-slate-400 tabular-nums">{formatDateTime(item.created_at)}</td>
                          </tr>
                        );
                      }
                      if (activeQueue === 'myTasks') {
                        return (
                          <tr
                            key={item.id}
                            onClick={() => onNavigate(item.parent_type === 'service_request' ? 'request-detail' : 'tasks', { id: item.parent_id })}
                            className="hover:bg-slate-50 cursor-pointer"
                          >
                            <td className="py-2.5 pl-4 pr-2 font-mono font-medium text-slate-700">{item.task_no}</td>
                            <td className="py-2.5 px-2 font-medium text-slate-800 truncate max-w-sm">{item.title}</td>
                            <td className="py-2.5 px-2"><StatusBadge status={item.status} type="task" /></td>
                            <td className="py-2.5 px-2"><AvatarChip name={item.assignee_name} /></td>
                            <td className="py-2.5 pl-2 pr-4 text-right text-slate-400 tabular-nums">{formatDateTime(item.created_at)}</td>
                          </tr>
                        );
                      }
                      const prioMeta = PRIORITY_META[item.priority] || PRIORITY_META.P3;
                      return (
                        <tr
                          key={item.id}
                          onClick={() => onNavigate('incident-detail', { id: item.id, ticketNo: item.ticket_no })}
                          className="hover:bg-slate-50 cursor-pointer group"
                        >
                          <td className="py-2.5 pl-4 pr-2 relative whitespace-nowrap">
                            <span className={`absolute left-0 top-1 bottom-1 w-[3px] rounded-r ${prioMeta.bar}`} />
                            <div className="flex items-center gap-1.5 whitespace-nowrap">
                              <span className="font-mono font-semibold text-brand whitespace-nowrap">{item.ticket_no}</span>
                              <PriorityBadge priority={item.priority} />
                            </div>
                          </td>
                          <td className="py-2.5 px-2">
                            <div className="font-medium text-slate-800 truncate max-w-sm">{item.title}</div>
                            <div className="text-[11px] text-slate-400">{item.category_name || '未分类'} · {item.requester_name}</div>
                          </td>
                          <td className="py-2.5 px-2"><StatusBadge status={item.status} /></td>
                          <td className="py-2.5 px-2">
                            {item.assignee_name ? (
                              <AvatarChip name={item.assignee_name} />
                            ) : (
                              <span className="text-[11px] text-slate-500">{item.support_group_name || '未分派'}</span>
                            )}
                          </td>
                          <td className="py-2.5 pl-2 pr-4 text-right">
                            {!item.assignee_id ? (
                              <button
                                onClick={(e) => quickClaimIncident(item.id, e)}
                                className="px-2 py-1 text-[11px] font-medium rounded border border-slate-200 bg-white hover:border-brand hover:text-brand inline-flex items-center gap-1"
                              >
                                <UserPlus className="w-3 h-3" /> 认领
                              </button>
                            ) : (
                              <SlaBadge sla={item.slaState} showBar />
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Operational Distribution Breakdown */}
          <div className="panel p-4 grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <div className="text-xs font-semibold text-slate-700 mb-3">未关闭事件状态分布</div>
              <div className="space-y-2.5">
                {(data?.statusDist || []).map((item) => {
                  const total = Math.max(1, (data?.statusDist || []).reduce((a, b) => a + b.count, 0));
                  const pct = Math.round((item.count / total) * 100);
                  return (
                    <div key={item.status} className="flex items-center gap-3 text-xs">
                      <div className="w-20 shrink-0"><StatusBadge status={item.status} /></div>
                      <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div className="h-full bg-slate-700 rounded-full" style={{ width: `${pct}%` }} />
                      </div>
                      <div className="w-8 text-right font-mono text-[11px] font-semibold text-slate-700 tabular-nums">{item.count}</div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold text-slate-700 mb-3">活跃事件优先级结构</div>
              <div className="space-y-2.5">
                {(data?.priorityDist || []).map((item) => {
                  const total = Math.max(1, (data?.priorityDist || []).reduce((a, b) => a + b.count, 0));
                  const pct = Math.round((item.count / total) * 100);
                  const meta = PRIORITY_META[item.priority] || PRIORITY_META.P3;
                  return (
                    <div key={item.priority} className="flex items-center gap-3 text-xs">
                      <div className="w-16 shrink-0"><PriorityBadge priority={item.priority} showFull /></div>
                      <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div className={`h-full rounded-full ${meta.bar}`} style={{ width: `${pct}%` }} />
                      </div>
                      <div className="w-14 text-right font-mono text-[11px] text-slate-600 tabular-nums">
                        {item.count} ({pct}%)
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Right 4 Cols: SLA Compliance Donut + SLA Risk Watchlist + Pending Approvals */}
        <div className="lg:col-span-4 space-y-4">
          {/* SLA Compliance Health Card */}
          <div className="panel p-4 flex items-center gap-5">
            <SvgDonut
              percent={slaRate}
              color={slaRate >= 90 ? '#10b981' : slaRate >= 75 ? '#f59e0b' : '#e11d48'}
              label="SLA 达成率"
            />
            <div className="space-y-1.5 text-xs flex-1">
              <div className="font-semibold text-slate-800">服务级别健康度</div>
              <div className="flex justify-between text-slate-500">
                <span>已超期事件</span>
                <span className="font-mono font-semibold text-rose-600 tabular-nums">{stats.slaBreachedCount ?? 0}</span>
              </div>
              <div className="flex justify-between text-slate-500">
                <span>预警窗口内</span>
                <span className="font-mono font-semibold text-amber-600 tabular-nums">{stats.slaAtRiskCount ?? 0}</span>
              </div>
              <div className="flex justify-between text-slate-500">
                <span>累计解决事件</span>
                <span className="font-mono font-semibold text-slate-800 tabular-nums">{report?.kpi?.resolvedIncidents ?? 0}</span>
              </div>
            </div>
          </div>

          {/* SLA Watchlist */}
          <div className="panel overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-rose-600" /> SLA 风险监控
              </span>
              <span className="text-[11px] font-mono text-slate-400">{(queues.slaAlerts || []).length} 条</span>
            </div>
            <div className="divide-y divide-slate-100">
              {(queues.slaAlerts || []).length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">当前无 SLA 预警或违约工单</div>
              ) : (
                queues.slaAlerts.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => onNavigate('incident-detail', { id: item.id, ticketNo: item.ticket_no })}
                    className="w-full px-4 py-2.5 text-left hover:bg-slate-50 transition space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-semibold text-brand">{item.ticket_no}</span>
                      <SlaBadge sla={item.slaState} />
                    </div>
                    <div className="text-xs font-medium text-slate-800 truncate">{item.title}</div>
                    <div className="text-[11px] text-slate-400">{item.support_group_name} · {item.assignee_name || '未认领'}</div>
                  </button>
                ))
              )}
            </div>
          </div>

          {/* Inline Pending Approvals */}
          <div className="panel overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">待我审批</span>
              <span className="text-[11px] font-mono text-slate-400">{(queues.myApprovals || []).length} 条</span>
            </div>
            <div className="divide-y divide-slate-100">
              {(queues.myApprovals || []).length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">暂无待处理审批</div>
              ) : (
                queues.myApprovals.map((a) => (
                  <div key={a.approval_id} className="p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <button
                        onClick={() => onNavigate('request-detail', { id: a.id, ticketNo: a.ticket_no })}
                        className="font-mono text-[11px] font-semibold text-brand hover:underline"
                      >
                        {a.ticket_no}
                      </button>
                      <span className="text-[10px] text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded">{a.step_name}</span>
                    </div>
                    <div className="text-xs font-medium text-slate-800">{a.title}</div>
                    <div className="text-[11px] text-slate-400">申请人：{a.requester_name}</div>
                    <div className="flex gap-2 pt-1">
                      <button
                        onClick={() => quickApprove(a.approval_id, 'approve')}
                        className="flex-1 py-1 text-[11px] font-medium rounded bg-emerald-600 text-white hover:bg-emerald-700 flex items-center justify-center gap-1"
                      >
                        <CheckCircle2 className="w-3 h-3" /> 同意
                      </button>
                      <button
                        onClick={() => quickApprove(a.approval_id, 'reject')}
                        className="px-3 py-1 text-[11px] font-medium rounded border border-slate-200 text-slate-600 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 flex items-center gap-1"
                      >
                        <XCircle className="w-3 h-3" /> 驳回
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
