import { execRawSql } from "./index";

export const MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  initials TEXT NOT NULL,
  avatar_color TEXT NOT NULL DEFAULT 'violet',
  password_hash TEXT NOT NULL,
  job_title TEXT NOT NULL DEFAULT 'Team Member',
  role TEXT NOT NULL DEFAULT 'developer',
  access_groups JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_idx ON users(email);

CREATE TABLE IF NOT EXISTS sessions (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS sessions_token_hash_idx ON sessions(token_hash);

CREATE TABLE IF NOT EXISTS clients (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  record_type TEXT NOT NULL DEFAULT 'client',
  niche TEXT NOT NULL DEFAULT '',
  audience TEXT NOT NULL DEFAULT '',
  internal_owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  access_group TEXT NOT NULL DEFAULT 'core_engineering',
  is_restricted BOOLEAN NOT NULL DEFAULT FALSE,
  department_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS clients_slug_idx ON clients(slug);

CREATE TABLE IF NOT EXISTS hosting_accounts (
  id SERIAL PRIMARY KEY,
  provider TEXT NOT NULL,
  display_name TEXT NOT NULL,
  ownership TEXT NOT NULL DEFAULT 'company',
  account_identifier TEXT NOT NULL,
  server_name TEXT NOT NULL DEFAULT '',
  portal_url TEXT NOT NULL DEFAULT '',
  vault_credential_ref TEXT NOT NULL DEFAULT '',
  delegated_signin_supported BOOLEAN NOT NULL DEFAULT FALSE,
  delegated_provider_type TEXT NOT NULL DEFAULT 'none',
  connection_status TEXT NOT NULL DEFAULT 'connected',
  inventory_domains JSONB NOT NULL DEFAULT '[]'::jsonb,
  hosting_expiry_date TIMESTAMPTZ,
  auto_renew TEXT NOT NULL DEFAULT 'unknown',
  renewal_owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  billing_data_available BOOLEAN NOT NULL DEFAULT TRUE,
  last_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS websites (
  id SERIAL PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  canonical_domain TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'wordpress',
  platform_detail TEXT NOT NULL DEFAULT '',
  ownership_type TEXT NOT NULL DEFAULT 'company_managed',
  onboarding_status TEXT NOT NULL DEFAULT 'active',
  health_status TEXT NOT NULL DEFAULT 'unknown',
  previous_health_status TEXT NOT NULL DEFAULT 'unknown',
  last_status_change_at TIMESTAMPTZ,
  lifecycle_status TEXT NOT NULL DEFAULT 'active',
  lifecycle_note TEXT NOT NULL DEFAULT '',
  last_work_update_at TIMESTAMPTZ,
  last_work_summary TEXT NOT NULL DEFAULT '',
  internal_owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,

  admin_url TEXT NOT NULL DEFAULT '',
  human_vault_ref TEXT NOT NULL DEFAULT '',
  service_vault_ref TEXT NOT NULL DEFAULT '',
  delegated_admin_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  wp_connector_status TEXT NOT NULL DEFAULT 'disconnected',
  wp_api_base_url TEXT NOT NULL DEFAULT '',

  hosting_account_id INTEGER REFERENCES hosting_accounts(id) ON DELETE SET NULL,
  host_match_status TEXT NOT NULL DEFAULT 'unmatched',
  host_match_candidates JSONB NOT NULL DEFAULT '[]'::jsonb,
  missing_access_instruction TEXT NOT NULL DEFAULT '',

  registrar_name TEXT NOT NULL DEFAULT '',
  registrar_portal_url TEXT NOT NULL DEFAULT '',
  dns_provider TEXT NOT NULL DEFAULT '',
  public_endpoint_ip TEXT NOT NULL DEFAULT '',
  origin_ip TEXT NOT NULL DEFAULT '',

  domain_expiry_date TIMESTAMPTZ,
  domain_auto_renew TEXT NOT NULL DEFAULT 'unknown',
  ssl_expiry_date TIMESTAMPTZ,
  ssl_issuer TEXT NOT NULL DEFAULT '',
  ssl_auto_renew TEXT NOT NULL DEFAULT 'unknown',
  hosting_expiry_date TIMESTAMPTZ,
  hosting_auto_renew TEXT NOT NULL DEFAULT 'unknown',
  renewal_owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  billing_data_available BOOLEAN NOT NULL DEFAULT FALSE,

  field_provenance JSONB NOT NULL DEFAULT '{}'::jsonb,
  needs_vault_link BOOLEAN NOT NULL DEFAULT FALSE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS websites_canonical_domain_idx ON websites(canonical_domain);

CREATE TABLE IF NOT EXISTS website_domains (
  id SERIAL PRIMARY KEY,
  website_id INTEGER NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  domain TEXT NOT NULL,
  is_canonical BOOLEAN NOT NULL DEFAULT FALSE,
  is_confirmed_alias BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS website_domains_domain_idx ON website_domains(domain);

CREATE TABLE IF NOT EXISTS website_environments (
  id SERIAL PRIMARY KEY,
  website_id INTEGER NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  env_type TEXT NOT NULL,
  url TEXT NOT NULL,
  repo_url TEXT NOT NULL DEFAULT '',
  provider_type TEXT NOT NULL DEFAULT 'manual',
  provider_project_id TEXT NOT NULL DEFAULT '',
  account_or_team TEXT NOT NULL DEFAULT '',
  aws_service TEXT NOT NULL DEFAULT '',
  aws_region TEXT NOT NULL DEFAULT '',
  declared_branch TEXT NOT NULL DEFAULT '',
  live_commit_sha TEXT NOT NULL DEFAULT '',
  live_commit_verified BOOLEAN NOT NULL DEFAULT FALSE,
  last_deployed_at TIMESTAMPTZ,
  deployment_status TEXT NOT NULL DEFAULT 'manual',
  deployment_portal_url TEXT NOT NULL DEFAULT '',
  connection_status TEXT NOT NULL DEFAULT 'disconnected',
  last_synced_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS monitoring_configs (
  id SERIAL PRIMARY KEY,
  website_id INTEGER NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  uptime_interval_minutes INTEGER NOT NULL DEFAULT 5,
  failure_threshold INTEGER NOT NULL DEFAULT 2,
  performance_schedule TEXT NOT NULL DEFAULT 'daily',
  renewal_reminder_days JSONB NOT NULL DEFAULT '[30,14,7]'::jsonb,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_check_at TIMESTAMPTZ,
  last_success_at TIMESTAMPTZ,
  last_performance_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS monitoring_configs_website_idx ON monitoring_configs(website_id);

CREATE TABLE IF NOT EXISTS uptime_checks (
  id SERIAL PRIMARY KEY,
  website_id INTEGER NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status_code INTEGER,
  response_time_ms INTEGER,
  outcome TEXT NOT NULL,
  failure_category TEXT NOT NULL DEFAULT '',
  observed_failure TEXT NOT NULL DEFAULT '',
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  root_cause TEXT NOT NULL DEFAULT 'unknown'
);

CREATE TABLE IF NOT EXISTS incidents (
  id SERIAL PRIMARY KEY,
  website_id INTEGER NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'open',
  severity TEXT NOT NULL DEFAULT 'critical',
  title TEXT NOT NULL,
  observed_failure TEXT NOT NULL,
  root_cause TEXT NOT NULL DEFAULT 'unknown',
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  timeline JSONB NOT NULL DEFAULT '[]'::jsonb,
  started_at TIMESTAMPTZ NOT NULL,
  confirmed_at TIMESTAMPTZ NOT NULL,
  resolved_at TIMESTAMPTZ,
  failure_count INTEGER NOT NULL DEFAULT 2
);

CREATE TABLE IF NOT EXISTS performance_runs (
  id SERIAL PRIMARY KEY,
  website_id INTEGER NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  measurement_source TEXT NOT NULL,
  performance_score INTEGER,
  ttfb_ms INTEGER,
  lcp_ms INTEGER,
  cls_score TEXT,
  raw_summary JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  website_id INTEGER REFERENCES websites(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info',
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  action_url TEXT NOT NULL DEFAULT '/',
  dedupe_key TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  alert_dispatched BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS notifications_dedupe_key_idx ON notifications(dedupe_key);

CREATE TABLE IF NOT EXISTS provider_integrations (
  id SERIAL PRIMARY KEY,
  provider_key TEXT NOT NULL,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'disconnected',
  config_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  coverage_count INTEGER NOT NULL DEFAULT 0,
  last_successful_sync_at TIMESTAMPTZ,
  last_error TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS provider_integrations_key_idx ON provider_integrations(provider_key);

CREATE TABLE IF NOT EXISTS import_batches (
  id SERIAL PRIMARY KEY,
  uploaded_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  file_name TEXT NOT NULL,
  total_rows INTEGER NOT NULL DEFAULT 0,
  created_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  conflict_count INTEGER NOT NULL DEFAULT 0,
  skipped_secret_columns JSONB NOT NULL DEFAULT '[]'::jsonb,
  missing_vault_records JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_tasks (
  id SERIAL PRIMARY KEY,
  website_id INTEGER NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  environment_id INTEGER REFERENCES website_environments(id) ON DELETE SET NULL,
  platform_target TEXT NOT NULL DEFAULT 'wordpress',
  action_type TEXT NOT NULL,
  title TEXT NOT NULL,
  brief TEXT NOT NULL,
  requester_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  lane TEXT NOT NULL DEFAULT 'todo',
  workflow_status TEXT NOT NULL DEFAULT 'queued',
  idempotency_key TEXT NOT NULL,
  target_remote_post_id TEXT NOT NULL DEFAULT '',
  target_post_type TEXT NOT NULL DEFAULT 'posts',
  remote_draft_post_id TEXT NOT NULL DEFAULT '',
  base_revision_id TEXT NOT NULL DEFAULT '',
  base_title TEXT NOT NULL DEFAULT '',
  base_content TEXT NOT NULL DEFAULT '',
  proposed_title TEXT NOT NULL DEFAULT '',
  proposed_content TEXT NOT NULL DEFAULT '',
  diff_summary JSONB NOT NULL DEFAULT '[]'::jsonb,
  preview_url TEXT NOT NULL DEFAULT '',
  approved_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  approved_revision_id TEXT NOT NULL DEFAULT '',
  approved_at TIMESTAMPTZ,
  applied_revision_id TEXT NOT NULL DEFAULT '',
  live_verified_url TEXT NOT NULL DEFAULT '',
  verification_report JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_tasks_idempotency_idx ON ai_tasks(idempotency_key);

CREATE TABLE IF NOT EXISTS activity_logs (
  id SERIAL PRIMARY KEY,
  website_id INTEGER REFERENCES websites(id) ON DELETE CASCADE,
  client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_label TEXT NOT NULL,
  event_type TEXT NOT NULL,
  summary TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS background_jobs (
  id SERIAL PRIMARY KEY,
  job_type TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'queued',
  dedupe_key TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  run_after TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_error TEXT NOT NULL DEFAULT '',
  result JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS scheduler_state (
  id SERIAL PRIMARY KEY,
  key TEXT NOT NULL,
  last_run_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX IF NOT EXISTS scheduler_state_key_idx ON scheduler_state(key);

CREATE TABLE IF NOT EXISTS sandbox_wp_posts (
  id SERIAL PRIMARY KEY,
  site_slug TEXT NOT NULL,
  post_type TEXT NOT NULL DEFAULT 'posts',
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  revision_id TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT 'OpsPulse Bot',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sandbox_delegated_tickets (
  id SERIAL PRIMARY KEY,
  ticket_hash TEXT NOT NULL,
  website_id INTEGER NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL,
  provider_label TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS sandbox_delegated_ticket_hash_idx ON sandbox_delegated_tickets(ticket_hash);

ALTER TABLE websites ADD COLUMN IF NOT EXISTS previous_health_status TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE websites ADD COLUMN IF NOT EXISTS last_status_change_at TIMESTAMPTZ;
ALTER TABLE websites ADD COLUMN IF NOT EXISTS lifecycle_status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE websites ADD COLUMN IF NOT EXISTS lifecycle_note TEXT NOT NULL DEFAULT '';
ALTER TABLE websites ADD COLUMN IF NOT EXISTS last_work_update_at TIMESTAMPTZ;
ALTER TABLE websites ADD COLUMN IF NOT EXISTS last_work_summary TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS job_title TEXT NOT NULL DEFAULT 'Team Member';
CREATE INDEX IF NOT EXISTS uptime_checks_site_checked_idx ON uptime_checks(website_id, checked_at DESC);
CREATE INDEX IF NOT EXISTS performance_runs_site_checked_idx ON performance_runs(website_id, checked_at DESC);

ALTER TABLE clients ADD COLUMN IF NOT EXISTS trustpilot_domain TEXT NOT NULL DEFAULT '';
ALTER TABLE clients ADD COLUMN IF NOT EXISTS trustpilot_url TEXT NOT NULL DEFAULT '';
ALTER TABLE clients ADD COLUMN IF NOT EXISTS trustpilot_business_unit_id TEXT NOT NULL DEFAULT '';
ALTER TABLE clients ADD COLUMN IF NOT EXISTS trustpilot_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS social_scrape_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS last_social_scraped_at TIMESTAMPTZ;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS last_trustpilot_checked_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS brand_social_links (
  id SERIAL PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  website_id INTEGER REFERENCES websites(id) ON DELETE SET NULL,
  platform TEXT NOT NULL DEFAULT 'other',
  url TEXT NOT NULL,
  handle TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'scraped',
  link_status TEXT NOT NULL DEFAULT 'unknown',
  activity_status TEXT NOT NULL DEFAULT 'unknown',
  http_status INTEGER,
  final_url TEXT NOT NULL DEFAULT '',
  profile_title TEXT NOT NULL DEFAULT '',
  activity_summary TEXT NOT NULL DEFAULT '',
  follower_hint TEXT NOT NULL DEFAULT '',
  last_activity_at TIMESTAMPTZ,
  last_checked_at TIMESTAMPTZ,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS brand_social_links_client_url_idx ON brand_social_links(client_id, url);

CREATE TABLE IF NOT EXISTS brand_trustpilot_runs (
  id SERIAL PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  trustpilot_url TEXT NOT NULL DEFAULT '',
  scrape_status TEXT NOT NULL DEFAULT 'ok',
  trust_score TEXT NOT NULL DEFAULT '',
  total_reviews INTEGER,
  stars_distribution JSONB NOT NULL DEFAULT '{}'::jsonb,
  scraped_review_count INTEGER NOT NULL DEFAULT 0,
  pages_scraped INTEGER NOT NULL DEFAULT 0,
  is_baseline BOOLEAN NOT NULL DEFAULT FALSE,
  added_count INTEGER NOT NULL DEFAULT 0,
  removed_count INTEGER NOT NULL DEFAULT 0,
  added_review_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  removed_review_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  error_message TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS brand_trustpilot_runs_client_checked_idx ON brand_trustpilot_runs(client_id, checked_at DESC);

CREATE TABLE IF NOT EXISTS brand_trustpilot_reviews (
  id SERIAL PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  external_review_id TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  rating INTEGER NOT NULL DEFAULT 5,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  published_at TIMESTAMPTZ,
  review_url TEXT NOT NULL DEFAULT '',
  reply_text TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  removed_at TIMESTAMPTZ,
  first_seen_run_id INTEGER REFERENCES brand_trustpilot_runs(id) ON DELETE SET NULL,
  removed_in_run_id INTEGER REFERENCES brand_trustpilot_runs(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS brand_trustpilot_reviews_client_ext_idx ON brand_trustpilot_reviews(client_id, external_review_id);

CREATE TABLE IF NOT EXISTS brand_trustpilot_events (
  id SERIAL PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  run_id INTEGER NOT NULL REFERENCES brand_trustpilot_runs(id) ON DELETE CASCADE,
  review_id INTEGER REFERENCES brand_trustpilot_reviews(id) ON DELETE SET NULL,
  external_review_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  rating INTEGER NOT NULL DEFAULT 5,
  title TEXT NOT NULL DEFAULT '',
  body_snippet TEXT NOT NULL DEFAULT '',
  published_at TIMESTAMPTZ,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS brand_trustpilot_events_client_detected_idx ON brand_trustpilot_events(client_id, detected_at DESC);

CREATE TABLE IF NOT EXISTS login_rate_limits (
  id SERIAL PRIMARY KEY,
  rate_key TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  reset_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS login_rate_limits_key_idx ON login_rate_limits(rate_key);

CREATE INDEX IF NOT EXISTS incidents_site_status_idx ON incidents(website_id, status);
CREATE INDEX IF NOT EXISTS background_jobs_status_run_after_idx ON background_jobs(status, run_after);
CREATE INDEX IF NOT EXISTS activity_logs_client_created_idx ON activity_logs(client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS activity_logs_site_created_idx ON activity_logs(website_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_read_created_idx ON notifications(is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS brand_trustpilot_reviews_client_status_idx ON brand_trustpilot_reviews(client_id, status);
`;

export async function runMigrations(): Promise<void> {
  await execRawSql(MIGRATION_SQL);
}
