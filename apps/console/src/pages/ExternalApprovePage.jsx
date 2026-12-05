import React, { useEffect, useState } from 'react';
import { Shield, CheckCircle2, XCircle, Mail } from 'lucide-react';
import { apiFetch } from '../api';
import { formatDateTime } from '../components/UiBits';

export default function ExternalApprovePage({ token }) {
  const [item, setItem] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [comment, setComment] = useState('');
  const [doneMsg, setDoneMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    apiFetch(`/api/approvals/external/${encodeURIComponent(token)}`, { skipSandbox: true })
      .then((res) => setItem(res.approval))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [token]);

  async function decide(action) {
    if (action === 'reject' && !comment.trim()) {
      alert('驳回时请填写驳回理由');
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch(`/api/approvals/external/${encodeURIComponent(token)}/decide`, {
        method: 'POST',
        body: { action, comment: comment.trim() || '邮件链接快捷同意', source_channel: 'email_link' },
        skipSandbox: true,
      });
      setDoneMsg(action === 'approve' ? '您已通过邮件免登链接同意此申请，流程已自动推进！' : '您已通过邮件免登链接驳回此申请，已通知申请人。');
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen dot-grid-bg flex items-center justify-center p-6">
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
        <div className="px-6 py-4 bg-[#0f172a] text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-blue-400" />
            <span className="text-sm font-semibold">NovaITSM · 邮件免登安全审批</span>
          </div>
          <span className="text-[11px] text-slate-400 flex items-center gap-1"><Mail className="w-3 h-3" /> 一次性签名令牌</span>
        </div>

        <div className="p-6">
          {loading ? (
            <div className="py-10 text-center text-xs text-slate-500">正在核验一次性审批签名...</div>
          ) : doneMsg ? (
            <div className="py-8 text-center space-y-3">
              <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
              <div className="text-sm font-semibold text-slate-900">{doneMsg}</div>
              <div className="text-xs text-slate-500">此一次性签名链接已自动失效，可安全关闭当前页面。</div>
            </div>
          ) : error ? (
            <div className="py-8 text-center space-y-2">
              <XCircle className="w-10 h-10 text-rose-500 mx-auto" />
              <div className="text-sm font-semibold text-slate-900">{error}</div>
              <a href="/" className="inline-block mt-2 text-xs text-brand hover:underline">返回 ITSM 工作台登录 →</a>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold text-brand">{item.ticket_no}</span>
                  <span className="text-[11px] px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">{item.step_name}</span>
                </div>
                <h2 className="text-base font-bold text-slate-900">{item.title}</h2>
                <div className="text-xs text-slate-500">
                  申请人：{item.requester_name}（{item.requester_department || '-'}）· 审批人：<strong>{item.approver_name}</strong> · {formatDateTime(item.created_at)}
                </div>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200/80 space-y-2 text-xs">
                {Object.entries(item.form_data || {}).map(([k, v]) => {
                  const label = (item.form_schema || []).find((f) => f.key === k)?.label || k;
                  return (
                    <div key={k} className="flex justify-between gap-4">
                      <span className="text-slate-500 shrink-0">{label}</span>
                      <span className="font-medium text-slate-800 text-right">{String(v || '-')}</span>
                    </div>
                  );
                })}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">审批意见（驳回必填，同意可选）</label>
                <textarea
                  rows={2}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="请输入审批意见..."
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md focus:outline-none focus:border-brand"
                />
              </div>

              <div className="flex gap-2.5 pt-2">
                <button
                  disabled={submitting}
                  onClick={() => decide('reject')}
                  className="flex-1 py-2.5 rounded-md text-xs font-semibold border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                >
                  驳回申请
                </button>
                <button
                  disabled={submitting}
                  onClick={() => decide('approve')}
                  className="flex-1 py-2.5 rounded-md text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  {submitting ? '正在提交...' : '同意通过'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
