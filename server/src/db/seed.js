const bcrypt = require('bcryptjs');
const { queryOne, execute, nowIso } = require('./index');
const { initSchema, nextTicketNo } = require('./schema');

function addMinutesIso(baseDate, minutes) {
  return new Date(baseDate.getTime() + minutes * 60 * 1000).toISOString();
}

function ensureGovernanceSeeds() {
  initSchema();
  const ts = nowIso();
  const crypto = require('node:crypto');

  // 1. Default Work Calendars & 2026 Chinese Holidays
  const calCount = Number(queryOne('SELECT COUNT(*) AS cnt FROM work_calendars')?.cnt || 0);
  if (calCount === 0) {
    const r58 = execute(
      `INSERT INTO work_calendars (code, name, is_24x7, work_days_json, start_time, end_time, description, created_at)
       VALUES ('CAL-5X8', '标准 5×8 工作日 (09:00-18:00)', 0, '[1,2,3,4,5]', '09:00', '18:00', '周一至周五 09:00-18:00，自动跳过法定节假日并识别调休补班', ?)`,
      ts
    );
    const cal58Id = Number(r58.lastInsertRowid);
    const r724 = execute(
      `INSERT INTO work_calendars (code, name, is_24x7, work_days_json, start_time, end_time, description, created_at)
       VALUES ('CAL-7X24', '7×24 全天候保障', 1, '[0,1,2,3,4,5,6]', '00:00', '23:59', '全年无休，适用于 P1 重大事件与核心基础设施 SLA', ?)`,
      ts
    );
    const cal724Id = Number(r724.lastInsertRowid);

    const holidays = [
      ['2026-01-01', '元旦放假', 0],
      ['2026-02-17', '春节放假', 0],
      ['2026-02-18', '春节放假', 0],
      ['2026-02-19', '春节放假', 0],
      ['2026-05-01', '劳动节放假', 0],
      ['2026-05-09', '劳动节调休补班', 1],
      ['2026-10-01', '国庆节放假', 0],
      ['2026-10-02', '国庆节放假', 0],
      ['2026-10-03', '国庆节放假', 0],
      ['2026-10-10', '国庆节调休补班', 1],
    ];
    for (const [d, name, ov] of holidays) {
      execute(
        'INSERT OR IGNORE INTO calendar_holidays (calendar_id, holiday_date, name, is_workday_override, created_at) VALUES (?, ?, ?, ?, ?)',
        cal58Id, d, name, ov, ts
      );
    }

    execute("UPDATE sla_policies SET calendar_id = ? WHERE calendar_type = '7x24' AND calendar_id IS NULL", cal724Id);
    execute("UPDATE sla_policies SET calendar_id = ? WHERE calendar_type != '7x24' AND calendar_id IS NULL", cal58Id);
  }

  // 2. Ensure SG-CAB (Change Advisory Board Approval Group) exists
  const cab = queryOne("SELECT id FROM support_groups WHERE code = 'SG-CAB'");
  if (!cab) {
    const admin = queryOne("SELECT id FROM users WHERE username = 'admin'");
    const lead = queryOne("SELECT id FROM users WHERE username = 'lead'");
    const mgr = queryOne("SELECT id FROM users WHERE username = 'manager'");
    if (admin) {
      const r = execute(
        `INSERT INTO support_groups (code, name, description, lead_user_id, email, is_active, created_at)
         VALUES ('SG-CAB', 'CAB 变更与架构审批委员会', '负责高风险变更、核心权限与生产发布审批（支持会签/或签）', ?, 'cab@corp.local', 1, ?)`,
        lead?.id || admin.id,
        ts
      );
      const cabId = Number(r.lastInsertRowid);
      for (const uid of [admin.id, lead?.id, mgr?.id].filter(Boolean)) {
        execute(
          'INSERT OR IGNORE INTO support_group_members (support_group_id, user_id, is_lead) VALUES (?, ?, ?)',
          cabId, uid, uid === (lead?.id || admin.id) ? 1 : 0
        );
      }
    }
  }

  // 3. Default Auto-Assignment Rules
  const ruleCount = Number(queryOne('SELECT COUNT(*) AS cnt FROM assignment_rules')?.cnt || 0);
  if (ruleCount === 0) {
    const sgMap = new Map(
      require('./index').queryAll('SELECT id, code FROM support_groups').map((g) => [g.code, g.id])
    );
    const rules = [
      ['P1 重大事件优先均衡分派至应用/基础组', 'incident', 5, { priority: 'P1', categoryCodePrefix: 'APP' }, sgMap.get('SG-APP'), 'least_loaded'],
      ['网络与 VPN 类事件自动负载均衡派人', 'incident', 10, { categoryCodePrefix: 'NET' }, sgMap.get('SG-NET'), 'least_loaded'],
      ['业务应用类事件轮询分派给应用支持组', 'incident', 20, { categoryCodePrefix: 'APP' }, sgMap.get('SG-APP'), 'round_robin'],
      ['桌面终端与账号类进入一线服务台队列', 'incident', 30, { categoryCodePrefix: 'DESK' }, sgMap.get('SG-DESK'), 'group_only'],
      ['服务器与数据库类派发至基础架构组', 'incident', 40, { categoryCodePrefix: 'INFRA' }, sgMap.get('SG-INFRA'), 'least_loaded'],
    ];
    for (const [name, entityType, prioOrder, matchObj, sgId, strategy] of rules) {
      if (!sgId) continue;
      execute(
        `INSERT INTO assignment_rules (name, entity_type, priority_order, match_json, target_support_group_id, assignment_strategy, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        name, entityType, prioOrder, JSON.stringify(matchObj), sgId, strategy, ts, ts
      );
    }
  }

  // 4. Backfill external action_token on pending approvals
  const pendingNoTok = require('./index').queryAll("SELECT id FROM approvals WHERE status = 'pending' AND (action_token IS NULL OR action_token = '')");
  const expiresIso = new Date(Date.now() + 7 * 86400000).toISOString();
  for (const row of pendingNoTok) {
    const tok = crypto.randomBytes(18).toString('hex');
    execute('UPDATE approvals SET action_token = ?, token_expires_at = ? WHERE id = ?', tok, expiresIso, row.id);
  }

  // 5. Default Custom Reports
  const repCount = Number(queryOne('SELECT COUNT(*) AS cnt FROM custom_reports')?.cnt || 0);
  if (repCount === 0) {
    const admin = queryOne("SELECT id, full_name FROM users WHERE username = 'admin'");
    execute(
      `INSERT INTO custom_reports (name, description, visibility, data_source, group_by, metric, chart_type, date_range_days, filters_json, created_by, created_by_name, created_at)
       VALUES ('各受影响业务系统事件分布', '按扩展字段「受影响业务系统」统计近 30 天故障分布', 'shared', 'incidents', 'custom_fields.affected_system', 'count', 'bar', 30, '[]', ?, ?, ?),
              ('各支持组 SLA 达成率监控表', '对比各支持组受理量、违约数与达标率', 'shared', 'incidents', 'support_group_name', 'sla_rate', 'table', 30, '[]', ?, ?, ?)`,
      admin?.id || 1, admin?.full_name || '张明', ts,
      admin?.id || 1, admin?.full_name || '张明', ts
    );
  }

  // 6. ITIL SLA Hygiene: never mark pending_approval requests breached, and ensure admin has SLA alert notifications synced with dashboard
  execute("UPDATE service_requests SET sla_breached = 0 WHERE status IN ('submitted', 'pending_approval')");
  const adminUser = queryOne("SELECT id, full_name FROM users WHERE username = 'admin'");
  if (adminUser) {
    const adminNotifCnt = Number(
      queryOne("SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND channel = 'in_app'", adminUser.id)?.c || 0
    );
    if (adminNotifCnt === 0) {
      const breachedIncs = require('./index').queryAll(
        "SELECT id, ticket_no, title, priority FROM incidents WHERE status NOT IN ('resolved','closed','cancelled') AND (sla_resolution_breached = 1 OR priority = 'P1') ORDER BY id ASC LIMIT 3"
      );
      for (const bi of breachedIncs) {
        execute(
          `INSERT INTO notifications (user_id, recipient_label, channel, event_code, title, content, entity_type, entity_id, status, created_at)
           VALUES (?, ?, 'in_app', 'incident.sla_warning', ?, ?, 'incident', ?, 'unread', ?)`,
          adminUser.id,
          adminUser.full_name,
          `[SLA 风险告警] ${bi.ticket_no} (${bi.priority})`,
          `事件「${bi.title}」已进入 SLA 违约/高优预警状态，请及时关注协调处理。`,
          bi.id,
          ts
        );
      }
    }
  }

  // 7. CMDB 4-Layer Classes, 11 CIs & 15 Directed Relations (idempotent)
  const ciCount = Number(queryOne('SELECT COUNT(*) AS cnt FROM cmdb_cis')?.cnt || 0);
  if (ciCount === 0) {
    const qAll = require('./index').queryAll;
    const sgMap = new Map(qAll('SELECT id, code FROM support_groups').map((g) => [g.code, g.id]));
    const uMap = new Map(qAll('SELECT id, username FROM users').map((u) => [u.username, u.id]));

    const classDefs = [
      { code: 'CI_ROOT', name: '配置项根类', layer: 'infra', parent: null, icon: 'Layers', traits: ['Auditable'] },
      { code: 'BUSINESS_SERVICE', name: '业务服务', layer: 'business', parent: 'CI_ROOT', icon: 'Globe', traits: ['SLA_Bound', 'BusinessCritical'] },
      { code: 'APP_SERVICE', name: '应用服务 / 微服务', layer: 'application', parent: 'CI_ROOT', icon: 'Cpu', traits: ['Deployable', 'Monitorable'] },
      { code: 'DATABASE', name: '数据库集群', layer: 'middleware', parent: 'CI_ROOT', icon: 'Database', traits: ['BackupRequired', 'HighAvailability'] },
      { code: 'CACHE_MQ', name: '缓存与消息中间件', layer: 'middleware', parent: 'CI_ROOT', icon: 'Zap', traits: ['Clustered', 'Monitorable'] },
      { code: 'K8S_CLUSTER', name: '容器算力集群', layer: 'infra', parent: 'CI_ROOT', icon: 'Boxes', traits: ['AutoScaling', 'MultiAZ'] },
      { code: 'PHYSICAL_HOST', name: '物理宿主机 / 网络网关', layer: 'infra', parent: 'CI_ROOT', icon: 'Server', traits: ['OutOfBandBMC', 'AssetTracked'] },
      { code: 'WORKSTATION', name: '员工办公终端', layer: 'infra', parent: 'CI_ROOT', icon: 'Laptop', traits: ['AssetTracked', 'MDMEnrolled'] },
    ];
    const clsIds = {};
    const clsPaths = {};
    for (const c of classDefs) {
      const parentId = c.parent ? clsIds[c.parent] : null;
      const parentPath = c.parent ? clsPaths[c.parent] : '';
      const p = `${parentPath}/${c.code}`;
      const r = execute(
        `INSERT INTO cmdb_classes (code, name, layer, parent_id, path, icon, traits_json, description, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        c.code, c.name, c.layer, parentId, p, c.icon, JSON.stringify(c.traits), `${c.name}本体定义`, ts
      );
      clsIds[c.code] = Number(r.lastInsertRowid);
      clsPaths[c.code] = p;
    }

    const ciDefs = [
      { code: 'SVC-PAYMENT', name: '在线支付核心服务', cls: 'BUSINESS_SERVICE', layer: 'business', env: 'prod', sg: 'SG-APP', owner: 'agent3', region: '华东-上海', ip: '10.10.1.10', ver: 'v4.2.0', attrs: { rto: '5m', tier: 'Tier-0', owner_dept: '金融事业部' } },
      { code: 'SVC-ORDER', name: '全渠道订单中心', cls: 'BUSINESS_SERVICE', layer: 'business', env: 'prod', sg: 'SG-APP', owner: 'agent3', region: '华东-上海', ip: '10.10.1.20', ver: 'v3.8.1', attrs: { rto: '15m', tier: 'Tier-0', owner_dept: '电商产品部' } },
      { code: 'SVC-ERP', name: '财务 ERP 核心门户', cls: 'BUSINESS_SERVICE', layer: 'business', env: 'prod', sg: 'SG-APP', owner: 'agent3', region: '华东-上海', ip: '10.10.1.30', ver: 'v6.1.4', attrs: { rto: '30m', tier: 'Tier-1', owner_dept: '财务部' } },
      { code: 'APP-PAY-GW', name: '支付网关集群', cls: 'APP_SERVICE', layer: 'application', env: 'prod', sg: 'SG-APP', owner: 'agent3', region: '华东-上海', ip: '10.20.4.11', ver: '2.14.0', attrs: { replicas: 6, runtime: 'Go 1.24' } },
      { code: 'APP-ORDER-API', name: '订单与结算核心 API', cls: 'APP_SERVICE', layer: 'application', env: 'prod', sg: 'SG-APP', owner: 'agent3', region: '华东-上海', ip: '10.20.4.22', ver: '3.5.2', attrs: { replicas: 8, runtime: 'Java 21' } },
      { code: 'APP-RISK-ENG', name: '实时风控引擎', cls: 'APP_SERVICE', layer: 'application', env: 'prod', sg: 'SG-NET', owner: 'agent2', region: '华东-上海', ip: '10.20.4.35', ver: '1.9.4', attrs: { replicas: 4, runtime: 'Go 1.24' } },
      { code: 'DB-PG-CORE', name: '核心交易 PostgreSQL 主库', cls: 'DATABASE', layer: 'middleware', env: 'prod', sg: 'SG-INFRA', owner: 'lead', region: '上海金融专区', ip: '10.30.8.101', ver: '16.2', attrs: { cpu: '32C', memory: '128GB', storage: '4TB NVMe' } },
      { code: 'CACHE-REDIS-01', name: '会话限流 Redis 集群', cls: 'CACHE_MQ', layer: 'middleware', env: 'prod', sg: 'SG-INFRA', owner: 'lead', region: '上海金融专区', ip: '10.30.8.110', ver: '7.2.4', attrs: { nodes: 6, memory: '64GB' } },
      { code: 'MQ-KAFKA-01', name: '交易事件消息总线 Kafka', cls: 'CACHE_MQ', layer: 'middleware', env: 'prod', sg: 'SG-INFRA', owner: 'lead', region: '上海金融专区', ip: '10.30.8.120', ver: '3.7.0', attrs: { brokers: 5, partitions: 128 } },
      { code: 'K8S-SH-PROD-01', name: '上海生产 K8s 算力集群', cls: 'K8S_CLUSTER', layer: 'infra', env: 'prod', sg: 'SG-INFRA', owner: 'lead', region: '上海张江 IDC', ip: '10.40.0.10', ver: 'v1.30.4', attrs: { worker_nodes: 24, total_cpu: '1536C' } },
      { code: 'VM-SH-DB-01', name: '上海金融专区数据库宿主机', cls: 'PHYSICAL_HOST', layer: 'infra', env: 'prod', sg: 'SG-INFRA', owner: 'lead', region: '上海金融专区', ip: '10.40.1.88', ver: 'RHEL 9.4', attrs: { bmc_ip: '192.168.100.88', rack: 'B04-U12' } },
      { code: 'FW-SH-VPN-02', name: '上海研发 SSL-VPN 边界网关', cls: 'PHYSICAL_HOST', layer: 'infra', env: 'prod', sg: 'SG-NET', owner: 'agent2', region: '上海张江 IDC', ip: '10.40.9.2', ver: 'FortiOS 7.4', attrs: { max_tunnels: 5000, isp: '电信+联通双线' } },
    ];
    const ciIds = {};
    for (const ci of ciDefs) {
      const r = execute(
        `INSERT INTO cmdb_cis (ci_code, name, class_id, layer, env_tier, lifecycle_status, owner_group_id, owner_user_id, region, ip_address, version, attributes_json, description, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ci.code, ci.name, clsIds[ci.cls], ci.layer, ci.env,
        sgMap.get(ci.sg) || null, uMap.get(ci.owner) || null,
        ci.region, ci.ip, ci.ver, JSON.stringify(ci.attrs), `${ci.name} (${ci.region})`, ts, ts
      );
      ciIds[ci.code] = Number(r.lastInsertRowid);
    }

    // Directed edges: source DEPENDS_ON / HOSTED_ON target (upstream -> downstream)
    const rels = [
      ['SVC-PAYMENT', 'APP-PAY-GW', 'DEPENDS_ON', '支付入口路由'],
      ['SVC-PAYMENT', 'APP-RISK-ENG', 'DEPENDS_ON', '支付前实时风控校验'],
      ['SVC-ORDER', 'APP-ORDER-API', 'DEPENDS_ON', '订单核心交易处理'],
      ['SVC-ORDER', 'APP-PAY-GW', 'DEPENDS_ON', '调用支付通道'],
      ['SVC-ERP', 'APP-ORDER-API', 'DEPENDS_ON', '读取结算订单明细'],
      ['APP-PAY-GW', 'DB-PG-CORE', 'DEPENDS_ON', '交易账务落库'],
      ['APP-PAY-GW', 'CACHE-REDIS-01', 'DEPENDS_ON', '分布式幂等锁与限流'],
      ['APP-ORDER-API', 'DB-PG-CORE', 'DEPENDS_ON', '订单主表读写'],
      ['APP-ORDER-API', 'CACHE-REDIS-01', 'DEPENDS_ON', '库存热点缓存'],
      ['APP-ORDER-API', 'MQ-KAFKA-01', 'CONNECTS_TO', '发布订单结算事件'],
      ['APP-RISK-ENG', 'CACHE-REDIS-01', 'DEPENDS_ON', '实时特征窗口查询'],
      ['APP-RISK-ENG', 'MQ-KAFKA-01', 'CONNECTS_TO', '消费交易行为流'],
      ['APP-PAY-GW', 'K8S-SH-PROD-01', 'HOSTED_ON', '容器化运行'],
      ['APP-ORDER-API', 'K8S-SH-PROD-01', 'HOSTED_ON', '容器化运行'],
      ['APP-RISK-ENG', 'K8S-SH-PROD-01', 'HOSTED_ON', '容器化运行'],
      ['DB-PG-CORE', 'VM-SH-DB-01', 'HOSTED_ON', '金融专区物理承载'],
      ['CACHE-REDIS-01', 'K8S-SH-PROD-01', 'HOSTED_ON', 'StatefulSet 运行'],
      ['MQ-KAFKA-01', 'VM-SH-DB-01', 'HOSTED_ON', '高 IO 宿主机承载'],
    ];
    for (const [src, dst, relType, desc] of rels) {
      if (ciIds[src] && ciIds[dst]) {
        execute(
          'INSERT OR IGNORE INTO cmdb_relations (source_ci_id, target_ci_id, relation_type, description, created_at) VALUES (?, ?, ?, ?, ?)',
          ciIds[src], ciIds[dst], relType, desc, ts
        );
      }
    }

    // Link existing seeded incidents to realistic CMDB CIs
    execute("UPDATE incidents SET ci_id = ? WHERE title LIKE '%ERP%' AND ci_id IS NULL", ciIds['APP-ORDER-API']);
    execute("UPDATE incidents SET ci_id = ? WHERE title LIKE '%VPN%' AND ci_id IS NULL", ciIds['FW-SH-VPN-02']);
  }

  // 8. Visual DAG Workflow Definitions (3 pre-built enterprise workflows)
  const wfCount = Number(queryOne('SELECT COUNT(*) AS cnt FROM wf_definitions')?.cnt || 0);
  if (wfCount === 0) {
    const admin = queryOne("SELECT id, full_name FROM users WHERE username = 'admin'");
    const workflows = [
      {
        wf_key: 'wf.change.normal_cab',
        name: '常规生产变更 CAB 审批与 CMDB 自动回写流',
        module_type: 'change',
        description: '适用于生产核心系统常规变更：风险评估 → 条件分支（高风险走 CAB 会签）→ 实施部署 → Webhook 通知 → 自动回写 CMDB',
        dag: {
          variables: [{ name: 'risk_level', type: 'string', defaultValue: 'high' }],
          nodes: [
            { id: 'n_start', type: 'start', label: '发起变更申请', position: { x: 60, y: 160 }, config: {} },
            { id: 'n_cond', type: 'condition', label: '风险级别判定', position: { x: 260, y: 160 }, config: { expression: "risk_level == 'high' || risk_level == 'critical'" } },
            { id: 'n_cab', type: 'approval', label: 'CAB 委员会审批', position: { x: 490, y: 70 }, config: { approver_type: 'approval_group', support_group_code: 'SG-CAB', mode: 'any' } },
            { id: 'n_lead', type: 'approval', label: '支持组主管快速审批', position: { x: 490, y: 250 }, config: { approver_type: 'support_group_lead', support_group_code: 'SG-INFRA' } },
            { id: 'n_task', type: 'sub_task', label: '执行变更实施窗口', position: { x: 740, y: 160 }, config: { support_group_code: 'SG-INFRA', task_title: '按实施方案执行生产变更与冒烟校验' } },
            { id: 'n_hook', type: 'webhook', label: '推送变更完成飞书群通知', position: { x: 960, y: 160 }, config: { url: 'https://open.feishu.cn/open-apis/bot/v2/hook/demo', method: 'POST', simulate: true } },
            { id: 'n_end', type: 'end', label: '提交 CMDB 并闭环', position: { x: 1180, y: 160 }, config: {} },
          ],
          edges: [
            { id: 'e1', source: 'n_start', target: 'n_cond' },
            { id: 'e2', source: 'n_cond', target: 'n_cab', label: '高/极高风险', condition: 'true' },
            { id: 'e3', source: 'n_cond', target: 'n_lead', label: '中/低风险', condition: 'false' },
            { id: 'e4', source: 'n_cab', target: 'n_task' },
            { id: 'e5', source: 'n_lead', target: 'n_task' },
            { id: 'e6', source: 'n_task', target: 'n_hook' },
            { id: 'e7', source: 'n_hook', target: 'n_end' },
          ],
        },
      },
      {
        wf_key: 'wf.sr.onboarding_parallel',
        name: '新员工入职资源并行开通流',
        module_type: 'service_request',
        description: '直属主管与 IT 主管双级审批通过后，自动并行分派「域账号/邮箱」与「电脑装机」，汇聚后再解锁「VPN 开通」并自动交付',
        dag: {
          variables: [],
          nodes: [
            { id: 'n_start', type: 'start', label: '员工提交入职礼包', position: { x: 40, y: 160 }, config: {} },
            { id: 'n_app1', type: 'approval', label: '直属主管审批', position: { x: 220, y: 160 }, config: { approver_type: 'direct_manager', mode: 'serial' } },
            { id: 'n_app2', type: 'approval', label: 'IT 运维主管复核', position: { x: 410, y: 160 }, config: { approver_type: 'support_group_lead', support_group_code: 'SG-DESK', mode: 'serial' } },
            { id: 'n_split', type: 'parallel_split', label: '并行分发', position: { x: 600, y: 160 }, config: {} },
            { id: 'n_t1', type: 'sub_task', label: '开通域账号与企业邮箱', position: { x: 790, y: 70 }, config: { support_group_code: 'SG-DESK', task_title: '开通域账号与企业邮箱' } },
            { id: 'n_t2', type: 'sub_task', label: '办公电脑备货与标准镜像装机', position: { x: 790, y: 250 }, config: { support_group_code: 'SG-DESK', task_title: '办公电脑备货与标准镜像装机' } },
            { id: 'n_join', type: 'parallel_join', label: '并行汇聚', position: { x: 1000, y: 160 }, config: {} },
            { id: 'n_t3', type: 'sub_task', label: '开通远程 VPN 与研发内网策略', position: { x: 1180, y: 160 }, config: { support_group_code: 'SG-NET', task_title: '开通远程 VPN 与研发内网策略' } },
            { id: 'n_end', type: 'end', label: '交付完成', position: { x: 1380, y: 160 }, config: {} },
          ],
          edges: [
            { id: 'e1', source: 'n_start', target: 'n_app1' },
            { id: 'e1b', source: 'n_app1', target: 'n_app2' },
            { id: 'e2', source: 'n_app2', target: 'n_split' },
            { id: 'e3', source: 'n_split', target: 'n_t1' },
            { id: 'e4', source: 'n_split', target: 'n_t2' },
            { id: 'e5', source: 'n_t1', target: 'n_join' },
            { id: 'e6', source: 'n_t2', target: 'n_join' },
            { id: 'e7', source: 'n_join', target: 'n_t3' },
            { id: 'e8', source: 'n_t3', target: 'n_end' },
          ],
        },
      },
      {
        wf_key: 'wf.sr.standard_approval',
        name: '通用服务请求审批与履约流',
        module_type: 'service_request',
        description: '适用于 VPN 权限、办公电脑申领、软件安装等标准服务请求：主管审批 → 专业支持组履约 → 自动交付通知',
        dag: {
          variables: [],
          nodes: [
            { id: 'n_start', type: 'start', label: '提交服务请求', position: { x: 60, y: 150 }, config: {} },
            { id: 'n_app1', type: 'approval', label: '直属主管审批', position: { x: 270, y: 150 }, config: { approver_type: 'direct_manager', mode: 'serial' } },
            { id: 'n_task', type: 'sub_task', label: '专业支持组办理交付', position: { x: 510, y: 150 }, config: { support_group_code: 'SG-NET', task_title: '按表单要求执行资源开通与验证' } },
            { id: 'n_end', type: 'end', label: '交付闭环', position: { x: 760, y: 150 }, config: {} },
          ],
          edges: [
            { id: 'e1', source: 'n_start', target: 'n_app1' },
            { id: 'e2', source: 'n_app1', target: 'n_task' },
            { id: 'e3', source: 'n_task', target: 'n_end' },
          ],
        },
      },
      {
        wf_key: 'wf.incident.p1_escalation',
        name: 'P1 重大故障 AI 研判与自动升级流',
        module_type: 'incident',
        description: '重大故障触发后自动调用 AI 影响面摘要分析、拉起应急协同通知并分派二线专家任务',
        dag: {
          variables: [],
          nodes: [
            { id: 'n_start', type: 'start', label: 'P1 重大事件触发', position: { x: 60, y: 140 }, config: {} },
            { id: 'n_ai', type: 'ai_agent', label: 'AI 拓扑影响面研判', position: { x: 290, y: 140 }, config: { prompt: '结合关联 CMDB 拓扑生成上游受影响业务摘要与排查建议' } },
            { id: 'n_hook', type: 'webhook', label: '触发应急群告警 Webhook', position: { x: 540, y: 140 }, config: { url: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=demo', method: 'POST', simulate: true } },
            { id: 'n_task', type: 'sub_task', label: '二线专家协同排障', position: { x: 790, y: 140 }, config: { support_group_code: 'SG-APP' } },
            { id: 'n_end', type: 'end', label: '故障恢复复盘', position: { x: 1020, y: 140 }, config: {} },
          ],
          edges: [
            { id: 'e1', source: 'n_start', target: 'n_ai' },
            { id: 'e2', source: 'n_ai', target: 'n_hook' },
            { id: 'e3', source: 'n_hook', target: 'n_task' },
            { id: 'e4', source: 'n_task', target: 'n_end' },
          ],
        },
      },
    ];
    for (const w of workflows) {
      execute(
        `INSERT INTO wf_definitions (wf_key, name, module_type, description, version, status, dag_json, created_by, created_by_name, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, 'published', ?, ?, ?, ?, ?)`,
        w.wf_key, w.name, w.module_type, w.description, JSON.stringify(w.dag),
        admin?.id || 1, admin?.full_name || '张明', ts, ts
      );
    }
  }

  // 9. Change Requests, Staged CMDB Changes & Templates
  const chgCount = Number(queryOne('SELECT COUNT(*) AS cnt FROM change_requests')?.cnt || 0);
  if (chgCount === 0) {
    const qAll = require('./index').queryAll;
    const sgMap = new Map(qAll('SELECT id, code FROM support_groups').map((g) => [g.code, g.id]));
    const uMap = new Map(qAll('SELECT id, username FROM users').map((u) => [u.username, u.id]));
    const ciMap = new Map(qAll('SELECT id, ci_code FROM cmdb_cis').map((c) => [c.ci_code, c.id]));

    const tpls = [
      ['生产数据库小版本安全补丁升级', 'normal', 'high', '【生产变更】核心数据库 {{ci_name}} 安全补丁升级至目标版本', '1. 切换只读流量至备库并完成全量逻辑快照备份；\n2. 滚动升级主库补丁并校验复制槽延迟；\n3. 核心业务回归验证 15 分钟。', '若 5 分钟内主从复制异常或连接池错误率 > 1%，立即触发 VIP 回切原主库快照。'],
      ['应用服务常规镜像发版（蓝绿/滚动）', 'standard', 'low', '【标准发布】{{service_name}} 常规迭代版本上线', '1. 金丝雀发布 10% 流量观察 10 分钟；\n2. 指标正常后分批完成 100% 滚动替换。', '通过 K8s `kubectl rollout undo` 30 秒内回滚至上一稳定镜像。'],
      ['核心网络网关应急限流/线路切换', 'emergency', 'critical', '【紧急变更】{{gateway_name}} 故障线路应急切换', '1. 核对备用线路 BGP/专线健康度；\n2. 下发路由策略切流并监控丢包率。', '恢复原主用出口路由权重并保留抓包现场。'],
    ];
    for (const [name, cat, risk, titleTpl, impl, rb] of tpls) {
      execute(
        `INSERT INTO change_templates (name, category, risk_level, title_template, implementation_plan, rollback_plan, is_public, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        name, cat, risk, titleTpl, impl, rb, uMap.get('admin') || 1, ts
      );
    }

    const start1 = new Date(Date.now() + 2 * 86400000).toISOString();
    const end1 = new Date(Date.now() + 2 * 86400000 + 2 * 3600000).toISOString();
    const chg1No = nextTicketNo('CHG');
    const c1 = execute(
      `INSERT INTO change_requests (change_no, title, description, category, status, risk_level, priority, requester_id, owner_group_id, assignee_id, planned_start, planned_end, implementation_plan, rollback_plan, blast_radius_count, created_at, updated_at)
       VALUES (?, '核心交易 PostgreSQL 主库小版本安全升级 (16.2 → 16.4) 与连接池扩容', '修复 CVE 安全漏洞并将最大连接数由 800 扩容至 1200，缓解月底结算并发阻塞。', 'normal', 'cab_approval', 'high', 'P2', ?, ?, ?, ?, ?, '1. 02:00 完成 WAL 归档快照；\n2. 备库先升级并切换验证；\n3. 原主库升级后回归核心支付与订单交易。', '若主从延迟 > 5s 或交易错误率异常，立即回切旧主库并恢复连接参数。', 5, ?, ?)`,
      chg1No, uMap.get('lead') || 1, sgMap.get('SG-INFRA') || null, uMap.get('lead') || 1, start1, end1, ts, ts
    );
    const chg1Id = Number(c1.lastInsertRowid);
    if (ciMap.get('DB-PG-CORE')) {
      execute(
        `INSERT INTO change_ci_staging (change_id, ci_id, staged_changes_json, applied) VALUES (?, ?, ?, 0)`,
        chg1Id, ciMap.get('DB-PG-CORE'), JSON.stringify({ version: '16.4', memory: '256GB' })
      );
    }
    // Create live CAB approval in shared approvals table so Approval Central shows it too!
    const cabTok = crypto.randomBytes(18).toString('hex');
    execute(
      `INSERT INTO approvals (entity_type, entity_id, step_order, step_name, mode, group_code, approver_id, status, action_token, token_expires_at, created_at)
       VALUES ('change', ?, 1, 'CAB 变更委员会审批', 'any', 'SG-CAB', ?, 'pending', ?, ?, ?)`,
      chg1Id, uMap.get('admin') || 1, cabTok, new Date(Date.now() + 7 * 86400000).toISOString(), ts
    );

    const chg2No = nextTicketNo('CHG');
    const c2 = execute(
      `INSERT INTO change_requests (change_no, title, description, category, status, risk_level, priority, requester_id, owner_group_id, assignee_id, planned_start, planned_end, implementation_plan, rollback_plan, blast_radius_count, created_at, updated_at)
       VALUES (?, '支付网关集群镜像滚动发布 (v2.14.0 → v2.14.2)', '优化渠道超时重试策略并补齐 Prometheus 指标采集。', 'standard', 'scheduled', 'low', 'P3', ?, ?, ?, ?, ?, '通过 K8s 蓝绿发布先切 10% 灰度流量，观察 15 分钟无异常后全量发布。', 'kubectl rollout undo 回滚至 v2.14.0。', 2, ?, ?)`,
      chg2No, uMap.get('agent3') || 1, sgMap.get('SG-APP') || null, uMap.get('agent3') || 1, start1, end1, ts, ts
    );
    if (ciMap.get('APP-PAY-GW')) {
      execute(
        `INSERT INTO change_ci_staging (change_id, ci_id, staged_changes_json, applied) VALUES (?, ?, ?, 0)`,
        Number(c2.lastInsertRowid), ciMap.get('APP-PAY-GW'), JSON.stringify({ version: '2.14.2' })
      );
    }

    const chg3No = nextTicketNo('CHG');
    const c3 = execute(
      `INSERT INTO change_requests (change_no, title, description, category, status, risk_level, priority, requester_id, owner_group_id, assignee_id, planned_start, planned_end, implementation_plan, rollback_plan, blast_radius_count, created_at, updated_at)
       VALUES (?, '上海研发 SSL-VPN 网关备用联通链路应急切流', '针对电信出口丢包导致的 IKE 掉线，紧急将 60% 隧道流量切至联通备用线路。', 'emergency', 'implementing', 'high', 'P1', ?, ?, ?, ?, ?, '1. 检查联通链路延迟 < 12ms；\n2. 调整策略路由权重 40/60 并观察隧道稳定度。', '恢复原默认路由策略。', 1, ?, ?)`,
      chg3No, uMap.get('agent2') || 1, sgMap.get('SG-NET') || null, uMap.get('agent2') || 1, ts, end1, ts, ts
    );
    if (ciMap.get('FW-SH-VPN-02')) {
      execute(
        `INSERT INTO change_ci_staging (change_id, ci_id, staged_changes_json, applied) VALUES (?, ?, ?, 0)`,
        Number(c3.lastInsertRowid), ciMap.get('FW-SH-VPN-02'), JSON.stringify({ version: 'FortiOS 7.4.3' })
      );
    }
  }

  // 10. Enterprise Governance Seeds: Directory Sync, Scheduled Announcements, Settings, Field Audits
  const dirCount = Number(queryOne('SELECT COUNT(*) AS cnt FROM directory_sync_configs')?.cnt || 0);
  if (dirCount === 0) {
    execute(
      `INSERT INTO directory_sync_configs (provider, name, endpoint_url, base_dn, bind_dn, sync_filter, cron_expr, enabled, last_sync_summary, updated_at)
       VALUES ('ad', '企业 Active Directory (LDAPS)', 'ldaps://ad.corp.local:636', 'DC=corp,DC=local', 'CN=itsm-sync,OU=ServiceAccounts,DC=corp,DC=local', '(&(objectClass=user)(!(userAccountControl:1.2.840.113556.1.4.803:=2)))', '0 */4 * * *', 0, '尚未执行首次同步（可点击测试同步预览）', ?)`,
      ts
    );
  }

  const annCount = Number(queryOne('SELECT COUNT(*) AS cnt FROM portal_announcements')?.cnt || 0);
  if (annCount === 0) {
    const startWindow = new Date(Date.now() - 86400000).toISOString();
    const endWindow = new Date(Date.now() + 14 * 86400000).toISOString();
    execute(
      `INSERT INTO portal_announcements (title, content, level, start_at, end_at, is_pinned, is_active, created_by, created_by_name, created_at)
       VALUES ('本周六 02:00-04:00 核心 VPN 网关例行升级通知', '升级窗口期间远程 VPN 可能短时中断约 5 分钟，升级完成后自动重连，无需重复报修。', 'warning', ?, ?, 1, 1, 1, '张明', ?),
              ('2026 办公电脑以旧换新通道已全面开放', '入职或设备领用满 3 年的同事，可在门户专题页一键校验资格并在线申领新款 MacBook Pro / ThinkPad。', 'info', ?, ?, 0, 1, 1, '张明', ?)`,
      startWindow, endWindow, ts,
      startWindow, endWindow, ts
    );
  }

  const piiSetting = queryOne("SELECT setting_key FROM system_settings WHERE setting_key = 'ai.pii_redaction'");
  if (!piiSetting) {
    execute(
      `INSERT INTO system_settings (setting_key, value_json, updated_at) VALUES
       ('ai.pii_redaction', '{"enabled":true,"maskPhone":true,"maskEmail":true,"maskIdCard":true,"maskSecret":true}', ?),
       ('platform.license', '{"edition":"Enterprise Edition","licensedTo":"内部自研平台团队","maxAgents":200,"maxCis":50000,"expiresAt":"2027-12-31","modules":["Incident","ServiceRequest","Approval","CMDB","WorkflowDAG","Change","AISandbox"]}', ?)`,
      ts, ts
    );
  }

  // 11. Backfill CMDB Class Dynamic Field Schemas (for existing and fresh DBs)
  const defaultClassSchemas = {
    CI_ROOT: [
      { key: 'owner_dept', label: '资产归属部门', type: 'text', required: false, placeholder: '如：金融事业部 / 研发中心' },
    ],
    BUSINESS_SERVICE: [
      { key: 'tier', label: '业务等级', type: 'select', required: true, options: ['Tier-0', 'Tier-1', 'Tier-2'] },
      { key: 'rto', label: 'RTO 恢复目标', type: 'text', required: false, placeholder: '如 15m' },
    ],
    APP_SERVICE: [
      { key: 'runtime', label: '运行环境', type: 'select', required: false, options: ['Go 1.24', 'Java 21', 'Node.js 22', 'Python 3.12'] },
      { key: 'replicas', label: '实例副本数', type: 'number', required: false, placeholder: '如 4' },
      { key: 'port', label: '服务端口', type: 'number', required: false, placeholder: '如 8080' },
    ],
    DATABASE: [
      { key: 'cpu', label: 'CPU 规格', type: 'text', required: false, placeholder: '如 32C' },
      { key: 'memory', label: '内存容量', type: 'text', required: false, placeholder: '如 128GB' },
      { key: 'storage', label: '存储容量', type: 'text', required: false, placeholder: '如 4TB NVMe' },
      { key: 'ha_mode', label: '高可用模式', type: 'select', required: false, options: ['主从同步', 'MGR 集群', '单节点'] },
    ],
    CACHE_MQ: [
      { key: 'nodes', label: '节点数量', type: 'number', required: false, placeholder: '如 6' },
      { key: 'memory', label: '内存配额', type: 'text', required: false, placeholder: '如 64GB' },
    ],
    K8S_CLUSTER: [
      { key: 'worker_nodes', label: 'Worker 节点数', type: 'number', required: false, placeholder: '如 24' },
      { key: 'total_cpu', label: '总算力 (CPU)', type: 'text', required: false, placeholder: '如 1536C' },
    ],
    PHYSICAL_HOST: [
      { key: 'bmc_ip', label: '带外 BMC IP', type: 'text', required: false, placeholder: '192.168.100.x' },
      { key: 'rack', label: '机柜 U 位', type: 'text', required: false, placeholder: '如 B04-U12' },
    ],
    WORKSTATION: [
      { key: 'model', label: '设备型号', type: 'text', required: false, placeholder: '如 ThinkPad X1 Carbon' },
      { key: 'sn', label: '设备序列号 (SN)', type: 'text', required: false },
    ],
  };
  for (const [code, schemaFields] of Object.entries(defaultClassSchemas)) {
    execute(
      "UPDATE cmdb_classes SET schema_json = ? WHERE code = ? AND (schema_json IS NULL OR schema_json = '' OR schema_json = '[]')",
      JSON.stringify(schemaFields),
      code
    );
  }

  // 12. Ensure standard SR DAG workflows exist and bind Service Offerings to DAG Workflow Engine
  const adminU = queryOne("SELECT id, full_name FROM users WHERE username = 'admin'");
  const stdWf = queryOne("SELECT id FROM wf_definitions WHERE wf_key = 'wf.sr.standard_approval'");
  if (!stdWf) {
    const stdDag = {
      variables: [],
      nodes: [
        { id: 'n_start', type: 'start', label: '提交服务请求', position: { x: 60, y: 150 }, config: {} },
        { id: 'n_app1', type: 'approval', label: '直属主管审批', position: { x: 270, y: 150 }, config: { approver_type: 'direct_manager', mode: 'serial' } },
        { id: 'n_task', type: 'sub_task', label: '专业支持组办理交付', position: { x: 510, y: 150 }, config: { support_group_code: 'SG-NET', task_title: '按表单要求执行资源开通与验证' } },
        { id: 'n_end', type: 'end', label: '交付闭环', position: { x: 760, y: 150 }, config: {} },
      ],
      edges: [
        { id: 'e1', source: 'n_start', target: 'n_app1' },
        { id: 'e2', source: 'n_app1', target: 'n_task' },
        { id: 'e3', source: 'n_task', target: 'n_end' },
      ],
    };
    execute(
      `INSERT INTO wf_definitions (wf_key, name, module_type, description, version, status, dag_json, created_by, created_by_name, created_at, updated_at)
       VALUES ('wf.sr.standard_approval', '通用服务请求审批与履约流', 'service_request', '适用于 VPN 权限、办公电脑申领、软件安装等标准服务请求：主管审批 → 专业支持组履约 → 自动交付通知', 1, 'published', ?, ?, ?, ?, ?)`,
      JSON.stringify(stdDag), adminU?.id || 1, adminU?.full_name || '张明', ts, ts
    );
  }
  const onbWf = queryOne("SELECT id, dag_json FROM wf_definitions WHERE wf_key = 'wf.sr.onboarding_parallel'");
  if (onbWf && !String(onbWf.dag_json || '').includes('n_app2')) {
    const upgradedOnb = {
      variables: [],
      nodes: [
        { id: 'n_start', type: 'start', label: '员工提交入职礼包', position: { x: 40, y: 160 }, config: {} },
        { id: 'n_app1', type: 'approval', label: '直属主管审批', position: { x: 220, y: 160 }, config: { approver_type: 'direct_manager', mode: 'serial' } },
        { id: 'n_app2', type: 'approval', label: 'IT 运维主管复核', position: { x: 410, y: 160 }, config: { approver_type: 'support_group_lead', support_group_code: 'SG-DESK', mode: 'serial' } },
        { id: 'n_split', type: 'parallel_split', label: '并行分发', position: { x: 600, y: 160 }, config: {} },
        { id: 'n_t1', type: 'sub_task', label: '开通域账号与企业邮箱', position: { x: 790, y: 70 }, config: { support_group_code: 'SG-DESK', task_title: '开通域账号与企业邮箱' } },
        { id: 'n_t2', type: 'sub_task', label: '办公电脑备货与标准镜像装机', position: { x: 790, y: 250 }, config: { support_group_code: 'SG-DESK', task_title: '办公电脑备货与标准镜像装机' } },
        { id: 'n_join', type: 'parallel_join', label: '并行汇聚', position: { x: 1000, y: 160 }, config: {} },
        { id: 'n_t3', type: 'sub_task', label: '开通远程 VPN 与研发内网策略', position: { x: 1180, y: 160 }, config: { support_group_code: 'SG-NET', task_title: '开通远程 VPN 与研发内网策略' } },
        { id: 'n_end', type: 'end', label: '交付完成', position: { x: 1380, y: 160 }, config: {} },
      ],
      edges: [
        { id: 'e1', source: 'n_start', target: 'n_app1' },
        { id: 'e1b', source: 'n_app1', target: 'n_app2' },
        { id: 'e2', source: 'n_app2', target: 'n_split' },
        { id: 'e3', source: 'n_split', target: 'n_t1' },
        { id: 'e4', source: 'n_split', target: 'n_t2' },
        { id: 'e5', source: 'n_t1', target: 'n_join' },
        { id: 'e6', source: 'n_t2', target: 'n_join' },
        { id: 'e7', source: 'n_join', target: 'n_t3' },
        { id: 'e8', source: 'n_t3', target: 'n_end' },
      ],
    };
    execute('UPDATE wf_definitions SET dag_json = ?, updated_at = ? WHERE id = ?', JSON.stringify(upgradedOnb), ts, onbWf.id);
  }

  const wfOnbId = queryOne("SELECT id FROM wf_definitions WHERE wf_key = 'wf.sr.onboarding_parallel'")?.id;
  const wfStdId = queryOne("SELECT id FROM wf_definitions WHERE wf_key = 'wf.sr.standard_approval'")?.id;
  if (wfOnbId) {
    execute("UPDATE service_offerings SET workflow_definition_id = ? WHERE code = 'SR-ONBOARD' AND workflow_definition_id IS NULL", wfOnbId);
  }
  if (wfStdId) {
    execute("UPDATE service_offerings SET workflow_definition_id = ? WHERE code IN ('SR-VPN', 'SR-LAPTOP', 'SR-SOFTWARE') AND workflow_definition_id IS NULL", wfStdId);
  }
}

function seedIfEmpty() {
  initSchema();
  const existing = queryOne('SELECT COUNT(*) AS cnt FROM users');
  if (existing && Number(existing.cnt) > 0) {
    ensureGovernanceSeeds();
    return false;
  }

  const now = new Date();
  const ts = now.toISOString();
  const pwdHash = bcrypt.hashSync('123456', 10);

  // 1. Departments
  const deptDefs = [
    ['DEPT-IT', 'IT 运维与数字化部'],
    ['DEPT-RD', '研发中心'],
    ['DEPT-FIN', '财务部'],
    ['DEPT-HR', '人力资源部'],
    ['DEPT-SALES', '市场销售部'],
  ];
  const deptIds = {};
  for (const [code, name] of deptDefs) {
    const r = execute(
      'INSERT INTO departments (code, name, created_at) VALUES (?, ?, ?)',
      code,
      name,
      ts
    );
    deptIds[code] = Number(r.lastInsertRowid);
  }

  // 2. Roles (5 standard ITIL roles + pluggable data_scope)
  const roleDefs = [
    {
      code: 'admin',
      name: '系统管理员',
      description: '拥有平台全部业务、后台管理与 AI 沙盒配置发布权限',
      data_scope: 'all',
      permissions: [
        'console:access', 'portal:access',
        'incident:read', 'incident:create', 'incident:update', 'incident:assign', 'incident:resolve', 'incident:close',
        'request:read', 'request:create', 'request:update', 'request:approve', 'request:fulfill',
        'task:read', 'task:update', 'task:create',
        'report:read', 'admin:manage', 'ai_studio:manage',
      ],
    },
    {
      code: 'group_lead',
      name: '支持组主管',
      description: '管理团队工单队列、分派升级、查看报表与审批',
      data_scope: 'all',
      permissions: [
        'console:access', 'portal:access',
        'incident:read', 'incident:create', 'incident:update', 'incident:assign', 'incident:resolve', 'incident:close',
        'request:read', 'request:create', 'request:update', 'request:approve', 'request:fulfill',
        'task:read', 'task:update', 'task:create',
        'report:read',
      ],
    },
    {
      code: 'engineer',
      name: '二线运维工程师',
      description: '处理分派的事件、服务请求与履行任务',
      data_scope: 'all',
      permissions: [
        'console:access', 'portal:access',
        'incident:read', 'incident:create', 'incident:update', 'incident:assign', 'incident:resolve',
        'request:read', 'request:create', 'request:update', 'request:fulfill',
        'task:read', 'task:update', 'task:create',
        'report:read',
      ],
    },
    {
      code: 'service_desk',
      name: '一线服务台坐席',
      description: '受理报障、分类分派、一线解决与客户沟通',
      data_scope: 'all',
      permissions: [
        'console:access', 'portal:access',
        'incident:read', 'incident:create', 'incident:update', 'incident:assign', 'incident:resolve', 'incident:close',
        'request:read', 'request:create', 'request:update', 'request:fulfill',
        'task:read', 'task:update',
      ],
    },
    {
      code: 'employee',
      name: '普通员工',
      description: '通过 DWP 自助门户提报故障、申请服务、查看本人进度与审批下属请求',
      data_scope: 'self',
      permissions: ['portal:access', 'incident:create', 'request:create', 'request:approve'],
    },
  ];
  const roleIds = {};
  for (const r of roleDefs) {
    const res = execute(
      'INSERT INTO roles (code, name, description, permissions_json, data_scope, is_system, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)',
      r.code,
      r.name,
      r.description,
      JSON.stringify(r.permissions),
      r.data_scope,
      ts
    );
    roleIds[r.code] = Number(res.lastInsertRowid);
  }

  // 3. Users
  const userDefs = [
    { username: 'admin', full_name: '张明', email: 'zhangming@corp.local', phone: '13800138001', color: '#2563eb', dept: 'DEPT-IT', role: 'admin', title: 'IT 平台架构师' },
    { username: 'lead', full_name: '李敏', email: 'limin@corp.local', phone: '13800138002', color: '#4f46e5', dept: 'DEPT-IT', role: 'group_lead', title: 'IT 运维主管' },
    { username: 'agent1', full_name: '王磊', email: 'wanglei@corp.local', phone: '13800138003', color: '#0891b2', dept: 'DEPT-IT', role: 'service_desk', title: '一线服务台工程师' },
    { username: 'agent2', full_name: '陈涛', email: 'chentao@corp.local', phone: '13800138004', color: '#0d9488', dept: 'DEPT-IT', role: 'engineer', title: '高级网络运维工程师' },
    { username: 'agent3', full_name: '赵阳', email: 'zhaoyang@corp.local', phone: '13800138005', color: '#7c3aed', dept: 'DEPT-IT', role: 'engineer', title: '业务应用支持工程师' },
    { username: 'manager', full_name: '周建国', email: 'zhoujg@corp.local', phone: '13800138006', color: '#d97706', dept: 'DEPT-RD', role: 'employee', title: '研发中心总监' },
    { username: 'emp1', full_name: '林小雨', email: 'linxy@corp.local', phone: '13800138007', color: '#e11d48', dept: 'DEPT-RD', role: 'employee', title: '高级研发工程师' },
    { username: 'emp2', full_name: '孙浩', email: 'sunhao@corp.local', phone: '13800138008', color: '#059669', dept: 'DEPT-FIN', role: 'employee', title: '财务分析专员' },
  ];
  const userIds = {};
  for (const u of userDefs) {
    const res = execute(
      `INSERT INTO users (username, password_hash, full_name, email, phone, avatar_color, department_id, role_id, job_title, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
      u.username, pwdHash, u.full_name, u.email, u.phone, u.color, deptIds[u.dept], roleIds[u.role], u.title, ts, ts
    );
    userIds[u.username] = Number(res.lastInsertRowid);
  }
  // Wire manager reporting lines
  execute('UPDATE users SET manager_id = ? WHERE id IN (?, ?)', userIds.manager, userIds.emp1, userIds.emp2);
  execute('UPDATE users SET manager_id = ? WHERE id IN (?, ?, ?)', userIds.lead, userIds.agent1, userIds.agent2, userIds.agent3);
  execute('UPDATE departments SET manager_user_id = ? WHERE id = ?', userIds.lead, deptIds['DEPT-IT']);
  execute('UPDATE departments SET manager_user_id = ? WHERE id = ?', userIds.manager, deptIds['DEPT-RD']);

  // 4. Support Groups & Members
  const sgDefs = [
    ['SG-DESK', '一线服务台', '负责日常报障受理、桌面终端及账号密码一线支持', userIds.lead, 'servicedesk@corp.local', [userIds.lead, userIds.agent1, userIds.admin]],
    ['SG-NET', '网络与安全运维组', '负责 VPN、办公网络、防火墙与远程接入运维', userIds.agent2, 'netops@corp.local', [userIds.agent2, userIds.lead]],
    ['SG-APP', '业务应用支持组', '负责 ERP、OA、CRM 与企业邮箱等核心应用运维', userIds.agent3, 'appops@corp.local', [userIds.agent3, userIds.admin]],
    ['SG-INFRA', '基础架构与数据库组', '负责服务器、虚拟化、云平台与数据库高可用', userIds.admin, 'infra@corp.local', [userIds.admin, userIds.agent2]],
  ];
  const sgIds = {};
  for (const [code, name, desc, leadId, email, members] of sgDefs) {
    const r = execute(
      'INSERT INTO support_groups (code, name, description, lead_user_id, email, is_active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)',
      code, name, desc, leadId, email, ts
    );
    const gid = Number(r.lastInsertRowid);
    sgIds[code] = gid;
    for (const uid of members) {
      execute(
        'INSERT OR IGNORE INTO support_group_members (support_group_id, user_id, is_lead) VALUES (?, ?, ?)',
        gid, uid, uid === leadId ? 1 : 0
      );
    }
  }

  // 5. Incident Categories (2-level)
  const catRoots = [
    ['NET', '网络与接入', 'SG-NET'],
    ['APP', '业务应用系统', 'SG-APP'],
    ['DESK', '办公终端与账号', 'SG-DESK'],
    ['INFRA', '服务器与数据库', 'SG-INFRA'],
  ];
  const catIds = {};
  let sortIdx = 1;
  for (const [code, name, sgCode] of catRoots) {
    const r = execute(
      'INSERT INTO categories (type, code, name, parent_id, default_support_group_id, sort_order) VALUES (?, ?, ?, NULL, ?, ?)',
      'incident', code, name, sgIds[sgCode], sortIdx++
    );
    catIds[code] = Number(r.lastInsertRowid);
  }
  const catChildren = [
    ['NET-VPN', 'VPN 远程接入故障', 'NET', 'SG-NET'],
    ['NET-WIFI', '办公区无线/有线断网', 'NET', 'SG-NET'],
    ['APP-ERP', 'ERP 系统异常/报错', 'APP', 'SG-APP'],
    ['APP-OA', 'OA 审批与流程异常', 'APP', 'SG-APP'],
    ['APP-MAIL', '企业邮箱收发异常', 'APP', 'SG-APP'],
    ['DESK-PC', '电脑蓝屏/外设/打印故障', 'DESK', 'SG-DESK'],
    ['DESK-ACC', '账号锁定/密码重置', 'DESK', 'SG-DESK'],
    ['INFRA-DB', '数据库慢查询/连接超时', 'INFRA', 'SG-INFRA'],
    ['INFRA-SRV', '核心服务器宕机/告警', 'INFRA', 'SG-INFRA'],
  ];
  for (const [code, name, parentCode, sgCode] of catChildren) {
    const r = execute(
      'INSERT INTO categories (type, code, name, parent_id, default_support_group_id, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
      'incident', code, name, catIds[parentCode], sgIds[sgCode], sortIdx++
    );
    catIds[code] = Number(r.lastInsertRowid);
  }

  // 6. SLA Policies
  const slaDefs = [
    ['P1 重大事件 SLA (7×24)', 'incident', 'P1', 15, 240, '7x24', 75],
    ['P2 高优先级事件 SLA (5×8)', 'incident', 'P2', 30, 480, '5x8', 80],
    ['P3 中优先级事件 SLA (5×8)', 'incident', 'P3', 120, 1440, '5x8', 80],
    ['P4 低优先级事件 SLA (5×8)', 'incident', 'P4', 240, 2880, '5x8', 85],
    ['标准服务请求交付 SLA (5×8)', 'request', 'P3', 120, 1440, '5x8', 80],
  ];
  const slaIds = {};
  for (const [name, targetType, priority, respMin, resMin, cal, warnPct] of slaDefs) {
    const r = execute(
      `INSERT INTO sla_policies (name, target_type, priority, response_minutes, resolution_minutes, calendar_type, warning_threshold_pct, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      name, targetType, priority, respMin, resMin, cal, warnPct, ts
    );
    slaIds[`${targetType}:${priority}`] = Number(r.lastInsertRowid);
  }

  // 7. Service Catalog Categories & Offerings
  const catalogCats = [
    ['CAT-ONBOARD', '入职与综合礼包', 'Sparkles', '新员工入职、转岗等一站式 IT 资源包', 1],
    ['CAT-ACCESS', '账号与系统权限', 'KeyRound', 'VPN、ERP、Git、数据库等业务权限申请', 2],
    ['CAT-HARDWARE', '办公设备与软件', 'Laptop', '笔记本电脑、显示器、商业软件授权申领', 3],
    ['CAT-COLLAB', '协同与邮箱服务', 'Mail', '企业邮箱、公共邮件组、会议室与飞书服务', 4],
  ];
  const scCatIds = {};
  for (const [code, name, icon, desc, order] of catalogCats) {
    const r = execute(
      'INSERT INTO service_catalog_categories (code, name, icon, description, sort_order) VALUES (?, ?, ?, ?, ?)',
      code, name, icon, desc, order
    );
    scCatIds[code] = Number(r.lastInsertRowid);
  }

  const offerings = [
    {
      cat: 'CAT-ONBOARD',
      code: 'SR-ONBOARD',
      name: '新员工入职 IT 资源礼包',
      short_desc: '一站式开通域账号、企业邮箱、VPN 与办公电脑领用',
      description: '适用于新员工入职前 3 个工作日由部门或 HR 发起。审批通过后将自动并行派发账号开通与电脑备货任务，并串行开通 VPN 权限。',
      icon: 'UserPlus',
      hours: 24,
      sg: 'SG-DESK',
      featured: 1,
      form: [
        { key: 'employee_name', label: '新员工姓名', type: 'text', required: true, placeholder: '请输入新员工真实姓名' },
        { key: 'start_date', label: '入职日期', type: 'date', required: true },
        { key: 'work_location', label: '办公地点', type: 'select', required: true, options: ['北京总部', '上海研发中心', '深圳办事处', '远程办公'] },
        { key: 'laptop_spec', label: '电脑配置规格', type: 'select', required: true, options: ['研发高配 (32G/1T MacBook Pro)', '标准办公本 (16G/512G ThinkPad)', '轻薄商务本 (16G/512G MacBook Air)'] },
        { key: 'need_vpn', label: '是否需要开通远程 VPN', type: 'select', required: true, options: ['需要', '暂不需要'] },
        { key: 'extra_notes', label: '特殊软件或权限备注', type: 'textarea', required: false, placeholder: '如需要 JetBrains、ERP 角色等请注明' },
      ],
      approval: [
        { step_order: 1, step_name: '直属主管审批', approver_type: 'direct_manager', mode: 'serial' },
        { step_order: 2, step_name: 'IT 运维主管复核', approver_type: 'specific_user', approver_user_id: userIds.lead, mode: 'serial' },
      ],
      fulfillment: [
        { seq_order: 1, execution_mode: 'parallel', title: '开通域账号与企业邮箱', support_group_code: 'SG-DESK', description: '按入职姓名规则创建 AD 账号及企业邮箱，初始化密码。' },
        { seq_order: 1, execution_mode: 'parallel', title: '办公电脑备货与标准镜像装机', support_group_code: 'SG-DESK', description: '按申请配置规格领用设备并预装办公安全套件。' },
        { seq_order: 2, execution_mode: 'serial', title: '开通远程 VPN 与研发内网策略', support_group_code: 'SG-NET', description: '待域账号就绪后绑定 SSL-VPN 策略与 MFA。' },
      ],
    },
    {
      cat: 'CAT-ACCESS',
      code: 'SR-VPN',
      name: '远程 VPN 访问权限申请',
      short_desc: '居家办公或出差期间安全接入公司内网',
      description: '审批通过后由网络与安全运维组配置 SSL-VPN 账号与动态令牌（MFA），通常 4 小时内完成交付。',
      icon: 'ShieldCheck',
      hours: 8,
      sg: 'SG-NET',
      featured: 1,
      form: [
        { key: 'access_scope', label: '需访问的内网区域', type: 'select', required: true, options: ['通用办公网 (OA/邮箱/Wiki)', '研发测试环境 (Git/K8s-Dev)', '生产运维堡垒机 (需额外安全审计)'] },
        { key: 'duration', label: '权限有效期', type: 'select', required: true, options: ['7 天（短期出差）', '30 天', '长期有效（按年度复审）'] },
        { key: 'reason', label: '业务申请理由', type: 'textarea', required: true, placeholder: '请简述远程接入的业务场景' },
      ],
      approval: [
        { step_order: 1, step_name: '直属主管审批', approver_type: 'direct_manager', mode: 'serial' },
      ],
      fulfillment: [
        { seq_order: 1, execution_mode: 'serial', title: '配置 SSL-VPN 策略并下发 MFA 引导', support_group_code: 'SG-NET', description: '在防火墙开通对应策略组并发送接入指南。' },
      ],
    },
    {
      cat: 'CAT-ACCESS',
      code: 'SR-ERP-ACCESS',
      name: 'ERP / 核心业务系统权限开通',
      short_desc: '申请 ERP、财务、供应链或 CRM 系统业务角色',
      description: '涉及核心业务数据权限，需经直属主管与业务应用支持组双级审批，确保符合最小权限原则。',
      icon: 'Database',
      hours: 16,
      sg: 'SG-APP',
      featured: 1,
      form: [
        { key: 'system_name', label: '目标业务系统', type: 'select', required: true, options: ['SAP / ERP 核心系统', 'CRM 客户管理', 'BI 数据分析平台', '财务费控系统'] },
        { key: 'role_name', label: '申请角色/权限级别', type: 'select', required: true, options: ['只读查询', '业务经办/录入', '部门审批角色', '模块管理员'] },
        { key: 'business_justification', label: '权限申请依据', type: 'textarea', required: true, placeholder: '说明岗位职责与需要的具体菜单模块' },
      ],
      approval: [
        { step_order: 1, step_name: '直属主管审批', approver_type: 'direct_manager', mode: 'serial' },
        { step_order: 2, step_name: '应用负责人合规审批', approver_type: 'support_group_lead', support_group_code: 'SG-APP', mode: 'serial' },
      ],
      fulfillment: [
        { seq_order: 1, execution_mode: 'serial', title: '在目标系统分配业务角色与数据范围', support_group_code: 'SG-APP', description: '核对 SOD 互斥规则后授予角色权限。' },
        { seq_order: 2, execution_mode: 'serial', title: '通知申请人登录验证', support_group_code: 'SG-APP', description: '确认权限生效且无报错。' },
      ],
    },
    {
      cat: 'CAT-HARDWARE',
      code: 'SR-LAPTOP',
      name: '办公电脑申领 / 以旧换新',
      short_desc: '新设备领用、满三年换新或内存硬盘升级',
      description: '支持按岗位标准申领办公设备。审批通过后先进行库存/采购核验，再由一线服务台完成装机和数据迁移。',
      icon: 'Laptop',
      hours: 48,
      sg: 'SG-DESK',
      featured: 1,
      form: [
        { key: 'apply_type', label: '申请类型', type: 'select', required: true, options: ['新设备申领', '满三年以旧换新', '故障报废更换', '内存/配件升级'] },
        { key: 'model_pref', label: '设备型号偏好', type: 'select', required: true, options: ['MacBook Pro 14 (M4 / 32G)', 'ThinkPad X1 Carbon (32G)', 'ThinkPad T14 (16G)'] },
        { key: 'old_asset_no', label: '现有设备资产编号（换新必填）', type: 'text', required: false, placeholder: '例如 NB-2022-0192' },
        { key: 'reason', label: '申请说明', type: 'textarea', required: true },
      ],
      approval: [
        { step_order: 1, step_name: '直属主管审批', approver_type: 'direct_manager', mode: 'serial' },
      ],
      fulfillment: [
        { seq_order: 1, execution_mode: 'serial', title: '核验库存与资产出库登记', support_group_code: 'SG-DESK', description: '登记资产标签并锁定库存设备。' },
        { seq_order: 2, execution_mode: 'serial', title: '装机配置与现场交付签收', support_group_code: 'SG-DESK', description: '完成系统初始化、数据迁移并由申请人签收。' },
      ],
    },
    {
      cat: 'CAT-HARDWARE',
      code: 'SR-SOFTWARE',
      name: '商业正版软件授权安装',
      short_desc: 'JetBrains、Visio、Adobe、Navicat 等正版软件许可',
      description: '公司已采购企业批量许可，审批通过后远程协助安装并激活。',
      icon: 'Package',
      hours: 8,
      sg: 'SG-DESK',
      featured: 0,
      form: [
        { key: 'software_name', label: '软件名称', type: 'select', required: true, options: ['JetBrains All Products Pack', 'Microsoft Visio / Project', 'Adobe Creative Cloud', 'Navicat Premium', '其他正版软件'] },
        { key: 'os_type', label: '操作系统', type: 'select', required: true, options: ['Windows 11', 'macOS'] },
        { key: 'reason', label: '使用说明', type: 'textarea', required: true },
      ],
      approval: [
        { step_order: 1, step_name: '直属主管审批', approver_type: 'direct_manager', mode: 'serial' },
      ],
      fulfillment: [],
    },
    {
      cat: 'CAT-COLLAB',
      code: 'SR-MAILGROUP',
      name: '公共邮箱 / 邮件群组创建',
      short_desc: '部门或项目组公共收件箱及邮件分发列表',
      description: '免审批快速服务，提交后由应用支持组 4 小时内直接创建。',
      icon: 'Mail',
      hours: 4,
      sg: 'SG-APP',
      featured: 0,
      form: [
        { key: 'group_name', label: '群组名称', type: 'text', required: true, placeholder: '如：产品发布通知组' },
        { key: 'email_prefix', label: '期望邮箱前缀', type: 'text', required: true, placeholder: '如：release-notify' },
        { key: 'members', label: '初始成员名单', type: 'textarea', required: true, placeholder: '请列出成员姓名或邮箱，逗号分隔' },
      ],
      approval: [],
      fulfillment: [],
    },
  ];
  const offeringIds = {};
  for (let i = 0; i < offerings.length; i++) {
    const o = offerings[i];
    const r = execute(
      `INSERT INTO service_offerings (
        catalog_category_id, code, name, short_desc, description, icon,
        estimated_delivery_hours, default_support_group_id, sla_policy_id,
        form_schema_json, approval_flow_json, fulfillment_template_json,
        is_featured, is_active, sort_order, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      scCatIds[o.cat], o.code, o.name, o.short_desc, o.description, o.icon,
      o.hours, sgIds[o.sg], slaIds['request:P3'],
      JSON.stringify(o.form), JSON.stringify(o.approval), JSON.stringify(o.fulfillment),
      o.featured, i + 1, ts, ts
    );
    offeringIds[o.code] = Number(r.lastInsertRowid);
  }

  // 8. Seed Realistic Incidents (7)
  const incDefs = [
    {
      title: '[核心] 生产 ERP 订单结算接口大面积 504 超时',
      description: '财务与销售多个部门反馈自 14:10 起提交订单结算持续报 504 Gateway Timeout，影响月底结账进度。',
      status: 'in_progress', impact: 'high', urgency: 'high', priority: 'P1', is_major: 1,
      cat: 'APP-ERP', requester: 'emp2', sg: 'SG-APP', assignee: 'agent3', source: 'portal',
      createdAgoMin: 190, respDueOffsetMin: -175, resDueOffsetMin: 50, firstRespAgoMin: 182,
      slaRespBreached: 0, slaResBreached: 0,
      custom: { affected_system: 'ERP 核心系统', affected_users_count: '多个部门 (20-100人)', ci_asset_tag: 'ERP-PROD-APP-01' },
      logs: [
        { type: 'system_event', pub: 1, author: null, name: '系统', content: '事件已创建，自动匹配 P1 重大事件 SLA（7×24），已按分类自动分派至「业务应用支持组」。' },
        { type: 'internal_note', pub: 0, author: 'agent3', name: '赵阳', content: '排查 APM 链路发现 Oracle 结算表锁等待飙升，正在联系基础架构组联合定位阻塞会话。' },
        { type: 'public_comment', pub: 1, author: 'agent3', name: '赵阳', content: '已定位到 ERP 结算模块数据库连接池阻塞问题，技术团队正在紧急清理阻塞并扩容连接池，预计 30 分钟内恢复。' },
      ],
    },
    {
      title: '上海研发中心 SSL-VPN 拨号频繁掉线（已超期）',
      description: '多名远程办公研发同学反馈连接上海网关 VPN 每隔 10 分钟自动断开重连，严重影响 Git 拉取与测试环境访问。',
      status: 'assigned', impact: 'high', urgency: 'medium', priority: 'P2', is_major: 0,
      cat: 'NET-VPN', requester: 'emp1', sg: 'SG-NET', assignee: 'agent2', source: 'portal',
      createdAgoMin: 620, respDueOffsetMin: -590, resDueOffsetMin: -140, firstRespAgoMin: 605,
      slaRespBreached: 0, slaResBreached: 1,
      custom: { affected_system: 'VPN / 内网接入', affected_users_count: '多个部门 (20-100人)', ci_asset_tag: 'FW-SH-VPN-02' },
      logs: [
        { type: 'system_event', pub: 1, author: null, name: '系统', content: '事件已创建并自动分派至「网络与安全运维组」。' },
        { type: 'public_comment', pub: 1, author: 'agent2', name: '陈涛', content: '已抓取上海 VPN 网关会话日志，疑似电信出口丢包导致 IKE 心跳超时，正在切换至联通备用线路验证。' },
      ],
    },
    {
      title: '财务部 3 楼共用打印机无法连接且队列卡死',
      description: '点击打印后一直显示“正在假脱机”，重启电脑无效，多名同事报销单无法打印。',
      status: 'new', impact: 'medium', urgency: 'medium', priority: 'P3', is_major: 0,
      cat: 'DESK-PC', requester: 'emp2', sg: 'SG-DESK', assignee: null, source: 'portal',
      createdAgoMin: 35, respDueOffsetMin: 85, resDueOffsetMin: 1405, firstRespAgoMin: null,
      slaRespBreached: 0, slaResBreached: 0,
      custom: { affected_system: '办公终端与打印', affected_users_count: '单个部门 (2-20人)', ci_asset_tag: 'PRT-F3-HP01' },
      logs: [
        { type: 'system_event', pub: 1, author: null, name: '系统', content: '用户林/孙通过 DWP 自助门户提交故障报修，等待一线服务台认领处理。' },
      ],
    },
    {
      title: 'OA 费用报销流程提交后附件预览空白',
      description: '上传 PDF 发票后审批人打开显示空白页，下载本地后可正常打开。',
      status: 'pending', pending_reason: 'awaiting_vendor', impact: 'medium', urgency: 'low', priority: 'P3', is_major: 0,
      cat: 'APP-OA', requester: 'emp1', sg: 'SG-APP', assignee: 'agent3', source: 'console',
      createdAgoMin: 480, respDueOffsetMin: -360, resDueOffsetMin: 960, firstRespAgoMin: 460,
      slaPausedAt: addMinutesIso(now, -90), slaPausedSec: 5400,
      slaRespBreached: 0, slaResBreached: 0,
      custom: { affected_system: 'OA 办公平台', affected_users_count: '单个部门 (2-20人)' },
      logs: [
        { type: 'public_comment', pub: 1, author: 'agent3', name: '赵阳', content: '确认系 OA 文档在线转换组件对新版电子发票字体不兼容，已提交厂商工单等待补丁包，当前工单置为挂起（SLA 已暂停计时）。' },
      ],
    },
    {
      title: '企业邮箱无法接收外部客户带大附件邮件',
      description: '客户反馈发送 18MB 报价单邮件被退信提示超出大小限制。',
      status: 'resolved', resolution_code: 'fixed_permanently', resolution_notes: '已将邮件网关单封入站附件上限由 15MB 调整为 30MB，并与客户复测收发正常。',
      impact: 'medium', urgency: 'medium', priority: 'P3', is_major: 0,
      cat: 'APP-MAIL', requester: 'emp2', sg: 'SG-APP', assignee: 'agent3', source: 'portal',
      createdAgoMin: 1500, respDueOffsetMin: -1380, resDueOffsetMin: -60, firstRespAgoMin: 1480,
      resolvedAgoMin: 180, slaRespBreached: 0, slaResBreached: 0,
      custom: { affected_system: '企业邮箱', affected_users_count: '仅本人', root_cause_category: '配置变更引起' },
      logs: [
        { type: 'public_comment', pub: 1, author: 'agent3', name: '赵阳', content: '已调优邮件网关限制并测试通过，如您确认无误可点击确认关闭并对本次服务评分。' },
      ],
    },
    {
      title: '域账号连续输错密码被锁定无法登录电脑',
      description: '刚修改完季度密码，手机邮箱后台还在用旧密码重试导致账号反复锁定。',
      status: 'closed', resolution_code: 'user_guidance', resolution_notes: '已在 AD 域控解锁账号，并协助用户在手机邮件客户端更新密码。',
      impact: 'low', urgency: 'medium', priority: 'P4', is_major: 0,
      cat: 'DESK-ACC', requester: 'emp1', sg: 'SG-DESK', assignee: 'agent1', source: 'portal',
      createdAgoMin: 2880, respDueOffsetMin: -2640, resDueOffsetMin: 0, firstRespAgoMin: 2865,
      resolvedAgoMin: 2820, closedAgoMin: 2400, csatScore: 5, csatComment: '王工响应非常快，几分钟就帮我解锁定位到了手机端旧密码问题！',
      slaRespBreached: 0, slaResBreached: 0,
      custom: { affected_system: '办公终端与打印', affected_users_count: '仅本人', root_cause_category: '权限/账号问题' },
      logs: [
        { type: 'public_comment', pub: 1, author: 'agent1', name: '王磊', content: '已为您解锁域账号并排查了锁定源 IP，请更新手机邮箱同步密码。' },
      ],
    },
    {
      title: 'ERP 财务月结报表导出报错（关联主事件）',
      description: '财务部导出月度损益表时报上游结算接口超时。',
      status: 'in_progress', impact: 'medium', urgency: 'high', priority: 'P2', is_major: 0,
      linkMasterIndex: 0,
      cat: 'APP-ERP', requester: 'emp2', sg: 'SG-APP', assignee: 'agent3', source: 'console',
      createdAgoMin: 120, respDueOffsetMin: -90, resDueOffsetMin: 360, firstRespAgoMin: 112,
      slaRespBreached: 0, slaResBreached: 0,
      custom: { affected_system: 'ERP 核心系统', affected_users_count: '单个部门 (2-20人)' },
      logs: [
        { type: 'system_event', pub: 1, author: null, name: '系统', content: '已关联至主重大事件，主事件解决后可一键批量关闭。' },
      ],
    },
  ];

  const createdIncIds = [];
  for (const item of incDefs) {
    const ticketNo = nextTicketNo('INC');
    const createdAt = addMinutesIso(now, -item.createdAgoMin);
    const masterId = item.linkMasterIndex !== undefined ? createdIncIds[item.linkMasterIndex] : null;
    const r = execute(
      `INSERT INTO incidents (
        ticket_no, title, description, status, pending_reason, impact, urgency, priority,
        is_major, master_incident_id, category_id, requester_id, support_group_id, assignee_id,
        source, resolution_code, resolution_notes, resolved_at, closed_at, first_response_at,
        sla_policy_id, sla_response_due, sla_resolution_due, sla_paused_at, sla_paused_seconds,
        sla_response_breached, sla_resolution_breached, csat_score, csat_comment, custom_fields_json,
        created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ticketNo, item.title, item.description, item.status, item.pending_reason || '',
      item.impact, item.urgency, item.priority, item.is_major || 0, masterId,
      catIds[item.cat], userIds[item.requester], sgIds[item.sg], item.assignee ? userIds[item.assignee] : null,
      item.source, item.resolution_code || '', item.resolution_notes || '',
      item.resolvedAgoMin ? addMinutesIso(now, -item.resolvedAgoMin) : null,
      item.closedAgoMin ? addMinutesIso(now, -item.closedAgoMin) : null,
      item.firstRespAgoMin ? addMinutesIso(now, -item.firstRespAgoMin) : null,
      slaIds[`incident:${item.priority}`],
      addMinutesIso(now, item.respDueOffsetMin),
      addMinutesIso(now, item.resDueOffsetMin),
      item.slaPausedAt || null,
      item.slaPausedSec || 0,
      item.slaRespBreached || 0,
      item.slaResBreached || 0,
      item.csatScore || null,
      item.csatComment || '',
      JSON.stringify(item.custom || {}),
      userIds[item.requester], createdAt, createdAt
    );
    const incId = Number(r.lastInsertRowid);
    createdIncIds.push(incId);
    if (masterId) {
      execute(
        `INSERT INTO ticket_relations (source_type, source_id, target_type, target_id, target_label, relation_type, created_by, created_at)
         VALUES ('incident', ?, 'incident', ?, '主事件关联', 'master_child', ?, ?)`,
        masterId, incId, userIds.agent3, createdAt
      );
    }
    for (const lg of item.logs || []) {
      execute(
        `INSERT INTO work_logs (entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
         VALUES ('incident', ?, ?, ?, ?, ?, ?, ?)`,
        incId, lg.type, lg.content, lg.author ? userIds[lg.author] : null, lg.name, lg.pub, createdAt
      );
    }
  }

  // 9. Seed Service Requests (4) with Approvals & Fulfillment Tasks
  // SR 1: Pending Approval (New employee onboarding, waiting on manager 周建国!)
  const sr1No = nextTicketNo('REQ');
  const sr1Time = addMinutesIso(now, -95);
  const sr1 = execute(
    `INSERT INTO service_requests (
      ticket_no, title, description, offering_id, status, requester_id, requested_for_id,
      support_group_id, form_data_json, custom_fields_json, sla_policy_id, sla_due,
      approval_status, current_approval_step, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'pending_approval', ?, ?, ?, ?, ?, ?, ?, 'pending', 1, ?, ?, ?)`,
    sr1No, '新员工入职 IT 资源礼包 - 许明轩', '研发中心新入职后端开发工程师，下周一报到',
    offeringIds['SR-ONBOARD'], userIds.emp1, userIds.emp1, sgIds['SG-DESK'],
    JSON.stringify({
      employee_name: '许明轩',
      start_date: new Date(now.getTime() + 4 * 86400000).toISOString().slice(0, 10),
      work_location: '北京总部',
      laptop_spec: '研发高配 (32G/1T MacBook Pro)',
      need_vpn: '需要',
      extra_notes: '需要开通 GitLab 研发组权限与 JetBrains 许可',
    }),
    JSON.stringify({ cost_center: 'CC-RD-001' }),
    slaIds['request:P3'], addMinutesIso(now, 1345), userIds.emp1, sr1Time, sr1Time
  );
  const sr1Id = Number(sr1.lastInsertRowid);
  execute(
    `INSERT INTO approvals (entity_type, entity_id, step_order, step_name, mode, approver_id, status, created_at)
     VALUES ('service_request', ?, 1, '直属主管审批', 'serial', ?, 'pending', ?),
            ('service_request', ?, 2, 'IT 运维主管复核', 'serial', ?, 'waiting', ?)`,
    sr1Id, userIds.manager, sr1Time, sr1Id, userIds.lead, sr1Time
  );
  execute(
    `INSERT INTO work_logs (entity_type, entity_id, log_type, content, author_id, author_name, is_public, created_at)
     VALUES ('service_request', ?, 'system_event', '服务请求已提交，已流转至第 1 级审批人「周建国」。', ?, '林小雨', 1, ?)`,
    sr1Id, userIds.emp1, sr1Time
  );

  // SR 2: In Fulfillment (Onboarding approved, 2 parallel tasks: 1 completed, 1 in_progress; 1 serial task blocked!)
  const sr2No = nextTicketNo('REQ');
  const sr2Time = addMinutesIso(now, -420);
  const sr2 = execute(
    `INSERT INTO service_requests (
      ticket_no, title, description, offering_id, status, requester_id, requested_for_id,
      support_group_id, assignee_id, form_data_json, custom_fields_json, sla_policy_id, sla_due,
      approval_status, current_approval_step, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'in_fulfillment', ?, ?, ?, ?, ?, ?, ?, ?, 'approved', 2, ?, ?, ?)`,
    sr2No, '新员工入职 IT 资源礼包 - 程思远', '研发中心算法工程师入职资源准备',
    offeringIds['SR-ONBOARD'], userIds.emp1, userIds.emp1, sgIds['SG-DESK'], userIds.agent1,
    JSON.stringify({
      employee_name: '程思远',
      start_date: new Date(now.getTime() + 2 * 86400000).toISOString().slice(0, 10),
      work_location: '上海研发中心',
      laptop_spec: '研发高配 (32G/1T MacBook Pro)',
      need_vpn: '需要',
      extra_notes: '已提前确认库存',
    }),
    JSON.stringify({ cost_center: 'CC-RD-002' }),
    slaIds['request:P3'], addMinutesIso(now, 1020), userIds.emp1, sr2Time, sr2Time
  );
  const sr2Id = Number(sr2.lastInsertRowid);
  execute(
    `INSERT INTO approvals (entity_type, entity_id, step_order, step_name, mode, approver_id, status, comment, decided_at, created_at)
     VALUES ('service_request', ?, 1, '直属主管审批', 'serial', ?, 'approved', '同意办理', ?, ?),
            ('service_request', ?, 2, 'IT 运维主管复核', 'serial', ?, 'approved', '已核对高配库存，请尽快履约', ?, ?)`,
    sr2Id, userIds.manager, addMinutesIso(now, -390), sr2Time,
    sr2Id, userIds.lead, addMinutesIso(now, -360), sr2Time
  );
  execute(
    `INSERT INTO tasks (task_no, title, description, parent_type, parent_id, seq_order, execution_mode, status, support_group_id, assignee_id, completed_at, completion_notes, created_by, created_at, updated_at)
     VALUES (?, '开通域账号与企业邮箱', '创建 AD 账号 chengsy 及企业邮箱', 'service_request', ?, 1, 'parallel', 'completed', ?, ?, ?, '已开通账号 chengsy@corp.local 并发送初始密码', ?, ?, ?),
            (?, '办公电脑备货与标准镜像装机', '领用 MacBook Pro 32G 并安装安全基线', 'service_request', ?, 1, 'parallel', 'in_progress', ?, ?, NULL, '', ?, ?, ?),
            (?, '开通远程 VPN 与研发内网策略', '待前序账号与装机任务完成后自动解锁', 'service_request', ?, 2, 'serial', 'blocked', ?, NULL, NULL, '', ?, ?, ?)`,
    nextTicketNo('TSK'), sr2Id, sgIds['SG-DESK'], userIds.agent1, addMinutesIso(now, -200), userIds.lead, sr2Time, sr2Time,
    nextTicketNo('TSK'), sr2Id, sgIds['SG-DESK'], userIds.agent1, userIds.lead, sr2Time, sr2Time,
    nextTicketNo('TSK'), sr2Id, sgIds['SG-NET'], userIds.lead, sr2Time, sr2Time
  );

  // SR 3: Pending Approval (VPN request waiting on manager)
  const sr3No = nextTicketNo('REQ');
  const sr3Time = addMinutesIso(now, -45);
  const sr3 = execute(
    `INSERT INTO service_requests (
      ticket_no, title, description, offering_id, status, requester_id, requested_for_id,
      support_group_id, form_data_json, custom_fields_json, sla_policy_id, sla_due,
      approval_status, current_approval_step, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'pending_approval', ?, ?, ?, ?, ?, ?, ?, 'pending', 1, ?, ?, ?)`,
    sr3No, '远程 VPN 访问权限申请 - 孙浩', '周末居家配合季度审计加班需要访问内网',
    offeringIds['SR-VPN'], userIds.emp2, userIds.emp2, sgIds['SG-NET'],
    JSON.stringify({ access_scope: '通用办公网 (OA/邮箱/Wiki)', duration: '30 天', reason: '配合季度财务审计远程加班' }),
    JSON.stringify({}),
    slaIds['request:P3'], addMinutesIso(now, 435), userIds.emp2, sr3Time, sr3Time
  );
  const sr3Id = Number(sr3.lastInsertRowid);
  execute(
    `INSERT INTO approvals (entity_type, entity_id, step_order, step_name, mode, approver_id, status, created_at)
     VALUES ('service_request', ?, 1, '直属主管审批', 'serial', ?, 'pending', ?)`,
    sr3Id, userIds.manager, sr3Time
  );

  // SR 4: Fulfilled (Mail group created, ready for CSAT)
  const sr4No = nextTicketNo('REQ');
  const sr4Time = addMinutesIso(now, -800);
  execute(
    `INSERT INTO service_requests (
      ticket_no, title, description, offering_id, status, requester_id, requested_for_id,
      support_group_id, assignee_id, form_data_json, custom_fields_json, sla_policy_id, sla_due,
      approval_status, fulfilled_at, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'fulfilled', ?, ?, ?, ?, ?, ?, ?, ?, 'not_required', ?, ?, ?, ?)`,
    sr4No, '公共邮箱 / 邮件群组创建 - itsm-release', 'ITSM 产品发布通告邮件组',
    offeringIds['SR-MAILGROUP'], userIds.emp1, userIds.emp1, sgIds['SG-APP'], userIds.agent3,
    JSON.stringify({ group_name: 'ITSM 产品发布通告组', email_prefix: 'itsm-release', members: 'zhangming@corp.local, limin@corp.local, linxy@corp.local' }),
    JSON.stringify({}),
    slaIds['request:P3'], addMinutesIso(now, -560), addMinutesIso(now, -650), userIds.emp1, sr4Time, sr4Time
  );

  // 10. Notification Channels & Templates
  const channels = [
    ['email', '企业邮件通知 (SMTP)', 0, { host: 'smtp.exmail.qq.com', port: 465, secure: true, user: '', pass: '', from: 'itsm-noreply@corp.local' }],
    ['feishu', '飞书机器人 Webhook', 0, { webhook_url: '', sign_secret: '' }],
    ['wecom', '企业微信机器人 Webhook', 0, { webhook_url: '' }],
  ];
  for (const [type, name, enabled, cfg] of channels) {
    execute(
      'INSERT INTO notification_channels (channel_type, name, enabled, config_json, updated_at) VALUES (?, ?, ?, ?, ?)',
      type, name, enabled, JSON.stringify(cfg), ts
    );
  }

  const templates = [
    ['incident.created', '事件创建通知', '[ITSM] 新事件 {{ticket_no}}：{{title}}', '您提交/分派的事件 {{ticket_no}}（优先级 {{priority}}）已创建，当前支持组：{{support_group}}。', ['in_app', 'email', 'feishu']],
    ['incident.assigned', '事件分派通知', '[ITSM] 事件 {{ticket_no}} 已指派给您', '事件 {{ticket_no}}（{{title}}，{{priority}}）已分派给 {{assignee}} 处理，请及时响应。', ['in_app', 'feishu', 'wecom']],
    ['incident.resolved', '事件已解决通知', '[ITSM] 事件 {{ticket_no}} 已解决，请确认', '事件 {{ticket_no}}（{{title}}）已由 {{actor}} 解决。解决方案：{{resolution_notes}}', ['in_app', 'email']],
    ['incident.sla_warning', 'SLA 即将违约预警', '[SLA 预警] {{ticket_no}} 即将超期', '工单 {{ticket_no}}（{{title}}）剩余 SLA 时间不足预警阈值，请立即关注！', ['in_app', 'feishu', 'wecom']],
    ['request.approval_needed', '服务请求待审批通知', '[待审批] {{ticket_no}}：{{title}}', '{{requester}} 提交了服务请求 {{ticket_no}}（{{offering_name}}），请您尽快审批。', ['in_app', 'email', 'feishu']],
    ['request.approved', '服务请求审批通过通知', '[已批准] {{ticket_no}} 进入履行阶段', '您的服务请求 {{ticket_no}}（{{title}}）已全部审批通过，IT 团队正在为您办理。', ['in_app', 'email']],
    ['request.rejected', '服务请求已驳回通知', '[已驳回] {{ticket_no}}：{{title}}', '您的服务请求 {{ticket_no}} 已被 {{actor}} 驳回。理由：{{comment}}', ['in_app', 'email']],
    ['request.fulfilled', '服务请求已完成交付', '[已交付] {{ticket_no}} 已完成，欢迎评价', '您的服务请求 {{ticket_no}}（{{title}}）已完成交付，欢迎前往自助门户进行满意度评价。', ['in_app', 'email', 'feishu']],
  ];
  for (const [code, name, subj, body, chs] of templates) {
    execute(
      'INSERT INTO notification_templates (event_code, name, subject_tpl, body_tpl, channels_json, enabled, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?)',
      code, name, subj, body, JSON.stringify(chs), ts
    );
  }

  // Seed initial unread in-app notifications for demo users
  execute(
    `INSERT INTO notifications (user_id, recipient_label, channel, event_code, title, content, entity_type, entity_id, status, created_at)
     VALUES (?, '周建国', 'in_app', 'request.approval_needed', '[待审批] ${sr1No}：新员工入职 IT 资源礼包', '林小雨提交了新员工入职 IT 资源礼包，等待您审批。', 'service_request', ?, 'unread', ?),
            (?, '周建国', 'in_app', 'request.approval_needed', '[待审批] ${sr3No}：远程 VPN 访问权限申请', '孙浩提交了远程 VPN 权限申请，等待您审批。', 'service_request', ?, 'unread', ?),
            (?, '赵阳', 'in_app', 'incident.created', '[P1 重大事件] 生产 ERP 订单结算接口大面积 504 超时', '请立即关注 P1 重大事件并定期更新工作日志。', 'incident', ?, 'unread', ?)`,
    userIds.manager, sr1Id, sr1Time,
    userIds.manager, sr3Id, sr3Time,
    userIds.agent3, createdIncIds[0], ts
  );

  // 11. Scheduled Jobs
  const jobs = [
    ['sla_patrol', 'SLA 违约与预警巡检', '定期扫描未关闭的事件与服务请求，标记 SLA 违约状态并发送预警通知', 60, 1],
    ['auto_close_resolved', '已解决事件自动关闭', '自动关闭处于「已解决」状态且超过配置天数（默认 5 天）的事件单', 600, 1],
    ['approval_reminder', '待审批超时催办', '对超过 24 小时未处理的审批节点发送催办提醒', 1800, 1],
  ];
  for (const [code, name, desc, interval, enabled] of jobs) {
    execute(
      'INSERT INTO scheduled_jobs (code, name, description, interval_seconds, enabled, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      code, name, desc, interval, enabled, ts
    );
  }

  // 12. Default LLM Model Placeholder (compatible with OpenAI / DeepSeek / Qwen / Gemini proxy)
  execute(
    `INSERT INTO llm_models (name, provider, base_url, api_key_enc, model_id, reasoning_effort, max_tokens, is_default, enabled, last_test_status, created_at, updated_at)
     VALUES ('内置演示 / 待配置 OpenAI 兼容模型', 'openai_compatible', 'https://api.openai.com/v1', '', 'gpt-4o', '', 16384, 1, 1, 'unconfigured', ?, ?)`,
    ts, ts
  );

  // 13. Initial Audit Log
  execute(
    `INSERT INTO audit_logs (user_id, username, action, entity_type, entity_id, summary, detail_json, created_at)
     VALUES (?, 'admin', 'system.seed', 'system', '0', '初始化 NovaITSM 演示数据与基础架构配置', '{}', ?)`,
    userIds.admin, ts
  );

  ensureGovernanceSeeds();
  return true;
}

if (require.main === module) {
  const created = seedIfEmpty();
  console.log(created ? 'Database seeded successfully.' : 'Database already initialized.');
}

module.exports = { seedIfEmpty, ensureGovernanceSeeds };
