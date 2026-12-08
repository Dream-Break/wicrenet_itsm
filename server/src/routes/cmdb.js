const express = require('express');
const { queryAll, queryOne, execute, parseJson, nowIso } = require('../db');
const { requireAuth, hasPermission } = require('../middleware/auth');
const { recordAudit } = require('../middleware/audit');
const { recordFieldChanges, getFieldAudits } = require('../services/fieldAuditService');
const {
  wouldCreateCycle,
  computeImpactAnalysis,
  getFullTopology,
  buildClassesWithInheritance,
} = require('../services/cmdbEngine');

const router = express.Router();

router.get('/topology', requireAuth, (req, res) => {
  const tenantId = req.user.tenant_id || 'default';
  res.json(getFullTopology(tenantId));
});

router.get('/classes', requireAuth, (req, res) => {
  const tenantId = req.user.tenant_id || 'default';
  res.json({ classes: buildClassesWithInheritance(tenantId) });
});

router.post('/classes', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'console:access')) return res.status(403).json({ error: '无权限' });
  const b = req.body || {};
  if (!b.code || !b.name) return res.status(400).json({ error: '请填写类编码与名称' });
  const code = String(b.code).trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
  const parent = b.parent_id ? queryOne('SELECT * FROM cmdb_classes WHERE id = ?', Number(b.parent_id)) : null;
  const p = parent ? `${parent.path}/${code}` : `/${code}`;
  const ts = nowIso();
  try {
    const r = execute(
      `INSERT INTO cmdb_classes (tenant_id, code, name, layer, parent_id, path, icon, traits_json, schema_json, description, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      req.user.tenant_id || 'default',
      code,
      String(b.name).trim(),
      b.layer || parent?.layer || 'application',
      parent?.id || null,
      p,
      b.icon || 'Server',
      JSON.stringify(Array.isArray(b.traits) ? b.traits : []),
      JSON.stringify(Array.isArray(b.schema) ? b.schema : []),
      String(b.description || ''),
      ts
    );
    recordAudit({ req, action: 'cmdb.class_create', entityType: 'cmdb_class', entityId: Number(r.lastInsertRowid), summary: `新建 CMDB 模型类 ${code} (${b.name})` });
    res.status(201).json({ id: Number(r.lastInsertRowid), code });
  } catch (err) {
    res.status(400).json({ error: `创建模型类失败（可能编码重复）: ${err.message}` });
  }
});

router.patch('/classes/:id', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'console:access')) return res.status(403).json({ error: '无权限' });
  const id = Number(req.params.id);
  const cur = queryOne('SELECT * FROM cmdb_classes WHERE id = ?', id);
  if (!cur) return res.status(404).json({ error: '配置项类不存在' });
  const b = req.body || {};
  execute(
    `UPDATE cmdb_classes SET name = ?, layer = ?, icon = ?, traits_json = ?, schema_json = ?, description = ? WHERE id = ?`,
    b.name !== undefined ? String(b.name).trim() : cur.name,
    b.layer ?? cur.layer,
    b.icon ?? cur.icon,
    b.traits !== undefined ? JSON.stringify(Array.isArray(b.traits) ? b.traits : []) : cur.traits_json,
    b.schema !== undefined ? JSON.stringify(Array.isArray(b.schema) ? b.schema : []) : cur.schema_json,
    b.description !== undefined ? String(b.description) : cur.description,
    id
  );
  recordAudit({ req, action: 'cmdb.class_update', entityType: 'cmdb_class', entityId: id, summary: `更新 CMDB 模型类 ${cur.code} 字段模型` });
  res.json({ ok: true });
});

router.delete('/classes/:id', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'admin:manage')) return res.status(403).json({ error: '仅管理员可删除模型类' });
  const id = Number(req.params.id);
  const ciCnt = Number(queryOne('SELECT COUNT(*) AS c FROM cmdb_cis WHERE class_id = ?', id)?.c || 0);
  if (ciCnt > 0) return res.status(400).json({ error: `该类下仍有 ${ciCnt} 个配置项，请先迁移或删除后再删除类` });
  const childCnt = Number(queryOne('SELECT COUNT(*) AS c FROM cmdb_classes WHERE parent_id = ?', id)?.c || 0);
  if (childCnt > 0) return res.status(400).json({ error: '该类存在子类，无法直接删除' });
  execute('DELETE FROM cmdb_classes WHERE id = ?', id);
  res.json({ ok: true });
});

router.get('/cis', requireAuth, (req, res) => {
  const tenantId = req.user.tenant_id || 'default';
  const { layer, env_tier, class_id, search } = req.query;
  const clauses = ['c.tenant_id = ?'];
  const params = [tenantId];
  if (layer && layer !== 'all') { clauses.push('c.layer = ?'); params.push(layer); }
  if (env_tier && env_tier !== 'all') { clauses.push('c.env_tier = ?'); params.push(env_tier); }
  if (class_id) { clauses.push('c.class_id = ?'); params.push(Number(class_id)); }
  if (search && String(search).trim()) {
    const kw = `%${String(search).trim()}%`;
    clauses.push('(c.ci_code LIKE ? OR c.name LIKE ? OR c.ip_address LIKE ?)');
    params.push(kw, kw, kw);
  }
  const cis = queryAll(
    `SELECT c.*, cls.code AS class_code, cls.name AS class_name, cls.icon AS class_icon,
            sg.name AS owner_group_name, u.full_name AS owner_user_name,
            (SELECT COUNT(*) FROM incidents i WHERE i.ci_id = c.id AND i.status NOT IN ('closed','cancelled','resolved')) AS active_incidents_count
     FROM cmdb_cis c
     LEFT JOIN cmdb_classes cls ON cls.id = c.class_id
     LEFT JOIN support_groups sg ON sg.id = c.owner_group_id
     LEFT JOIN users u ON u.id = c.owner_user_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY CASE c.layer WHEN 'business' THEN 1 WHEN 'application' THEN 2 WHEN 'middleware' THEN 3 ELSE 4 END, c.ci_code ASC`,
    ...params
  ).map((c) => ({ ...c, attributes: parseJson(c.attributes_json, {}) }));
  res.json({ cis });
});

router.post('/cis', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'console:access')) return res.status(403).json({ error: '无权限' });
  const b = req.body || {};
  if (!b.ci_code || !b.name || !b.class_id) return res.status(400).json({ error: '请填写 CI 编码、名称与所属类' });
  const clsList = buildClassesWithInheritance(req.user.tenant_id || 'default');
  const cls = clsList.find((c) => Number(c.id) === Number(b.class_id));
  if (!cls) return res.status(400).json({ error: '所选配置项类不存在' });
  const attrs = b.attributes && typeof b.attributes === 'object' ? b.attributes : {};
  for (const field of cls.effectiveSchema || []) {
    if (field.required && (attrs[field.key] === undefined || attrs[field.key] === null || String(attrs[field.key]).trim() === '')) {
      return res.status(400).json({ error: `请填写「${cls.name}」必填属性：${field.label}` });
    }
  }
  const code = String(b.ci_code).trim().toUpperCase();
  const ts = nowIso();
  try {
    const r = execute(
      `INSERT INTO cmdb_cis (
        tenant_id, ci_code, name, class_id, layer, env_tier, lifecycle_status,
        owner_group_id, owner_user_id, region, ip_address, version, attributes_json, description, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      req.user.tenant_id || 'default',
      code,
      String(b.name).trim(),
      cls.id,
      b.layer || cls.layer,
      b.env_tier || 'prod',
      b.lifecycle_status || 'active',
      b.owner_group_id ? Number(b.owner_group_id) : null,
      b.owner_user_id ? Number(b.owner_user_id) : null,
      String(b.region || '华东-上海'),
      String(b.ip_address || ''),
      String(b.version || ''),
      JSON.stringify(b.attributes && typeof b.attributes === 'object' ? b.attributes : {}),
      String(b.description || ''),
      ts,
      ts
    );
    const id = Number(r.lastInsertRowid);
    recordAudit({ req, action: 'cmdb.ci_create', entityType: 'cmdb_ci', entityId: id, summary: `新建配置项 ${code} (${b.name})` });
    res.status(201).json({ id, ci_code: code });
  } catch (err) {
    res.status(400).json({ error: `创建失败（可能编码重复）: ${err.message}` });
  }
});

router.get('/cis/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const impact = computeImpactAnalysis(id, 5, req.user.tenant_id || 'default');
  if (!impact) return res.status(404).json({ error: '配置项不存在' });
  const incidents = queryAll(
    `SELECT id, ticket_no, title, priority, status, created_at FROM incidents WHERE ci_id = ? ORDER BY created_at DESC LIMIT 20`,
    id
  );
  const changes = queryAll(
    `SELECT cr.id, cr.change_no, cr.title, cr.category, cr.status, cr.risk_level, s.staged_changes_json, s.applied
     FROM change_ci_staging s
     JOIN change_requests cr ON cr.id = s.change_id
     WHERE s.ci_id = ?
     ORDER BY cr.created_at DESC LIMIT 20`,
    id
  ).map((c) => ({ ...c, staged_changes: parseJson(c.staged_changes_json, {}) }));
  const fieldAudits = getFieldAudits('cmdb_ci', id, 30);
  res.json({ ci: impact.rootCi, impact, incidents, changes, fieldAudits });
});

router.patch('/cis/:id', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'console:access')) return res.status(403).json({ error: '无权限' });
  const id = Number(req.params.id);
  const cur = queryOne('SELECT * FROM cmdb_cis WHERE id = ?', id);
  if (!cur) return res.status(404).json({ error: '配置项不存在' });
  const b = req.body || {};
  const next = {
    name: b.name ?? cur.name,
    env_tier: b.env_tier ?? cur.env_tier,
    lifecycle_status: b.lifecycle_status ?? cur.lifecycle_status,
    owner_group_id: b.owner_group_id !== undefined ? (b.owner_group_id ? Number(b.owner_group_id) : null) : cur.owner_group_id,
    owner_user_id: b.owner_user_id !== undefined ? (b.owner_user_id ? Number(b.owner_user_id) : null) : cur.owner_user_id,
    region: b.region ?? cur.region,
    ip_address: b.ip_address ?? cur.ip_address,
    version: b.version ?? cur.version,
    description: b.description ?? cur.description,
    attributes_json: b.attributes !== undefined ? JSON.stringify(b.attributes) : cur.attributes_json,
  };
  execute(
    `UPDATE cmdb_cis SET name = ?, env_tier = ?, lifecycle_status = ?, owner_group_id = ?, owner_user_id = ?,
      region = ?, ip_address = ?, version = ?, description = ?, attributes_json = ?, updated_at = ?
     WHERE id = ?`,
    next.name, next.env_tier, next.lifecycle_status, next.owner_group_id, next.owner_user_id,
    next.region, next.ip_address, next.version, next.description, next.attributes_json, nowIso(), id
  );
  recordFieldChanges({
    entityType: 'cmdb_ci',
    entityId: id,
    entityNo: cur.ci_code,
    before: { ...cur, attributes: parseJson(cur.attributes_json, {}) },
    after: { ...next, attributes: parseJson(next.attributes_json, {}) },
    fieldLabels: {
      name: '名称',
      env_tier: '环境层级',
      lifecycle_status: '生命周期状态',
      region: '区域',
      ip_address: 'IP 地址',
      version: '版本',
      attributes: '自定义配置属性',
    },
    user: req.user,
  });
  res.json({ ok: true });
});

router.delete('/cis/:id', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'admin:manage')) return res.status(403).json({ error: '仅管理员可删除配置项' });
  const id = Number(req.params.id);
  execute('DELETE FROM cmdb_relations WHERE source_ci_id = ? OR target_ci_id = ?', id, id);
  execute('DELETE FROM change_ci_staging WHERE ci_id = ?', id);
  execute('UPDATE incidents SET ci_id = NULL WHERE ci_id = ?', id);
  execute('DELETE FROM cmdb_cis WHERE id = ?', id);
  res.json({ ok: true });
});

router.get('/cis/:id/impact', requireAuth, (req, res) => {
  const hops = Math.min(5, Math.max(1, Number(req.query.hops || 5)));
  const impact = computeImpactAnalysis(Number(req.params.id), hops, req.user.tenant_id || 'default');
  if (!impact) return res.status(404).json({ error: '配置项不存在' });
  res.json(impact);
});

router.post('/relations', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'console:access')) return res.status(403).json({ error: '无权限' });
  const { source_ci_id, target_ci_id, relation_type = 'DEPENDS_ON', description = '' } = req.body || {};
  if (!source_ci_id || !target_ci_id) return res.status(400).json({ error: '请选择上游与下游配置项' });
  const tenantId = req.user.tenant_id || 'default';
  if (wouldCreateCycle(source_ci_id, target_ci_id, tenantId)) {
    return res.status(400).json({ error: '关系护栏拦截：该依赖会导致拓扑环路（Cycle），已拒绝写入！' });
  }
  try {
    const r = execute(
      `INSERT INTO cmdb_relations (tenant_id, source_ci_id, target_ci_id, relation_type, description, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      tenantId, Number(source_ci_id), Number(target_ci_id), relation_type, String(description), nowIso()
    );
    recordAudit({ req, action: 'cmdb.relation_create', entityType: 'cmdb_relation', entityId: Number(r.lastInsertRowid), summary: `新增拓扑依赖 CI#${source_ci_id} --${relation_type}--> CI#${target_ci_id}` });
    res.status(201).json({ id: Number(r.lastInsertRowid) });
  } catch (err) {
    res.status(400).json({ error: `关系已存在或写入失败: ${err.message}` });
  }
});

router.delete('/relations/:id', requireAuth, (req, res) => {
  if (!hasPermission(req.user, 'console:access')) return res.status(403).json({ error: '无权限' });
  execute('DELETE FROM cmdb_relations WHERE id = ?', Number(req.params.id));
  res.json({ ok: true });
});

module.exports = router;
