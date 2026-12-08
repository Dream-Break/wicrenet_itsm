const { getDb } = require('./index');

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS departments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  parent_id INTEGER,
  manager_user_id INTEGER,
  created_at TEXT NOT NULL,
  UNIQUE(tenant_id, code)
);

CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  permissions_json TEXT NOT NULL DEFAULT '[]',
  data_scope TEXT NOT NULL DEFAULT 'self',
  is_system INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(tenant_id, code)
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  phone TEXT DEFAULT '',
  avatar_color TEXT DEFAULT '#2563eb',
  department_id INTEGER,
  manager_id INTEGER,
  role_id INTEGER NOT NULL,
  job_title TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  feishu_open_id TEXT DEFAULT '',
  wecom_user_id TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(tenant_id, username)
);

CREATE TABLE IF NOT EXISTS support_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  lead_user_id INTEGER,
  email TEXT DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE(tenant_id, code)
);

CREATE TABLE IF NOT EXISTS support_group_members (
  support_group_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  is_lead INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (support_group_id, user_id)
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  type TEXT NOT NULL DEFAULT 'incident',
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  parent_id INTEGER,
  default_support_group_id INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(tenant_id, type, code)
);

CREATE TABLE IF NOT EXISTS sla_policies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT 'incident',
  priority TEXT NOT NULL DEFAULT 'P3',
  response_minutes INTEGER NOT NULL DEFAULT 60,
  resolution_minutes INTEGER NOT NULL DEFAULT 480,
  calendar_type TEXT NOT NULL DEFAULT '5x8',
  warning_threshold_pct INTEGER NOT NULL DEFAULT 80,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ticket_sequences (
  prefix TEXT PRIMARY KEY,
  last_num INTEGER NOT NULL DEFAULT 1000
);

CREATE TABLE IF NOT EXISTS incidents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  ticket_no TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',
  pending_reason TEXT DEFAULT '',
  impact TEXT NOT NULL DEFAULT 'medium',
  urgency TEXT NOT NULL DEFAULT 'medium',
  priority TEXT NOT NULL DEFAULT 'P3',
  is_major INTEGER NOT NULL DEFAULT 0,
  master_incident_id INTEGER,
  category_id INTEGER,
  requester_id INTEGER NOT NULL,
  support_group_id INTEGER,
  assignee_id INTEGER,
  source TEXT NOT NULL DEFAULT 'console',
  resolution_code TEXT DEFAULT '',
  resolution_notes TEXT DEFAULT '',
  resolved_at TEXT,
  closed_at TEXT,
  first_response_at TEXT,
  sla_policy_id INTEGER,
  sla_response_due TEXT,
  sla_resolution_due TEXT,
  sla_paused_at TEXT,
  sla_paused_seconds INTEGER NOT NULL DEFAULT 0,
  sla_response_breached INTEGER NOT NULL DEFAULT 0,
  sla_resolution_breached INTEGER NOT NULL DEFAULT 0,
  sla_warning_sent INTEGER NOT NULL DEFAULT 0,
  csat_score INTEGER,
  csat_comment TEXT DEFAULT '',
  custom_fields_json TEXT NOT NULL DEFAULT '{}',
  created_by INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_incidents_tenant_status ON incidents(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_incidents_assignee ON incidents(assignee_id);
CREATE INDEX IF NOT EXISTS idx_incidents_group ON incidents(support_group_id);
CREATE INDEX IF NOT EXISTS idx_incidents_requester ON incidents(requester_id);

CREATE TABLE IF NOT EXISTS service_catalog_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  icon TEXT DEFAULT 'Layers',
  description TEXT DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(tenant_id, code)
);

CREATE TABLE IF NOT EXISTS service_offerings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  catalog_category_id INTEGER NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  short_desc TEXT DEFAULT '',
  description TEXT DEFAULT '',
  icon TEXT DEFAULT 'FileCheck',
  estimated_delivery_hours INTEGER NOT NULL DEFAULT 24,
  default_support_group_id INTEGER,
  sla_policy_id INTEGER,
  form_schema_json TEXT NOT NULL DEFAULT '[]',
  approval_flow_json TEXT NOT NULL DEFAULT '[]',
  fulfillment_template_json TEXT NOT NULL DEFAULT '[]',
  is_featured INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(tenant_id, code)
);

CREATE TABLE IF NOT EXISTS service_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  ticket_no TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  offering_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted',
  requester_id INTEGER NOT NULL,
  requested_for_id INTEGER,
  support_group_id INTEGER,
  assignee_id INTEGER,
  form_data_json TEXT NOT NULL DEFAULT '{}',
  custom_fields_json TEXT NOT NULL DEFAULT '{}',
  sla_policy_id INTEGER,
  sla_due TEXT,
  sla_breached INTEGER NOT NULL DEFAULT 0,
  approval_status TEXT NOT NULL DEFAULT 'not_required',
  current_approval_step INTEGER NOT NULL DEFAULT 0,
  fulfilled_at TEXT,
  closed_at TEXT,
  csat_score INTEGER,
  csat_comment TEXT DEFAULT '',
  created_by INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sr_tenant_status ON service_requests(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_sr_requester ON service_requests(requester_id);

CREATE TABLE IF NOT EXISTS approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  entity_type TEXT NOT NULL DEFAULT 'service_request',
  entity_id INTEGER NOT NULL,
  step_order INTEGER NOT NULL DEFAULT 1,
  step_name TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'serial',
  approver_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting',
  comment TEXT DEFAULT '',
  decided_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_approvals_entity ON approvals(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_approvals_approver ON approvals(approver_id, status);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  task_no TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  parent_type TEXT NOT NULL DEFAULT 'service_request',
  parent_id INTEGER,
  seq_order INTEGER NOT NULL DEFAULT 1,
  execution_mode TEXT NOT NULL DEFAULT 'parallel',
  status TEXT NOT NULL DEFAULT 'open',
  support_group_id INTEGER,
  assignee_id INTEGER,
  due_at TEXT,
  completed_at TEXT,
  completion_notes TEXT DEFAULT '',
  created_by INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_type, parent_id);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id, status);

CREATE TABLE IF NOT EXISTS work_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  entity_type TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  log_type TEXT NOT NULL DEFAULT 'public_comment',
  content TEXT NOT NULL,
  author_id INTEGER,
  author_name TEXT NOT NULL DEFAULT '系统',
  is_public INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_worklogs_entity ON work_logs(entity_type, entity_id);

CREATE TABLE IF NOT EXISTS attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  entity_type TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  original_name TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  mime_type TEXT DEFAULT '',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  uploaded_by INTEGER,
  uploaded_by_name TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ticket_relations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  source_type TEXT NOT NULL,
  source_id INTEGER NOT NULL,
  target_type TEXT NOT NULL,
  target_id INTEGER,
  target_ref TEXT DEFAULT '',
  target_label TEXT DEFAULT '',
  relation_type TEXT NOT NULL DEFAULT 'related',
  created_by INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notification_channels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  channel_type TEXT NOT NULL,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  config_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  UNIQUE(tenant_id, channel_type)
);

CREATE TABLE IF NOT EXISTS notification_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  event_code TEXT NOT NULL,
  name TEXT NOT NULL,
  subject_tpl TEXT NOT NULL,
  body_tpl TEXT NOT NULL,
  channels_json TEXT NOT NULL DEFAULT '["in_app"]',
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  UNIQUE(tenant_id, event_code)
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  user_id INTEGER,
  recipient_label TEXT DEFAULT '',
  channel TEXT NOT NULL DEFAULT 'in_app',
  event_code TEXT DEFAULT '',
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  entity_type TEXT DEFAULT '',
  entity_id INTEGER,
  status TEXT NOT NULL DEFAULT 'unread',
  error_msg TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, channel, status);

CREATE TABLE IF NOT EXISTS scheduled_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  interval_seconds INTEGER NOT NULL DEFAULT 300,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT,
  last_status TEXT DEFAULT '',
  last_result TEXT DEFAULT '',
  run_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  UNIQUE(tenant_id, code)
);

CREATE TABLE IF NOT EXISTS job_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  job_code TEXT NOT NULL,
  status TEXT NOT NULL,
  summary TEXT DEFAULT '',
  duration_ms INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  user_id INTEGER,
  username TEXT DEFAULT '',
  action TEXT NOT NULL,
  entity_type TEXT DEFAULT '',
  entity_id TEXT DEFAULT '',
  summary TEXT NOT NULL,
  detail_json TEXT DEFAULT '{}',
  ip_address TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS llm_models (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'openai_compatible',
  base_url TEXT NOT NULL DEFAULT '',
  api_key_enc TEXT NOT NULL DEFAULT '',
  model_id TEXT NOT NULL DEFAULT '',
  reasoning_effort TEXT DEFAULT '',
  max_tokens INTEGER NOT NULL DEFAULT 16384,
  is_default INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_test_status TEXT DEFAULT '',
  last_test_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_sandbox_sessions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  title TEXT NOT NULL,
  branch_name TEXT NOT NULL,
  worktree_path TEXT NOT NULL,
  sandbox_db_path TEXT NOT NULL,
  sandbox_port INTEGER,
  context_page TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  messages_json TEXT NOT NULL DEFAULT '[]',
  changes_summary TEXT DEFAULT '',
  merge_commit_hash TEXT DEFAULT '',
  created_by INTEGER,
  created_by_name TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS extension_releases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  commit_hash TEXT NOT NULL,
  branch_name TEXT NOT NULL DEFAULT 'main',
  title TEXT NOT NULL,
  summary TEXT DEFAULT '',
  changed_files_json TEXT NOT NULL DEFAULT '[]',
  released_by INTEGER,
  released_by_name TEXT DEFAULT '',
  rollback_of_commit TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS saved_views (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  entity_type TEXT NOT NULL DEFAULT 'incident',
  name TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'private',
  base_view TEXT NOT NULL DEFAULT 'all',
  conditions_json TEXT NOT NULL DEFAULT '[]',
  created_by INTEGER NOT NULL,
  created_by_name TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_saved_views_entity ON saved_views(tenant_id, entity_type);

CREATE TABLE IF NOT EXISTS work_calendars (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  is_24x7 INTEGER NOT NULL DEFAULT 0,
  work_days_json TEXT NOT NULL DEFAULT '[1,2,3,4,5]',
  start_time TEXT NOT NULL DEFAULT '09:00',
  end_time TEXT NOT NULL DEFAULT '18:00',
  description TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE(tenant_id, code)
);

CREATE TABLE IF NOT EXISTS calendar_holidays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  calendar_id INTEGER NOT NULL,
  holiday_date TEXT NOT NULL,
  name TEXT NOT NULL,
  is_workday_override INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(calendar_id, holiday_date)
);

CREATE TABLE IF NOT EXISTS assignment_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL,
  entity_type TEXT NOT NULL DEFAULT 'incident',
  priority_order INTEGER NOT NULL DEFAULT 10,
  match_json TEXT NOT NULL DEFAULT '{}',
  target_support_group_id INTEGER,
  assignment_strategy TEXT NOT NULL DEFAULT 'group_only',
  target_user_id INTEGER,
  last_rr_user_id INTEGER,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS custom_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'shared',
  data_source TEXT NOT NULL DEFAULT 'incidents',
  group_by TEXT NOT NULL DEFAULT 'priority',
  metric TEXT NOT NULL DEFAULT 'count',
  chart_type TEXT NOT NULL DEFAULT 'bar',
  date_range_days INTEGER NOT NULL DEFAULT 30,
  filters_json TEXT NOT NULL DEFAULT '[]',
  created_by INTEGER,
  created_by_name TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

-- =========================================================================
-- CMDB (4-Layer Ontology, Materialized Class Tree & Directed Relations)
-- =========================================================================
CREATE TABLE IF NOT EXISTS cmdb_classes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  layer TEXT NOT NULL DEFAULT 'application', -- business | application | middleware | infra
  parent_id INTEGER,
  path TEXT NOT NULL DEFAULT '/',
  icon TEXT NOT NULL DEFAULT 'Server',
  traits_json TEXT NOT NULL DEFAULT '[]',
  schema_json TEXT NOT NULL DEFAULT '[]',
  description TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE(tenant_id, code)
);

CREATE TABLE IF NOT EXISTS cmdb_cis (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  ci_code TEXT NOT NULL,
  name TEXT NOT NULL,
  class_id INTEGER NOT NULL,
  layer TEXT NOT NULL DEFAULT 'application',
  env_tier TEXT NOT NULL DEFAULT 'prod', -- prod | staging | dev
  lifecycle_status TEXT NOT NULL DEFAULT 'active', -- active | maintenance | retired
  owner_group_id INTEGER,
  owner_user_id INTEGER,
  region TEXT DEFAULT 'CN-EAST',
  ip_address TEXT DEFAULT '',
  version TEXT DEFAULT '',
  attributes_json TEXT NOT NULL DEFAULT '{}',
  description TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(tenant_id, ci_code)
);

CREATE TABLE IF NOT EXISTS cmdb_relations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  source_ci_id INTEGER NOT NULL,
  target_ci_id INTEGER NOT NULL,
  relation_type TEXT NOT NULL DEFAULT 'DEPENDS_ON', -- DEPENDS_ON | HOSTED_ON | CONNECTS_TO | RUNS_ON
  description TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE(tenant_id, source_ci_id, target_ci_id, relation_type)
);

-- =========================================================================
-- Visual DAG Workflow Engine
-- =========================================================================
CREATE TABLE IF NOT EXISTS wf_definitions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  wf_key TEXT NOT NULL,
  name TEXT NOT NULL,
  module_type TEXT NOT NULL DEFAULT 'service_request', -- service_request | change | incident | custom
  description TEXT DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'published', -- draft | published
  dag_json TEXT NOT NULL DEFAULT '{"nodes":[],"edges":[],"variables":[]}',
  bound_entity_ref TEXT DEFAULT '',
  created_by INTEGER,
  created_by_name TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(tenant_id, wf_key)
);

CREATE TABLE IF NOT EXISTS wf_instances (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  instance_no TEXT NOT NULL,
  definition_id INTEGER NOT NULL,
  wf_key TEXT NOT NULL,
  wf_name TEXT DEFAULT '',
  entity_type TEXT DEFAULT 'custom',
  entity_id INTEGER,
  entity_no TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'running', -- running | waiting_approval | completed | rejected | failed
  current_node_ids_json TEXT NOT NULL DEFAULT '[]',
  completed_node_ids_json TEXT NOT NULL DEFAULT '[]',
  context_json TEXT NOT NULL DEFAULT '{}',
  started_by INTEGER,
  started_by_name TEXT DEFAULT '',
  started_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS wf_step_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  instance_id INTEGER NOT NULL,
  node_id TEXT NOT NULL,
  node_type TEXT NOT NULL,
  node_label TEXT DEFAULT '',
  status TEXT NOT NULL, -- completed | waiting | failed | skipped
  actor_name TEXT DEFAULT 'System',
  output_json TEXT NOT NULL DEFAULT '{}',
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- =========================================================================
-- Change Management + Transactional CMDB CI Staging
-- =========================================================================
CREATE TABLE IF NOT EXISTS change_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  change_no TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  category TEXT NOT NULL DEFAULT 'normal', -- standard | normal | emergency
  status TEXT NOT NULL DEFAULT 'draft', -- draft | assess | cab_approval | scheduled | implementing | pir_review | closed | rolled_back | cancelled
  risk_level TEXT NOT NULL DEFAULT 'medium', -- low | medium | high | critical
  priority TEXT NOT NULL DEFAULT 'P3',
  requester_id INTEGER,
  owner_group_id INTEGER,
  assignee_id INTEGER,
  planned_start TEXT,
  planned_end TEXT,
  implementation_plan TEXT DEFAULT '',
  rollback_plan TEXT DEFAULT '',
  pir_notes TEXT DEFAULT '',
  blast_radius_count INTEGER NOT NULL DEFAULT 0,
  workflow_instance_id INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(tenant_id, change_no)
);

CREATE TABLE IF NOT EXISTS change_ci_staging (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  change_id INTEGER NOT NULL,
  ci_id INTEGER NOT NULL,
  staged_changes_json TEXT NOT NULL DEFAULT '{}',
  applied INTEGER NOT NULL DEFAULT 0,
  applied_at TEXT,
  UNIQUE(change_id, ci_id)
);

CREATE TABLE IF NOT EXISTS change_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'normal',
  risk_level TEXT NOT NULL DEFAULT 'medium',
  title_template TEXT NOT NULL,
  implementation_plan TEXT DEFAULT '',
  rollback_plan TEXT DEFAULT '',
  is_public INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER,
  created_at TEXT NOT NULL
);

-- =========================================================================
-- Enterprise Governance: Field Audit, Directory Sync, Announcements, AI Usage
-- =========================================================================
CREATE TABLE IF NOT EXISTS field_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  entity_no TEXT DEFAULT '',
  field_name TEXT NOT NULL,
  field_label TEXT NOT NULL,
  old_value TEXT DEFAULT '',
  new_value TEXT DEFAULT '',
  actor_id INTEGER,
  actor_name TEXT DEFAULT '系统',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_field_audit_entity ON field_audit_logs(entity_type, entity_id, created_at DESC);

CREATE TABLE IF NOT EXISTS directory_sync_configs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  provider TEXT NOT NULL DEFAULT 'ad', -- ad | aad | ldap
  name TEXT NOT NULL,
  endpoint_url TEXT NOT NULL DEFAULT '',
  base_dn TEXT DEFAULT '',
  bind_dn TEXT DEFAULT '',
  bind_secret_enc TEXT DEFAULT '',
  sync_filter TEXT DEFAULT '(objectClass=person)',
  cron_expr TEXT DEFAULT '0 */4 * * *',
  enabled INTEGER NOT NULL DEFAULT 0,
  field_mapping_json TEXT NOT NULL DEFAULT '{"username":"sAMAccountName","full_name":"displayName","email":"mail","department":"department"}',
  last_sync_at TEXT,
  last_sync_summary TEXT DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS portal_announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  title TEXT NOT NULL,
  content TEXT DEFAULT '',
  level TEXT NOT NULL DEFAULT 'info', -- info | warning | success
  start_at TEXT,
  end_at TEXT,
  is_pinned INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER,
  created_by_name TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_usage_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  feature TEXT NOT NULL DEFAULT 'ai_sandbox',
  model_name TEXT DEFAULT '',
  model_id TEXT DEFAULT '',
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  pii_redacted_count INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ok',
  actor_name TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS system_settings (
  setting_key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);
`;

function safeAddColumn(db, table, colDef) {
  const colName = colDef.trim().split(/\s+/)[0];
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === colName)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${colDef}`);
  }
}

function initSchema() {
  const db = getDb();
  db.exec(SCHEMA_SQL);
  // Safe additive migrations for existing local SQLite databases
  safeAddColumn(db, 'approvals', "action_token TEXT DEFAULT ''");
  safeAddColumn(db, 'approvals', 'token_expires_at TEXT');
  safeAddColumn(db, 'approvals', 'delegated_from_id INTEGER');
  safeAddColumn(db, 'approvals', "source_channel TEXT DEFAULT 'console'");
  safeAddColumn(db, 'approvals', "group_code TEXT DEFAULT ''");
  safeAddColumn(db, 'tasks', "priority TEXT DEFAULT 'P3'");
  safeAddColumn(db, 'tasks', 'estimated_minutes INTEGER DEFAULT 60');
  safeAddColumn(db, 'tasks', 'actual_minutes INTEGER DEFAULT 0');
  safeAddColumn(db, 'sla_policies', 'calendar_id INTEGER');
  safeAddColumn(db, 'incidents', 'ci_id INTEGER');
  safeAddColumn(db, 'service_offerings', 'workflow_definition_id INTEGER');
  safeAddColumn(db, 'service_requests', 'workflow_instance_id INTEGER');
  safeAddColumn(db, 'approvals', 'wf_instance_id INTEGER');
  safeAddColumn(db, 'approvals', "wf_node_id TEXT DEFAULT ''");
  safeAddColumn(db, 'tasks', 'wf_instance_id INTEGER');
  safeAddColumn(db, 'tasks', "wf_node_id TEXT DEFAULT ''");
}

function nextTicketNo(prefix) {
  const db = getDb();
  const row = db.prepare('SELECT last_num FROM ticket_sequences WHERE prefix = ?').get(prefix);
  let next = 1001;
  if (!row) {
    db.prepare('INSERT INTO ticket_sequences(prefix, last_num) VALUES (?, ?)').run(prefix, next);
  } else {
    next = Number(row.last_num) + 1;
    db.prepare('UPDATE ticket_sequences SET last_num = ? WHERE prefix = ?').run(next, prefix);
  }
  return `${prefix}-${String(next).padStart(6, '0')}`;
}

module.exports = { initSchema, nextTicketNo };
