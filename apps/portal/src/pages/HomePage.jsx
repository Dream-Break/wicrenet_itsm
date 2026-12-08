import React, { useEffect, useRef, useState } from 'react';
import {
  Search,
  AlertCircle,
  CheckCircle2,
  ArrowRight,
  ArrowUpRight,
  Clock,
  ChevronRight,
  X,
  Laptop,
  Sparkles,
  Check,
} from 'lucide-react';
import { apiFetch, formatDateTime } from '../api';
import ServiceIcon from '../components/ServiceIcon';

const STATUS_META = {
  new: { label: '待受理', dot: 'bg-sky-500', step: 0 },
  assigned: { label: '已分派', dot: 'bg-zinc-600', step: 1 },
  in_progress: { label: '处理中', dot: 'bg-blue-600', step: 2 },
  pending: { label: '待反馈', dot: 'bg-amber-500', step: 2 },
  resolved: { label: '已解决', dot: 'bg-emerald-500', step: 3 },
  closed: { label: '已关闭', dot: 'bg-zinc-400', step: 3 },
  submitted: { label: '已提交', dot: 'bg-sky-500', step: 0 },
  pending_approval: { label: '审批中', dot: 'bg-amber-500', step: 1 },
  approved: { label: '已批准', dot: 'bg-indigo-500', step: 1 },
  rejected: { label: '已驳回', dot: 'bg-rose-500', step: 3 },
  in_fulfillment: { label: '办理中', dot: 'bg-blue-600', step: 2 },
  fulfilled: { label: '已交付', dot: 'bg-emerald-500', step: 3 },
};

const MINI_STEPS = ['已提交', '审批', '办理', '完成'];

function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return '早上好';
  if (h < 18) return '下午好';
  return '晚上好';
}

function shortHotLabel(name) {
  if (/ERP/.test(name)) return 'ERP 权限开通';
  if (/新员工入职/.test(name)) return '新员工入职礼包';
  if (/VPN/.test(name)) return '远程 VPN 权限';
  if (/访客/.test(name)) return '访客入园申请';
  if (/电脑/.test(name)) return '电脑申领换新';
  return name.length > 9 ? name.slice(0, 9) : name;
}

function cleanOverdueTitle(title = '') {
  const isOverdue = /[（(]已超期[）)]/.test(title);
  return {
    clean: title.replace(/\s*[（(]已超期[）)]\s*/g, '').trim(),
    isOverdue,
  };
}

export default function HomePage({ user, extensions, widgets, onNavigate }) {
  const [data, setData] = useState(null);
  const [catalog, setCatalog] = useState({ categories: [], offerings: [] });
  const [liveAnnouncements, setLiveAnnouncements] = useState([]);
  const [query, setQuery] = useState('');
  const [showSuggest, setShowSuggest] = useState(false);
  const [annIdx, setAnnIdx] = useState(0);
  const [showAnnDrawer, setShowAnnDrawer] = useState(false);
  const [showProactive, setShowProactive] = useState(true);
  const searchInputRef = useRef(null);

  async function loadAll() {
    const [dash, cat, annRes] = await Promise.all([
      apiFetch('/api/dashboard/portal'),
      apiFetch('/api/catalog').catch(() => ({ categories: [], offerings: [] })),
      apiFetch('/api/dashboard/announcements').catch(() => ({ announcements: [] })),
    ]);
    setData(dash);
    setCatalog(cat);
    setLiveAnnouncements(annRes.announcements || []);
  }

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape') {
        setShowSuggest(false);
        setShowAnnDrawer(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  async function quickConfirmIncident(incId, e) {
    e.stopPropagation();
    await apiFetch(`/api/incidents/${incId}/csat`, { method: 'POST', body: { score: 5, comment: '门户快捷确认已解决' } });
    loadAll();
  }

  const layout = extensions?.portalLayout || {};
  const announcements = layout.showAnnouncements !== false
    ? (liveAnnouncements.length > 0 ? liveAnnouncements : (layout.announcements || []))
    : [];
  const currentAnn = announcements[annIdx % Math.max(1, announcements.length)];
  const summary = data?.summary || {};
  const ExtraWidget = widgets?.PortalHomeExtraSection;

  const allOfferings = catalog.offerings || [];
  const suggestions = query.trim()
    ? allOfferings
        .filter(
          (o) =>
            o.name.toLowerCase().includes(query.trim().toLowerCase()) ||
            (o.short_desc || '').toLowerCase().includes(query.trim().toLowerCase())
        )
        .slice(0, 5)
    : [];

  // 3 concise single-line hot tags (zero ellipsis truncation!)
  const hotTags = allOfferings.slice(0, 3);
  const recentTickets = data?.myRecentTickets || [];
  const firstActiveIdx = recentTickets.findIndex((t) => !['closed', 'cancelled', 'rejected'].includes(t.status));

  function handleSearch(e) {
    e.preventDefault();
    setShowSuggest(false);
    onNavigate('catalog', { search: query.trim() });
  }

  return (
    <div className="space-y-8 pb-6 page-enter">
      {/* Stripe / Linear Minimalist Hero with Inline Broadcast Pill & Command Bar */}
      <section className="stripe-hero-wash -mx-4 sm:-mx-6 -mt-5 sm:-mt-6 px-4 sm:px-6 pt-9 sm:pt-12 pb-9 border-b border-zinc-200/75">
        <div className="max-w-2xl mx-auto text-center space-y-5">
          {/* Single-Line Broadcast Pill */}
          <div className="flex justify-center">
            {currentAnn ? (
              <div className="relative inline-flex items-center">
                <button
                  type="button"
                  onClick={() => setShowAnnDrawer((v) => !v)}
                  className="inline-flex items-center gap-2 pl-2.5 pr-3 py-1 rounded-full bg-white border border-zinc-200/90 hover:border-zinc-300 text-xs text-zinc-600 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition max-w-full"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-600 shrink-0" />
                  <span className="font-medium text-zinc-900 truncate max-w-[240px] sm:max-w-[380px]">
                    {currentAnn.title}
                  </span>
                  {announcements.length > 1 && (
                    <span className="text-[10px] font-mono text-zinc-400 shrink-0">
                      {annIdx + 1}/{announcements.length}
                    </span>
                  )}
                  <ChevronRight className="w-3 h-3 text-zinc-400 shrink-0" />
                </button>

                {showAnnDrawer && (
                  <div className="absolute left-1/2 -translate-x-1/2 top-full mt-2 w-[340px] sm:w-[440px] bg-white rounded-2xl shadow-2xl border border-zinc-200 p-4 z-50 text-left space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-zinc-900">系统广播通知 ({announcements.length})</span>
                      <button onClick={() => setShowAnnDrawer(false)} className="text-zinc-400 hover:text-zinc-700">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="divide-y divide-zinc-100">
                      {announcements.map((a, idx) => (
                        <div
                          key={a.id}
                          onClick={() => { setAnnIdx(idx); setShowAnnDrawer(false); }}
                          className="py-2.5 first:pt-0 last:pb-0 cursor-pointer hover:bg-zinc-50 -mx-2 px-2 rounded-lg transition"
                        >
                          <div className="text-xs font-semibold text-zinc-900 flex items-center gap-1.5">
                            <span className={`w-1.5 h-1.5 rounded-full ${a.level === 'warning' ? 'bg-amber-500' : a.level === 'success' ? 'bg-emerald-500' : 'bg-blue-600'}`} />
                            {a.title}
                          </div>
                          <div className="text-xs text-zinc-500 mt-1 leading-relaxed">{a.content}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <span className="text-xs text-zinc-500">{getGreeting()}，{user?.full_name}</span>
            )}
          </div>

          <div className="space-y-2">
            <h1 className="text-3xl sm:text-[36px] font-semibold text-zinc-950 tracking-tight leading-[1.15]">
              {layout.heroTitle || '有什么需求，我们随时支持'}
            </h1>
            <p className="text-sm text-zinc-500">
              {getGreeting()}，{user?.full_name} · {layout.heroSubtitle || '搜索企业服务、提交报修或追踪审批进度'}
            </p>
          </div>

          {/* Stripe / Linear Command Bar Search */}
          <div className="relative pt-1 max-w-xl mx-auto">
            <form onSubmit={handleSearch} className="relative group">
              <Search className="w-[18px] h-[18px] text-zinc-400 group-focus-within:text-zinc-700 absolute left-4 top-1/2 -translate-y-1/2 transition" />
              <input
                ref={searchInputRef}
                value={query}
                onFocus={() => setShowSuggest(true)}
                onBlur={() => setTimeout(() => setShowSuggest(false), 180)}
                onChange={(e) => { setQuery(e.target.value); setShowSuggest(true); }}
                placeholder={layout.searchPlaceholder || '搜索服务，如：访客入园、VPN 权限、新员工入职...'}
                className="w-full pl-11 pr-24 py-3.5 rounded-2xl text-sm text-zinc-950 bg-white border border-zinc-200/90 shadow-[0_2px_8px_rgba(9,9,11,0.04),0_12px_28px_-8px_rgba(9,9,11,0.08)] focus:outline-none focus:border-zinc-400 focus:ring-4 focus:ring-blue-500/10 transition truncate placeholder:text-zinc-400"
              />
              <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md border border-zinc-200 bg-zinc-50 text-[10px] font-mono text-zinc-400">
                  ⌘K
                </kbd>
                <button
                  type="submit"
                  aria-label="搜索"
                  className="w-8 h-8 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white flex items-center justify-center transition"
                >
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </form>

            {showSuggest && suggestions.length > 0 && (
              <div className="absolute left-0 right-0 top-full mt-2 bg-white rounded-2xl shadow-2xl border border-zinc-200 divide-y divide-zinc-100 z-40 overflow-hidden text-left">
                {suggestions.map((o) => (
                  <button
                    key={o.id}
                    onMouseDown={() => onNavigate('catalog', { offeringId: o.id })}
                    className="w-full px-4 py-3 hover:bg-zinc-50 flex items-center justify-between gap-3 transition group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <ServiceIcon icon={o.icon} name={o.name} size="sm" />
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-zinc-900 truncate">{o.name}</div>
                        <div className="text-xs text-zinc-500 truncate">{o.short_desc}</div>
                      </div>
                    </div>
                    <ArrowUpRight className="w-4 h-4 text-zinc-400 group-hover:text-zinc-900 shrink-0" />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Strictly Single-Line Concise Hot Chips (Zero truncation!) */}
          {hotTags.length > 0 && (
            <div className="flex items-center justify-center gap-2 flex-nowrap overflow-hidden text-xs">
              <span className="text-zinc-400 shrink-0">常搜</span>
              {hotTags.map((o) => (
                <button
                  key={o.id}
                  onClick={() => onNavigate('catalog', { offeringId: o.id })}
                  className="px-3 py-1 rounded-full bg-white border border-zinc-200/80 hover:border-zinc-400 text-zinc-600 hover:text-zinc-950 transition whitespace-nowrap"
                >
                  {shortHotLabel(o.name)}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Proactive "Service Finds You" Personal CMDB Reminder (Subtle & Dismissible) */}
      {showProactive && (
        <div className="px-4 py-2.5 rounded-xl bg-white border border-zinc-200/85 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 text-zinc-600">
            <Laptop className="w-4 h-4 text-zinc-800 shrink-0" strokeWidth={1.7} />
            <span>
              检测到您名下设备 <strong className="font-mono text-zinc-900">ThinkPad X1 Carbon (NB-2023-0381)</strong> 已使用满 3 年，符合 2026 年度以旧换新资格
            </span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              onClick={() => onNavigate('spotlight', { topic: 'refresh-2026' })}
              className="font-semibold text-zinc-950 hover:text-blue-600 inline-flex items-center gap-0.5 transition"
            >
              查看焕新方案 <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
            <button onClick={() => setShowProactive(false)} className="text-zinc-400 hover:text-zinc-700" title="忽略">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {typeof ExtraWidget === 'function' && <ExtraWidget user={user} summary={summary} />}

      {/* Main 2-Zone Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-8 space-y-8">
          {/* Asymmetric 2:1 Bento Row: Left Obsidian DWP Studio Spotlight + Right Crisp Light Report Issue */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <button
              onClick={() => onNavigate('spotlight', { topic: 'refresh-2026' })}
              className="sm:col-span-2 bento-spotlight rounded-2xl p-6 text-left text-white border border-zinc-800 hover:border-zinc-600 transition group relative overflow-hidden flex flex-col justify-between min-h-[152px]"
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/10 border border-white/15 text-[11px] font-medium text-blue-200">
                  <Sparkles className="w-3 h-3" /> 2026 专题导览
                </span>
                <ArrowUpRight className="w-4 h-4 text-zinc-400 group-hover:text-white group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition" />
              </div>
              <div className="mt-5 space-y-1">
                <div className="text-lg font-semibold tracking-tight">
                  满三年办公电脑焕新季 & Day-1 入职指南
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed max-w-md">
                  查看 2026 标配机型对比、自动校验名下设备换新资格，或按步骤一站式配齐新员工全套 IT 资源
                </p>
              </div>
            </button>

            <button
              onClick={() => onNavigate('report-issue')}
              className="sm:col-span-1 rounded-2xl p-6 text-left bg-white border border-zinc-200/90 hover:border-zinc-400 transition group flex flex-col justify-between min-h-[152px] shadow-[0_1px_3px_rgba(0,0,0,0.03)]"
            >
              <div className="flex items-center justify-between">
                <div className="w-9 h-9 rounded-lg bg-rose-50 border border-rose-100 text-rose-600 flex items-center justify-center">
                  <AlertCircle className="w-4 h-4" strokeWidth={1.8} />
                </div>
                <ArrowUpRight className="w-4 h-4 text-zinc-300 group-hover:text-zinc-950 transition" />
              </div>
              <div className="mt-5 space-y-1">
                <div className="text-base font-semibold text-zinc-950 tracking-tight">故障一键报修</div>
                <p className="text-xs text-zinc-500 leading-relaxed">
                  支持 Ctrl+V 粘贴截图与名下设备快选
                </p>
              </div>
            </button>
          </div>

          {/* Vercel / Linear 1px Hairline Border Grid for Featured Services */}
          <section className="space-y-3">
            <div className="flex items-center justify-between px-0.5">
              <h2 className="text-sm font-semibold text-zinc-900 tracking-tight">精选常用服务</h2>
              <button onClick={() => onNavigate('catalog')} className="text-xs font-medium text-zinc-500 hover:text-zinc-950 transition">
                浏览全部 ({allOfferings.length}) →
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-px bg-zinc-200/80 border border-zinc-200/80 rounded-2xl overflow-hidden">
              {(data?.featuredOfferings || []).map((o) => (
                <button
                  key={o.id}
                  onClick={() => onNavigate('catalog', { offeringId: o.id })}
                  className="bg-white hover:bg-zinc-50/90 p-5 text-left flex items-start gap-3.5 transition group"
                >
                  <ServiceIcon icon={o.icon} name={o.name} />
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-zinc-900 truncate">{o.name}</span>
                      <ArrowUpRight className="w-3.5 h-3.5 text-zinc-300 group-hover:text-zinc-900 shrink-0 transition" />
                    </div>
                    <p className="text-xs text-zinc-500 line-clamp-2 leading-relaxed">
                      {o.short_desc || o.description}
                    </p>
                    <div className="pt-1.5 flex items-center gap-2 text-[11px] text-zinc-400">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" /> {o.estimated_delivery_hours}h
                      </span>
                      <span>·</span>
                      <span>{o.category_name}</span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </section>
        </div>

        {/* Right 4 Cols: Quiet Monochrome My Activity with Hover Zero-Jump Actions */}
        <aside className="lg:col-span-4 space-y-4">
          {(summary.pendingApprovalsCount || 0) > 0 && (
            <button
              onClick={() => onNavigate('my-approvals')}
              className="w-full px-4 py-3.5 rounded-2xl bg-white border border-amber-300/80 hover:border-amber-400 text-left transition flex items-center justify-between gap-3 shadow-[0_1px_3px_rgba(0,0,0,0.03)]"
            >
              <div className="flex items-center gap-3">
                <span className="w-8 h-8 rounded-lg bg-amber-50 border border-amber-200/80 text-amber-700 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-4 h-4" />
                </span>
                <div>
                  <div className="text-xs font-semibold text-zinc-900">
                    有 <span className="font-mono text-amber-700">{summary.pendingApprovalsCount}</span> 项申请待您审批
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">点击立即处理</div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-zinc-400" />
            </button>
          )}

          <div className="bg-white border border-zinc-200/85 rounded-2xl overflow-hidden">
            <div className="px-4 py-3.5 border-b border-zinc-100 flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-900">我的动态</span>
              <button onClick={() => onNavigate('my-tickets')} className="text-[11px] font-medium text-zinc-500 hover:text-zinc-950 transition">
                共 {recentTickets.length} 条 →
              </button>
            </div>
            <div className="divide-y divide-zinc-100">
              {recentTickets.length === 0 ? (
                <div className="p-10 text-center text-xs text-zinc-400">近期暂无提交记录</div>
              ) : (
                recentTickets.map((t, idx) => {
                  const sm = STATUS_META[t.status] || { label: t.status, dot: 'bg-zinc-400', step: 1 };
                  const { clean, isOverdue } = cleanOverdueTitle(t.title);
                  const showMicroStepper = idx === firstActiveIdx;
                  const canQuickResolve = t.ticket_type === 'incident' && (t.status === 'resolved' || t.status === 'pending');

                  return (
                    <div
                      key={`${t.ticket_type}-${t.id}`}
                      onClick={() => onNavigate('my-tickets', { selectType: t.ticket_type, selectId: t.id })}
                      className="group w-full px-4 py-3 text-left hover:bg-zinc-50/90 transition space-y-1.5 cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-medium text-zinc-500">{t.ticket_no}</span>
                        <div className="flex items-center gap-1.5">
                          {isOverdue && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-600 text-[10px] font-medium">
                              已超期
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-zinc-100/90 text-[11px] font-medium text-zinc-700">
                            <span className={`w-1.5 h-1.5 rounded-full ${sm.dot}`} />
                            {sm.label}
                          </span>
                        </div>
                      </div>
                      <div className="text-[13px] font-medium text-zinc-900 truncate">{clean}</div>

                      {showMicroStepper ? (
                        <div className="pt-1 flex items-center gap-1">
                          {MINI_STEPS.map((stLabel, sIdx) => {
                            const reached = sIdx <= sm.step;
                            return (
                              <React.Fragment key={stLabel}>
                                <span className={`text-[10px] ${sIdx === sm.step ? 'text-zinc-900 font-semibold' : reached ? 'text-zinc-500' : 'text-zinc-300'}`}>
                                  {stLabel}
                                </span>
                                {sIdx < MINI_STEPS.length - 1 && (
                                  <span className={`flex-1 h-[1.5px] ${sIdx < sm.step ? 'bg-zinc-800' : 'bg-zinc-200'}`} />
                                )}
                              </React.Fragment>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="flex items-center justify-between pt-0.5">
                          <span className="text-[10px] text-zinc-400">{formatDateTime(t.created_at)}</span>
                          {canQuickResolve && (
                            <div className="flex items-center gap-1.5 opacity-0 group-hover:opacity-100 transition">
                              <button
                                onClick={(e) => quickConfirmIncident(t.id, e)}
                                className="px-2 py-0.5 rounded bg-zinc-900 text-white text-[10px] font-medium inline-flex items-center gap-0.5 hover:bg-zinc-700"
                              >
                                <Check className="w-2.5 h-2.5" /> 确认已解决
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
