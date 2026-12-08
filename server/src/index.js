const express = require('express');
const cors = require('cors');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const {
  PORT,
  IS_SANDBOX,
  SANDBOX_SESSION_ID,
  UPLOADS_DIR,
} = require('./config');
const { seedIfEmpty } = require('./db/seed');
const { queryOne } = require('./db');
const { requireAuth } = require('./middleware/auth');
const { ensureExtensionsRepo, loadExtensions, reloadExtensions } = require('./services/extensionLoader');
const { startScheduler, stopScheduler } = require('./services/schedulerService');
const { ensureSandboxRunning, shutdownAllSandboxes } = require('./services/sandboxManager');

const authRoutes = require('./routes/auth');
const dashboardRoutes = require('./routes/dashboard');
const incidentRoutes = require('./routes/incidents');
const requestRoutes = require('./routes/requests');
const taskRoutes = require('./routes/tasks');
const adminRoutes = require('./routes/admin');
const extensionRoutes = require('./routes/extensions');
const aiSandboxRoutes = require('./routes/aiSandbox');
const savedViewRoutes = require('./routes/savedViews');
const approvalRoutes = require('./routes/approvals');
const reportRoutes = require('./routes/reports');
const cmdbRoutes = require('./routes/cmdb');
const workflowRoutes = require('./routes/workflows');
const changeRoutes = require('./routes/changes');

// Initialize DB & Extension Git Repo
seedIfEmpty();
ensureExtensionsRepo();
loadExtensions();

const app = express();
app.use(cors({ origin: true, credentials: true }));

/**
 * Transparent Sandbox Proxy (Main Server Only):
 * If any frontend request carries `X-Sandbox-Session` (or `?sandboxSession=`),
 * route it directly to that session's isolated Sandbox Node process + Git worktree + cloned DB!
 */
if (!IS_SANDBOX) {
  app.use('/api', async (req, res, next) => {
    const sandboxId = String(req.headers['x-sandbox-session'] || req.query.sandboxSession || '').trim();
    if (!sandboxId) return next();
    // Never proxy control plane or health routes
    if (req.path.startsWith('/ai-sandbox') || req.path === '/health') return next();

    try {
      const running = await ensureSandboxRunning(sandboxId);
      if (!running) {
        return res.status(410).json({ error: '沙盒预览会话已结束或已合并上线' });
      }
      const targetUrl = `/api${req.url}`;
      const headers = { ...req.headers };
      delete headers.host;
      delete headers['x-sandbox-session'];

      const proxyReq = http.request(
        {
          hostname: '127.0.0.1',
          port: running.port,
          path: targetUrl,
          method: req.method,
          headers,
        },
        (proxyRes) => {
          res.status(proxyRes.statusCode || 502);
          for (const [k, v] of Object.entries(proxyRes.headers)) {
            if (v !== undefined) res.setHeader(k, v);
          }
          res.setHeader('X-Sandbox-Active', sandboxId);
          proxyRes.pipe(res);
        }
      );
      proxyReq.on('error', (err) => {
        if (!res.headersSent) res.status(502).json({ error: `沙盒代理异常: ${err.message}` });
      });
      req.pipe(proxyReq);
    } catch (err) {
      return res.status(502).json({ error: `无法连接沙盒服务: ${err.message}` });
    }
  });
}

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

app.get('/api/health', (req, res) => {
  const ext = loadExtensions();
  res.json({
    ok: true,
    mode: IS_SANDBOX ? 'sandbox' : 'production',
    sandboxSessionId: SANDBOX_SESSION_ID || null,
    extensionVersion: ext.version,
    gitCommit: ext.gitCommit,
    time: new Date().toISOString(),
  });
});

// Internal hot-reload trigger (used by sandbox manager after file edit)
app.post('/api/internal/reload', (req, res) => {
  const ext = reloadExtensions();
  res.json({ ok: true, version: ext.version });
});

// Attachment download endpoint
app.get('/api/attachments/:id/download', requireAuth, (req, res) => {
  const att = queryOne('SELECT * FROM attachments WHERE id = ?', Number(req.params.id));
  if (!att) return res.status(404).json({ error: '附件不存在' });
  const filePath = path.join(UPLOADS_DIR, att.stored_name);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: '附件文件丢失' });
  res.download(filePath, att.original_name);
});

app.use('/api/auth', authRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/incidents', incidentRoutes);
app.use('/api/approvals', approvalRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api', requestRoutes); // mounts /api/catalog, /api/requests, /api/approvals/pending & decide
app.use('/api/tasks', taskRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/extensions', extensionRoutes);
app.use('/api/saved-views', savedViewRoutes);
app.use('/api/cmdb', cmdbRoutes);
app.use('/api/workflows', workflowRoutes);
app.use('/api/changes', changeRoutes);
if (!IS_SANDBOX) {
  app.use('/api/ai-sandbox', aiSandboxRoutes);
}

app.use((err, req, res, next) => {
  console.error('[server error]', err);
  const code = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599 ? err.status : 500;
  res.status(code).json({ error: err.message || '服务器内部错误' });
});

const server = app.listen(PORT, () => {
  console.log(
    `[NovaITSM Server] listening on http://localhost:${PORT} (mode=${IS_SANDBOX ? `sandbox:${SANDBOX_SESSION_ID}` : 'production'})`
  );
  startScheduler();
});

function cleanup() {
  stopScheduler();
  if (!IS_SANDBOX) shutdownAllSandboxes();
  server.close(() => process.exit(0));
}

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);

module.exports = { app, server };
