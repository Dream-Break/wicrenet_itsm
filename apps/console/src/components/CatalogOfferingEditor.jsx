import React, { useEffect, useState } from 'react';
import { Sparkles, Plus, Trash2, X, GitBranch, ArrowRight } from 'lucide-react';
import { apiFetch } from '../api';
import { NiceSelect } from './UiBits';

export default function CatalogOfferingEditor({
  offering = null,
  categories = [],
  supportGroups = [],
  onClose,
  onSaved,
}) {
  const isEdit = Boolean(offering?.id);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiMsg, setAiMsg] = useState('');
  const [workflows, setWorkflows] = useState([]);

  useEffect(() => {
    apiFetch('/api/workflows/definitions')
      .then((r) => setWorkflows(r.definitions || []))
      .catch(() => {});
  }, []);

  const [form, setForm] = useState(() => ({
    code: offering?.code || `SR-${Date.now().toString(36).slice(-4).toUpperCase()}`,
    name: offering?.name || '',
    catalog_category_id: String(offering?.catalog_category_id || categories[0]?.id || ''),
    default_support_group_id: String(offering?.default_support_group_id || supportGroups[0]?.id || ''),
    workflow_definition_id: offering?.workflow_definition_id ? String(offering.workflow_definition_id) : '',
    estimated_delivery_hours: offering?.estimated_delivery_hours || 16,
    short_desc: offering?.short_desc || '',
    description: offering?.description || '',
    is_featured: offering ? Boolean(offering.is_featured) : true,
    form_schema: offering?.form_schema || [
      { key: 'reason', label: '申请说明', type: 'textarea', required: true, placeholder: '请说明业务需求' },
    ],
    approval_flow: offering?.approval_flow || [
      { step_order: 1, step_name: '直属主管审批', approver_type: 'direct_manager', mode: 'serial' },
    ],
    fulfillment_template: offering?.fulfillment_template || [],
  }));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  async function handleAiGenerate(e) {
    e.preventDefault();
    if (!aiPrompt.trim() || aiLoading) return;
    setAiLoading(true);
    setAiMsg('');
    setErr('');
    try {
      const res = await apiFetch('/api/catalog/ai-draft', {
        method: 'POST',
        body: { prompt: aiPrompt.trim() },
      });
      const d = res.draft || {};
      setForm((prev) => ({
        ...prev,
        code: isEdit ? prev.code : (d.code || prev.code),
        name: d.name || prev.name,
        short_desc: d.short_desc || prev.short_desc,
        description: d.description || prev.description,
        catalog_category_id: String(d.catalog_category_id || prev.catalog_category_id),
        default_support_group_id: String(d.default_support_group_id || prev.default_support_group_id),
        estimated_delivery_hours: Number(d.estimated_delivery_hours || prev.estimated_delivery_hours),
        form_schema: Array.isArray(d.form_schema) ? d.form_schema : prev.form_schema,
        approval_flow: Array.isArray(d.approval_flow) ? d.approval_flow : prev.approval_flow,
        fulfillment_template: Array.isArray(d.fulfillment_template) ? d.fulfillment_template : prev.fulfillment_template,
      }));
      setAiMsg(`已通过 ${res.engine} 自动生成表单字段、审批链与履行子任务，可在下方继续可视化微调`);
    } catch (error) {
      setErr(error.message);
    } finally {
      setAiLoading(false);
    }
  }

  async function handleSave(e) {
    e.preventDefault();
    setErr('');
    if (!form.name.trim() || !form.code.trim()) {
      setErr('请填写服务名称和编码');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        catalog_category_id: Number(form.catalog_category_id),
        default_support_group_id: form.default_support_group_id ? Number(form.default_support_group_id) : null,
        workflow_definition_id: form.workflow_definition_id ? Number(form.workflow_definition_id) : null,
        estimated_delivery_hours: Number(form.estimated_delivery_hours || 24),
      };
      if (isEdit) {
        await apiFetch(`/api/catalog/offerings/${offering.id}`, { method: 'PATCH', body: payload });
      } else {
        await apiFetch('/api/catalog/offerings', { method: 'POST', body: payload });
      }
      onSaved();
    } catch (error) {
      setErr(error.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              {isEdit ? `编辑服务目录项：${offering.name}` : '新增服务请求目录项'}
            </h3>
            <p className="text-[11px] text-slate-500">支持 AI 一句话生成完整方案，也可直接可视化增删表单、审批节点与履行任务</p>
          </div>
          <button onClick={onClose} className="p-1 rounded hover:bg-slate-100"><X className="w-4 h-4 text-slate-400" /></button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {/* AI One-Sentence Draft Generator */}
          <form onSubmit={handleAiGenerate} className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
            <div className="text-xs font-semibold text-indigo-700 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" /> AI 一句话生成服务请求配置
            </div>
            <div className="flex gap-2">
              <input
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder="例如：新增「GitLab 代码仓库创建」服务，需直属主管与应用负责人二级审批，审批后自动拆解建库与授权任务"
                className="flex-1 px-3 py-1.5 text-xs border border-slate-200 rounded-md bg-white focus:outline-none focus:border-brand"
              />
              <button type="submit" disabled={aiLoading} className="px-3.5 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 shrink-0">
                {aiLoading ? '生成中...' : 'AI 生成方案'}
              </button>
            </div>
            {aiMsg && <div className="text-[11px] text-emerald-700">{aiMsg}</div>}
          </form>

          {err && <div className="p-2.5 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-700">{err}</div>}

          {/* Basic Info */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-500 mb-1">服务名称 *</label>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="如：GitLab 代码仓库创建申请" className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md" />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">服务编码 *</label>
              <input value={form.code} disabled={isEdit} onChange={(e) => setForm({ ...form, code: e.target.value })} className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md disabled:bg-slate-50" />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">所属目录分类</label>
              <NiceSelect
                value={form.catalog_category_id}
                onChange={(v) => setForm({ ...form, catalog_category_id: v })}
                placeholder="选择分类"
                options={categories.map((c) => ({ value: String(c.id), label: c.name }))}
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">默认履行支持组</label>
              <NiceSelect
                value={form.default_support_group_id}
                onChange={(v) => setForm({ ...form, default_support_group_id: v })}
                placeholder="选择支持组"
                options={supportGroups.map((g) => ({ value: String(g.id), label: g.name }))}
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">预计交付时长 (小时)</label>
              <input type="number" value={form.estimated_delivery_hours} onChange={(e) => setForm({ ...form, estimated_delivery_hours: e.target.value })} className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md" />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-[11px] font-medium text-slate-500 mb-1">一句话简介（展示在 DWP 目录卡片）</label>
              <input value={form.short_desc} onChange={(e) => setForm({ ...form, short_desc: e.target.value })} className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md" />
            </div>
          </div>

          {/* 1. Dynamic Form Fields */}
          <div className="space-y-2 pt-3 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">1. 申请表单字段 ({form.form_schema.length})</span>
              <button
                type="button"
                onClick={() => setForm({ ...form, form_schema: [...form.form_schema, { key: `f_${Date.now().toString(36).slice(-4)}`, label: '新字段', type: 'text', required: false }] })}
                className="text-xs text-brand hover:underline flex items-center gap-0.5"
              >
                <Plus className="w-3.5 h-3.5" /> 添加字段
              </button>
            </div>
            <div className="space-y-2">
              {form.form_schema.map((f, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center bg-slate-50 p-2 rounded-md border border-slate-200/80">
                  <input
                    value={f.label}
                    onChange={(e) => { const n = [...form.form_schema]; n[idx] = { ...f, label: e.target.value }; setForm({ ...form, form_schema: n }); }}
                    placeholder="字段标题"
                    className="col-span-4 px-2 py-1 text-xs border border-slate-200 rounded bg-white"
                  />
                  <div className="col-span-3">
                    <NiceSelect
                      size="xs"
                      value={f.type}
                      onChange={(v) => { const n = [...form.form_schema]; n[idx] = { ...f, type: v, options: v === 'select' && !f.options ? ['选项A', '选项B'] : f.options }; setForm({ ...form, form_schema: n }); }}
                      placeholder=""
                      options={[
                        { value: 'text', label: '单行文本' },
                        { value: 'textarea', label: '多行文本' },
                        { value: 'select', label: '下拉选择' },
                        { value: 'date', label: '日期' },
                      ]}
                    />
                  </div>
                  <input
                    value={f.type === 'select' ? (f.options || []).join(',') : (f.placeholder || '')}
                    onChange={(e) => {
                      const n = [...form.form_schema];
                      if (f.type === 'select') n[idx] = { ...f, options: e.target.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean) };
                      else n[idx] = { ...f, placeholder: e.target.value };
                      setForm({ ...form, form_schema: n });
                    }}
                    placeholder={f.type === 'select' ? '逗号分隔选项' : '输入提示'}
                    className="col-span-3 px-2 py-1 text-xs border border-slate-200 rounded bg-white"
                  />
                  <label className="col-span-1 flex items-center justify-center gap-1 text-[11px] text-slate-600">
                    <input type="checkbox" checked={Boolean(f.required)} onChange={(e) => { const n = [...form.form_schema]; n[idx] = { ...f, required: e.target.checked }; setForm({ ...form, form_schema: n }); }} />
                    必填
                  </label>
                  <button type="button" onClick={() => setForm({ ...form, form_schema: form.form_schema.filter((_, i) => i !== idx) })} className="col-span-1 flex justify-center text-slate-400 hover:text-rose-600">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* 2. Unified DAG Workflow Engine Binding (Primary) */}
          <div className="space-y-2.5 pt-3 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                <GitBranch className="w-3.5 h-3.5 text-brand" /> 2. 驱动流程引擎（推荐绑定 DAG 可视化流程）
              </span>
              {form.workflow_definition_id && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold border border-emerald-200">
                  已切换为 DAG 引擎驱动
                </span>
              )}
            </div>
            <NiceSelect
              value={form.workflow_definition_id}
              onChange={(v) => setForm({ ...form, workflow_definition_id: v })}
              placeholder="不使用 DAG 引擎（沿用下方传统线性审批与任务）"
              options={workflows.map((w) => ({
                value: String(w.id),
                label: `[${w.module_type}] ${w.name} (v${w.version})`,
              }))}
            />
            {form.workflow_definition_id && (() => {
              const boundWf = workflows.find((w) => String(w.id) === String(form.workflow_definition_id));
              const wfNodes = boundWf?.dag?.nodes || [];
              return boundWf ? (
                <div className="p-3 rounded-lg bg-blue-50/50 border border-blue-200/80 space-y-2 text-xs">
                  <div className="text-[11px] text-slate-600">
                    提交服务请求后将自动拉起 <strong>{boundWf.name}</strong> 实例，审批与履约任务均由该 DAG 流程实时编排推进（可在「流程引擎」页面拖拽修改节点）：
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {wfNodes.map((n, i) => (
                      <React.Fragment key={n.id}>
                        <span className="px-2 py-0.5 rounded bg-white border border-blue-200 text-[11px] font-medium text-slate-800">
                          {n.label}
                        </span>
                        {i < wfNodes.length - 1 && <ArrowRight className="w-3 h-3 text-slate-400" />}
                      </React.Fragment>
                    ))}
                  </div>
                </div>
              ) : null;
            })()}
          </div>

          {/* Legacy Linear Approval & Task Editors (Only shown when no DAG workflow is bound) */}
          {!form.workflow_definition_id && (
            <>
          {/* 2b. Approval Flow */}
          <div className="space-y-2 pt-3 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">传统线性多级审批 ({form.approval_flow.length} 级，留空则免审批)</span>
              <button
                type="button"
                onClick={() => setForm({ ...form, approval_flow: [...form.approval_flow, { step_order: form.approval_flow.length + 1, step_name: `第 ${form.approval_flow.length + 1} 级审批`, approver_type: 'direct_manager', mode: 'serial' }] })}
                className="text-xs text-brand hover:underline flex items-center gap-0.5"
              >
                <Plus className="w-3.5 h-3.5" /> 添加审批级
              </button>
            </div>
            <div className="space-y-2">
              {form.approval_flow.map((a, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center bg-slate-50 p-2 rounded-md border border-slate-200/80">
                  <span className="col-span-1 text-center font-mono text-[11px] text-slate-500">S{a.step_order}</span>
                  <input
                    value={a.step_name}
                    onChange={(e) => { const n = [...form.approval_flow]; n[idx] = { ...a, step_name: e.target.value }; setForm({ ...form, approval_flow: n }); }}
                    className="col-span-4 px-2 py-1 text-xs border border-slate-200 rounded bg-white"
                  />
                  <div className="col-span-3">
                    <NiceSelect
                      size="xs"
                      value={a.approver_type}
                      onChange={(v) => {
                        const n = [...form.approval_flow];
                        n[idx] = {
                          ...a,
                          approver_type: v,
                          support_group_code: v === 'support_group_lead' || v === 'approval_group' ? (v === 'approval_group' ? 'SG-CAB' : supportGroups[0]?.code || 'SG-APP') : undefined,
                          mode: v === 'approval_group' ? (a.mode === 'all' ? 'all' : 'any') : 'serial',
                        };
                        setForm({ ...form, approval_flow: n });
                      }}
                      placeholder=""
                      options={[
                        { value: 'direct_manager', label: '申请人直属主管' },
                        { value: 'assignee_manager', label: '执行人直属主管' },
                        { value: 'support_group_lead', label: '支持组负责人' },
                        { value: 'approval_group', label: '审批委员会/组 (CAB)' },
                      ]}
                    />
                  </div>
                  <div className="col-span-3 flex gap-1">
                    {a.approver_type === 'support_group_lead' || a.approver_type === 'approval_group' ? (
                      <>
                        <NiceSelect
                          size="xs"
                          className="flex-1"
                          value={a.support_group_code || ''}
                          onChange={(v) => { const n = [...form.approval_flow]; n[idx] = { ...a, support_group_code: v }; setForm({ ...form, approval_flow: n }); }}
                          placeholder="选组"
                          options={supportGroups.map((g) => ({ value: g.code, label: g.name }))}
                        />
                        {a.approver_type === 'approval_group' && (
                          <NiceSelect
                            size="xs"
                            className="w-16"
                            value={a.mode || 'any'}
                            onChange={(v) => { const n = [...form.approval_flow]; n[idx] = { ...a, mode: v }; setForm({ ...form, approval_flow: n }); }}
                            placeholder=""
                            options={[{ value: 'any', label: '或签' }, { value: 'all', label: '会签' }]}
                          />
                        )}
                      </>
                    ) : (
                      <span className="text-[11px] text-slate-400 px-1">按组织汇报线动态解析</span>
                    )}
                  </div>
                  <button type="button" onClick={() => setForm({ ...form, approval_flow: form.approval_flow.filter((_, i) => i !== idx).map((x, i) => ({ ...x, step_order: i + 1 })) })} className="col-span-1 flex justify-center text-slate-400 hover:text-rose-600">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* 3. Fulfillment Tasks Template */}
          <div className="space-y-2 pt-3 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">3. 履行子任务拆解模板 ({form.fulfillment_template.length} 项，同阶段号并行)</span>
              <button
                type="button"
                onClick={() => setForm({ ...form, fulfillment_template: [...form.fulfillment_template, { seq_order: form.fulfillment_template.length + 1, execution_mode: 'serial', title: '新履行子任务', support_group_code: supportGroups[0]?.code || 'SG-DESK', description: '' }] })}
                className="text-xs text-brand hover:underline flex items-center gap-0.5"
              >
                <Plus className="w-3.5 h-3.5" /> 添加子任务
              </button>
            </div>
            <div className="space-y-2">
              {form.fulfillment_template.map((t, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center bg-slate-50 p-2 rounded-md border border-slate-200/80">
                  <input
                    type="number"
                    min={1}
                    value={t.seq_order}
                    onChange={(e) => { const n = [...form.fulfillment_template]; n[idx] = { ...t, seq_order: Number(e.target.value || 1) }; setForm({ ...form, fulfillment_template: n }); }}
                    className="col-span-1 px-1.5 py-1 text-xs border border-slate-200 rounded bg-white text-center font-mono"
                    title="阶段号（相同阶段号并行执行）"
                  />
                  <input
                    value={t.title}
                    onChange={(e) => { const n = [...form.fulfillment_template]; n[idx] = { ...t, title: e.target.value }; setForm({ ...form, fulfillment_template: n }); }}
                    placeholder="任务标题"
                    className="col-span-5 px-2 py-1 text-xs border border-slate-200 rounded bg-white"
                  />
                  <div className="col-span-2">
                    <NiceSelect
                      size="xs"
                      value={t.execution_mode || 'serial'}
                      onChange={(v) => { const n = [...form.fulfillment_template]; n[idx] = { ...t, execution_mode: v }; setForm({ ...form, fulfillment_template: n }); }}
                      placeholder=""
                      options={[{ value: 'serial', label: '串行' }, { value: 'parallel', label: '并行' }]}
                    />
                  </div>
                  <div className="col-span-3">
                    <NiceSelect
                      size="xs"
                      value={t.support_group_code || ''}
                      onChange={(v) => { const n = [...form.fulfillment_template]; n[idx] = { ...t, support_group_code: v }; setForm({ ...form, fulfillment_template: n }); }}
                      placeholder="支持组"
                      options={supportGroups.map((g) => ({ value: g.code, label: g.name }))}
                    />
                  </div>
                  <button type="button" onClick={() => setForm({ ...form, fulfillment_template: form.fulfillment_template.filter((_, i) => i !== idx) })} className="col-span-1 flex justify-center text-slate-400 hover:text-rose-600">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
            </>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between shrink-0 bg-slate-50/70">
          <label className="flex items-center gap-1.5 text-xs text-slate-600">
            <input type="checkbox" checked={form.is_featured} onChange={(e) => setForm({ ...form, is_featured: e.target.checked })} />
            在 DWP 自助门户首页重点推荐
          </label>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="px-3.5 py-1.5 text-xs text-slate-600 hover:bg-slate-200/70 rounded-md">取消</button>
            <button type="button" disabled={saving} onClick={handleSave} className="px-4 py-1.5 text-xs font-semibold rounded-md btn-brand">
              {saving ? '发布中...' : isEdit ? '保存更新' : '发布至服务目录'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
