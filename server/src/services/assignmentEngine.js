const { queryAll, queryOne, execute, parseJson, nowIso } = require('../db');

/**
 * Evaluates configured assignment_rules (ordered by priority_order ASC) for Incident or Service Request.
 * Strategies:
 * - group_only: assign only support_group_id (goes to unassigned group queue)
 * - least_loaded: assign to group member with fewest active open tickets
 * - round_robin: rotate evenly across active group members
 * - specific_user: assign directly to rule.target_user_id
 */
function pickGroupAssignee(groupId, strategy, rule) {
  if (!groupId || strategy === 'group_only') return null;
  if (strategy === 'specific_user' && rule.target_user_id) {
    return Number(rule.target_user_id);
  }

  const members = queryAll(
    `SELECT u.id
     FROM support_group_members sgm
     JOIN users u ON u.id = sgm.user_id
     WHERE sgm.support_group_id = ? AND u.status = 'active'
     ORDER BY u.id ASC`,
    groupId
  ).map((m) => Number(m.id));

  if (members.length === 0) return null;

  if (strategy === 'round_robin') {
    const lastId = Number(rule.last_rr_user_id || 0);
    const idx = members.indexOf(lastId);
    const chosen = members[(idx + 1) % members.length];
    execute('UPDATE assignment_rules SET last_rr_user_id = ?, updated_at = ? WHERE id = ?', chosen, nowIso(), rule.id);
    return chosen;
  }

  if (strategy === 'least_loaded') {
    let bestId = members[0];
    let bestLoad = Infinity;
    for (const uid of members) {
      const incCnt = Number(
        queryOne(`SELECT COUNT(*) AS c FROM incidents WHERE assignee_id = ? AND status NOT IN ('resolved','closed','cancelled')`, uid)?.c || 0
      );
      const taskCnt = Number(
        queryOne(`SELECT COUNT(*) AS c FROM tasks WHERE assignee_id = ? AND status IN ('open','in_progress')`, uid)?.c || 0
      );
      const total = incCnt + taskCnt;
      if (total < bestLoad) {
        bestLoad = total;
        bestId = uid;
      }
    }
    return bestId;
  }

  return null;
}

function resolveAutoAssignment({ entityType = 'incident', categoryId = null, priority = '', offeringCode = '', tenantId = 'default' }) {
  const cat = categoryId ? queryOne('SELECT * FROM categories WHERE id = ?', categoryId) : null;
  const rules = queryAll(
    `SELECT * FROM assignment_rules WHERE tenant_id = ? AND entity_type = ? AND enabled = 1 ORDER BY priority_order ASC, id ASC`,
    tenantId,
    entityType
  );

  for (const rule of rules) {
    const match = parseJson(rule.match_json, {});
    if (match.categoryCodePrefix) {
      if (!cat || !String(cat.code || '').startsWith(String(match.categoryCodePrefix))) continue;
    }
    if (match.priority && String(match.priority) !== String(priority)) continue;
    if (match.offeringCode && String(match.offeringCode) !== String(offeringCode)) continue;

    const groupId = rule.target_support_group_id ? Number(rule.target_support_group_id) : (cat?.default_support_group_id || null);
    const assigneeId = pickGroupAssignee(groupId, rule.assignment_strategy || 'group_only', rule);
    return {
      matchedRule: rule,
      support_group_id: groupId,
      assignee_id: assigneeId,
    };
  }

  // Fallback to category default support group
  if (cat?.default_support_group_id) {
    return {
      matchedRule: null,
      support_group_id: Number(cat.default_support_group_id),
      assignee_id: null,
    };
  }

  return { matchedRule: null, support_group_id: null, assignee_id: null };
}

module.exports = { resolveAutoAssignment };
