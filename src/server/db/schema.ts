import type { Database } from './index.js';

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS connections (
  id TEXT PRIMARY KEY,
  connector_id TEXT NOT NULL,
  name TEXT NOT NULL,
  auth_mode TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'connected',
  account_id TEXT,
  account_name TEXT,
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

CREATE INDEX IF NOT EXISTS idx_connections_connector ON connections (connector_id);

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
  impressions DOUBLE PRECISION NOT NULL DEFAULT 0,
  clicks DOUBLE PRECISION NOT NULL DEFAULT 0,
  spend DOUBLE PRECISION NOT NULL DEFAULT 0,
  conversions DOUBLE PRECISION NOT NULL DEFAULT 0,
  revenue DOUBLE PRECISION NOT NULL DEFAULT 0,
  sessions DOUBLE PRECISION NOT NULL DEFAULT 0,
  users DOUBLE PRECISION NOT NULL DEFAULT 0,
  pageviews DOUBLE PRECISION NOT NULL DEFAULT 0,
  leads DOUBLE PRECISION NOT NULL DEFAULT 0,
  raw_json JSONB,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_metrics_daily_grain
  ON metrics_daily (connection_id, source, account_id, date, campaign_id, adgroup_id, ad_id);

CREATE INDEX IF NOT EXISTS idx_metrics_daily_date ON metrics_daily (date);
CREATE INDEX IF NOT EXISTS idx_metrics_daily_source_date ON metrics_daily (source, date);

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
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,
  connector_id TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

export async function runMigrations(db: Database): Promise<void> {
  await db.exec(SCHEMA_SQL);
}
