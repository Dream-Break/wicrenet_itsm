import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Laptop,
  Monitor,
  HelpCircle,
  Upload,
  X,
  ChevronDown,
  Lightbulb,
  AlertTriangle,
} from 'lucide-react';
import { apiFetch } from '../api';
import PortalSelect from '../components/PortalSelect';

const MY_DEVICES = [
  { tag: 'NB-2023-0381', name: 'ThinkPad X1 Carbon', meta: '我的主力办公本', icon: Laptop },
  { tag: 'NB-2025-0812', name: 'MacBook Pro 14"', meta: '研发测试机', icon: Monitor },
  { tag: '', name: '公共设备 / 业务系统', meta: '打印机、会议室、VPN、ERP 等', icon: HelpCircle },
];

const URGENCY_OPTIONS = [
  { value: 'low', impact: 'low', title: '普通咨询', desc: '不阻断工作，常规排期' },
  { value: 'medium', impact: 'medium', title: '影响效率', desc: '功能异常，需尽快处理' },
  { value: 'high', impact: 'high', title: '业务中断', desc: '完全无法工作，高优介入' },
];

const SELF_HELP_HINTS = [
  {
    re: /vpn|远程|内网|拨号/i,
    title: 'VPN 连接异常自检建议',
    items: [
      '本周六 02:00-04:00 核心 VPN 网关例行升级，短时抖动属正常现象。',
      '提示认证失败时，请先核对手机动态令牌（MFA）时间是否与网络自动同步。',
      '尝试切换客户端线路为「联通备用节点」通常可立即恢复。',
    ],
  },
  {
    re: /密码|锁定|账号|登录/i,
    title: '域账号锁定排查指引',
    items: [
      '修改季度密码后若频繁锁定，通常是手机邮箱或旧电脑 Wi-Fi 缓存了旧密码在后台重试。',
      '请先退出手机企业邮箱并重新输入新密码，再提交解锁请求。',
    ],
  },
  {
    re: /打印|打印机/i,
    title: '办公打印机常见快速恢复',
    items: [
      '队列卡死时可尝试取消所有待打印文档并切换至同楼层备用打印机。',
      '如设备亮红灯缺纸/卡纸，请在描述中注明所在楼层与打印机编号。',
    ],
  },
];

export default function ReportIssuePage({ user, extensions, onNavigate }) {
  const [categories, setCategories] = useState([]);
  const [selectedDevice, setSelectedDevice] = useState('NB-2023-0381');
  const [form, setForm] = useState({
    title: '',
    description: '',
    category_id: '',
    impact: 'medium',
    urgency: 'medium',
    custom_fields: { ci_asset_tag: 'NB-2023-0381' },
  });
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState(null);

  useEffect(() => {
    apiFetch('/api/auth/lookups')
      .then((d) => setCategories((d.categories || []).filter((c) => c.type === 'incident')))
      .catch(() => {});
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  function attachFile(f) {
    if (!f) return;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(f);
    if (f.type?.startsWith('image/')) {
      setPreviewUrl(URL.createObjectURL(f));
    } else {
      setPreviewUrl('');
    }
  }

  function handlePaste(e) {
    const items = e.clipboardData?.items || [];
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        const blob = item.getAsFile();
        if (blob) {
          const named = new File([blob], `screenshot-${Date.now()}.png`, { type: blob.type });
          attachFile(named);
          break;
        }
      }
    }
  }

  // Filter out duplicate/jargon fields from main flow; tuck optional backend fields into collapsible section
  const advancedFields = (extensions?.incidentSchema?.customFields || []).filter(
    (f) =>
      f.showInPortal !== false &&
      f.section !== 'resolution' &&
      f.key !== 'affected_users_count' &&
      f.key !== 'ci_asset_tag'
  );

  const matchedHint = SELF_HELP_HINTS.find((h) => h.re.test(`${form.title} ${form.description}`));

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch('/api/incidents', {
        method: 'POST',
        body: {
          ...form,
          category_id: form.category_id || undefined,
          source: 'portal',
          custom_fields: {
            ...form.custom_fields,
            ...(selectedDevice ? { ci_asset_tag: selectedDevice } : {}),
          },
        },
      });
      if (file) {
        const fd = new FormData();
        fd.append('file', file);
        await apiFetch(`/api/incidents/${res.incident.id}/attachments`, { method: 'POST', formData: fd });
      }
      setCreated(res.incident);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  if (created) {
    return (
      <div className="max-w-xl mx-auto bg-white border border-zinc-200 rounded-2xl p-8 text-center space-y-4 page-enter">
        <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
          <CheckCircle2 className="w-7 h-7" />
        </div>
        <h2 className="text-xl font-semibold text-zinc-950">故障报修已受理</h2>
        <p className="text-sm text-zinc-600 leading-relaxed">
          单号 <strong className="font-mono text-zinc-950">{created.ticket_no}</strong>（优先级 {created.priority}）已自动路由给对应工程师团队，您将实时收到处理进展。
        </p>
        <div className="flex justify-center gap-3 pt-2">
          <button onClick={() => onNavigate('my-tickets', { selectType: 'incident', selectId: created.id })} className="px-5 py-2.5 rounded-xl text-xs font-semibold btn-brand">
            查看处理进度
          </button>
          <button
            onClick={() => {
              setCreated(null);
              setForm({ title: '', description: '', category_id: '', impact: 'medium', urgency: 'medium', custom_fields: { ci_asset_tag: selectedDevice } });
              setFile(null);
              setPreviewUrl('');
            }}
            className="px-4 py-2.5 rounded-xl text-xs font-medium border border-zinc-200 hover:bg-zinc-50"
          >
            继续报修
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 page-enter" onPaste={handlePaste}>
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-zinc-950 tracking-tight">快速故障报修</h1>
        <p className="text-xs text-zinc-500 mt-1">描述故障现象或直接按 <kbd className="px-1.5 py-0.5 rounded bg-zinc-100 border border-zinc-200 font-mono text-[10px]">Ctrl + V</kbd> 粘贴报错截图，系统将自动匹配专家处理</p>
      </div>

      {/* 7:3 Two-Column Consumer Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form onSubmit={handleSubmit} className="lg:col-span-8 bg-white border border-zinc-200/90 rounded-2xl p-5 sm:p-7 space-y-6">
          {error && <div className="p-3 rounded-xl bg-rose-50 text-xs text-rose-700 border border-rose-200">{error}</div>}

          {/* 1. Core Summary */}
          <div>
            <label className="block text-xs font-semibold text-zinc-800 mb-1.5">遇到了什么问题？ <span className="text-rose-500">*</span></label>
            <input
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="例如：连接公司 VPN 提示认证失败 / 财务 ERP 导出报错"
              className="w-full px-3.5 py-2.5 text-sm border border-zinc-200 rounded-xl focus:outline-none focus:border-zinc-500 focus:ring-4 focus:ring-zinc-900/5 transition"
            />
          </div>

          {/* 2. 3-Option Visual Urgency Cards (Replaces dropdown + eliminates duplicate scope field!) */}
          <div>
            <label className="block text-xs font-semibold text-zinc-800 mb-2">紧急程度</label>
            <div className="grid grid-cols-3 gap-2.5">
              {URGENCY_OPTIONS.map((opt) => {
                const active = form.urgency === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setForm({ ...form, urgency: opt.value, impact: opt.impact })}
                    className={`p-3 rounded-xl border text-left transition ${
                      active
                        ? 'border-zinc-900 bg-zinc-900 text-white'
                        : 'border-zinc-200 bg-white hover:border-zinc-300 text-zinc-800'
                    }`}
                  >
                    <div className="text-xs font-semibold">{opt.title}</div>
                    <div className={`text-[11px] mt-0.5 ${active ? 'text-zinc-300' : 'text-zinc-400'}`}>{opt.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Auto-loaded "My Devices" 1-Click Picker (No CMDB asset code typing!) */}
          <div>
            <label className="block text-xs font-semibold text-zinc-800 mb-2">
              选择故障关联设备（已自动同步 {user?.full_name || '您'} 名下资产）
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {MY_DEVICES.map((dev) => {
                const Icon = dev.icon;
                const active = selectedDevice === dev.tag;
                return (
                  <button
                    key={dev.name}
                    type="button"
                    onClick={() => setSelectedDevice(dev.tag)}
                    className={`p-3 rounded-xl border text-left flex items-start gap-2.5 transition ${
                      active
                        ? 'border-zinc-900 bg-zinc-50 ring-1 ring-zinc-900'
                        : 'border-zinc-200 bg-white hover:border-zinc-300'
                    }`}
                  >
                    <Icon className="w-4 h-4 text-zinc-600 shrink-0 mt-0.5" strokeWidth={1.7} />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-zinc-900 truncate">{dev.name}</div>
                      <div className="text-[10px] text-zinc-400 font-mono truncate mt-0.5">{dev.tag || dev.meta}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 4. Description */}
          <div>
            <label className="block text-xs font-semibold text-zinc-800 mb-1.5">补充现象或报错详情（选填）</label>
            <textarea
              rows={3}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="简述发生时间、操作步骤或办公位置..."
              className="w-full px-3.5 py-2.5 text-sm border border-zinc-200 rounded-xl focus:outline-none focus:border-zinc-500 transition"
            />
          </div>

          {/* 5. Ctrl+V Screenshot Paste & Drag Dropzone */}
          <div>
            <label className="block text-xs font-semibold text-zinc-800 mb-1.5">报错截图 / 日志附件</label>
            {file ? (
              <div className="p-3 rounded-xl border border-zinc-200 bg-zinc-50 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {previewUrl && (
                    <img src={previewUrl} alt="preview" className="w-14 h-10 object-cover rounded-lg border border-zinc-200 shrink-0" />
                  )}
                  <div className="min-w-0 text-xs">
                    <div className="font-medium text-zinc-800 truncate">{file.name}</div>
                    <div className="text-[11px] text-zinc-400">{Math.max(1, Math.round(file.size / 1024))} KB · 已就绪</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => { setFile(null); setPreviewUrl(''); }}
                  className="p-1.5 rounded-lg hover:bg-zinc-200 text-zinc-500"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <label className="flex flex-col items-center justify-center gap-1.5 p-5 rounded-xl border border-dashed border-zinc-300 bg-zinc-50/50 hover:bg-zinc-50 hover:border-zinc-400 cursor-pointer transition text-center">
                <Upload className="w-5 h-5 text-zinc-400" />
                <div className="text-xs font-medium text-zinc-700">
                  直接按 <span className="font-mono font-semibold text-zinc-950">Ctrl + V</span> 粘贴微信/飞书截图，或点击上传文件
                </div>
                <div className="text-[11px] text-zinc-400">支持 PNG / JPG / PDF / 日志文件，最大 15MB</div>
                <input type="file" className="hidden" onChange={(e) => attachFile(e.target.files?.[0])} />
              </label>
            )}
          </div>

          {/* 6. Collapsible Optional Localization Fields (Hides backend jargon cleanly!) */}
          <div className="pt-2 border-t border-zinc-100">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-900"
            >
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showAdvanced ? 'rotate-180' : ''}`} />
              展开补充定位信息（故障分类、受影响系统等，选填）
            </button>

            {showAdvanced && (
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-600 mb-1">故障类别</label>
                  <PortalSelect
                    value={form.category_id}
                    onChange={(v) => setForm({ ...form, category_id: v })}
                    placeholder="自动识别/选择分类"
                    options={categories.map((c) => ({ value: String(c.id), label: c.parent_id ? `└ ${c.name}` : c.name }))}
                  />
                </div>
                {advancedFields.map((f) => (
                  <div key={f.key}>
                    <label className="block text-xs font-medium text-zinc-600 mb-1">{f.label}</label>
                    {f.type === 'select' ? (
                      <PortalSelect
                        value={form.custom_fields[f.key] || ''}
                        onChange={(v) => setForm({ ...form, custom_fields: { ...form.custom_fields, [f.key]: v } })}
                        placeholder={`请选择${f.label}`}
                        options={f.options || []}
                      />
                    ) : (
                      <input
                        type={f.type === 'date' ? 'date' : 'text'}
                        value={form.custom_fields[f.key] || ''}
                        onChange={(e) => setForm({ ...form, custom_fields: { ...form.custom_fields, [f.key]: e.target.value } })}
                        placeholder={f.placeholder || ''}
                        className="w-full px-3 py-2 text-sm border border-zinc-200 rounded-xl"
                      />
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end pt-2">
            <button type="submit" disabled={submitting} className="px-7 py-2.5 rounded-xl text-sm font-semibold btn-brand">
              {submitting ? '正在提交报修...' : '提交故障报修'}
            </button>
          </div>
        </form>

        {/* Right 30%: Live Shift-Left Self-Help & Known Issues Panel */}
        <aside className="lg:col-span-4 space-y-4">
          {matchedHint && (
            <div className="bg-white border border-blue-200/90 rounded-2xl p-5 space-y-2.5 page-enter">
              <div className="text-xs font-semibold text-blue-700 flex items-center gap-1.5">
                <Lightbulb className="w-4 h-4" /> 智能自检建议 · {matchedHint.title}
              </div>
              <ul className="space-y-1.5 text-xs text-zinc-600 list-disc pl-4 leading-relaxed">
                {matchedHint.items.map((it, i) => <li key={i}>{it}</li>)}
              </ul>
            </div>
          )}

          <div className="bg-white border border-zinc-200/90 rounded-2xl p-5 space-y-3">
            <div className="text-xs font-semibold text-zinc-900 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-500" /> 近期已知告警与维护
            </div>
            <div className="space-y-2.5 text-xs">
              <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-100 space-y-1">
                <div className="font-medium text-zinc-900">生产 ERP 结算接口偶发延迟</div>
                <div className="text-[11px] text-zinc-500">应用支持组正在扩容连接池，预计 30 分钟内完全恢复。</div>
              </div>
              <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-100 space-y-1">
                <div className="font-medium text-zinc-900">本周六 02:00-04:00 VPN 网关例行升级</div>
                <div className="text-[11px] text-zinc-500">升级窗口期间可能闪断约 5 分钟，无需重复报修。</div>
              </div>
            </div>
          </div>

          <div className="bg-white border border-zinc-200/90 rounded-2xl p-5 space-y-2 text-xs text-zinc-500">
            <div className="font-semibold text-zinc-900">服务响应承诺</div>
            <div className="flex justify-between"><span>业务中断 (P1)</span><span className="font-mono text-zinc-800">15 分钟响应</span></div>
            <div className="flex justify-between"><span>影响效率 (P2/P3)</span><span className="font-mono text-zinc-800">30 分钟 - 2 小时</span></div>
            <div className="flex justify-between"><span>7×24 应急热线</span><span className="font-mono text-zinc-800">400-800-9988</span></div>
          </div>
        </aside>
      </div>
    </div>
  );
}
