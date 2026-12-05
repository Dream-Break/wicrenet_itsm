import React, { useEffect, useState } from 'react';
import { Sparkles, ArrowRight, ChevronDown } from 'lucide-react';
import { apiFetch, setToken } from '../api';

export default function LoginPage({ extensions, onLoginSuccess }) {
  const [username, setUsername] = useState('emp1');
  const [password, setPassword] = useState('123456');
  const [demoUsers, setDemoUsers] = useState([]);
  const [showDemo, setShowDemo] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch('/api/auth/demo-users')
      .then((d) => {
        const preferred = ['emp1', 'manager', 'emp2', 'admin'];
        setDemoUsers((d.users || []).filter((u) => preferred.includes(u.username)));
      })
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
      setToken(data.token);
      onLoginSuccess(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen dot-grid-bg flex flex-col justify-between p-6">
      <div className="max-w-5xl w-full mx-auto flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-md bg-brand text-white flex items-center justify-center">
            <Sparkles className="w-4 h-4" />
          </div>
          <span className="text-sm font-bold text-slate-900">{extensions?.theme?.portalTitle || 'IT 自助服务门户'}</span>
        </div>
        <span className="text-xs text-slate-400">Digital Workplace</span>
      </div>

      <div className="w-full max-w-[380px] mx-auto my-auto py-8 space-y-5">
        <div className="space-y-1">
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">员工统一登录</h1>
          <p className="text-xs text-slate-500">提交 IT 故障报修、申请软件与权限、审批团队服务请求</p>
        </div>

        <form onSubmit={(e) => { e.preventDefault(); doLogin(); }} className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 space-y-4">
          {error && <div className="p-2.5 rounded-md bg-rose-50 text-xs text-rose-700 border border-rose-200">{error}</div>}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">企业账号</label>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:border-brand"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">密码</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:border-brand"
            />
          </div>
          <button type="submit" disabled={loading} className="w-full py-2.5 rounded-md text-xs font-semibold btn-brand flex items-center justify-center gap-1.5">
            {loading ? '正在登录...' : '登录门户'} <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </form>

        {demoUsers.length > 0 && (
          <div className="text-center">
            <button onClick={() => setShowDemo((v) => !v)} className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800">
              预置员工身份快速体验 <ChevronDown className={`w-3.5 h-3.5 transition ${showDemo ? 'rotate-180' : ''}`} />
            </button>
            {showDemo && (
              <div className="mt-2 bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 text-left shadow-sm">
                {demoUsers.map((u) => (
                  <button
                    key={u.id}
                    onClick={() => doLogin(u.username, '123456')}
                    className="w-full px-3 py-2 hover:bg-slate-50 flex items-center justify-between text-xs"
                  >
                    <span className="font-medium text-slate-800">{u.full_name} <span className="font-mono text-slate-400">({u.username})</span></span>
                    <span className="text-[11px] text-slate-500">{u.job_title || u.role_name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="text-center text-[11px] text-slate-400">© 2026 {extensions?.theme?.brandName || 'NovaITSM'} Digital Workplace</div>
    </div>
  );
}
