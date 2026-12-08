import React, { useEffect, useState } from 'react';
import {
  Send,
  Paperclip,
  Download,
  Clock,
  Link2,
  Sparkles,
  CheckCircle2,
  PauseCircle,
  Play,
  RotateCcw,
  Lock,
  Globe,
  Plus,
  Copy,
  User,
  Check,
  AlertTriangle,
  Radio,
  Server,
  Save,
} from 'lucide-react';
import { apiFetch, getToken, getSandboxSessionId } from '../api';
import {
  StatusBadge,
  PriorityBadge,
  SlaBadge,
  DynamicFieldsForm,
  NiceSelect,
  formatDateTime,
} from '../components/UiBits';
import { showToast } from '../components/AppDialog';

const INCIDENT_STEPS = [
  { key: 'new', label: '新建' },
  { key: 'assigned', label: '已分派' },
  { key: 'in_progress', label: '处理中' },
  { key: 'pending', label: '挂起' },
  { key: 'resolved', label: '已解决' },
  { key: 'closed', label: '已关闭' },
];

export default function IncidentDetailPage({
  incidentId,
  user,
  extensions,
  lookups,
  onLoaded,
  onNavigate,
  onOpenAiForPage,
}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Ivanti-style Sub-Tabs inside Left Main Record Sheet
  const [subTab, setSubTab] = useState('details'); // details | relations | attachments | tasks

  const [propDraft, setPropDraft] = useState(null);
  const [customDraft, setCustomDraft] = useState({});
  const [cmdbCis, setCmdbCis] = useState([]);
  const [savingProps, setSavingProps] = useState(false);
  const [warRoomLoading, setWarRoomLoading] = useState(false);

  const [logContent, setLogContent] = useState('');
  const [logPublic, setLogPublic] = useState(true);
  const [logFilter, setLogFilter] = useState('all');

  const [transitionModal, setTransitionModal] = useState(null);
  const [pendingReason, setPendingReason] = useState('awaiting_customer');
  const [resolutionCode, setResolutionCode] = useState('fixed_permanently');
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [resolveChildren, setResolveChildren] = useState(true);
  const [modalErr, setModalErr] = useState('');

  const [showRelForm, setShowRelForm] = useState(false);
  const [relDraft, setRelDraft] = useState({ target_type: 'change', target_ref: '', target_label: '' });
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [taskDraft, setTaskDraft] = useState({ title: '', support_group_id: '', assignee_id: '', priority: 'P2' });
  const [copied, setCopied] = useState(false);
  const [showPlaybook, setShowPlaybook] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const res = await apiFetch(`/api/incidents/${incidentId}`);
      setData(res);
      const i = res.incident || {};
      setPropDraft({
        impact: i.impact || 'medium',
        urgency: i.urgency || 'medium',
        category_id: i.category_id ? String(i.category_id) : '',
        support_group_id: i.support_group_id ? String(i.support_group_id) : '',
        assignee_id: i.assignee_id ? String(i.assignee_id) : '',
        ci_id: i.ci_id ? String(i.ci_id) : '',
      });
      setCustomDraft(i.custom_fields || {});
      if (onLoaded && res.incident) onLoaded(res.incident);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    apiFetch('/api/cmdb/cis').then((r) => setCmdbCis(r.cis || [])).catch(() => {});
  }, [incidentId]);

  if (loading && !data) return <div className="p-8 text-xs text-slate-500">正在加载事件详情...</div>;
  if (error) return <div className="p-8 text-xs text-rose-600">{error}</div>;

  const inc = data.incident;
  const schema = extensions?.incidentSchema || {};
  const pendingReasons = schema.pendingReasons || [
    { value: 'awaiting_customer', label: '等待用户反馈' },
    { value: 'awaiting_vendor', label: '等待供应商' },
  ];
  const resolutionCodes = schema.resolutionCodes || [
    { value: 'fixed_permanently', label: '已彻底修复' },
    { value: 'workaround_applied', label: '已提供临时规避方案' },
  ];
  const allCustomFields = schema.customFields || [];
  const resolutionRequiredFields = allCustomFields.filter(
    (f) => Array.isArray(f.requiredOnStatus) && f.requiredOnStatus.includes('resolved')
  );

  async function patchIncident(payload, successMsg = '属性修改已保存并写入审计日志') {
    setSavingProps(true);
    try {
      await apiFetch(`/api/incidents/${inc.id}`, { method: 'PATCH', body: payload });
      showToast(successMsg, 'success');
      await load();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSavingProps(false);
    }
  }

  async function launchWarRoom() {
    setWarRoomLoading(true);
    try {
      const r = await apiFetch(`/api/incidents/${inc.id}/war-room`, { method: 'POST' });
      showToast(`已拉起应急协同群 ${r.roomCode} 并推送告警至值班团队`, 'success');
      await load();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setWarRoomLoading(false);
    }
  }

  const origProps = {
    impact: inc.impact || 'medium',
    urgency: inc.urgency || 'medium',
    category_id: inc.category_id ? String(inc.category_id) : '',
    support_group_id: inc.support_group_id ? String(inc.support_group_id) : '',
    assignee_id: inc.assignee_id ? String(inc.assignee_id) : '',
    ci_id: inc.ci_id ? String(inc.ci_id) : '',
  };
  const hasUnsavedChanges =
    Boolean(propDraft) &&
    (JSON.stringify(propDraft) !== JSON.stringify(origProps) ||
      JSON.stringify(customDraft || {}) !== JSON.stringify(inc.custom_fields || {}));

  async function saveAllPropertyChanges() {
    await patchIncident({
      impact: propDraft.impact,
      urgency: propDraft.urgency,
      category_id: propDraft.category_id || null,
      support_group_id: propDraft.support_group_id || null,
      assignee_id: propDraft.assignee_id || null,
      ci_id: propDraft.ci_id || null,
      custom_fields: customDraft,
    });
  }

  async function doTransition(toStatus, extra = {}) {
    setModalErr('');
    try {
      await apiFetch(`/api/incidents/${inc.id}/transition`, {
        method: 'POST',
        body: { toStatus, custom_fields: customDraft, ...extra },
      });
      setTransitionModal(null);
      setResolutionNotes('');
      await load();
    } catch (err) {
      if (transitionModal) setModalErr(err.message);
      else showToast(err.message, 'error');
    }
  }

  async function handleAddLog(e) {
    e.preventDefault();
    if (!logContent.trim()) return;
    await apiFetch(`/api/incidents/${inc.id}/logs`, {
      method: 'POST',
      body: { content: logContent, is_public: logPublic },
    });
    setLogContent('');
    await load();
  }

  async function handleUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    await apiFetch(`/api/incidents/${inc.id}/attachments`, { method: 'POST', formData: fd });
    e.target.value = '';
    await load();
  }

  async function handleAddRelation(e) {
    e.preventDefault();
    if (!relDraft.target_label && !relDraft.target_ref) return;
    await apiFetch(`/api/incidents/${inc.id}/relations`, {
      method: 'POST',
      body: {
        ...relDraft,
        relation_type: relDraft.target_type === 'change' ? 'caused_by_change' : relDraft.target_type === 'problem' ? 'linked_problem' : 'linked_ci',
      },
    });
    setShowRelForm(false);
    setRelDraft({ target_type: 'change', target_ref: '', target_label: '' });
    await load();
  }

  function copyTicketNo() {
    navigator.clipboard?.writeText(inc.ticket_no);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  }

  const allowedTransitions = extensions?.workflowRules?.incidentTransitions?.[inc.status] || [];
  const currentStepIdx = INCIDENT_STEPS.findIndex((s) => s.key === inc.status);
  const relatedTotal = (data.childIncidents || []).length + (data.relations || []).length + (inc.master_incident_id ? 1 : 0);
  const attachCount = (data.attachments || []).length;
  const taskCount = (data.tasks || []).length;

  const filteredLogs = (data.workLogs || []).filter((lg) => {
    if (logFilter === 'public') return lg.log_type === 'public_comment';
    if (logFilter === 'internal') return lg.log_type === 'internal_note';
    if (logFilter === 'system') return lg.log_type === 'system_event' || lg.log_type === 'status_change';
    return true;
  });

  return (
    <div className="h-full flex flex-col min-h-0 bg-[#f4f6f9]">
      {/* Compact Single Record Header + Inline Progress Strip */}
      <div className="bg-white border-b border-slate-200 px-5 py-3 shrink-0 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={copyTicketNo}
              className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-800 hover:text-brand inline-flex items-center gap-1 shrink-0"
              title="点击复制单号"
            >
              {inc.ticket_no}
              <Copy className="w-3 h-3 text-slate-400" />
              {copied && <span className="text-[10px] font-sans text-emerald-600">已复制</span>}
            </button>
            <PriorityBadge priority={inc.priority} showFull />
            <StatusBadge status={inc.status} />
            {inc.is_major === 1 && (
              <span className="px-1.5 py-0.5 text-[10px] font-bold bg-rose-600 text-white rounded shrink-0">MAJOR</span>
            )}
            <h1 className="text-[15px] font-semibold text-slate-900 truncate">{inc.title}</h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {(inc.is_major === 1 || inc.priority === 'P1') && !['closed', 'cancelled'].includes(inc.status) && (
              <button
                disabled={warRoomLoading}
                onClick={launchWarRoom}
                className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 flex items-center gap-1"
              >
                <Radio className="w-3.5 h-3.5" /> {warRoomLoading ? '拉起中...' : '拉起应急群'}
              </button>
            )}
            {allowedTransitions.includes('in_progress') && inc.status !== 'resolved' && (
              <button onClick={() => doTransition('in_progress')} className="px-3 py-1.5 text-xs font-medium rounded-md btn-brand flex items-center gap-1">
                <Play className="w-3.5 h-3.5" /> {inc.status === 'pending' ? '恢复处理' : '开始处理'}
              </button>
            )}
            {allowedTransitions.includes('pending') && (
              <button
                onClick={() => { setModalErr(''); setTransitionModal('pending'); }}
                className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-amber-50 hover:border-amber-300 hover:text-amber-800 flex items-center gap-1"
              >
                <PauseCircle className="w-3.5 h-3.5" /> 挂起
              </button>
            )}
            {allowedTransitions.includes('resolved') && (
              <button
                onClick={() => { setModalErr(''); setTransitionModal('resolved'); }}
                className="px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-700 flex items-center gap-1"
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> 解决事件
              </button>
            )}
            {inc.status === 'resolved' && allowedTransitions.includes('closed') && (
              <button onClick={() => doTransition('closed')} className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800">
                确认关闭
              </button>
            )}
            {inc.status === 'resolved' && allowedTransitions.includes('in_progress') && (
              <button onClick={() => doTransition('in_progress')} className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 flex items-center gap-1">
                <RotateCcw className="w-3.5 h-3.5" /> 重开
              </button>
            )}
            {user?.role_code === 'admin' && (
              <button
                onClick={() => onOpenAiForPage('incident-detail')}
                className="p-1.5 rounded-md border border-slate-200 text-slate-500 hover:text-brand hover:border-brand"
                title="AI 定制表单字段或布局"
              >
                <Sparkles className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Ultra-clean Compact Lifecycle & SLA Ribbon */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-100 text-xs">
          {/* Compact Lifecycle Progress */}
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {INCIDENT_STEPS.map((step, idx) => {
              const isCurrent = step.key === inc.status;
              const isDone = currentStepIdx > idx && inc.status !== 'cancelled';
              return (
                <React.Fragment key={step.key}>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium whitespace-nowrap ${
                      isCurrent
                        ? 'bg-brand text-white'
                        : isDone
                          ? 'text-emerald-700 bg-emerald-50'
                          : 'text-slate-400'
                    }`}
                  >
                    {isDone && <Check className="w-3 h-3" />}
                    {step.label}
                  </span>
                  {idx < INCIDENT_STEPS.length - 1 && <span className="text-slate-300">›</span>}
                </React.Fragment>
              );
            })}
          </div>

          {/* Inline SLA Status Strip (No bloated 3rd sidebar!) */}
          <div className="flex items-center gap-4 text-[11px]">
            <div className="flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              <span className="text-slate-400">响应 SLA:</span>
              <SlaBadge sla={inc.responseSla} />
            </div>
            <span className="h-3 w-px bg-slate-200" />
            <div className="flex items-center gap-1.5">
              <span className="text-slate-400">解决 SLA ({inc.sla_calendar_type || '5x8'}):</span>
              <SlaBadge sla={inc.resolutionSla} />
            </div>
          </div>
        </div>
      </div>

      {/* Clean 2-Zone Layout: Left Main Form Sheet (64%) + Right Activity Feed (36%) */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* LEFT MAIN ZONE: Ivanti-style Sub-Tabbed Record Form */}
        <div className="flex-1 min-w-0 flex flex-col min-h-0 bg-white lg:border-r border-slate-200">
          {/* Sub-Tabs Bar */}
          <div className="px-5 border-b border-slate-200 flex items-center justify-between bg-slate-50/60 shrink-0">
            <div className="flex items-center gap-1">
              {[
                { id: 'details', label: '工单详情' },
                { id: 'relations', label: `关联记录 (${relatedTotal})` },
                { id: 'attachments', label: `附件 (${attachCount})` },
                { id: 'tasks', label: `处理任务 (${taskCount})` },
                { id: 'audit', label: `字段审计 (${(data.fieldAudits || []).length})` },
              ].map((t) => (
                <button
                  key={t.id}
                  onClick={() => setSubTab(t.id)}
                  className={`px-3.5 py-2.5 text-xs font-medium border-b-2 transition ${
                    subTab === t.id
                      ? 'border-brand text-slate-900 bg-white'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {inc.priority === 'P1' && (
              <button
                onClick={() => setShowPlaybook((v) => !v)}
                className="text-[11px] font-medium text-rose-700 hover:text-rose-900 flex items-center gap-1"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                {showPlaybook ? '收起 P1 处置手册' : 'P1 处置手册'}
              </button>
            )}
          </div>

          {/* Sub-Tab Body (Single clean vertical scroll) */}
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {showPlaybook && inc.priority === 'P1' && (
              <div className="p-3.5 rounded-lg bg-rose-50/70 border border-rose-200 border-l-4 border-l-rose-600 text-xs text-rose-950 space-y-1">
                <div className="font-semibold">P1 重大事件标准处置规范</div>
                <ol className="list-decimal pl-4 space-y-0.5 text-rose-900/90 leading-relaxed">
                  <li>15 分钟内完成首次响应并拉通应急协同群；</li>
                  <li>每 30 分钟在右侧工作日志向受影响业务方同步进展；</li>
                  <li>业务恢复后在「关联记录」绑定问题单（PRB）启动根因复盘。</li>
                </ol>
              </div>
            )}

            {/* SUB-TAB 1: DETAILS (Structured 2/3-Col Enterprise Form) */}
            {subTab === 'details' && (
              <div className="space-y-5 max-w-4xl">
                {/* Linked Child Incidents Major Incident Banner */}
                {(data.childIncidents || []).length > 0 && (
                  <div className="px-3.5 py-2.5 rounded-lg bg-rose-50/70 border border-rose-200 flex items-center justify-between gap-3 text-xs text-rose-900">
                    <span>
                      当前重大主事件已关联 <strong>{data.childIncidents.length}</strong> 张衍生子单（解决主事件时可一键批量关闭）
                    </span>
                    <button onClick={() => setSubTab('relations')} className="font-semibold text-rose-700 hover:underline shrink-0">
                      查看全部子单 →
                    </button>
                  </div>
                )}

                {/* Status Callouts (Pending / Resolved / CSAT) */}
                {inc.status === 'pending' && inc.pending_reason && (
                  <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 border-l-4 border-l-amber-500 text-xs text-amber-900">
                    当前挂起原因：<strong>{pendingReasons.find((r) => r.value === inc.pending_reason)?.label || inc.pending_reason}</strong>（SLA 已暂停计时）
                  </div>
                )}
                {inc.resolution_notes && (
                  <div className="p-3.5 rounded-lg bg-emerald-50/70 border border-emerald-200 border-l-4 border-l-emerald-600 space-y-1">
                    <div className="text-xs font-semibold text-emerald-900">
                      解决方案 · {resolutionCodes.find((r) => r.value === inc.resolution_code)?.label || inc.resolution_code}
                    </div>
                    <div className="text-[13px] text-emerald-950 whitespace-pre-wrap">{inc.resolution_notes}</div>
                  </div>
                )}
                {inc.csat_score && (
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
                    客户满意度：<strong>{inc.csat_score} / 5 分</strong>
                    {inc.csat_comment && <span className="ml-2 text-slate-500">“{inc.csat_comment}”</span>}
                  </div>
                )}

                {/* Section 1: Reporter & Ticket Summary Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-lg bg-slate-50/80 border border-slate-200/80 text-xs">
                  <div>
                    <div className="text-[11px] text-slate-400">报障人</div>
                    <div className="font-semibold text-slate-900 mt-0.5 flex items-center gap-1">
                      <User className="w-3 h-3 text-slate-400" /> {inc.requester_name}
                    </div>
                    <div className="text-[11px] text-slate-500">{inc.requester_department || '-'}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">联系方式</div>
                    <div className="text-slate-700 mt-0.5 truncate">{inc.requester_email || '-'}</div>
                    <div className="text-[11px] text-slate-500">{inc.requester_phone || '-'}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">来源 / 创建时间</div>
                    <div className="text-slate-700 mt-0.5">{inc.source === 'portal' ? 'DWP 自助门户' : '运维工作台'}</div>
                    <div className="text-[11px] text-slate-500 tabular-nums">{formatDateTime(inc.created_at)}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">解决截止时间</div>
                    <div className="text-slate-700 mt-0.5 tabular-nums">{formatDateTime(inc.sla_resolution_due)}</div>
                    <div className="text-[11px] text-slate-500">
                      {inc.first_response_at ? `已首响 ${formatDateTime(inc.first_response_at)}` : '尚未首次响应'}
                    </div>
                  </div>
                </div>

                {/* CMDB Configuration Item (CI) Impact Card — Live Blast Radius */}
                {(data.ciImpact?.rootCi || inc.custom_fields?.affected_system || inc.custom_fields?.ci_asset_tag) && (
                  <div className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span className="w-8 h-8 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                          <Server className="w-4 h-4" />
                        </span>
                        <div>
                          <div className="text-[11px] text-slate-400">关联 CMDB 配置项与上游拓扑影响面</div>
                          <div className="font-semibold text-slate-900 flex flex-wrap items-center gap-1.5 mt-0.5">
                            {data.ciImpact?.rootCi ? (
                              <>
                                <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-blue-50 text-brand">
                                  {data.ciImpact.rootCi.ci_code}
                                </span>
                                <span>{data.ciImpact.rootCi.name}</span>
                              </>
                            ) : (
                              <>
                                <span>{inc.custom_fields?.affected_system || '未指定业务系统'}</span>
                                {inc.custom_fields?.ci_asset_tag && (
                                  <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                                    CI: {inc.custom_fields.ci_asset_tag}
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                      {data.ciImpact?.rootCi ? (
                        <button
                          onClick={() => onNavigate('cmdb', { focusCiId: data.ciImpact.rootCi.id })}
                          className="px-2.5 py-1 rounded-md bg-blue-50 text-brand font-medium hover:bg-blue-100"
                        >
                          查看 CMDB 拓扑推演 →
                        </button>
                      ) : (
                        <button onClick={() => setSubTab('relations')} className="text-xs font-medium text-brand hover:underline">
                          查看关联记录 ({relatedTotal}) →
                        </button>
                      )}
                    </div>
                    {data.ciImpact && data.ciImpact.blastRadiusCount > 0 && (
                      <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 font-semibold">
                          波及 {data.ciImpact.blastRadiusCount} 个上游节点
                        </span>
                        {(data.ciImpact.impactedBusinessServices || []).map((svc) => (
                          <button
                            key={svc.id}
                            onClick={() => onNavigate('cmdb', { focusCiId: svc.id })}
                            className="px-2 py-0.5 rounded-full bg-rose-600 text-white font-medium hover:bg-rose-700"
                          >
                            ↑ {svc.name} ({svc.hop}跳)
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Section 2: Description */}
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-800">故障现象描述</div>
                  <div className="text-[13px] text-slate-700 whitespace-pre-wrap leading-relaxed bg-white p-3.5 rounded-lg border border-slate-200">
                    {inc.description || '（未填写详细描述）'}
                  </div>
                </div>

                {/* Section 3: Classification & Assignment (Staged Draft with Explicit Save Bar!) */}
                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800">定级、分类与分派</span>
                    {hasUnsavedChanges && <span className="text-[11px] text-amber-700 font-medium">● 有未保存的修改</span>}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 mb-1">影响度 (Impact)</label>
                      <NiceSelect
                        value={propDraft?.impact || inc.impact}
                        onChange={(v) => v && setPropDraft((p) => ({ ...p, impact: v }))}
                        placeholder=""
                        options={[
                          { value: 'high', label: '高（全公司/核心业务）' },
                          { value: 'medium', label: '中（部门/团队）' },
                          { value: 'low', label: '低（个人/局部）' },
                        ]}
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 mb-1">紧急度 (Urgency)</label>
                      <NiceSelect
                        value={propDraft?.urgency || inc.urgency}
                        onChange={(v) => v && setPropDraft((p) => ({ ...p, urgency: v }))}
                        placeholder=""
                        options={[
                          { value: 'high', label: '高（业务中断）' },
                          { value: 'medium', label: '中（性能下降）' },
                          { value: 'low', label: '低（一般问题）' },
                        ]}
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 mb-1">事件分类</label>
                      <NiceSelect
                        value={propDraft?.category_id ?? ''}
                        onChange={(v) => setPropDraft((p) => ({ ...p, category_id: v }))}
                        placeholder="未分类"
                        options={(lookups?.categories || []).filter((c) => c.type === 'incident').map((c) => ({ value: String(c.id), label: c.name }))}
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 mb-1">支持组 (Support Group)</label>
                      <NiceSelect
                        value={propDraft?.support_group_id ?? ''}
                        onChange={(v) => setPropDraft((p) => ({ ...p, support_group_id: v }))}
                        placeholder="未分派"
                        options={(lookups?.supportGroups || []).map((g) => ({ value: String(g.id), label: g.name }))}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-500 mb-1">处理人 (Assignee)</label>
                      <div className="flex gap-2">
                        <NiceSelect
                          className="flex-1"
                          value={propDraft?.assignee_id ?? ''}
                          onChange={(v) => setPropDraft((p) => ({ ...p, assignee_id: v }))}
                          placeholder="未认领"
                          options={(lookups?.agents || []).map((a) => ({ value: String(a.id), label: a.full_name }))}
                        />
                        {Number(inc.assignee_id) !== Number(user?.id) && (
                          <button
                            onClick={() => patchIncident({ assignee_id: user.id }, '已指派给您处理')}
                            className="px-3 py-1.5 text-xs font-medium border border-slate-200 bg-slate-50 hover:border-brand hover:text-brand rounded-md shrink-0"
                          >
                            指派给我
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-medium text-slate-500 mb-1">绑定 CMDB 配置项（自动计算上游业务影响面）</label>
                      <NiceSelect
                        value={propDraft?.ci_id ?? ''}
                        onChange={(v) => setPropDraft((p) => ({ ...p, ci_id: v }))}
                        placeholder="未绑定 CMDB 配置项"
                        options={cmdbCis.map((c) => ({ value: String(c.id), label: `${c.ci_code} · ${c.name} (${c.ip_address || c.layer})` }))}
                      />
                    </div>
                  </div>
                </div>

                {/* Section 4: Extended Business Fields */}
                {allCustomFields.length > 0 && (
                  <div className="space-y-3 pt-4 border-t border-slate-100">
                    <span className="text-xs font-semibold text-slate-800 block">业务扩展信息</span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {allCustomFields.map((f) => (
                        <div key={f.key}>
                          <label className="block text-[11px] font-medium text-slate-500 mb-1">
                            {f.label}{f.required && <span className="text-rose-500 ml-0.5">*</span>}
                          </label>
                          {f.type === 'select' ? (
                            <NiceSelect
                              value={customDraft[f.key] || ''}
                              onChange={(v) => setCustomDraft({ ...customDraft, [f.key]: v })}
                              placeholder={`请选择${f.label}`}
                              options={f.options || []}
                            />
                          ) : (
                            <input
                              type={f.type === 'date' ? 'date' : 'text'}
                              value={customDraft[f.key] || ''}
                              onChange={(e) => setCustomDraft({ ...customDraft, [f.key]: e.target.value })}
                              placeholder={f.placeholder || ''}
                              className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md focus:outline-none focus:border-brand"
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* SUB-TAB 2: RELATED RECORDS (Master/Child + Change/Problem/CI) */}
            {subTab === 'relations' && (
              <div className="space-y-5 max-w-4xl">
                {inc.master_ticket_no && (
                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-between">
                    <div className="text-xs">
                      <span className="text-slate-400 mr-2">上级主事件</span>
                      <button
                        onClick={() => onNavigate('incident-detail', { id: inc.master_incident_id, ticketNo: inc.master_ticket_no })}
                        className="font-mono font-bold text-brand hover:underline mr-2"
                      >
                        {inc.master_ticket_no}
                      </button>
                      <span className="text-slate-700">{inc.master_title}</span>
                    </div>
                  </div>
                )}

                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-slate-800">关联子事件 ({(data.childIncidents || []).length})</div>
                  {(data.childIncidents || []).length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg">暂无关联子事件</div>
                  ) : (
                    <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                      {data.childIncidents.map((ch) => (
                        <button
                          key={ch.id}
                          onClick={() => onNavigate('incident-detail', { id: ch.id, ticketNo: ch.ticket_no })}
                          className="w-full px-4 py-2.5 hover:bg-slate-50 flex items-center justify-between text-xs text-left"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="font-mono font-semibold text-brand">{ch.ticket_no}</span>
                            <PriorityBadge priority={ch.priority} />
                            <span className="text-slate-800 truncate">{ch.title}</span>
                          </div>
                          <StatusBadge status={ch.status} />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                      <Link2 className="w-3.5 h-3.5 text-slate-500" /> 关联变更 (CHG) / 问题 (PRB) / 配置项 (CI)
                    </span>
                    <button onClick={() => setShowRelForm(!showRelForm)} className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 hover:border-brand hover:text-brand flex items-center gap-1">
                      <Plus className="w-3.5 h-3.5" /> 新增关联
                    </button>
                  </div>
                  {showRelForm && (
                    <form onSubmit={handleAddRelation} className="p-3 rounded-lg bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-4 gap-2">
                      <select value={relDraft.target_type} onChange={(e) => setRelDraft({ ...relDraft, target_type: e.target.value })} className="px-2 py-1.5 text-xs border border-slate-200 rounded bg-white">
                        <option value="change">变更单 (CHG)</option>
                        <option value="problem">问题单 (PRB)</option>
                        <option value="ci">配置项 (CI)</option>
                      </select>
                      <input value={relDraft.target_ref} onChange={(e) => setRelDraft({ ...relDraft, target_ref: e.target.value })} placeholder="编号如 CHG-2026-019" className="px-2 py-1.5 text-xs border border-slate-200 rounded bg-white" />
                      <input value={relDraft.target_label} onChange={(e) => setRelDraft({ ...relDraft, target_label: e.target.value })} placeholder="名称说明" className="px-2 py-1.5 text-xs border border-slate-200 rounded bg-white" />
                      <button type="submit" className="py-1.5 text-xs font-medium rounded btn-brand">保存关联</button>
                    </form>
                  )}
                  {(data.relations || []).length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg">暂无关联对象</div>
                  ) : (
                    <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                      {data.relations.map((r) => (
                        <div key={r.id} className="px-4 py-2.5 flex items-center justify-between text-xs">
                          <div>
                            <span className="uppercase text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 mr-2">{r.target_type}</span>
                            <span className="font-medium text-slate-800">{r.target_ref ? `${r.target_ref} ` : ''}{r.target_label}</span>
                          </div>
                          <span className="text-[11px] text-slate-400">{formatDateTime(r.created_at)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* SUB-TAB 3: ATTACHMENTS */}
            {subTab === 'attachments' && (
              <div className="space-y-4 max-w-3xl">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">工单附件列表 ({attachCount})</span>
                  <label className="px-3 py-1.5 text-xs font-medium rounded-md btn-brand cursor-pointer inline-flex items-center gap-1">
                    <Paperclip className="w-3.5 h-3.5" /> 上传附件
                    <input type="file" className="hidden" onChange={handleUpload} />
                  </label>
                </div>
                {attachCount === 0 ? (
                  <div className="p-10 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg">暂无上传附件</div>
                ) : (
                  <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                    {data.attachments.map((att) => {
                      const qs = new URLSearchParams({ token: getToken() });
                      if (getSandboxSessionId()) qs.set('sandboxSession', getSandboxSessionId());
                      return (
                        <div key={att.id} className="px-4 py-3 flex items-center justify-between text-xs">
                          <div>
                            <div className="font-medium text-slate-800">{att.original_name}</div>
                            <div className="text-[11px] text-slate-400">{att.uploaded_by_name} · {formatDateTime(att.created_at)}</div>
                          </div>
                          <a href={`/api/attachments/${att.id}/download?${qs.toString()}`} className="px-2.5 py-1 rounded border border-slate-200 hover:bg-slate-50 text-slate-700 inline-flex items-center gap-1">
                            <Download className="w-3.5 h-3.5" /> 下载
                          </a>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* SUB-TAB 4: TASKS (Support splitting incident into parallel/cross-group tasks!) */}
            {subTab === 'tasks' && (
              <div className="space-y-3 max-w-3xl">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">关联运维子任务 ({taskCount})</span>
                  <button
                    onClick={() => setShowTaskForm((v) => !v)}
                    className="px-2.5 py-1 text-xs font-medium rounded-md btn-brand flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> 拆解子任务
                  </button>
                </div>
                {showTaskForm && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!taskDraft.title.trim()) return;
                      await apiFetch('/api/tasks', {
                        method: 'POST',
                        body: {
                          ...taskDraft,
                          parent_type: 'incident',
                          parent_id: inc.id,
                          support_group_id: taskDraft.support_group_id || null,
                          assignee_id: taskDraft.assignee_id || null,
                        },
                      });
                      setShowTaskForm(false);
                      setTaskDraft({ title: '', support_group_id: '', assignee_id: '', priority: 'P2' });
                      load();
                    }}
                    className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5"
                  >
                    <input
                      required
                      value={taskDraft.title}
                      onChange={(e) => setTaskDraft({ ...taskDraft, title: e.target.value })}
                      placeholder="子任务标题，如：基础架构组排查 Oracle 阻塞会话"
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
                    />
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <NiceSelect
                        value={taskDraft.priority}
                        onChange={(v) => setTaskDraft({ ...taskDraft, priority: v || 'P2' })}
                        placeholder=""
                        options={[{ value: 'P1', label: 'P1 紧急' }, { value: 'P2', label: 'P2 高' }, { value: 'P3', label: 'P3 中' }]}
                      />
                      <NiceSelect
                        value={taskDraft.support_group_id}
                        onChange={(v) => setTaskDraft({ ...taskDraft, support_group_id: v })}
                        placeholder="选择执行支持组"
                        options={(lookups?.supportGroups || []).map((g) => ({ value: String(g.id), label: g.name }))}
                      />
                      <NiceSelect
                        value={taskDraft.assignee_id}
                        onChange={(v) => setTaskDraft({ ...taskDraft, assignee_id: v })}
                        placeholder="指定执行人（可选）"
                        options={(lookups?.agents || []).map((a) => ({ value: String(a.id), label: a.full_name }))}
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setShowTaskForm(false)} className="px-2.5 py-1 text-xs text-slate-500">取消</button>
                      <button type="submit" className="px-3 py-1 text-xs font-medium rounded-md btn-brand">创建子任务</button>
                    </div>
                  </form>
                )}
                {taskCount === 0 ? (
                  <div className="p-10 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg">当前事件暂无拆解子任务，点击右上角可分派跨组协作子任务</div>
                ) : (
                  <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                    {data.tasks.map((t) => (
                      <button
                        key={t.id}
                        onClick={() => onNavigate('task-detail', { id: t.id, ticketNo: t.task_no })}
                        className="w-full px-4 py-3 hover:bg-slate-50 flex items-center justify-between text-xs text-left"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono font-semibold text-brand">{t.task_no}</span>
                          <span className="font-medium text-slate-800 truncate">{t.title}</span>
                          <span className="text-[11px] text-slate-400">({t.support_group_name || '未分组'} · {t.assignee_name || '未认领'})</span>
                        </div>
                        <StatusBadge status={t.status} type="task" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {/* SUB-TAB 5: FIELD-LEVEL AUDIT TRAIL */}
            {subTab === 'audit' && (
              <div className="space-y-2.5 max-w-3xl">
                <div className="text-xs font-semibold text-slate-800">字段级属性变更审计（{(data.fieldAudits || []).length} 条）</div>
                {(data.fieldAudits || []).length === 0 ? (
                  <div className="p-10 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg">
                    暂无属性修改审计记录（修改优先级、支持组、处理人或 CMDB CI 保存后自动生成对比记录）
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                    {data.fieldAudits.map((fa) => (
                      <div key={fa.id} className="px-4 py-3 flex items-center justify-between gap-4 text-xs">
                        <div>
                          <div className="font-semibold text-slate-800">{fa.field_label}</div>
                          <div className="font-mono text-[11px] mt-1">
                            <span className="text-slate-400 line-through mr-2">{fa.old_value || '(空)'}</span>
                            <span className="text-emerald-700 font-semibold">→ {fa.new_value || '(空)'}</span>
                          </div>
                        </div>
                        <div className="text-right text-[11px] text-slate-500 shrink-0">
                          <div>{fa.actor_name}</div>
                          <div className="tabular-nums text-slate-400">{formatDateTime(fa.created_at)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Single Sticky Unsaved Changes Bar (Hidden while Resolve/Pending modal is open!) */}
          {!transitionModal && subTab === 'details' && hasUnsavedChanges && (
            <div className="px-5 py-2.5 bg-slate-900 text-white border-t border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <span className="text-xs text-slate-200">检测到属性或扩展字段已修改，保存后将同步重算 SLA 并写入审计日志</span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => { setPropDraft(origProps); setCustomDraft(inc.custom_fields || {}); }}
                  className="px-3 py-1.5 text-xs text-slate-300 hover:text-white rounded-md hover:bg-white/10"
                >
                  放弃更改
                </button>
                <button
                  type="button"
                  disabled={savingProps}
                  onClick={saveAllPropertyChanges}
                  className="px-3.5 py-1.5 text-xs font-semibold rounded-md btn-brand inline-flex items-center gap-1"
                >
                  <Save className="w-3.5 h-3.5" /> {savingProps ? '保存中...' : '保存修改'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT DEDICATED ACTIVITY & COMMUNICATION FEED (36%, Smart IT style) */}
        <aside className="lg:w-[400px] xl:w-[430px] flex flex-col min-h-0 bg-slate-50/70 shrink-0">
          {/* Feed Header + Filter */}
          <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex items-center justify-between shrink-0">
            <span className="text-xs font-semibold text-slate-800">工作日志与动态 ({filteredLogs.length})</span>
            <div className="flex items-center gap-0.5 bg-slate-100 p-0.5 rounded text-[11px]">
              {[
                { id: 'all', label: '全部' },
                { id: 'public', label: '对外' },
                { id: 'internal', label: '内部' },
                { id: 'system', label: '系统' },
              ].map((f) => (
                <button
                  key={f.id}
                  onClick={() => setLogFilter(f.id)}
                  className={`px-2 py-0.5 rounded ${logFilter === f.id ? 'bg-white text-slate-900 font-medium shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Immediately Visible Activity Stream */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {filteredLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">暂无该类型记录</div>
            ) : (
              filteredLogs.map((lg) => {
                const isInternal = lg.log_type === 'internal_note';
                const isSys = lg.log_type === 'system_event' || lg.log_type === 'status_change';
                return (
                  <div
                    key={lg.id}
                    className={`p-3 rounded-lg border text-xs ${
                      isInternal
                        ? 'bg-amber-50/80 border-amber-200'
                        : isSys
                          ? 'bg-slate-100/70 border-slate-200/70'
                          : 'bg-white border-slate-200 shadow-2xs'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-slate-800">{lg.author_name}</span>
                        {isInternal && <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-200/70 text-amber-900 font-medium">内部笔记</span>}
                        {lg.log_type === 'public_comment' && <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-medium">对外回复</span>}
                      </div>
                      <span className="text-[10px] text-slate-400 tabular-nums">{formatDateTime(lg.created_at)}</span>
                    </div>
                    <div className="text-[12.5px] text-slate-700 whitespace-pre-wrap leading-relaxed">{lg.content}</div>
                  </div>
                );
              })
            )}
          </div>

          {/* Pinned Compact Composer at Bottom (Chat/Smart IT Ergonomics!) */}
          <form
            onSubmit={handleAddLog}
            className={`p-3 border-t shrink-0 space-y-2 ${logPublic ? 'bg-white border-slate-200' : 'bg-amber-50/70 border-amber-200'}`}
          >
            <div className="flex items-center gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => setLogPublic(true)}
                className={`px-2 py-1 rounded flex items-center gap-1 font-medium ${logPublic ? 'bg-blue-50 text-brand' : 'text-slate-500 hover:text-slate-800'}`}
              >
                <Globe className="w-3 h-3" /> 对外回复
              </button>
              <button
                type="button"
                onClick={() => setLogPublic(false)}
                className={`px-2 py-1 rounded flex items-center gap-1 font-medium ${!logPublic ? 'bg-amber-200/70 text-amber-950' : 'text-slate-500 hover:text-slate-800'}`}
              >
                <Lock className="w-3 h-3" /> 内部笔记
              </button>
            </div>
            <div className="flex gap-2 items-end">
              <textarea
                rows={2}
                value={logContent}
                onChange={(e) => setLogContent(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) handleAddLog(e); }}
                placeholder={logPublic ? '回复用户进展（Ctrl+Enter 发送）...' : '写内部排查笔记，客户不可见...'}
                className="flex-1 px-2.5 py-2 text-xs border border-slate-200 rounded-md bg-white focus:outline-none focus:border-brand resize-none"
              />
              <button
                type="submit"
                disabled={!logContent.trim()}
                className={`px-3 py-2 rounded-md text-xs font-medium flex items-center gap-1 shrink-0 ${
                  logPublic ? 'btn-brand' : 'bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50'
                }`}
              >
                <Send className="w-3.5 h-3.5" /> 发送
              </button>
            </div>
          </form>
        </aside>
      </div>

      {/* Pending Modal */}
      {transitionModal === 'pending' && (
        <div className="absolute inset-0 z-30 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-md p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">挂起事件（将暂停 SLA 计时）</h3>
            {modalErr && <div className="p-2.5 rounded bg-rose-50 text-xs text-rose-700">{modalErr}</div>}
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">挂起原因 (Pending Reason)</label>
              <NiceSelect value={pendingReason} onChange={setPendingReason} placeholder="" options={pendingReasons} />
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setTransitionModal(null)} className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-md">取消</button>
              <button onClick={() => doTransition('pending', { pending_reason: pendingReason })} className="px-4 py-1.5 text-xs font-medium rounded-md bg-amber-600 text-white hover:bg-amber-700">
                确认挂起
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Resolve Modal */}
      {transitionModal === 'resolved' && (
        <div className="absolute inset-0 z-30 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-lg p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">解决事件 (Resolve Incident)</h3>
            {modalErr && <div className="p-2.5 rounded bg-rose-50 border border-rose-200 text-xs text-rose-700">{modalErr}</div>}
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">解决代码 *</label>
              <NiceSelect value={resolutionCode} onChange={setResolutionCode} placeholder="" options={resolutionCodes} />
            </div>
            {resolutionRequiredFields.length > 0 && (
              <DynamicFieldsForm fields={resolutionRequiredFields.map((f) => ({ ...f, required: true }))} values={customDraft} onChange={setCustomDraft} />
            )}
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">解决方案说明 *</label>
              <textarea
                rows={4}
                value={resolutionNotes}
                onChange={(e) => setResolutionNotes(e.target.value)}
                placeholder="请说明根因排查结论及修复操作..."
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md"
              />
            </div>
            {(data.childIncidents || []).length > 0 && (
              <label className="flex items-center gap-2 text-xs text-slate-700 bg-slate-50 p-2.5 rounded-md border border-slate-200">
                <input type="checkbox" checked={resolveChildren} onChange={(e) => setResolveChildren(e.target.checked)} />
                同步批量解决 {data.childIncidents.length} 条关联子事件
              </label>
            )}
            <div className="flex justify-end gap-2">
              <button onClick={() => setTransitionModal(null)} className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-md">取消</button>
              <button
                onClick={() => doTransition('resolved', { resolution_code: resolutionCode, resolution_notes: resolutionNotes, resolveChildren })}
                className="px-4 py-1.5 text-xs font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-700"
              >
                确认解决
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
