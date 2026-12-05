import React, { useEffect, useState } from 'react';
import {
  Send,
  Star,
  CheckCircle2,
  RotateCcw,
  BellRing,
  Undo2,
  ArrowRight,
  Check,
  Clock,
  ChevronDown,
} from 'lucide-react';
import { apiFetch, formatDateTime } from '../api';

const STATUS_META = {
  new: { label: '待受理', dot: 'bg-sky-500' },
  assigned: { label: '已分派', dot: 'bg-zinc-600' },
  in_progress: { label: '处理中', dot: 'bg-blue-600' },
  pending: { label: '等待确认', dot: 'bg-amber-500' },
  resolved: { label: '已解决', dot: 'bg-emerald-500' },
  closed: { label: '已关闭', dot: 'bg-zinc-400' },
  cancelled: { label: '已撤回', dot: 'bg-zinc-400' },
  submitted: { label: '已提交', dot: 'bg-sky-500' },
  pending_approval: { label: '审批中', dot: 'bg-amber-500' },
  approved: { label: '已批准', dot: 'bg-indigo-500' },
  rejected: { label: '已驳回', dot: 'bg-rose-500' },
  in_fulfillment: { label: '办理中', dot: 'bg-blue-600' },
  fulfilled: { label: '已交付', dot: 'bg-emerald-500' },
};

export default function MyTicketsPage({ initialType = null, initialId = null }) {
  const [tab, setTab] = useState('all');
  const [tickets, setTickets] = useState([]);
  const [selected, setSelected] = useState(initialType && initialId ? { type: initialType, id: initialId } : null);
  const [detail, setDetail] = useState(null);
  const [reply, setReply] = useState('');
  const [rating, setRating] = useState(5);
  const [csatComment, setCsatComment] = useState('');
  const [showFormSummary, setShowFormSummary] = useState(true);
  const [notice, setNotice] = useState('');

  function flash(msg) {
    setNotice(msg);
    setTimeout(() => setNotice(''), 3200);
  }

  async function loadList() {
    const [incRes, reqRes] = await Promise.all([
      apiFetch('/api/incidents?view=my_submitted'),
      apiFetch('/api/requests?view=my_submitted'),
    ]);
    const list = [
      ...(incRes.incidents || []).map((i) => ({ ...i, ticket_type: 'incident' })),
      ...(reqRes.requests || []).map((r) => ({ ...r, ticket_type: 'service_request' })),
    ].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    setTickets(list);
    if (!selected && list.length > 0) {
      setSelected({ type: list[0].ticket_type, id: list[0].id });
    }
  }

  async function loadDetail(sel = selected) {
    if (!sel) return;
    const url = sel.type === 'incident' ? `/api/incidents/${sel.id}` : `/api/requests/${sel.id}`;
    const res = await apiFetch(url);
    setDetail({ type: sel.type, ...res });
  }

  useEffect(() => {
    loadList();
  }, []);

  useEffect(() => {
    if (selected) loadDetail(selected);
  }, [selected?.type, selected?.id]);

  async function sendReply(e) {
    e.preventDefault();
    if (!reply.trim() || !selected) return;
    const url = selected.type === 'incident' ? `/api/incidents/${selected.id}/logs` : `/api/requests/${selected.id}/logs`;
    await apiFetch(url, { method: 'POST', body: { content: reply.trim(), is_public: true } });
    setReply('');
    loadDetail();
  }

  async function submitCsat() {
    const url = selected.type === 'incident' ? `/api/incidents/${selected.id}/csat` : `/api/requests/${selected.id}/csat`;
    await apiFetch(url, { method: 'POST', body: { score: rating, comment: csatComment } });
    setCsatComment('');
    flash('感谢您的评价，工单已确认关闭');
    await loadList();
    await loadDetail();
  }

  async function reopenIncident() {
    await apiFetch(`/api/incidents/${selected.id}/transition`, { method: 'POST', body: { toStatus: 'in_progress' } });
    flash('已重新打开工单，工程师将继续跟进');
    await loadList();
    await loadDetail();
  }

  async function remindPendingApproval() {
    const pendingApp = (detail?.approvals || []).find((a) => a.status === 'pending');
    if (!pendingApp) return;
    await apiFetch(`/api/approvals/${pendingApp.id}/remind`, { method: 'POST' });
    flash(`已向当前审批人「${pendingApp.approver_name}」发送催办提醒`);
  }

  async function withdrawRequest() {
    await apiFetch(`/api/requests/${selected.id}/cancel`, { method: 'POST' });
    flash('已撤回该服务申请');
    await loadList();
    await loadDetail();
  }

  const visible = tickets.filter((t) => tab === 'all' || t.ticket_type === tab);
  const current = detail ? (detail.type === 'incident' ? detail.incident : detail.request) : null;
  const formEntries = Object.entries(current?.form_data || {});

  return (
    <div className="space-y-5 page-enter">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-zinc-950 tracking-tight">我的工单与申请进度</h1>
          <p className="text-xs text-zinc-500 mt-0.5">查看提交详情、审批流转与实时沟通记录</p>
        </div>
        {/* Unified Obsidian Black Filter Pills */}
        <div className="flex gap-1.5">
          {[
            { id: 'all', label: `全部 (${tickets.length})` },
            { id: 'incident', label: '故障报修' },
            { id: 'service_request', label: '服务申请' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition ${
                tab === t.id ? 'bg-zinc-900 text-white' : 'bg-white border border-zinc-200 text-zinc-600 hover:border-zinc-300'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {notice && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left List with Whisper-Thin Scrollbar & Consistent Created Date */}
        <div className="lg:col-span-4 bg-white border border-zinc-200/90 rounded-2xl divide-y divide-zinc-100 max-h-[72vh] overflow-y-auto thin-scroll">
          {visible.length === 0 ? (
            <div className="p-10 text-center text-xs text-zinc-400">暂无工单记录</div>
          ) : (
            visible.map((t) => {
              const active = selected?.type === t.ticket_type && Number(selected?.id) === Number(t.id);
              const sm = STATUS_META[t.status] || { label: t.status, dot: 'bg-zinc-400' };
              return (
                <button
                  key={`${t.ticket_type}-${t.id}`}
                  onClick={() => setSelected({ type: t.ticket_type, id: t.id })}
                  className={`w-full p-4 text-left transition relative ${
                    active ? 'bg-zinc-50' : 'hover:bg-zinc-50/70'
                  }`}
                >
                  {active && <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r bg-zinc-950" />}
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-semibold text-zinc-500">{t.ticket_no}</span>
                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-zinc-100 text-[11px] font-medium text-zinc-700">
                      <span className={`w-1.5 h-1.5 rounded-full ${sm.dot}`} />
                      {sm.label}
                    </span>
                  </div>
                  <div className="text-[13px] font-semibold text-zinc-900 truncate mt-1.5">{t.title}</div>
                  <div className="text-[11px] text-zinc-400 mt-1 tabular-nums">提交于 {formatDateTime(t.created_at)}</div>
                </button>
              );
            })
          )}
        </div>

        {/* Right Detail Panel */}
        <div className="lg:col-span-8">
          {!current ? (
            <div className="bg-white border border-zinc-200/90 rounded-2xl p-14 text-center text-xs text-zinc-400">选择左侧记录查看处理详情</div>
          ) : (
            <div className="bg-white border border-zinc-200/90 rounded-2xl p-5 sm:p-6 space-y-5 page-enter" key={`${detail.type}-${current.id}`}>
              {/* Header + Dynamic Contextual Status Actions */}
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-zinc-100">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-zinc-900">{current.ticket_no}</span>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-zinc-100 text-xs font-medium text-zinc-700">
                      <span className={`w-1.5 h-1.5 rounded-full ${(STATUS_META[current.status] || { dot: 'bg-zinc-400' }).dot}`} />
                      {(STATUS_META[current.status] || { label: current.status }).label}
                    </span>
                  </div>
                  <h2 className="text-lg font-bold text-zinc-950 mt-1.5">{current.title}</h2>
                  <div className="text-xs text-zinc-500 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="tabular-nums">提交于 {formatDateTime(current.created_at)}</span>
                    <span>·</span>
                    <span>处理组：{current.support_group_name || '分派中'}</span>
                    <span>·</span>
                    <span>负责人：{current.assignee_name || '待认领'}</span>
                  </div>
                </div>

                {/* Dynamic Action Buttons by Ticket State */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {detail.type === 'service_request' && current.status === 'pending_approval' && (
                    <>
                      <button
                        onClick={remindPendingApproval}
                        className="px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 inline-flex items-center gap-1"
                      >
                        <BellRing className="w-3.5 h-3.5" /> 催办审批
                      </button>
                      <button
                        onClick={withdrawRequest}
                        className="px-3 py-1.5 text-xs font-medium rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 inline-flex items-center gap-1"
                      >
                        <Undo2 className="w-3.5 h-3.5" /> 撤回申请
                      </button>
                    </>
                  )}
                  {detail.type === 'incident' && ['resolved', 'pending'].includes(current.status) && (
                    <>
                      <button
                        onClick={submitCsat}
                        className="px-3 py-1.5 text-xs font-semibold rounded-lg btn-brand inline-flex items-center gap-1"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> 确认已解决
                      </button>
                      {current.status === 'resolved' && (
                        <button
                          onClick={reopenIncident}
                          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 hover:bg-zinc-50 text-zinc-700 inline-flex items-center gap-1"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> 未解决重开
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* "我当初填了什么" Form Submission Summary (Service Request or Incident Description) */}
              {detail.type === 'service_request' && formEntries.length > 0 && (
                <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/60 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowFormSummary((v) => !v)}
                    className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-semibold text-zinc-800 hover:bg-zinc-100/60 transition"
                  >
                    <span>申请表单内容摘要（{formEntries.length} 项）</span>
                    <ChevronDown className={`w-3.5 h-3.5 text-zinc-400 transition-transform ${showFormSummary ? 'rotate-180' : ''}`} />
                  </button>
                  {showFormSummary && (
                    <div className="px-4 pb-3.5 pt-1 grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-zinc-200/60">
                      {formEntries.map(([k, v]) => {
                        const label = (current.offering_form_schema || []).find((f) => f.key === k)?.label || k;
                        return (
                          <div key={k} className="text-xs">
                            <div className="text-[11px] text-zinc-400">{label}</div>
                            <div className="font-medium text-zinc-800 mt-0.5 whitespace-pre-wrap">{String(v || '-')}</div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {detail.type === 'incident' && current.description && (
                <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200/70 text-xs text-zinc-700 leading-relaxed whitespace-pre-wrap">
                  <div className="text-[11px] font-semibold text-zinc-400 mb-1">故障描述</div>
                  {current.description}
                </div>
              )}

              {/* Connected Approval Chain with → Arrows */}
              {detail.type === 'service_request' && (detail.approvals || []).length > 0 && (
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-zinc-800">审批流程</div>
                  <div className="flex flex-wrap items-center gap-2">
                    {detail.approvals.map((a, idx) => {
                      const isApproved = a.status === 'approved';
                      const isPending = a.status === 'pending';
                      const isRejected = a.status === 'rejected';
                      return (
                        <React.Fragment key={a.id}>
                          <div
                            className={`px-3.5 py-2.5 rounded-xl border text-xs flex items-center gap-2.5 ${
                              isApproved
                                ? 'bg-emerald-50/60 border-emerald-200 text-emerald-950'
                                : isPending
                                  ? 'bg-amber-50/70 border-amber-300 text-amber-950'
                                  : isRejected
                                    ? 'bg-rose-50 border-rose-200 text-rose-900'
                                    : 'bg-zinc-50 border-zinc-200 text-zinc-500'
                            }`}
                          >
                            <span
                              className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
                                isApproved
                                  ? 'bg-emerald-600 text-white'
                                  : isPending
                                    ? 'bg-amber-500 text-white'
                                    : 'bg-zinc-200 text-zinc-500'
                              }`}
                            >
                              {isApproved ? <Check className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                            </span>
                            <div>
                              <div className="font-semibold">{a.step_name}</div>
                              <div className="text-[11px] opacity-80">
                                {a.approver_name} · {isApproved ? '已同意' : isPending ? '审批中' : isRejected ? '已驳回' : '待流转'}
                              </div>
                            </div>
                          </div>
                          {idx < detail.approvals.length - 1 && (
                            <ArrowRight className="w-4 h-4 text-zinc-300 shrink-0" />
                          )}
                        </React.Fragment>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Fulfillment Tasks */}
              {detail.type === 'service_request' && (detail.tasks || []).length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-zinc-800">IT 履约进度</div>
                  <div className="border border-zinc-200/80 rounded-xl divide-y divide-zinc-100">
                    {detail.tasks.map((t) => (
                      <div key={t.id} className="px-3.5 py-2.5 flex items-center justify-between text-xs">
                        <span className="font-medium text-zinc-800">{t.title}</span>
                        <span className={t.status === 'completed' ? 'text-emerald-600 font-semibold' : 'text-zinc-500'}>
                          {t.status === 'completed' ? '已完成' : t.status === 'in_progress' ? '办理中' : t.status === 'blocked' ? '等待前序' : '待办理'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {current.resolution_notes && (
                <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 text-xs text-emerald-950">
                  <div className="font-semibold mb-1">工程师解决方案</div>
                  <div>{current.resolution_notes}</div>
                </div>
              )}

              {/* Inline CSAT Rating Strip */}
              {['resolved', 'fulfilled'].includes(current.status) && !current.csat_score && (
                <div className="p-4 rounded-xl bg-zinc-50 border border-zinc-200 space-y-3">
                  <div className="text-xs font-semibold text-zinc-900 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" /> 服务已交付，请对本次体验进行评分
                  </div>
                  <div className="flex items-center gap-1">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button key={n} type="button" onClick={() => setRating(n)} className="p-0.5">
                        <Star className={`w-5 h-5 ${n <= rating ? 'fill-amber-400 text-amber-400' : 'text-zinc-300'}`} />
                      </button>
                    ))}
                    <span className="text-xs text-zinc-500 ml-2">{rating} / 5 星</span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={csatComment}
                      onChange={(e) => setCsatComment(e.target.value)}
                      placeholder="写一句评价或建议（选填）..."
                      className="flex-1 px-3 py-2 text-xs border border-zinc-200 rounded-xl bg-white"
                    />
                    <button onClick={submitCsat} className="px-4 py-2 text-xs font-semibold rounded-xl btn-brand">
                      提交评价并关闭
                    </button>
                  </div>
                </div>
              )}

              {/* Conversation */}
              <div className="space-y-3 pt-2 border-t border-zinc-100">
                <div className="text-xs font-semibold text-zinc-800">处理动态与沟通</div>
                <div className="space-y-2">
                  {(detail.workLogs || []).map((lg) => (
                    <div key={lg.id} className="p-3 rounded-xl bg-zinc-50 border border-zinc-100 text-xs">
                      <div className="flex justify-between mb-1">
                        <span className="font-semibold text-zinc-800">{lg.author_name}</span>
                        <span className="text-zinc-400 tabular-nums">{formatDateTime(lg.created_at)}</span>
                      </div>
                      <div className="text-[13px] text-zinc-700 whitespace-pre-wrap leading-relaxed">{lg.content}</div>
                    </div>
                  ))}
                </div>
                {!['closed', 'cancelled', 'rejected'].includes(current.status) && (
                  <form onSubmit={sendReply} className="flex gap-2">
                    <input
                      value={reply}
                      onChange={(e) => setReply(e.target.value)}
                      placeholder="补充说明或给处理工程师留言..."
                      className="flex-1 px-3.5 py-2 text-sm border border-zinc-200 rounded-xl focus:outline-none focus:border-zinc-500"
                    />
                    <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-xl btn-brand flex items-center gap-1">
                      <Send className="w-3.5 h-3.5" /> 发送
                    </button>
                  </form>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
