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
  const reach = Number(row.reach || 0);
  const clicks = Number(row.clicks || 0);
  const uniqueClicks = Number(row.unique_clicks || 0);
  const linkClicks = Number(row.link_clicks || 0);
  const outboundClicks = Number(row.outbound_clicks || 0);
  const landingPageViews = Number(row.landing_page_views || 0);
  const engagements = Number(row.engagements || 0);
  const reactions = Number(row.reactions || 0);
  const comments = Number(row.comments || 0);
  const shares = Number(row.shares || 0);
  const saves = Number(row.saves || 0);
  const follows = Number(row.follows || 0);
  const companyPageClicks = Number(row.company_page_clicks || 0);
  const otherEngagements = Number(row.other_engagements || 0);
  const videoViews = Number(row.video_views || 0);
  const videoThruplays = Number(row.video_thruplays || 0);
  const videoP25 = Number(row.video_p25 || 0);
  const videoP50 = Number(row.video_p50 || 0);
  const videoP75 = Number(row.video_p75 || 0);
  const videoP100 = Number(row.video_p100 || 0);
  const conversions = Number(row.conversions || 0);
  const postClickConversions = Number(row.post_click_conversions || 0);
  const postViewConversions = Number(row.post_view_conversions || 0);
  const revenue = Number(row.revenue || 0);
  const sessions = Number(row.sessions || 0);
  const leads = Number(row.leads || 0);
  const leadFormOpens = Number(row.lead_form_opens || 0);
  const addToCart = Number(row.add_to_cart || 0);
  const initiateCheckout = Number(row.initiate_checkout || 0);
  const completeRegistration = Number(row.complete_registration || 0);
  const messagingConversations = Number(row.messaging_conversations || 0);
  const sends = Number(row.sends || 0);
  const opens = Number(row.opens || 0);
  const frequency = reach > 0 ? safeDiv(impressions, reach) : Number(Number(row.frequency || 0).toFixed(4));
  const convBase = clicks > 0 ? clicks : sessions;

  return {
    ...row,
    spend: Number(spend.toFixed(2)),
    revenue: Number(revenue.toFixed(2)),
    impressions: Math.round(impressions),
    reach: Math.round(reach),
    frequency,
    clicks: Math.round(clicks),
    unique_clicks: Math.round(uniqueClicks),
    link_clicks: Math.round(linkClicks),
    outbound_clicks: Math.round(outboundClicks),
    landing_page_views: Math.round(landingPageViews),
    engagements: Math.round(engagements),
    reactions: Math.round(reactions),
    comments: Math.round(comments),
    shares: Math.round(shares),
    saves: Math.round(saves),
    follows: Math.round(follows),
    company_page_clicks: Math.round(companyPageClicks),
    other_engagements: Math.round(otherEngagements),
    video_views: Math.round(videoViews),
    video_thruplays: Math.round(videoThruplays),
    video_p25: Math.round(videoP25),
    video_p50: Math.round(videoP50),
    video_p75: Math.round(videoP75),
    video_p100: Math.round(videoP100),
    conversions: Number(conversions.toFixed(2)),
    post_click_conversions: Number(postClickConversions.toFixed(2)),
    post_view_conversions: Number(postViewConversions.toFixed(2)),
    sessions: Math.round(sessions),
    users: Math.round(Number(row.users || 0)),
    pageviews: Math.round(Number(row.pageviews || 0)),
    leads: Math.round(leads),
    lead_form_opens: Math.round(leadFormOpens),
    add_to_cart: Math.round(addToCart),
    initiate_checkout: Math.round(initiateCheckout),
    complete_registration: Math.round(completeRegistration),
    messaging_conversations: Math.round(messagingConversations),
    sends: Math.round(sends),
    opens: Math.round(opens),
    ctr: safeDiv(clicks, impressions, 100),
    link_ctr: safeDiv(linkClicks, impressions, 100),
    cpc: safeDiv(spend, clicks),
    cost_per_link_click: safeDiv(spend, linkClicks),
    cpm: safeDiv(spend, impressions, 1000),
    cpa: safeDiv(spend, conversions),
    cpl: safeDiv(spend, leads),
    roas: safeDiv(revenue, spend),
    conversion_rate: safeDiv(conversions, convBase, 100),
    aov: safeDiv(revenue, conversions),
    engagement_rate: safeDiv(engagements, impressions, 100),
    video_completion_rate: safeDiv(videoP100, videoViews, 100),
    lead_form_completion_rate: safeDiv(leads, leadFormOpens, 100),
    open_rate: safeDiv(opens, sends, 100),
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
          SUM(reach) AS reach,
          AVG(NULLIF(frequency, 0)) AS frequency,
          SUM(clicks) AS clicks,
          SUM(unique_clicks) AS unique_clicks,
          SUM(link_clicks) AS link_clicks,
          SUM(outbound_clicks) AS outbound_clicks,
          SUM(landing_page_views) AS landing_page_views,
          SUM(spend) AS spend,
          SUM(engagements) AS engagements,
          SUM(reactions) AS reactions,
          SUM(comments) AS comments,
          SUM(shares) AS shares,
          SUM(saves) AS saves,
          SUM(follows) AS follows,
          SUM(company_page_clicks) AS company_page_clicks,
          SUM(other_engagements) AS other_engagements,
          SUM(video_views) AS video_views,
          SUM(video_thruplays) AS video_thruplays,
          SUM(video_p25) AS video_p25,
          SUM(video_p50) AS video_p50,
          SUM(video_p75) AS video_p75,
          SUM(video_p100) AS video_p100,
          SUM(conversions) AS conversions,
          SUM(post_click_conversions) AS post_click_conversions,
          SUM(post_view_conversions) AS post_view_conversions,
          SUM(revenue) AS revenue,
          SUM(sessions) AS sessions,
          SUM(users) AS users,
          SUM(pageviews) AS pageviews,
          SUM(leads) AS leads,
          SUM(lead_form_opens) AS lead_form_opens,
          SUM(add_to_cart) AS add_to_cart,
          SUM(initiate_checkout) AS initiate_checkout,
          SUM(complete_registration) AS complete_registration,
          SUM(messaging_conversations) AS messaging_conversations,
          SUM(sends) AS sends,
          SUM(opens) AS opens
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
          campaign_group, campaign_id, campaign, objective, buying_type,
          adgroup_id, adgroup_name, ad_id, ad_name, currency,
          impressions, reach, frequency, clicks, unique_clicks, link_clicks, outbound_clicks, landing_page_views,
          spend, engagements, reactions, comments, shares, saves, follows, company_page_clicks, other_engagements,
          video_views, video_thruplays, video_p25, video_p50, video_p75, video_p100,
          conversions, post_click_conversions, post_view_conversions, revenue,
          sessions, users, pageviews, leads, lead_form_opens,
          add_to_cart, initiate_checkout, complete_registration, messaging_conversations,
          sends, opens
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

  async getOverview(
    datePreset = 'last_30d',
    filters?: { sources?: string[]; accounts?: string[] }
  ): Promise<OverviewData> {
    const { dateFrom, dateTo } = resolveDateRange(datePreset);

    const validSources = (filters?.sources || [])
      .map((s) => s.trim())
      .filter((s) => s && s !== 'all' && isConnectorId(s));
    const validAccounts = (filters?.accounts || [])
      .map((a) => a.trim())
      .filter((a) => a && a !== 'all');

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

    const [
      kpiRes,
      byDateRes,
      bySourceRes,
      byAccountRes,
      availableSourcesRes,
      availableAccountsRes,
      connCount,
      destCount,
      schedCount,
      totalRowsRes,
      filteredRowsRes,
      recentRuns,
    ] = await Promise.all([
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
        WHERE ${whereSql}`,
        params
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
        WHERE ${whereSql}
        GROUP BY date
        ORDER BY date ASC`,
        params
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
        WHERE ${whereSql}
        GROUP BY source
        ORDER BY SUM(spend) DESC, SUM(revenue) DESC`,
        params
      ),
      this.repo.db.query<Record<string, unknown>>(
        `SELECT
          source,
          account_id,
          account_name,
          COALESCE(SUM(spend), 0) AS spend,
          COALESCE(SUM(revenue), 0) AS revenue,
          COALESCE(SUM(clicks), 0) AS clicks,
          COALESCE(SUM(impressions), 0) AS impressions,
          COALESCE(SUM(conversions), 0) AS conversions,
          COALESCE(SUM(sessions), 0) AS sessions,
          COALESCE(SUM(leads), 0) AS leads
        FROM metrics_daily
        WHERE ${whereSql}
        GROUP BY source, account_id, account_name
        ORDER BY SUM(spend) DESC, SUM(revenue) DESC, account_name ASC`,
        params
      ),
      this.repo.db.query<{ source: string }>(
        `SELECT DISTINCT source FROM metrics_daily
         UNION
         SELECT DISTINCT connector_id AS source FROM connections
         ORDER BY source ASC`
      ),
      this.repo.db.query<{ source: string; account_id: string; account_name: string }>(
        `SELECT DISTINCT source, account_id, account_name
         FROM metrics_daily
         WHERE account_name <> '' OR account_id <> ''
         ORDER BY account_name ASC, source ASC`
      ),
      this.repo.db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM connections'),
      this.repo.db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM destinations'),
      this.repo.db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM schedules WHERE enabled = TRUE'),
      this.repo.db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM metrics_daily'),
      this.repo.db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM metrics_daily WHERE ${whereSql}`,
        params
      ),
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
      byAccount: byAccountRes.rows.map((r) => {
        const aSpend = Number(Number(r.spend || 0).toFixed(2));
        const aRev = Number(Number(r.revenue || 0).toFixed(2));
        const aImpr = Math.round(Number(r.impressions || 0));
        const aClicks = Math.round(Number(r.clicks || 0));
        const aConv = Number(Number(r.conversions || 0).toFixed(2));
        return {
          source: String(r.source) as ConnectorId,
          accountId: String(r.account_id || ''),
          accountName: String(r.account_name || r.account_id || 'Unknown Account'),
          spend: aSpend,
          revenue: aRev,
          clicks: aClicks,
          impressions: aImpr,
          conversions: aConv,
          sessions: Math.round(Number(r.sessions || 0)),
          leads: Math.round(Number(r.leads || 0)),
          roas: safeDiv(aRev, aSpend),
          ctr: safeDiv(aClicks, aImpr, 100),
          cpa: safeDiv(aSpend, aConv),
        };
      }),
      availableFilters: {
        sources: availableSourcesRes.rows
          .map((r) => String(r.source))
          .filter((s): s is ConnectorId => isConnectorId(s)),
        accounts: availableAccountsRes.rows
          .filter((r) => isConnectorId(String(r.source)))
          .map((r) => ({
            source: String(r.source) as ConnectorId,
            accountId: String(r.account_id || ''),
            accountName: String(r.account_name || r.account_id || 'Unknown Account'),
          })),
      },
      counts: {
        connections: Number(connCount.rows[0]?.count || 0),
        destinations: Number(destCount.rows[0]?.count || 0),
        schedules: Number(schedCount.rows[0]?.count || 0),
        totalRows: Number(totalRowsRes.rows[0]?.count || 0),
        filteredRows: Number(filteredRowsRes.rows[0]?.count || 0),
      },
      recentRuns,
    };
  }
}
