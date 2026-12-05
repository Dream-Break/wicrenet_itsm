const express = require('express');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { queryAll, queryOne, parseJson } = require('../db');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { recordAudit } = require('../middleware/audit');
const { validateExtensionsDir } = require('../services/extensionLoader');
const { getActiveLlmModel } = require('../services/llmClient');
const {
  createSandboxSession,
  ensureSandboxRunning,
  listExtensionFiles,
  resolveSafeExtPath,
  getSandboxGitDiff,
  notifySandboxReload,
  runAiConfigInstruction,
  mergeSandboxSession,
  discardSandboxSession,
  rollbackToCommit,
  getGitHistory,
} = require('../services/sandboxManager');

const router = express.Router();
router.use(requireAuth, requirePermission('ai_studio:manage'));

function safeHttpStatus(err) {
  const s = Number(err?.status);
  return Number.isInteger(s) && s >= 400 && s <= 599 ? s : 500;
}

router.get('/sessions', (req, res) => {
  const sessions = queryAll(
    'SELECT * FROM ai_sandbox_sessions WHERE tenant_id = ? ORDER BY updated_at DESC LIMIT 30',
    req.user.tenant_id || 'default'
  ).map((s) => ({
    ...s,
    messages: parseJson(s.messages_json, []),
  }));
  const activeModel = getActiveLlmModel(null, req.user.tenant_id || 'default');
  res.json({
    sessions,
    activeModel: activeModel && activeModel.isConfigured
      ? { id: activeModel.id, name: activeModel.name, model_id: activeModel.model_id }
      : null,
  });
});

router.post('/sessions', async (req, res) => {
  try {
    const { title, context_page } = req.body || {};
    const session = await createSandboxSession({
      title: title || 'AI 配置调整沙盒',
      contextPage: context_page || '',
      user: req.user,
    });
    recordAudit({
      req,
      action: 'ai_sandbox.create',
      entityType: 'ai_sandbox',
      entityId: session.id,
      summary: `创建 AI 配置沙盒分支 ${session.branch_name}`,
    });
    res.status(201).json({ session });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/sessions/:id', async (req, res) => {
  try {
    const session = queryOne('SELECT * FROM ai_sandbox_sessions WHERE id = ?', req.params.id);
    if (!session) return res.status(404).json({ error: '沙盒会话不存在' });
    let port = session.sandbox_port;
    if (session.status === 'active') {
      const running = await ensureSandboxRunning(session.id);
      port = running?.port || null;
    }
    const files = session.status === 'active' && fs.existsSync(session.worktree_path)
      ? listExtensionFiles(session.worktree_path)
      : [];
    const diff = session.status === 'active' && fs.existsSync(session.worktree_path)
      ? getSandboxGitDiff(session.worktree_path)
      : { files: [], diffText: '' };

    res.json({
      session: { ...session, sandbox_port: port, messages: parseJson(session.messages_json, []) },
      files,
      diff,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/sessions/:id/file', (req, res) => {
  try {
    const session = queryOne('SELECT * FROM ai_sandbox_sessions WHERE id = ?', req.params.id);
    if (!session || session.status !== 'active') return res.status(404).json({ error: '活跃沙盒不存在' });
    const { norm, abs } = resolveSafeExtPath(session.worktree_path, req.query.path);
    if (!fs.existsSync(abs)) return res.status(404).json({ error: '文件不存在' });
    res.json({ path: norm, content: fs.readFileSync(abs, 'utf8') });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/sessions/:id/file', async (req, res) => {
  try {
    const running = await ensureSandboxRunning(req.params.id);
    if (!running) return res.status(404).json({ error: '活跃沙盒不存在' });
    const { session, port } = running;
    const { path: relPath, content } = req.body || {};
    const { norm, abs } = resolveSafeExtPath(session.worktree_path, relPath);
    fs.writeFileSync(abs, String(content || ''), 'utf8');
    const validation = validateExtensionsDir(session.worktree_path);
    if (validation.ok) await notifySandboxReload(port);
    const diff = getSandboxGitDiff(session.worktree_path);
    res.json({ ok: validation.ok, path: norm, validation, diff });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/sessions/:id/chat', async (req, res) => {
  try {
    const { instruction, model_id, force_demo } = req.body || {};
    if (!instruction || !String(instruction).trim()) {
      return res.status(400).json({ error: '请输入自然语言配置调整需求' });
    }
    const result = await runAiConfigInstruction({
      sessionId: req.params.id,
      instruction: String(instruction).trim(),
      modelId: model_id || null,
      forceDemo: Boolean(force_demo),
    });
    res.json(result);
  } catch (err) {
    res.status(safeHttpStatus(err)).json({ error: err.message });
  }
});

// Real-time SSE streaming chat endpoint for instant progress feedback in AI Studio
router.post('/sessions/:id/chat-stream', async (req, res) => {
  const { instruction, model_id, force_demo } = req.body || {};
  if (!instruction || !String(instruction).trim()) {
    return res.status(400).json({ error: '请输入自然语言配置调整需求' });
  }
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const sendEvent = (data) => {
    try {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    } catch {}
  };

  try {
    const result = await runAiConfigInstruction({
      sessionId: req.params.id,
      instruction: String(instruction).trim(),
      modelId: model_id || null,
      forceDemo: Boolean(force_demo),
      onProgress: (evt) => sendEvent(evt),
    });
    sendEvent({ type: 'done', result });
  } catch (err) {
    sendEvent({ type: 'error', error: err.message || 'AI 执行失败' });
  } finally {
    res.end();
  }
});

router.get('/sessions/:id/notifications', (req, res) => {
  const session = queryOne('SELECT * FROM ai_sandbox_sessions WHERE id = ?', req.params.id);
  if (!session || !fs.existsSync(session.sandbox_db_path)) {
    return res.json({ notifications: [] });
  }
  try {
    const sdb = new DatabaseSync(session.sandbox_db_path, { readOnly: true });
    const rows = sdb
      .prepare("SELECT * FROM notifications WHERE status = 'sandbox_intercepted' OR channel != 'in_app' ORDER BY created_at DESC LIMIT 60")
      .all();
    sdb.close();
    res.json({ notifications: rows });
  } catch (err) {
    res.json({ notifications: [], error: err.message });
  }
});

router.post('/sessions/:id/merge', async (req, res) => {
  try {
    const result = await mergeSandboxSession({
      sessionId: req.params.id,
      commitTitle: req.body?.title,
      user: req.user,
    });
    recordAudit({
      req,
      action: 'ai_sandbox.merge',
      entityType: 'ai_sandbox',
      entityId: req.params.id,
      summary: `合并 AI 配置沙盒并热发布至生产（Commit ${result.commitHash}）`,
      detail: { changedFiles: result.changedFiles },
    });
    res.json(result);
  } catch (err) {
    res.status(safeHttpStatus(err)).json({ error: err.message });
  }
});

router.post('/sessions/:id/discard', (req, res) => {
  const result = discardSandboxSession(req.params.id);
  recordAudit({
    req,
    action: 'ai_sandbox.discard',
    entityType: 'ai_sandbox',
    entityId: req.params.id,
    summary: `废弃 AI 配置沙盒会话 ${req.params.id}`,
  });
  res.json(result);
});

router.get('/history', (req, res) => {
  try {
    res.json(getGitHistory());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/rollback', (req, res) => {
  try {
    const { commitHash } = req.body || {};
    const result = rollbackToCommit({ commitHash, user: req.user });
    recordAudit({
      req,
      action: 'ai_sandbox.rollback',
      entityType: 'extension_release',
      entityId: commitHash,
      summary: `一键回滚生产扩展配置至版本 ${commitHash}`,
    });
    res.json(result);
  } catch (err) {
    res.status(safeHttpStatus(err)).json({ error: err.message });
  }
});

module.exports = router;
