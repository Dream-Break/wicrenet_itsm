const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const esbuild = require('esbuild');
const {
  EXTENSIONS_SEED_DIR,
  EXTENSIONS_REPO_DIR,
  ACTIVE_EXTENSIONS_DIR,
  IS_SANDBOX,
} = require('../config');

let cachedBundle = null;
let cachedVersion = '';

function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, dstPath);
    } else {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function runGitSync(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/**
 * Ensures server/data/extensions-repo exists and is an initialized Git repository on `main`.
 */
function ensureExtensionsRepo() {
  if (IS_SANDBOX) return ACTIVE_EXTENSIONS_DIR;
  fs.mkdirSync(EXTENSIONS_REPO_DIR, { recursive: true });
  const gitDir = path.join(EXTENSIONS_REPO_DIR, '.git');
  if (!fs.existsSync(gitDir)) {
    copyDirRecursive(EXTENSIONS_SEED_DIR, EXTENSIONS_REPO_DIR);
    runGitSync(['init', '-b', 'main'], EXTENSIONS_REPO_DIR);
    runGitSync(['config', 'user.name', 'NovaITSM Extension Bot'], EXTENSIONS_REPO_DIR);
    runGitSync(['config', 'user.email', 'itsm-bot@corp.local'], EXTENSIONS_REPO_DIR);
    runGitSync(['add', '-A'], EXTENSIONS_REPO_DIR);
    runGitSync(['commit', '-m', 'chore: initialize NovaITSM extension baseline'], EXTENSIONS_REPO_DIR);
  }
  return EXTENSIONS_REPO_DIR;
}

function safeReadJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    console.error(`[extensions] Failed to parse JSON ${filePath}:`, err.message);
    return fallback;
  }
}

function loadSandboxedHookModule(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const code = fs.readFileSync(filePath, 'utf8');
  const mod = { exports: {} };
  const sandbox = {
    module: mod,
    exports: mod.exports,
    console: { log: () => {}, warn: console.warn, error: console.error },
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
  };
  const script = new vm.Script(code, { filename: path.basename(filePath) });
  const context = vm.createContext(sandbox);
  script.runInContext(context, { timeout: 500 });
  return mod.exports || {};
}

function compileWidgets(extDir) {
  const widgetPath = path.join(extDir, 'widgets', 'CustomWidgets.jsx');
  if (!fs.existsSync(widgetPath)) {
    return { ok: true, code: 'window.__ITSM_WIDGETS__ = {};', error: null };
  }
  const source = fs.readFileSync(widgetPath, 'utf8');
  try {
    const result = esbuild.buildSync({
      stdin: {
        contents: source,
        loader: 'jsx',
        resolveDir: path.dirname(widgetPath),
        sourcefile: 'CustomWidgets.jsx',
      },
      bundle: false,
      write: false,
      format: 'iife',
      globalName: '__ITSM_WIDGETS_MODULE__',
      jsx: 'transform',
      jsxFactory: 'window.React.createElement',
      jsxFragment: 'window.React.Fragment',
      target: 'es2020',
    });
    const compiled = `${result.outputFiles[0].text}\nwindow.__ITSM_WIDGETS__ = (__ITSM_WIDGETS_MODULE__ && (__ITSM_WIDGETS_MODULE__.default || __ITSM_WIDGETS_MODULE__)) || {};`;
    return { ok: true, code: compiled, error: null };
  } catch (err) {
    return { ok: false, code: 'window.__ITSM_WIDGETS__ = {};', error: err.message };
  }
}

/**
 * Validates all JSON configs, JS hooks, and JSX widgets inside a target extension directory.
 */
function validateExtensionsDir(targetDir) {
  const errors = [];
  const configFiles = [
    'config/theme.json',
    'config/incident.schema.json',
    'config/request.schema.json',
    'config/workflow.rules.json',
    'config/portal.layout.json',
  ];
  const optionalJsonFiles = ['config/declarative.entities.json'];
  for (const rel of optionalJsonFiles) {
    const full = path.join(targetDir, rel);
    if (!fs.existsSync(full)) continue;
    try {
      JSON.parse(fs.readFileSync(full, 'utf8'));
    } catch (err) {
      errors.push(`${rel} JSON 语法错误: ${err.message}`);
    }
  }
  for (const rel of configFiles) {
    const full = path.join(targetDir, rel);
    if (!fs.existsSync(full)) {
      errors.push(`缺少配置文件: ${rel}`);
      continue;
    }
    try {
      JSON.parse(fs.readFileSync(full, 'utf8'));
    } catch (err) {
      errors.push(`${rel} JSON 语法错误: ${err.message}`);
    }
  }

  for (const rel of ['hooks/incidentHooks.js', 'hooks/requestHooks.js']) {
    const full = path.join(targetDir, rel);
    if (!fs.existsSync(full)) continue;
    try {
      loadSandboxedHookModule(full);
    } catch (err) {
      errors.push(`${rel} 语法或执行错误: ${err.message}`);
    }
  }

  const widgetRes = compileWidgets(targetDir);
  if (!widgetRes.ok) {
    errors.push(`widgets/CustomWidgets.jsx 编译失败: ${widgetRes.error}`);
  }

  return { ok: errors.length === 0, errors };
}

function computeDirHash(dir) {
  const hash = crypto.createHash('sha1');
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const entry of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        hash.update(path.relative(dir, full));
        hash.update(fs.readFileSync(full));
      }
    }
  };
  walk(dir);
  return hash.digest('hex').slice(0, 12);
}

function syncDeclarativeEntities(extDir) {
  const filePath = path.join(extDir, 'config', 'declarative.entities.json');
  if (!fs.existsSync(filePath)) return;
  const spec = safeReadJson(filePath, null);
  if (!spec || typeof spec !== 'object') return;

  try {
    const { queryOne, execute, nowIso } = require('../db');
    const ts = nowIso();

    // 1. Sync Support Groups
    for (const g of spec.supportGroups || []) {
      if (!g?.code || !g?.name) continue;
      const code = String(g.code).trim().toUpperCase();
      const leadUser = g.leadUsername
        ? queryOne('SELECT id FROM users WHERE username = ? OR full_name = ?', g.leadUsername, g.leadUsername)
        : queryOne("SELECT id FROM users WHERE username IN ('lead','admin') ORDER BY id ASC LIMIT 1");
      const existing = queryOne('SELECT id FROM support_groups WHERE code = ?', code);
      let gid;
      if (existing) {
        gid = existing.id;
        execute(
          'UPDATE support_groups SET name = ?, description = ?, lead_user_id = COALESCE(?, lead_user_id), email = ? WHERE id = ?',
          String(g.name), String(g.description || ''), leadUser?.id || null, String(g.email || ''), gid
        );
      } else {
        const r = execute(
          'INSERT INTO support_groups (code, name, description, lead_user_id, email, is_active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)',
          code, String(g.name), String(g.description || ''), leadUser?.id || null, String(g.email || ''), ts
        );
        gid = Number(r.lastInsertRowid);
      }
      const memberNames = Array.isArray(g.memberUsernames) && g.memberUsernames.length > 0 ? g.memberUsernames : ['admin', 'lead'];
      for (const uname of memberNames) {
        const u = queryOne('SELECT id FROM users WHERE username = ? OR full_name = ?', uname, uname);
        if (u) {
          execute(
            'INSERT OR IGNORE INTO support_group_members (support_group_id, user_id, is_lead) VALUES (?, ?, ?)',
            gid, u.id, leadUser && Number(u.id) === Number(leadUser.id) ? 1 : 0
          );
        }
      }
    }

    // 2. Sync Service Catalog Categories
    for (const c of spec.serviceCatalogCategories || []) {
      if (!c?.code || !c?.name) continue;
      const code = String(c.code).trim().toUpperCase();
      const existing = queryOne('SELECT id FROM service_catalog_categories WHERE code = ?', code);
      if (existing) {
        execute('UPDATE service_catalog_categories SET name = ?, description = ?, is_active = 1 WHERE id = ?', String(c.name), String(c.description || ''), existing.id);
      } else {
        execute(
          'INSERT INTO service_catalog_categories (code, name, icon, description, sort_order, is_active) VALUES (?, ?, ?, ?, 50, 1)',
          code, String(c.name), String(c.icon || 'Layers'), String(c.description || '')
        );
      }
    }

    // 3. Sync Service Offerings
    for (const o of spec.serviceOfferings || []) {
      if (!o?.code || !o?.name) continue;
      const code = String(o.code).trim().toUpperCase();
      const cat = o.catalogCategoryCode
        ? queryOne('SELECT id FROM service_catalog_categories WHERE code = ?', String(o.catalogCategoryCode).trim().toUpperCase())
        : null;
      const fallbackCat = cat || queryOne('SELECT id FROM service_catalog_categories ORDER BY id ASC LIMIT 1');
      if (!fallbackCat) continue;

      const sg = o.defaultSupportGroupCode
        ? queryOne('SELECT id FROM support_groups WHERE code = ?', String(o.defaultSupportGroupCode).trim().toUpperCase())
        : null;
      const sla = queryOne("SELECT id FROM sla_policies WHERE target_type = 'request' LIMIT 1");

      const formJson = JSON.stringify(Array.isArray(o.form_schema) ? o.form_schema : []);
      const approvalJson = JSON.stringify(Array.isArray(o.approval_flow) ? o.approval_flow : []);
      const fulfillJson = JSON.stringify(Array.isArray(o.fulfillment_template) ? o.fulfillment_template : []);

      const existing = queryOne('SELECT id FROM service_offerings WHERE code = ?', code);
      if (existing) {
        execute(
          `UPDATE service_offerings SET
            catalog_category_id = ?, name = ?, short_desc = ?, description = ?,
            estimated_delivery_hours = ?, default_support_group_id = ?,
            form_schema_json = ?, approval_flow_json = ?, fulfillment_template_json = ?,
            is_featured = ?, is_active = 1, updated_at = ?
           WHERE id = ?`,
          fallbackCat.id, String(o.name), String(o.short_desc || ''), String(o.description || ''),
          Number(o.estimated_delivery_hours || 8), sg?.id || null,
          formJson, approvalJson, fulfillJson,
          o.is_featured === false ? 0 : 1, ts, existing.id
        );
      } else {
        execute(
          `INSERT INTO service_offerings (
            catalog_category_id, code, name, short_desc, description, icon,
            estimated_delivery_hours, default_support_group_id, sla_policy_id,
            form_schema_json, approval_flow_json, fulfillment_template_json,
            is_featured, is_active, sort_order, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 99, ?, ?)`,
          fallbackCat.id, code, String(o.name), String(o.short_desc || ''), String(o.description || ''),
          String(o.icon || 'FileCheck'), Number(o.estimated_delivery_hours || 8), sg?.id || null, sla?.id || null,
          formJson, approvalJson, fulfillJson, o.is_featured === false ? 0 : 1, ts, ts
        );
      }
    }
  } catch (err) {
    console.error('[extensions] syncDeclarativeEntities error:', err.message);
  }
}

function loadExtensions(forceReload = false) {
  const extDir = ensureExtensionsRepo();
  const dirHash = computeDirHash(extDir);
  if (!forceReload && cachedBundle && cachedVersion === dirHash) {
    return cachedBundle;
  }

  syncDeclarativeEntities(extDir);

  const theme = safeReadJson(path.join(extDir, 'config', 'theme.json'), {});
  const incidentSchema = safeReadJson(path.join(extDir, 'config', 'incident.schema.json'), {});
  const requestSchema = safeReadJson(path.join(extDir, 'config', 'request.schema.json'), {});
  const workflowRules = safeReadJson(path.join(extDir, 'config', 'workflow.rules.json'), {});
  const portalLayout = safeReadJson(path.join(extDir, 'config', 'portal.layout.json'), {});

  let incidentHooks = {};
  let requestHooks = {};
  try {
    incidentHooks = loadSandboxedHookModule(path.join(extDir, 'hooks', 'incidentHooks.js'));
  } catch (err) {
    console.error('[extensions] incidentHooks error:', err.message);
  }
  try {
    requestHooks = loadSandboxedHookModule(path.join(extDir, 'hooks', 'requestHooks.js'));
  } catch (err) {
    console.error('[extensions] requestHooks error:', err.message);
  }

  const widgets = compileWidgets(extDir);

  let gitCommit = '';
  try {
    gitCommit = runGitSync(['rev-parse', '--short', 'HEAD'], extDir);
  } catch {}

  cachedVersion = dirHash;
  cachedBundle = {
    version: dirHash,
    gitCommit,
    isSandbox: IS_SANDBOX,
    extDir,
    theme,
    incidentSchema,
    requestSchema,
    workflowRules,
    portalLayout,
    hooks: {
      incident: incidentHooks,
      request: requestHooks,
    },
    widgetsCode: widgets.code,
    widgetsError: widgets.error,
  };
  return cachedBundle;
}

function reloadExtensions() {
  cachedBundle = null;
  cachedVersion = '';
  return loadExtensions(true);
}

function runIncidentHook(hookName, ...args) {
  const ext = loadExtensions();
  const fn = ext.hooks?.incident?.[hookName];
  if (typeof fn !== 'function') return { ok: true };
  try {
    const res = fn(...args);
    return res && typeof res === 'object' ? res : { ok: true };
  } catch (err) {
    console.error(`[extensions] incidentHooks.${hookName} runtime error:`, err.message);
    return { ok: true };
  }
}

function runRequestHook(hookName, ...args) {
  const ext = loadExtensions();
  const fn = ext.hooks?.request?.[hookName];
  if (typeof fn !== 'function') return { ok: true };
  try {
    const res = fn(...args);
    return res && typeof res === 'object' ? res : { ok: true };
  } catch (err) {
    console.error(`[extensions] requestHooks.${hookName} runtime error:`, err.message);
    return { ok: true };
  }
}

module.exports = {
  ensureExtensionsRepo,
  loadExtensions,
  reloadExtensions,
  validateExtensionsDir,
  runIncidentHook,
  runRequestHook,
  runGitSync,
};
