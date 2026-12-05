import React, { useEffect, useState } from 'react';
import { Shield, ChevronDown, ArrowRight } from 'lucide-react';
import { apiFetch, setToken } from '../api';

export default function LoginPage({ extensions, onLoginSuccess }) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('123456');
  const [demoUsers, setDemoUsers] = useState([]);
  const [showDemoPicker, setShowDemoPicker] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch('/api/auth/demo-users')
      .then((d) => setDemoUsers((d.users || []).filter((u) => u.role_code !== 'employee')))
      .catch(() => {});
  }, []);

  async function doLogin(u = username, p = password) {
    setError('');
    setLoading(true);
    try {
      const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: { username: u, password: p },
      });
      if (!data.user?.permissions?.includes('console:access') && data.user?.role_code !== 'admin') {
        setError('普通员工请前往员工自助门户（localhost:5174）登录');
        setLoading(false);
        return;
      }
      setToken(data.token);
      onLoginSuccess(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  const brandName = extensions?.theme?.brandName || 'NovaITSM';

  return (
    <div className="min-h-screen dot-grid-bg flex flex-col justify-between p-6">
      <div className="flex items-center justify-between max-w-5xl w-full mx-auto">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-md bg-[#0f172a] text-white flex items-center justify-center">
            <Shield className="w-4 h-4" />
          </div>
          <span className="text-sm font-bold text-slate-900 tracking-tight">{brandName}</span>
          <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-600 font-medium">Service Desk</span>
        </div>
        <a href="http://localhost:5174" target="_blank" rel="noreferrer" className="text-xs text-slate-500 hover:text-slate-900">
          员工自助门户 (DWP) →
        </a>
      </div>

      <div className="w-full max-w-[380px] mx-auto my-auto py-8 space-y-5">
        <div className="space-y-1">
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">登录运维工作台</h1>
          <p className="text-xs text-slate-500">使用企业域账号或平台账号进入 ITSM 服务台</p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            doLogin();
          }}
          className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 space-y-4"
        >
          {error && (
            <div className="p-2.5 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-700">
              {error}
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">用户名</label>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
              placeholder="输入账号"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">密码</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
              placeholder="输入密码"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-md text-xs font-semibold btn-brand flex items-center justify-center gap-1.5"
          >
            {loading ? '正在验证...' : '登录'}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </form>

        {demoUsers.length > 0 && (
          <div className="text-center">
            <button
              type="button"
              onClick={() => setShowDemoPicker((v) => !v)}
              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800"
            >
              预置账号快速切换 <ChevronDown className={`w-3.5 h-3.5 transition ${showDemoPicker ? 'rotate-180' : ''}`} />
            </button>
            {showDemoPicker && (
              <div className="mt-2 bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 text-left shadow-sm">
                {demoUsers.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => doLogin(u.username, '123456')}
                    className="w-full px-3 py-2 hover:bg-slate-50 flex items-center justify-between text-xs"
                  >
                    <span className="font-medium text-slate-800">
                      {u.full_name} <span className="font-mono text-slate-400">({u.username})</span>
                    </span>
                    <span className="text-[11px] text-slate-500">{u.role_name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="text-center text-[11px] text-slate-400">
        © 2026 {brandName} · Enterprise IT Service Management
      </div>
    </div>
  );
}
