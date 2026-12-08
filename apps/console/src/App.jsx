import React, { useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Flame,
  ClipboardList,
  CheckSquare,
  BarChart3,
  Wrench,
  Sparkles,
  Bell,
  LogOut,
  ExternalLink,
  Shield,
  FlaskConical,
  Search,
  Plus,
  X,
  ChevronDown,
  UserCheck,
  Stamp,
  MoreHorizontal,
  BookOpen,
  GitPullRequest,
  GitBranch,
  Bug,
  Server,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import {
  apiFetch,
  getToken,
  setToken,
  initSandboxFromUrl,
  applyThemeTokens,
  loadDynamicWidgets,
} from './api';
import { PriorityBadge, StatusBadge } from './components/UiBits';
import { AppDialogHost, showToast } from './components/AppDialog';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import IncidentsPage from './pages/IncidentsPage';
import IncidentDetailPage from './pages/IncidentDetailPage';
import RequestsPage from './pages/RequestsPage';
import RequestDetailPage from './pages/RequestDetailPage';
import TasksPage from './pages/TasksPage';
import TaskDetailPage from './pages/TaskDetailPage';
import ApprovalsPage from './pages/ApprovalsPage';
import ExternalApprovePage from './pages/ExternalApprovePage';
import ReportsPage from './pages/ReportsPage';
import AdminPage from './pages/AdminPage';
import AiStudioPage from './pages/AiStudioPage';
import CmdbPage from './pages/CmdbPage';
import WorkflowsPage from './pages/WorkflowsPage';
import ChangesPage from './pages/ChangesPage';
import ChangeDetailPage from './pages/ChangeDetailPage';

const PAGE_LABELS = {
  dashboard: '首页',
  incidents: '事件管理',
  requests: '服务请求',
  approvals: '审批中心',
  changes: '变更管理',
  cmdb: 'CMDB 拓扑',
  workflows: '流程引擎',
  tasks: '任务队列',
  reports: '运营报表',
  admin: '平台设置',
  'ai-studio': 'AI 配置沙盒',
};

const INITIAL_TABS = [{ key: 'dashboard', page: 'dashboard', params: {}, label: '首页', pinned: true }];

export default function App() {
  const [approveToken] = useState(() => new URLSearchParams(window.location.search).get('approveToken') || '');
  const [sandboxSessionId] = useState(() => initSandboxFromUrl());
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(true);
  const [extensions, setExtensions] = useState(null);
  const [widgets, setWidgets] = useState({});
  const [lookups, setLookups] = useState(null);
  const [demoUsers, setDemoUsers] = useState([]);

  // True Keep-Alive All-Page Multi-Tab Workspace (Ivanti / ServiceNow pattern)
  const [tabs, setTabs] = useState(INITIAL_TABS);
  const [activeTabKey, setActiveTabKey] = useState('dashboard');

  const [unreadCount, setUnreadCount] = useState(0);
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [showNotifs, setShowNotifs] = useState(false);
  const [notifList, setNotifList] = useState([]);
  const [showCreateMenu, setShowCreateMenu] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showMoreNav, setShowMoreNav] = useState(false);

  // ResizeObserver adaptive top nav (Priority+ Smart IT pattern: auto-fits laptop vs wide monitor!)
  const navContainerRef = useRef(null);
  const tabsScrollRef = useRef(null);
  const [visibleNavCount, setVisibleNavCount] = useState(6);

  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState({ incidents: [], requests: [], changes: [], cis: [] });

  async function loadExtensionsRuntime() {
    const ext = await apiFetch('/api/extensions/bundle');
    setExtensions(ext);
    applyThemeTokens(ext.theme);
    const loadedWidgets = await loadDynamicWidgets(ext.version);
    setWidgets(loadedWidgets);
  }

  async function bootstrap() {
    setBooting(true);
    try {
      await loadExtensionsRuntime();
      if (getToken()) {
        const [me, lk, demos] = await Promise.all([
          apiFetch('/api/auth/me'),
          apiFetch('/api/auth/lookups'),
          apiFetch('/api/auth/demo-users').catch(() => ({ users: [] })),
        ]);
        setUser(me.user);
        setUnreadCount(me.unreadNotifications || 0);
        setPendingApprovals(me.pendingApprovals || 0);
        setLookups(lk);
        setDemoUsers((demos.users || []).filter((u) => u.role_code !== 'employee'));
      }
    } catch {
      setToken('');
      setUser(null);
    } finally {
      setBooting(false);
    }
  }

  useEffect(() => {
    bootstrap();
    const onMessage = (evt) => {
      if (evt.data?.type === 'SANDBOX_RELOAD') loadExtensionsRuntime();
    };
    const onKeyDown = (evt) => {
      if ((evt.metaKey || evt.ctrlKey) && evt.key.toLowerCase() === 'k') {
        evt.preventDefault();
        setShowSearch((v) => !v);
      } else if (evt.key === 'Escape') {
        setShowSearch(false);
        setShowCreateMenu(false);
        setShowUserMenu(false);
        setShowNotifs(false);
        setShowMoreNav(false);
      }
    };
    window.addEventListener('message', onMessage);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  useEffect(() => {
    // Keep active tab scrolled cleanly into view (e.g., when clicking 平台设置 wrench)
    const activeEl = tabsScrollRef.current?.querySelector('[data-active-tab="true"]');
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }
  }, [activeTabKey, tabs.length]);

  useEffect(() => {
    const el = navContainerRef.current;
    if (!el) return;
    const recalc = () => {
      const avail = el.clientWidth;
      // Reserve ~86px for "更多 ▾" button; each nav item is ~104px
      const MORE_BTN_W = 86;
      const ITEM_W = 104;
      const count = Math.max(2, Math.floor((avail - MORE_BTN_W) / ITEM_W));
      setVisibleNavCount(count);
    };
    recalc();
    const ro = new ResizeObserver(recalc);
    ro.observe(el);
    return () => ro.disconnect();
  }, [user]);

  useEffect(() => {
    if (!showSearch || !user) return;
    const timer = setTimeout(async () => {
      try {
        const q = encodeURIComponent(searchQuery.trim());
        const [incR, reqR, chgR, ciR] = await Promise.all([
          apiFetch(`/api/incidents?view=all&status=all&search=${q}`),
          apiFetch(`/api/requests?view=all&search=${q}`),
          apiFetch(`/api/changes?status=all&search=${q}`).catch(() => ({ changes: [] })),
          apiFetch(`/api/cmdb/cis?search=${q}`).catch(() => ({ cis: [] })),
        ]);
        setSearchResults({
          incidents: (incR.incidents || []).slice(0, 5),
          requests: (reqR.requests || []).slice(0, 4),
          changes: (chgR.changes || []).slice(0, 4),
          cis: (ciR.cis || []).slice(0, 4),
        });
      } catch {}
    }, 150);
    return () => clearTimeout(timer);
  }, [showSearch, searchQuery, user]);

  async function handleLoginSuccess(loggedInUser) {
    setUser(loggedInUser);
    if (!extensions) await loadExtensionsRuntime().catch(() => {});
    const [me, lk, demos] = await Promise.all([
      apiFetch('/api/auth/me'),
      apiFetch('/api/auth/lookups'),
      apiFetch('/api/auth/demo-users').catch(() => ({ users: [] })),
    ]);
    setUnreadCount(me.unreadNotifications || 0);
    setPendingApprovals(me.pendingApprovals || 0);
    setLookups(lk);
    setDemoUsers((demos.users || []).filter((u) => u.role_code !== 'employee'));
    setTabs(INITIAL_TABS);
    setActiveTabKey('dashboard');
  }

  async function switchDemoAccount(username) {
    try {
      const data = await apiFetch('/api/auth/login', { method: 'POST', body: { username, password: '123456' } });
      setToken(data.token);
      setShowUserMenu(false);
      await handleLoginSuccess(data.user);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function handleLogout() {
    setToken('');
    setUser(null);
    setTabs(INITIAL_TABS);
    setActiveTabKey('dashboard');
  }

  function navigate(page, params = {}) {
    const isDetail = page === 'incident-detail' || page === 'request-detail' || page === 'task-detail' || page === 'change-detail';
    const key = isDetail ? `${page}:${params.id}` : page;
    const label = isDetail
      ? params.ticketNo || (page === 'incident-detail' ? `INC #${params.id}` : page === 'task-detail' ? `TSK #${params.id}` : page === 'change-detail' ? `CHG #${params.id}` : `REQ #${params.id}`)
      : PAGE_LABELS[page] || page;

    setTabs((prev) => {
      const existing = prev.find((t) => t.key === key);
      if (existing) {
        // Update params (e.g. openCreate trigger token or refreshed ticketNo) without unmounting!
        return prev.map((t) =>
          t.key === key
            ? {
                ...t,
                label: isDetail && params.ticketNo ? params.ticketNo : t.label,
                params: { ...t.params, ...params, _triggerAt: params.openCreate ? Date.now() : t.params._triggerAt },
              }
            : t
        );
      }
      const next = [...prev, { key, page, params: { ...params, _triggerAt: params.openCreate ? Date.now() : 0 }, label, pinned: page === 'dashboard' }];
      return next.length > 12 ? [next[0], ...next.slice(-11)] : next;
    });
    setActiveTabKey(key);
    setShowSearch(false);
    setShowCreateMenu(false);
    setShowNotifs(false);
    setShowUserMenu(false);
    setShowMoreNav(false);
  }

  function updateTabLabel(page, id, ticketNo) {
    if (!ticketNo) return;
    const key = `${page}:${id}`;
    setTabs((prev) => prev.map((t) => (t.key === key ? { ...t, label: ticketNo } : t)));
  }

  function closeTab(key, e) {
    if (e) e.stopPropagation();
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.key === key);
      if (idx === -1 || prev[idx].pinned) return prev;
      const next = prev.filter((t) => t.key !== key);
      if (activeTabKey === key) {
        const fallback = next[Math.max(0, idx - 1)] || next[0];
        setActiveTabKey(fallback.key);
      }
      return next;
    });
  }

  function closeOtherTabs() {
    setTabs((prev) => prev.filter((t) => t.pinned || t.key === activeTabKey));
  }

  async function toggleNotifs() {
    const next = !showNotifs;
    setShowNotifs(next);
    setShowCreateMenu(false);
    setShowUserMenu(false);
    if (next) {
      const res = await apiFetch('/api/auth/notifications');
      setNotifList(res.notifications || []);
    }
  }

  async function markAllRead() {
    await apiFetch('/api/auth/notifications/mark-read', { method: 'POST', body: {} });
    setUnreadCount(0);
    setNotifList((prev) => prev.map((n) => ({ ...n, status: 'read' })));
  }

  // Zero-login external signed email approval page
  if (approveToken) {
    return <ExternalApprovePage token={approveToken} />;
  }

  if (booting) {
    return <div className="min-h-screen flex items-center justify-center text-xs text-slate-500">正在加载工作台...</div>;
  }

  if (!user) {
    return <LoginPage extensions={extensions} onLoginSuccess={handleLoginSuccess} />;
  }

  const brandName = extensions?.theme?.brandName || 'NovaITSM';
  const activeTab = tabs.find((t) => t.key === activeTabKey) || tabs[0];
  const navItems = [
    { id: 'dashboard', label: '首页', icon: LayoutDashboard },
    { id: 'incidents', label: '事件管理', icon: Flame },
    { id: 'requests', label: '服务请求', icon: ClipboardList },
    { id: 'approvals', label: '审批中心', icon: Stamp, badge: pendingApprovals },
    { id: 'changes', label: '变更管理', icon: GitPullRequest },
    { id: 'cmdb', label: 'CMDB 拓扑', icon: Server },
    { id: 'workflows', label: '流程引擎', icon: GitBranch },
    { id: 'tasks', label: '任务队列', icon: CheckSquare },
    { id: 'reports', label: '运营报表', icon: BarChart3 },
  ];

  function renderTabContent(tab) {
    const isEdgeToEdge = ['incidents', 'incident-detail', 'request-detail', 'task-detail', 'tasks', 'approvals', 'ai-studio', 'requests', 'cmdb', 'workflows', 'changes', 'change-detail'].includes(tab.page);
    return (
      <div
        key={tab.key}
        className={`${tab.key === activeTabKey ? 'h-full flex flex-col min-h-0' : 'hidden'} ${isEdgeToEdge ? '' : 'overflow-y-auto p-5'}`}
      >
        {tab.page === 'dashboard' && (
          <DashboardPage
            user={user}
            widgets={widgets}
            onNavigate={navigate}
            onOpenAiForPage={(p) => navigate('ai-studio', { contextPage: p })}
          />
        )}
        {tab.page === 'incidents' && (
          <IncidentsPage
            user={user}
            extensions={extensions}
            lookups={lookups}
            openCreateSignal={tab.params?._triggerAt || 0}
            onNavigate={navigate}
            onOpenAiForPage={(p) => navigate('ai-studio', { contextPage: p })}
          />
        )}
        {tab.page === 'incident-detail' && (
          <IncidentDetailPage
            incidentId={tab.params?.id}
            user={user}
            extensions={extensions}
            widgets={widgets}
            lookups={lookups}
            onLoaded={(inc) => updateTabLabel('incident-detail', inc.id, inc.ticket_no)}
            onBack={() => navigate('incidents')}
            onNavigate={navigate}
            onOpenAiForPage={(p) => navigate('ai-studio', { contextPage: p })}
          />
        )}
        {tab.page === 'requests' && (
          <RequestsPage
            user={user}
            extensions={extensions}
            lookups={lookups}
            openCreateSignal={tab.params?._triggerAt || 0}
            onNavigate={navigate}
            onOpenAiForPage={(p) => navigate('ai-studio', { contextPage: p })}
          />
        )}
        {tab.page === 'request-detail' && (
          <RequestDetailPage
            requestId={tab.params?.id}
            user={user}
            lookups={lookups}
            onLoaded={(sr) => updateTabLabel('request-detail', sr.id, sr.ticket_no)}
            onBack={() => navigate('requests')}
          />
        )}
        {tab.page === 'approvals' && <ApprovalsPage user={user} lookups={lookups} onNavigate={navigate} />}
        {tab.page === 'tasks' && <TasksPage user={user} lookups={lookups} onNavigate={navigate} />}
        {tab.page === 'task-detail' && (
          <TaskDetailPage
            taskId={tab.params?.id}
            user={user}
            lookups={lookups}
            onLoaded={(t) => updateTabLabel('task-detail', t.id, t.task_no)}
            onNavigate={navigate}
          />
        )}
        {tab.page === 'reports' && <ReportsPage />}
        {tab.page === 'cmdb' && <CmdbPage lookups={lookups} initialFocusCiId={tab.params?.focusCiId || null} onNavigate={navigate} />}
        {tab.page === 'workflows' && <WorkflowsPage lookups={lookups} />}
        {tab.page === 'changes' && <ChangesPage lookups={lookups} openCreateSignal={tab.params?._triggerAt || 0} onNavigate={navigate} />}
        {tab.page === 'change-detail' && (
          <ChangeDetailPage
            changeId={tab.params?.id}
            onLoaded={(chg) => updateTabLabel('change-detail', chg.id, chg.change_no)}
            onNavigate={navigate}
          />
        )}
        {tab.page === 'admin' && <AdminPage />}
        {tab.page === 'ai-studio' && (
          <AiStudioPage
            initialContextPage={tab.params?.contextPage || ''}
            onProductionExtensionsChanged={loadExtensionsRuntime}
          />
        )}
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-[#f4f6f9]">
      {sandboxSessionId && (
        <div className="bg-amber-600 text-white px-4 py-1 text-[11px] font-medium flex items-center justify-center gap-2 shrink-0">
          <FlaskConical className="w-3.5 h-3.5" />
          配置沙盒隔离预览（{sandboxSessionId}）· 数据与通知均已隔离，不影响生产环境
        </div>
      )}

      {/* Tier 1: Smart IT / Ivanti Adaptive Top Navigation Header (48px, ZERO horizontal scrollbar!) */}
      <header className="h-12 bg-[#0f172a] text-slate-200 px-4 flex items-center justify-between gap-3 shrink-0 border-b border-slate-800 z-30">
        {/* Left: Brand + ResizeObserver Adaptive Module Nav + Smart IT "更多 ▾" */}
        <div className="flex items-center gap-4 h-full flex-1 min-w-0">
          <button onClick={() => navigate('dashboard')} className="flex items-center gap-2 shrink-0">
            <div className="w-7 h-7 rounded-md bg-brand text-white flex items-center justify-center shadow-sm">
              <Shield className="w-4 h-4" />
            </div>
            <span className="text-[14px] font-semibold text-white tracking-tight">{brandName}</span>
          </button>

          <nav ref={navContainerRef} className="flex items-center gap-0.5 h-full flex-1 min-w-0">
            {(() => {
              const isItemActive = (item) =>
                activeTab?.page === item.id ||
                (item.id === 'incidents' && activeTab?.page === 'incident-detail') ||
                (item.id === 'requests' && activeTab?.page === 'request-detail') ||
                (item.id === 'changes' && activeTab?.page === 'change-detail') ||
                (item.id === 'tasks' && activeTab?.page === 'task-detail');

              const shownItems = navItems.slice(0, visibleNavCount);
              const overflowItems = navItems.slice(visibleNavCount);
              const overflowHasActive = overflowItems.some(isItemActive);
              const plannedModules = [
                { id: 'knowledge', label: '知识库 (Knowledge)', icon: BookOpen },
                { id: 'problem', label: '问题管理 (Problem)', icon: Bug },
              ];

              return (
                <>
                  {shownItems.map((item) => {
                    const Icon = item.icon;
                    const active = isItemActive(item);
                    return (
                      <button
                        key={item.id}
                        onClick={() => navigate(item.id)}
                        className={`relative h-full px-3 text-[12.5px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition ${
                          active ? 'text-white bg-white/[0.07]' : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span>{item.label}</span>
                        {item.badge > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[10px] font-bold leading-none tabular-nums">
                            {item.badge}
                          </span>
                        )}
                        {active && <span className="absolute left-0 right-0 bottom-0 h-[2.5px] bg-brand" />}
                      </button>
                    );
                  })}

                  {/* Smart IT Style Hierarchical "更多 ▾" Menu */}
                  <div className="relative h-full flex items-center shrink-0">
                    <button
                      onClick={() => { setShowMoreNav((v) => !v); setShowCreateMenu(false); setShowNotifs(false); setShowUserMenu(false); }}
                      className={`relative h-full px-2.5 text-[12.5px] font-medium flex items-center gap-1 whitespace-nowrap transition ${
                        overflowHasActive || showMoreNav
                          ? 'text-white bg-white/[0.07]'
                          : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]'
                      }`}
                    >
                      <MoreHorizontal className="w-4 h-4" />
                      <span>更多</span>
                      {overflowItems.length > 0 && (
                        <span className="text-[10px] px-1 rounded bg-white/10 text-slate-300 font-mono">
                          +{overflowItems.length}
                        </span>
                      )}
                      <ChevronDown className="w-3 h-3 opacity-75" />
                      {overflowHasActive && <span className="absolute left-0 right-0 bottom-0 h-[2.5px] bg-brand" />}
                    </button>

                    {showMoreNav && (
                      <div className="absolute left-0 top-12 w-56 bg-white rounded-lg shadow-xl border border-slate-200 py-1.5 z-50 text-xs text-slate-700">
                        {overflowItems.length > 0 && (
                          <div className="pb-1.5 mb-1.5 border-b border-slate-100">
                            <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                              更多业务模块
                            </div>
                            {overflowItems.map((item) => {
                              const Icon = item.icon;
                              const active = isItemActive(item);
                              return (
                                <button
                                  key={item.id}
                                  onClick={() => navigate(item.id)}
                                  className={`w-full px-3 py-2 text-left flex items-center justify-between hover:bg-slate-50 ${
                                    active ? 'text-brand font-semibold bg-blue-50/50' : 'text-slate-700'
                                  }`}
                                >
                                  <span className="flex items-center gap-2">
                                    <Icon className="w-3.5 h-3.5" /> {item.label}
                                  </span>
                                  {item.badge > 0 && (
                                    <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                                      {item.badge}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        <div>
                          <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            扩展 ITIL 模块（规划中）
                          </div>
                          {plannedModules.map((pm) => {
                            const Icon = pm.icon;
                            return (
                              <div
                                key={pm.id}
                                className="px-3 py-1.5 flex items-center justify-between text-slate-400 cursor-default"
                              >
                                <span className="flex items-center gap-2">
                                  <Icon className="w-3.5 h-3.5 opacity-70" /> {pm.label}
                                </span>
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-400">待启用</span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </>
              );
            })()}
          </nav>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setShowSearch(true)}
            className="hidden lg:flex items-center gap-2 px-2.5 py-1.5 w-52 rounded-md border border-slate-700/90 bg-slate-800/70 hover:bg-slate-800 text-xs text-slate-400 justify-between transition"
          >
            <span className="flex items-center gap-1.5 truncate">
              <Search className="w-3.5 h-3.5" /> 全局检索单号/摘要...
            </span>
            <kbd className="text-[10px] font-mono px-1 py-0.5 bg-slate-900 border border-slate-700 rounded text-slate-400">
              Ctrl K
            </kbd>
          </button>

          <div className="relative">
            <button
              onClick={() => { setShowCreateMenu((v) => !v); setShowNotifs(false); setShowUserMenu(false); }}
              className="px-2.5 py-1.5 rounded-md text-xs font-medium btn-brand flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> 新建 <ChevronDown className="w-3 h-3 opacity-80" />
            </button>
            {showCreateMenu && (
              <div className="absolute right-0 top-9 w-44 bg-white rounded-lg shadow-xl border border-slate-200 py-1 z-50 text-xs text-slate-700">
                <button onClick={() => navigate('incidents', { openCreate: true })} className="w-full px-3 py-2 text-left hover:bg-slate-50 flex items-center gap-2">
                  <Flame className="w-3.5 h-3.5 text-rose-500" /> 新建事件 (INC)
                </button>
                <button onClick={() => navigate('requests', { openCreate: true })} className="w-full px-3 py-2 text-left hover:bg-slate-50 flex items-center gap-2">
                  <ClipboardList className="w-3.5 h-3.5 text-blue-500" /> 代客提服务请求 (REQ)
                </button>
                <button onClick={() => navigate('changes', { openCreate: true })} className="w-full px-3 py-2 text-left hover:bg-slate-50 flex items-center gap-2">
                  <GitPullRequest className="w-3.5 h-3.5 text-indigo-600" /> 新建生产变更 (CHG)
                </button>
                <button onClick={() => navigate('tasks')} className="w-full px-3 py-2 text-left hover:bg-slate-50 flex items-center gap-2">
                  <CheckSquare className="w-3.5 h-3.5 text-emerald-600" /> 新建运维任务 (TSK)
                </button>
              </div>
            )}
          </div>

          {user.role_code === 'admin' && (
            <div className="flex items-center gap-1 pl-1.5 border-l border-slate-700/80">
              {!sandboxSessionId && (
                <button
                  onClick={() => navigate('ai-studio')}
                  title="AI 配置沙盒"
                  className={`px-2 py-1.5 rounded-md text-xs font-medium flex items-center gap-1 transition ${
                    activeTab?.page === 'ai-studio' ? 'bg-indigo-500 text-white' : 'text-indigo-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">AI 配置</span>
                </button>
              )}
              <button
                onClick={() => navigate('admin')}
                title="平台系统设置"
                className={`p-1.5 rounded-md transition ${
                  activeTab?.page === 'admin' ? 'bg-white/15 text-white' : 'text-slate-400 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Wrench className="w-4 h-4" />
              </button>
            </div>
          )}

          {!sandboxSessionId && (
            <a href="http://localhost:5174" target="_blank" rel="noreferrer" title="打开 DWP 自助门户" className="p-1.5 rounded-md text-slate-400 hover:bg-white/10 hover:text-white transition">
              <ExternalLink className="w-4 h-4" />
            </a>
          )}

          <div className="relative">
            <button onClick={toggleNotifs} className="relative p-1.5 rounded-md text-slate-400 hover:bg-white/10 hover:text-white transition" title="消息通知">
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute top-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>
            {showNotifs && (
              <div className="fixed right-16 top-12 w-80 bg-white rounded-lg shadow-2xl border border-slate-200 z-50 overflow-hidden text-slate-800">
                <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between">
                  <span className="text-xs font-semibold">消息通知 ({unreadCount} 未读)</span>
                  <button onClick={markAllRead} className="text-[11px] text-brand hover:underline">全部已读</button>
                </div>
                <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                  {notifList.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-400">暂无通知</div>
                  ) : (
                    notifList.map((n) => (
                      <div
                        key={n.id}
                        onClick={() => {
                          if (n.entity_type === 'incident' && n.entity_id) navigate('incident-detail', { id: n.entity_id });
                          else if (n.entity_type === 'service_request' && n.entity_id) navigate('request-detail', { id: n.entity_id });
                        }}
                        className={`p-3 text-xs cursor-pointer hover:bg-slate-50 ${n.status === 'unread' ? 'bg-blue-50/40' : ''}`}
                      >
                        <div className="font-medium text-slate-800">{n.title}</div>
                        <div className="text-slate-500 mt-0.5 leading-relaxed">{n.content}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="relative pl-1.5 border-l border-slate-700/80">
            <button
              onClick={() => { setShowUserMenu((v) => !v); setShowCreateMenu(false); setShowNotifs(false); }}
              className="flex items-center gap-2 px-1.5 py-1 rounded-md hover:bg-white/10 transition"
            >
              <div className="w-6 h-6 rounded-full flex items-center justify-center text-white text-[11px] font-semibold" style={{ backgroundColor: user.avatar_color || '#2563eb' }}>
                {user.full_name.slice(0, 1)}
              </div>
              <span className="hidden md:inline text-xs font-medium text-slate-200">{user.full_name}</span>
              <ChevronDown className="w-3 h-3 text-slate-400" />
            </button>
            {showUserMenu && (
              <div className="absolute right-0 top-9 w-56 bg-white rounded-lg shadow-xl border border-slate-200 py-1.5 z-50 text-xs text-slate-800">
                <div className="px-3 py-2 border-b border-slate-100">
                  <div className="font-semibold text-slate-900">{user.full_name}</div>
                  <div className="text-[11px] text-slate-500">{user.role_name} · {user.department_name || 'IT 运维部'}</div>
                </div>
                {demoUsers.length > 0 && (
                  <div className="py-1 border-b border-slate-100">
                    <div className="px-3 py-1 text-[10px] font-semibold uppercase text-slate-400 flex items-center gap-1">
                      <UserCheck className="w-3 h-3" /> 切换账号身份
                    </div>
                    {demoUsers.map((du) => (
                      <button
                        key={du.id}
                        onClick={() => switchDemoAccount(du.username)}
                        className={`w-full px-3 py-1.5 text-left hover:bg-slate-50 flex items-center justify-between ${du.username === user.username ? 'text-brand font-semibold' : 'text-slate-700'}`}
                      >
                        <span>{du.full_name}</span>
                        <span className="text-[10px] text-slate-400">{du.role_name}</span>
                      </button>
                    ))}
                  </div>
                )}
                <button onClick={handleLogout} className="w-full px-3 py-2 text-left text-rose-600 hover:bg-rose-50 flex items-center gap-2">
                  <LogOut className="w-3.5 h-3.5" /> 退出登录
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Tier 2: Persistent Keep-Alive Multi-Page Workspace Tabs with Left/Right Scroll Controls */}
      <div className="h-9 bg-slate-100/90 border-b border-slate-200 px-2 flex items-center justify-between gap-1.5 shrink-0 overflow-hidden">
        {tabs.length > 5 && (
          <button
            onClick={() => tabsScrollRef.current?.scrollBy({ left: -180, behavior: 'smooth' })}
            className="p-1 rounded hover:bg-slate-200 text-slate-500 shrink-0"
            title="向左滚动标签"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
        )}
        <div ref={tabsScrollRef} className="flex items-end gap-1 overflow-x-auto overflow-y-hidden h-full pt-1.5 flex-1 min-w-0">
          {tabs.map((t) => {
            const active = t.key === activeTabKey;
            const isTicket = t.page === 'incident-detail' || t.page === 'request-detail' || t.page === 'task-detail' || t.page === 'change-detail';
            return (
              <div
                key={t.key}
                data-active-tab={active ? 'true' : 'false'}
                onClick={() => setActiveTabKey(t.key)}
                className={`group h-[30px] px-3 rounded-t-md text-xs font-medium cursor-pointer flex items-center gap-1.5 whitespace-nowrap border border-b-0 transition shrink-0 ${
                  active
                    ? 'bg-white text-slate-900 border-slate-200 shadow-2xs ring-1 ring-brand/15'
                    : 'bg-slate-200/60 text-slate-600 border-transparent hover:bg-slate-200/90 hover:text-slate-900'
                }`}
              >
                <span className={isTicket ? 'font-mono text-[11px] font-semibold text-brand' : ''}>
                  {t.label}
                </span>
                {!t.pinned && (
                  <button
                    onClick={(e) => closeTab(t.key, e)}
                    title="关闭此标签页"
                    className="p-0.5 rounded hover:bg-slate-200 text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {tabs.length > 5 && (
          <button
            onClick={() => tabsScrollRef.current?.scrollBy({ left: 180, behavior: 'smooth' })}
            className="p-1 rounded hover:bg-slate-200 text-slate-500 shrink-0"
            title="向右滚动标签"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        )}

        {tabs.length > 2 && (
          <button onClick={closeOtherTabs} className="text-[11px] text-slate-400 hover:text-slate-700 shrink-0 px-1">
            关闭其他标签
          </button>
        )}
      </div>

      {/* Keep-Alive Mounted Tab Canvas */}
      <main className="flex-1 min-h-0 relative overflow-hidden">
        {tabs.map((tab) => renderTabContent(tab))}
      </main>

      {/* Ctrl+K Global Command Palette */}
      {showSearch && (
        <div onClick={() => setShowSearch(false)} className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-start justify-center pt-20 p-4">
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-xl bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-2.5">
              <Search className="w-4 h-4 text-slate-400" />
              <input
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="输入单号（INC / REQ）或关键词快速跳转..."
                className="flex-1 text-sm focus:outline-none"
              />
              <button onClick={() => setShowSearch(false)} className="text-[11px] text-slate-400 hover:text-slate-700">ESC</button>
            </div>
            <div className="max-h-96 overflow-y-auto divide-y divide-slate-100">
              {searchResults.incidents.length > 0 && (
                <div className="p-2">
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase text-slate-400">事件 (Incident)</div>
                  {searchResults.incidents.map((inc) => (
                    <button key={inc.id} onClick={() => navigate('incident-detail', { id: inc.id, ticketNo: inc.ticket_no })} className="w-full px-2.5 py-2 rounded-md hover:bg-slate-100 flex items-center justify-between gap-3 text-left">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-xs font-semibold text-brand">{inc.ticket_no}</span>
                        <PriorityBadge priority={inc.priority} />
                        <span className="text-xs text-slate-800 truncate">{inc.title}</span>
                      </div>
                      <StatusBadge status={inc.status} />
                    </button>
                  ))}
                </div>
              )}
              {searchResults.requests.length > 0 && (
                <div className="p-2">
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase text-slate-400">服务请求 (Service Request)</div>
                  {searchResults.requests.map((r) => (
                    <button key={r.id} onClick={() => navigate('request-detail', { id: r.id, ticketNo: r.ticket_no })} className="w-full px-2.5 py-2 rounded-md hover:bg-slate-100 flex items-center justify-between gap-3 text-left">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-xs font-semibold text-brand">{r.ticket_no}</span>
                        <span className="text-xs text-slate-800 truncate">{r.title}</span>
                      </div>
                      <StatusBadge status={r.status} type="request" />
                    </button>
                  ))}
                </div>
              )}
              {(searchResults.changes || []).length > 0 && (
                <div className="p-2">
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase text-slate-400">变更 (Change)</div>
                  {searchResults.changes.map((c) => (
                    <button key={c.id} onClick={() => navigate('change-detail', { id: c.id, ticketNo: c.change_no })} className="w-full px-2.5 py-2 rounded-md hover:bg-slate-100 flex items-center justify-between gap-3 text-left">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-xs font-semibold text-indigo-600">{c.change_no}</span>
                        <span className="text-xs text-slate-800 truncate">{c.title}</span>
                      </div>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{c.status}</span>
                    </button>
                  ))}
                </div>
              )}
              {(searchResults.cis || []).length > 0 && (
                <div className="p-2">
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase text-slate-400">CMDB 配置项 (CI)</div>
                  {searchResults.cis.map((ci) => (
                    <button key={ci.id} onClick={() => navigate('cmdb', { focusCiId: ci.id })} className="w-full px-2.5 py-2 rounded-md hover:bg-slate-100 flex items-center justify-between gap-3 text-left">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-xs font-semibold text-emerald-700">{ci.ci_code}</span>
                        <span className="text-xs text-slate-800 truncate">{ci.name}</span>
                      </div>
                      <span className="text-[10px] font-mono text-slate-400">{ci.ip_address || ci.layer}</span>
                    </button>
                  ))}
                </div>
              )}
              {searchResults.incidents.length === 0 && searchResults.requests.length === 0 && (searchResults.changes || []).length === 0 && (searchResults.cis || []).length === 0 && (
                <div className="p-8 text-center text-xs text-slate-400">未找到匹配记录</div>
              )}
            </div>
          </div>
        </div>
      )}
      {/* Global Enterprise Toast & Confirm/Prompt Modal Host */}
      <AppDialogHost />
    </div>
  );
}
