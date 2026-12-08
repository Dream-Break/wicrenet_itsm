import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Lock,
  Play,
  Send,
  GitBranch,
  CheckSquare,
  Globe,
  Clock,
  Copy,
  User,
  Check,
  ArrowRight,
} from 'lucide-react';
import { apiFetch } from '../api';
import { StatusBadge, SlaBadge, formatDateTime } from '../components/UiBits';
import { showToast, openPrompt } from '../components/AppDialog';

const REQUEST_STEPS = [
  { key: 'submitted', label: '已提交' },
  { key: 'pending_approval', label: '审批中' },
  { key: 'in_fulfillment', label: '履行办理' },
  { key: 'fulfilled', label: '已交付' },
  { key: 'closed', label: '已关闭' },
];

export default function RequestDetailPage({ requestId, user, onLoaded }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [subTab, setSubTab] = useState('details'); // details | tasks | approvals
  const [logContent, setLogContent] = useState('');
  const [logPublic, setLogPublic] = useState(true);
  const [logFilter, setLogFilter] = useState('all');
  const [decisionComment, setDecisionComment] = useState('');
  const [copied, setCopied] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const res = await apiFetch(`/api/requests/${requestId}`);
      setData(res);
      if (onLoaded && res.request) onLoaded(res.request);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [requestId]);

  if (loading && !data) return <div className="p-8 text-xs text-slate-500">正在加载服务请求...</div>;
  if (!data?.request) return <div className="p-8 text-xs text-rose-600">服务请求不存在</div>;

  const req = data.request;
  const approvals = data.approvals || [];
  const tasks = data.tasks || [];
  const workLogs = data.workLogs || [];
  const myPendingApproval = approvals.find(
    (a) => a.status === 'pending' && (Number(a.approver_id) === Number(user?.id) || user?.role_code === 'admin')
  );

  async function handleDecide(approvalId, action) {
    try {
      await apiFetch(`/api/approvals/${approvalId}/decide`, {
        method: 'POST',
        body: { action, comment: decisionComment || (action === 'approve' ? '同意办理' : '') },
      });
      setDecisionComment('');
      showToast(action === 'approve' ? '审批已通过' : '已驳回申请', 'success');
      load();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function updateTask(taskId, payload) {
    try {
      await apiFetch(`/api/tasks/${taskId}`, { method: 'PATCH', body: payload });
      showToast('任务状态已更新', 'success');
      load();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function handleDirectFulfill() {
    const notes = await openPrompt({
      title: '完成并交付服务请求',
      message: '请填写本次服务请求的交付说明：',
      defaultValue: '已按申请内容办理完成并生效。',
      confirmText: '确认交付',
      required: true,
    });
    if (notes === null) return;
    await apiFetch(`/api/requests/${req.id}/fulfill`, { method: 'POST', body: { notes } });
    showToast('已标记为交付完成', 'success');
    load();
  }

  async function handleAddLog(e) {
    e.preventDefault();
    if (!logContent.trim()) return;
    await apiFetch(`/api/requests/${req.id}/logs`, {
      method: 'POST',
      body: { content: logContent, is_public: logPublic },
    });
    setLogContent('');
    load();
  }

  function copyTicketNo() {
    navigator.clipboard?.writeText(req.ticket_no);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  }

  const stagesMap = new Map();
  for (const t of tasks) {
    const seq = Number(t.seq_order || 1);
    if (!stagesMap.has(seq)) stagesMap.set(seq, []);
    stagesMap.get(seq).push(t);
  }
  const stages = [...stagesMap.entries()].sort((a, b) => a[0] - b[0]);
  const currentStepIdx = REQUEST_STEPS.findIndex((s) => s.key === req.status);
  const activeTask = tasks.find((t) => t.status === 'open' || t.status === 'in_progress');

  const filteredLogs = workLogs.filter((lg) => {
    if (logFilter === 'public') return lg.log_type === 'public_comment';
    if (logFilter === 'internal') return lg.log_type === 'internal_note';
    if (logFilter === 'system') return lg.log_type === 'system_event' || lg.log_type === 'status_change';
    return true;
  });

  return (
    <div className="h-full flex flex-col min-h-0 bg-[#f4f6f9]">
      {/* Compact Record Header + Inline Lifecycle & SLA Ribbon */}
      <div className="bg-white border-b border-slate-200 px-5 py-3 shrink-0 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={copyTicketNo}
              className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-800 hover:text-brand inline-flex items-center gap-1 shrink-0"
            >
              {req.ticket_no}
              <Copy className="w-3 h-3 text-slate-400" />
              {copied && <span className="text-[10px] font-sans text-emerald-600">已复制</span>}
            </button>
            <StatusBadge status={req.status} type="request" />
            <span className="text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">{req.offering_name}</span>
            <h1 className="text-[15px] font-semibold text-slate-900 truncate">{req.title}</h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {req.status === 'in_fulfillment' && activeTask && (
              <button
                onClick={async () => {
                  const notes = await openPrompt({
                    title: `完成当前履行任务`,
                    message: `任务：${activeTask.title}（${activeTask.task_no}）`,
                    defaultValue: '已按申请内容办理完成并生效',
                    confirmText: '确认完成',
                  });
                  if (notes === null) return;
                  updateTask(activeTask.id, { status: 'completed', completion_notes: notes });
                }}
                className="px-3 py-1.5 text-xs font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-700 flex items-center gap-1"
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> 完成当前任务：{activeTask.title.slice(0, 12)}
              </button>
            )}
            {req.status === 'in_fulfillment' && tasks.length === 0 && (
              <button onClick={handleDirectFulfill} className="px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-700 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> 标记已交付
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-100 text-xs">
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {REQUEST_STEPS.map((step, idx) => {
              const isCurrent = step.key === req.status;
              const isDone = currentStepIdx > idx && req.status !== 'rejected' && req.status !== 'cancelled';
              return (
                <React.Fragment key={step.key}>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium whitespace-nowrap ${
                      isCurrent ? 'bg-brand text-white' : isDone ? 'text-emerald-700 bg-emerald-50' : 'text-slate-400'
                    }`}
                  >
                    {isDone && <Check className="w-3 h-3" />}
                    {step.label}
                  </span>
                  {idx < REQUEST_STEPS.length - 1 && <span className="text-slate-300">›</span>}
                </React.Fragment>
              );
            })}
          </div>
          <div className="flex items-center gap-1.5 text-[11px]">
            <Clock className="w-3.5 h-3.5 text-slate-400" />
            <span className="text-slate-400">交付 SLA:</span>
            <SlaBadge sla={req.slaState} />
          </div>
        </div>
      </div>

      {/* Clean 2-Zone Layout (Identical ergonomics to IncidentDetailPage!) */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* LEFT MAIN ZONE: Sub-Tabbed Request Sheet */}
        <div className="flex-1 min-w-0 flex flex-col min-h-0 bg-white lg:border-r border-slate-200">
          <div className="px-5 border-b border-slate-200 flex items-center gap-1 bg-slate-50/60 shrink-0">
            {[
              { id: 'details', label: '申请详情' },
              ...(data.workflowInstance ? [{ id: 'workflow', label: `DAG 流程进度 (${data.workflowInstance.instance_no})` }] : []),
              { id: 'tasks', label: `履行任务 (${tasks.length})` },
              { id: 'approvals', label: `审批链路 (${approvals.length})` },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setSubTab(t.id)}
                className={`px-3.5 py-2.5 text-xs font-medium border-b-2 transition ${
                  subTab === t.id ? 'border-brand text-slate-900 bg-white' : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {/* Inline Pending Approval Banner (visible on any sub-tab when action needed!) */}
            {myPendingApproval && (
              <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 border-l-4 border-l-amber-500 space-y-3 max-w-4xl">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold text-amber-950">待您审批 · Step {myPendingApproval.step_order}：{myPendingApproval.step_name}</div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    value={decisionComment}
                    onChange={(e) => setDecisionComment(e.target.value)}
                    placeholder="填写审批意见（驳回必填，同意可选）..."
                    className="flex-1 min-w-[200px] px-3 py-1.5 text-xs border border-amber-300 rounded-md bg-white focus:outline-none focus:border-amber-500"
                  />
                  <button onClick={() => handleDecide(myPendingApproval.id, 'reject')} className="px-3 py-1.5 text-xs font-medium rounded-md border border-rose-200 bg-white text-rose-700 hover:bg-rose-50 flex items-center gap-1">
                    <XCircle className="w-3.5 h-3.5" /> 驳回
                  </button>
                  <button onClick={() => handleDecide(myPendingApproval.id, 'approve')} className="px-4 py-1.5 text-xs font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-700 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> 同意通过
                  </button>
                </div>
              </div>
            )}

            {/* Live DAG Workflow Engine Ribbon (Always visible when driven by DAG!) */}
            {data.workflowInstance && subTab === 'details' && (
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/90 space-y-2.5 max-w-4xl">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                    <GitBranch className="w-3.5 h-3.5 text-brand" />
                    由 DAG 流程引擎实时驱动：{data.workflowInstance.wf_name}
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                      {data.workflowInstance.instance_no}
                    </span>
                  </span>
                  <button onClick={() => setSubTab('workflow')} className="text-[11px] font-medium text-brand hover:underline">
                    查看执行日志 ({(data.workflowInstance.logs || []).length}) →
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(data.workflowInstance.dag?.nodes || []).map((n, idx, arr) => {
                    const done = (data.workflowInstance.completed_node_ids || []).includes(n.id);
                    const waiting = (data.workflowInstance.current_node_ids || []).includes(n.id);
                    return (
                      <React.Fragment key={n.id}>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium border ${
                            done
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : waiting
                                ? 'bg-amber-50 border-amber-300 text-amber-900 ring-2 ring-amber-400/25'
                                : 'bg-white border-slate-200 text-slate-400'
                          }`}
                        >
                          {done && <Check className="w-3 h-3 text-emerald-600" />}
                          {waiting && <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-ping" />}
                          {n.label}
                        </span>
                        {idx < arr.length - 1 && <ArrowRight className="w-3 h-3 text-slate-300" />}
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>
            )}

            {/* SUB-TAB 1: REQUEST DETAILS */}
            {subTab === 'details' && (
              <div className="space-y-6 max-w-4xl">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-lg bg-slate-50/80 border border-slate-200/80 text-xs">
                  <div>
                    <div className="text-[11px] text-slate-400">申请人</div>
                    <div className="font-semibold text-slate-900 mt-0.5 flex items-center gap-1">
                      <User className="w-3 h-3 text-slate-400" /> {req.requester_name}
                    </div>
                    <div className="text-[11px] text-slate-500">{req.requester_department || '-'}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">服务目录项</div>
                    <div className="font-medium text-slate-800 mt-0.5">{req.offering_name}</div>
                    <div className="text-[11px] text-slate-400 font-mono">{req.offering_code}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">履行支持组</div>
                    <div className="text-slate-800 mt-0.5">{req.support_group_name || '-'}</div>
                    <div className="text-[11px] text-slate-500">负责人：{req.assignee_name || '按子任务分派'}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">提交 / 截止时间</div>
                    <div className="text-slate-700 mt-0.5 tabular-nums">{formatDateTime(req.created_at)}</div>
                    <div className="text-[11px] text-slate-500 tabular-nums">SLA：{formatDateTime(req.sla_due)}</div>
                  </div>
                </div>

                {/* Dynamic Questionnaire Answers in Clean 2-Col Grid */}
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-slate-800">申请表单内容</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {Object.entries(req.form_data || {}).map(([k, v]) => {
                      const f = (req.offering_form_schema || []).find((x) => x.key === k);
                      return (
                        <div key={k} className="p-3 rounded-lg border border-slate-200/90 bg-white">
                          <div className="text-[11px] text-slate-400">{f?.label || k}</div>
                          <div className="text-xs font-medium text-slate-800 mt-1 whitespace-pre-wrap">{String(v || '-')}</div>
                        </div>
                      );
                    })}
                    {Object.entries(req.custom_fields || {}).map(([k, v]) => (
                      <div key={k} className="p-3 rounded-lg border border-slate-200/90 bg-slate-50/50">
                        <div className="text-[11px] text-slate-400">{k}</div>
                        <div className="text-xs font-medium text-slate-800 mt-1">{String(v || '-')}</div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Inline Mini Preview of Fulfillment Tasks if active */}
                {stages.length > 0 && (
                  <div className="space-y-2.5 pt-2 border-t border-slate-100">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                        <CheckSquare className="w-3.5 h-3.5 text-brand" /> 履行任务进度 ({tasks.filter((t) => t.status === 'completed').length}/{tasks.length})
                      </span>
                      <button onClick={() => setSubTab('tasks')} className="text-xs text-brand hover:underline">展开办理 →</button>
                    </div>
                    <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                      {tasks.map((t) => (
                        <div key={t.id} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">阶段 {t.seq_order}</span>
                            <span className="font-medium text-slate-800 truncate">{t.title}</span>
                            <StatusBadge status={t.status} type="task" />
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {t.status === 'open' && (
                              <button
                                onClick={() => updateTask(t.id, { status: 'in_progress', assignee_id: user.id })}
                                className="px-2 py-1 text-[11px] font-medium rounded border border-slate-200 bg-white hover:border-brand hover:text-brand"
                              >
                                认领
                              </button>
                            )}
                            {(t.status === 'open' || t.status === 'in_progress') && (
                              <button
                                onClick={async () => {
                                  const notes = await openPrompt({
                                    title: '标记任务完成',
                                    message: `请填写任务「${t.title}」的办理说明：`,
                                    defaultValue: '已办理完成',
                                    confirmText: '确认完成',
                                  });
                                  if (notes === null) return;
                                  updateTask(t.id, { status: 'completed', completion_notes: notes });
                                }}
                                className="px-2.5 py-1 text-[11px] font-medium rounded bg-emerald-600 text-white hover:bg-emerald-700"
                              >
                                标记完成
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* SUB-TAB DAG WORKFLOW TRACE */}
            {subTab === 'workflow' && data.workflowInstance && (
              <div className="space-y-4 max-w-4xl text-xs">
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-slate-900">{data.workflowInstance.wf_name}</div>
                      <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                        实例 {data.workflowInstance.instance_no} · v{data.workflowInstance.wf_version} · 状态：{data.workflowInstance.status}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {(data.workflowInstance.dag?.nodes || []).map((n, idx, arr) => {
                      const done = (data.workflowInstance.completed_node_ids || []).includes(n.id);
                      const waiting = (data.workflowInstance.current_node_ids || []).includes(n.id);
                      return (
                        <React.Fragment key={n.id}>
                          <div
                            className={`px-3 py-2 rounded-lg border ${
                              done
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                : waiting
                                  ? 'bg-amber-50 border-amber-300 text-amber-950 font-semibold'
                                  : 'bg-white border-slate-200 text-slate-400'
                            }`}
                          >
                            <div className="text-[10px] opacity-70 uppercase">{n.type}</div>
                            <div>{n.label}</div>
                          </div>
                          {idx < arr.length - 1 && <ArrowRight className="w-3.5 h-3.5 text-slate-300" />}
                        </React.Fragment>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="font-semibold text-slate-800">DAG 节点执行日志 ({(data.workflowInstance.logs || []).length})</div>
                  <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                    {(data.workflowInstance.logs || []).map((lg) => (
                      <div key={lg.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                        <div>
                          <span className="font-semibold text-slate-800 mr-2">{lg.node_label}</span>
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{lg.node_type}</span>
                          <span className={`ml-2 text-[10px] font-semibold ${lg.status === 'completed' ? 'text-emerald-600' : lg.status === 'failed' ? 'text-rose-600' : 'text-amber-700'}`}>
                            {lg.status}
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-400">{lg.actor_name} · {formatDateTime(lg.created_at)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* SUB-TAB 2: FULFILLMENT TASKS */}
            {subTab === 'tasks' && (
              <div className="space-y-4 max-w-4xl">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">履行任务编排</span>
                  <span className="text-[11px] text-slate-400">同阶段并行执行，全部完成后自动解锁下一阶段并交付请求</span>
                </div>
                {stages.length === 0 ? (
                  <div className="p-10 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg">
                    {req.status === 'pending_approval' ? '等待审批全部通过后，系统自动拆解履行子任务' : '无拆分子任务，由支持组直接办理并点击右上角「标记已交付」即可'}
                  </div>
                ) : (
                  stages.map(([seq, stageTasks]) => (
                    <div key={seq} className="rounded-lg border border-slate-200 overflow-hidden">
                      <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-slate-700">阶段 {seq} · {stageTasks.length > 1 ? '并行任务' : '串行任务'}</span>
                        <span className="font-mono text-slate-400">{stageTasks.filter((t) => t.status === 'completed').length}/{stageTasks.length} 已完成</span>
                      </div>
                      <div className="divide-y divide-slate-100">
                        {stageTasks.map((t) => (
                          <div key={t.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                            <div className="space-y-0.5 min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-[11px] text-slate-500">{t.task_no}</span>
                                <StatusBadge status={t.status} type="task" />
                                <span className="text-xs font-semibold text-slate-900">{t.title}</span>
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {t.support_group_name || '-'} · 负责人：{t.assignee_name || '未认领'}
                                {t.completion_notes ? ` · 结论：${t.completion_notes}` : ''}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {t.status === 'blocked' && <span className="text-[11px] text-slate-400 flex items-center gap-1"><Lock className="w-3 h-3" /> 待前序完成</span>}
                              {t.status === 'open' && (
                                <button onClick={() => updateTask(t.id, { status: 'in_progress', assignee_id: user.id })} className="px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 bg-white hover:border-brand hover:text-brand flex items-center gap-1">
                                  <Play className="w-3 h-3" /> 认领
                                </button>
                              )}
                              {(t.status === 'open' || t.status === 'in_progress') && (
                                <button
                                  onClick={async () => {
                                    const notes = await openPrompt({
                                      title: '标记任务完成',
                                      message: `请填写任务「${t.title}」的办理结果说明：`,
                                      defaultValue: '已办理完成',
                                      confirmText: '确认完成',
                                    });
                                    if (notes === null) return;
                                    updateTask(t.id, { status: 'completed', completion_notes: notes });
                                  }}
                                  className="px-2.5 py-1 text-[11px] font-medium rounded bg-emerald-600 text-white hover:bg-emerald-700 flex items-center gap-1"
                                >
                                  <CheckCircle2 className="w-3 h-3" /> 标记完成
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* SUB-TAB 3: APPROVAL PIPELINE */}
            {subTab === 'approvals' && (
              <div className="space-y-4 max-w-3xl">
                <div className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                  <GitBranch className="w-3.5 h-3.5 text-brand" /> 多级审批链路 ({approvals.length})
                </div>
                {approvals.length === 0 ? (
                  <div className="p-10 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg">该服务目录项配置为免审批</div>
                ) : (
                  <div className="relative pl-6 space-y-3 before:content-[''] before:absolute before:left-[9px] before:top-3 before:bottom-3 before:w-[1.5px] before:bg-slate-200">
                    {approvals.map((a) => (
                      <div key={a.id} className="relative p-3.5 rounded-lg border border-slate-200 bg-white">
                        <span
                          className={`absolute -left-6 top-4 w-3 h-3 rounded-full ring-4 ring-white ${
                            a.status === 'approved' ? 'bg-emerald-500' : a.status === 'rejected' ? 'bg-rose-500' : a.status === 'pending' ? 'bg-amber-500' : 'bg-slate-300'
                          }`}
                        />
                        <div className="flex items-center justify-between">
                          <div className="text-xs font-semibold text-slate-900">Step {a.step_order} · {a.step_name}</div>
                          <span className="text-[11px] text-slate-500">
                            {a.status === 'approved' ? '已同意' : a.status === 'rejected' ? '已驳回' : a.status === 'pending' ? '当前审批中' : a.status === 'skipped' ? '已跳过' : '待流转'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 mt-1">
                          审批人：<strong>{a.approver_name}</strong>（{a.approver_title || '-'}）{a.decided_at ? ` · 处理于 ${formatDateTime(a.decided_at)}` : ''}
                        </div>
                        {a.comment && <div className="text-xs text-slate-700 mt-2 bg-slate-50 p-2 rounded border border-slate-100">审批意见：{a.comment}</div>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT DEDICATED ACTIVITY FEED */}
        <aside className="lg:w-[400px] xl:w-[430px] flex flex-col min-h-0 bg-slate-50/70 shrink-0">
          <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex items-center justify-between shrink-0">
            <span className="text-xs font-semibold text-slate-800">沟通与流转日志 ({filteredLogs.length})</span>
            <div className="flex items-center gap-0.5 bg-slate-100 p-0.5 rounded text-[11px]">
              {[{ id: 'all', label: '全部' }, { id: 'public', label: '对外' }, { id: 'internal', label: '内部' }, { id: 'system', label: '系统' }].map((f) => (
                <button
                  key={f.id}
                  onClick={() => setLogFilter(f.id)}
                  className={`px-2 py-0.5 rounded ${logFilter === f.id ? 'bg-white text-slate-900 font-medium shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {filteredLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">暂无记录</div>
            ) : (
              filteredLogs.map((lg) => {
                const isInternal = lg.log_type === 'internal_note';
                const isSys = lg.log_type === 'system_event' || lg.log_type === 'status_change';
                return (
                  <div key={lg.id} className={`p-3 rounded-lg border text-xs ${isInternal ? 'bg-amber-50/80 border-amber-200' : isSys ? 'bg-slate-100/70 border-slate-200/70' : 'bg-white border-slate-200'}`}>
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-semibold text-slate-800">{lg.author_name}</span>
                      <span className="text-[10px] text-slate-400 tabular-nums">{formatDateTime(lg.created_at)}</span>
                    </div>
                    <div className="text-[12.5px] text-slate-700 whitespace-pre-wrap leading-relaxed">{lg.content}</div>
                  </div>
                );
              })
            )}
          </div>

          <form onSubmit={handleAddLog} className={`p-3 border-t shrink-0 space-y-2 ${logPublic ? 'bg-white border-slate-200' : 'bg-amber-50/70 border-amber-200'}`}>
            <div className="flex items-center gap-2 text-[11px]">
              <button type="button" onClick={() => setLogPublic(true)} className={`px-2 py-1 rounded flex items-center gap-1 font-medium ${logPublic ? 'bg-blue-50 text-brand' : 'text-slate-500'}`}>
                <Globe className="w-3 h-3" /> 对外回复
              </button>
              <button type="button" onClick={() => setLogPublic(false)} className={`px-2 py-1 rounded flex items-center gap-1 font-medium ${!logPublic ? 'bg-amber-200/70 text-amber-950' : 'text-slate-500'}`}>
                <Lock className="w-3 h-3" /> 内部笔记
              </button>
            </div>
            <div className="flex gap-2 items-end">
              <textarea
                rows={2}
                value={logContent}
                onChange={(e) => setLogContent(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) handleAddLog(e); }}
                placeholder={logPublic ? '同步办理进展给申请人（Ctrl+Enter 发送）...' : '内部办理笔记...'}
                className="flex-1 px-2.5 py-2 text-xs border border-slate-200 rounded-md bg-white focus:outline-none focus:border-brand resize-none"
              />
              <button type="submit" disabled={!logContent.trim()} className={`px-3 py-2 rounded-md text-xs font-medium flex items-center gap-1 shrink-0 ${logPublic ? 'btn-brand' : 'bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50'}`}>
                <Send className="w-3.5 h-3.5" /> 发送
              </button>
            </div>
          </form>
        </aside>
      </div>
    </div>
  );
}
