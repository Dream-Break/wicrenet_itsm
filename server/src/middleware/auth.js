const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../config');
const { queryOne, queryAll, parseJson } = require('../db');

function loadUserContext(userId) {
  const user = queryOne(
    `SELECT u.id, u.tenant_id, u.username, u.full_name, u.email, u.phone, u.avatar_color,
            u.department_id, u.manager_id, u.role_id, u.job_title, u.status,
            d.name AS department_name,
            r.code AS role_code, r.name AS role_name, r.permissions_json, r.data_scope
     FROM users u
     LEFT JOIN departments d ON d.id = u.department_id
     LEFT JOIN roles r ON r.id = u.role_id
     WHERE u.id = ?`,
    userId
  );
  if (!user || user.status !== 'active') return null;
  const groups = queryAll(
    `SELECT sg.id, sg.code, sg.name, sgm.is_lead
     FROM support_group_members sgm
     JOIN support_groups sg ON sg.id = sgm.support_group_id
     WHERE sgm.user_id = ?`,
    user.id
  );
  return {
    ...user,
    permissions: parseJson(user.permissions_json, []),
    supportGroups: groups,
    supportGroupIds: groups.map((g) => g.id),
  };
}

function signToken(user) {
  return jwt.sign(
    { uid: user.id, username: user.username, tenant_id: user.tenant_id || 'default' },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : (req.query.token || '');
  if (!token) {
    return res.status(401).json({ error: '未登录或会话已过期，请先登录' });
  }
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const ctx = loadUserContext(payload.uid);
    if (!ctx) {
      return res.status(401).json({ error: '账号不存在或已被停用' });
    }
    req.user = ctx;
    return next();
  } catch {
    return res.status(401).json({ error: '无效或已过期的认证令牌' });
  }
}

function hasPermission(user, perm) {
  if (!user) return false;
  if (user.role_code === 'admin') return true;
  return Array.isArray(user.permissions) && user.permissions.includes(perm);
}

function requirePermission(perm) {
  return (req, res, next) => {
    if (!hasPermission(req.user, perm)) {
      return res.status(403).json({ error: `缺少操作权限：${perm}` });
    }
    return next();
  };
}

/**
 * Pluggable Data Scope SQL filter builder.
 * Supports: 'self' | 'group' | 'department' | 'all' | 'tenant'
 */
function buildTicketScopeClause(user, alias = 't') {
  const tenantId = user.tenant_id || 'default';
  const params = [tenantId];
  const clauses = [`${alias}.tenant_id = ?`];

  const scope = user.data_scope || 'self';
  if (scope === 'all' || scope === 'tenant' || user.role_code === 'admin') {
    return { sql: clauses.join(' AND '), params };
  }
  if (scope === 'group') {
    const gids = user.supportGroupIds || [];
    if (gids.length > 0) {
      const ph = gids.map(() => '?').join(',');
      clauses.push(`(${alias}.requester_id = ? OR ${alias}.assignee_id = ? OR ${alias}.support_group_id IN (${ph}))`);
      params.push(user.id, user.id, ...gids);
    } else {
      clauses.push(`(${alias}.requester_id = ? OR ${alias}.assignee_id = ?)`);
      params.push(user.id, user.id);
    }
    return { sql: clauses.join(' AND '), params };
  }
  if (scope === 'department') {
    clauses.push(
      `(${alias}.requester_id = ? OR ${alias}.requester_id IN (SELECT id FROM users WHERE department_id = ?))`
    );
    params.push(user.id, user.department_id || -1);
    return { sql: clauses.join(' AND '), params };
  }
  // default 'self'
  clauses.push(`(${alias}.requester_id = ? OR ${alias}.created_by = ?)`);
  params.push(user.id, user.id);
  return { sql: clauses.join(' AND '), params };
}

module.exports = {
  loadUserContext,
  signToken,
  requireAuth,
  hasPermission,
  requirePermission,
  buildTicketScopeClause,
};
