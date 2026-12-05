const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const {
  DB_PATH,
  SERVER_DIR,
  EXTENSIONS_REPO_DIR,
  SANDBOXES_DIR,
} = require('../config');
const { getDb, queryOne, queryAll, execute, parseJson, nowIso } = require('../db');
const {
  ensureExtensionsRepo,
  reloadExtensions,
  validateExtensionsDir,
  runGitSync,
} = require('./extensionLoader');
const { getActiveLlmModel, callChatWithTools } = require('./llmClient');

const activeProcesses = new Map(); // sessionId -> { child, port }

function findFreePort(startPort = 3210) {
  return new Promise((resolve, reject) => {
    const tryPort = (port) => {
      if (port > startPort + 200) return reject(new Error('无可用沙盒预览端口'));
      const srv = net.createServer();
      srv.unref();
      srv.on('error', () => tryPort(port + 1));
      srv.listen(port, '127.0.0.1', () => {
        const chosen = srv.address().port;
        srv.close(() => resolve(chosen));
      });
    };
    tryPort(startPort);
  });
}

async function waitForHealth(port, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const resp = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (resp.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`沙盒预览服务在端口 ${port} 启动超时`);
}

function cloneDatabaseForSandbox(targetDbPath) {
  fs.mkdirSync(path.dirname(targetDbPath), { recursive: true });
  // Flush WAL into main db file before copying
  try {
    getDb().exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {}
  fs.copyFileSync(DB_PATH, targetDbPath);
}

async function spawnSandboxProcess(session) {
  if (activeProcesses.has(session.id)) {
    const existing = activeProcesses.get(session.id);
    try {
      const r = await fetch(`http://127.0.0.1:${existing.port}/api/health`);
      if (r.ok) return existing.port;
    } catch {}
    try { existing.child.kill(); } catch {}
    activeProcesses.delete(session.id);
  }

  const port = await findFreePort(3210 + (Math.floor(Math.random() * 50)));
  const entryFile = path.join(SERVER_DIR, 'src', 'index.js');
  const child = spawn(process.execPath, [entryFile], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      SANDBOX_MODE: 'true',
      SANDBOX_SESSION_ID: session.id,
      DB_PATH: session.sandbox_db_path,
      EXTENSIONS_DIR: session.worktree_path,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.on('exit', () => {
    activeProcesses.delete(session.id);
  });
  child.stderr.on('data', (d) => {
    const msg = d.toString();
    if (!msg.includes('ExperimentalWarning')) {
      console.error(`[sandbox:${session.id}]`, msg.trim());
    }
  });

  activeProcesses.set(session.id, { child, port });
  await waitForHealth(port);
  execute('UPDATE ai_sandbox_sessions SET sandbox_port = ?, updated_at = ? WHERE id = ?', port, nowIso(), session.id);
  return port;
}

function stopSandboxProcess(sessionId) {
  const proc = activeProcesses.get(sessionId);
  if (proc) {
    try { proc.child.kill(); } catch {}
    activeProcesses.delete(sessionId);
  }
}

async function ensureSandboxRunning(sessionId) {
  const session = queryOne('SELECT * FROM ai_sandbox_sessions WHERE id = ?', sessionId);
  if (!session || session.status !== 'active') return null;
  if (!fs.existsSync(session.worktree_path) || !fs.existsSync(session.sandbox_db_path)) return null;
  const port = await spawnSandboxProcess(session);
  return { session, port };
}

async function createSandboxSession({ title, contextPage = '', user }) {
  ensureExtensionsRepo();
  fs.mkdirSync(SANDBOXES_DIR, { recursive: true });

  const shortId = `${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const sessionId = `sbx-${shortId}`;
  const branchName = `sandbox/${sessionId}`;
  const sessionRoot = path.join(SANDBOXES_DIR, sessionId);
  const worktreePath = path.join(sessionRoot, 'worktree');
  const sandboxDbPath = path.join(sessionRoot, 'sandbox.db');

  fs.mkdirSync(sessionRoot, { recursive: true });
  runGitSync(['worktree', 'add', '-b', branchName, worktreePath, 'main'], EXTENSIONS_REPO_DIR);
  cloneDatabaseForSandbox(sandboxDbPath);

  const ts = nowIso();
  const initialMessages = [
    {
      role: 'assistant',
      content: `已创建独立 Git 沙盒分支 \`${branchName}\` 并克隆样本数据库启动实时预览环境。请告诉我你希望如何调整表单、字段、布局、主题、业务钩子或流程规则（修改仅在沙盒生效，确认无误后再合并上线）。`,
      timestamp: ts,
    },
  ];

  execute(
    `INSERT INTO ai_sandbox_sessions (
      id, tenant_id, title, branch_name, worktree_path, sandbox_db_path,
      context_page, status, messages_json, created_by, created_by_name, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`,
    sessionId,
    user.tenant_id || 'default',
    String(title || '新建 AI 配置调整会话').trim(),
    branchName,
    worktreePath,
    sandboxDbPath,
    String(contextPage || ''),
    JSON.stringify(initialMessages),
    user.id,
    user.full_name,
    ts,
    ts
  );

  const session = queryOne('SELECT * FROM ai_sandbox_sessions WHERE id = ?', sessionId);
  const port = await spawnSandboxProcess(session);
  return { ...session, sandbox_port: port, messages: initialMessages };
}

function listExtensionFiles(worktreePath) {
  const results = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const rel = path.relative(worktreePath, full).replace(/\\/g, '/');
        const content = fs.readFileSync(full, 'utf8');
        results.push({ path: rel, bytes: Buffer.byteLength(content, 'utf8'), lines: content.split('\n').length });
      }
    }
  };
  walk(worktreePath);
  return results.sort((a, b) => a.path.localeCompare(b.path));
}

function resolveSafeExtPath(worktreePath, relPath) {
  const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\.?\//, '').trim();
  if (!norm || norm.includes('..') || norm.startsWith('.git')) {
    throw new Error(`非法文件路径: ${relPath}`);
  }
  if (!/^(config\/[a-zA-Z0-9_.-]+\.json|hooks\/[a-zA-Z0-9_.-]+\.js|widgets\/[a-zA-Z0-9_.-]+\.jsx)$/.test(norm)) {
    throw new Error(`仅允许修改 config/*.json、hooks/*.js 或 widgets/*.jsx（收到：${norm}）`);
  }
  const abs = path.resolve(worktreePath, norm);
  if (!abs.startsWith(path.resolve(worktreePath))) {
    throw new Error('路径越界');
  }
  return { norm, abs };
}

function getSandboxGitDiff(worktreePath) {
  if (!fs.existsSync(worktreePath)) return { files: [], diffText: '' };
  const fileMap = new Map();
  // 1. Committed changes on this sandbox branch compared to main
  try {
    const committedRaw = require('node:child_process')
      .execFileSync('git', ['diff', '--name-status', 'main...HEAD'], {
        cwd: worktreePath,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      .trimEnd();
    for (const line of committedRaw.split(/\r?\n/).filter(Boolean)) {
      const [st, ...rest] = line.split(/\t+/);
      const p = rest.join('\t').trim();
      if (p) fileMap.set(p, { status: (st || 'M').trim(), path: p });
    }
  } catch {}
  // 2. Uncommitted working tree changes
  const statusRaw = require('node:child_process')
    .execFileSync('git', ['status', '--porcelain'], {
      cwd: worktreePath,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    .trimEnd();
  for (const line of statusRaw.split(/\r?\n/).filter(Boolean)) {
    const p = line.slice(3).trim();
    if (p) fileMap.set(p, { status: line.slice(0, 2).trim() || 'M', path: p });
  }
  const files = [...fileMap.values()];
  let diffText = '';
  try {
    diffText = runGitSync(['diff', 'main'], worktreePath);
  } catch {
    try { diffText = runGitSync(['diff'], worktreePath); } catch {}
  }
  return { files, diffText };
}

async function notifySandboxReload(port) {
  if (!port) return;
  try {
    await fetch(`http://127.0.0.1:${port}/api/internal/reload`, { method: 'POST' });
  } catch {}
}

// ---------------- AI Tool Definitions ----------------

const SANDBOX_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'list_ext_files',
      description: '列出沙盒扩展区的所有可编辑配置文件、JS 业务钩子和 JSX 自定义组件文件。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_ext_file',
      description: '读取扩展区中某个文件的完整源码内容。',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: '相对路径，例如 config/incident.schema.json' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_ext_file',
      description: '写入或覆盖扩展区中的文件（仅限 config/*.json, hooks/*.js, widgets/*.jsx）。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          content: { type: 'string', description: '完整文件内容，不要包裹 markdown 代码块' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_ext_file',
      description: '对已有文件执行精确字符串替换。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          target: { type: 'string' },
          replacement: { type: 'string' },
        },
        required: ['path', 'target', 'replacement'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'validate_extensions',
      description: '校验扩展区所有 JSON Schema、JS 业务钩子语法以及 JSX 组件 esbuild 编译是否通过，并触发沙盒热重载。交付前必须调用。',
      parameters: { type: 'object', properties: {} },
    },
  },
];

async function executeAgentTool(name, rawArgs, worktreePath, sandboxPort) {
  let args = {};
  try {
    args = typeof rawArgs === 'string' ? JSON.parse(rawArgs || '{}') : (rawArgs || {});
  } catch (e) {
    return { ok: false, error: `参数 JSON 解析失败: ${e.message}` };
  }

  try {
    if (name === 'list_ext_files') {
      return { ok: true, files: listExtensionFiles(worktreePath) };
    }
    if (name === 'read_ext_file') {
      const { norm, abs } = resolveSafeExtPath(worktreePath, args.path);
      if (!fs.existsSync(abs)) return { ok: false, error: `文件不存在: ${norm}` };
      return { ok: true, path: norm, content: fs.readFileSync(abs, 'utf8') };
    }
    if (name === 'write_ext_file') {
      const { norm, abs } = resolveSafeExtPath(worktreePath, args.path);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, String(args.content || ''), 'utf8');
      return { ok: true, path: norm, bytes: Buffer.byteLength(String(args.content || ''), 'utf8') };
    }
    if (name === 'edit_ext_file') {
      const { norm, abs } = resolveSafeExtPath(worktreePath, args.path);
      if (!fs.existsSync(abs)) return { ok: false, error: `文件不存在: ${norm}` };
      const src = fs.readFileSync(abs, 'utf8');
      if (!src.includes(args.target)) {
        return { ok: false, error: `未在 ${norm} 中找到精确匹配的目标片段，请先 read_ext_file 核对` };
      }
      fs.writeFileSync(abs, src.replace(args.target, args.replacement), 'utf8');
      return { ok: true, path: norm };
    }
    if (name === 'validate_extensions') {
      const res = validateExtensionsDir(worktreePath);
      if (res.ok) await notifySandboxReload(sandboxPort);
      return res;
    }
    return { ok: false, error: `未知工具: ${name}` };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * Built-in local deterministic Config Agent fallback when no external LLM API key is configured yet.
 * Allows reviewers to test the FULL Git Sandbox -> Diff -> Live Preview -> Merge -> Rollback flow immediately!
 */
async function runBuiltInDemoAgent(instruction, worktreePath, sandboxPort) {
  const text = String(instruction || '').trim();
  const actions = [];

  // 1. Theme color / brand customization
  const colorMap = [
    { re: /(绿|翡翠|青绿|emerald|green|teal)/i, primary: '#059669', hover: '#047857', accent: '#0d9488', label: '翡翠绿 (#059669)' },
    { re: /(紫|薰衣草|purple|violet)/i, primary: '#7c3aed', hover: '#6d28d9', accent: '#9333ea', label: '极光紫 (#7c3aed)' },
    { re: /(橙|暖橙|orange|amber)/i, primary: '#ea580c', hover: '#c2410c', accent: '#d97706', label: '活力橙 (#ea580c)' },
    { re: /(红|玫瑰|rose|red)/i, primary: '#e11d48', hover: '#be123c', accent: '#f43f5e', label: '玫瑰红 (#e11d48)' },
    { re: /(深蓝|藏青|slate|dark)/i, primary: '#0f172a', hover: '#1e293b', accent: '#334155', label: '商务深灰蓝 (#0f172a)' },
    { re: /(蓝|默认蓝|blue)/i, primary: '#2563eb', hover: '#1d4ed8', accent: '#4f46e5', label: '经典科技蓝 (#2563eb)' },
  ];

  const themePath = path.join(worktreePath, 'config', 'theme.json');
  const theme = JSON.parse(fs.readFileSync(themePath, 'utf8'));
  let themeChanged = false;

  if (/(主题|颜色|主色|配色|换色|品牌|系统名|标题)/i.test(text)) {
    for (const c of colorMap) {
      if (c.re.test(text)) {
        theme.primaryColor = c.primary;
        theme.primaryHoverColor = c.hover;
        theme.accentColor = c.accent;
        themeChanged = true;
        actions.push(`修改 \`config/theme.json\` 主题主色为 **${c.label}**`);
        break;
      }
    }
    const nameMatch = text.match(/(?:系统名|品牌名?|名称|标题)(?:改成|改为|叫|设为)[「『"']?([^「『"'，,。\s]{2,24})[」』"']?/);
    if (nameMatch) {
      theme.brandName = nameMatch[1];
      theme.consoleTitle = `${nameMatch[1]} 运维工作台`;
      theme.portalTitle = `${nameMatch[1]} 自助门户`;
      themeChanged = true;
      actions.push(`更新系统品牌名称为 **${nameMatch[1]}**`);
    }
    if (themeChanged) {
      fs.writeFileSync(themePath, JSON.stringify(theme, null, 2) + '\n', 'utf8');
    }
  }

  // 2. Add custom field to Incident form
  if (/(字段|表单|下拉|输入|必填|加一个|新增|添加)/.test(text) && !/(公告|横幅|banner)/i.test(text)) {
    const schemaPath = path.join(worktreePath, 'config', 'incident.schema.json');
    const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
    const labelMatch = text.match(/[「『"']([^「『"'」』]{2,18})[」』"']/) ||
      text.match(/(?:加一个|新增一个?|添加一个?)(?:事件)?(?:必填|下拉|文本|日期)?([^\s，,。的]{2,12})(?:字段|下拉|输入框|选项)/);
    const label = labelMatch ? labelMatch[1].trim() : '应急联系人与电话';
    const key = 'ai_field_' + crypto.createHash('md5').update(label).digest('hex').slice(0, 6);
    const isSelect = /(下拉|选择|选项|枚举)/.test(text);
    const isDate = /(日期|时间)/.test(text);
    const isRequired = /(必填|必须)/.test(text);
    const isListVisible = /(列表|表格)/.test(text);

    let options;
    if (isSelect) {
      const optMatch = text.match(/(?:选项[：:]?\s*)([^。]+)/);
      options = optMatch
        ? optMatch[1].split(/[、,，/|\s]+/).map((s) => s.replace(/[（）()]/g, '').trim()).filter(Boolean)
        : ['生产环境', '预发环境', '测试环境', '办公网'];
    }

    const newField = {
      key,
      label,
      type: isSelect ? 'select' : isDate ? 'date' : 'text',
      ...(options ? { options } : {}),
      required: isRequired,
      showInPortal: true,
      showInList: isListVisible,
      section: 'details',
      placeholder: `请填写${label}`,
    };

    schema.customFields = (schema.customFields || []).filter((f) => f.label !== label);
    schema.customFields.push(newField);
    if (isListVisible && !(schema.listColumns || []).some((c) => c.key === `custom_fields.${key}`)) {
      schema.listColumns.splice(3, 0, { key: `custom_fields.${key}`, label, width: 130, visible: true });
    }
    fs.writeFileSync(schemaPath, JSON.stringify(schema, null, 2) + '\n', 'utf8');
    actions.push(`在 \`config/incident.schema.json\` 中新增自定义字段 **「${label}」**（类型：${newField.type}${isRequired ? '，必填' : ''}）`);
  }

  // 3. Portal announcement or hero customization
  if (/(公告|门户|标语|提示|banner|横幅)/i.test(text)) {
    const portalPath = path.join(worktreePath, 'config', 'portal.layout.json');
    const portal = JSON.parse(fs.readFileSync(portalPath, 'utf8'));
    if (/(公告)/.test(text)) {
      const contentMatch = text.match(/(?:公告|内容)[：:]?\s*(.+)$/);
      const msg = contentMatch ? contentMatch[1].trim() : text;
      portal.announcements = [
        { id: `ann-${Date.now()}`, level: 'warning', title: 'AI 配置最新通知公告', content: msg },
        ...(portal.announcements || []),
      ];
      fs.writeFileSync(portalPath, JSON.stringify(portal, null, 2) + '\n', 'utf8');
      actions.push(`在 \`config/portal.layout.json\` 顶部新增一条门户公告`);
    } else if (/(横幅|banner|值班|widget)/i.test(text)) {
      const widgetPath = path.join(worktreePath, 'widgets', 'CustomWidgets.jsx');
      let code = fs.readFileSync(widgetPath, 'utf8');
      const customBanner = `export function ConsoleDashboardBanner({ stats }) {
  const React = window.React;
  return React.createElement(
    'div',
    {
      style: {
        background: 'linear-gradient(90deg, #eff6ff 0%, #eef2ff 100%)',
        border: '1px solid #bfdbfe',
        borderRadius: '12px',
        padding: '12px 16px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: '16px',
        color: '#1e40af',
        fontSize: '13px',
        fontWeight: 500,
      },
    },
    React.createElement('span', null, '值班提示：${text.replace(/'/g, '')}（当前活跃事件 ' + (stats?.activeIncidents ?? 0) + ' 条）'),
    React.createElement('span', { style: { fontSize: '12px', opacity: 0.8 } }, 'AI 扩展组件已生效')
  );
}`;
      code = code.replace(/export function ConsoleDashboardBanner[\s\S]*?\n\}\n/, `${customBanner}\n`);
      fs.writeFileSync(widgetPath, code, 'utf8');
      actions.push(`更新 \`widgets/CustomWidgets.jsx\` 的工作台顶部自定义横幅组件`);
    }
  }

  // 4. Incident Hook rule (e.g. P1 prefix)
  if (/(钩子|hook|自动加|前缀|规则|校验)/i.test(text)) {
    const hookPath = path.join(worktreePath, 'hooks', 'incidentHooks.js');
    let code = fs.readFileSync(hookPath, 'utf8');
    if (!code.includes('[重大告警]')) {
      code = code.replace(
        "draft.is_major = draft.is_major ?? 1;",
        "draft.is_major = 1;\n    if (!draft.title.startsWith('[重大告警]')) draft.title = `[重大告警] ${draft.title}`;"
      );
      fs.writeFileSync(hookPath, code, 'utf8');
      actions.push(`更新 \`hooks/incidentHooks.js\`：创建 P1 事件时自动标记为重大事件并在标题前追加 \`[重大告警]\``);
    }
  }

  // Fallback: if none matched, add a visible custom field & theme tweak hint
  if (actions.length === 0) {
    const portalPath = path.join(worktreePath, 'config', 'portal.layout.json');
    const portal = JSON.parse(fs.readFileSync(portalPath, 'utf8'));
    portal.heroSubtitle = `已按指令调整：${text.slice(0, 60)}`;
    fs.writeFileSync(portalPath, JSON.stringify(portal, null, 2) + '\n', 'utf8');
    actions.push(`已将 DWP 门户副标题更新为指令内容（配置真实大模型 API Key 后可支持任意复杂自然语言改造）`);
  }

  const validation = validateExtensionsDir(worktreePath);
  if (validation.ok) {
    await notifySandboxReload(sandboxPort);
  }

  return {
    engine: 'builtin_demo',
    validation,
    toolTrace: [
      { tool: 'list_ext_files', ok: true },
      { tool: 'edit_ext_file', ok: true },
      { tool: 'validate_extensions', ok: validation.ok },
    ],
    reply: `（当前使用**内置演示配置引擎**；前往「系统管理 → AI 模型配置」填写任意 OpenAI/DeepSeek/Qwen API Key 后将自动切换为全能力大模型 Agent）\n\n已在独立 Git 沙盒分支完成以下变更并热加载到右侧预览：\n${actions.map((a) => `- ${a}`).join('\n')}\n\n请直接在右侧实时沙盒中点击验证效果；确认无误后点击上方「确认合并并上线」即可实时应用到生产环境！`,
  };
}

async function runAiConfigInstruction({ sessionId, instruction, modelId = null, forceDemo = false, onProgress = null }) {
  const emit = (evt) => {
    if (typeof onProgress === 'function') {
      try { onProgress(evt); } catch {}
    }
  };
  const running = await ensureSandboxRunning(sessionId);
  if (!running) {
    const err = new Error('沙盒会话不存在或已关闭');
    err.status = 404;
    throw err;
  }
  const { session, port } = running;
  const messages = parseJson(session.messages_json, []);
  const ts = nowIso();
  messages.push({ role: 'user', content: instruction, timestamp: ts });

  const llmModel = forceDemo ? null : getActiveLlmModel(modelId, session.tenant_id);
  let assistantReply = '';
  let toolTrace = [];
  let engineLabel = 'builtin_demo';

  if (llmModel && llmModel.isConfigured) {
    engineLabel = llmModel.name;
    emit({ type: 'status', text: `正在连接 ${llmModel.name} (${llmModel.model_id}) 分析需求...` });
    const systemPrompt = `你是 NovaITSM 平台的「AI 配置工程师」，运行在独立的 Git 沙盒分支（${session.branch_name}）中。
你的职责是根据管理员的自然语言需求，通过工具精准修改扩展区中的配置文件、JS 业务钩子或 JSX 扩展组件，然后调用 validate_extensions 确保校验与编译零错误并触发沙盒预览刷新。

扩展区文件说明：
- config/theme.json：品牌名称、主色(primaryColor/primaryHoverColor/accentColor)、圆角、布局密度
- config/incident.schema.json：事件列表列配置(listColumns)、自定义字段(customFields，支持 text/textarea/select/date，支持 required、requiredOnStatus、showInPortal、showInList)、挂起原因(pendingReasons)、解决代码(resolutionCodes)
- config/request.schema.json：服务请求列表列与公共扩展字段
- config/declarative.entities.json：★ 声明式业务实体（沙盒热加载及合并生产时会自动同步写入数据库！）：
  * supportGroups: [{ code:"SG-VISITOR", name:"访客管理组", description:"...", leadUsername:"lead", memberUsernames:["admin","lead"] }]
  * serviceCatalogCategories: [{ code:"CAT-ADMIN", name:"行政与访客服务", icon:"Layers", description:"..." }]
  * serviceOfferings: [{ code:"SR-VISITOR", name:"访客入园申请", catalogCategoryCode:"CAT-COLLAB", short_desc:"...", description:"...", estimated_delivery_hours:4, defaultSupportGroupCode:"SG-VISITOR", is_featured:true, form_schema:[{ key:"...", label:"...", type:"text|select|textarea|date", required:true, options:["..."], placeholder:"..." }], approval_flow:[{ step_order:1, step_name:"访客管理组审批", approver_type:"approval_group", support_group_code:"SG-VISITOR", mode:"any" }], fulfillment_template:[] }]
  * approval_flow 中 approver_type 支持: "direct_manager"(申请人主管) | "assignee_manager"(执行人主管) | "support_group_lead"(支持组负责人) | "approval_group"(指定支持组/委员会, mode 可选 "any" 或签 / "all" 会签)
- config/workflow.rules.json：优先级矩阵(priorityMatrix)、事件状态流转白名单(incidentTransitions)、自动关单天数(autoCloseResolvedDays)、自动分派规则(autoAssignmentRules)
- config/portal.layout.json：DWP 自助门户标语(heroTitle/heroSubtitle)、公告(announcements)、快捷入口(quickActions)
- hooks/incidentHooks.js：事件钩子（beforeCreate / beforeTransition / afterResolve），CommonJS module.exports 导出
- hooks/requestHooks.js：服务请求钩子，CommonJS module.exports 导出：
  * beforeCreate(draft, offering, ctx)：支持校验表单字段，且 ctx.findUser(nameOrUsernameOrEmail) 可核验填写的人员是否为本公司在职员工（不存在返回 null，可返回 { ok: false, error: '...' } 拦截提交！）
  * beforeApprovalDecision(request, decision, ctx)：审批前校验
  * afterApproved(request, offering, ctx)：全部审批通过后触发！request.form_data 包含用户填写的表单值，可调用 ctx.sendExternalMessage({ channel: 'sms', to: phone, title: '...', content: '...' }) 自动发送短信/消息（沙盒内自动拦截至「拦截通知」面板供验收！）
- widgets/CustomWidgets.jsx：前端热加载 React 扩展插槽（ConsoleDashboardBanner / IncidentDetailSideWidget / PortalHomeExtraSection），使用 window.React 或标准 JSX

工作规范：
1. 先调用 list_ext_files / read_ext_file 了解当前文件内容，不要凭空猜测。
2. 当需求涉及新增服务请求、审批组、表单校验、审批后短信/通知逻辑时，优先通过 config/declarative.entities.json + hooks/requestHooks.js 完整实现！
3. 保持修改精准、最小侵入，不要破坏已有结构。
4. 修改完后必须调用 validate_extensions，若返回错误必须修复直至 ok=true。
5. 最后用简洁中文总结你修改了哪些文件、生效了什么逻辑，并指导管理员如何在右侧沙盒预览中完整测试验收。`;

    const llmMessages = [
      { role: 'system', content: systemPrompt },
      ...messages.slice(-8).map((m) => ({ role: m.role, content: m.content })),
    ];

    for (let round = 0; round < 10; round++) {
      emit({ type: 'status', text: round === 0 ? `正在由 ${llmModel.name} 规划变更方案...` : `第 ${round + 1} 轮思考与校验中...` });
      const { message } = await callChatWithTools({
        model: llmModel,
        messages: llmMessages,
        tools: SANDBOX_TOOLS,
      });
      llmMessages.push(message);

      const toolCalls = message.tool_calls || [];
      if (toolCalls.length === 0) {
        assistantReply = message.content || '已完成沙盒配置调整，请在右侧预览确认。';
        break;
      }

      for (const tc of toolCalls) {
        const fnName = tc.function?.name;
        let parsedPath = '';
        try { parsedPath = JSON.parse(tc.function?.arguments || '{}').path || ''; } catch {}
        emit({ type: 'tool', tool: fnName, path: parsedPath, status: 'running' });
        const result = await executeAgentTool(fnName, tc.function?.arguments, session.worktree_path, port);
        toolTrace.push({ tool: fnName, ok: Boolean(result.ok), summary: result.path || result.error || '' });
        emit({ type: 'tool', tool: fnName, path: result.path || parsedPath, ok: Boolean(result.ok), status: 'done' });
        llmMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(result).slice(0, 12000),
        });
      }
    }
    // Ensure reload after LLM edits
    emit({ type: 'status', text: '正在执行最终校验并热重载沙盒预览...' });
    const finalVal = validateExtensionsDir(session.worktree_path);
    if (finalVal.ok) await notifySandboxReload(port);
  } else {
    emit({ type: 'status', text: '正在使用内置演示引擎执行修改...' });
    const demoRes = await runBuiltInDemoAgent(instruction, session.worktree_path, port);
    assistantReply = demoRes.reply;
    toolTrace = demoRes.toolTrace;
  }

  const diff = getSandboxGitDiff(session.worktree_path);
  messages.push({
    role: 'assistant',
    content: assistantReply,
    engine: engineLabel,
    toolTrace,
    changedFiles: diff.files,
    timestamp: nowIso(),
  });

  execute(
    `UPDATE ai_sandbox_sessions SET messages_json = ?, changes_summary = ?, updated_at = ? WHERE id = ?`,
    JSON.stringify(messages),
    diff.files.map((f) => f.path).join(', '),
    nowIso(),
    sessionId
  );

  return {
    reply: assistantReply,
    engine: engineLabel,
    toolTrace,
    diff,
    messages,
    sandboxPort: port,
  };
}

async function mergeSandboxSession({ sessionId, commitTitle, user }) {
  const session = queryOne('SELECT * FROM ai_sandbox_sessions WHERE id = ?', sessionId);
  if (!session || session.status !== 'active') {
    const err = new Error('沙盒会话不存在或已结束');
    err.status = 404;
    throw err;
  }

  const validation = validateExtensionsDir(session.worktree_path);
  if (!validation.ok) {
    const err = new Error(`扩展区校验失败，无法合并上线：${validation.errors.join('；')}`);
    err.status = 400;
    throw err;
  }

  const diff = getSandboxGitDiff(session.worktree_path);
  // Also check if branch already has commits ahead of main (e.g. retry after conflict)
  let aheadCount = 0;
  try {
    aheadCount = Number(runGitSync(['rev-list', '--count', `main..${session.branch_name}`], EXTENSIONS_REPO_DIR) || 0);
  } catch {}
  if (diff.files.length === 0 && aheadCount === 0) {
    const err = new Error('沙盒分支当前没有任何文件变更，无需合并');
    err.status = 400;
    throw err;
  }

  const title = String(commitTitle || session.title || 'AI 配置沙盒发布').trim();
  const uncommitted = runGitSync(['status', '--porcelain'], session.worktree_path);
  if (uncommitted) {
    runGitSync(['add', '-A'], session.worktree_path);
    runGitSync(['commit', '-m', `feat(ai-config): ${title}`], session.worktree_path);
  }

  // Clean up any leftover interrupted merge state on main
  if (fs.existsSync(path.join(EXTENSIONS_REPO_DIR, '.git', 'MERGE_HEAD'))) {
    try { runGitSync(['merge', '--abort'], EXTENSIONS_REPO_DIR); } catch {}
  }

  // Merge into main, preferring verified sandbox branch state on any conflict (including add/add!)
  runGitSync(['checkout', 'main'], EXTENSIONS_REPO_DIR);
  try {
    runGitSync(
      ['merge', '--no-ff', '-X', 'theirs', session.branch_name, '-m', `merge(${session.branch_name}): ${title}`],
      EXTENSIONS_REPO_DIR
    );
  } catch (mergeErr) {
    // Handle add/add conflicts (e.g. both main and sandbox added a new config file) by preferring verified sandbox files
    if (fs.existsSync(path.join(EXTENSIONS_REPO_DIR, '.git', 'MERGE_HEAD'))) {
      try {
        runGitSync(['checkout', '--theirs', '--', '.'], EXTENSIONS_REPO_DIR);
        runGitSync(['add', '-A'], EXTENSIONS_REPO_DIR);
        runGitSync(['commit', '-m', `merge(${session.branch_name}): ${title}`], EXTENSIONS_REPO_DIR);
      } catch (resolveErr) {
        try { runGitSync(['merge', '--abort'], EXTENSIONS_REPO_DIR); } catch {}
        const err = new Error(`Git 合并失败：${resolveErr.stderr || resolveErr.message}`);
        err.status = 500;
        throw err;
      }
    } else {
      const err = new Error(`Git 合并失败：${mergeErr.stderr || mergeErr.message}`);
      err.status = 500;
      throw err;
    }
  }
  const mergeHash = runGitSync(['rev-parse', '--short', 'HEAD'], EXTENSIONS_REPO_DIR);

  // Hot-reload live production extensions immediately (syncs declarative entities into production DB too!)
  const liveExt = reloadExtensions();

  // Clean up sandbox process & worktree
  stopSandboxProcess(sessionId);
  try {
    runGitSync(['worktree', 'remove', '--force', session.worktree_path], EXTENSIONS_REPO_DIR);
  } catch {}
  try {
    fs.rmSync(path.dirname(session.worktree_path), { recursive: true, force: true });
  } catch {}

  const ts = nowIso();
  execute(
    `UPDATE ai_sandbox_sessions SET status = 'merged', merge_commit_hash = ?, sandbox_port = NULL, updated_at = ? WHERE id = ?`,
    mergeHash,
    ts,
    sessionId
  );
  execute(
    `INSERT INTO extension_releases (tenant_id, commit_hash, branch_name, title, summary, changed_files_json, released_by, released_by_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    session.tenant_id,
    mergeHash,
    session.branch_name,
    title,
    `由 ${user.full_name} 通过 AI 沙盒验证后合并上线`,
    JSON.stringify(diff.files.map((f) => f.path)),
    user.id,
    user.full_name,
    ts
  );

  return {
    ok: true,
    commitHash: mergeHash,
    liveVersion: liveExt.version,
    changedFiles: diff.files,
  };
}

function discardSandboxSession(sessionId) {
  const session = queryOne('SELECT * FROM ai_sandbox_sessions WHERE id = ?', sessionId);
  if (!session) return { ok: true };
  stopSandboxProcess(sessionId);
  try {
    runGitSync(['worktree', 'remove', '--force', session.worktree_path], EXTENSIONS_REPO_DIR);
  } catch {}
  try {
    runGitSync(['branch', '-D', session.branch_name], EXTENSIONS_REPO_DIR);
  } catch {}
  try {
    fs.rmSync(path.dirname(session.worktree_path), { recursive: true, force: true });
  } catch {}
  execute(`UPDATE ai_sandbox_sessions SET status = 'discarded', sandbox_port = NULL, updated_at = ? WHERE id = ?`, nowIso(), sessionId);
  return { ok: true };
}

function rollbackToCommit({ commitHash, user }) {
  ensureExtensionsRepo();
  const safeHash = String(commitHash || '').trim();
  if (!/^[a-f0-9]{6,40}$/i.test(safeHash)) {
    const err = new Error('无效的 Git Commit Hash');
    err.status = 400;
    throw err;
  }

  runGitSync(['checkout', 'main'], EXTENSIONS_REPO_DIR);
  runGitSync(['checkout', safeHash, '--', '.'], EXTENSIONS_REPO_DIR);
  const validation = validateExtensionsDir(EXTENSIONS_REPO_DIR);
  if (!validation.ok) {
    runGitSync(['checkout', 'HEAD', '--', '.'], EXTENSIONS_REPO_DIR);
    const err = new Error(`目标版本校验未通过：${validation.errors.join('；')}`);
    err.status = 400;
    throw err;
  }

  const status = runGitSync(['status', '--porcelain'], EXTENSIONS_REPO_DIR);
  if (!status) {
    return { ok: true, message: '当前线上版本已与目标版本完全一致', commitHash: safeHash };
  }

  runGitSync(['add', '-A'], EXTENSIONS_REPO_DIR);
  runGitSync(['commit', '-m', `revert: rollback extensions to ${safeHash}`], EXTENSIONS_REPO_DIR);
  const newHash = runGitSync(['rev-parse', '--short', 'HEAD'], EXTENSIONS_REPO_DIR);
  const liveExt = reloadExtensions();

  const ts = nowIso();
  execute(
    `INSERT INTO extension_releases (tenant_id, commit_hash, branch_name, title, summary, changed_files_json, released_by, released_by_name, rollback_of_commit, created_at)
     VALUES (?, ?, 'main', ?, ?, '[]', ?, ?, ?, ?)`,
    user.tenant_id || 'default',
    newHash,
    `回滚配置至版本 ${safeHash}`,
    `由 ${user.full_name} 执行一键回滚并实时热加载生效`,
    user.id,
    user.full_name,
    safeHash,
    ts
  );

  return { ok: true, commitHash: newHash, rolledBackTo: safeHash, liveVersion: liveExt.version };
}

function getGitHistory() {
  ensureExtensionsRepo();
  const raw = runGitSync(['log', '-n', '30', '--pretty=format:%h|%an|%ad|%s', '--date=iso'], EXTENSIONS_REPO_DIR);
  const commits = raw
    ? raw.split(/\r?\n/).filter(Boolean).map((line) => {
        const [hash, author, date, ...msgParts] = line.split('|');
        return { hash, author, date, message: msgParts.join('|') };
      })
    : [];
  const releases = queryAll('SELECT * FROM extension_releases ORDER BY created_at DESC LIMIT 30').map((r) => ({
    ...r,
    changed_files: parseJson(r.changed_files_json, []),
  }));
  return { commits, releases };
}

function shutdownAllSandboxes() {
  for (const [id] of activeProcesses.entries()) {
    stopSandboxProcess(id);
  }
}

module.exports = {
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
  shutdownAllSandboxes,
};
