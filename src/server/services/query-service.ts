import type { ConnectorId, OverviewData } from '../../shared/types.js';
import { DEFAULT_WINDSOR_FIELDS, FIELD_CATALOG, resolveDateRange } from '../../shared/fields.js';
import { isConnectorId } from '../../shared/connectors.js';
import type { Repository } from '../db/repository.js';

export interface MetricsQueryOptions {
  sources?: string[];
  accounts?: string[];
  datePreset?: string;
  dateFrom?: string;
  dateTo?: string;
  fields?: string[];
  groupBy?: string[];
  limit?: number;
  offset?: number;
}

const VALID_FIELD_IDS = new Set(FIELD_CATALOG.map((f) => f.id));
const DIMENSION_FIELD_IDS = new Set(FIELD_CATALOG.filter((f) => f.kind === 'dimension').map((f) => f.id));

function safeDiv(num: number, den: number, multiplier = 1): number {
  if (!den || !Number.isFinite(den)) return 0;
  return Number(((num / den) * multiplier).toFixed(4));
}

export function attachDerivedMetrics(row: Record<string, unknown>): Record<string, unknown> {
  const spend = Number(row.spend || 0);
  const impressions = Number(row.impressions || 0);
  const clicks = Number(row.clicks || 0);
  const conversions = Number(row.conversions || 0);
  const revenue = Number(row.revenue || 0);
  const sessions = Number(row.sessions || 0);
  const convBase = clicks > 0 ? clicks : sessions;

  return {
    ...row,
    spend: Number(spend.toFixed(2)),
    revenue: Number(revenue.toFixed(2)),
    impressions: Math.round(impressions),
    clicks: Math.round(clicks),
    conversions: Number(conversions.toFixed(2)),
    sessions: Math.round(sessions),
    users: Math.round(Number(row.users || 0)),
    pageviews: Math.round(Number(row.pageviews || 0)),
    leads: Math.round(Number(row.leads || 0)),
    ctr: safeDiv(clicks, impressions, 100),
    cpc: safeDiv(spend, clicks),
    cpm: safeDiv(spend, impressions, 1000),
    cpa: safeDiv(spend, conversions),
    roas: safeDiv(revenue, spend),
    conversion_rate: safeDiv(conversions, convBase, 100),
    aov: safeDiv(revenue, conversions),
  };
}

export function serializeToCsv(rows: Array<Record<string, unknown>>, fields: string[]): string {
  const escapeCell = (val: unknown): string => {
    if (val === null || val === undefined) return '';
    const str = String(val);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [fields.map(escapeCell).join(',')];
  for (const row of rows) {
    lines.push(fields.map((f) => escapeCell(row[f])).join(','));
  }
  return lines.join('\r\n');
}

export function serializeToNdjson(rows: Array<Record<string, unknown>>): string {
  return rows.map((r) => JSON.stringify(r)).join('\n');
}

export class QueryService {
  constructor(private readonly repo: Repository) {}

  async queryMetrics(options: MetricsQueryOptions): Promise<{
    rows: Array<Record<string, unknown>>;
    fields: string[];
    dateFrom: string;
    dateTo: string;
    total: number;
  }> {
    const { dateFrom, dateTo } = resolveDateRange(options.datePreset, options.dateFrom, options.dateTo);

    const requestedFields = (options.fields && options.fields.length > 0 ? options.fields : DEFAULT_WINDSOR_FIELDS)
      .map((f) => f.trim())
      .filter((f) => VALID_FIELD_IDS.has(f));
    const fields = requestedFields.length > 0 ? requestedFields : DEFAULT_WINDSOR_FIELDS;

    const validSources = (options.sources || [])
      .map((s) => s.trim())
      .filter((s) => s && s !== 'all' && isConnectorId(s));

    const validAccounts = (options.accounts || []).map((a) => a.trim()).filter(Boolean);

    const where: string[] = ['date >= $1', 'date <= $2'];
    const params: unknown[] = [dateFrom, dateTo];

    if (validSources.length > 0) {
      params.push(validSources);
      where.push(`source = ANY($${params.length}::text[])`);
    }

    if (validAccounts.length > 0) {
      params.push(validAccounts);
      where.push(`(account_id = ANY($${params.length}::text[]) OR account_name = ANY($${params.length}::text[]))`);
    }

    const whereSql = where.join(' AND ');
    const limit = Math.min(Math.max(Number(options.limit || 10000), 1), 100000);
    const offset = Math.max(Number(options.offset || 0), 0);

    const groupDimensions = (options.groupBy || [])
      .map((g) => g.trim())
      .filter((g) => DIMENSION_FIELD_IDS.has(g));

    let rawRows: Array<Record<string, unknown>>;

    if (groupDimensions.length > 0) {
      const groupCols = groupDimensions.join(', ');
      const sql = `
        SELECT
          ${groupCols},
          SUM(impressions) AS impressions,
          SUM(clicks) AS clicks,
          SUM(spend) AS spend,
          SUM(conversions) AS conversions,
          SUM(revenue) AS revenue,
          SUM(sessions) AS sessions,
          SUM(users) AS users,
          SUM(pageviews) AS pageviews,
          SUM(leads) AS leads
        FROM metrics_daily
        WHERE ${whereSql}
        GROUP BY ${groupCols}
        ORDER BY ${groupDimensions.includes('date') ? 'date DESC' : 'SUM(spend) DESC, SUM(revenue) DESC'}
        LIMIT ${limit} OFFSET ${offset}
      `;
      const res = await this.repo.db.query<Record<string, unknown>>(sql, params);
      rawRows = res.rows;
    } else {
      const sql = `
        SELECT
          date, source, channel, account_id, account_name,
          campaign_id, campaign, adgroup_id, adgroup_name, ad_id, ad_name, currency,
          impressions, clicks, spend, conversions, revenue, sessions, users, pageviews, leads
        FROM metrics_daily
        WHERE ${whereSql}
        ORDER BY date DESC, spend DESC, revenue DESC
        LIMIT ${limit} OFFSET ${offset}
      `;
      const res = await this.repo.db.query<Record<string, unknown>>(sql, params);
      rawRows = res.rows;
    }

    const projected = rawRows.map((raw) => {
      const enriched = attachDerivedMetrics(raw);
      const out: Record<string, unknown> = {};
      for (const f of fields) {
        out[f] = enriched[f] ?? '';
      }
      return out;
    });

    return {
      rows: projected,
      fields,
      dateFrom,
      dateTo,
      total: projected.length,
    };
  }

  async getOverview(datePreset = 'last_30d'): Promise<OverviewData> {
    const { dateFrom, dateTo } = resolveDateRange(datePreset);

    const [kpiRes, byDateRes, bySourceRes, connCount, destCount, schedCount, totalRowsRes, recentRuns] =
      await Promise.all([
        this.repo.db.query<Record<string, unknown>>(
          `SELECT
            COALESCE(SUM(spend), 0) AS spend,
            COALESCE(SUM(revenue), 0) AS revenue,
            COALESCE(SUM(impressions), 0) AS impressions,
            COALESCE(SUM(clicks), 0) AS clicks,
            COALESCE(SUM(conversions), 0) AS conversions,
            COALESCE(SUM(sessions), 0) AS sessions,
            COALESCE(SUM(leads), 0) AS leads
          FROM metrics_daily
          WHERE date >= $1 AND date <= $2`,
          [dateFrom, dateTo]
        ),
        this.repo.db.query<Record<string, unknown>>(
          `SELECT
            date,
            COALESCE(SUM(spend), 0) AS spend,
            COALESCE(SUM(revenue), 0) AS revenue,
            COALESCE(SUM(clicks), 0) AS clicks,
            COALESCE(SUM(impressions), 0) AS impressions,
            COALESCE(SUM(conversions), 0) AS conversions,
            COALESCE(SUM(sessions), 0) AS sessions
          FROM metrics_daily
          WHERE date >= $1 AND date <= $2
          GROUP BY date
          ORDER BY date ASC`,
          [dateFrom, dateTo]
        ),
        this.repo.db.query<Record<string, unknown>>(
          `SELECT
            source,
            COALESCE(SUM(spend), 0) AS spend,
            COALESCE(SUM(revenue), 0) AS revenue,
            COALESCE(SUM(clicks), 0) AS clicks,
            COALESCE(SUM(impressions), 0) AS impressions,
            COALESCE(SUM(conversions), 0) AS conversions,
            COALESCE(SUM(sessions), 0) AS sessions,
            COALESCE(SUM(leads), 0) AS leads
          FROM metrics_daily
          WHERE date >= $1 AND date <= $2
          GROUP BY source
          ORDER BY SUM(spend) DESC, SUM(revenue) DESC`,
          [dateFrom, dateTo]
        ),
        this.repo.db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM connections'),
        this.repo.db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM destinations'),
        this.repo.db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM schedules WHERE enabled = TRUE'),
        this.repo.db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM metrics_daily'),
        this.repo.listSyncRuns(10),
      ]);

    const k = kpiRes.rows[0] || {};
    const spend = Number(Number(k.spend || 0).toFixed(2));
    const revenue = Number(Number(k.revenue || 0).toFixed(2));
    const impressions = Math.round(Number(k.impressions || 0));
    const clicks = Math.round(Number(k.clicks || 0));
    const conversions = Number(Number(k.conversions || 0).toFixed(2));
    const sessions = Math.round(Number(k.sessions || 0));
    const leads = Math.round(Number(k.leads || 0));

    return {
      kpis: {
        spend,
        revenue,
        roas: safeDiv(revenue, spend),
        impressions,
        clicks,
        conversions,
        ctr: safeDiv(clicks, impressions, 100),
        cpc: safeDiv(spend, clicks),
        cpa: safeDiv(spend, conversions),
        sessions,
        leads,
      },
      byDate: byDateRes.rows.map((r) => ({
        date: String(r.date),
        spend: Number(Number(r.spend || 0).toFixed(2)),
        revenue: Number(Number(r.revenue || 0).toFixed(2)),
        clicks: Math.round(Number(r.clicks || 0)),
        impressions: Math.round(Number(r.impressions || 0)),
        conversions: Number(Number(r.conversions || 0).toFixed(2)),
        sessions: Math.round(Number(r.sessions || 0)),
      })),
      bySource: bySourceRes.rows.map((r) => {
        const sSpend = Number(Number(r.spend || 0).toFixed(2));
        const sRev = Number(Number(r.revenue || 0).toFixed(2));
        const sImpr = Math.round(Number(r.impressions || 0));
        const sClicks = Math.round(Number(r.clicks || 0));
        const sConv = Number(Number(r.conversions || 0).toFixed(2));
        return {
          source: String(r.source) as ConnectorId,
          spend: sSpend,
          revenue: sRev,
          clicks: sClicks,
          impressions: sImpr,
          conversions: sConv,
          sessions: Math.round(Number(r.sessions || 0)),
          leads: Math.round(Number(r.leads || 0)),
          roas: safeDiv(sRev, sSpend),
          ctr: safeDiv(sClicks, sImpr, 100),
          cpa: safeDiv(sSpend, sConv),
        };
      }),
      counts: {
        connections: Number(connCount.rows[0]?.count || 0),
        destinations: Number(destCount.rows[0]?.count || 0),
        schedules: Number(schedCount.rows[0]?.count || 0),
        totalRows: Number(totalRowsRes.rows[0]?.count || 0),
      },
      recentRuns,
    };
  }
}
