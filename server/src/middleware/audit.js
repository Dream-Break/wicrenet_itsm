const { execute, nowIso } = require('../db');

function recordAudit({ req, user, action, entityType = '', entityId = '', summary, detail = {} }) {
  try {
    const actor = user || req?.user || null;
    const ip = req?.ip || req?.headers?.['x-forwarded-for'] || '';
    execute(
      `INSERT INTO audit_logs (tenant_id, user_id, username, action, entity_type, entity_id, summary, detail_json, ip_address, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      actor?.tenant_id || 'default',
      actor?.id || null,
      actor?.username || 'system',
      action,
      entityType,
      String(entityId || ''),
      summary,
      JSON.stringify(detail || {}),
      String(ip),
      nowIso()
    );
  } catch (err) {
    console.error('[audit] failed to record audit:', err.message);
  }
}

module.exports = { recordAudit };
