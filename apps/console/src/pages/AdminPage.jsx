import React, { useEffect, useState } from 'react';
import {
  Users,
  ShieldCheck,
  Layers,
  Clock,
  Bell,
  CalendarClock,
  FileSearch,
  Cpu,
  Play,
  Plus,
  CheckCircle2,
  Trash2,
  GitFork,
  Edit3,
  X,
  CalendarDays,
  FolderSync,
  Megaphone,
  Activity,
} from 'lucide-react';
import { apiFetch } from '../api';
import { formatDateTime, NiceSelect } from '../components/UiBits';
import { showToast } from '../components/AppDialog';
import CatalogOfferingEditor from '../components/CatalogOfferingEditor';
import {
  DirectorySyncTab,
  AnnouncementsTab,
  AiGovernanceTab,
  SystemHealthTab,
} from '../components/EnterpriseGovernanceTabs';

const TABS = [
  { id: 'users', label: '人员与部门', icon: Users },
  { id: 'groups', label: '支持组与角色权限', icon: ShieldCheck },
  { id: 'directory', label: '目录同步 (AD/LDAP)', icon: FolderSync },
  { id: 'assignment', label: '自动分派规则', icon: GitFork },
  { id: 'catalog', label: '服务目录', icon: Layers },
  { id: 'announcements', label: '门户定时公告', icon: Megaphone },
  { id: 'sla', label: 'SLA 与工作日历', icon: Clock },
  { id: 'notifications', label: '通知通道', icon: Bell },
  { id: 'jobs', label: '定时任务', icon: CalendarClock },
  { id: 'audit', label: '审计日志', icon: FileSearch },
  { id: 'llm', label: 'AI 模型配置', icon: Cpu },
  { id: 'ai_gov', label: 'AI 脱敏与用量', icon: ShieldCheck },
  { id: 'health', label: '系统态势与许可', icon: Activity },
];

const ALL_PERMISSIONS = [
  { code: 'console:access', label: '进入运维工作台' },
  { code: 'portal:access', label: '进入 DWP 门户' },
  { code: 'incident:read', label: '查看事件' },
  { code: 'incident:create', label: '创建事件' },
  { code: 'incident:update', label: '编辑事件' },
  { code: 'incident:assign', label: '分派/批量分派' },
  { code: 'incident:resolve', label: '解决事件' },
  { code: 'incident:close', label: '关闭事件' },
  { code: 'request:read', label: '查看服务请求' },
  { code: 'request:create', label: '提交服务请求' },
  { code: 'request:approve', label: '审批权限' },
  { code: 'request:fulfill', label: '履行服务请求' },
  { code: 'task:read', label: '查看任务' },
  { code: 'task:create', label: '创建任务' },
  { code: 'task:update', label: '执行任务' },
  { code: 'report:read', label: '查看运营报表' },
  { code: 'admin:manage', label: '平台系统管理' },
  { code: 'ai_studio:manage', label: 'AI 配置沙盒发布' },
];

const WEEKDAYS = [
  { d: 1, label: '周一' }, { d: 2, label: '周二' }, { d: 3, label: '周三' },
  { d: 4, label: '周四' }, { d: 5, label: '周五' }, { d: 6, label: '周六' }, { d: 0, label: '周日' },
];

const STRATEGY_LABELS = {
  group_only: '仅派发到支持组（未认领队列）',
  least_loaded: '智能负载均衡（组内活跃单最少者）',
  round_robin: '轮询分配（组内依次轮派）',
  specific_user: '指派给指定专员',
};

function splitMinutes(totalMin) {
  const m = Math.max(1, Number(totalMin || 60));
  if (m % 1440 === 0) return { num: m / 1440, unit: 'day' };
  if (m % 60 === 0) return { num: m / 60, unit: 'hour' };
  return { num: m, unit: 'min' };
}

function toMinutes(num, unit) {
  const n = Math.max(1, Number(num || 1));
  if (unit === 'day') return n * 1440;
  if (unit === 'hour') return n * 60;
  return n;
}

export default function AdminPage() {
  const [tab, setTab] = useState('users');
  const [usersData, setUsersData] = useState({ users: [], departments: [], roles: [] });
  const [groups, setGroups] = useState([]);
  const [assignmentRules, setAssignmentRules] = useState([]);
  const [catalog, setCatalog] = useState({ categories: [], offerings: [] });
  const [slaPolicies, setSlaPolicies] = useState([]);
  const [calendars, setCalendars] = useState([]);
  const [activeCalId, setActiveCalId] = useState(null);
  const [notifData, setNotifData] = useState({ channels: [], templates: [], logs: [] });
  const [jobsData, setJobsData] = useState({ jobs: [], runs: [] });
  const [auditLogs, setAuditLogs] = useState([]);
  const [llmModels, setLlmModels] = useState([]);
  const [statusMsg, setStatusMsg] = useState('');

  // Modals / Edit States
  const [editingUser, setEditingUser] = useState(null); // null | 'new' | userObj
  const [newDept, setNewDept] = useState({ code: '', name: '' });
  const [editingGroup, setEditingGroup] = useState(null); // null | 'new' | groupObj
  const [editingRole, setEditingRole] = useState(null); // null | 'new' | roleObj
  const [editingOffering, setEditingOffering] = useState(null);
  const [newRule, setNewRule] = useState({ name: '', categoryCodePrefix: '', priority: '', target_support_group_id: '', assignment_strategy: 'least_loaded', target_user_id: '', priority_order: 25 });
  const [newHoliday, setNewHoliday] = useState({ holiday_date: '', name: '', is_workday_override: '0' });
  const [newModel, setNewModel] = useState({ name: '', base_url: 'https://api.deepseek.com/v1', api_key: '', model_id: 'deepseek-chat', is_default: true });

  async function loadTab(t = tab) {
    if (t === 'users' || t === 'groups') {
      const [uRes, gRes] = await Promise.all([apiFetch('/api/admin/users'), apiFetch('/api/admin/support-groups')]);
      setUsersData(uRes);
      setGroups(gRes.supportGroups || []);
    } else if (t === 'assignment') {
      const [rRes, gRes, uRes] = await Promise.all([
        apiFetch('/api/admin/assignment-rules'),
        apiFetch('/api/admin/support-groups'),
        apiFetch('/api/admin/users'),
      ]);
      setAssignmentRules(rRes.rules || []);
      setGroups(gRes.supportGroups || []);
      setUsersData(uRes);
    } else if (t === 'catalog') {
      const [cRes, gRes] = await Promise.all([apiFetch('/api/catalog?all=true'), apiFetch('/api/admin/support-groups')]);
      setCatalog(cRes);
      setGroups(gRes.supportGroups || []);
    } else if (t === 'sla') {
      const [pRes, cRes] = await Promise.all([apiFetch('/api/admin/sla-policies'), apiFetch('/api/admin/calendars')]);
      setSlaPolicies(pRes.policies || []);
      const cals = cRes.calendars || [];
      setCalendars(cals);
      if (!activeCalId && cals.length > 0) setActiveCalId(cals[0].id);
    } else if (t === 'notifications') {
      setNotifData(await apiFetch('/api/admin/notifications/config'));
    } else if (t === 'jobs') {
      setJobsData(await apiFetch('/api/admin/jobs'));
    } else if (t === 'audit') {
      const r = await apiFetch('/api/admin/audit-logs');
      setAuditLogs(r.logs || []);
    } else if (t === 'llm') {
      const r = await apiFetch('/api/admin/llm-models');
      setLlmModels(r.models || []);
    }
  }

  useEffect(() => {
    setStatusMsg('');
    loadTab(tab);
  }, [tab]);

  function flash(msg) {
    setStatusMsg(msg);
  }

  // ---- Users & Departments ----
  async function saveUser(e) {
    e.preventDefault();
    try {
      if (editingUser.id) {
        await apiFetch(`/api/admin/users/${editingUser.id}`, { method: 'PATCH', body: editingUser });
        flash(`已更新用户「${editingUser.full_name}」`);
      } else {
        await apiFetch('/api/admin/users', { method: 'POST', body: editingUser });
        flash(`已创建用户「${editingUser.full_name}」（初始密码 123456）`);
      }
      setEditingUser(null);
      loadTab('users');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function addDepartment(e) {
    e.preventDefault();
    if (!newDept.code || !newDept.name) return;
    await apiFetch('/api/admin/departments', { method: 'POST', body: newDept });
    setNewDept({ code: '', name: '' });
    flash('已新增部门');
    loadTab('users');
  }

  // ---- Support Groups & Roles ----
  async function saveGroup(e) {
    e.preventDefault();
    try {
      if (editingGroup.id) {
        await apiFetch(`/api/admin/support-groups/${editingGroup.id}`, { method: 'PATCH', body: editingGroup });
        flash(`已更新支持组「${editingGroup.name}」与成员列表`);
      } else {
        await apiFetch('/api/admin/support-groups', { method: 'POST', body: editingGroup });
        flash(`已新建支持组「${editingGroup.name}」`);
      }
      setEditingGroup(null);
      loadTab('groups');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function saveRole(e) {
    e.preventDefault();
    try {
      if (editingRole.id) {
        await apiFetch(`/api/admin/roles/${editingRole.id}`, { method: 'PATCH', body: editingRole });
        flash(`已更新角色「${editingRole.name}」权限与数据范围`);
      } else {
        await apiFetch('/api/admin/roles', { method: 'POST', body: editingRole });
        flash(`已新建角色「${editingRole.name}」`);
      }
      setEditingRole(null);
      loadTab('groups');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // ---- Auto-Assignment Rules ----
  async function createRule(e) {
    e.preventDefault();
    if (!newRule.name || !newRule.target_support_group_id) return;
    const match = {};
    if (newRule.categoryCodePrefix) match.categoryCodePrefix = newRule.categoryCodePrefix;
    if (newRule.priority) match.priority = newRule.priority;
    await apiFetch('/api/admin/assignment-rules', {
      method: 'POST',
      body: {
        name: newRule.name,
        entity_type: 'incident',
        priority_order: Number(newRule.priority_order || 25),
        match,
        target_support_group_id: Number(newRule.target_support_group_id),
        assignment_strategy: newRule.assignment_strategy,
        target_user_id: newRule.target_user_id ? Number(newRule.target_user_id) : null,
      },
    });
    setNewRule({ name: '', categoryCodePrefix: '', priority: '', target_support_group_id: '', assignment_strategy: 'least_loaded', target_user_id: '', priority_order: 25 });
    flash('已新增自动分派规则');
    loadTab('assignment');
  }

  const [slaDirtyIds, setSlaDirtyIds] = useState([]);
  const [savingAllSla, setSavingAllSla] = useState(false);

  async function saveAllSlaPolicies() {
    setSavingAllSla(true);
    try {
      const targets = slaDirtyIds.length > 0 ? slaPolicies.filter((p) => slaDirtyIds.includes(p.id)) : slaPolicies;
      for (const p of targets) {
        await apiFetch(`/api/admin/sla-policies/${p.id}`, { method: 'PATCH', body: p });
      }
      setSlaDirtyIds([]);
      flash(`已保存 ${targets.length} 条 SLA 策略配置`);
      loadTab('sla');
    } finally {
      setSavingAllSla(false);
    }
  }

  function updateSlaRow(idx, patch) {
    const next = [...slaPolicies];
    next[idx] = { ...next[idx], ...patch };
    setSlaPolicies(next);
    setSlaDirtyIds((prev) => (prev.includes(next[idx].id) ? prev : [...prev, next[idx].id]));
  }

  async function saveCalendar(cal) {
    await apiFetch(`/api/admin/calendars/${cal.id}`, { method: 'PATCH', body: cal });
    flash(`已保存工作日历「${cal.name}」配置`);
    loadTab('sla');
  }

  async function addHoliday(e) {
    e.preventDefault();
    if (!activeCalId || !newHoliday.holiday_date || !newHoliday.name) return;
    await apiFetch(`/api/admin/calendars/${activeCalId}/holidays`, {
      method: 'POST',
      body: { ...newHoliday, is_workday_override: Number(newHoliday.is_workday_override) },
    });
    setNewHoliday({ holiday_date: '', name: '', is_workday_override: '0' });
    flash('已添加节假日 / 调休规则，后续 SLA 计算将自动识别');
    loadTab('sla');
  }

  async function deleteHoliday(calId, hid) {
    await apiFetch(`/api/admin/calendars/${calId}/holidays/${hid}`, { method: 'DELETE' });
    loadTab('sla');
  }

  // ---- Notifications / Jobs / LLM ----
  async function saveChannel(ch) {
    await apiFetch(`/api/admin/notifications/channels/${ch.channel_type}`, { method: 'PATCH', body: { enabled: ch.enabled, config: ch.config } });
    flash(`已保存通道「${ch.name}」配置`);
    loadTab('notifications');
  }

  async function runChannelTest(type) {
    const r = await apiFetch(`/api/admin/notifications/channels/${type}/test`, { method: 'POST' });
    flash(`通道测试结果（${type}）：${r.status}${r.error ? ` - ${r.error}` : ''}`);
    loadTab('notifications');
  }

  async function runJobNow(code) {
    const r = await apiFetch(`/api/admin/jobs/${code}/run`, { method: 'POST' });
    flash(`任务 ${code} 执行完成：${r.summary || r.error}`);
    loadTab('jobs');
  }

  async function createLlmModel(e) {
    e.preventDefault();
    await apiFetch('/api/admin/llm-models', { method: 'POST', body: newModel });
    setNewModel({ name: '', base_url: 'https://api.deepseek.com/v1', api_key: '', model_id: 'deepseek-chat', is_default: true });
    flash('已保存 AI 模型配置（API Key 已加密存储）');
    loadTab('llm');
  }

  async function testLlmModel(id) {
    try {
      const r = await apiFetch(`/api/admin/llm-models/${id}/test`, { method: 'POST' });
      flash(`模型连通性测试通过：${r.reply}`);
    } catch (err) {
      flash(`连通性测试失败：${err.message}`);
    }
    loadTab('llm');
  }

  const activeCal = calendars.find((c) => Number(c.id) === Number(activeCalId)) || calendars[0];

  return (
    <div className="w-full space-y-4">
      <div>
        <h1 className="text-base font-semibold text-slate-900">平台系统管理</h1>
        <p className="text-xs text-slate-500 mt-0.5">组织权限、自动分派策略、服务目录、SLA 与节假日工作日历、通知通道、定时任务、审计与 AI 模型</p>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition ${
                tab === t.id ? 'bg-brand text-white shadow-sm' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {statusMsg && (
        <div className="px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> {statusMsg}
        </div>
      )}

      {/* TAB 1: USERS & DEPARTMENTS (Full Edit + Create!) */}
      {tab === 'users' && (
        <div className="space-y-4">
          <div className="panel p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">人员账号管理 ({usersData.users.length})</span>
              <button
                onClick={() => setEditingUser({ username: '', full_name: '', email: '', phone: '', job_title: '', department_id: '', manager_id: '', role_id: String(usersData.roles[0]?.id || ''), status: 'active' })}
                className="px-3 py-1.5 text-xs font-medium rounded-md btn-brand flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> 新增用户
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="py-2 px-3">姓名 / 账号</th>
                    <th className="py-2 px-3">部门</th>
                    <th className="py-2 px-3">直属主管（审批线）</th>
                    <th className="py-2 px-3">角色</th>
                    <th className="py-2 px-3">邮箱</th>
                    <th className="py-2 px-3">状态</th>
                    <th className="py-2 px-3 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {usersData.users.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-medium text-slate-800">{u.full_name} <span className="text-slate-400 font-mono">({u.username})</span></td>
                      <td className="py-2.5 px-3">{u.department_name || '-'}</td>
                      <td className="py-2.5 px-3">{u.manager_name || '-'}</td>
                      <td className="py-2.5 px-3"><span className="px-2 py-0.5 rounded bg-blue-50 text-brand">{u.role_name}</span></td>
                      <td className="py-2.5 px-3 text-slate-500">{u.email}</td>
                      <td className="py-2.5 px-3">
                        <span className={u.status === 'active' ? 'text-emerald-600 font-medium' : 'text-slate-400'}>
                          {u.status === 'active' ? '启用' : '停用'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          onClick={() =>
                            setEditingUser({
                              ...u,
                              department_id: u.department_id ? String(u.department_id) : '',
                              manager_id: u.manager_id ? String(u.manager_id) : '',
                              role_id: String(u.role_id || ''),
                            })
                          }
                          className="px-2 py-1 text-xs rounded border border-slate-200 hover:border-brand hover:text-brand inline-flex items-center gap-1"
                        >
                          <Edit3 className="w-3 h-3" /> 编辑
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="panel p-4 space-y-3">
            <div className="text-xs font-semibold text-slate-800">部门架构 ({usersData.departments.length})</div>
            <div className="flex flex-wrap gap-2">
              {usersData.departments.map((d) => (
                <span key={d.id} className="px-3 py-1.5 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-700">
                  <strong>{d.name}</strong> <span className="font-mono text-[10px] text-slate-400 ml-1">{d.code}</span>
                </span>
              ))}
            </div>
            <form onSubmit={addDepartment} className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
              <input value={newDept.code} onChange={(e) => setNewDept({ ...newDept, code: e.target.value })} placeholder="部门编码如 DEPT-SEC" className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md w-40" />
              <input value={newDept.name} onChange={(e) => setNewDept({ ...newDept, name: e.target.value })} placeholder="部门名称如 信息安全部" className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md w-48" />
              <button type="submit" className="px-3 py-1.5 text-xs font-medium rounded-md btn-brand">+ 新增部门</button>
            </form>
          </div>
        </div>
      )}

      {/* TAB 2: SUPPORT GROUPS & ROLES (Full Edit + Member Picker + Permission Checkboxes!) */}
      {tab === 'groups' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="panel p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">支持组与审批委员会 ({groups.length})</span>
              <button
                onClick={() => setEditingGroup({ code: '', name: '', description: '', lead_user_id: '', email: '', member_ids: [] })}
                className="px-2.5 py-1 text-xs font-medium rounded-md btn-brand flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> 新建支持组
              </button>
            </div>
            {groups.map((g) => (
              <div key={g.id} className="p-3.5 rounded-lg bg-slate-50 border border-slate-200/80 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-sm font-semibold text-slate-900">{g.name}</span>
                    <span className="font-mono text-[11px] text-slate-400 ml-1.5">{g.code}</span>
                  </div>
                  <button
                    onClick={() =>
                      setEditingGroup({
                        ...g,
                        lead_user_id: g.lead_user_id ? String(g.lead_user_id) : '',
                        member_ids: (g.members || []).map((m) => Number(m.user_id)),
                      })
                    }
                    className="px-2 py-1 text-xs rounded border border-slate-200 bg-white hover:border-brand hover:text-brand inline-flex items-center gap-1"
                  >
                    <Edit3 className="w-3 h-3" /> 编辑成员
                  </button>
                </div>
                <div className="text-xs text-slate-500">{g.description} · 负责人：{g.lead_name || '未指定'}</div>
                <div className="flex flex-wrap gap-1">
                  {(g.members || []).map((m) => (
                    <span key={m.user_id} className="text-[11px] px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
                      {m.full_name}{m.is_lead ? ' (负责人)' : ''}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="panel p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">RBAC 角色与权限矩阵 ({usersData.roles.length})</span>
              <button
                onClick={() => setEditingRole({ code: '', name: '', description: '', data_scope: 'group', permissions: ['console:access', 'portal:access', 'incident:read'] })}
                className="px-2.5 py-1 text-xs font-medium rounded-md btn-brand flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> 新建角色
              </button>
            </div>
            {usersData.roles.map((r) => (
              <div key={r.id} className="p-3.5 rounded-lg bg-slate-50 border border-slate-200/80 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-sm font-semibold text-slate-900">{r.name}</span>
                    <span className="font-mono text-[11px] text-slate-400 ml-1.5">({r.code})</span>
                    <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">范围：{r.data_scope}</span>
                  </div>
                  <button
                    onClick={() => setEditingRole({ ...r, permissions: r.permissions || [] })}
                    className="px-2 py-1 text-xs rounded border border-slate-200 bg-white hover:border-brand hover:text-brand inline-flex items-center gap-1"
                  >
                    <Edit3 className="w-3 h-3" /> 编辑权限
                  </button>
                </div>
                <div className="text-xs text-slate-500">{r.description}</div>
                <div className="flex flex-wrap gap-1">
                  {(r.permissions || []).map((p) => (
                    <span key={p} className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">{p}</span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: AUTO-ASSIGNMENT RULES (Least-Loaded / Round-Robin / Group / Specific User) */}
      {tab === 'assignment' && (
        <div className="space-y-4">
          <form onSubmit={createRule} className="panel p-4 space-y-3">
            <div className="text-xs font-semibold text-slate-800">新增事件自动分派规则（按优先级序号从小到大匹配第一条生效规则）</div>
            <div className="grid grid-cols-1 sm:grid-cols-6 gap-2.5 items-end">
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-slate-500 mb-1">规则名称 *</label>
                <input required value={newRule.name} onChange={(e) => setNewRule({ ...newRule, name: e.target.value })} placeholder="如：网络故障自动负载均衡派人" className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">匹配分类前缀</label>
                <NiceSelect
                  value={newRule.categoryCodePrefix}
                  onChange={(v) => setNewRule({ ...newRule, categoryCodePrefix: v })}
                  placeholder="任意分类"
                  options={[{ value: 'NET', label: 'NET 网络与接入' }, { value: 'APP', label: 'APP 业务应用' }, { value: 'DESK', label: 'DESK 桌面终端' }, { value: 'INFRA', label: 'INFRA 服务器/DB' }]}
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">匹配优先级</label>
                <NiceSelect
                  value={newRule.priority}
                  onChange={(v) => setNewRule({ ...newRule, priority: v })}
                  placeholder="任意优先级"
                  options={[{ value: 'P1', label: 'P1 紧急' }, { value: 'P2', label: 'P2 高' }, { value: 'P3', label: 'P3 中' }, { value: 'P4', label: 'P4 低' }]}
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">目标支持组 *</label>
                <NiceSelect
                  value={newRule.target_support_group_id}
                  onChange={(v) => setNewRule({ ...newRule, target_support_group_id: v })}
                  placeholder="选支持组"
                  options={groups.map((g) => ({ value: String(g.id), label: g.name }))}
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">分派人策略</label>
                <NiceSelect
                  value={newRule.assignment_strategy}
                  onChange={(v) => setNewRule({ ...newRule, assignment_strategy: v || 'group_only' })}
                  placeholder=""
                  options={Object.entries(STRATEGY_LABELS).map(([k, v]) => ({ value: k, label: v.split('（')[0] }))}
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button type="submit" className="px-4 py-1.5 text-xs font-medium rounded-md btn-brand">+ 添加分派规则</button>
            </div>
          </form>

          <div className="panel overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-2.5 px-3 w-16">顺序</th>
                  <th className="py-2.5 px-3">规则名称</th>
                  <th className="py-2.5 px-3">触发条件</th>
                  <th className="py-2.5 px-3">目标支持组</th>
                  <th className="py-2.5 px-3">人员分配策略</th>
                  <th className="py-2.5 px-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {assignmentRules.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2.5 px-3 font-mono text-slate-500">{r.priority_order}</td>
                    <td className="py-2.5 px-3 font-medium text-slate-800">{r.name}</td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600">
                      {r.match?.categoryCodePrefix ? `分类=${r.match.categoryCodePrefix}* ` : ''}
                      {r.match?.priority ? `优先级=${r.match.priority}` : ''}
                      {!r.match?.categoryCodePrefix && !r.match?.priority ? '全量兜底' : ''}
                    </td>
                    <td className="py-2.5 px-3">{r.support_group_name}</td>
                    <td className="py-2.5 px-3">
                      <span className="px-2 py-0.5 rounded bg-blue-50 text-brand text-[11px]">
                        {STRATEGY_LABELS[r.assignment_strategy] || r.assignment_strategy}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        onClick={async () => { await apiFetch(`/api/admin/assignment-rules/${r.id}`, { method: 'DELETE' }); loadTab('assignment'); }}
                        className="p-1 text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: SERVICE CATALOG */}
      {tab === 'catalog' && (
        <div className="panel p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-slate-800">服务目录项配置（共 {catalog.offerings.length} 项）</div>
            <button onClick={() => setEditingOffering('new')} className="px-3 py-1.5 text-xs font-medium rounded-md btn-brand flex items-center gap-1">
              <Plus className="w-3.5 h-3.5" /> 新增服务请求项（支持 AI 生成）
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {catalog.offerings.map((o) => (
              <div key={o.id} className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/50 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900">{o.name}</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] text-slate-400">{o.code}</span>
                    <button onClick={() => setEditingOffering(o)} className="text-xs text-brand hover:underline">编辑</button>
                  </div>
                </div>
                <div className="text-xs text-slate-500">{o.short_desc}</div>
                <div className="flex flex-wrap gap-2 text-[11px] text-slate-600 pt-1">
                  <span className="px-2 py-0.5 rounded bg-white border border-slate-200">表单字段：{o.form_schema?.length || 0} 个</span>
                  <span className="px-2 py-0.5 rounded bg-white border border-slate-200">审批级别：{o.approval_flow?.length || 0} 级</span>
                  <span className="px-2 py-0.5 rounded bg-white border border-slate-200">履行子任务：{o.fulfillment_template?.length || 0} 个</span>
                  <span className="px-2 py-0.5 rounded bg-white border border-slate-200">预计交付：{o.estimated_delivery_hours}h</span>
                </div>
              </div>
            ))}
          </div>

          {editingOffering && (
            <CatalogOfferingEditor
              offering={editingOffering === 'new' ? null : editingOffering}
              categories={catalog.categories}
              supportGroups={groups}
              onClose={() => setEditingOffering(null)}
              onSaved={() => {
                setEditingOffering(null);
                flash('服务目录项已保存并发布至 DWP 门户与代客提单');
                loadTab('catalog');
              }}
            />
          )}
        </div>
      )}

      {/* TAB 5: SLA POLICIES (Human-Friendly Units + Chinese Badges + Unified Save) + WORK CALENDARS */}
      {tab === 'sla' && (
        <div className="space-y-4">
          <div className="panel overflow-visible">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-xs font-semibold text-slate-800">SLA 时效策略配置</span>
                <span className="text-[11px] text-slate-400 ml-2">支持按分钟 / 小时 / 天直观配置并绑定节假日工作日历</span>
              </div>
              <button
                disabled={savingAllSla || slaDirtyIds.length === 0}
                onClick={saveAllSlaPolicies}
                className="px-3.5 py-1.5 text-xs font-medium rounded-md btn-brand flex items-center gap-1"
              >
                {savingAllSla ? '保存中...' : slaDirtyIds.length > 0 ? `保存已修改策略 (${slaDirtyIds.length})` : '暂无未保存修改'}
              </button>
            </div>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-2.5 px-3">策略名称</th>
                  <th className="py-2.5 px-3">适用单据 / 优先级</th>
                  <th className="py-2.5 px-3">首次响应目标</th>
                  <th className="py-2.5 px-3">解决 / 交付目标</th>
                  <th className="py-2.5 px-3 w-64">绑定工作日历</th>
                  <th className="py-2.5 px-3 w-24">预警阈值</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {slaPolicies.map((p, idx) => {
                  const resp = splitMinutes(p.response_minutes);
                  const res = splitMinutes(p.resolution_minutes);
                  const isDirty = slaDirtyIds.includes(p.id);
                  return (
                    <tr key={p.id} className={isDirty ? 'bg-blue-50/30' : ''}>
                      <td className="py-2.5 px-3 font-medium text-slate-800">{p.name}</td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded text-[11px] font-medium mr-1.5 ${p.target_type === 'incident' ? 'bg-rose-50 text-rose-700' : 'bg-blue-50 text-brand'}`}>
                          {p.target_type === 'incident' ? '事件单' : '服务请求'}
                        </span>
                        <span className="font-mono font-semibold text-slate-700">{p.priority}</span>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min={1}
                            value={resp.num}
                            onChange={(e) => updateSlaRow(idx, { response_minutes: toMinutes(e.target.value, resp.unit) })}
                            className="w-16 px-2 py-1 border border-slate-200 rounded-md tabular-nums"
                          />
                          <NiceSelect
                            size="xs"
                            className="w-20"
                            value={resp.unit}
                            onChange={(u) => updateSlaRow(idx, { response_minutes: toMinutes(resp.num, u) })}
                            placeholder=""
                            options={[{ value: 'min', label: '分钟' }, { value: 'hour', label: '小时' }, { value: 'day', label: '天' }]}
                          />
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min={1}
                            value={res.num}
                            onChange={(e) => updateSlaRow(idx, { resolution_minutes: toMinutes(e.target.value, res.unit) })}
                            className="w-16 px-2 py-1 border border-slate-200 rounded-md tabular-nums"
                          />
                          <NiceSelect
                            size="xs"
                            className="w-20"
                            value={res.unit}
                            onChange={(u) => updateSlaRow(idx, { resolution_minutes: toMinutes(res.num, u) })}
                            placeholder=""
                            options={[{ value: 'min', label: '分钟' }, { value: 'hour', label: '小时' }, { value: 'day', label: '天' }]}
                          />
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <NiceSelect
                          value={String(p.calendar_id || '')}
                          onChange={(v) => updateSlaRow(idx, { calendar_id: Number(v) })}
                          placeholder="选择工作日历"
                          options={calendars.map((c) => ({ value: String(c.id), label: c.name }))}
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={50}
                            max={99}
                            value={p.warning_threshold_pct}
                            onChange={(e) => updateSlaRow(idx, { warning_threshold_pct: Number(e.target.value) })}
                            className="w-14 px-2 py-1 border border-slate-200 rounded-md tabular-nums"
                          />
                          <span className="text-slate-400">%</span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Work Calendar & Holiday Manager */}
          {activeCal && (
            <div className="panel p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <CalendarDays className="w-4 h-4 text-brand" />
                  <span className="text-xs font-semibold text-slate-900">工作日历与法定节假日 / 调休配置</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {calendars.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => setActiveCalId(c.id)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium ${Number(activeCal.id) === Number(c.id) ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Left: Work Days & Hours */}
                <div className="lg:col-span-5 space-y-3">
                  <div className="text-xs font-medium text-slate-700">工作时段设置</div>
                  <label className="flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={Boolean(activeCal.is_24x7)}
                      onChange={(e) => {
                        const next = calendars.map((c) => (c.id === activeCal.id ? { ...c, is_24x7: e.target.checked ? 1 : 0 } : c));
                        setCalendars(next);
                      }}
                    />
                    7×24 全天候服务（不跳过周末与节假日）
                  </label>
                  {!activeCal.is_24x7 && (
                    <>
                      <div>
                        <div className="text-[11px] text-slate-500 mb-1.5">每周常规工作日</div>
                        <div className="flex flex-wrap gap-1.5">
                          {WEEKDAYS.map((w) => {
                            const checked = (activeCal.work_days || []).includes(w.d);
                            return (
                              <button
                                key={w.d}
                                type="button"
                                onClick={() => {
                                  const nextDays = checked
                                    ? activeCal.work_days.filter((x) => x !== w.d)
                                    : [...(activeCal.work_days || []), w.d];
                                  setCalendars(calendars.map((c) => (c.id === activeCal.id ? { ...c, work_days: nextDays } : c)));
                                }}
                                className={`px-2.5 py-1 rounded text-xs border ${checked ? 'bg-blue-50 border-brand text-brand font-medium' : 'bg-white border-slate-200 text-slate-500'}`}
                              >
                                {w.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] text-slate-500 mb-1">上班时间</label>
                          <input type="time" value={activeCal.start_time} onChange={(e) => setCalendars(calendars.map((c) => (c.id === activeCal.id ? { ...c, start_time: e.target.value } : c)))} className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md" />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500 mb-1">下班时间</label>
                          <input type="time" value={activeCal.end_time} onChange={(e) => setCalendars(calendars.map((c) => (c.id === activeCal.id ? { ...c, end_time: e.target.value } : c)))} className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md" />
                        </div>
                      </div>
                    </>
                  )}
                  <button onClick={() => saveCalendar(activeCal)} className="px-4 py-1.5 text-xs font-medium rounded-md btn-brand">
                    保存日历时段
                  </button>
                </div>

                {/* Right: Holidays & Makeup Workdays */}
                <div className="lg:col-span-7 space-y-3 lg:border-l lg:border-slate-100 lg:pl-5">
                  <div className="text-xs font-medium text-slate-700">法定节假日 & 调休补班日（{(activeCal.holidays || []).length} 条）</div>
                  <form onSubmit={addHoliday} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                    <input type="date" required value={newHoliday.holiday_date} onChange={(e) => setNewHoliday({ ...newHoliday, holiday_date: e.target.value })} className="sm:col-span-3 px-2 py-1.5 text-xs border border-slate-200 rounded-md" />
                    <input required value={newHoliday.name} onChange={(e) => setNewHoliday({ ...newHoliday, name: e.target.value })} placeholder="名称，如：端午节放假" className="sm:col-span-4 px-2.5 py-1.5 text-xs border border-slate-200 rounded-md" />
                    <div className="sm:col-span-3">
                      <NiceSelect
                        value={newHoliday.is_workday_override}
                        onChange={(v) => setNewHoliday({ ...newHoliday, is_workday_override: v })}
                        placeholder=""
                        options={[{ value: '0', label: '节假日放假(不计SLA)' }, { value: '1', label: '调休补班(计SLA)' }]}
                      />
                    </div>
                    <button type="submit" className="sm:col-span-2 py-1.5 text-xs font-medium rounded-md btn-brand">+ 添加</button>
                  </form>

                  <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
                    {(activeCal.holidays || []).length === 0 ? (
                      <div className="p-6 text-center text-slate-400">当前日历未配置特殊节假日</div>
                    ) : (
                      activeCal.holidays.map((h) => (
                        <div key={h.id} className="px-3 py-2 flex items-center justify-between">
                          <div className="flex items-center gap-2.5">
                            <span className="font-mono font-semibold text-slate-700">{h.holiday_date}</span>
                            <span className="text-slate-800">{h.name}</span>
                            <span className={`text-[10px] px-1.5 py-0.5 rounded ${h.is_workday_override ? 'bg-blue-50 text-brand' : 'bg-rose-50 text-rose-700'}`}>
                              {h.is_workday_override ? '调休补班' : '节假日'}
                            </span>
                          </div>
                          <button onClick={() => deleteHoliday(activeCal.id, h.id)} className="text-slate-400 hover:text-rose-600">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 6: NOTIFICATIONS */}
      {tab === 'notifications' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {notifData.channels.map((ch, idx) => (
              <div key={ch.channel_type} className="panel p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-900">{ch.name}</span>
                  <label className="flex items-center gap-1.5 text-xs">
                    <input type="checkbox" checked={Boolean(ch.enabled)} onChange={(e) => { const n = [...notifData.channels]; n[idx] = { ...ch, enabled: e.target.checked ? 1 : 0 }; setNotifData({ ...notifData, channels: n }); }} />
                    启用
                  </label>
                </div>
                {ch.channel_type === 'email' ? (
                  <div className="space-y-2 text-xs">
                    <input placeholder="SMTP Host" value={ch.config?.host || ''} onChange={(e) => { const n = [...notifData.channels]; n[idx] = { ...ch, config: { ...ch.config, host: e.target.value } }; setNotifData({ ...notifData, channels: n }); }} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
                    <input placeholder="SMTP User" value={ch.config?.user || ''} onChange={(e) => { const n = [...notifData.channels]; n[idx] = { ...ch, config: { ...ch.config, user: e.target.value } }; setNotifData({ ...notifData, channels: n }); }} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
                    <input type="password" placeholder="SMTP 授权码" value={ch.config?.pass || ''} onChange={(e) => { const n = [...notifData.channels]; n[idx] = { ...ch, config: { ...ch.config, pass: e.target.value } }; setNotifData({ ...notifData, channels: n }); }} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
                  </div>
                ) : (
                  <input placeholder="机器人 Webhook URL" value={ch.config?.webhook_url || ''} onChange={(e) => { const n = [...notifData.channels]; n[idx] = { ...ch, config: { ...ch.config, webhook_url: e.target.value } }; setNotifData({ ...notifData, channels: n }); }} className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md" />
                )}
                <div className="flex gap-2">
                  <button onClick={() => saveChannel(ch)} className="flex-1 py-1.5 text-xs font-medium rounded-md btn-brand">保存</button>
                  <button onClick={() => runChannelTest(ch.channel_type)} className="px-3 py-1.5 text-xs rounded-md border border-slate-200 hover:bg-slate-50">测试</button>
                </div>
              </div>
            ))}
          </div>

          <div className="panel p-4 space-y-2">
            <div className="text-xs font-semibold text-slate-800">最近通知投递日志</div>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-xs">
              {notifData.logs.map((n) => (
                <div key={n.id} className="py-2 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <span className="uppercase font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 mr-2">{n.channel}</span>
                    <span className="font-medium text-slate-800">{n.title}</span>
                    <span className="text-slate-400 ml-2">→ {n.recipient_label}</span>
                  </div>
                  <span className="text-slate-400 shrink-0">{n.status} · {formatDateTime(n.created_at)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 7: SCHEDULED JOBS */}
      {tab === 'jobs' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {jobsData.jobs.map((j) => (
              <div key={j.code} className="panel p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-900">{j.name}</span>
                  <span className="text-[11px] font-mono text-slate-400">每 {j.interval_seconds}s</span>
                </div>
                <div className="text-xs text-slate-500">{j.description}</div>
                <div className="text-[11px] text-slate-500 bg-slate-50 p-2 rounded">
                  上次：{j.last_run_at ? formatDateTime(j.last_run_at) : '尚未执行'} · 累计 {j.run_count} 次
                  {j.last_result && <div className="text-slate-700 mt-0.5">{j.last_result}</div>}
                </div>
                <button onClick={() => runJobNow(j.code)} className="w-full py-1.5 text-xs font-medium rounded-md btn-brand flex items-center justify-center gap-1">
                  <Play className="w-3.5 h-3.5" /> 立即执行
                </button>
              </div>
            ))}
          </div>
          <div className="panel p-4 space-y-2">
            <div className="text-xs font-semibold text-slate-800">最近执行记录</div>
            <div className="divide-y divide-slate-100 text-xs">
              {jobsData.runs.map((r) => (
                <div key={r.id} className="py-2 flex justify-between gap-3">
                  <div><span className="font-mono font-semibold text-slate-700 mr-2">{r.job_code}</span>{r.summary}</div>
                  <span className="text-slate-400 shrink-0">{r.duration_ms}ms · {formatDateTime(r.started_at)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 8: AUDIT LOGS */}
      {tab === 'audit' && (
        <div className="panel overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="py-2.5 px-3">时间</th>
                <th className="py-2.5 px-3">操作人</th>
                <th className="py-2.5 px-3">动作</th>
                <th className="py-2.5 px-3">对象</th>
                <th className="py-2.5 px-3">摘要</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {auditLogs.map((a) => (
                <tr key={a.id}>
                  <td className="py-2 px-3 text-slate-500 whitespace-nowrap">{formatDateTime(a.created_at)}</td>
                  <td className="py-2 px-3 font-medium text-slate-800">{a.username}</td>
                  <td className="py-2 px-3 font-mono text-slate-600">{a.action}</td>
                  <td className="py-2 px-3 text-slate-500">{a.entity_type} #{a.entity_id}</td>
                  <td className="py-2 px-3 text-slate-700">{a.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 9: LLM MODELS */}
      {tab === 'llm' && (
        <div className="space-y-4">
          <form onSubmit={createLlmModel} className="panel p-4 grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">显示名称 *</label>
              <input required placeholder="如 DeepSeek V3" value={newModel.name} onChange={(e) => setNewModel({ ...newModel, name: e.target.value })} className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md" />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Base URL *</label>
              <input required value={newModel.base_url} onChange={(e) => setNewModel({ ...newModel, base_url: e.target.value })} className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md" />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Model ID *</label>
              <input required value={newModel.model_id} onChange={(e) => setNewModel({ ...newModel, model_id: e.target.value })} className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md" />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">API Key（加密存储）</label>
              <input type="password" placeholder="sk-..." value={newModel.api_key} onChange={(e) => setNewModel({ ...newModel, api_key: e.target.value })} className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md" />
            </div>
            <button type="submit" className="py-1.5 text-xs font-medium rounded-md btn-brand">+ 添加并设为默认</button>
          </form>

          <div className="space-y-2.5">
            {llmModels.map((m) => (
              <div key={m.id} className="panel p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">{m.name}</span>
                    {m.is_default === 1 && <span className="text-[10px] px-2 py-0.5 rounded bg-blue-50 text-brand font-semibold">默认</span>}
                    <span className={`text-[10px] px-2 py-0.5 rounded ${m.hasApiKey ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                      {m.hasApiKey ? `已配 Key (${m.apiKeyMasked})` : '未配置 API Key'}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 font-mono mt-1">{m.base_url} · {m.model_id}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={() => testLlmModel(m.id)} className="px-3 py-1.5 text-xs rounded-md border border-slate-200 hover:bg-slate-50">测试连通性</button>
                  <button onClick={async () => { await apiFetch(`/api/admin/llm-models/${m.id}`, { method: 'DELETE' }); loadTab('llm'); }} className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-md">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ENTERPRISE GOVERNANCE EXTENSION TABS */}
      {tab === 'directory' && <DirectorySyncTab />}
      {tab === 'announcements' && <AnnouncementsTab />}
      {tab === 'ai_gov' && <AiGovernanceTab />}
      {tab === 'health' && <SystemHealthTab />}

      {/* MODAL: EDIT / CREATE USER */}
      {editingUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-lg p-5 space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="text-sm font-semibold text-slate-900">{editingUser.id ? `编辑用户：${editingUser.username}` : '新增用户账号'}</h3>
              <button onClick={() => setEditingUser(null)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <form onSubmit={saveUser} className="grid grid-cols-2 gap-3 text-xs">
              {!editingUser.id && (
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">登录账号 *</label>
                  <input required value={editingUser.username} onChange={(e) => setEditingUser({ ...editingUser, username: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
                </div>
              )}
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">姓名 *</label>
                <input required value={editingUser.full_name} onChange={(e) => setEditingUser({ ...editingUser, full_name: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">邮箱</label>
                <input value={editingUser.email || ''} onChange={(e) => setEditingUser({ ...editingUser, email: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">职位</label>
                <input value={editingUser.job_title || ''} onChange={(e) => setEditingUser({ ...editingUser, job_title: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">所属部门</label>
                <NiceSelect value={editingUser.department_id} onChange={(v) => setEditingUser({ ...editingUser, department_id: v })} placeholder="未分配部门" options={usersData.departments.map((d) => ({ value: String(d.id), label: d.name }))} />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">直属主管（动态审批线）</label>
                <NiceSelect value={editingUser.manager_id} onChange={(v) => setEditingUser({ ...editingUser, manager_id: v })} placeholder="无直属主管" options={usersData.users.filter((u) => u.id !== editingUser.id).map((u) => ({ value: String(u.id), label: `${u.full_name} (${u.username})` }))} />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">权限角色 *</label>
                <NiceSelect value={editingUser.role_id} onChange={(v) => setEditingUser({ ...editingUser, role_id: v })} placeholder="选择角色" options={usersData.roles.map((r) => ({ value: String(r.id), label: r.name }))} />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">账号状态</label>
                <NiceSelect value={editingUser.status || 'active'} onChange={(v) => setEditingUser({ ...editingUser, status: v })} placeholder="" options={[{ value: 'active', label: '启用' }, { value: 'disabled', label: '停用' }]} />
              </div>
              <div className="col-span-2 flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button type="button" onClick={() => setEditingUser(null)} className="px-3 py-1.5 text-slate-600 rounded-md hover:bg-slate-100">取消</button>
                <button type="submit" className="px-4 py-1.5 font-medium rounded-md btn-brand">保存用户</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: EDIT / CREATE SUPPORT GROUP & MEMBERS */}
      {editingGroup && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-lg p-5 space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="text-sm font-semibold text-slate-900">{editingGroup.id ? `编辑支持组：${editingGroup.name}` : '新建支持组 / 审批委员会'}</h3>
              <button onClick={() => setEditingGroup(null)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <form onSubmit={saveGroup} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                {!editingGroup.id && (
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">编码 *</label>
                    <input required value={editingGroup.code} onChange={(e) => setEditingGroup({ ...editingGroup, code: e.target.value })} placeholder="如 SG-SEC" className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md font-mono" />
                  </div>
                )}
                <div className={editingGroup.id ? 'col-span-2' : ''}>
                  <label className="block text-[11px] text-slate-500 mb-1">支持组名称 *</label>
                  <input required value={editingGroup.name} onChange={(e) => setEditingGroup({ ...editingGroup, name: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">说明</label>
                <input value={editingGroup.description || ''} onChange={(e) => setEditingGroup({ ...editingGroup, description: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">支持组负责人（用于动态审批人）</label>
                <NiceSelect value={editingGroup.lead_user_id} onChange={(v) => setEditingGroup({ ...editingGroup, lead_user_id: v })} placeholder="选择负责人" options={usersData.users.map((u) => ({ value: String(u.id), label: `${u.full_name} (${u.username})` }))} />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1.5">勾选支持组成员（参与自动轮询/负载均衡与 CAB 会签）</label>
                <div className="grid grid-cols-2 gap-1.5 max-h-44 overflow-y-auto p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  {usersData.users.map((u) => {
                    const checked = (editingGroup.member_ids || []).includes(Number(u.id));
                    return (
                      <label key={u.id} className="flex items-center gap-2 p-1 rounded hover:bg-white cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...(editingGroup.member_ids || []), Number(u.id)]
                              : (editingGroup.member_ids || []).filter((id) => id !== Number(u.id));
                            setEditingGroup({ ...editingGroup, member_ids: next });
                          }}
                        />
                        <span className="truncate">{u.full_name} <span className="text-slate-400">({u.role_name})</span></span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button type="button" onClick={() => setEditingGroup(null)} className="px-3 py-1.5 text-slate-600 rounded-md hover:bg-slate-100">取消</button>
                <button type="submit" className="px-4 py-1.5 font-medium rounded-md btn-brand">保存支持组</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: EDIT / CREATE ROLE & PERMISSIONS MATRIX */}
      {editingRole && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-xl p-5 space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="text-sm font-semibold text-slate-900">{editingRole.id ? `编辑角色权限：${editingRole.name}` : '新建 RBAC 角色'}</h3>
              <button onClick={() => setEditingRole(null)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <form onSubmit={saveRole} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                {!editingRole.id && (
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">角色编码 *</label>
                    <input required value={editingRole.code} onChange={(e) => setEditingRole({ ...editingRole, code: e.target.value })} placeholder="如 cab_reviewer" className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md font-mono" />
                  </div>
                )}
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">角色名称 *</label>
                  <input required value={editingRole.name} onChange={(e) => setEditingRole({ ...editingRole, name: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">数据可见范围策略</label>
                  <NiceSelect
                    value={editingRole.data_scope || 'group'}
                    onChange={(v) => setEditingRole({ ...editingRole, data_scope: v })}
                    placeholder=""
                    options={[
                      { value: 'self', label: '仅本人 (self)' },
                      { value: 'group', label: '本支持组 (group)' },
                      { value: 'department', label: '本部门 (department)' },
                      { value: 'all', label: '全局可见 (all)' },
                      { value: 'tenant', label: '租户隔离 (tenant)' },
                    ]}
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">角色描述</label>
                <input value={editingRole.description || ''} onChange={(e) => setEditingRole({ ...editingRole, description: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1.5">功能权限勾选矩阵</label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 p-3 rounded-lg bg-slate-50 border border-slate-200 max-h-56 overflow-y-auto">
                  {ALL_PERMISSIONS.map((perm) => {
                    const checked = (editingRole.permissions || []).includes(perm.code);
                    return (
                      <label key={perm.code} className="flex items-center gap-1.5 p-1 rounded hover:bg-white cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...(editingRole.permissions || []), perm.code]
                              : (editingRole.permissions || []).filter((p) => p !== perm.code);
                            setEditingRole({ ...editingRole, permissions: next });
                          }}
                        />
                        <span className="truncate">{perm.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button type="button" onClick={() => setEditingRole(null)} className="px-3 py-1.5 text-slate-600 rounded-md hover:bg-slate-100">取消</button>
                <button type="submit" className="px-4 py-1.5 font-medium rounded-md btn-brand">保存角色权限</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
