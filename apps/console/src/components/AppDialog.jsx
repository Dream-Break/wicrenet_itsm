import React, { useEffect, useState } from 'react';
import { CheckCircle2, AlertCircle, Info, X, HelpCircle } from 'lucide-react';

let _pushToast = null;
let _openDialog = null;

export function showToast(message, type = 'info') {
  if (_pushToast) _pushToast({ id: Date.now() + Math.random(), message: String(message || ''), type });
}

export function openConfirm({ title = '请确认操作', message = '', confirmText = '确认', cancelText = '取消', danger = false }) {
  return new Promise((resolve) => {
    if (!_openDialog) return resolve(false);
    _openDialog({ kind: 'confirm', title, message, confirmText, cancelText, danger, resolve });
  });
}

export function openPrompt({ title = '请输入内容', message = '', placeholder = '', defaultValue = '', confirmText = '确认', cancelText = '取消', required = false }) {
  return new Promise((resolve) => {
    if (!_openDialog) return resolve(null);
    _openDialog({ kind: 'prompt', title, message, placeholder, defaultValue, confirmText, cancelText, required, resolve });
  });
}

export function AppDialogHost() {
  const [toasts, setToasts] = useState([]);
  const [dialog, setDialog] = useState(null);
  const [inputVal, setInputVal] = useState('');
  const [inputErr, setInputErr] = useState('');

  useEffect(() => {
    _pushToast = (t) => {
      setToasts((prev) => [...prev.slice(-3), t]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((x) => x.id !== t.id));
      }, 3600);
    };
    _openDialog = (cfg) => {
      setInputVal(cfg.defaultValue || '');
      setInputErr('');
      setDialog(cfg);
    };
    return () => {
      _pushToast = null;
      _openDialog = null;
    };
  }, []);

  function closeCancel() {
    if (!dialog) return;
    const d = dialog;
    setDialog(null);
    d.resolve(d.kind === 'prompt' ? null : false);
  }

  function submitDialog(e) {
    e?.preventDefault();
    if (!dialog) return;
    if (dialog.kind === 'prompt') {
      if (dialog.required && !inputVal.trim()) {
        setInputErr('此项为必填内容');
        return;
      }
      const d = dialog;
      setDialog(null);
      d.resolve(inputVal);
    } else {
      const d = dialog;
      setDialog(null);
      d.resolve(true);
    }
  }

  return (
    <>
      {/* Top-Right Sleek Toast Stack */}
      <div className="fixed top-14 right-4 z-[90] flex flex-col gap-2 max-w-sm pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto px-3.5 py-2.5 rounded-lg shadow-lg border text-xs font-medium flex items-start gap-2 bg-white ${
              t.type === 'error'
                ? 'border-rose-200 text-rose-800'
                : t.type === 'success'
                  ? 'border-emerald-200 text-emerald-800'
                  : 'border-slate-200 text-slate-800'
            }`}
          >
            {t.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
            ) : t.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <Info className="w-4 h-4 text-brand shrink-0 mt-0.5" />
            )}
            <span className="flex-1 leading-relaxed">{t.message}</span>
            <button onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))} className="text-slate-400 hover:text-slate-700">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>

      {/* Clean Enterprise Confirm / Prompt Modal */}
      {dialog && (
        <div onClick={closeCancel} className="fixed inset-0 z-[80] bg-slate-900/45 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div onClick={(e) => e.stopPropagation()} className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <HelpCircle className={`w-4 h-4 ${dialog.danger ? 'text-rose-500' : 'text-brand'}`} />
                {dialog.title}
              </div>
              <button onClick={closeCancel} className="p-1 rounded hover:bg-slate-100 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={submitDialog} className="p-5 space-y-4">
              {dialog.message && <div className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap">{dialog.message}</div>}
              {dialog.kind === 'prompt' && (
                <div className="space-y-1.5">
                  <textarea
                    autoFocus
                    rows={3}
                    value={inputVal}
                    onChange={(e) => { setInputVal(e.target.value); setInputErr(''); }}
                    onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submitDialog(e); }}
                    placeholder={dialog.placeholder || '请输入...'}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/15"
                  />
                  {inputErr && <div className="text-[11px] text-rose-600">{inputErr}</div>}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={closeCancel} className="px-3.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-md">
                  {dialog.cancelText}
                </button>
                <button
                  type="submit"
                  className={`px-4 py-1.5 text-xs font-semibold rounded-md text-white ${
                    dialog.danger ? 'bg-rose-600 hover:bg-rose-700' : 'btn-brand'
                  }`}
                >
                  {dialog.confirmText}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
