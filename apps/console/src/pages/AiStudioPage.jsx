import React, { useEffect, useRef, useState } from 'react';
import {
  Sparkles,
  GitBranch,
  GitMerge,
  RotateCcw,
  Trash2,
  Play,
  RefreshCw,
  Send,
  FileCode2,
  GitCompare,
  BellOff,
  History,
  ExternalLink,
  CheckCircle2,
  Plus,
  X,
  Monitor,
  Globe,
} from 'lucide-react';
import { apiFetch, getToken } from '../api';
import { formatDateTime } from '../components/UiBits';
import { showToast, openConfirm } from '../components/AppDialog';

const QUICK_PROMPTS = [
  '把主题主色改成翡翠绿，并给事件表单加一个「应急联系人」必填字段并在列表页展示',
  '把系统品牌名称改成「智维ITSM」，主题换为极光紫',
  '在 DWP 自助门户顶部加一条公告：本周五晚 22:00 进行 ERP 财务模块例行维护',
  '给事件创建钩子加规则：创建 P1 事件时自动在标题前加 [重大告警] 前缀',
];

export default function AiStudioPage({ initialContextPage = '', onProductionExtensionsChanged }) {
  const [sessions, setSessions] = useState([]);
  const [activeModel, setActiveModel] = useState(null);
  const [activeId, setActiveId] = useState('');
  const [detail, setDetail] = useState(null);
  const [centerTab, setCenterTab] = useState('chat');
  const [previewApp, setPreviewApp] = useState('console');
  const [previewKey, setPreviewKey] = useState(1);

  const [instruction, setInstruction] = useState('');
  const [sending, setSending] = useState(false);
  const [optimisticMsg, setOptimisticMsg] = useState(null);
  const [liveStatus, setLiveStatus] = useState('');
  const [liveTools, setLiveTools] = useState([]);
  const [creating, setCreating] = useState(false);
  const chatEndRef = useRef(null);

  const [selectedFile, setSelectedFile] = useState('');
  const [fileContent, setFileContent] = useState('');
  const [fileSaveMsg, setFileSaveMsg] = useState('');
  const [sbxNotifs, setSbxNotifs] = useState([]);

  const [showHistory, setShowHistory] = useState(false);
  const [historyData, setHistoryData] = useState({ commits: [], releases: [] });
  const [showMerge, setShowMerge] = useState(false);
  const [mergeTitle, setMergeTitle] = useState('');
  const [merging, setMerging] = useState(false);

  const iframeRef = useRef(null);

  async function loadSessions(selectId = null) {
    const res = await apiFetch('/api/ai-sandbox/sessions', { skipSandbox: true });
    const list = res.sessions || [];
    setSessions(list);
    setActiveModel(res.activeModel || null);
    const target = selectId || activeId || list.find((s) => s.status === 'active')?.id || list[0]?.id || '';
    if (target) {
      setActiveId(target);
      await loadDetail(target);
    } else {
      setDetail(null);
    }
  }

  async function loadDetail(id) {
    if (!id) return;
    const res = await apiFetch(`/api/ai-sandbox/sessions/${id}`, { skipSandbox: true });
    setDetail(res);
    setMergeTitle(res.session?.title || 'AI 沙盒配置发布');
  }

  async function loadSandboxNotifications(id) {
    if (!id) return;
    const res = await apiFetch(`/api/ai-sandbox/sessions/${id}/notifications`, { skipSandbox: true });
    setSbxNotifs(res.notifications || []);
  }

  useEffect(() => {
    loadSessions();
  }, []);

  useEffect(() => {
    if (activeId && centerTab === 'notifications') loadSandboxNotifications(activeId);
  }, [activeId, centerTab]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [detail?.session?.messages?.length, optimisticMsg, liveTools.length, liveStatus]);

  async function handleCreateSession() {
    setCreating(true);
    try {
      const title = initialContextPage ? `定制：${initialContextPage}` : `配置分支 ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`;
      const res = await apiFetch('/api/ai-sandbox/sessions', {
        method: 'POST',
        body: { title, context_page: initialContextPage },
        skipSandbox: true,
      });
      await loadSessions(res.session.id);
      setPreviewKey((k) => k + 1);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setCreating(false);
    }
  }

  function refreshIframe() {
    if (iframeRef.current?.contentWindow) {
      iframeRef.current.contentWindow.postMessage({ type: 'SANDBOX_RELOAD' }, '*');
    }
    setPreviewKey((k) => k + 1);
  }

  async function handleSendInstruction(e) {
    e?.preventDefault();
    const text = instruction.trim();
    if (!text || !activeId || sending) return;

    // 1. Immediately clear input & append user bubble optimistically!
    setInstruction('');
    setSending(true);
    setOptimisticMsg({ role: 'user', content: text, timestamp: new Date().toISOString() });
    setLiveStatus('正在发送给 AI 引擎...');
    setLiveTools([]);

    try {
      const resp = await fetch(`/api/ai-sandbox/sessions/${activeId}/chat-stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({ instruction: text }),
      });

      if (!resp.ok || !resp.body) {
        const errTxt = await resp.text();
        throw new Error(errTxt || `请求失败 (${resp.status})`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let streamError = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split('\n\n');
        buf = parts.pop() || '';
        for (const chunk of parts) {
          const line = chunk.split('\n').find((l) => l.startsWith('data: '));
          if (!line) continue;
          try {
            const evt = JSON.parse(line.slice(6));
            if (evt.type === 'status') {
              setLiveStatus(evt.text || '');
            } else if (evt.type === 'tool') {
              setLiveTools((prev) => {
                const label = `${evt.tool}${evt.path ? ` (${evt.path})` : ''}`;
                if (evt.status === 'running') return [...prev, { label, status: 'running' }];
                const next = [...prev];
                const idx = next.findIndex((x) => x.label === label && x.status === 'running');
                if (idx >= 0) next[idx] = { label, status: evt.ok ? 'ok' : 'err' };
                else next.push({ label, status: evt.ok ? 'ok' : 'err' });
                return next;
              });
            } else if (evt.type === 'error') {
              streamError = evt.error || 'AI 执行异常';
            }
          } catch {}
        }
      }

      if (streamError) throw new Error(streamError);
      await loadDetail(activeId);
      refreshIframe();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSending(false);
      setOptimisticMsg(null);
      setLiveStatus('');
      setLiveTools([]);
    }
  }

  async function openFile(relPath) {
    setSelectedFile(relPath);
    setFileSaveMsg('');
    const res = await apiFetch(`/api/ai-sandbox/sessions/${activeId}/file?path=${encodeURIComponent(relPath)}`, { skipSandbox: true });
    setFileContent(res.content || '');
  }

  async function saveFile() {
    if (!selectedFile) return;
    setFileSaveMsg('正在保存并校验...');
    try {
      const res = await apiFetch(`/api/ai-sandbox/sessions/${activeId}/file`, {
        method: 'PUT',
        body: { path: selectedFile, content: fileContent },
        skipSandbox: true,
      });
      if (res.ok) {
        setFileSaveMsg('已校验并热重载沙盒');
        await loadDetail(activeId);
        refreshIframe();
      } else {
        setFileSaveMsg(`校验失败：${(res.validation?.errors || []).join('；')}`);
      }
    } catch (err) {
      setFileSaveMsg(`失败：${err.message}`);
    }
  }

  async function handleMerge() {
    setMerging(true);
    try {
      const res = await apiFetch(`/api/ai-sandbox/sessions/${activeId}/merge`, {
        method: 'POST',
        body: { title: mergeTitle },
        skipSandbox: true,
      });
      setShowMerge(false);
      showToast(`已成功合并至 main（Commit ${res.commitHash}）并实时热发布上线！`, 'success');
      if (onProductionExtensionsChanged) await onProductionExtensionsChanged();
      await loadSessions();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setMerging(false);
    }
  }

  async function handleDiscard() {
    const ok = await openConfirm({
      title: '废弃当前沙盒分支',
      message: '确定废弃当前沙盒分支及其测试数据吗？此操作不会影响生产环境。',
      confirmText: '确认废弃',
      danger: true,
    });
    if (!ok) return;
    await apiFetch(`/api/ai-sandbox/sessions/${activeId}/discard`, { method: 'POST', skipSandbox: true });
    showToast('已废弃该沙盒分支', 'info');
    await loadSessions();
  }

  async function openHistory() {
    setShowHistory(true);
    setHistoryData(await apiFetch('/api/ai-sandbox/history', { skipSandbox: true }));
  }

  async function handleRollback(commitHash) {
    const ok = await openConfirm({
      title: '一键回滚线上配置',
      message: `确定将线上生产扩展配置回滚至版本 ${commitHash} 并立即热生效吗？`,
      confirmText: '确认回滚',
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await apiFetch('/api/ai-sandbox/rollback', { method: 'POST', body: { commitHash }, skipSandbox: true });
      showToast(`回滚成功（新提交 ${res.commitHash}），已实时生效`, 'success');
      if (onProductionExtensionsChanged) await onProductionExtensionsChanged();
      await openHistory();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  const session = detail?.session;
  const isActive = session?.status === 'active';
  const changedCount = (detail?.diff?.files || []).length;
  const previewUrl = isActive
    ? previewApp === 'portal'
      ? `http://localhost:5174/?sandboxSession=${session.id}`
      : `${window.location.origin}/?sandboxSession=${session.id}`
    : '';

  return (
    <div className="h-full flex flex-col min-h-0 bg-white">
      {/* Compact IDE Header Bar */}
      <div className="px-4 py-2 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <Sparkles className="w-4 h-4 text-brand shrink-0" />
          <span className="text-sm font-semibold text-slate-900">AI 配置沙盒</span>
          <span
            className={`text-[11px] px-2 py-0.5 rounded font-medium ${
              activeModel
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                : 'bg-amber-50 text-amber-800 border border-amber-200'
            }`}
          >
            {activeModel ? `模型：${activeModel.name} (${activeModel.model_id})` : '内置演示引擎（未配 Key）'}
          </span>
          {sessions.length > 0 && (
            <select
              value={activeId}
              onChange={(e) => { setActiveId(e.target.value); loadDetail(e.target.value); }}
              className="text-xs border border-slate-200 rounded-md px-2 py-1 bg-slate-50 max-w-[200px] truncate"
            >
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  [{s.status === 'active' ? '运行中' : s.status === 'merged' ? '已合并' : '已废弃'}] {s.title}
                </option>
              ))}
            </select>
          )}
          {session && (
            <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[11px]">
              <GitBranch className="w-3 h-3" /> {session.branch_name}
            </span>
          )}
          {isActive && (
            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Port {session.sandbox_port}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button onClick={openHistory} className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1">
            <History className="w-3.5 h-3.5" /> 发布历史
          </button>
          <button disabled={creating} onClick={handleCreateSession} className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white hover:border-brand hover:text-brand flex items-center gap-1">
            <Plus className="w-3.5 h-3.5" /> {creating ? '初始化中...' : '新建分支'}
          </button>
          {isActive && (
            <>
              <button onClick={handleDiscard} className="px-2.5 py-1.5 text-xs font-medium rounded-md text-slate-600 hover:text-rose-700 hover:bg-rose-50 flex items-center gap-1">
                <Trash2 className="w-3.5 h-3.5" /> 废弃
              </button>
              <button
                disabled={changedCount === 0}
                onClick={() => setShowMerge(true)}
                className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 flex items-center gap-1.5"
              >
                <GitMerge className="w-3.5 h-3.5" /> 合并并热发布 ({changedCount})
              </button>
            </>
          )}
        </div>
      </div>

      {/* Main Split IDE Canvas */}
      {!session ? (
        <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-4 dot-grid-bg">
          <div className="w-12 h-12 rounded-xl bg-slate-900 text-white flex items-center justify-center shadow">
            <Sparkles className="w-6 h-6" />
          </div>
          <div className="max-w-md space-y-1.5">
            <h2 className="text-base font-bold text-slate-900">基于 Git 隔离沙盒的系统配置中心</h2>
            <p className="text-xs text-slate-500 leading-relaxed">
              用自然语言调整表单字段、页面布局、业务钩子与主题风格。所有修改均在独立 Git Worktree 与克隆样本库中实时验证，确认无误后热合并上线。
            </p>
          </div>
          <button disabled={creating} onClick={handleCreateSession} className="px-4 py-2 text-xs font-semibold rounded-md btn-brand flex items-center gap-1.5">
            <Play className="w-3.5 h-3.5" /> {creating ? '正在初始化沙盒环境...' : '创建配置沙盒分支'}
          </button>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* Left 42%: AI Chat / Diff / Code / Intercepted Notifs */}
          <div className="lg:w-[42%] border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col min-h-0 bg-white">
            <div className="px-3 border-b border-slate-200 flex items-center gap-1 bg-slate-50/70 shrink-0">
              {[
                { id: 'chat', label: 'AI 助手', icon: Sparkles },
                { id: 'diff', label: `变更 Diff (${changedCount})`, icon: GitCompare },
                { id: 'files', label: '扩展源码', icon: FileCode2 },
                { id: 'notifications', label: '拦截通知', icon: BellOff },
              ].map((t) => {
                const Icon = t.icon;
                const active = centerTab === t.id;
                return (
                  <button
                    key={t.id}
                    onClick={() => setCenterTab(t.id)}
                    className={`px-2.5 py-2 text-xs font-medium border-b-2 flex items-center gap-1 whitespace-nowrap ${
                      active ? 'border-brand text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" /> {t.label}
                  </button>
                );
              })}
            </div>

            {centerTab === 'chat' && (
              <>
                <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
                  {(session.messages || []).map((m, idx) => (
                    <div key={idx} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                      <div
                        className={`max-w-[92%] rounded-lg px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap ${
                          m.role === 'user'
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-50 text-slate-800 border border-slate-200'
                        }`}
                      >
                        {m.content}
                      </div>
                      {m.toolTrace && m.toolTrace.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {m.toolTrace.map((tt, ti) => (
                            <span key={ti} className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${tt.ok ? 'bg-slate-100 text-slate-600 border-slate-200' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>
                              {tt.tool}{tt.summary ? `(${tt.summary})` : ''}
                            </span>
                          ))}
                        </div>
                      )}
                      {m.changedFiles && m.changedFiles.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1.5">
                          {m.changedFiles.map((f) => (
                            <span key={f.path} className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                              {f.status} {f.path}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                  {optimisticMsg && (
                    <div className="flex flex-col items-end">
                      <div className="max-w-[92%] rounded-lg px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap bg-slate-900 text-white">
                        {optimisticMsg.content}
                      </div>
                    </div>
                  )}
                  {sending && (
                    <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3 space-y-2 text-xs">
                      <div className="flex items-center gap-2 text-brand font-medium">
                        <span className="w-2 h-2 rounded-full bg-brand animate-ping" />
                        <span>{liveStatus || 'AI 正在思考并操作沙盒...'}</span>
                      </div>
                      {liveTools.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {liveTools.map((lt, idx) => (
                            <span
                              key={idx}
                              className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                                lt.status === 'running'
                                  ? 'bg-white text-brand border-blue-200 animate-pulse'
                                  : lt.status === 'ok'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-rose-50 text-rose-700 border-rose-200'
                              }`}
                            >
                              {lt.status === 'running' ? '⏳ ' : lt.status === 'ok' ? '✓ ' : '✗ '}{lt.label}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  <div ref={chatEndRef} />
                </div>

                {isActive && (
                  <div className="p-3 border-t border-slate-200 bg-slate-50/70 space-y-2 shrink-0">
                    <div className="flex flex-wrap gap-1">
                      {QUICK_PROMPTS.slice(0, 2).map((qp, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => setInstruction(qp)}
                          className="text-[11px] px-2 py-0.5 rounded border border-slate-200 bg-white text-slate-500 hover:border-brand hover:text-brand truncate max-w-full"
                        >
                          示例：{qp.slice(0, 28)}...
                        </button>
                      ))}
                    </div>
                    <form onSubmit={handleSendInstruction} className="flex gap-2">
                      <textarea
                        rows={2}
                        value={instruction}
                        onChange={(e) => setInstruction(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSendInstruction(); } }}
                        placeholder="输入自然语言配置变更指令（Enter 执行）..."
                        className="flex-1 px-3 py-2 text-xs border border-slate-200 rounded-md bg-white focus:outline-none focus:border-brand resize-none"
                      />
                      <button type="submit" disabled={sending || !instruction.trim()} className="px-3.5 py-2 rounded-md btn-brand self-end flex items-center gap-1 text-xs font-medium">
                        <Send className="w-3.5 h-3.5" /> 执行
                      </button>
                    </form>
                  </div>
                )}
              </>
            )}

            {centerTab === 'diff' && (
              <div className="flex-1 overflow-y-auto p-3 space-y-2.5 bg-[#0f172a] text-slate-200 font-mono text-[11px]">
                {changedCount === 0 ? (
                  <div className="p-8 text-center text-slate-400 font-sans text-xs">当前分支无未提交变更</div>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-1.5 pb-2 border-b border-slate-800">
                      {detail.diff.files.map((f) => (
                        <span key={f.path} className="px-2 py-0.5 rounded bg-slate-800 text-emerald-300 border border-slate-700">
                          {f.status} {f.path}
                        </span>
                      ))}
                    </div>
                    <pre className="overflow-x-auto leading-relaxed">
                      {(detail.diff.diffText || '（新增文件变更）').split('\n').map((line, i) => (
                        <div
                          key={i}
                          className={
                            line.startsWith('+') && !line.startsWith('+++')
                              ? 'bg-emerald-950/90 text-emerald-300'
                              : line.startsWith('-') && !line.startsWith('---')
                                ? 'bg-rose-950/90 text-rose-300'
                                : line.startsWith('@@')
                                  ? 'text-sky-400'
                                  : ''
                          }
                        >
                          {line}
                        </div>
                      ))}
                    </pre>
                  </>
                )}
              </div>
            )}

            {centerTab === 'files' && (
              <div className="flex-1 min-h-0 flex flex-col p-3 gap-2">
                <div className="flex flex-wrap gap-1">
                  {(detail?.files || []).map((f) => (
                    <button
                      key={f.path}
                      onClick={() => openFile(f.path)}
                      className={`px-2 py-1 rounded text-[11px] font-mono border ${selectedFile === f.path ? 'bg-slate-900 text-white border-slate-900' : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'}`}
                    >
                      {f.path}
                    </button>
                  ))}
                </div>
                {selectedFile ? (
                  <>
                    <textarea
                      value={fileContent}
                      onChange={(e) => setFileContent(e.target.value)}
                      className="flex-1 font-mono text-[11px] p-3 rounded-md border border-slate-800 bg-[#0f172a] text-slate-100 focus:outline-none"
                    />
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-slate-500">{fileSaveMsg}</span>
                      {isActive && <button onClick={saveFile} className="px-3 py-1.5 text-xs font-medium rounded-md btn-brand">保存并热重载</button>}
                    </div>
                  </>
                ) : (
                  <div className="flex-1 flex items-center justify-center text-xs text-slate-400">选择扩展区文件进行源码查看或编辑</div>
                )}
              </div>
            )}

            {centerTab === 'notifications' && (
              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-600">沙盒模式拦截的外发消息</span>
                  <button onClick={() => loadSandboxNotifications(activeId)} className="text-xs text-brand hover:underline">刷新</button>
                </div>
                {sbxNotifs.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-400">在右侧预览中触发工单创建/审批后，拦截记录会显示在此</div>
                ) : (
                  sbxNotifs.map((n) => (
                    <div key={n.id} className="p-2.5 rounded-md border border-amber-200 bg-amber-50/50 text-xs space-y-1">
                      <div className="flex justify-between font-medium text-amber-950">
                        <span className="uppercase">[{n.channel}] {n.title}</span>
                        <span className="text-[10px] text-amber-700">{formatDateTime(n.created_at)}</span>
                      </div>
                      <div className="text-slate-700">{n.content}</div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Right 58%: Browser-Framed Live Interactive Sandbox Preview */}
          <div className="lg:w-[58%] flex-1 flex flex-col min-h-0 p-3 dot-grid-bg">
            <div className="flex-1 flex flex-col min-h-0 rounded-lg border border-slate-300/90 bg-white shadow-sm overflow-hidden">
              {/* Browser Frame Top Bar */}
              <div className="px-3 py-2 bg-slate-100 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-slate-300" />
                  <span className="w-2.5 h-2.5 rounded-full bg-slate-300" />
                  <span className="w-2.5 h-2.5 rounded-full bg-slate-300" />
                </div>

                <div className="flex items-center bg-white border border-slate-200 rounded-md p-0.5 text-[11px]">
                  <button
                    onClick={() => setPreviewApp('console')}
                    className={`px-2.5 py-0.5 rounded flex items-center gap-1 ${previewApp === 'console' ? 'bg-slate-900 text-white font-medium' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    <Monitor className="w-3 h-3" /> 运维工作台
                  </button>
                  <button
                    onClick={() => setPreviewApp('portal')}
                    className={`px-2.5 py-0.5 rounded flex items-center gap-1 ${previewApp === 'portal' ? 'bg-slate-900 text-white font-medium' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    <Globe className="w-3 h-3" /> DWP 门户
                  </button>
                </div>

                <div className="flex items-center gap-1">
                  {isActive && (
                    <>
                      <button onClick={refreshIframe} className="p-1 rounded hover:bg-slate-200 text-slate-600" title="刷新预览">
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                      <a href={previewUrl} target="_blank" rel="noreferrer" className="p-1 rounded hover:bg-slate-200 text-slate-600" title="新标签打开">
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </>
                  )}
                </div>
              </div>

              {isActive ? (
                <iframe
                  ref={iframeRef}
                  key={`${previewApp}-${previewKey}-${session.id}`}
                  src={previewUrl}
                  title="Sandbox Preview"
                  className="flex-1 w-full bg-white border-0"
                />
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-slate-400 text-xs p-8 text-center">
                  <CheckCircle2 className="w-8 h-8 text-emerald-500 mb-2" />
                  <div>该沙盒分支状态：<strong>{session.status}</strong>{session.merge_commit_hash ? `（${session.merge_commit_hash}）` : ''}</div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Merge Modal */}
      {showMerge && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <GitMerge className="w-4 h-4 text-emerald-600" /> 确认合并并热发布至生产
              </h3>
              <button onClick={() => setShowMerge(false)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <div className="p-3 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1">
              <div>将合并 <code className="font-mono font-semibold">{session?.branch_name}</code> 的 {changedCount} 项变更至 <code className="font-mono font-semibold">main</code>：</div>
              <ul className="list-disc pl-4 font-mono text-[11px] text-slate-600">
                {(detail?.diff?.files || []).map((f) => <li key={f.path}>{f.path}</li>)}
              </ul>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">发布说明</label>
              <input value={mergeTitle} onChange={(e) => setMergeTitle(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md" />
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setShowMerge(false)} className="px-3 py-1.5 text-xs text-slate-600 rounded-md hover:bg-slate-100">取消</button>
              <button disabled={merging} onClick={handleMerge} className="px-4 py-1.5 text-xs font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-700">
                {merging ? '合并发布中...' : '确认合并上线'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* History / Rollback Modal */}
      {showHistory && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[82vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <History className="w-4 h-4 text-brand" /> 扩展区 Git 发布历史与回滚
              </h3>
              <button onClick={() => setShowHistory(false)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <div className="p-4 overflow-y-auto divide-y divide-slate-100">
              {(historyData.commits || []).map((c, idx) => (
                <div key={c.hash} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">{c.hash}</span>
                      {idx === 0 && <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold border border-emerald-200">当前生产</span>}
                      <span className="text-xs font-medium text-slate-800 truncate">{c.message}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">{c.author} · {c.date}</div>
                  </div>
                  {idx > 0 && (
                    <button onClick={() => handleRollback(c.hash)} className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 hover:border-amber-400 hover:bg-amber-50 hover:text-amber-800 flex items-center gap-1 shrink-0">
                      <RotateCcw className="w-3 h-3" /> 回滚
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
