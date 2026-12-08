import React, { useEffect, useState } from 'react';
import {
  Check,
  ShieldAlert,
  Server,
  Plus,
  Trash2,
  Send,
  Play,
  CheckCircle2,
  RotateCcw,
  Stamp,
  GitBranch,
  History,
} from 'lucide-react';
import { apiFetch } from '../api';
import { NiceSelect, formatDateTime } from '../components/UiBits';
import { showToast } from '../components/AppDialog';

const STEPS = [
  { key: 'draft', label: '草稿' },
  { key: 'assess', label: '评估' },
  { key: 'cab_approval', label: 'CAB 审批' },
  { key: 'scheduled', label: '已排期' },
  { key: 'implementing', label: '实施中' },
  { key: 'pir_review', label: '复盘验收' },
  { key: 'closed', label: '已关闭' },
];

export default function ChangeDetailPage({ changeId, onLoaded, onNavigate }) {
  const [data, setData] = useState(null);
  const [allCis, setAllCis] = useState([]);
  const [subTab, setSubTab] = useState('details'); // details | cmdb | audit
  const [stageCiId, setStageCiId] = useState('');
  const [stageVersion, setStageVersion] = useState('');
  const [logText, setLogText] = useState('');

  async function load() {
    const [res, ciRes] = await Promise.all([
      apiFetch(`/api/changes/${changeId}`),
      apiFetch('/api/cmdb/cis').catch(() => ({ cis: [] })),
    ]);
    setData(res);
    setAllCis(ciRes.cis || []);
    if (onLoaded && res.change) onLoaded(res.change);
  }

  useEffect(() => {
    load();
  }, [changeId]);

  if (!data?.change) return <div className="p-8 text-xs text-slate-400">正在加载变更详情...</div>;

  const { change, stagedCis = [], blast = {}, approvals = [], workLogs = [], fieldAudits = [], allowedTransitions = [] } = data;
  const curIdx = STEPS.findIndex((s) => s.key === change.status);

  async function transition(toStatus) {
    try {
      const r = await apiFetch(`/api/changes/${change.id}/transition`, {
        method: 'POST',
        body: { toStatus, commitStagedCis: true },
      });
      showToast(
        r.committedCount > 0
          ? `状态已推进至 ${toStatus}，并自动将 ${r.committedCount} 个暂存 CI 属性事务回写至 CMDB！`
          : `状态已推进至 ${toStatus}`,
        'success'
      );
      load();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function decideCab(approvalId, action) {
    try {
      await apiFetch(`/api/approvals/${approvalId}/decide`, { method: 'POST', body: { action, comment: action === 'approve' ? 'CAB 审批同意按窗口实施' : '需补充回退预案' } });
      showToast(action === 'approve' ? 'CAB 已批准，变更进入已排期状态' : 'CAB 已驳回至草稿', 'success');
      load();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function addStagedCi(e) {
    e.preventDefault();
    if (!stageCiId) return;
    const staged_changes = stageVersion.trim() ? { version: stageVersion.trim() } : {};
    await apiFetch(`/api/changes/${change.id}/stage-ci`, {
      method: 'POST',
      body: { ci_id: Number(stageCiId), staged_changes },
    });
    setStageCiId('');
    setStageVersion('');
    showToast('已关联 CMDB 配置项并重算爆炸半径', 'success');
    load();
  }

  async function sendLog(e) {
    e.preventDefault();
    if (!logText.trim()) return;
    await apiFetch(`/api/changes/${change.id}/logs`, { method: 'POST', body: { content: logText.trim() } });
    setLogText('');
    load();
  }

  return (
    <div className="h-full flex flex-col min-h-0 bg-[#f4f6f9]">
      {/* Header + Stepper */}
      <div className="bg-white border-b border-slate-200 px-5 py-3 shrink-0 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-800">{change.change_no}</span>
            <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-indigo-600 text-white uppercase">{change.category}</span>
            <h1 className="text-[15px] font-semibold text-slate-900 truncate">{change.title}</h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {allowedTransitions.includes('cab_approval') && (
              <button onClick={() => transition('cab_approval')} className="px-3 py-1.5 text-xs font-medium rounded-md bg-amber-600 text-white hover:bg-amber-700 flex items-center gap-1">
                <Stamp className="w-3.5 h-3.5" /> 提交 CAB 审批
              </button>
            )}
            {allowedTransitions.includes('implementing') && (
              <button onClick={() => transition('implementing')} className="px-3 py-1.5 text-xs font-medium rounded-md btn-brand flex items-center gap-1">
                <Play className="w-3.5 h-3.5" /> 开始实施
              </button>
            )}
            {allowedTransitions.includes('pir_review') && (
              <button onClick={() => transition('pir_review')} className="px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-700 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> 实施完成并回写 CMDB
              </button>
            )}
            {allowedTransitions.includes('closed') && (
              <button onClick={() => transition('closed')} className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800">
                复盘通过并关闭
              </button>
            )}
            {allowedTransitions.includes('rolled_back') && (
              <button onClick={() => transition('rolled_back')} className="px-3 py-1.5 text-xs font-medium rounded-md border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 flex items-center gap-1">
                <RotateCcw className="w-3.5 h-3.5" /> 异常回退
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-xs">
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {STEPS.map((s, idx) => {
              const active = s.key === change.status;
              const done = curIdx > idx;
              return (
                <React.Fragment key={s.key}>
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium whitespace-nowrap ${active ? 'bg-brand text-white' : done ? 'bg-emerald-50 text-emerald-700' : 'text-slate-400'}`}>
                    {done && <Check className="w-3 h-3" />} {s.label}
                  </span>
                  {idx < STEPS.length - 1 && <span className="text-slate-300">›</span>}
                </React.Fragment>
              );
            })}
          </div>
          <div className="flex items-center gap-2 text-[11px]">
            <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 font-medium inline-flex items-center gap-1">
              <ShieldAlert className="w-3.5 h-3.5" /> 拓扑爆炸半径：波及 {blast.blastRadiusCount || 0} 个 CI
            </span>
          </div>
        </div>
      </div>

      {/* 2-Zone Body */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        <div className="flex-1 min-w-0 flex flex-col min-h-0 bg-white lg:border-r border-slate-200">
          <div className="px-5 border-b border-slate-200 flex items-center gap-1 bg-slate-50/60 shrink-0">
            {[
              { id: 'details', label: '变更方案与 CAB' },
              { id: 'cmdb', label: `CMDB 暂存与影响面 (${stagedCis.length})` },
              { id: 'audit', label: `字段审计 (${fieldAudits.length})` },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setSubTab(t.id)}
                className={`px-3.5 py-2.5 text-xs font-medium border-b-2 transition ${subTab === t.id ? 'border-brand text-slate-900 bg-white' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
            {subTab === 'details' && (
              <div className="space-y-5 max-w-4xl">
                {/* Inline CAB Approval Card */}
                {approvals.some((a) => a.status === 'pending') && (
                  <div className="p-4 rounded-xl bg-amber-50/80 border border-amber-200 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-amber-950 flex items-center gap-1.5">
                        <Stamp className="w-4 h-4 text-amber-700" /> 当前正等待 CAB 变更委员会审批
                      </div>
                      <div className="text-[11px] text-amber-800 mt-0.5">
                        已同步推送至「审批中心」；审批通过后变更自动进入「已排期」状态
                      </div>
                    </div>
                    <div className="flex gap-2">
                      {approvals.filter((a) => a.status === 'pending').map((a) => (
                        <React.Fragment key={a.id}>
                          <button onClick={() => decideCab(a.id, 'approve')} className="px-3 py-1.5 rounded-md bg-emerald-600 text-white font-medium hover:bg-emerald-700">
                            CAB 同意排期
                          </button>
                          <button onClick={() => decideCab(a.id, 'reject')} className="px-3 py-1.5 rounded-md border border-rose-200 bg-white text-rose-700 hover:bg-rose-50">
                            驳回修改
                          </button>
                        </React.Fragment>
                      ))}
                    </div>
                  </div>
                )}

                {/* Blast Radius Summary Banner */}
                {(blast.impactedBusinessServices || []).length > 0 && (
                  <div className="p-3.5 rounded-xl bg-rose-50/60 border border-rose-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-rose-900">受影响上游核心业务：</span>
                      {blast.impactedBusinessServices.map((svc) => (
                        <button
                          key={svc.id}
                          onClick={() => onNavigate('cmdb', { focusCiId: svc.id })}
                          className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[11px] font-medium hover:bg-rose-700"
                        >
                          {svc.name}
                        </button>
                      ))}
                    </div>
                    <button onClick={() => setSubTab('cmdb')} className="text-brand font-medium hover:underline">
                      管理暂存 CI →
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200/80">
                  <div><div className="text-[10px] text-slate-400">申请人</div><div className="font-semibold text-slate-800 mt-0.5">{change.requester_name || '-'}</div></div>
                  <div><div className="text-[10px] text-slate-400">责任支持组</div><div className="font-medium text-slate-800 mt-0.5">{change.owner_group_name || '-'}</div></div>
                  <div><div className="text-[10px] text-slate-400">风险等级</div><div className="font-semibold text-slate-800 mt-0.5 uppercase">{change.risk_level}</div></div>
                  <div><div className="text-[10px] text-slate-400">计划窗口</div><div className="font-mono text-[11px] text-slate-700 mt-0.5">{change.planned_start ? formatDateTime(change.planned_start) : '待排期'}</div></div>
                </div>

                {change.description && (
                  <div className="space-y-1">
                    <div className="font-semibold text-slate-800">变更背景与说明</div>
                    <div className="p-3.5 rounded-lg border border-slate-200 bg-white whitespace-pre-wrap leading-relaxed text-slate-700">{change.description}</div>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <div className="font-semibold text-slate-800">实施方案 (Implementation Plan)</div>
                    <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/50 whitespace-pre-wrap leading-relaxed text-slate-700 min-h-[100px]">
                      {change.implementation_plan || '（未填写）'}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="font-semibold text-slate-800">回退预案 (Rollback Plan)</div>
                    <div className="p-3.5 rounded-lg border border-rose-100 bg-rose-50/30 whitespace-pre-wrap leading-relaxed text-slate-700 min-h-[100px]">
                      {change.rollback_plan || '（未填写）'}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {subTab === 'cmdb' && (
              <div className="space-y-4 max-w-4xl">
                <form onSubmit={addStagedCi} className="p-4 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                  <div className="sm:col-span-5">
                    <label className="block text-[11px] text-slate-500 mb-1">添加关联 CMDB 配置项</label>
                    <NiceSelect
                      value={stageCiId}
                      onChange={setStageCiId}
                      placeholder="选择要变更的 CI"
                      options={allCis.map((c) => ({ value: String(c.id), label: `${c.ci_code} · ${c.name} (${c.version || '-'})` }))}
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label className="block text-[11px] text-slate-500 mb-1">目标变更版本（实施完成自动事务回写）</label>
                    <input value={stageVersion} onChange={(e) => setStageVersion(e.target.value)} placeholder="如 16.4 / v2.15.0" className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md bg-white font-mono" />
                  </div>
                  <button type="submit" className="sm:col-span-3 py-1.5 rounded-md btn-brand font-medium flex items-center justify-center gap-1">
                    <Plus className="w-3.5 h-3.5" /> 暂存至变更单
                  </button>
                </form>

                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                  {stagedCis.length === 0 ? (
                    <div className="p-8 text-center text-slate-400">尚未关联 CMDB 配置项</div>
                  ) : (
                    stagedCis.map((s) => (
                      <div key={s.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="w-8 h-8 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                            <Server className="w-4 h-4" />
                          </span>
                          <div>
                            <div className="flex items-center gap-2">
                              <button onClick={() => onNavigate('cmdb', { focusCiId: s.ci_id })} className="font-mono font-bold text-brand hover:underline">
                                {s.ci_code}
                              </button>
                              <span className="font-semibold text-slate-900">{s.ci_name}</span>
                              <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${s.applied ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
                                {s.applied ? '已事务回写 CMDB' : '暂存待提交'}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
                              当前版本：{s.current_version || '-'}
                              {Object.keys(s.staged_changes || {}).length > 0 && (
                                <span className="ml-2 text-indigo-700">→ 暂存目标：{JSON.stringify(s.staged_changes)}</span>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button onClick={() => onNavigate('cmdb', { focusCiId: s.ci_id })} className="px-2.5 py-1 rounded border border-slate-200 hover:border-brand hover:text-brand inline-flex items-center gap-1">
                            <GitBranch className="w-3 h-3" /> 查看拓扑
                          </button>
                          {!s.applied && (
                            <button
                              onClick={async () => { await apiFetch(`/api/changes/${change.id}/stage-ci/${s.ci_id}`, { method: 'DELETE' }); load(); }}
                              className="p-1.5 text-slate-400 hover:text-rose-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {subTab === 'audit' && (
              <div className="space-y-2 max-w-3xl">
                {fieldAudits.length === 0 ? (
                  <div className="p-8 text-center text-slate-400 border border-dashed border-slate-200 rounded-lg">暂无字段变更审计记录</div>
                ) : (
                  fieldAudits.map((fa) => (
                    <div key={fa.id} className="p-3 rounded-lg border border-slate-200 bg-slate-50/50 flex items-center justify-between gap-4">
                      <div>
                        <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                          <History className="w-3.5 h-3.5 text-slate-400" /> {fa.field_label}
                        </div>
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
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right Activity Log */}
        <aside className="lg:w-[380px] xl:w-[410px] flex flex-col min-h-0 bg-slate-50/70 shrink-0">
          <div className="px-4 py-2.5 bg-white border-b border-slate-200 text-xs font-semibold text-slate-800 shrink-0">
            变更实施日志 ({workLogs.length})
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
            {workLogs.map((lg) => (
              <div key={lg.id} className="p-3 rounded-lg bg-white border border-slate-200 text-xs">
                <div className="flex justify-between mb-1">
                  <span className="font-semibold text-slate-800">{lg.author_name}</span>
                  <span className="text-[10px] text-slate-400 tabular-nums">{formatDateTime(lg.created_at)}</span>
                </div>
                <div className="text-slate-700 whitespace-pre-wrap leading-relaxed">{lg.content}</div>
              </div>
            ))}
          </div>
          <form onSubmit={sendLog} className="p-3 bg-white border-t border-slate-200 flex gap-2 shrink-0">
            <input value={logText} onChange={(e) => setLogText(e.target.value)} placeholder="记录变更实施进度或验证结果..." className="flex-1 px-2.5 py-2 text-xs border border-slate-200 rounded-md" />
            <button type="submit" className="px-3 py-2 text-xs font-medium rounded-md btn-brand flex items-center gap-1">
              <Send className="w-3.5 h-3.5" /> 发送
            </button>
          </form>
        </aside>
      </div>
    </div>
  );
}
