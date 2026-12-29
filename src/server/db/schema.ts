import type { Database } from './index.js';
import { ensureReportingReader } from './reporting-reader.js';
import { refreshAutoReportingViews } from './reporting-views.js';
import { McpOAuthRepository } from './mcp-oauth-repository.js';

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS connections (
  id TEXT PRIMARY KEY,
  connector_id TEXT NOT NULL,
  name TEXT NOT NULL,
  auth_mode TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'connected',
  account_id TEXT,
  account_name TEXT,
  client_name TEXT,
  include_breakdowns BOOLEAN NOT NULL DEFAULT FALSE,
  currency TEXT NOT NULL DEFAULT 'USD',
  lookback_days INTEGER NOT NULL DEFAULT 30,
  encrypted_credentials TEXT NOT NULL,
  last_synced_at TIMESTAMPTZ,
  last_error TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE connections ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE connections ADD COLUMN IF NOT EXISTS client_name TEXT;
ALTER TABLE connections ADD COLUMN IF NOT EXISTS include_breakdowns BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE connections ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'ws_default';

CREATE INDEX IF NOT EXISTS idx_connections_connector ON connections (connector_id);
CREATE INDEX IF NOT EXISTS idx_connections_client ON connections (client_name);
CREATE INDEX IF NOT EXISTS idx_connections_workspace ON connections (workspace_id);

CREATE TABLE IF NOT EXISTS metrics_daily (
  id BIGSERIAL PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  account_id TEXT NOT NULL DEFAULT '',
  account_name TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL,
  campaign_id TEXT NOT NULL DEFAULT '',
  campaign TEXT NOT NULL DEFAULT '',
  adgroup_id TEXT NOT NULL DEFAULT '',
  adgroup_name TEXT NOT NULL DEFAULT '',
  ad_id TEXT NOT NULL DEFAULT '',
  ad_name TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'USD',
  campaign_group TEXT NOT NULL DEFAULT '',
  objective TEXT NOT NULL DEFAULT '',
  buying_type TEXT NOT NULL DEFAULT '',
  impressions DOUBLE PRECISION NOT NULL DEFAULT 0,
  reach DOUBLE PRECISION NOT NULL DEFAULT 0,
  frequency DOUBLE PRECISION NOT NULL DEFAULT 0,
  clicks DOUBLE PRECISION NOT NULL DEFAULT 0,
  unique_clicks DOUBLE PRECISION NOT NULL DEFAULT 0,
  link_clicks DOUBLE PRECISION NOT NULL DEFAULT 0,
  outbound_clicks DOUBLE PRECISION NOT NULL DEFAULT 0,
  landing_page_views DOUBLE PRECISION NOT NULL DEFAULT 0,
  spend DOUBLE PRECISION NOT NULL DEFAULT 0,
  engagements DOUBLE PRECISION NOT NULL DEFAULT 0,
  reactions DOUBLE PRECISION NOT NULL DEFAULT 0,
  comments DOUBLE PRECISION NOT NULL DEFAULT 0,
  shares DOUBLE PRECISION NOT NULL DEFAULT 0,
  saves DOUBLE PRECISION NOT NULL DEFAULT 0,
  follows DOUBLE PRECISION NOT NULL DEFAULT 0,
  company_page_clicks DOUBLE PRECISION NOT NULL DEFAULT 0,
  other_engagements DOUBLE PRECISION NOT NULL DEFAULT 0,
  video_views DOUBLE PRECISION NOT NULL DEFAULT 0,
  video_thruplays DOUBLE PRECISION NOT NULL DEFAULT 0,
  video_p25 DOUBLE PRECISION NOT NULL DEFAULT 0,
  video_p50 DOUBLE PRECISION NOT NULL DEFAULT 0,
  video_p75 DOUBLE PRECISION NOT NULL DEFAULT 0,
  video_p100 DOUBLE PRECISION NOT NULL DEFAULT 0,
  conversions DOUBLE PRECISION NOT NULL DEFAULT 0,
  post_click_conversions DOUBLE PRECISION NOT NULL DEFAULT 0,
  post_view_conversions DOUBLE PRECISION NOT NULL DEFAULT 0,
  revenue DOUBLE PRECISION NOT NULL DEFAULT 0,
  sessions DOUBLE PRECISION NOT NULL DEFAULT 0,
  users DOUBLE PRECISION NOT NULL DEFAULT 0,
  pageviews DOUBLE PRECISION NOT NULL DEFAULT 0,
  leads DOUBLE PRECISION NOT NULL DEFAULT 0,
  lead_form_opens DOUBLE PRECISION NOT NULL DEFAULT 0,
  add_to_cart DOUBLE PRECISION NOT NULL DEFAULT 0,
  initiate_checkout DOUBLE PRECISION NOT NULL DEFAULT 0,
  complete_registration DOUBLE PRECISION NOT NULL DEFAULT 0,
  messaging_conversations DOUBLE PRECISION NOT NULL DEFAULT 0,
  sends DOUBLE PRECISION NOT NULL DEFAULT 0,
  opens DOUBLE PRECISION NOT NULL DEFAULT 0,
  dci_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  a11y_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  qa_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  seo_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  issue_count DOUBLE PRECISION NOT NULL DEFAULT 0,
  raw_json JSONB,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS campaign_group TEXT NOT NULL DEFAULT '';
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS objective TEXT NOT NULL DEFAULT '';
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS buying_type TEXT NOT NULL DEFAULT '';
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS reach DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS frequency DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS unique_clicks DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS link_clicks DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS outbound_clicks DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS landing_page_views DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS engagements DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS reactions DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS comments DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS shares DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS saves DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS follows DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS company_page_clicks DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS other_engagements DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS video_views DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS video_thruplays DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS video_p25 DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS video_p50 DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS video_p75 DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS video_p100 DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS post_click_conversions DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS post_view_conversions DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS lead_form_opens DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS add_to_cart DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS initiate_checkout DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS complete_registration DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS messaging_conversations DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS sends DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS opens DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS dci_score DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS a11y_score DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS qa_score DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS seo_score DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_daily ADD COLUMN IF NOT EXISTS issue_count DOUBLE PRECISION NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX IF NOT EXISTS uq_metrics_daily_grain
  ON metrics_daily (connection_id, source, account_id, date, campaign_id, adgroup_id, ad_id);

CREATE INDEX IF NOT EXISTS idx_metrics_daily_date ON metrics_daily (date);
CREATE INDEX IF NOT EXISTS idx_metrics_daily_source_date ON metrics_daily (source, date);
CREATE INDEX IF NOT EXISTS idx_metrics_daily_account_date ON metrics_daily (account_name, date);
CREATE INDEX IF NOT EXISTS idx_metrics_daily_conn_date ON metrics_daily (connection_id, date);

-- CASCADE drops the auto-generated per-client/per-platform views (reporting-views.ts), which are
-- recreated by refreshAutoReportingViews() at the end of runMigrations().
DROP VIEW IF EXISTS uno_looker_metrics CASCADE;
CREATE VIEW uno_looker_metrics AS
SELECT
  m.date::date AS date,
  m.source,
  m.channel,
  m.account_id,
  m.account_name,
  m.campaign_group,
  m.campaign_id,
  m.campaign,
  m.objective,
  m.buying_type,
  m.adgroup_id,
  m.adgroup_name,
  m.ad_id,
  m.ad_name,
  m.currency,
  m.spend,
  m.impressions,
  m.reach,
  m.frequency,
  m.clicks,
  m.unique_clicks,
  m.link_clicks,
  m.outbound_clicks,
  m.landing_page_views,
  m.engagements,
  m.reactions,
  m.comments,
  m.shares,
  m.saves,
  m.follows,
  m.company_page_clicks,
  m.other_engagements,
  m.video_views,
  m.video_thruplays,
  m.video_p25,
  m.video_p50,
  m.video_p75,
  m.video_p100,
  m.leads,
  m.lead_form_opens,
  m.conversions,
  m.post_click_conversions,
  m.post_view_conversions,
  m.revenue,
  m.add_to_cart,
  m.initiate_checkout,
  m.complete_registration,
  m.messaging_conversations,
  m.sends,
  m.opens,
  m.dci_score,
  m.a11y_score,
  m.qa_score,
  m.seo_score,
  m.issue_count,
  m.sessions,
  m.users,
  m.pageviews,
  COALESCE(c.client_name, '') AS client_name,
  COALESCE(c.workspace_id, 'ws_default') AS workspace_id
FROM metrics_daily m
LEFT JOIN connections c ON c.id = m.connection_id;

CREATE TABLE IF NOT EXISTS metrics_breakdowns (
  id BIGSERIAL PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  account_id TEXT NOT NULL DEFAULT '',
  account_name TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL,
  breakdown_type TEXT NOT NULL,
  dimension_1 TEXT NOT NULL DEFAULT '',
  dimension_2 TEXT NOT NULL DEFAULT '',
  thumbnail_url TEXT NOT NULL DEFAULT '',
  campaign_id TEXT NOT NULL DEFAULT '',
  campaign TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'USD',
  spend DOUBLE PRECISION NOT NULL DEFAULT 0,
  impressions DOUBLE PRECISION NOT NULL DEFAULT 0,
  reach DOUBLE PRECISION NOT NULL DEFAULT 0,
  clicks DOUBLE PRECISION NOT NULL DEFAULT 0,
  conversions DOUBLE PRECISION NOT NULL DEFAULT 0,
  revenue DOUBLE PRECISION NOT NULL DEFAULT 0,
  leads DOUBLE PRECISION NOT NULL DEFAULT 0,
  sessions DOUBLE PRECISION NOT NULL DEFAULT 0,
  users DOUBLE PRECISION NOT NULL DEFAULT 0,
  pageviews DOUBLE PRECISION NOT NULL DEFAULT 0,
  engagements DOUBLE PRECISION NOT NULL DEFAULT 0,
  reactions DOUBLE PRECISION NOT NULL DEFAULT 0,
  comments DOUBLE PRECISION NOT NULL DEFAULT 0,
  shares DOUBLE PRECISION NOT NULL DEFAULT 0,
  video_views DOUBLE PRECISION NOT NULL DEFAULT 0,
  position_sum DOUBLE PRECISION NOT NULL DEFAULT 0,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE metrics_breakdowns ADD COLUMN IF NOT EXISTS thumbnail_url TEXT NOT NULL DEFAULT '';
ALTER TABLE metrics_breakdowns ADD COLUMN IF NOT EXISTS engagements DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_breakdowns ADD COLUMN IF NOT EXISTS reactions DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_breakdowns ADD COLUMN IF NOT EXISTS comments DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_breakdowns ADD COLUMN IF NOT EXISTS shares DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE metrics_breakdowns ADD COLUMN IF NOT EXISTS video_views DOUBLE PRECISION NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX IF NOT EXISTS uq_metrics_breakdowns_grain
  ON metrics_breakdowns (connection_id, source, account_id, date, breakdown_type, dimension_1, dimension_2, campaign_id);

CREATE INDEX IF NOT EXISTS idx_metrics_breakdowns_type_date ON metrics_breakdowns (breakdown_type, date);
CREATE INDEX IF NOT EXISTS idx_metrics_breakdowns_source_type_date ON metrics_breakdowns (source, breakdown_type, date);

DROP VIEW IF EXISTS uno_looker_breakdowns;
CREATE VIEW uno_looker_breakdowns AS
SELECT
  b.date::date AS date,
  COALESCE(c.client_name, '') AS client_name,
  b.source,
  b.account_id,
  b.account_name,
  b.breakdown_type,
  b.dimension_1,
  b.dimension_2,
  b.thumbnail_url,
  b.campaign_id,
  b.campaign,
  b.currency,
  b.spend,
  b.impressions,
  b.reach,
  b.clicks,
  b.conversions,
  b.revenue,
  b.leads,
  b.sessions,
  b.users,
  b.pageviews,
  b.engagements,
  b.reactions,
  b.comments,
  b.shares,
  b.video_views,
  b.position_sum,
  CASE WHEN b.impressions > 0 THEN ROUND((b.position_sum / b.impressions)::numeric, 2)::double precision ELSE 0 END AS avg_position,
  COALESCE(c.workspace_id, 'ws_default') AS workspace_id
FROM metrics_breakdowns b
LEFT JOIN connections c ON c.id = b.connection_id;

CREATE TABLE IF NOT EXISTS destinations (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  encrypted_config TEXT NOT NULL,
  public_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_filter JSONB NOT NULL DEFAULT '[]'::jsonb,
  date_preset TEXT NOT NULL DEFAULT 'last_30d',
  sync_mode TEXT NOT NULL DEFAULT 'replace',
  last_synced_at TIMESTAMPTZ,
  last_error TEXT,
  last_row_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS schedules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  cron_expression TEXT NOT NULL,
  lookback_days INTEGER NOT NULL DEFAULT 7,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_run_at TIMESTAMPTZ,
  last_status TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id TEXT PRIMARY KEY,
  run_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  target_name TEXT NOT NULL,
  connector_or_dest TEXT NOT NULL,
  trigger TEXT NOT NULL,
  status TEXT NOT NULL,
  rows_processed INTEGER NOT NULL DEFAULT 0,
  date_from TEXT,
  date_to TEXT,
  duration_ms INTEGER,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_sync_runs_started ON sync_runs (started_at DESC);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes JSONB NOT NULL DEFAULT '["read"]'::jsonb,
  allowed_clients JSONB NOT NULL DEFAULT '[]'::jsonb,
  allowed_accounts JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS allowed_clients JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS allowed_accounts JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,
  connector_id TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS dashboards (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  client_scope TEXT,
  account_scope JSONB NOT NULL DEFAULT '[]'::jsonb,
  default_date_preset TEXT NOT NULL DEFAULT 'last_30d',
  layout_mode TEXT NOT NULL DEFAULT 'landscape_16_9',
  is_public_link BOOLEAN NOT NULL DEFAULT FALSE,
  link_passcode_hash TEXT,
  theme_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  pages_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_views INTEGER NOT NULL DEFAULT 0,
  last_viewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE dashboards ADD COLUMN IF NOT EXISTS account_scope JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE dashboards ADD COLUMN IF NOT EXISTS render_mode TEXT NOT NULL DEFAULT 'studio_widgets';
ALTER TABLE dashboards ADD COLUMN IF NOT EXISTS html_code TEXT NOT NULL DEFAULT '';
ALTER TABLE dashboards ADD COLUMN IF NOT EXISTS chat_history_json JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE dashboards ADD COLUMN IF NOT EXISTS versions_json JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_dashboards_slug ON dashboards (slug);
CREATE INDEX IF NOT EXISTS idx_dashboards_render_mode ON dashboards (render_mode);

CREATE TABLE IF NOT EXISTS llm_providers (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  auth_mode TEXT NOT NULL DEFAULT 'api_key',
  label TEXT NOT NULL,
  model TEXT NOT NULL,
  base_url TEXT,
  encrypted_api_key TEXT NOT NULL,
  key_hint TEXT NOT NULL DEFAULT '',
  account_email TEXT,
  token_expires_at TIMESTAMPTZ,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  last_tested_at TIMESTAMPTZ,
  last_test_status TEXT,
  last_test_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE llm_providers ADD COLUMN IF NOT EXISTS auth_mode TEXT NOT NULL DEFAULT 'api_key';
ALTER TABLE llm_providers ADD COLUMN IF NOT EXISTS account_email TEXT;
ALTER TABLE llm_providers ADD COLUMN IF NOT EXISTS token_expires_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_llm_providers_default ON llm_providers (is_default DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS dashboard_shares (
  id TEXT PRIMARY KEY,
  dashboard_id TEXT NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'viewer',
  client_scope_override TEXT,
  invited_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_viewed_at TIMESTAMPTZ,
  view_count INTEGER NOT NULL DEFAULT 0,
  UNIQUE (dashboard_id, email)
);

CREATE INDEX IF NOT EXISTS idx_dashboard_shares_dash ON dashboard_shares (dashboard_id);

CREATE TABLE IF NOT EXISTS dashboard_auth_codes (
  id TEXT PRIMARY KEY,
  dashboard_id TEXT NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  magic_token_hash TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE dashboard_auth_codes ADD COLUMN IF NOT EXISTS failed_attempts INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_dashboard_auth_codes_lookup ON dashboard_auth_codes (dashboard_id, email);

CREATE TABLE IF NOT EXISTS fx_rates (
  currency TEXT PRIMARY KEY,
  rate_to_usd DOUBLE PRECISION NOT NULL,
  source TEXT NOT NULL DEFAULT 'fallback',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS metrics_period_rollups (
  id BIGSERIAL PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  account_id TEXT NOT NULL DEFAULT '',
  account_name TEXT NOT NULL DEFAULT '',
  date_from TEXT NOT NULL,
  date_to TEXT NOT NULL,
  reach DOUBLE PRECISION NOT NULL DEFAULT 0,
  users DOUBLE PRECISION NOT NULL DEFAULT 0,
  unique_clicks DOUBLE PRECISION NOT NULL DEFAULT 0,
  frequency DOUBLE PRECISION NOT NULL DEFAULT 0,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_metrics_period_rollups_grain
  ON metrics_period_rollups (connection_id, source, account_id, date_from, date_to);

CREATE INDEX IF NOT EXISTS idx_metrics_period_rollups_range
  ON metrics_period_rollups (date_from, date_to);

CREATE TABLE IF NOT EXISTS commerce_orders (
  id BIGSERIAL PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  account_id TEXT NOT NULL DEFAULT '',
  account_name TEXT NOT NULL DEFAULT '',
  order_id TEXT NOT NULL,
  order_date TEXT NOT NULL,
  ordered_at TIMESTAMPTZ,
  currency TEXT NOT NULL DEFAULT 'USD',
  gross_revenue DOUBLE PRECISION NOT NULL DEFAULT 0,
  net_revenue DOUBLE PRECISION NOT NULL DEFAULT 0,
  refunded_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  customer_hash TEXT NOT NULL DEFAULT '',
  is_new_customer BOOLEAN NOT NULL DEFAULT FALSE,
  utm_source TEXT NOT NULL DEFAULT '',
  utm_medium TEXT NOT NULL DEFAULT '',
  utm_campaign TEXT NOT NULL DEFAULT '',
  utm_content TEXT NOT NULL DEFAULT '',
  utm_term TEXT NOT NULL DEFAULT '',
  click_id_type TEXT NOT NULL DEFAULT '',
  click_id TEXT NOT NULL DEFAULT '',
  referring_domain TEXT NOT NULL DEFAULT '',
  attributed_channel TEXT NOT NULL DEFAULT 'Direct / Unattributed',
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_commerce_orders_grain
  ON commerce_orders (connection_id, source, order_id);

CREATE INDEX IF NOT EXISTS idx_commerce_orders_date
  ON commerce_orders (order_date);

CREATE INDEX IF NOT EXISTS idx_commerce_orders_channel_date
  ON commerce_orders (attributed_channel, order_date);

CREATE TABLE IF NOT EXISTS survey_responses (
  id BIGSERIAL PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_default',
  client_name TEXT NOT NULL DEFAULT '',
  source_platform TEXT NOT NULL DEFAULT 'webhook',
  order_id TEXT NOT NULL DEFAULT '',
  response_id TEXT NOT NULL,
  response_date TEXT NOT NULL,
  raw_answer TEXT NOT NULL,
  normalized_channel TEXT NOT NULL,
  order_revenue DOUBLE PRECISION NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  is_new_customer BOOLEAN NOT NULL DEFAULT TRUE,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_survey_responses_date
  ON survey_responses (response_date);

CREATE INDEX IF NOT EXISTS idx_survey_responses_client_date
  ON survey_responses (client_name, response_date);

CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Multi-tenant Users, Workspaces, RBAC Memberships, Invitations, Sessions & Auth Tokens
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  password_hash TEXT,
  google_sub TEXT UNIQUE,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  is_super_admin BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_login_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email));

CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  owner_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  brand_color TEXT,
  logo_url TEXT,
  theme_preset TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS theme_preset TEXT;

INSERT INTO workspaces (id, name, slug)
VALUES ('ws_default', 'UNO Workspace', 'uno-workspace')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS workspace_members (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',
  client_scope TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_workspace_members_user ON workspace_members (user_id);
CREATE INDEX IF NOT EXISTS idx_workspace_members_ws ON workspace_members (workspace_id);

CREATE TABLE IF NOT EXISTS workspace_invitations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  client_scope TEXT,
  token_hash TEXT NOT NULL UNIQUE,
  invited_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workspace_invitations_ws ON workspace_invitations (workspace_id);
CREATE INDEX IF NOT EXISTS idx_workspace_invitations_email ON workspace_invitations (LOWER(email));

CREATE TABLE IF NOT EXISTS user_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  active_workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
  token_hash TEXT NOT NULL UNIQUE,
  user_agent TEXT,
  ip_address TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires ON user_sessions (expires_at);

CREATE TABLE IF NOT EXISTS auth_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_auth_tokens_user_purpose ON auth_tokens (user_id, purpose);

CREATE TABLE IF NOT EXISTS waitlist_entries (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  company TEXT NOT NULL DEFAULT '',
  use_case TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'web',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  invited_workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
  invited_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_waitlist_entries_email ON waitlist_entries (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_waitlist_entries_status_created ON waitlist_entries (status, created_at DESC);

-- Zero-loss tenant scoping for all existing workspace resources
ALTER TABLE destinations ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'ws_default';
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'ws_default';
ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'ws_default';
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'ws_default';
ALTER TABLE oauth_states ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'ws_default';
ALTER TABLE dashboards ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'ws_default';
ALTER TABLE llm_providers ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'ws_default';
ALTER TABLE survey_responses ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'ws_default';

CREATE INDEX IF NOT EXISTS idx_destinations_workspace ON destinations (workspace_id);
CREATE INDEX IF NOT EXISTS idx_schedules_workspace ON schedules (workspace_id);
CREATE INDEX IF NOT EXISTS idx_sync_runs_workspace ON sync_runs (workspace_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_api_keys_workspace ON api_keys (workspace_id);
CREATE INDEX IF NOT EXISTS idx_dashboards_workspace ON dashboards (workspace_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_llm_providers_workspace ON llm_providers (workspace_id, is_default DESC);
CREATE INDEX IF NOT EXISTS idx_survey_responses_workspace ON survey_responses (workspace_id, response_date);
DROP INDEX IF EXISTS uq_survey_responses_grain;
CREATE UNIQUE INDEX IF NOT EXISTS uq_survey_responses_ws_grain
  ON survey_responses (workspace_id, client_name, source_platform, response_id);

-- MCP OAuth 2.1 (Dynamic Client Registration, PKCE Authorization Codes, Access/Refresh Tokens)
CREATE TABLE IF NOT EXISTS mcp_oauth_clients (
  client_id TEXT PRIMARY KEY,
  client_secret_hash TEXT,
  client_name TEXT NOT NULL DEFAULT 'MCP Client',
  redirect_uris JSONB NOT NULL DEFAULT '[]'::jsonb,
  grant_types JSONB NOT NULL DEFAULT '["authorization_code","refresh_token"]'::jsonb,
  response_types JSONB NOT NULL DEFAULT '["code"]'::jsonb,
  token_endpoint_auth_method TEXT NOT NULL DEFAULT 'none',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS mcp_oauth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES mcp_oauth_clients(client_id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  code_challenge_method TEXT NOT NULL DEFAULT 'S256',
  scope TEXT NOT NULL DEFAULT 'mcp:read',
  allowed_clients JSONB NOT NULL DEFAULT '[]'::jsonb,
  resource TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mcp_oauth_codes_expires ON mcp_oauth_codes (expires_at);

CREATE TABLE IF NOT EXISTS mcp_oauth_tokens (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES mcp_oauth_clients(client_id) ON DELETE CASCADE,
  client_name TEXT NOT NULL DEFAULT 'MCP Client',
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  access_token_hash TEXT NOT NULL UNIQUE,
  refresh_token_hash TEXT UNIQUE,
  scope TEXT NOT NULL DEFAULT 'mcp:read',
  allowed_clients JSONB NOT NULL DEFAULT '[]'::jsonb,
  access_expires_at TIMESTAMPTZ NOT NULL,
  refresh_expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mcp_oauth_tokens_ws ON mcp_oauth_tokens (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mcp_oauth_tokens_user ON mcp_oauth_tokens (user_id, created_at DESC);
-- Grace window: the access token replaced by a refresh stays valid until its own expiry,
-- so requests already in flight (e.g. parallel Looker Studio chart queries) don't fail mid-rotation.
ALTER TABLE mcp_oauth_tokens ADD COLUMN IF NOT EXISTS prev_access_token_hash TEXT;
ALTER TABLE mcp_oauth_tokens ADD COLUMN IF NOT EXISTS prev_access_expires_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_mcp_oauth_tokens_prev_access ON mcp_oauth_tokens (prev_access_token_hash);
ALTER TABLE users ADD COLUMN IF NOT EXISTS preferences_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret_enc TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_recovery_hashes JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enrolled_at TIMESTAMPTZ;
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS security_policy JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS encrypted_alert_webhook_url TEXT;
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS alert_webhook_hint TEXT;

-- Shared OAuth Grants (Auth Profiles): one encrypted OAuth login powers N client accounts
CREATE TABLE IF NOT EXISTS oauth_grants (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  connector_id TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  account_hint TEXT,
  token_fingerprint TEXT,
  encrypted_tokens TEXT NOT NULL,
  expires_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'active',
  last_refreshed_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_oauth_grants_ws_connector
  ON oauth_grants (workspace_id, connector_id, updated_at DESC);

ALTER TABLE connections ADD COLUMN IF NOT EXISTS consecutive_failures INTEGER NOT NULL DEFAULT 0;
ALTER TABLE connections ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ;
ALTER TABLE connections ADD COLUMN IF NOT EXISTS oauth_grant_id TEXT REFERENCES oauth_grants(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_connections_oauth_grant ON connections (oauth_grant_id);
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Append-only security & compliance audit log
CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT,
  actor_user_id TEXT,
  actor_email TEXT,
  actor_mode TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  outcome TEXT NOT NULL DEFAULT 'success',
  ip_address TEXT,
  user_agent TEXT,
  request_id TEXT,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_ws_created ON audit_logs (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created ON audit_logs (action, created_at DESC);

-- Shared PostgreSQL-backed rate limiting buckets
CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_reset ON rate_limit_buckets (reset_at);

-- WebAuthn / FIDO2 Passkeys (passwordless + phishing-resistant MFA)
CREATE TABLE IF NOT EXISTS user_passkeys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL UNIQUE,
  public_key TEXT NOT NULL,
  counter BIGINT NOT NULL DEFAULT 0,
  device_type TEXT NOT NULL DEFAULT 'singleDevice',
  backed_up BOOLEAN NOT NULL DEFAULT FALSE,
  transports_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  label TEXT NOT NULL DEFAULT 'Passkey',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_user_passkeys_user ON user_passkeys (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS webauthn_challenges (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL,
  challenge TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_webauthn_challenges_expires ON webauthn_challenges (expires_at);

-- Live Budget Sync (Google Sheets monthly/daily budgets + Google Ads API campaign_budget.amount_micros)
CREATE TABLE IF NOT EXISTS budget_sheets (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_default',
  name TEXT NOT NULL,
  spreadsheet_id TEXT NOT NULL,
  sheet_tab TEXT NOT NULL,
  daily_upload_tab TEXT,
  default_source TEXT NOT NULL DEFAULT 'google_ads',
  default_account_name TEXT,
  campaign_map_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  auth_mode TEXT NOT NULL DEFAULT 'service_account',
  secret_config_enc TEXT,
  sync_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_synced_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_budget_sheets_ws ON budget_sheets (workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS campaign_budgets (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'ws_default',
  source TEXT NOT NULL,
  account_id TEXT NOT NULL DEFAULT '',
  account_name TEXT NOT NULL DEFAULT '',
  campaign TEXT NOT NULL,
  sheet_name TEXT,
  month TEXT NOT NULL DEFAULT '', -- YYYY-MM for monthly sheet budgets, '' for platform live daily budget snapshot
  monthly_budget DOUBLE PRECISION NOT NULL DEFAULT 0,
  sheet_daily_upload DOUBLE PRECISION NOT NULL DEFAULT 0,
  platform_daily_budget DOUBLE PRECISION,
  currency TEXT NOT NULL DEFAULT 'USD',
  channel_type TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  ends_after_month TEXT,
  budget_source TEXT NOT NULL DEFAULT 'google_sheet',
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_campaign_budgets_unique
  ON campaign_budgets (workspace_id, source, campaign, month);
CREATE INDEX IF NOT EXISTS idx_campaign_budgets_ws_month
  ON campaign_budgets (workspace_id, month);
`;

const LEGACY_FOOTER_DEFAULTS = [
  'Prepared by UNO Marketing Creative · Live data via UNO Data',
  'Confidential Executive Performance Report · Powered by UNO Data',
  'Live Marketing Performance Report · UNO Data',
  'Client Performance Briefing · UNO Marketing Creative',
  'Live Performance Dashboard · UNO Data',
  'UNO Marketing Creative · Confidential Client Report',
];

export async function runMigrations(db: Database): Promise<void> {
  await db.exec(SCHEMA_SQL);

  // Enforce immutability of audit_logs via database trigger on PostgreSQL deployments.
  if (db.driver === 'postgres') {
    await db.exec(`
      CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
      RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'audit_logs is append-only; % operations are prohibited', TG_OP;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS audit_logs_immutable ON audit_logs;
      CREATE TRIGGER audit_logs_immutable
        BEFORE UPDATE OR DELETE ON audit_logs
        FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();
    `);
  }

  // One-time cleanup: strip old autopopulated brandName/footerText from dashboards created before presets were cleared
  const migId = '20261215_clear_legacy_dashboard_brand_footer';
  const check = await db.query<{ id: string }>('SELECT id FROM schema_migrations WHERE id = $1', [migId]);
  if (check.rows.length === 0) {
    await db.query(
      `UPDATE dashboards
       SET theme_json = jsonb_set(theme_json, '{brandName}', '""'::jsonb, true)
       WHERE theme_json->>'brandName' = 'UNO Marketing Creative'`
    );
    await db.query(
      `UPDATE dashboards
       SET theme_json = jsonb_set(theme_json, '{footerText}', '""'::jsonb, true)
       WHERE theme_json->>'footerText' = ANY($1::text[])`,
      [LEGACY_FOOTER_DEFAULTS]
    );
    await db.query('INSERT INTO schema_migrations (id) VALUES ($1) ON CONFLICT (id) DO NOTHING', [migId]);
  }

  // One-time migration: enable granular geo/device/demographic breakdowns for existing breakdown-capable connections
  const bdMigId = '20261217_enable_breakdowns_for_supported_connectors';
  const bdCheck = await db.query<{ id: string }>('SELECT id FROM schema_migrations WHERE id = $1', [bdMigId]);
  if (bdCheck.rows.length === 0) {
    await db.query(
      `UPDATE connections
       SET include_breakdowns = TRUE
       WHERE connector_id IN ('meta_ads', 'google_ads', 'microsoft_ads', 'ga4', 'google_search_console', 'youtube_analytics', 'meta_organic')`
    );
    await db.query('INSERT INTO schema_migrations (id) VALUES ($1) ON CONFLICT (id) DO NOTHING', [bdMigId]);
  }

  // One-time migration: enable post-level content breakdowns for existing LinkedIn Organic connections
  const liBdMigId = '20261229_enable_breakdowns_for_linkedin_organic';
  const liBdCheck = await db.query<{ id: string }>('SELECT id FROM schema_migrations WHERE id = $1', [liBdMigId]);
  if (liBdCheck.rows.length === 0) {
    await db.query(
      `UPDATE connections
       SET include_breakdowns = TRUE
       WHERE connector_id = 'linkedin_organic'`
    );
    await db.query('INSERT INTO schema_migrations (id) VALUES ($1) ON CONFLICT (id) DO NOTHING', [liBdMigId]);
  }

  // Built-in OAuth clients (e.g. the Looker Studio connector) must exist before tokens reference them.
  await new McpOAuthRepository(db).ensureBuiltInClients();

  // Reporting views are dropped/recreated above (which wipes grants), so re-provision the
  // read-only BI login (LOOKER_READER_PASSWORD) after every migration run.
  await ensureReportingReader(db);
  // Pickable per-client / per-platform views for BI tools (only scanned when cross-tenant SQL reader is enabled).
  await refreshAutoReportingViews(db, { requireCrossTenantEnabled: true });
}
