const express = require('express');
const bcrypt = require('bcryptjs');
const { queryOne, queryAll, execute, nowIso } = require('../db');
const { loadUserContext, signToken, requireAuth } = require('../middleware/auth');
const { recordAudit } = require('../middleware/audit');

const router = express.Router();

// Demo accounts list (helps reviewers switch personas effortlessly)
router.get('/demo-users', (req, res) => {
  const users = queryAll(
    `SELECT u.id, u.username, u.full_name, u.job_title, u.avatar_color,
            d.name AS department_name, r.code AS role_code, r.name AS role_name
     FROM users u
     LEFT JOIN departments d ON d.id = u.department_id
     LEFT JOIN roles r ON r.id = u.role_id
     WHERE u.status = 'active'
     ORDER BY u.id ASC`
  );
  res.json({ users });
});

router.post('/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: '请输入用户名和密码' });
  }
  const user = queryOne('SELECT * FROM users WHERE username = ?', String(username).trim());
  if (!user || user.status !== 'active') {
    return res.status(401).json({ error: '用户名或密码错误' });
  }
  const ok = bcrypt.compareSync(String(password), user.password_hash);
  if (!ok) {
    return res.status(401).json({ error: '用户名或密码错误' });
  }
  const ctx = loadUserContext(user.id);
  const token = signToken(ctx);
  recordAudit({ req, user: ctx, action: 'auth.login', entityType: 'user', entityId: ctx.id, summary: `${ctx.full_name} 登录系统` });
  return res.json({ token, user: ctx });
});

router.get('/me', requireAuth, (req, res) => {
  const unreadCount = queryOne(
    `SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND channel = 'in_app' AND status = 'unread'`,
    req.user.id
  )?.cnt || 0;
  const pendingApprovals = queryOne(
    `SELECT COUNT(*) AS cnt FROM approvals WHERE approver_id = ? AND status = 'pending'`,
    req.user.id
  )?.cnt || 0;
  res.json({
    user: req.user,
    unreadNotifications: Number(unreadCount),
    pendingApprovals: Number(pendingApprovals),
  });
});

router.get('/notifications', requireAuth, (req, res) => {
  const items = queryAll(
    `SELECT * FROM notifications WHERE user_id = ? AND channel = 'in_app' ORDER BY created_at DESC LIMIT 50`,
    req.user.id
  );
  res.json({ notifications: items });
});

router.post('/notifications/mark-read', requireAuth, (req, res) => {
  const { id } = req.body || {};
  if (id) {
    execute(
      `UPDATE notifications SET status = 'read' WHERE id = ? AND user_id = ? AND channel = 'in_app'`,
      id,
      req.user.id
    );
  } else {
    execute(
      `UPDATE notifications SET status = 'read' WHERE user_id = ? AND channel = 'in_app' AND status = 'unread'`,
      req.user.id
    );
  }
  res.json({ ok: true });
});

// Shared lookup options for dropdowns (support groups, categories, users)
router.get('/lookups', requireAuth, (req, res) => {
  const tenantId = req.user.tenant_id || 'default';
  const supportGroups = queryAll(
    `SELECT id, code, name, lead_user_id FROM support_groups WHERE tenant_id = ? AND is_active = 1 ORDER BY id ASC`,
    tenantId
  );
  const categories = queryAll(
    `SELECT id, type, code, name, parent_id, default_support_group_id FROM categories WHERE tenant_id = ? AND is_active = 1 ORDER BY sort_order ASC`,
    tenantId
  );
  const agents = queryAll(
    `SELECT u.id, u.username, u.full_name, u.email, u.avatar_color, r.code AS role_code, r.name AS role_name
     FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE u.tenant_id = ? AND u.status = 'active' AND r.code != 'employee'
     ORDER BY u.id ASC`,
    tenantId
  );
  const allUsers = queryAll(
    `SELECT u.id, u.username, u.full_name, u.email, u.department_id, d.name AS department_name
     FROM users u
     LEFT JOIN departments d ON d.id = u.department_id
     WHERE u.tenant_id = ? AND u.status = 'active'
     ORDER BY u.id ASC`,
    tenantId
  );
  const groupMembers = queryAll(`SELECT support_group_id, user_id, is_lead FROM support_group_members`);
  res.json({ supportGroups, categories, agents, allUsers, groupMembers });
});

module.exports = router;
