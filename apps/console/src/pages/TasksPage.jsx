import React, { useEffect, useState } from 'react';
import { CheckCircle2, Play, Plus, Lock, X, Search, RefreshCw } from 'lucide-react';
import { apiFetch } from '../api';
import { StatusBadge, PriorityBadge, AvatarChip, NiceSelect, formatDateTime } from '../components/UiBits';
import { showToast } from '../components/AppDialog';
import SavedViewsBar from '../components/SavedViewsBar';

const TASK_VIEWS = [
  { id: 'active', label: '全部活跃任务', shortLabel: '活跃任务' },
  { id: 'mine', label: '指派给我的', shortLabel: '指派给我' },
  { id: 'unassigned', label: '未认领任务', shortLabel: '未认领' },
  { id: 'blocked', label: '阻塞等待前序', shortLabel: '阻塞中' },
  { id: 'overdue', label: '已超期任务', shortLabel: '已超期' },
  { id: 'all', label: '全部历史任务', shortLabel: '全部历史' },
];

export default function TasksPage({ user, lookups, onNavigate }) {
  const [view, setView] = useState('active');
  const [customConditions, setCustomConditions] = useState([]);
  const [search, setSearch] = useState('');
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ title: '', description: '', priority: 'P3', support_group_id: '', assignee_id: '' });

  async function load() {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      qs.set('view', view);
      if (search.trim()) qs.set('search', search.trim());
      if (customConditions.length > 0) qs.set('filters', JSON.stringify(customConditions));
      const res = await apiFetch(`/api/tasks?${qs.toString()}`);
      setTasks(res.tasks || []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [view, customConditions]);

  async function updateTask(id, payload, e) {
    if (e) e.stopPropagation();
    try {
      await apiFetch(`/api/tasks/${id}`, { method: 'PATCH', body: payload });
      load();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function handleCreate(e) {
    e.preventDefault();
    const res = await apiFetch('/api/tasks', {
      method: 'POST',
      body: {
        ...form,
        support_group_id: form.support_group_id || null,
        assignee_id: form.assignee_id || null,
      },
    });
    setShowCreate(false);
    setForm({ title: '', description: '', priority: 'P3', support_group_id: '', assignee_id: '' });
    load();
    if (res.task) onNavigate('task-detail', { id: res.task.id, ticketNo: res.task.task_no });
  }

  const filterFieldDefs = [
    {
      key: 'status',
      label: '任务状态',
      options: [
        { value: 'open', label: '待办理' },
        { value: 'in_progress', label: '进行中' },
        { value: 'pending', label: '挂起' },
        { value: 'blocked', label: '等待前序' },
        { value: 'completed', label: '已完成' },
      ],
    },
    {
      key: 'priority',
      label: '优先级',
      options: [{ value: 'P1', label: 'P1' }, { value: 'P2', label: 'P2' }, { value: 'P3', label: 'P3' }, { value: 'P4', label: 'P4' }],
    },
    {
      key: 'parent_type',
      label: '关联来源',
      options: [
        { value: 'service_request', label: '服务请求履行任务' },
        { value: 'incident', label: '事件排查子任务' },
        { value: 'standalone', label: '独立运维任务' },
      ],
    },
    {
      key: 'support_group_id',
      label: '支持组',
      options: (lookups?.supportGroups || []).map((g) => ({ value: String(g.id), label: g.name })),
    },
    {
      key: 'assignee_id',
      label: '执行人',
      options: (lookups?.agents || []).map((a) => ({ value: String(a.id), label: a.full_name })),
    },
  ];

  return (
    <div className="h-full flex flex-col min-h-0 bg-white">
      <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-start justify-between gap-2.5 shrink-0">
        <div className="flex items-start gap-2 min-w-0">
          <SavedViewsBar
            entityType="task"
            defaultViews={TASK_VIEWS}
            activeViewKey={view}
            onSelectDefaultView={setView}
            customConditions={customConditions}
            onApplyConditions={setCustomConditions}
            fieldDefs={filterFieldDefs}
            user={user}
          />
          <span className="text-[11px] font-mono px-1.5 py-1 rounded bg-slate-100 text-slate-500 tabular-nums mt-0.5">
            {tasks.length} 条
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="relative w-48">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && load()}
              placeholder="搜索任务编号、标题..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:border-brand"
            />
          </div>
          <button onClick={load} className="p-1.5 rounded-md border border-slate-200 text-slate-500 hover:bg-slate-50" title="刷新">
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button onClick={() => setShowCreate(true)} className="px-3 py-1.5 text-xs font-medium rounded-md btn-brand flex items-center gap-1">
            <Plus className="w-3.5 h-3.5" /> 新建任务
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto">
        <table className="w-full text-left border-collapse">
          <thead className="sticky top-0 z-10 bg-slate-50/95 border-b border-slate-200">
            <tr className="text-[11px] font-semibold text-slate-500">
              <th className="py-2 pl-4 pr-3">任务编号</th>
              <th className="py-2 px-3">任务标题</th>
              <th className="py-2 px-3">优先级</th>
              <th className="py-2 px-3">关联父单</th>
              <th className="py-2 px-3">状态</th>
              <th className="py-2 px-3">支持组</th>
              <th className="py-2 px-3">执行人</th>
              <th className="py-2 px-3">创建时间</th>
              <th className="py-2 pl-3 pr-4 text-right">快捷操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {loading ? (
              <tr><td colSpan={9} className="p-10 text-center text-slate-400">加载中...</td></tr>
            ) : tasks.length === 0 ? (
              <tr><td colSpan={9} className="p-12 text-center text-slate-400">暂无任务记录</td></tr>
            ) : (
              tasks.map((t) => {
                const isOverdue = t.due_at && !['completed', 'cancelled'].includes(t.status) && new Date(t.due_at).getTime() < Date.now();
                return (
                  <tr
                    key={t.id}
                    onClick={() => onNavigate('task-detail', { id: t.id, ticketNo: t.task_no })}
                    className="hover:bg-slate-50/90 cursor-pointer"
                  >
                    <td className="py-2.5 pl-4 pr-3 font-mono font-semibold text-brand whitespace-nowrap">{t.task_no}</td>
                    <td className="py-2.5 px-3 text-[13px] font-medium text-slate-800 max-w-xs truncate">
                      {t.title}
                      {isOverdue && <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-rose-50 text-rose-700">已超期</span>}
                    </td>
                    <td className="py-2.5 px-3"><PriorityBadge priority={t.priority || 'P3'} /></td>
                    <td className="py-2.5 px-3 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      {t.sr_ticket_no ? (
                        <button onClick={() => onNavigate('request-detail', { id: t.parent_id, ticketNo: t.sr_ticket_no })} className="font-mono text-brand hover:underline">
                          {t.sr_ticket_no}
                        </button>
                      ) : t.inc_ticket_no ? (
                        <button onClick={() => onNavigate('incident-detail', { id: t.parent_id, ticketNo: t.inc_ticket_no })} className="font-mono text-brand hover:underline">
                          {t.inc_ticket_no}
                        </button>
                      ) : (
                        <span className="text-slate-400">独立任务</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap"><StatusBadge status={t.status} type="task" /></td>
                    <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{t.support_group_name || '-'}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap"><AvatarChip name={t.assignee_name} /></td>
                    <td className="py-2.5 px-3 text-[11px] text-slate-500 tabular-nums whitespace-nowrap">{formatDateTime(t.created_at)}</td>
                    <td className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      {t.status === 'blocked' && <span className="text-slate-400 inline-flex items-center gap-1"><Lock className="w-3 h-3" /> 锁定</span>}
                      {t.status === 'open' && (
                        <button onClick={(e) => updateTask(t.id, { status: 'in_progress', assignee_id: user.id }, e)} className="px-2 py-1 rounded border border-slate-200 bg-white hover:border-brand hover:text-brand mr-1.5">
                          <Play className="w-3 h-3 inline mr-0.5" />认领
                        </button>
                      )}
                      {['open', 'in_progress', 'pending'].includes(t.status) && (
                        <button
                          onClick={(e) => updateTask(t.id, { status: 'completed', completion_notes: '已处理完成' }, e)}
                          className="px-2 py-1 rounded bg-emerald-600 text-white hover:bg-emerald-700"
                        >
                          <CheckCircle2 className="w-3 h-3 inline mr-0.5" />完成
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {showCreate && (
        <div className="absolute inset-0 z-20 bg-slate-900/35 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-md p-5 space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="text-sm font-semibold text-slate-900">新建运维任务</h3>
              <button onClick={() => setShowCreate(false)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="任务标题" className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md" />
              <textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="任务说明" className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md" />
              <div className="grid grid-cols-2 gap-2.5">
                <NiceSelect
                  value={form.priority}
                  onChange={(v) => setForm({ ...form, priority: v || 'P3' })}
                  placeholder=""
                  options={[{ value: 'P1', label: 'P1 紧急' }, { value: 'P2', label: 'P2 高' }, { value: 'P3', label: 'P3 中' }, { value: 'P4', label: 'P4 低' }]}
                />
                <NiceSelect
                  value={form.support_group_id}
                  onChange={(v) => setForm({ ...form, support_group_id: v })}
                  placeholder="选择支持组"
                  options={(lookups?.supportGroups || []).map((g) => ({ value: String(g.id), label: g.name }))}
                />
              </div>
              <NiceSelect
                value={form.assignee_id}
                onChange={(v) => setForm({ ...form, assignee_id: v })}
                placeholder="指派执行人（可选）"
                options={(lookups?.agents || []).map((a) => ({ value: String(a.id), label: a.full_name }))}
              />
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowCreate(false)} className="px-3 py-1.5 text-xs text-slate-600 rounded-md hover:bg-slate-100">取消</button>
                <button type="submit" className="px-4 py-1.5 text-xs font-medium rounded-md btn-brand">创建任务</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
