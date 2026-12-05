import React, { useEffect, useState } from 'react';
import { CheckCircle2, XCircle, Inbox } from 'lucide-react';
import { apiFetch, formatDateTime } from '../api';

export default function MyApprovalsPage({ onCountChange }) {
  const [tab, setTab] = useState('pending'); // pending | completed
  const [approvals, setApprovals] = useState([]);
  const [stats, setStats] = useState({ myPending: 0, myCompleted: 0 });
  const [loading, setLoading] = useState(true);
  const [comments, setComments] = useState({});
  const [notice, setNotice] = useState('');
  const [errMsg, setErrMsg] = useState('');

  async function load(t = tab) {
    setLoading(true);
    try {
      const res = await apiFetch(`/api/approvals/center?tab=${t}`);
      setApprovals(res.approvals || []);
      setStats(res.stats || { myPending: 0, myCompleted: 0 });
      if (onCountChange) onCountChange(res.stats?.myPending || 0);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load(tab);
  }, [tab]);

  async function decide(approvalId, action) {
    setErrMsg('');
    const comment = (comments[approvalId] || '').trim();
    if (action === 'reject' && !comment) {
      setErrMsg('驳回申请时请先填写驳回理由');
      return;
    }
    try {
      await apiFetch(`/api/approvals/${approvalId}/decide`, {
        method: 'POST',
        body: { action, comment: comment || '同意办理' },
      });
      setNotice(action === 'approve' ? '已同意该申请，流程已自动推进' : '已驳回该申请并通知申请人');
      setTimeout(() => setNotice(''), 3200);
      await load(tab);
    } catch (err) {
      setErrMsg(err.message);
    }
  }

  return (
    <div className="space-y-5 page-enter">
      {/* Consistent Full-Width Container Header + Obsidian Tab Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-zinc-950 tracking-tight">我的审批中心</h1>
          <p className="text-xs text-zinc-500 mt-0.5">审批团队成员提交的 IT 权限、设备及访客申请，随时回溯已审历史</p>
        </div>
        <div className="flex gap-1.5">
          <button
            onClick={() => setTab('pending')}
            className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition ${
              tab === 'pending' ? 'bg-zinc-900 text-white' : 'bg-white border border-zinc-200 text-zinc-600 hover:border-zinc-300'
            }`}
          >
            待我审批 ({stats.myPending ?? 0})
          </button>
          <button
            onClick={() => setTab('completed')}
            className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition ${
              tab === 'completed' ? 'bg-zinc-900 text-white' : 'bg-white border border-zinc-200 text-zinc-600 hover:border-zinc-300'
            }`}
          >
            我已处理 ({stats.myCompleted ?? 0})
          </button>
        </div>
      </div>

      {notice && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> {notice}
        </div>
      )}
      {errMsg && (
        <div className="px-4 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {errMsg}
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-zinc-200/90 rounded-2xl p-12 text-center text-xs text-zinc-400">正在加载审批数据...</div>
      ) : approvals.length === 0 ? (
        <div className="bg-white border border-zinc-200/90 rounded-2xl p-14 text-center space-y-2 text-zinc-400">
          <Inbox className="w-9 h-9 mx-auto text-zinc-300" strokeWidth={1.5} />
          <div className="text-sm font-medium text-zinc-600">
            {tab === 'pending' ? '当前没有待您处理的审批事项' : '暂无历史审批记录'}
          </div>
          {tab === 'pending' && (
            <div className="text-xs text-zinc-400">
              提示：可切换右上角体验身份为「周建国 (manager)」查看待审批单据，或点上方「我已处理」查看历史。
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {approvals.map((item) => {
            const isPending = item.approval_status === 'pending';
            return (
              <div key={item.approval_id} className="bg-white border border-zinc-200/90 rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-zinc-900">{item.ticket_no}</span>
                      <span className="px-2 py-0.5 rounded-full text-[11px] bg-zinc-100 text-zinc-700 font-medium">
                        {item.step_name}
                      </span>
                      <span className="text-xs text-zinc-500">{item.offering_name}</span>
                      {!isPending && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                            item.approval_status === 'approved' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {item.approval_status === 'approved' ? '已同意' : '已驳回'}
                        </span>
                      )}
                    </div>
                    <h3 className="text-base font-bold text-zinc-950 mt-1">{item.title}</h3>
                    <div className="text-xs text-zinc-500 mt-0.5">
                      申请人：<strong className="text-zinc-800">{item.requester_name}</strong>（{item.requester_department || '-'}）· 提交于 {formatDateTime(item.created_at)}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 bg-zinc-50 p-3.5 rounded-xl border border-zinc-100">
                  {Object.entries(item.form_data || {}).map(([k, v]) => {
                    const label = (item.form_schema || []).find((f) => f.key === k)?.label || k;
                    return (
                      <div key={k} className="text-xs">
                        <div className="text-[11px] text-zinc-400">{label}</div>
                        <div className="font-medium text-zinc-800 mt-0.5">{String(v || '-')}</div>
                      </div>
                    );
                  })}
                </div>

                {isPending ? (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      value={comments[item.approval_id] || ''}
                      onChange={(e) => setComments({ ...comments, [item.approval_id]: e.target.value })}
                      placeholder="填写审批意见（驳回必填，同意可选）..."
                      className="flex-1 min-w-[200px] px-3.5 py-2 text-xs border border-zinc-200 rounded-xl focus:outline-none focus:border-zinc-500"
                    />
                    <button
                      onClick={() => decide(item.approval_id, 'reject')}
                      className="px-4 py-2 text-xs font-semibold rounded-xl border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 inline-flex items-center gap-1"
                    >
                      <XCircle className="w-3.5 h-3.5" /> 驳回
                    </button>
                    <button
                      onClick={() => decide(item.approval_id, 'approve')}
                      className="px-5 py-2 text-xs font-semibold rounded-xl btn-brand inline-flex items-center gap-1"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> 同意通过
                    </button>
                  </div>
                ) : (
                  <div className="text-xs text-zinc-500 pt-1 flex items-center justify-between">
                    <span>审批意见：{item.comment || '-'}</span>
                    <span className="tabular-nums">处理时间：{formatDateTime(item.decided_at)}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
