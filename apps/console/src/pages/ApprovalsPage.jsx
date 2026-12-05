import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Send,
  Mail,
  MessageSquare,
  Forward,
  BellRing,
  RefreshCw,
  ExternalLink,
  X,
  Sparkles,
  ChevronDown,
} from 'lucide-react';
import { apiFetch } from '../api';
import { NiceSelect, formatDateTime } from '../components/UiBits';
import { showToast, openPrompt } from '../components/AppDialog';

const CHANNEL_LABELS = {
  console: '运维台',
  portal: 'DWP 门户',
  email_link: '邮件快捷链接',
  email_reply: '邮件回复',
  feishu_card: '飞书交互卡片',
  wecom_card: '企微交互卡片',
};

export default function ApprovalsPage({ user, lookups, onNavigate }) {
  const [tab, setTab] = useState('pending'); // pending | completed | all
  const [data, setData] = useState({ approvals: [], stats: {}, canMonitorAll: false });
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState([]);
  const [delegateTarget, setDelegateTarget] = useState(null); // { approval_id, title }
  const [delegateUserId, setDelegateUserId] = useState('');
  const [delegateReason, setDelegateReason] = useState('');
  const [openDebugId, setOpenDebugId] = useState(null);
  const [toast, setToast] = useState('');

  async function load(t = tab) {
    setLoading(true);
    try {
      const res = await apiFetch(`/api/approvals/center?tab=${t}`);
      setData(res);
      setSelectedIds([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load(tab);
  }, [tab]);

  function notify(msg) {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  }

  async function decideOne(approvalId, action) {
    let comment = '同意办理';
    if (action === 'reject') {
      const val = await openPrompt({ title: '驳回审批申请', message: '请填写驳回理由（将同步通知申请人）：', placeholder: '请输入驳回理由...', confirmText: '确认驳回', required: true });
      if (val === null) return;
      comment = val;
    }
    try {
      await apiFetch(`/api/approvals/${approvalId}/decide`, { method: 'POST', body: { action, comment } });
      showToast(action === 'approve' ? '已同意该审批' : '已驳回该审批', 'success');
      load();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function batchDecide(action) {
    if (selectedIds.length === 0) return;
    let comment = '批量同意';
    if (action === 'reject') {
      const val = await openPrompt({ title: `批量驳回 ${selectedIds.length} 条审批`, placeholder: '请输入驳回理由...', confirmText: '确认批量驳回', required: true });
      if (val === null) return;
      comment = val;
    }
    const res = await apiFetch('/api/approvals/batch-decide', {
      method: 'POST',
      body: { ids: selectedIds, action, comment },
    });
    showToast(`批量处理完成：成功 ${res.succeeded} 条`, 'success');
    load();
  }

  async function handleDelegate(e) {
    e.preventDefault();
    if (!delegateTarget || !delegateUserId) return;
    try {
      const r = await apiFetch(`/api/approvals/${delegateTarget.approval_id}/delegate`, {
        method: 'POST',
        body: { target_user_id: delegateUserId, reason: delegateReason },
      });
      setDelegateTarget(null);
      setDelegateUserId('');
      setDelegateReason('');
      showToast(`已转审给 ${r.targetName}`, 'success');
      load();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function simulateCardCallback(item, channel) {
    if (!item.action_token) {
      showToast('该记录无有效外部签名令牌', 'error');
      return;
    }
    const res = await apiFetch('/api/approvals/external/callback', {
      method: 'POST',
      body: { action_token: item.action_token, action: 'approve', comment: `通过${CHANNEL_LABELS[channel]}一键同意`, channel },
    });
    showToast(`模拟 ${CHANNEL_LABELS[channel]} 回调审批成功（${res.status}）`, 'success');
    load();
  }

  async function sendReminder(id) {
    await apiFetch(`/api/approvals/${id}/remind`, { method: 'POST' });
    notify('已向当前审批人发送站内与外部通道催办提醒');
  }

  const toggleSelect = (id) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const stats = data.stats || {};
  const list = data.approvals || [];

  return (
    <div className="h-full flex flex-col min-h-0 bg-white">
      {/* Top Toolbar */}
      <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2">
          <div className="flex items-center bg-slate-100 p-0.5 rounded-md text-xs">
            {[
              { id: 'pending', label: `待我审批 (${stats.myPending ?? 0})` },
              { id: 'completed', label: `我已处理 (${stats.myCompleted ?? 0})` },
              ...(data.canMonitorAll ? [{ id: 'all', label: `全量审批监控 (待办 ${stats.allPending ?? 0})` }] : []),
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`px-3 py-1 rounded font-medium transition ${
                  tab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          {toast && <span className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-md">{toast}</span>}
        </div>

        <div className="flex items-center gap-2">
          {selectedIds.length > 0 && (
            <>
              <button onClick={() => batchDecide('approve')} className="px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-700 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> 批量同意 ({selectedIds.length})
              </button>
              <button onClick={() => batchDecide('reject')} className="px-3 py-1.5 text-xs font-medium rounded-md border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 flex items-center gap-1">
                <XCircle className="w-3.5 h-3.5" /> 批量驳回
              </button>
            </>
          )}
          <button onClick={() => load(tab)} className="p-1.5 rounded-md border border-slate-200 text-slate-500 hover:bg-slate-50" title="刷新">
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Approvals List */}
      <div className="flex-1 overflow-auto">
        {loading ? (
          <div className="p-10 text-center text-xs text-slate-400">正在加载审批中心...</div>
        ) : list.length === 0 ? (
          <div className="p-14 text-center text-xs text-slate-400">当前视图暂无审批记录</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {list.map((item) => {
              const isPending = item.approval_status === 'pending';
              const canAct = isPending && (Number(item.approver_id) === Number(user?.id) || user?.role_code === 'admin');
              return (
                <div key={item.approval_id} className="px-5 py-3.5 hover:bg-slate-50/70 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    {canAct && (
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={selectedIds.includes(item.approval_id)}
                        onChange={() => toggleSelect(item.approval_id)}
                      />
                    )}
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          onClick={() => onNavigate('request-detail', { id: item.request_id, ticketNo: item.ticket_no })}
                          className="font-mono text-xs font-bold text-brand hover:underline"
                        >
                          {item.ticket_no}
                        </button>
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                          Step {item.step_order} · {item.step_name}
                        </span>
                        <span
                          className={`text-[11px] px-2 py-0.5 rounded font-medium ${
                            item.approval_status === 'approved'
                              ? 'bg-emerald-50 text-emerald-700'
                              : item.approval_status === 'rejected'
                                ? 'bg-rose-50 text-rose-700'
                                : item.approval_status === 'pending'
                                  ? 'bg-amber-50 text-amber-800'
                                  : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {item.approval_status === 'approved' ? '已同意' : item.approval_status === 'rejected' ? '已驳回' : item.approval_status === 'pending' ? '待审批' : item.approval_status === 'skipped' ? '已跳过' : '等待流转'}
                        </span>
                        {item.source_channel && item.approval_status !== 'pending' && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-700">
                            通道：{CHANNEL_LABELS[item.source_channel] || item.source_channel}
                          </span>
                        )}
                        <span className="text-sm font-semibold text-slate-900 truncate">{item.title}</span>
                      </div>

                      <div className="text-xs text-slate-500">
                        申请人：{item.requester_name} ({item.requester_department || '-'}) · 审批人：<strong>{item.approver_name}</strong> · 发起时间：{formatDateTime(item.approval_created_at)}
                        {item.comment && <span className="ml-2 text-slate-700">· 意见：{item.comment}</span>}
                      </div>

                      {/* External Multi-Channel Direct Approval Debug Menu (tucked into a sleek purple sandbox pill!) */}
                      {isPending && item.external_link && (
                        <div className="relative pt-1 inline-block">
                          <button
                            type="button"
                            onClick={() => setOpenDebugId(openDebugId === item.approval_id ? null : item.approval_id)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border border-indigo-200 bg-indigo-50/70 text-indigo-700 hover:bg-indigo-100 text-[11px] font-medium transition"
                          >
                            <Sparkles className="w-3 h-3" /> 演示沙盒：多端卡片联调
                            <ChevronDown className={`w-3 h-3 transition-transform ${openDebugId === item.approval_id ? 'rotate-180' : ''}`} />
                          </button>
                          {openDebugId === item.approval_id && (
                            <div className="absolute left-0 top-full mt-1.5 w-52 bg-white rounded-lg shadow-xl border border-indigo-100 py-1 z-30 text-xs">
                              <a
                                href={item.external_link}
                                target="_blank"
                                rel="noreferrer"
                                onClick={() => setOpenDebugId(null)}
                                className="w-full px-3 py-2 hover:bg-slate-50 text-slate-700 flex items-center justify-between"
                              >
                                <span className="flex items-center gap-2"><Mail className="w-3.5 h-3.5 text-slate-500" /> 打开免登邮件审批页</span>
                                <ExternalLink className="w-3 h-3 text-slate-400" />
                              </a>
                              <button
                                type="button"
                                onClick={() => { setOpenDebugId(null); simulateCardCallback(item, 'feishu_card'); }}
                                className="w-full px-3 py-2 text-left hover:bg-slate-50 text-slate-700 flex items-center gap-2"
                              >
                                <MessageSquare className="w-3.5 h-3.5 text-blue-600" /> 模拟飞书卡片直审
                              </button>
                              <button
                                type="button"
                                onClick={() => { setOpenDebugId(null); simulateCardCallback(item, 'wecom_card'); }}
                                className="w-full px-3 py-2 text-left hover:bg-slate-50 text-slate-700 flex items-center gap-2"
                              >
                                <Send className="w-3.5 h-3.5 text-emerald-600" /> 模拟企微卡片直审
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right Actions */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    {isPending && data.canMonitorAll && (
                      <button onClick={() => sendReminder(item.approval_id)} className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 flex items-center gap-1">
                        <BellRing className="w-3.5 h-3.5" /> 催办
                      </button>
                    )}
                    {canAct && (
                      <>
                        <button
                          onClick={() => { setDelegateTarget(item); setDelegateUserId(''); setDelegateReason(''); }}
                          className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 flex items-center gap-1"
                        >
                          <Forward className="w-3.5 h-3.5" /> 转审
                        </button>
                        <button onClick={() => decideOne(item.approval_id, 'reject')} className="px-3 py-1.5 text-xs font-medium rounded-md border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100">
                          驳回
                        </button>
                        <button onClick={() => decideOne(item.approval_id, 'approve')} className="px-3.5 py-1.5 text-xs font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-700">
                          同意
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Delegate Modal */}
      {delegateTarget && (
        <div className="absolute inset-0 z-30 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">转审给他人 · {delegateTarget.ticket_no}</h3>
              <button onClick={() => setDelegateTarget(null)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <form onSubmit={handleDelegate} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">选择接手审批人 *</label>
                <NiceSelect
                  value={delegateUserId}
                  onChange={setDelegateUserId}
                  placeholder="请选择用户"
                  options={(lookups?.allUsers || []).map((u) => ({ value: String(u.id), label: `${u.full_name} (${u.department_name || u.username})` }))}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">转审说明</label>
                <input
                  value={delegateReason}
                  onChange={(e) => setDelegateReason(e.target.value)}
                  placeholder="如：出差期间委托代审"
                  className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-md"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setDelegateTarget(null)} className="px-3 py-1.5 text-xs text-slate-600 rounded-md hover:bg-slate-100">取消</button>
                <button type="submit" className="px-4 py-1.5 text-xs font-medium rounded-md btn-brand">确认转审</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
