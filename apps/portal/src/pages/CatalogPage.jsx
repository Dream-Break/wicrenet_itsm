import React, { useEffect, useState } from 'react';
import {
  Search,
  Clock,
  GitBranch,
  CheckSquare,
  CheckCircle2,
  ArrowLeft,
  ArrowRight,
  ShieldCheck,
  Info,
} from 'lucide-react';
import { apiFetch } from '../api';
import PortalSelect from '../components/PortalSelect';
import ServiceIcon from '../components/ServiceIcon';

function ResponsiveFieldGrid({ fields = [], values = {}, onChange }) {
  const update = (k, v) => onChange({ ...values, [k]: v });
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
      {fields.map((f) => {
        const isFullWidth = f.type === 'textarea' || /地址|理由|说明|描述|备注|原因/.test(f.label || '');
        return (
          <div key={f.key} className={isFullWidth ? 'sm:col-span-2' : ''}>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              {f.label}
              {f.required && <span className="text-rose-500 ml-0.5">*</span>}
            </label>
            {f.type === 'select' ? (
              <PortalSelect
                value={values[f.key] || ''}
                onChange={(val) => update(f.key, val)}
                placeholder={f.placeholder || `请选择${f.label}`}
                options={f.options || []}
              />
            ) : f.type === 'textarea' ? (
              <textarea
                required={Boolean(f.required)}
                rows={3}
                value={values[f.key] || ''}
                onChange={(e) => update(f.key, e.target.value)}
                placeholder={f.placeholder || `请输入${f.label}`}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/15 transition"
              />
            ) : (
              <input
                type={f.type === 'datetime' || f.type === 'datetime-local' ? 'datetime-local' : f.type === 'date' ? 'date' : 'text'}
                required={Boolean(f.required)}
                value={values[f.key] || ''}
                onChange={(e) => update(f.key, e.target.value)}
                placeholder={f.placeholder || `请输入${f.label}`}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/15 transition"
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

export default function CatalogPage({ extensions, initialSearch = '', initialOfferingId = null, onNavigate }) {
  const [catalog, setCatalog] = useState({ categories: [], offerings: [] });
  const [catId, setCatId] = useState('all');
  const [search, setSearch] = useState(initialSearch);
  const [activeOffering, setActiveOffering] = useState(null);
  const [formData, setFormData] = useState({});
  const [customFields, setCustomFields] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [createdTicket, setCreatedTicket] = useState(null);

  useEffect(() => {
    apiFetch('/api/catalog').then((res) => {
      setCatalog(res);
      if (initialOfferingId) {
        const found = (res.offerings || []).find((o) => Number(o.id) === Number(initialOfferingId));
        if (found) setActiveOffering(found);
      }
    });
  }, [initialOfferingId]);

  const sharedPortalFields = (extensions?.requestSchema?.customFields || []).filter((f) => f.showInPortal !== false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    // Validate required select fields manually since PortalSelect is a custom component
    for (const f of activeOffering.form_schema || []) {
      if (f.required && !String(formData[f.key] || '').trim()) {
        setError(`请填写必填项：${f.label}`);
        return;
      }
    }
    setSubmitting(true);
    try {
      const res = await apiFetch('/api/requests', {
        method: 'POST',
        body: {
          offering_id: activeOffering.id,
          form_data: formData,
          custom_fields: customFields,
        },
      });
      setCreatedTicket(res.request);
      setActiveOffering(null);
      setFormData({});
      setCustomFields({});
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  // ---------------- FULL-PAGE RESPONSIVE SERVICE APPLICATION VIEW (PC + Tablet + Mobile) ----------------
  if (activeOffering) {
    return (
      <div className="space-y-5 pb-6 page-enter">
        {/* Clean Back Breadcrumb */}
        <div className="flex items-center justify-between gap-3">
          <button
            onClick={() => { setActiveOffering(null); setError(''); }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 transition"
          >
            <ArrowLeft className="w-4 h-4" /> 返回服务目录
          </button>
          <span className="text-[11px] font-medium px-2.5 py-1 rounded-full bg-slate-200/70 text-slate-600">
            {activeOffering.category_name}
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Main Form Card (8 cols on Desktop, full-width on Phone/Tablet) */}
          <form onSubmit={handleSubmit} className="lg:col-span-8 bg-white border border-slate-200/90 rounded-2xl shadow-sm overflow-hidden">
            <div className="px-5 sm:px-7 py-5 border-b border-slate-100 flex items-start gap-4">
              <ServiceIcon icon={activeOffering.icon} name={activeOffering.name} size="lg" />
              <div className="min-w-0">
                <h1 className="text-lg sm:text-xl font-bold text-slate-900">{activeOffering.name}</h1>
                <p className="text-xs sm:text-sm text-slate-500 mt-1 leading-relaxed">{activeOffering.short_desc}</p>
              </div>
            </div>

            <div className="p-5 sm:p-7 space-y-6">
              {error && (
                <div className="p-3.5 rounded-xl bg-rose-50 text-xs sm:text-sm text-rose-700 border border-rose-200">
                  {error}
                </div>
              )}

              <ResponsiveFieldGrid
                fields={activeOffering.form_schema || []}
                values={formData}
                onChange={setFormData}
              />

              {sharedPortalFields.length > 0 && (
                <div className="pt-5 border-t border-slate-100 space-y-3">
                  <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider">补充信息</div>
                  <ResponsiveFieldGrid
                    fields={sharedPortalFields}
                    values={customFields}
                    onChange={setCustomFields}
                  />
                </div>
              )}
            </div>

            {/* Clean Footer Submit Bar */}
            <div className="px-5 sm:px-7 py-4 bg-slate-50/80 border-t border-slate-100 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => { setActiveOffering(null); setError(''); }}
                className="px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-200/60 rounded-xl transition text-center"
              >
                取消返回
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-7 py-2.5 text-sm font-semibold rounded-xl btn-brand shadow-sm text-center"
              >
                {submitting ? '正在提交申请...' : '提交申请'}
              </button>
            </div>
          </form>

          {/* Right Service Guide & Approval Preview Card (4 cols on Desktop, neatly stacked below on Mobile) */}
          <aside className="lg:col-span-4 space-y-4 lg:sticky lg:top-20">
            <div className="bg-white border border-slate-200/90 rounded-2xl p-5 space-y-4 shadow-sm">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <Info className="w-4 h-4 text-brand" /> 服务说明与办理流程
              </div>
              {activeOffering.description && (
                <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap">
                  {activeOffering.description}
                </p>
              )}

              <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-100 text-xs">
                <div className="p-2.5 rounded-xl bg-slate-50">
                  <div className="text-[11px] text-slate-400">预计交付</div>
                  <div className="font-semibold text-slate-800 mt-0.5 flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-brand" /> {activeOffering.estimated_delivery_hours} 小时内
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50">
                  <div className="text-[11px] text-slate-400">审批节点</div>
                  <div className="font-semibold text-slate-800 mt-0.5 flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                    {activeOffering.approval_flow?.length ? `${activeOffering.approval_flow.length} 级审批` : '免审批'}
                  </div>
                </div>
              </div>

              {(activeOffering.approval_flow || []).length > 0 && (
                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <div className="text-[11px] font-semibold text-slate-500">审批流程预览</div>
                  <div className="space-y-1.5">
                    {activeOffering.approval_flow.map((step, i) => (
                      <div key={i} className="flex items-center gap-2 text-xs text-slate-700">
                        <span className="w-5 h-5 rounded-full bg-blue-50 text-brand text-[11px] font-bold flex items-center justify-center shrink-0">
                          {step.step_order || i + 1}
                        </span>
                        <span>{step.step_name}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </aside>
        </div>
      </div>
    );
  }

  // ---------------- CLEAN MULTI-DEVICE CATALOG STOREFRONT ----------------
  const filtered = (catalog.offerings || []).filter((o) => {
    if (catId !== 'all' && Number(o.catalog_category_id) !== Number(catId)) return false;
    if (search.trim()) {
      const kw = search.trim().toLowerCase();
      return (
        o.name.toLowerCase().includes(kw) ||
        (o.short_desc || '').toLowerCase().includes(kw) ||
        (o.description || '').toLowerCase().includes(kw)
      );
    }
    return true;
  });

  const remainder = (3 - (filtered.length % 3)) % 3;

  return (
    <div className="space-y-5 page-enter">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">服务目录</h1>
          <p className="text-xs text-slate-500 mt-0.5">选择需要的企业服务，在线填单自动流转审批与办理</p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索服务项..."
            className="w-full pl-10 pr-3.5 py-2 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-brand"
          />
        </div>
      </div>

      {createdTicket && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm text-emerald-900">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <span>
              申请 <strong className="font-mono">{createdTicket.ticket_no}</strong> 已提交成功，流程已自动启动！
            </span>
          </div>
          <button
            onClick={() => onNavigate('my-tickets', { selectType: 'service_request', selectId: createdTicket.id })}
            className="px-3.5 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
          >
            查看实时进度 →
          </button>
        </div>
      )}

      {/* Horizontal Scrollable Category Pills (Mobile-friendly!) */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        <button
          onClick={() => setCatId('all')}
          className={`px-3.5 py-1.5 rounded-full text-xs font-medium whitespace-nowrap shrink-0 transition ${
            catId === 'all' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-600 hover:border-slate-300'
          }`}
        >
          全部 ({catalog.offerings.length})
        </button>
        {catalog.categories.map((c) => (
          <button
            key={c.id}
            onClick={() => setCatId(c.id)}
            className={`px-3.5 py-1.5 rounded-full text-xs font-medium whitespace-nowrap shrink-0 transition ${
              Number(catId) === Number(c.id) ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-600 hover:border-slate-300'
            }`}
          >
            {c.name}
          </button>
        ))}
      </div>

      {/* Vercel / Linear 1px Hairline Border Catalog Grid (Zero grey holes!) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px bg-zinc-200/80 border border-zinc-200/80 rounded-2xl overflow-hidden">
        {filtered.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={() => { setActiveOffering(o); setFormData({}); setCustomFields({}); setError(''); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
            className="bg-white hover:bg-zinc-50/90 p-5 text-left flex flex-col justify-between gap-4 transition group"
          >
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <ServiceIcon icon={o.icon} name={o.name} />
                {catId === 'all' && (
                  <span className="text-[11px] font-medium text-zinc-400">
                    {o.category_name}
                  </span>
                )}
              </div>
              <div>
                <h3 className="text-sm font-semibold text-zinc-950 transition">
                  {o.name}
                </h3>
                <p className="text-xs text-zinc-500 leading-relaxed line-clamp-2 mt-1">
                  {o.short_desc || o.description}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-zinc-100 text-[11px] text-zinc-400">
              <div className="flex items-center gap-3">
                <span className="flex items-center gap-1">
                  <Clock className="w-3 h-3" /> {o.estimated_delivery_hours}h
                </span>
                <span className="flex items-center gap-1">
                  <GitBranch className="w-3 h-3" /> {o.approval_flow?.length ? `${o.approval_flow.length} 级审批` : '免审批'}
                </span>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-medium text-zinc-900 opacity-70 group-hover:opacity-100">
                申请 <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
              </span>
            </div>
          </button>
        ))}

        {/* Smart Fallback Tile filling any trailing 1 or 2 empty grid slots (eliminates grey hole!) */}
        {remainder > 0 && (
          <button
            type="button"
            onClick={() => onNavigate('report-issue')}
            className={`${remainder === 2 ? 'lg:col-span-2' : ''} bg-zinc-50/90 hover:bg-zinc-100/80 p-6 text-left flex flex-col justify-between gap-4 transition group`}
          >
            <div className="space-y-1.5">
              <span className="text-[11px] font-medium text-zinc-400">长尾需求兜底</span>
              <h3 className="text-sm font-semibold text-zinc-900">没找到需要的标准服务？</h3>
              <p className="text-xs text-zinc-500 leading-relaxed max-w-md">
                如果目录里暂时没有匹配您的需求，可直接提交通用咨询、个性化权限或新服务建议，一线服务台将人工对接处理。
              </p>
            </div>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-900">
              提交通用咨询 / 需求建议 <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
            </div>
          </button>
        )}
      </div>
    </div>
  );
}
