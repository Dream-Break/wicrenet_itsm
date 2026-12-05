import React, { useEffect, useState } from 'react';
import {
  Filter,
  Sparkles,
  Bookmark,
  Plus,
  Trash2,
  X,
  ChevronDown,
  Globe,
  Lock,
  Check,
} from 'lucide-react';
import { apiFetch } from '../api';
import { NiceSelect } from './UiBits';
import { showToast, openConfirm } from './AppDialog';

const OPS = [
  { value: 'eq', label: '等于' },
  { value: 'neq', label: '不等于' },
  { value: 'contains', label: '包含' },
  { value: 'in', label: '属于(逗号分隔)' },
  { value: 'is_null', label: '为空' },
  { value: 'not_null', label: '不为空' },
];

export default function SavedViewsBar({
  entityType = 'incident',
  defaultViews = [],
  activeViewKey,
  onSelectDefaultView,
  customConditions = [],
  onApplyConditions,
  fieldDefs = [],
  user,
}) {
  const [savedViews, setSavedViews] = useState([]);
  const [activeSavedId, setActiveSavedId] = useState(null);
  const [showViewMenu, setShowViewMenu] = useState(false);
  const [showFilterPopover, setShowFilterPopover] = useState(false);

  // Draft conditions inside popover
  const [draftConds, setDraftConds] = useState([]);
  const [nlQuery, setNlQuery] = useState('');
  const [nlLoading, setNlLoading] = useState(false);
  const [nlHint, setNlHint] = useState('');

  // Save view form inside popover
  const [showSaveForm, setShowSaveForm] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveVis, setSaveVis] = useState('private');
  const [saving, setSaving] = useState(false);

  async function loadSavedViews() {
    try {
      const res = await apiFetch(`/api/saved-views?entity_type=${entityType}`);
      setSavedViews(res.views || []);
    } catch {}
  }

  useEffect(() => {
    loadSavedViews();
  }, [entityType]);

  function openFilterPopover() {
    setDraftConds(
      customConditions.length > 0
        ? customConditions.map((c) => ({ ...c }))
        : [{ field: fieldDefs[0]?.key || 'priority', op: 'eq', value: '' }]
    );
    setNlHint('');
    setShowSaveForm(false);
    setShowViewMenu(false);
    setShowFilterPopover((v) => !v);
  }

  async function handleParseNl(e) {
    e?.preventDefault();
    if (!nlQuery.trim() || nlLoading) return;
    setNlLoading(true);
    setNlHint('');
    try {
      const res = await apiFetch('/api/saved-views/parse-nl', {
        method: 'POST',
        body: { query: nlQuery.trim(), entity_type: entityType },
      });
      if (Array.isArray(res.conditions) && res.conditions.length > 0) {
        setDraftConds(res.conditions);
        setNlHint(res.summary || `已解析 ${res.conditions.length} 条条件`);
      } else {
        setNlHint('未能识别出有效条件，请尝试更具体描述');
      }
    } catch (err) {
      setNlHint(err.message);
    } finally {
      setNlLoading(false);
    }
  }

  function applyDraft() {
    const clean = draftConds.filter(
      (c) => c.field && (c.op === 'is_null' || c.op === 'not_null' || String(c.value ?? '').trim() !== '')
    );
    setActiveSavedId(null);
    onApplyConditions(clean);
    setShowFilterPopover(false);
  }

  async function handleSaveView(e) {
    e.preventDefault();
    if (!saveName.trim()) return;
    setSaving(true);
    try {
      const clean = draftConds.filter(
        (c) => c.field && (c.op === 'is_null' || c.op === 'not_null' || String(c.value ?? '').trim() !== '')
      );
      const res = await apiFetch('/api/saved-views', {
        method: 'POST',
        body: {
          entity_type: entityType,
          name: saveName.trim(),
          visibility: saveVis,
          base_view: activeViewKey,
          conditions: clean,
        },
      });
      setSaveName('');
      setShowSaveForm(false);
      await loadSavedViews();
      if (res.view) {
        setActiveSavedId(res.view.id);
        onApplyConditions(clean);
        setShowFilterPopover(false);
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  }

  function selectSavedView(sv) {
    setActiveSavedId(sv.id);
    onSelectDefaultView(sv.base_view || 'all');
    onApplyConditions(sv.conditions || []);
    setShowViewMenu(false);
  }

  async function deleteSavedView(id, e) {
    e.stopPropagation();
    const ok = await openConfirm({ title: '删除自定义视图', message: '确定删除此自定义视图吗？', confirmText: '删除', danger: true });
    if (!ok) return;
    await apiFetch(`/api/saved-views/${id}`, { method: 'DELETE' });
    if (activeSavedId === id) {
      setActiveSavedId(null);
      onApplyConditions([]);
    }
    showToast('已删除自定义视图', 'info');
    loadSavedViews();
  }

  function formatConditionLabel(c) {
    const def = fieldDefs.find((f) => f.key === c.field);
    const fLabel = def?.label || c.field;
    const opLabel = OPS.find((o) => o.value === c.op)?.label || c.op;
    if (c.op === 'is_null' || c.op === 'not_null') return `${fLabel} ${opLabel}`;
    const optLabel = def?.options?.find((o) => String(o.value) === String(c.value))?.label || c.value;
    return `${fLabel} ${opLabel} ${optLabel}`;
  }

  const activeSaved = savedViews.find((v) => v.id === activeSavedId);
  const currentTitle = activeSaved
    ? activeSaved.name
    : defaultViews.find((v) => v.id === activeViewKey)?.label || '全部视图';

  const myViews = savedViews.filter((v) => v.visibility === 'private');
  const sharedViews = savedViews.filter((v) => v.visibility === 'shared');

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2 relative">
        {/* Saved + Default View Selector Dropdown */}
        <div className="relative">
          <button
            onClick={() => { setShowViewMenu((v) => !v); setShowFilterPopover(false); }}
            className="px-2.5 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 flex items-center gap-1.5 whitespace-nowrap"
          >
            {activeSaved && <Bookmark className="w-3.5 h-3.5 text-brand" />}
            <span>{currentTitle}</span>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
          </button>

          {showViewMenu && (
            <div className="absolute left-0 top-9 w-64 bg-white rounded-lg shadow-xl border border-slate-200 py-1.5 z-40 text-xs">
              <div className="px-3 py-1 text-[10px] font-semibold uppercase text-slate-400">系统默认视图</div>
              {defaultViews.map((v) => {
                const selected = !activeSavedId && activeViewKey === v.id;
                return (
                  <button
                    key={v.id}
                    onClick={() => { setActiveSavedId(null); onSelectDefaultView(v.id); onApplyConditions([]); setShowViewMenu(false); }}
                    className={`w-full px-3 py-1.5 text-left hover:bg-slate-50 flex items-center justify-between ${selected ? 'text-brand font-semibold bg-blue-50/40' : 'text-slate-700'}`}
                  >
                    <span>{v.label}</span>
                    {selected && <Check className="w-3.5 h-3.5" />}
                  </button>
                );
              })}

              {myViews.length > 0 && (
                <>
                  <div className="px-3 pt-2 pb-1 mt-1 border-t border-slate-100 text-[10px] font-semibold uppercase text-slate-400 flex items-center gap-1">
                    <Lock className="w-3 h-3" /> 我的自定义视图
                  </div>
                  {myViews.map((sv) => (
                    <div
                      key={sv.id}
                      onClick={() => selectSavedView(sv)}
                      className={`px-3 py-1.5 hover:bg-slate-50 cursor-pointer flex items-center justify-between gap-2 ${activeSavedId === sv.id ? 'text-brand font-semibold bg-blue-50/40' : 'text-slate-700'}`}
                    >
                      <span className="truncate">{sv.name}</span>
                      <button onClick={(e) => deleteSavedView(sv.id, e)} className="p-0.5 text-slate-400 hover:text-rose-600">
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </>
              )}

              {sharedViews.length > 0 && (
                <>
                  <div className="px-3 pt-2 pb-1 mt-1 border-t border-slate-100 text-[10px] font-semibold uppercase text-slate-400 flex items-center gap-1">
                    <Globe className="w-3 h-3" /> 团队共享视图
                  </div>
                  {sharedViews.map((sv) => (
                    <div
                      key={sv.id}
                      onClick={() => selectSavedView(sv)}
                      className={`px-3 py-1.5 hover:bg-slate-50 cursor-pointer flex items-center justify-between gap-2 ${activeSavedId === sv.id ? 'text-brand font-semibold bg-blue-50/40' : 'text-slate-700'}`}
                    >
                      <span className="truncate">{sv.name} <span className="text-[10px] text-slate-400">({sv.created_by_name})</span></span>
                      {(Number(sv.created_by) === Number(user?.id) || user?.role_code === 'admin') && (
                        <button onClick={(e) => deleteSavedView(sv.id, e)} className="p-0.5 text-slate-400 hover:text-rose-600">
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
        </div>

        {/* Quick 3 Shortcut Pills */}
        <div className="hidden xl:flex items-center bg-slate-100 p-0.5 rounded-md">
          {defaultViews.slice(0, 4).map((v) => {
            const active = !activeSavedId && activeViewKey === v.id;
            return (
              <button
                key={v.id}
                onClick={() => { setActiveSavedId(null); onSelectDefaultView(v.id); }}
                className={`px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap transition ${
                  active ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {v.shortLabel || v.label}
              </button>
            );
          })}
        </div>

        {/* Custom Filter Builder Trigger */}
        <div className="relative">
          <button
            onClick={openFilterPopover}
            className={`px-2.5 py-1.5 rounded-md border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition ${
              customConditions.length > 0
                ? 'border-brand bg-blue-50/70 text-brand'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Filter className="w-3.5 h-3.5" />
            自定义筛选{customConditions.length > 0 ? ` (${customConditions.length})` : ''}
          </button>

          {showFilterPopover && (
            <div className="absolute left-0 top-9 w-[540px] max-w-[92vw] bg-white rounded-xl shadow-2xl border border-slate-200 p-4 z-50 space-y-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900">自定义筛选条件 & 保存视图</span>
                <button onClick={() => setShowFilterPopover(false)} className="text-slate-400 hover:text-slate-700">
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Natural Language One-Line Smart Filter */}
              <form onSubmit={handleParseNl} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-indigo-700">
                  <Sparkles className="w-3.5 h-3.5" /> 一句话智能生成条件
                </div>
                <div className="flex gap-1.5">
                  <input
                    value={nlQuery}
                    onChange={(e) => setNlQuery(e.target.value)}
                    placeholder={entityType === 'incident' ? '例如：近7天应用支持组未关闭的 P1 P2 超期事件' : '例如：近7天审批中的服务请求'}
                    className="flex-1 px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white focus:outline-none focus:border-brand"
                  />
                  <button type="submit" disabled={nlLoading} className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 shrink-0">
                    {nlLoading ? '解析中...' : '智能解析'}
                  </button>
                </div>
                {nlHint && <div className="text-[11px] text-emerald-700">{nlHint}</div>}
              </form>

              {/* Structured Multi-Condition Rows */}
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {draftConds.map((c, idx) => {
                  const def = fieldDefs.find((f) => f.key === c.field);
                  const hideVal = c.op === 'is_null' || c.op === 'not_null';
                  return (
                    <div key={idx} className="flex items-center gap-1.5">
                      <NiceSelect
                        size="xs"
                        className="w-36 shrink-0"
                        value={c.field}
                        onChange={(v) => {
                          const next = [...draftConds];
                          next[idx] = { ...c, field: v, value: '' };
                          setDraftConds(next);
                        }}
                        placeholder=""
                        options={fieldDefs.map((f) => ({ value: f.key, label: f.label }))}
                      />

                      <NiceSelect
                        size="xs"
                        className="w-28 shrink-0"
                        value={c.op}
                        onChange={(v) => {
                          const next = [...draftConds];
                          next[idx] = { ...c, op: v };
                          setDraftConds(next);
                        }}
                        placeholder=""
                        options={OPS}
                      />

                      {!hideVal && (
                        def?.options ? (
                          <NiceSelect
                            size="xs"
                            className="flex-1"
                            value={c.value || ''}
                            onChange={(v) => {
                              const next = [...draftConds];
                              next[idx] = { ...c, value: v };
                              setDraftConds(next);
                            }}
                            placeholder="选择值..."
                            options={def.options}
                          />
                        ) : (
                          <input
                            value={c.value || ''}
                            onChange={(e) => {
                              const next = [...draftConds];
                              next[idx] = { ...c, value: e.target.value };
                              setDraftConds(next);
                            }}
                            placeholder={def?.placeholder || '输入匹配值...'}
                            className="flex-1 px-2.5 py-1 text-xs border border-slate-200 rounded-md"
                          />
                        )
                      )}

                      <button
                        type="button"
                        onClick={() => setDraftConds(draftConds.filter((_, i) => i !== idx))}
                        className="p-1.5 text-slate-400 hover:text-rose-600 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setDraftConds([...draftConds, { field: fieldDefs[0]?.key || 'priority', op: 'eq', value: '' }])}
                  className="text-xs font-medium text-brand hover:underline flex items-center gap-1 pt-0.5"
                >
                  <Plus className="w-3.5 h-3.5" /> 添加筛选条件
                </button>
              </div>

              {/* Save as Personal/Shared View Inline Form */}
              {showSaveForm && (
                <form onSubmit={handleSaveView} className="p-2.5 rounded-lg bg-blue-50/60 border border-blue-200 flex flex-wrap items-center gap-2">
                  <input
                    required
                    value={saveName}
                    onChange={(e) => setSaveName(e.target.value)}
                    placeholder="视图名称，如：我的重点关注P1/P2"
                    className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs border border-blue-200 rounded-md bg-white"
                  />
                  <NiceSelect
                    size="xs"
                    className="w-28"
                    value={saveVis}
                    onChange={setSaveVis}
                    placeholder=""
                    options={[{ value: 'private', label: '仅自己可见' }, { value: 'shared', label: '共享给团队' }]}
                  />
                  <button type="submit" disabled={saving} className="px-3 py-1.5 text-xs font-medium rounded-md btn-brand">
                    {saving ? '保存中...' : '确认保存'}
                  </button>
                </form>
              )}

              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowSaveForm((v) => !v)}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-brand flex items-center gap-1"
                >
                  <Bookmark className="w-3.5 h-3.5" /> 保存为常用视图
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => { setDraftConds([]); onApplyConditions([]); setActiveSavedId(null); setShowFilterPopover(false); }}
                    className="px-3 py-1.5 text-xs text-slate-500 hover:bg-slate-100 rounded-md"
                  >
                    清空条件
                  </button>
                  <button type="button" onClick={applyDraft} className="px-4 py-1.5 text-xs font-medium rounded-md btn-brand">
                    应用筛选
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Active Custom Filter Chips Strip (only renders when custom conditions exist) */}
      {customConditions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-2">
          {customConditions.map((c, idx) => (
            <span key={idx} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-brand border border-blue-200 text-[11px]">
              {formatConditionLabel(c)}
              <button
                onClick={() => {
                  const next = customConditions.filter((_, i) => i !== idx);
                  setActiveSavedId(null);
                  onApplyConditions(next);
                }}
                className="hover:text-rose-600"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
          <button
            onClick={() => { setActiveSavedId(null); onApplyConditions([]); }}
            className="text-[11px] text-slate-400 hover:text-slate-700 ml-1"
          >
            清空全部
          </button>
        </div>
      )}
    </div>
  );
}
