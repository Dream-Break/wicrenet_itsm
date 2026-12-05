import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Check } from 'lucide-react';

export default function PortalSelect({
  value = '',
  onChange,
  options = [],
  placeholder = '请选择...',
  disabled = false,
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const normalized = options.map((opt) =>
    typeof opt === 'object' && opt !== null
      ? { value: String(opt.value ?? ''), label: String(opt.label ?? opt.value ?? '') }
      : { value: String(opt), label: String(opt) }
  );
  const current = normalized.find((o) => o.value === String(value ?? ''));

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen((v) => !v)}
        className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white text-left flex items-center justify-between gap-2 transition ${
          open ? 'border-brand ring-2 ring-brand/15' : 'border-slate-200 hover:border-slate-300'
        } ${disabled ? 'bg-slate-50 text-slate-400 cursor-not-allowed' : 'cursor-pointer'}`}
      >
        <span className={`truncate ${current ? 'text-slate-900' : 'text-slate-400'}`}>
          {current ? current.label : placeholder}
        </span>
        <ChevronDown className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180 text-brand' : ''}`} />
      </button>

      {open && (
        <div className="absolute left-0 right-0 top-full mt-1.5 bg-white rounded-xl shadow-xl border border-slate-200/90 py-1.5 z-50 max-h-64 overflow-y-auto">
          {normalized.map((opt) => {
            const active = opt.value === String(value ?? '');
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => { onChange(opt.value); setOpen(false); }}
                className={`w-full px-3.5 py-2.5 text-left text-sm flex items-center justify-between gap-2 transition ${
                  active ? 'bg-blue-50/80 text-brand font-medium' : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className="truncate">{opt.label}</span>
                {active && <Check className="w-4 h-4 text-brand shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
