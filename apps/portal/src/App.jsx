import React, { useEffect, useState } from 'react';
import {
  Sparkles,
  Home,
  Layers,
  AlertCircle,
  Ticket,
  CheckCircle2,
  LogOut,
  ExternalLink,
  FlaskConical,
  ChevronDown,
  UserCheck,
} from 'lucide-react';
import {
  apiFetch,
  getToken,
  setToken,
  initSandboxFromUrl,
  applyThemeTokens,
  loadDynamicWidgets,
} from './api';
import LoginPage from './pages/LoginPage';
import HomePage from './pages/HomePage';
import CatalogPage from './pages/CatalogPage';
import ReportIssuePage from './pages/ReportIssuePage';
import MyTicketsPage from './pages/MyTicketsPage';
import MyApprovalsPage from './pages/MyApprovalsPage';
import SpotlightPage from './pages/SpotlightPage';

export default function App() {
  const [sandboxSessionId] = useState(() => initSandboxFromUrl());
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(true);
  const [extensions, setExtensions] = useState(null);
  const [widgets, setWidgets] = useState({});
  const [route, setRoute] = useState({ page: 'home', params: {} });
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [demoUsers, setDemoUsers] = useState([]);
  const [showUserMenu, setShowUserMenu] = useState(false);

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
        const [me, demos] = await Promise.all([
          apiFetch('/api/auth/me'),
          apiFetch('/api/auth/demo-users').catch(() => ({ users: [] })),
        ]);
        setUser(me.user);
        setPendingApprovals(me.pendingApprovals || 0);
        setDemoUsers((demos.users || []).filter((u) => ['emp1', 'manager', 'emp2', 'admin'].includes(u.username)));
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
      if (evt.key === 'Escape') setShowUserMenu(false);
    };
    window.addEventListener('message', onMessage);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  async function handleLogin(loggedUser) {
    setUser(loggedUser);
    const [me, demos] = await Promise.all([
      apiFetch('/api/auth/me'),
      apiFetch('/api/auth/demo-users').catch(() => ({ users: [] })),
    ]);
    setPendingApprovals(me.pendingApprovals || 0);
    setDemoUsers((demos.users || []).filter((u) => ['emp1', 'manager', 'emp2', 'admin'].includes(u.username)));
    setRoute({ page: 'home', params: {} });
  }

  async function switchDemoUser(username) {
    const data = await apiFetch('/api/auth/login', { method: 'POST', body: { username, password: '123456' } });
    setToken(data.token);
    setShowUserMenu(false);
    await handleLogin(data.user);
  }

  function logout() {
    setToken('');
    setUser(null);
    setShowUserMenu(false);
  }

  function navigate(page, params = {}) {
    setRoute({ page, params });
  }

  if (booting) {
    return <div className="min-h-screen flex items-center justify-center text-xs text-slate-500">正在加载自助服务门户...</div>;
  }

  if (!user) {
    return <LoginPage extensions={extensions} onLoginSuccess={handleLogin} />;
  }

  const navItems = [
    { id: 'home', label: '首页', icon: Home },
    { id: 'catalog', label: '服务目录', icon: Layers },
    { id: 'report-issue', label: '故障报修', icon: AlertCircle },
    { id: 'my-tickets', label: '我的工单', icon: Ticket },
    { id: 'my-approvals', label: '待我审批', icon: CheckCircle2, badge: pendingApprovals },
  ];

  const isAgent = user.role_code === 'admin' || user.permissions?.includes('console:access');

  return (
    <div className="min-h-screen flex flex-col bg-[#fafafa]">
      {sandboxSessionId && (
        <div className="bg-amber-600 text-white px-4 py-1 text-[11px] font-medium flex items-center justify-center gap-2">
          <FlaskConical className="w-3.5 h-3.5" />
          DWP 门户沙盒隔离预览（{sandboxSessionId}）
        </div>
      )}

      <header className="bg-white/95 backdrop-blur border-b border-zinc-200/80 sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6 h-full">
            <button onClick={() => navigate('home')} className="flex items-center gap-2 shrink-0">
              <div className="w-7 h-7 rounded-lg bg-zinc-950 text-white flex items-center justify-center">
                <Sparkles className="w-3.5 h-3.5" />
              </div>
              <span className="text-sm font-semibold text-zinc-950 tracking-tight">
                {extensions?.theme?.portalTitle || 'IT 自助服务门户'}
              </span>
            </button>

            <nav className="hidden md:flex items-center gap-1 h-full">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = route.page === item.id || (item.id === 'home' && route.page === 'spotlight');
                return (
                  <button
                    key={item.id}
                    onClick={() => navigate(item.id)}
                    className={`h-full px-3 text-xs font-medium border-b-2 flex items-center gap-1.5 transition ${
                      active ? 'border-zinc-950 text-zinc-950' : 'border-transparent text-zinc-500 hover:text-zinc-950'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" strokeWidth={1.8} />
                    {item.label}
                    {item.badge > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-bold leading-none">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-3 relative">
            {isAgent && !sandboxSessionId && (
              <a
                href="http://localhost:5173"
                target="_blank"
                rel="noreferrer"
                className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 hover:bg-slate-50 text-[11px] font-medium text-slate-600"
              >
                运维台 <ExternalLink className="w-3 h-3" />
              </a>
            )}
            <button
              onClick={() => setShowUserMenu((v) => !v)}
              className="flex items-center gap-2 px-2 py-1 rounded-md hover:bg-slate-100"
            >
              <div
                className="w-7 h-7 rounded-full text-white text-xs font-semibold flex items-center justify-center"
                style={{ backgroundColor: user.avatar_color || '#2563eb' }}
              >
                {user.full_name.slice(0, 1)}
              </div>
              <span className="hidden sm:inline text-xs font-medium text-slate-700">{user.full_name}</span>
              <ChevronDown className="w-3 h-3 text-slate-400" />
            </button>

            {showUserMenu && (
              <div className="absolute right-0 top-10 w-52 bg-white rounded-lg shadow-xl border border-slate-200 py-1.5 z-50 text-xs">
                <div className="px-3 py-2 border-b border-slate-100">
                  <div className="font-semibold text-slate-900">{user.full_name}</div>
                  <div className="text-[11px] text-slate-500">{user.department_name || user.role_name}</div>
                </div>
                {demoUsers.length > 0 && (
                  <div className="py-1 border-b border-slate-100">
                    <div className="px-3 py-1 text-[10px] font-semibold uppercase text-slate-400 flex items-center gap-1">
                      <UserCheck className="w-3 h-3" /> 切换体验身份
                    </div>
                    {demoUsers.map((du) => (
                      <button
                        key={du.id}
                        onClick={() => switchDemoUser(du.username)}
                        className={`w-full px-3 py-1.5 text-left hover:bg-slate-50 flex justify-between ${du.username === user.username ? 'text-brand font-semibold' : 'text-slate-700'}`}
                      >
                        <span>{du.full_name}</span>
                        <span className="text-[10px] text-slate-400">{du.username}</span>
                      </button>
                    ))}
                  </div>
                )}
                <button onClick={logout} className="w-full px-3 py-2 text-left text-rose-600 hover:bg-rose-50 flex items-center gap-2">
                  <LogOut className="w-3.5 h-3.5" /> 退出登录
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-6 pb-24 md:pb-8">
        {route.page === 'home' && <HomePage user={user} extensions={extensions} widgets={widgets} onNavigate={navigate} />}
        {route.page === 'catalog' && (
          <CatalogPage
            extensions={extensions}
            initialSearch={route.params?.search || ''}
            initialOfferingId={route.params?.offeringId || null}
            onNavigate={navigate}
          />
        )}
        {route.page === 'spotlight' && (
          <SpotlightPage user={user} topic={route.params?.topic || 'refresh-2026'} onNavigate={navigate} />
        )}
        {route.page === 'report-issue' && <ReportIssuePage user={user} extensions={extensions} onNavigate={navigate} />}
        {route.page === 'my-tickets' && (
          <MyTicketsPage initialType={route.params?.selectType} initialId={route.params?.selectId} />
        )}
        {route.page === 'my-approvals' && <MyApprovalsPage onCountChange={setPendingApprovals} />}
      </main>

      {/* Mobile & Small Tablet Native-Style Bottom Tab Navigation */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 bg-white/95 backdrop-blur border-t border-slate-200 z-40 grid grid-cols-5 h-16 px-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = route.page === item.id;
          return (
            <button
              key={item.id}
              onClick={() => navigate(item.id)}
              className={`relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition ${
                active ? 'text-brand' : 'text-slate-500'
              }`}
            >
              <div className="relative">
                <Icon className="w-5 h-5" />
                {item.badge > 0 && (
                  <span className="absolute -top-1 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-white text-[9px] font-bold flex items-center justify-center">
                    {item.badge}
                  </span>
                )}
              </div>
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
