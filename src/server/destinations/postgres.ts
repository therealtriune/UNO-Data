import { Client } from 'pg';
import type { StoredDestination } from '../db/repository.js';

function quoteIdent(ident: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(ident)) {
    throw new Error(`Invalid SQL identifier: "${ident}". Use letters, numbers, and underscores only.`);
  }
  return `"${ident}"`;
}

function buildPgClient(connectionString: string): Client {
  const ssl =
    connectionString.includes('localhost') || connectionString.includes('127.0.0.1')
      ? undefined
      : { rejectUnauthorized: false };
  return new Client({ connectionString, ssl, connectionTimeoutMillis: 10000 });
}

export async function testPostgresDestination(dest: StoredDestination): Promise<{ ok: boolean; message: string }> {
  const connectionString = String(dest.secretConfig.connectionString || '').trim();
  if (!connectionString) throw new Error('PostgreSQL connectionString is required.');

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
  rows: Array<Record<string, unknown>>
): Promise<number> {
  const connectionString = String(dest.secretConfig.connectionString || '').trim();
  if (!connectionString) throw new Error('PostgreSQL connectionString is required.');

  const schemaName = String(dest.config.schema || 'public').trim();
  const tableName = String(dest.config.tableName || 'uno_marketing_metrics').trim();
  const qSchema = quoteIdent(schemaName);
  const qTable = `${qSchema}.${quoteIdent(tableName)}`;

  const client = buildPgClient(connectionString);
  await client.connect();

  try {
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${qSchema}`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS ${qTable} (
        source TEXT NOT NULL,
        account_id TEXT NOT NULL DEFAULT '',
        account_name TEXT NOT NULL DEFAULT '',
        date DATE NOT NULL,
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
        synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (source, account_id, date, campaign_id, adgroup_id, ad_id)
      )
    `);

    if (dest.syncMode === 'replace') {
      await client.query(`TRUNCATE TABLE ${qTable}`);
    }

    const chunkSize = 100;
    for (let i = 0; i < rows.length; i += chunkSize) {
      const chunk = rows.slice(i, i + chunkSize);
      const values: unknown[] = [];
      const tuples: string[] = [];

      chunk.forEach((r, idx) => {
        const base = idx * 21;
        tuples.push(
          `($${base + 1},$${base + 2},$${base + 3},$${base + 4}::date,$${base + 5},$${base + 6},$${base + 7},$${base + 8},$${base + 9},$${base + 10},$${base + 11},$${base + 12},$${base + 13},$${base + 14},$${base + 15},$${base + 16},$${base + 17},$${base + 18},$${base + 19},$${base + 20},$${base + 21})`
        );
        values.push(
          String(r.source || ''),
          String(r.account_id || ''),
          String(r.account_name || ''),
          String(r.date || ''),
          String(r.campaign_id || ''),
          String(r.campaign || ''),
          String(r.adgroup_id || ''),
          String(r.adgroup_name || ''),
          String(r.ad_id || ''),
          String(r.ad_name || ''),
          String(r.channel || ''),
          String(r.currency || 'USD'),
          Number(r.impressions || 0),
          Number(r.clicks || 0),
          Number(r.spend || 0),
          Number(r.conversions || 0),
          Number(r.revenue || 0),
          Number(r.sessions || 0),
          Number(r.users || 0),
          Number(r.pageviews || 0),
          Number(r.leads || 0)
        );
      });

      await client.query(
        `INSERT INTO ${qTable} (
          source, account_id, account_name, date, campaign_id, campaign,
          adgroup_id, adgroup_name, ad_id, ad_name, channel, currency,
          impressions, clicks, spend, conversions, revenue, sessions, users, pageviews, leads
        ) VALUES ${tuples.join(',')}
        ON CONFLICT (source, account_id, date, campaign_id, adgroup_id, ad_id)
        DO UPDATE SET
          account_name = EXCLUDED.account_name,
          campaign = EXCLUDED.campaign,
          adgroup_name = EXCLUDED.adgroup_name,
          ad_name = EXCLUDED.ad_name,
          channel = EXCLUDED.channel,
          currency = EXCLUDED.currency,
          impressions = EXCLUDED.impressions,
          clicks = EXCLUDED.clicks,
          spend = EXCLUDED.spend,
          conversions = EXCLUDED.conversions,
          revenue = EXCLUDED.revenue,
          sessions = EXCLUDED.sessions,
          users = EXCLUDED.users,
          pageviews = EXCLUDED.pageviews,
          leads = EXCLUDED.leads,
          synced_at = NOW()`,
        values
      );
    }

    return rows.length;
  } finally {
    await client.end();
  }
}
