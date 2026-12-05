import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Laptop,
  Sparkles,
  CheckCircle2,
  ShieldCheck,
  KeyRound,
  UserPlus,
  Cpu,
} from 'lucide-react';
import { apiFetch } from '../api';

export default function SpotlightPage({ user, topic = 'refresh-2026', onNavigate }) {
  const [offerings, setOfferings] = useState([]);
  const [activeTopic, setActiveTopic] = useState(topic);

  useEffect(() => {
    apiFetch('/api/catalog').then((res) => setOfferings(res.offerings || [])).catch(() => {});
  }, []);

  function openOfferingByCode(code, fallbackKeyword) {
    const found =
      offerings.find((o) => o.code === code) ||
      offerings.find((o) => o.name.includes(fallbackKeyword));
    if (found) onNavigate('catalog', { offeringId: found.id });
    else onNavigate('catalog');
  }

  return (
    <div className="space-y-8 page-enter">
      {/* Top Back & Topic Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          onClick={() => onNavigate('home')}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-950 transition"
        >
          <ArrowLeft className="w-4 h-4" /> 返回门户首页
        </button>
        <div className="inline-flex items-center bg-zinc-100 p-1 rounded-full text-xs">
          <button
            onClick={() => setActiveTopic('refresh-2026')}
            className={`px-3.5 py-1 rounded-full font-medium transition ${activeTopic === 'refresh-2026' ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:text-zinc-950'}`}
          >
            2026 办公电脑焕新季
          </button>
          <button
            onClick={() => setActiveTopic('day1-guide')}
            className={`px-3.5 py-1 rounded-full font-medium transition ${activeTopic === 'day1-guide' ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:text-zinc-950'}`}
          >
            新员工 Day-1 生存指南
          </button>
        </div>
      </div>

      {activeTopic === 'refresh-2026' ? (
        <div className="space-y-6">
          {/* Apple / DWP Studio Hero Showcase */}
          <section className="bento-spotlight rounded-3xl p-8 sm:p-12 text-white border border-zinc-800 relative overflow-hidden">
            <div className="max-w-2xl space-y-4">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-medium text-blue-200">
                <Sparkles className="w-3.5 h-3.5" /> DWP 专题 · 2026 年度硬件升级计划
              </div>
              <h1 className="text-2xl sm:text-4xl font-semibold tracking-tight leading-tight">
                满三年办公电脑焕新季，<br />一键校验资格并极速换新
              </h1>
              <p className="text-sm text-zinc-400 leading-relaxed max-w-xl">
                面向入职或领用设备满 36 个月的在职员工。系统已自动联动 CMDB 资产台账核验您的换新资格，审批通过后 48 小时内完成数据迁移与现场交付。
              </p>

              {/* Proactive CMDB Qualification Strip */}
              <div className="inline-flex flex-wrap items-center gap-3 p-3.5 rounded-2xl bg-white/[0.06] border border-white/10 text-xs mt-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <div>
                  <span className="text-zinc-300">已检测到 {user?.full_name} 名下设备 </span>
                  <span className="font-mono font-semibold text-white">ThinkPad X1 Carbon · NB-2023-0381</span>
                  <span className="text-emerald-300 ml-2">已满 36 个月 · 符合换新资格</span>
                </div>
                <button
                  onClick={() => openOfferingByCode('SR-LAPTOP', '电脑')}
                  className="px-3.5 py-1.5 rounded-xl bg-white text-zinc-950 font-semibold hover:bg-zinc-200 transition inline-flex items-center gap-1"
                >
                  立即发起换新 <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </section>

          {/* 3-Column Spec Comparison Hairline Grid */}
          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-zinc-900">2026 标准可选机型对比</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-px bg-zinc-200/80 border border-zinc-200/80 rounded-2xl overflow-hidden">
              {[
                {
                  tier: '研发与算法推荐',
                  model: 'MacBook Pro 14" (M4 Pro)',
                  specs: ['32GB 统一内存 · 1TB NVMe SSD', '14.2 英寸 Liquid 视网膜 XDR 屏', '预装研发安全基线与 Docker 环境'],
                  sla: '库存充足 · 预计 48h 交付',
                },
                {
                  tier: '商务与综合办公',
                  model: 'ThinkPad X1 Carbon Gen 12',
                  specs: ['Ultra 7 · 32GB 内存 · 1TB SSD', '1.09kg 超轻碳纤维机身 · Windows 11', '全接口免转接器，出差续航 14h'],
                  sla: '库存充足 · 预计 24h 交付',
                },
                {
                  tier: '轻薄高频差旅',
                  model: 'MacBook Air 13" (M4)',
                  specs: ['24GB 统一内存 · 512GB SSD', '1.24kg 静音无风扇设计', '适合产品、市场、财务与管理岗'],
                  sla: '库存充足 · 预计 24h 交付',
                },
              ].map((m) => (
                <div key={m.model} className="bg-white p-6 flex flex-col justify-between gap-5">
                  <div className="space-y-3">
                    <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-zinc-100 text-zinc-600">{m.tier}</span>
                    <div className="text-base font-bold text-zinc-950 flex items-center gap-2">
                      <Laptop className="w-4 h-4 text-zinc-600 shrink-0" /> {m.model}
                    </div>
                    <ul className="space-y-1.5 text-xs text-zinc-600">
                      {m.specs.map((s) => (
                        <li key={s} className="flex items-start gap-2">
                          <Cpu className="w-3.5 h-3.5 text-zinc-400 shrink-0 mt-0.5" /> {s}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="pt-4 border-t border-zinc-100 flex items-center justify-between text-xs">
                    <span className="text-zinc-400">{m.sla}</span>
                    <button
                      onClick={() => openOfferingByCode('SR-LAPTOP', '电脑')}
                      className="font-semibold text-zinc-950 hover:text-blue-600 inline-flex items-center gap-0.5"
                    >
                      选择此款 <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Day-1 Onboarding Storyline Microsite */}
          <section className="bento-spotlight rounded-3xl p-8 sm:p-12 text-white border border-zinc-800">
            <div className="max-w-2xl space-y-3">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-medium text-blue-200">
                <UserPlus className="w-3.5 h-3.5" /> 新员工 Day-1 数字化生存指南
              </div>
              <h1 className="text-2xl sm:text-4xl font-semibold tracking-tight">一件事一次办，入职首日 10 分钟配齐全部 IT 资源</h1>
              <p className="text-sm text-zinc-400 leading-relaxed">
                不用在几十个表单里翻找，按下面 4 个步骤依次点击右侧「一键办理」，即可完成域账号、办公电脑、远程 VPN 与核心系统权限开通。
              </p>
            </div>
          </section>

          <div className="border border-zinc-200/80 rounded-2xl bg-white divide-y divide-zinc-100 overflow-hidden">
            {[
              { step: '01', title: '申请新员工入职 IT 综合礼包', desc: '一次提交自动并行开通 AD 域账号、企业邮箱与电脑领用，预计 24h 内交付。', icon: UserPlus, code: 'SR-ONBOARD', kw: '入职' },
              { step: '02', title: '开通远程 SSL-VPN 与 MFA 令牌', desc: '支持居家办公与出差安全接入研发内网，直属主管一键审批。', icon: ShieldCheck, code: 'SR-VPN', kw: 'VPN' },
              { step: '03', title: '安装正版开发与办公软件许可', desc: 'JetBrains、Visio、Adobe、Navicat 等企业正版批量授权远程激活。', icon: Laptop, code: 'SR-SOFTWARE', kw: '软件' },
              { step: '04', title: '开通 ERP / 核心业务系统权限', desc: '按岗位最小权限原则申请业务系统角色，双级审批保障合规。', icon: KeyRound, code: 'SR-ERP-ACCESS', kw: 'ERP' },
            ].map((s) => {
              const Icon = s.icon;
              return (
                <div key={s.step} className="p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4 hover:bg-zinc-50/70 transition">
                  <div className="flex items-start gap-4 min-w-0 flex-1">
                    <span className="font-mono text-xs font-bold text-zinc-400 pt-1">{s.step}</span>
                    <div className="w-9 h-9 rounded-lg bg-zinc-50 border border-zinc-200 flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4 text-zinc-700" strokeWidth={1.7} />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-zinc-950">{s.title}</div>
                      <p className="text-xs text-zinc-500 mt-0.5 leading-relaxed">{s.desc}</p>
                    </div>
                  </div>
                  <button
                    onClick={() => openOfferingByCode(s.code, s.kw)}
                    className="px-4 py-2 rounded-xl text-xs font-semibold btn-brand inline-flex items-center gap-1 shrink-0"
                  >
                    一键办理 <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
