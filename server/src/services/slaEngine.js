const { queryOne, queryAll, parseJson } = require('../db');
const { loadExtensions } = require('./extensionLoader');

function formatLocalDateYmd(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseHm(hm, fallbackH, fallbackM = 0) {
  const m = String(hm || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return { h: fallbackH, min: fallbackM };
  return { h: Math.min(23, Math.max(0, Number(m[1]))), min: Math.min(59, Math.max(0, Number(m[2]))) };
}

function loadCalendarSpec(calendarTypeOrId, tenantId = 'default') {
  let row = null;
  if (typeof calendarTypeOrId === 'number' || /^\d+$/.test(String(calendarTypeOrId || ''))) {
    row = queryOne('SELECT * FROM work_calendars WHERE id = ?', Number(calendarTypeOrId));
  }
  if (!row && calendarTypeOrId) {
    const code = String(calendarTypeOrId) === '7x24' ? 'CAL-7X24' : String(calendarTypeOrId) === '5x8' ? 'CAL-5X8' : String(calendarTypeOrId);
    row = queryOne('SELECT * FROM work_calendars WHERE tenant_id = ? AND code = ?', tenantId, code);
  }
  if (!row) {
    return {
      is24x7: String(calendarTypeOrId) === '7x24',
      workDays: new Set([1, 2, 3, 4, 5]),
      start: { h: 9, min: 0 },
      end: { h: 18, min: 0 },
      holidays: new Map(), // 'YYYY-MM-DD' -> is_workday_override (0 = holiday, 1 = makeup workday)
    };
  }
  const holidaysRows = queryAll('SELECT holiday_date, is_workday_override FROM calendar_holidays WHERE calendar_id = ?', row.id);
  const holidays = new Map(holidaysRows.map((h) => [h.holiday_date, Number(h.is_workday_override || 0)]));
  const workDaysArr = parseJson(row.work_days_json, [1, 2, 3, 4, 5]).map(Number);
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    is24x7: Boolean(row.is_24x7),
    workDays: new Set(workDaysArr),
    start: parseHm(row.start_time, 9, 0),
    end: parseHm(row.end_time, 18, 0),
    holidays,
  };
}

/**
 * Adds business minutes respecting configured Work Calendar, custom work hours,
 * public holidays (skipped), AND Chinese weekend makeup workdays (is_workday_override=1)!
 */
function addSlaMinutes(startDate, minutes, calendarRef = '5x8', tenantId = 'default') {
  const start = new Date(startDate);
  const mins = Math.max(1, Number(minutes || 60));
  const spec = loadCalendarSpec(calendarRef, tenantId);

  if (spec.is24x7) {
    return new Date(start.getTime() + mins * 60 * 1000);
  }

  const isWorkDay = (d) => {
    const ymd = formatLocalDateYmd(d);
    if (spec.holidays.has(ymd)) {
      return spec.holidays.get(ymd) === 1;
    }
    const dow = d.getDay(); // 0=Sun..6=Sat
    return spec.workDays.has(dow);
  };

  const setWorkStart = (d) => d.setHours(spec.start.h, spec.start.min, 0, 0);
  const getDayStartMs = (d) => {
    const x = new Date(d.getTime());
    x.setHours(spec.start.h, spec.start.min, 0, 0);
    return x.getTime();
  };
  const getDayEndMs = (d) => {
    const x = new Date(d.getTime());
    x.setHours(spec.end.h, spec.end.min, 0, 0);
    return x.getTime();
  };

  const advanceToWorkWindow = (d) => {
    for (let i = 0; i < 400; i++) {
      if (!isWorkDay(d)) {
        d.setDate(d.getDate() + 1);
        setWorkStart(d);
        continue;
      }
      const startMs = getDayStartMs(d);
      const endMs = getDayEndMs(d);
      if (d.getTime() < startMs) {
        d.setTime(startMs);
      } else if (d.getTime() >= endMs) {
        d.setDate(d.getDate() + 1);
        setWorkStart(d);
        continue;
      }
      return;
    }
  };

  let remaining = mins;
  const cursor = new Date(start.getTime());
  advanceToWorkWindow(cursor);

  let guard = 0;
  while (remaining > 0 && guard < 1000) {
    guard += 1;
    advanceToWorkWindow(cursor);
    const endMs = getDayEndMs(cursor);
    const availMin = Math.max(0, Math.floor((endMs - cursor.getTime()) / 60000));
    if (remaining <= availMin) {
      cursor.setTime(cursor.getTime() + remaining * 60 * 1000);
      remaining = 0;
    } else {
      remaining -= availMin;
      cursor.setDate(cursor.getDate() + 1);
      setWorkStart(cursor);
    }
  }
  return cursor;
}

function computePriority(impact = 'medium', urgency = 'medium') {
  const ext = loadExtensions();
  const matrix = ext.workflowRules?.priorityMatrix || {
    high: { high: 'P1', medium: 'P2', low: 'P3' },
    medium: { high: 'P2', medium: 'P3', low: 'P3' },
    low: { high: 'P3', medium: 'P4', low: 'P4' },
  };
  return matrix?.[impact]?.[urgency] || 'P3';
}

function resolveSlaPolicy(targetType, priority, tenantId = 'default') {
  return (
    queryOne(
      'SELECT * FROM sla_policies WHERE tenant_id = ? AND target_type = ? AND priority = ? AND is_active = 1 LIMIT 1',
      tenantId,
      targetType,
      priority
    ) ||
    queryOne(
      'SELECT * FROM sla_policies WHERE tenant_id = ? AND target_type = ? AND is_active = 1 LIMIT 1',
      tenantId,
      targetType
    )
  );
}

function calculateIncidentSla(priority, createdAt = new Date(), tenantId = 'default') {
  const policy = resolveSlaPolicy('incident', priority, tenantId);
  if (!policy) {
    const start = new Date(createdAt);
    return {
      policy: null,
      sla_response_due: addSlaMinutes(start, 60, '5x8', tenantId).toISOString(),
      sla_resolution_due: addSlaMinutes(start, 480, '5x8', tenantId).toISOString(),
    };
  }
  const start = new Date(createdAt);
  const calRef = policy.calendar_id || policy.calendar_type;
  return {
    policy,
    sla_response_due: addSlaMinutes(start, policy.response_minutes, calRef, tenantId).toISOString(),
    sla_resolution_due: addSlaMinutes(start, policy.resolution_minutes, calRef, tenantId).toISOString(),
  };
}

function calculateRequestSla(slaPolicyId, estimatedHours = 24, createdAt = new Date(), tenantId = 'default') {
  const policy = slaPolicyId
    ? queryOne('SELECT * FROM sla_policies WHERE id = ?', slaPolicyId)
    : resolveSlaPolicy('request', 'P3', tenantId);
  const start = new Date(createdAt);
  const mins = policy ? policy.resolution_minutes : Math.max(60, Number(estimatedHours || 24) * 60);
  const calRef = policy ? (policy.calendar_id || policy.calendar_type) : '5x8';
  return {
    policy,
    sla_due: addSlaMinutes(start, mins, calRef, tenantId).toISOString(),
  };
}

function evaluateSlaStatus(dueIso, createdIso, { pausedAt = null, completedAt = null, warningPct = 80 } = {}) {
  if (!dueIso) return { state: 'none', remainingMs: null, percentUsed: 0 };
  const dueMs = new Date(dueIso).getTime();
  const createdMs = new Date(createdIso || Date.now()).getTime();
  const refMs = completedAt
    ? new Date(completedAt).getTime()
    : pausedAt
      ? new Date(pausedAt).getTime()
      : Date.now();

  const remainingMs = dueMs - refMs;
  const totalMs = Math.max(60000, dueMs - createdMs);
  const percentUsed = Math.min(100, Math.max(0, Math.round(((refMs - createdMs) / totalMs) * 100)));

  if (completedAt) {
    return { state: remainingMs >= 0 ? 'met' : 'breached', remainingMs, percentUsed };
  }
  if (pausedAt) {
    return { state: 'paused', remainingMs, percentUsed };
  }
  if (remainingMs < 0) {
    return { state: 'breached', remainingMs, percentUsed: 100 };
  }
  if (percentUsed >= warningPct) {
    return { state: 'warning', remainingMs, percentUsed };
  }
  return { state: 'normal', remainingMs, percentUsed };
}

function resumePausedSla(incident) {
  if (!incident.sla_paused_at) {
    return {
      sla_paused_at: null,
      sla_paused_seconds: incident.sla_paused_seconds || 0,
      sla_resolution_due: incident.sla_resolution_due,
      sla_response_due: incident.sla_response_due,
    };
  }
  const pausedMs = Math.max(0, Date.now() - new Date(incident.sla_paused_at).getTime());
  const addedSec = Math.round(pausedMs / 1000);
  const shiftIso = (iso) => (iso ? new Date(new Date(iso).getTime() + pausedMs).toISOString() : null);
  return {
    sla_paused_at: null,
    sla_paused_seconds: Number(incident.sla_paused_seconds || 0) + addedSec,
    sla_resolution_due: shiftIso(incident.sla_resolution_due),
    sla_response_due: incident.first_response_at ? incident.sla_response_due : shiftIso(incident.sla_response_due),
  };
}

module.exports = {
  loadCalendarSpec,
  addSlaMinutes,
  computePriority,
  resolveSlaPolicy,
  calculateIncidentSla,
  calculateRequestSla,
  evaluateSlaStatus,
  resumePausedSla,
};
