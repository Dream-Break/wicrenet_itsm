const nodemailer = require('nodemailer');
const { IS_SANDBOX } = require('../config');
const { queryOne, queryAll, execute, parseJson, nowIso } = require('../db');

function renderTemplate(tpl, vars = {}) {
  return String(tpl || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    const v = vars[key];
    return v === undefined || v === null ? '' : String(v);
  });
}

async function deliverExternal(channelRow, { recipient, subject, body }) {
  const cfg = parseJson(channelRow?.config_json, {});
  if (IS_SANDBOX) {
    return { status: 'sandbox_intercepted', error: '沙盒预览模式已拦截真实外发' };
  }
  if (!channelRow || !channelRow.enabled) {
    return { status: 'simulated', error: '通道未启用（仅记录模拟发送日志）' };
  }

  try {
    if (channelRow.channel_type === 'email') {
      if (!cfg.host || !cfg.user || !cfg.pass) {
        return { status: 'simulated', error: 'SMTP 凭证未完整配置（记录模拟日志）' };
      }
      if (!recipient?.email) {
        return { status: 'simulated', error: '接收人未设置邮箱地址' };
      }
      const transporter = nodemailer.createTransport({
        host: cfg.host,
        port: Number(cfg.port || 465),
        secure: cfg.secure !== false,
        auth: { user: cfg.user, pass: cfg.pass },
      });
      await transporter.sendMail({
        from: cfg.from || cfg.user,
        to: recipient.email,
        subject,
        text: body,
      });
      return { status: 'sent', error: '' };
    }

    if (channelRow.channel_type === 'feishu') {
      if (!cfg.webhook_url) {
        return { status: 'simulated', error: '飞书 Webhook URL 未配置（记录模拟日志）' };
      }
      const resp = await fetch(cfg.webhook_url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          msg_type: 'text',
          content: { text: `${subject}\n${body}` },
        }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return { status: 'sent', error: '' };
    }

    if (channelRow.channel_type === 'wecom') {
      if (!cfg.webhook_url) {
        return { status: 'simulated', error: '企业微信 Webhook URL 未配置（记录模拟日志）' };
      }
      const resp = await fetch(cfg.webhook_url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          msgtype: 'markdown',
          markdown: { content: `**${subject}**\n> ${body}` },
        }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return { status: 'sent', error: '' };
    }
  } catch (err) {
    return { status: 'failed', error: err.message };
  }

  return { status: 'simulated', error: '' };
}

/**
 * Dispatches notifications for a domain event to one or more user IDs.
 */
async function dispatchEventNotification({
  eventCode,
  recipientUserIds = [],
  vars = {},
  entityType = '',
  entityId = null,
  tenantId = 'default',
}) {
  const uniqueIds = [...new Set(recipientUserIds.filter(Boolean).map(Number))];
  if (uniqueIds.length === 0) return;

  const tpl = queryOne(
    'SELECT * FROM notification_templates WHERE tenant_id = ? AND event_code = ? AND enabled = 1',
    tenantId,
    eventCode
  );
  const channels = tpl ? parseJson(tpl.channels_json, ['in_app']) : ['in_app'];
  const subject = tpl ? renderTemplate(tpl.subject_tpl, vars) : `[ITSM] ${eventCode}`;
  const body = tpl ? renderTemplate(tpl.body_tpl, vars) : JSON.stringify(vars);
  const ts = nowIso();

  const channelRows = queryAll('SELECT * FROM notification_channels WHERE tenant_id = ?', tenantId);
  const channelMap = new Map(channelRows.map((c) => [c.channel_type, c]));

  for (const uid of uniqueIds) {
    const user = queryOne('SELECT id, full_name, email FROM users WHERE id = ?', uid);
    if (!user) continue;

    if (channels.includes('in_app')) {
      execute(
        `INSERT INTO notifications (tenant_id, user_id, recipient_label, channel, event_code, title, content, entity_type, entity_id, status, created_at)
         VALUES (?, ?, ?, 'in_app', ?, ?, ?, ?, ?, 'unread', ?)`,
        tenantId,
        user.id,
        user.full_name,
        eventCode,
        subject,
        body,
        entityType,
        entityId,
        ts
      );
    }

    for (const ch of ['email', 'feishu', 'wecom']) {
      if (!channels.includes(ch)) continue;
      const chRow = channelMap.get(ch);
      const result = await deliverExternal(chRow, { recipient: user, subject, body });
      execute(
        `INSERT INTO notifications (tenant_id, user_id, recipient_label, channel, event_code, title, content, entity_type, entity_id, status, error_msg, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        tenantId,
        user.id,
        `${user.full_name}${user.email ? ` <${user.email}>` : ''}`,
        ch,
        eventCode,
        subject,
        body,
        entityType,
        entityId,
        result.status,
        result.error || '',
        ts
      );
    }
  }
}

async function testChannel(channelType, tenantId = 'default') {
  const chRow = queryOne(
    'SELECT * FROM notification_channels WHERE tenant_id = ? AND channel_type = ?',
    tenantId,
    channelType
  );
  if (!chRow) throw new Error('通知通道不存在');
  const res = await deliverExternal(chRow, {
    recipient: { full_name: '系统管理员', email: parseJson(chRow.config_json, {}).user || 'admin@corp.local' },
    subject: '[NovaITSM] 通知通道连通性测试',
    body: `这是一条来自 NovaITSM 的通道测试消息，发送时间：${nowIso()}`,
  });
  return res;
}

module.exports = {
  renderTemplate,
  dispatchEventNotification,
  testChannel,
};
