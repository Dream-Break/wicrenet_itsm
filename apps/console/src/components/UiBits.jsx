import React, { useEffect, useRef, useState } from 'react';
import { Clock, AlertTriangle, PauseCircle, CheckCircle2, Check, ChevronDown } from 'lucide-react';

export const INCIDENT_STATUS_META = {
  new: { label: '新建', dot: 'bg-sky-500', text: 'text-slate-700', bg: 'bg-slate-100/90' },
  assigned: { label: '已分派', dot: 'bg-indigo-500', text: 'text-slate-700', bg: 'bg-slate-100/90' },
  in_progress: { label: '处理中', dot: 'bg-blue-600', text: 'text-blue-700', bg: 'bg-blue-50' },
  pending: { label: '挂起', dot: 'bg-amber-500', text: 'text-amber-800', bg: 'bg-amber-50' },
  resolved: { label: '已解决', dot: 'bg-emerald-500', text: 'text-emerald-800', bg: 'bg-emerald-50' },
  closed: { label: '已关闭', dot: 'bg-slate-400', text: 'text-slate-500', bg: 'bg-slate-100' },
  cancelled: { label: '已取消', dot: 'bg-slate-400', text: 'text-slate-500', bg: 'bg-slate-100' },
};

export const REQUEST_STATUS_META = {
  submitted: { label: '已提交', dot: 'bg-sky-500', text: 'text-slate-700', bg: 'bg-slate-100/90' },
  pending_approval: { label: '审批中', dot: 'bg-amber-500', text: 'text-amber-800', bg: 'bg-amber-50' },
  approved: { label: '已批准', dot: 'bg-indigo-500', text: 'text-indigo-800', bg: 'bg-indigo-50' },
  rejected: { label: '已驳回', dot: 'bg-rose-500', text: 'text-rose-700', bg: 'bg-rose-50' },
  in_fulfillment: { label: '履行中', dot: 'bg-blue-600', text: 'text-blue-700', bg: 'bg-blue-50' },
  fulfilled: { label: '已交付', dot: 'bg-emerald-500', text: 'text-emerald-800', bg: 'bg-emerald-50' },
  closed: { label: '已关闭', dot: 'bg-slate-400', text: 'text-slate-500', bg: 'bg-slate-100' },
  cancelled: { label: '已取消', dot: 'bg-slate-400', text: 'text-slate-500', bg: 'bg-slate-100' },
};

export const TASK_STATUS_META = {
  blocked: { label: '等待前序', dot: 'bg-slate-400', text: 'text-slate-500', bg: 'bg-slate-100' },
  open: { label: '待办理', dot: 'bg-sky-500', text: 'text-slate-700', bg: 'bg-slate-100/90' },
  in_progress: { label: '进行中', dot: 'bg-blue-600', text: 'text-blue-700', bg: 'bg-blue-50' },
  completed: { label: '已完成', dot: 'bg-emerald-500', text: 'text-emerald-800', bg: 'bg-emerald-50' },
  cancelled: { label: '已取消', dot: 'bg-slate-400', text: 'text-slate-500', bg: 'bg-slate-100' },
};

export const PRIORITY_META = {
  P1: { label: 'P1', full: 'P1 紧急', bar: 'bg-rose-600', cls: 'bg-rose-600 text-white' },
  P2: { label: 'P2', full: 'P2 高', bar: 'bg-orange-500', cls: 'bg-orange-50 text-orange-700 border border-orange-200' },
  P3: { label: 'P3', full: 'P3 中', bar: 'bg-amber-400', cls: 'bg-slate-100 text-slate-700 border border-slate-200' },
  P4: { label: 'P4', full: 'P4 低', bar: 'bg-slate-300', cls: 'bg-slate-50 text-slate-500 border border-slate-200' },
};

export function StatusBadge({ status, type = 'incident' }) {
  const map = type === 'request' ? REQUEST_STATUS_META : type === 'task' ? TASK_STATUS_META : INCIDENT_STATUS_META;
  const meta = map[status] || { label: status, dot: 'bg-slate-400', text: 'text-slate-600', bg: 'bg-slate-100' };
  return (
    <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-medium rounded ${meta.bg} ${meta.text}`}>
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${meta.dot}`} />
      {meta.label}
    </span>
  );
}

export function PriorityBadge({ priority, showFull = false }) {
  const meta = PRIORITY_META[priority] || PRIORITY_META.P3;
  return (
    <span className={`inline-flex items-center px-1.5 py-0.5 text-[11px] font-mono font-semibold rounded ${meta.cls}`}>
      {showFull ? meta.full : meta.label}
    </span>
  );
}

export function AvatarChip({ name, color }) {
  if (!name) return <span className="text-xs text-slate-400">未指派</span>;
  const palette = ['#2563eb', '#4f46e5', '#0891b2', '#0d9488', '#7c3aed', '#d97706', '#059669'];
  const bg = color || palette[name.charCodeAt(0) % palette.length];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-slate-700">
      <span
        className="w-5 h-5 rounded-full text-white text-[10px] font-semibold flex items-center justify-center shrink-0"
        style={{ backgroundColor: bg }}
      >
        {name.slice(0, 1)}
      </span>
      <span className="truncate max-w-[90px]">{name}</span>
    </span>
  );
}

export function formatDuration(ms) {
  if (ms === null || ms === undefined) return '-';
  const abs = Math.abs(ms);
  const mins = Math.floor(abs / 60000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  let txt;
  if (days > 0) txt = `${days}d ${hours % 24}h`;
  else if (hours > 0) txt = `${hours}h ${mins % 60}m`;
  else txt = `${mins}m`;
  return ms < 0 ? `超期 ${txt}` : `余 ${txt}`;
}

export function formatDateTime(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}

export function SlaBadge({ sla, showBar = false }) {
  if (!sla || sla.state === 'none') return <span className="text-xs text-slate-400">-</span>;
  let colorText = 'text-emerald-700';
  let barColor = 'bg-emerald-500';
  let Icon = Clock;
  let text = formatDuration(sla.remainingMs);

  if (sla.state === 'breached') {
    colorText = 'text-rose-700 font-semibold';
    barColor = 'bg-rose-500';
    Icon = AlertTriangle;
  } else if (sla.state === 'warning') {
    colorText = 'text-amber-700 font-medium';
    barColor = 'bg-amber-500';
  } else if (sla.state === 'paused') {
    colorText = 'text-slate-500';
    barColor = 'bg-slate-400';
    Icon = PauseCircle;
    text = sla.pauseLabel || '已暂停';
  } else if (sla.state === 'met') {
    colorText = 'text-emerald-700';
    barColor = 'bg-emerald-500';
    Icon = CheckCircle2;
    text = '已达标';
  }

  return (
    <div className="inline-flex flex-col gap-1 min-w-[96px]">
      <span className={`inline-flex items-center gap-1 text-[11px] tabular-nums ${colorText}`}>
        <Icon className="w-3 h-3 shrink-0" />
        {text}
      </span>
      {showBar && sla.state !== 'met' && (
        <div className="w-full h-1 bg-slate-200/80 rounded-full overflow-hidden">
          <div className={`h-full rounded-full ${barColor}`} style={{ width: `${Math.min(100, sla.percentUsed || 0)}%` }} />
        </div>
      )}
    </div>
  );
}

/**
 * ServiceNow / BMC Helix Smart IT Chevron Lifecycle Stepper
 */
export function LifecycleStepper({ steps, currentStatus }) {
  const currentIdx = steps.findIndex((s) => s.key === currentStatus);
  return (
    <div className="flex items-center bg-white border-b border-slate-200 px-5 py-2 overflow-x-auto">
      <div className="flex items-center w-full max-w-4xl">
        {steps.map((step, idx) => {
          const isCurrent = step.key === currentStatus;
          const isCompleted = currentIdx > idx && currentStatus !== 'cancelled' && currentStatus !== 'rejected';
          return (
            <div key={step.key} className="flex items-center flex-1 min-w-[84px]">
              <div
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition ${
                  isCurrent
                    ? 'bg-brand text-white shadow-sm'
                    : isCompleted
                      ? 'text-emerald-700 bg-emerald-50/80'
                      : 'text-slate-400'
                }`}
              >
                <span
                  className={`w-4 h-4 rounded-full text-[10px] flex items-center justify-center font-semibold ${
                    isCurrent
                      ? 'bg-white/20 text-white'
                      : isCompleted
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  {isCompleted ? <Check className="w-2.5 h-2.5" /> : idx + 1}
                </span>
                {step.label}
              </div>
              {idx < steps.length - 1 && (
                <div className={`flex-1 h-[1.5px] mx-2 ${isCompleted ? 'bg-emerald-400' : 'bg-slate-200'}`} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SvgDonut({ percent = 100, size = 108, stroke = 10, color = '#10b981', label = 'SLA 达成率' }) {
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ - (Math.min(100, Math.max(0, percent)) / 100) * circ;
  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#e2e8f0" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeDasharray={circ}
          strokeDashoffset={offset}
          strokeLinecap="round"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-lg font-bold text-slate-900 tabular-nums">{percent}%</span>
        <span className="text-[10px] text-slate-400">{label}</span>
      </div>
    </div>
  );
}

/**
 * Sleek custom enterprise select dropdown (replaces ugly native OS <select> popups)
 */
export function NiceSelect({
  value = '',
  onChange,
  options = [],
  placeholder = '请选择...',
  disabled = false,
  className = '',
  size = 'sm', // 'xs' | 'sm'
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const normalized = options.map((opt) =>
    typeof opt === 'object' && opt !== null
      ? { value: String(opt.value ?? ''), label: String(opt.label ?? opt.value ?? '') }
      : { value: String(opt), label: String(opt) }
  );
  const current = normalized.find((o) => o.value === String(value ?? ''));
  const padCls = size === 'xs' ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs';

  return (
    <div ref={wrapRef} className={`relative ${className}`}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen((v) => !v)}
        className={`w-full ${padCls} rounded-md border bg-white text-left flex items-center justify-between gap-2 transition ${
          open
            ? 'border-brand ring-2 ring-brand/15'
            : 'border-slate-200 hover:border-slate-300'
        } ${disabled ? 'bg-slate-50 text-slate-400 cursor-not-allowed' : 'cursor-pointer'}`}
      >
        <span className={`truncate ${current ? 'text-slate-800' : 'text-slate-400'}`}>
          {current ? current.label : placeholder}
        </span>
        <ChevronDown className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180 text-brand' : ''}`} />
      </button>

      {open && (
        <div className="absolute left-0 right-0 top-full mt-1 bg-white rounded-lg shadow-lg border border-slate-200/95 py-1 z-50 max-h-60 overflow-y-auto">
          {placeholder && (
            <button
              type="button"
              onClick={() => { onChange(''); setOpen(false); }}
              className={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between transition ${
                String(value ?? '') === '' ? 'bg-blue-50/70 text-brand font-medium' : 'text-slate-400 hover:bg-slate-50'
              }`}
            >
              <span className="truncate">{placeholder}</span>
              {String(value ?? '') === '' && <Check className="w-3.5 h-3.5 shrink-0" />}
            </button>
          )}
          {normalized.map((opt) => {
            const active = opt.value === String(value ?? '');
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => { onChange(opt.value); setOpen(false); }}
                className={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between gap-2 transition ${
                  active ? 'bg-blue-50/80 text-brand font-medium' : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className="truncate">{opt.label}</span>
                {active && <Check className="w-3.5 h-3.5 text-brand shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function DynamicFieldsForm({ fields = [], values = {}, onChange, readOnly = false }) {
  if (!fields || fields.length === 0) return null;
  const update = (key, val) => onChange({ ...values, [key]: val });

  return (
    <div className="space-y-2.5">
      {fields.map((f) => (
        <div key={f.key}>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">
            {f.label}
            {f.required && <span className="text-rose-500 ml-0.5">*</span>}
          </label>
          {f.type === 'select' ? (
            <NiceSelect
              disabled={readOnly}
              value={values[f.key] || ''}
              onChange={(val) => update(f.key, val)}
              placeholder={f.placeholder || `请选择${f.label}`}
              options={f.options || []}
            />
          ) : f.type === 'textarea' ? (
            <textarea
              disabled={readOnly}
              rows={3}
              value={values[f.key] || ''}
              onChange={(e) => update(f.key, e.target.value)}
              placeholder={f.placeholder || ''}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand disabled:bg-slate-50"
            />
          ) : (
            <input
              type={f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : 'text'}
              disabled={readOnly}
              value={values[f.key] || ''}
              onChange={(e) => update(f.key, e.target.value)}
              placeholder={f.placeholder || ''}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand disabled:bg-slate-50"
            />
          )}
        </div>
      ))}
    </div>
  );
}

export function WidgetSlot({ widgets, name, props = {} }) {
  const Comp = widgets?.[name];
  if (typeof Comp !== 'function') return null;
  try {
    return <Comp {...props} />;
  } catch (err) {
    return (
      <div className="p-2 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded">
        扩展组件 {name} 渲染异常：{err.message}
      </div>
    );
  }
}
