import React, { useEffect, useState } from 'react';
import {
  FolderSync,
  Megaphone,
  ShieldCheck,
  Activity,
  Trash2,
  Play,
  Plus,
  CheckCircle2,
  Cpu,
  KeyRound,
} from 'lucide-react';
import { apiFetch } from '../api';
import { NiceSelect, formatDateTime } from './UiBits';
import { showToast } from './AppDialog';

export function DirectorySyncTab() {
  const [configs, setConfigs] = useState([]);
  const [form, setForm] = useState({ provider: 'ad', name: '', endpoint_url: 'ldaps://ad.corp.local:636', base_dn: 'DC=corp,DC=local', bind_dn: '', cron_expr: '0 */4 * * *' });

  async function load() {
    const r = await apiFetch('/api/admin/directory-sync');
    setConfigs(r.configs || []);
  }
  useEffect(() => { load(); }, []);

  async function addConfig(e) {
    e.preventDefault();
    await apiFetch('/api/admin/directory-sync', { method: 'POST', body: form });
    setForm({ provider: 'ad', name: '', endpoint_url: 'ldaps://ad.corp.local:636', base_dn: 'DC=corp,DC=local', bind_dn: '', cron_expr: '0 */4 * * *' });
    showToast('已新增企业目录同步源', 'success');
    load();
  }

  async function runTest(id) {
    const r = await apiFetch(`/api/admin/directory-sync/${id}/test-sync`, { method: 'POST' });
    showToast(r.summary, 'success');
    load();
  }

  return (
    <div className="space-y-4">
      <form onSubmit={addConfig} className="panel p-4 grid grid-cols-1 md:grid-cols-6 gap-3 items-end text-xs">
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">目录类型</label>
          <NiceSelect value={form.provider} onChange={(v) => setForm({ ...form, provider: v })} placeholder="" options={[{ value: 'ad', label: 'Active Directory (LDAPS)' }, { value: 'aad', label: 'Azure AD / Entra ID' }, { value: 'ldap', label: 'OpenLDAP' }]} />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">连接名称 *</label>
          <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="如 集团 AD 主域" className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
        </div>
        <div className="md:col-span-2">
          <label className="block text-[11px] text-slate-500 mb-1">端点地址 (Endpoint) *</label>
          <input required value={form.endpoint_url} onChange={(e) => setForm({ ...form, endpoint_url: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md font-mono" />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">Base DN</label>
          <input value={form.base_dn} onChange={(e) => setForm({ ...form, base_dn: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md font-mono" />
        </div>
        <button type="submit" className="py-1.5 font-medium rounded-md btn-brand">+ 新增目录源</button>
      </form>

      <div className="space-y-2.5">
        {configs.map((c) => (
          <div key={c.id} className="panel p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <FolderSync className="w-4 h-4 text-brand" />
                <span className="text-sm font-semibold text-slate-900">{c.name}</span>
                <span className="uppercase font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{c.provider}</span>
                <span className="font-mono text-[10px] text-slate-400">Cron: {c.cron_expr}</span>
              </div>
              <div className="font-mono text-[11px] text-slate-500">{c.endpoint_url} · {c.base_dn}</div>
              {c.last_sync_summary && (
                <div className="text-[11px] text-emerald-700 bg-emerald-50/70 px-2.5 py-1 rounded inline-block">
                  {c.last_sync_summary} {c.last_sync_at ? `(${formatDateTime(c.last_sync_at)})` : ''}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs mr-2">
                <input
                  type="checkbox"
                  checked={Boolean(c.enabled)}
                  onChange={async (e) => {
                    await apiFetch(`/api/admin/directory-sync/${c.id}`, { method: 'PATCH', body: { enabled: e.target.checked } });
                    load();
                  }}
                />
                自动同步
              </label>
              <button onClick={() => runTest(c.id)} className="px-3 py-1.5 rounded-md btn-brand flex items-center gap-1">
                <Play className="w-3.5 h-3.5" /> 测试并同步预览
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AnnouncementsTab() {
  const [list, setList] = useState([]);
  const [form, setForm] = useState({ title: '', content: '', level: 'info', start_at: '', end_at: '', is_pinned: false });

  async function load() {
    const r = await apiFetch('/api/admin/announcements');
    setList(r.announcements || []);
  }
  useEffect(() => { load(); }, []);

  async function createAnn(e) {
    e.preventDefault();
    await apiFetch('/api/admin/announcements', { method: 'POST', body: form });
    setForm({ title: '', content: '', level: 'info', start_at: '', end_at: '', is_pinned: false });
    showToast('已发布定时门户公告（DWP 门户顶部胶囊实时生效）', 'success');
    load();
  }

  return (
    <div className="space-y-4">
      <form onSubmit={createAnn} className="panel p-4 space-y-3 text-xs">
        <div className="font-semibold text-slate-800 flex items-center gap-1.5">
          <Megaphone className="w-4 h-4 text-brand" /> 发布 DWP 门户按时间窗口生效的定时公告
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="md:col-span-2">
            <label className="block text-[11px] text-slate-500 mb-1">公告标题 *</label>
            <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="如：本周五 22:00 ERP 系统例行维护" className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">级别</label>
            <NiceSelect value={form.level} onChange={(v) => setForm({ ...form, level: v })} placeholder="" options={[{ value: 'info', label: '常规通知 (蓝)' }, { value: 'warning', label: '维护告警 (橙)' }, { value: 'success', label: '活动推广 (绿)' }]} />
          </div>
          <div className="flex items-end gap-2">
            <label className="flex items-center gap-1.5 pb-1.5">
              <input type="checkbox" checked={form.is_pinned} onChange={(e) => setForm({ ...form, is_pinned: e.target.checked })} />
              置顶优先展示
            </label>
          </div>
          <div className="md:col-span-2">
            <label className="block text-[11px] text-slate-500 mb-1">详细内容</label>
            <input value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} placeholder="维护影响范围、注意事项..." className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">生效开始时间（留空立即）</label>
            <input type="datetime-local" value={form.start_at} onChange={(e) => setForm({ ...form, start_at: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">自动下线时间（留空长期）</label>
            <input type="datetime-local" value={form.end_at} onChange={(e) => setForm({ ...form, end_at: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md" />
          </div>
        </div>
        <div className="flex justify-end">
          <button type="submit" className="px-4 py-1.5 rounded-md btn-brand font-medium flex items-center gap-1">
            <Plus className="w-3.5 h-3.5" /> 发布定时公告
          </button>
        </div>
      </form>

      <div className="panel divide-y divide-slate-100 text-xs">
        {list.map((a) => (
          <div key={a.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full ${a.level === 'warning' ? 'bg-amber-500' : a.level === 'success' ? 'bg-emerald-500' : 'bg-blue-600'}`} />
                <span className="font-semibold text-slate-900">{a.title}</span>
                {a.is_pinned === 1 && <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-brand font-medium">置顶</span>}
                <span className={`text-[10px] px-1.5 py-0.5 rounded ${a.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-400'}`}>
                  {a.is_active ? '生效中' : '已停用'}
                </span>
              </div>
              <div className="text-slate-500">{a.content}</div>
              <div className="text-[10px] text-slate-400 font-mono">
                生效窗口：{a.start_at ? formatDateTime(a.start_at) : '立即'} ~ {a.end_at ? formatDateTime(a.end_at) : '长期有效'}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={async () => { await apiFetch(`/api/admin/announcements/${a.id}`, { method: 'PATCH', body: { is_active: !a.is_active } }); load(); }}
                className="px-2.5 py-1 rounded border border-slate-200 hover:bg-slate-50"
              >
                {a.is_active ? '下线' : '启用'}
              </button>
              <button
                onClick={async () => { await apiFetch(`/api/admin/announcements/${a.id}`, { method: 'DELETE' }); load(); }}
                className="p-1.5 text-slate-400 hover:text-rose-600"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AiGovernanceTab() {
  const [data, setData] = useState(null);
  const [sampleText, setSampleText] = useState('请联系张明 13800138001，邮箱 zhangming@corp.local，密钥 sk-demo1234567890');
  const [testRes, setTestRes] = useState(null);

  async function load() {
    setData(await apiFetch('/api/admin/ai-usage'));
  }
  useEffect(() => { load(); }, []);

  if (!data) return <div className="p-6 text-xs text-slate-400">加载 AI 治理与用量看板...</div>;

  async function togglePii(patch) {
    const next = { ...data.piiConfig, ...patch };
    await apiFetch('/api/admin/settings/ai-pii', { method: 'PUT', body: next });
    showToast('AI 出站 PII 脱敏策略已更新', 'success');
    load();
  }

  async function runPiiTest() {
    const r = await apiFetch('/api/admin/settings/ai-pii/test', { method: 'POST', body: { text: sampleText } });
    setTestRes(r);
  }

  const s = data.summary || {};

  return (
    <div className="space-y-4 text-xs">
      {/* KPI Band */}
      <div className="panel grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        {[
          { label: '累计模型调用', value: s.calls },
          { label: '累计 Token 消耗', value: (s.totalTokens || 0).toLocaleString() },
          { label: 'Prompt / Completion', value: `${(s.promptTokens || 0).toLocaleString()} / ${(s.completionTokens || 0).toLocaleString()}` },
          { label: '出站 PII 拦截脱敏', value: `${s.totalPiiRedacted || 0} 处`, accent: 'text-emerald-700' },
          { label: '平均推理延迟', value: `${s.avgLatencyMs || 0} ms` },
        ].map((m) => (
          <div key={m.label} className="p-4">
            <div className="text-[11px] text-slate-500">{m.label}</div>
            <div className={`text-xl font-bold tabular-nums mt-1 ${m.accent || 'text-slate-900'}`}>{m.value}</div>
          </div>
        ))}
      </div>

      {/* PII Redaction Control + Live Tester */}
      <div className="panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold text-slate-900 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-600" /> AI 出站网关 PII 自动脱敏与回显还原（强制生效于外部 LLM 请求）
          </div>
          <label className="flex items-center gap-2 font-medium text-slate-800">
            <input type="checkbox" checked={Boolean(data.piiConfig?.enabled)} onChange={(e) => togglePii({ enabled: e.target.checked })} />
            全局启用 PII 脱敏网关
          </label>
        </div>

        <div className="flex flex-wrap gap-4 text-slate-700">
          {[
            ['maskPhone', '脱敏手机号 ([PHONE_n])'],
            ['maskEmail', '脱敏企业邮箱 ([EMAIL_n])'],
            ['maskIdCard', '脱敏身份证号 ([ID_CARD_n])'],
            ['maskSecret', '脱敏 API Key / Bearer Token ([SECRET_n])'],
          ].map(([k, label]) => (
            <label key={k} className="flex items-center gap-1.5">
              <input type="checkbox" checked={Boolean(data.piiConfig?.[k])} onChange={(e) => togglePii({ [k]: e.target.checked })} />
              {label}
            </label>
          ))}
        </div>

        <div className="pt-2 border-t border-slate-100 flex gap-2">
          <input value={sampleText} onChange={(e) => setSampleText(e.target.value)} className="flex-1 px-3 py-1.5 border border-slate-200 rounded-md font-mono text-[11px]" />
          <button onClick={runPiiTest} className="px-3.5 py-1.5 rounded-md btn-brand font-medium shrink-0">在线测试脱敏效果</button>
        </div>
        {testRes && (
          <div className="p-3 rounded-lg bg-emerald-50/70 border border-emerald-200 space-y-1 font-mono text-[11px]">
            <div className="text-emerald-900 font-semibold">出站脱敏后文本（拦截 {testRes.count} 处敏感信息）：</div>
            <div className="text-slate-800">{testRes.redacted}</div>
          </div>
        )}
      </div>

      {/* Recent AI Calls */}
      <div className="panel overflow-x-auto">
        <div className="px-4 py-2.5 border-b border-slate-100 font-semibold text-slate-800 flex items-center gap-1.5">
          <Cpu className="w-4 h-4 text-slate-500" /> 最近大模型调用与 Token 审计日志
        </div>
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <th className="py-2 px-3">时间</th>
              <th className="py-2 px-3">场景</th>
              <th className="py-2 px-3">模型</th>
              <th className="py-2 px-3">Tokens (P/C/总)</th>
              <th className="py-2 px-3">PII 脱敏</th>
              <th className="py-2 px-3">延迟</th>
              <th className="py-2 px-3">状态</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(data.logs || []).length === 0 ? (
              <tr><td colSpan={7} className="p-8 text-center text-slate-400">暂无外部大模型调用记录（在 AI 配置沙盒或 AI 流程生成中调用后自动记录）</td></tr>
            ) : (
              data.logs.map((lg) => (
                <tr key={lg.id}>
                  <td className="py-2 px-3 text-slate-500 tabular-nums">{formatDateTime(lg.created_at)}</td>
                  <td className="py-2 px-3 font-mono text-slate-700">{lg.feature}</td>
                  <td className="py-2 px-3 font-medium text-slate-800">{lg.model_name} ({lg.model_id})</td>
                  <td className="py-2 px-3 font-mono">{lg.prompt_tokens} / {lg.completion_tokens} / <strong>{lg.total_tokens}</strong></td>
                  <td className="py-2 px-3 font-mono text-emerald-700">{lg.pii_redacted_count} 处</td>
                  <td className="py-2 px-3 font-mono text-slate-500">{lg.latency_ms} ms</td>
                  <td className="py-2 px-3">{lg.status === 'ok' ? <span className="text-emerald-600 font-semibold">OK</span> : <span className="text-rose-600">ERR</span>}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function SystemHealthTab() {
  const [data, setData] = useState(null);
  useEffect(() => { apiFetch('/api/admin/system-health').then(setData); }, []);

  if (!data) return <div className="p-6 text-xs text-slate-400">加载系统运行态势...</div>;
  const { runtime, counts, license } = data;

  return (
    <div className="space-y-4 text-xs">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="panel p-4 space-y-3">
          <div className="font-semibold text-slate-900 flex items-center gap-1.5">
            <Activity className="w-4 h-4 text-emerald-600" /> 运行时健康探针（Runtime Health）
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100"><div className="text-[10px] text-slate-400">Node 运行时</div><div className="font-mono font-bold text-slate-900 mt-0.5">{runtime.nodeVersion} ({runtime.platform}/{runtime.arch})</div></div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100"><div className="text-[10px] text-slate-400">连续运行时长</div><div className="font-mono font-bold text-emerald-700 mt-0.5">{Math.floor(runtime.uptimeSeconds / 60)}m {runtime.uptimeSeconds % 60}s</div></div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100"><div className="text-[10px] text-slate-400">RSS / Heap 内存</div><div className="font-mono font-bold text-slate-900 mt-0.5">{runtime.rssMB} MB / {runtime.heapUsedMB} MB</div></div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100"><div className="text-[10px] text-slate-400">数据实体规模</div><div className="font-mono text-slate-700 mt-0.5">{counts.incidents} 事件 · {counts.changes} 变更 · {counts.cis} CI · {counts.workflows} 流程</div></div>
          </div>
        </div>

        <div className="panel p-4 space-y-3">
          <div className="font-semibold text-slate-900 flex items-center gap-1.5">
            <KeyRound className="w-4 h-4 text-brand" /> 商业许可治理（Enterprise License）
          </div>
          <div className="space-y-1.5">
            <div className="flex justify-between"><span className="text-slate-500">许可版本</span><span className="font-semibold text-slate-900">{license.edition}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">授权主体</span><span className="font-medium text-slate-800">{license.licensedTo}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">坐席 / CMDB 额度</span><span className="font-mono text-slate-800">{counts.users} / {license.maxAgents} 坐席 · {counts.cis} / {license.maxCis} CI</span></div>
            <div className="flex justify-between"><span className="text-slate-500">有效期至</span><span className="font-mono text-emerald-700 font-semibold">{license.expiresAt}</span></div>
          </div>
          <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
            {(license.modules || []).map((m) => (
              <span key={m} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-medium">
                <CheckCircle2 className="w-3 h-3" /> {m}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
