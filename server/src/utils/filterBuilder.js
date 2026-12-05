const { nowIso } = require('../db');

/**
 * Safely appends structured custom filter conditions onto SQL WHERE clauses.
 * Supported condition shape: { field, op: 'eq'|'neq'|'in'|'contains'|'is_null'|'not_null'|'lte', value }
 */
function applyCustomFilters(rawFilters, { alias, allowedColumns, slaCol, clauses, params }) {
  let list = [];
  if (Array.isArray(rawFilters)) list = rawFilters;
  else if (typeof rawFilters === 'string' && rawFilters.trim()) {
    try {
      const parsed = JSON.parse(rawFilters);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      return;
    }
  }

  for (const cond of list) {
    if (!cond || !cond.field) continue;
    const field = String(cond.field).trim();
    const op = String(cond.op || 'eq').trim();
    const val = cond.value;

    // Special virtual fields
    if (field === 'sla_breached') {
      if (String(val) === '1' || val === true) {
        if (slaCol === 'incident') {
          clauses.push(`(${alias}.sla_resolution_breached = 1 OR (${alias}.status NOT IN ('resolved','closed','cancelled','pending') AND ${alias}.sla_resolution_due < ?))`);
          params.push(nowIso());
        } else {
          clauses.push(`(${alias}.sla_breached = 1 OR (${alias}.status NOT IN ('fulfilled','closed','cancelled','rejected') AND ${alias}.sla_due < ?))`);
          params.push(nowIso());
        }
      }
      continue;
    }

    if (field === 'created_within_days') {
      const days = Math.max(1, Number(val || 7));
      const cutoff = new Date(Date.now() - days * 86400000).toISOString();
      clauses.push(`${alias}.created_at >= ?`);
      params.push(cutoff);
      continue;
    }

    // Dynamic JSON custom_fields.<key>
    if (field.startsWith('custom_fields.')) {
      const key = field.slice('custom_fields.'.length);
      if (!/^[a-zA-Z0-9_]+$/.test(key)) continue;
      const expr = `json_extract(${alias}.custom_fields_json, '$.${key}')`;
      if (op === 'contains') {
        clauses.push(`${expr} LIKE ?`);
        params.push(`%${String(val ?? '')}%`);
      } else if (op === 'neq') {
        clauses.push(`COALESCE(${expr}, '') != ?`);
        params.push(String(val ?? ''));
      } else if (op === 'is_null') {
        clauses.push(`(${expr} IS NULL OR ${expr} = '')`);
      } else {
        clauses.push(`${expr} = ?`);
        params.push(String(val ?? ''));
      }
      continue;
    }

    // Allowlisted standard columns
    if (!allowedColumns.has(field)) continue;
    const colExpr = `${alias}.${field}`;

    if (op === 'is_null') {
      clauses.push(`${colExpr} IS NULL`);
    } else if (op === 'not_null') {
      clauses.push(`${colExpr} IS NOT NULL`);
    } else if (op === 'contains') {
      clauses.push(`${colExpr} LIKE ?`);
      params.push(`%${String(val ?? '')}%`);
    } else if (op === 'neq') {
      clauses.push(`COALESCE(${colExpr}, '') != ?`);
      params.push(String(val ?? ''));
    } else if (op === 'in') {
      const arr = String(val ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      if (arr.length > 0) {
        clauses.push(`${colExpr} IN (${arr.map(() => '?').join(',')})`);
        params.push(...arr);
      }
    } else {
      clauses.push(`${colExpr} = ?`);
      params.push(val);
    }
  }
}

module.exports = { applyCustomFilters };
