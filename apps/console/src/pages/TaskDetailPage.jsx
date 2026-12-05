import React, { useEffect, useState } from 'react';
import { CheckCircle2, Play, PauseCircle, Send, Copy, Link2, Clock } from 'lucide-react';
import { apiFetch } from '../api';
import { StatusBadge, PriorityBadge, NiceSelect, formatDateTime } from '../components/UiBits';
import { showToast, openPrompt } from '../components/AppDialog';

export default function TaskDetailPage({ taskId, user, lookups, onLoaded, onNavigate }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState('');
  const [copied, setCopied] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const res = await apiFetch(`/api/tasks/${taskId}`);
      setData(res);
      if (onLoaded && res.task) onLoaded(res.task);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [taskId]);

  if (loading && !data) return <div className="p-8 text-xs text-slate-500">正在加载任务详情...</div>;
  if (!data?.task) return <div className="p-8 text-xs text-rose-600">任务不存在</div>;

  const t = data.task;

  async function patchTask(payload) {
    try {
      await apiFetch(`/api/tasks/${t.id}`, { method: 'PATCH', body: payload });
      showToast('任务已更新', 'success');
      load();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function sendNote(e) {
    e.preventDefault();
    if (!note.trim()) return;
    await apiFetch(`/api/tasks/${t.id}/logs`, { method: 'POST', body: { content: note.trim() } });
    setNote('');
    load();
  }

  return (
    <div className="h-full flex flex-col min-h-0 bg-[#f4f6f9]">
      {/* Header */}
      <div className="bg-white border-b border-slate-200 px-5 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            onClick={() => { navigator.clipboard?.writeText(t.task_no); setCopied(true); setTimeout(() => setCopied(false), 1200); }}
            className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-800 hover:text-brand inline-flex items-center gap-1"
          >
            {t.task_no} <Copy className="w-3 h-3 text-slate-400" />
            {copied && <span className="text-[10px] font-sans text-emerald-600">已复制</span>}
          </button>
          <PriorityBadge priority={t.priority || 'P3'} />
          <StatusBadge status={t.status} type="task" />
          <h1 className="text-[15px] font-semibold text-slate-900 truncate">{t.title}</h1>
        </div>

        <div className="flex items-center gap-2">
          {t.status === 'open' && (
            <button onClick={() => patchTask({ status: 'in_progress', assignee_id: user.id })} className="px-3 py-1.5 text-xs font-medium rounded-md btn-brand flex items-center gap-1">
              <Play className="w-3.5 h-3.5" /> 认领并开始
            </button>
          )}
          {t.status === 'in_progress' && (
            <button onClick={() => patchTask({ status: 'pending' })} className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 hover:bg-amber-50 text-slate-700 flex items-center gap-1">
              <PauseCircle className="w-3.5 h-3.5" /> 挂起
            </button>
          )}
          {t.status === 'pending' && (
            <button onClick={() => patchTask({ status: 'in_progress' })} className="px-3 py-1.5 text-xs font-medium rounded-md btn-brand flex items-center gap-1">
              <Play className="w-3.5 h-3.5" /> 恢复处理
            </button>
          )}
          {['open', 'in_progress', 'pending'].includes(t.status) && (
            <button
              onClick={async () => {
                const notes = await openPrompt({
                  title: '标记任务完成',
                  message: `请填写任务「${t.title}」的完成结论：`,
                  defaultValue: '已按要求办理完成',
                  confirmText: '确认完成',
                });
                if (notes === null) return;
                patchTask({ status: 'completed', completion_notes: notes });
              }}
              className="px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-700 flex items-center gap-1"
            >
              <CheckCircle2 className="w-3.5 h-3.5" /> 标记完成
            </button>
          )}
        </div>
      </div>

      {/* 2-Zone Body */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        <div className="flex-1 overflow-y-auto p-5 bg-white lg:border-r border-slate-200 space-y-5">
          {/* Parent Record Banner */}
          {(t.sr_ticket_no || t.inc_ticket_no) && (
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <Link2 className="w-4 h-4 text-brand shrink-0" />
                <span className="text-slate-500">所属父工单：</span>
                <button
                  onClick={() =>
                    t.sr_ticket_no
                      ? onNavigate('request-detail', { id: t.parent_id, ticketNo: t.sr_ticket_no })
                      : onNavigate('incident-detail', { id: t.parent_id, ticketNo: t.inc_ticket_no })
                  }
                  className="font-mono font-bold text-brand hover:underline"
                >
                  {t.sr_ticket_no || t.inc_ticket_no}
                </button>
                <span className="text-slate-800 truncate">{t.sr_title || t.inc_title}</span>
              </div>
              <span className="text-[11px] text-slate-400 shrink-0">阶段 {t.seq_order} · {t.execution_mode === 'parallel' ? '并行' : '串行'}</span>
            </div>
          )}

          <div className="space-y-1.5 max-w-3xl">
            <div className="text-xs font-semibold text-slate-800">任务说明</div>
            <div className="text-[13px] text-slate-700 bg-slate-50/70 p-3.5 rounded-lg border border-slate-200 whitespace-pre-wrap">
              {t.description || '（无详细说明）'}
            </div>
          </div>

          {t.completion_notes && (
            <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 max-w-3xl">
              <div className="font-semibold mb-1">完成结论</div>
              <div>{t.completion_notes}</div>
            </div>
          )}

          {/* Assignment & Effort Grid (NiceSelect!) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 max-w-3xl pt-2 border-t border-slate-100">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">优先级</label>
              <NiceSelect
                value={t.priority || 'P3'}
                onChange={(v) => v && patchTask({ priority: v })}
                placeholder=""
                options={[{ value: 'P1', label: 'P1 紧急' }, { value: 'P2', label: 'P2 高' }, { value: 'P3', label: 'P3 中' }, { value: 'P4', label: 'P4 低' }]}
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">支持组</label>
              <NiceSelect
                value={t.support_group_id ? String(t.support_group_id) : ''}
                onChange={(v) => patchTask({ support_group_id: v || null })}
                placeholder="未指定"
                options={(lookups?.supportGroups || []).map((g) => ({ value: String(g.id), label: g.name }))}
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">执行人</label>
              <NiceSelect
                value={t.assignee_id ? String(t.assignee_id) : ''}
                onChange={(v) => patchTask({ assignee_id: v || null })}
                placeholder="未认领"
                options={(lookups?.agents || []).map((a) => ({ value: String(a.id), label: a.full_name }))}
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">预估耗时 (分钟)</label>
              <input
                type="number"
                defaultValue={t.estimated_minutes || 60}
                onBlur={(e) => patchTask({ estimated_minutes: Number(e.target.value || 60) })}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">实际耗时 (分钟)</label>
              <input
                type="number"
                defaultValue={t.actual_minutes || 0}
                onBlur={(e) => patchTask({ actual_minutes: Number(e.target.value || 0) })}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1 flex items-center gap-1"><Clock className="w-3 h-3" /> 截止时间</label>
              <div className="px-2.5 py-1.5 text-xs border border-slate-100 rounded-md bg-slate-50 text-slate-600 tabular-nums">
                {t.due_at ? formatDateTime(t.due_at) : '随父单 SLA'}
              </div>
            </div>
          </div>

          {/* Sibling / Predecessor Dependencies */}
          {(data.siblingTasks || []).length > 1 && (
            <div className="space-y-2 max-w-3xl pt-3 border-t border-slate-100">
              <div className="text-xs font-semibold text-slate-800">同父单依赖链路 ({data.siblingTasks.length})</div>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                {data.siblingTasks.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => onNavigate('task-detail', { id: s.id, ticketNo: s.task_no })}
                    className={`w-full px-3.5 py-2.5 text-left text-xs flex items-center justify-between ${s.id === t.id ? 'bg-blue-50/50 font-semibold' : 'hover:bg-slate-50'}`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">阶段 {s.seq_order}</span>
                      <span className="font-mono text-brand">{s.task_no}</span>
                      <span className="text-slate-800">{s.title}</span>
                    </div>
                    <StatusBadge status={s.status} type="task" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right Work Notes */}
        <aside className="lg:w-[400px] flex flex-col min-h-0 bg-slate-50/70 shrink-0">
          <div className="px-4 py-2.5 bg-white border-b border-slate-200 text-xs font-semibold text-slate-800 shrink-0">
            任务执行日志 ({(data.workLogs || []).length})
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
            {(data.workLogs || []).map((lg) => (
              <div key={lg.id} className="p-3 rounded-lg border border-slate-200 bg-white text-xs">
                <div className="flex justify-between mb-1">
                  <span className="font-semibold text-slate-800">{lg.author_name}</span>
                  <span className="text-[10px] text-slate-400 tabular-nums">{formatDateTime(lg.created_at)}</span>
                </div>
                <div className="text-slate-700 whitespace-pre-wrap">{lg.content}</div>
              </div>
            ))}
          </div>
          <form onSubmit={sendNote} className="p-3 bg-white border-t border-slate-200 flex gap-2 items-end shrink-0">
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="记录任务执行过程或交接说明..."
              className="flex-1 px-2.5 py-2 text-xs border border-slate-200 rounded-md focus:outline-none focus:border-brand resize-none"
            />
            <button type="submit" disabled={!note.trim()} className="px-3 py-2 text-xs font-medium rounded-md btn-brand flex items-center gap-1">
              <Send className="w-3.5 h-3.5" /> 记录
            </button>
          </form>
        </aside>
      </div>
    </div>
  );
}
