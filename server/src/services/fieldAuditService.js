const { queryAll, execute, nowIso } = require('../db');

function normalizeVal(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function recordFieldChanges({
  entityType,
  entityId,
  entityNo = '',
  before = {},
  after = {},
  fieldLabels = {},
  user = null,
  tenantId = 'default',
}) {
  const ts = nowIso();
  const changes = [];
  for (const [field, label] of Object.entries(fieldLabels)) {
    const oldVal = normalizeVal(before?.[field]);
    const newVal = normalizeVal(after?.[field]);
    if (oldVal === newVal) continue;
    execute(
      `INSERT INTO field_audit_logs (
        tenant_id, entity_type, entity_id, entity_no, field_name, field_label,
        old_value, new_value, actor_id, actor_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      tenantId,
      entityType,
      String(entityId),
      entityNo,
      field,
      label,
      oldVal,
      newVal,
      user?.id || null,
      user?.full_name || user?.username || '系统',
      ts
    );
    changes.push({ field, label, oldVal, newVal });
  }
  return changes;
}

function getFieldAudits(entityType, entityId, limit = 50) {
  return queryAll(
    `SELECT * FROM field_audit_logs
     WHERE entity_type = ? AND entity_id = ?
     ORDER BY created_at DESC, id DESC LIMIT ?`,
    entityType,
    String(entityId),
    Number(limit)
  );
}

module.exports = { recordFieldChanges, getFieldAudits };
