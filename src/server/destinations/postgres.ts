import { Client } from 'pg';
import { resolvePgSslConfig } from '../db/index.js';
import type { StoredDestination } from '../db/repository.js';
import { assertPublicHostname } from '../services/ssrf-guard.js';

export interface WarehouseSyncScope {
  dateFrom?: string;
  dateTo?: string;
  sources?: string[];
}

export interface ExportColumnSpec {
  name: string;
  pgType: string;
  kind: 'text' | 'date' | 'number';
  defaultSql: string;
}

export const POSTGRES_EXPORT_COLUMNS: readonly ExportColumnSpec[] = [
  { name: 'source', pgType: 'TEXT NOT NULL', kind: 'text', defaultSql: "''" },
  { name: 'account_id', pgType: "TEXT NOT NULL DEFAULT ''", kind: 'text', defaultSql: "''" },
  { name: 'account_name', pgType: "TEXT NOT NULL DEFAULT ''", kind: 'text', defaultSql: "''" },
  { name: 'client_name', pgType: "TEXT NOT NULL DEFAULT ''", kind: 'text', defaultSql: "''" },
  { name: 'date', pgType: 'DATE NOT NULL', kind: 'date', defaultSql: 'CURRENT_DATE' },
  { name: 'campaign_group', pgType: "TEXT NOT NULL DEFAULT ''", kind: 'text', defaultSql: "''" },
  { name: 'campaign_id', pgType: "TEXT NOT NULL DEFAULT ''", kind: 'text', defaultSql: "''" },
  { name: 'campaign', pgType: "TEXT NOT NULL DEFAULT ''", kind: 'text', defaultSql: "''" },
  { name: 'objective', pgType: "TEXT NOT NULL DEFAULT ''", kind: 'text', defaultSql: "''" },
  { name: 'buying_type', pgType: "TEXT NOT NULL DEFAULT ''", kind: 'text', defaultSql: "''" },
  { name: 'adgroup_id', pgType: "TEXT NOT NULL DEFAULT ''", kind: 'text', defaultSql: "''" },
  { name: 'adgroup_name', pgType: "TEXT NOT NULL DEFAULT ''", kind: 'text', defaultSql: "''" },
  { name: 'ad_id', pgType: "TEXT NOT NULL DEFAULT ''", kind: 'text', defaultSql: "''" },
  { name: 'ad_name', pgType: "TEXT NOT NULL DEFAULT ''", kind: 'text', defaultSql: "''" },
  { name: 'channel', pgType: "TEXT NOT NULL DEFAULT ''", kind: 'text', defaultSql: "''" },
  { name: 'currency', pgType: "TEXT NOT NULL DEFAULT 'USD'", kind: 'text', defaultSql: "'USD'" },
  { name: 'spend', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'impressions', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'reach', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'frequency', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'clicks', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'unique_clicks', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'link_clicks', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'outbound_clicks', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'landing_page_views', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'engagements', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'reactions', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'comments', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'shares', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'saves', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'follows', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'company_page_clicks', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'other_engagements', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'video_views', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'video_thruplays', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'video_p25', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'video_p50', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'video_p75', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'video_p100', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'conversions', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'post_click_conversions', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'post_view_conversions', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'revenue', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'leads', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'lead_form_opens', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'add_to_cart', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'initiate_checkout', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'complete_registration', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'messaging_conversations', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'sends', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'opens', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'dci_score', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'a11y_score', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'qa_score', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'seo_score', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'issue_count', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'sessions', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'users', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'pageviews', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'ctr', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'link_ctr', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'cpc', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'cost_per_link_click', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'cpm', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'cpa', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'cpl', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'roas', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
  { name: 'engagement_rate', pgType: 'DOUBLE PRECISION NOT NULL DEFAULT 0', kind: 'number', defaultSql: '0' },
];

const PK_COLUMNS = new Set(['source', 'account_id', 'date', 'campaign_id', 'adgroup_id', 'ad_id']);

function quoteIdent(ident: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(ident)) {
    throw new Error(`Invalid SQL identifier: "${ident}". Use letters, numbers, and underscores only.`);
  }
  return `"${ident}"`;
}

export async function validatePostgresDestinationConnectionString(connectionString: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(connectionString.trim());
  } catch {
    throw new Error('PostgreSQL connectionString must be a valid postgres:// or postgresql:// URL.');
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error('PostgreSQL connectionString must use the postgres:// or postgresql:// scheme.');
  }
  if (!parsed.hostname) {
    throw new Error('PostgreSQL connectionString must include a valid host.');
  }
  // Reject loopback, RFC1918, cloud metadata (169.254.0.0/16), CGNAT, and internal hostnames.
  await assertPublicHostname(parsed.hostname);
  return parsed;
}

function buildPgClient(connectionString: string): Client {
  // External warehouse destinations must always verify TLS certificates even if the
  // primary app DATABASE_URL uses DATABASE_SSL_REJECT_UNAUTHORIZED=false (e.g. Railway private CA).
  const ssl = resolvePgSslConfig(connectionString, process.env, { allowInsecureEnv: false });
  return new Client({ connectionString, ssl, connectionTimeoutMillis: 10000 });
}

export function extractPostgresRowValues(r: Record<string, unknown>): unknown[] {
  return POSTGRES_EXPORT_COLUMNS.map((col) => {
    const raw = r[col.name];
    if (col.kind === 'number') {
      const n = Number(raw || 0);
      return Number.isFinite(n) ? n : 0;
    }
    if (col.name === 'currency') {
      return String(raw || 'USD');
    }
    return String(raw || '');
  });
}

export async function testPostgresDestination(dest: StoredDestination): Promise<{ ok: boolean; message: string }> {
  const connectionString = String(dest.secretConfig.connectionString || '').trim();
  if (!connectionString) throw new Error('PostgreSQL connectionString is required.');
  await validatePostgresDestinationConnectionString(connectionString);

  const client = buildPgClient(connectionString);
  await client.connect();
  try {
    const res = await client.query<{ version: string }>('SELECT version()');
    const ver = res.rows[0]?.version?.split(' ').slice(0, 2).join(' ') || 'PostgreSQL';
    return { ok: true, message: `Connected to ${ver}` };
  } finally {
    await client.end();
  }
}

export async function syncToPostgres(
  dest: StoredDestination,
  rows: Array<Record<string, unknown>>,
  scope?: WarehouseSyncScope
): Promise<number> {
  const connectionString = String(dest.secretConfig.connectionString || '').trim();
  if (!connectionString) throw new Error('PostgreSQL connectionString is required.');
  await validatePostgresDestinationConnectionString(connectionString);

  const schemaName = String(dest.config.schema || 'public').trim();
  const tableName = String(dest.config.tableName || 'uno_marketing_metrics').trim();
  const qSchema = quoteIdent(schemaName);
  const qTable = `${qSchema}.${quoteIdent(tableName)}`;

  const client = buildPgClient(connectionString);
  await client.connect();

  try {
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${qSchema}`);
    const columnDefs = POSTGRES_EXPORT_COLUMNS.map((c) => `${c.name} ${c.pgType}`).join(',\n        ');
    await client.query(`
      CREATE TABLE IF NOT EXISTS ${qTable} (
        ${columnDefs},
        synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (source, account_id, date, campaign_id, adgroup_id, ad_id)
      )
    `);

    // Seamlessly add any newly introduced normalized columns to pre-existing warehouse tables
    for (const col of POSTGRES_EXPORT_COLUMNS) {
      if (PK_COLUMNS.has(col.name)) continue;
      await client.query(`ALTER TABLE ${qTable} ADD COLUMN IF NOT EXISTS ${col.name} ${col.pgType}`);
    }

    await client.query('BEGIN');
    try {
      if (dest.syncMode === 'replace') {
        if (scope?.dateFrom && scope?.dateTo) {
          const delParams: unknown[] = [scope.dateFrom, scope.dateTo];
          let delSql = `DELETE FROM ${qTable} WHERE date >= $1::date AND date <= $2::date`;
          if (scope.sources && scope.sources.length > 0) {
            delParams.push(scope.sources);
            delSql += ` AND source = ANY($3::text[])`;
          }
          await client.query(delSql, delParams);
        } else {
          await client.query(`TRUNCATE TABLE ${qTable}`);
        }
      }

      const colNames = POSTGRES_EXPORT_COLUMNS.map((c) => c.name);
      const colCount = colNames.length;
      const updateCols = colNames.filter((n) => !PK_COLUMNS.has(n));
      const updateClause = updateCols.map((n) => `${n} = EXCLUDED.${n}`).join(',\n          ');
      // 63 columns * 50 rows = 3,150 params per batch (safely under Postgres 65,535 param limit)
      const chunkSize = 50;

      for (let i = 0; i < rows.length; i += chunkSize) {
        const chunk = rows.slice(i, i + chunkSize);
        const values: unknown[] = [];
        const tuples: string[] = [];

        chunk.forEach((r, idx) => {
          const base = idx * colCount;
          const placeholders = POSTGRES_EXPORT_COLUMNS.map((col, cIdx) => {
            const p = `$${base + cIdx + 1}`;
            return col.kind === 'date' ? `${p}::date` : p;
          });
          tuples.push(`(${placeholders.join(',')})`);
          values.push(...extractPostgresRowValues(r));
        });

        await client.query(
          `INSERT INTO ${qTable} (${colNames.join(', ')})
           VALUES ${tuples.join(',')}
           ON CONFLICT (source, account_id, date, campaign_id, adgroup_id, ad_id)
           DO UPDATE SET
             ${updateClause},
             synced_at = NOW()`,
          values
        );
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    }

    return rows.length;
  } finally {
    await client.end();
  }
}
