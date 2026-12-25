import type { ConnectorId, OverviewData, OverviewKpis } from '../../shared/types.js';
import { DEFAULT_WINDSOR_FIELDS, FIELD_CATALOG, formatIsoDate, resolveDateRange } from '../../shared/fields.js';
import { isConnectorId } from '../../shared/connectors.js';
import type { Repository } from '../db/repository.js';
import { resolveQueryFx } from './fx-service.js';

export interface MetricsQueryOptions {
  workspaceId?: string;
  sources?: string[];
  accounts?: string[];
  clients?: string[];
  datePreset?: string;
  dateFrom?: string;
  dateTo?: string;
  fields?: string[];
  groupBy?: string[];
  reportingCurrency?: string;
  limit?: number;
  offset?: number;
}

const VALID_FIELD_IDS = new Set(FIELD_CATALOG.map((f) => f.id));
const DIMENSION_FIELD_IDS = new Set(FIELD_CATALOG.filter((f) => f.kind === 'dimension').map((f) => f.id));

function safeDiv(num: number, den: number, multiplier = 1): number {
  if (!den || !Number.isFinite(den)) return 0;
  return Number(((num / den) * multiplier).toFixed(4));
}

function buildOverviewKpis(row: Record<string, unknown> | undefined): OverviewKpis {
  const k = row || {};
  const spend = Number(Number(k.spend || 0).toFixed(2));
  const revenue = Number(Number(k.revenue || 0).toFixed(2));
  const impressions = Math.round(Number(k.impressions || 0));
  const reach = Math.round(Number(k.reach || 0));
  const clicks = Math.round(Number(k.clicks || 0));
  const conversions = Number(Number(k.conversions || 0).toFixed(2));
  const sessions = Math.round(Number(k.sessions || 0));
  const users = Math.round(Number(k.users || 0));
  const pageviews = Math.round(Number(k.pageviews || 0));
  const leads = Math.round(Number(k.leads || 0));
  const engagements = Math.round(Number(k.engagements || 0));
  const reactions = Math.round(Number(k.reactions || 0));
  const comments = Math.round(Number(k.comments || 0));
  const shares = Math.round(Number(k.shares || 0));
  const follows = Math.round(Number(k.follows || 0));

  return {
    spend,
    revenue,
    roas: safeDiv(revenue, spend),
    impressions,
    reach,
    clicks,
    conversions,
    ctr: safeDiv(clicks, impressions, 100),
    cpc: safeDiv(spend, clicks),
    cpa: safeDiv(spend, conversions),
    sessions,
    users,
    pageviews,
    leads,
    engagements,
    reactions,
    comments,
    shares,
    follows,
    engagementRate: safeDiv(engagements, impressions, 100),
  };
}

function computePreviousPeriod(dateFrom: string, dateTo: string): {
  previousFrom: string;
  previousTo: string;
  days: number;
} {
  const start = new Date(`${dateFrom}T00:00:00Z`);
  const end = new Date(`${dateTo}T00:00:00Z`);
  const diffDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1);
  const prevEnd = new Date(start.getTime() - 86_400_000);
  const prevStart = new Date(prevEnd.getTime() - (diffDays - 1) * 86_400_000);
  return {
    previousFrom: formatIsoDate(prevStart),
    previousTo: formatIsoDate(prevEnd),
    days: diffDays,
  };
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
  const users = Number(row.users || 0);
  const pageviews = Number(row.pageviews || 0);
  const frequency = reach > 0 ? safeDiv(impressions, reach) : Number(Number(row.frequency || 0).toFixed(4));
  const convBase = clicks > 0 ? clicks : sessions;
  const lpvBase = linkClicks > 0 ? linkClicks : clicks;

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
    users: Math.round(users),
    pageviews: Math.round(pageviews),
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
    outbound_ctr: safeDiv(outboundClicks, impressions, 100),
    unique_ctr: safeDiv(uniqueClicks, reach, 100),
    cpc: safeDiv(spend, clicks),
    cost_per_unique_click: safeDiv(spend, uniqueClicks),
    cost_per_link_click: safeDiv(spend, linkClicks),
    cost_per_outbound_click: safeDiv(spend, outboundClicks),
    cost_per_lpv: safeDiv(spend, landingPageViews),
    lpv_rate: safeDiv(landingPageViews, lpvBase, 100),
    cpm: safeDiv(spend, impressions, 1000),
    cpr: safeDiv(spend, reach, 1000),
    cpa: safeDiv(spend, conversions),
    cpl: safeDiv(spend, leads),
    roas: safeDiv(revenue, spend),
    net_profit: Number((revenue - spend).toFixed(2)),
    roi: safeDiv(revenue - spend, spend, 100),
    conversion_rate: safeDiv(conversions, convBase, 100),
    aov: safeDiv(revenue, conversions),
    revenue_per_click: safeDiv(revenue, clicks),
    revenue_per_session: safeDiv(revenue, sessions),
    cost_per_atc: safeDiv(spend, addToCart),
    cost_per_checkout: safeDiv(spend, initiateCheckout),
    cost_per_registration: safeDiv(spend, completeRegistration),
    cost_per_message: safeDiv(spend, messagingConversations),
    atc_to_checkout_rate: safeDiv(initiateCheckout, addToCart, 100),
    checkout_to_purchase_rate: safeDiv(conversions, initiateCheckout, 100),
    engagement_rate: safeDiv(engagements, impressions, 100),
    cost_per_engagement: safeDiv(spend, engagements),
    cost_per_follower: safeDiv(spend, follows),
    thumbstop_rate: safeDiv(videoViews, impressions, 100),
    thruplay_rate: safeDiv(videoThruplays, impressions, 100),
    video_completion_rate: safeDiv(videoP100, videoViews, 100),
    cost_per_video_view: safeDiv(spend, videoViews),
    cost_per_thruplay: safeDiv(spend, videoThruplays),
    lead_form_completion_rate: safeDiv(leads, leadFormOpens, 100),
    open_rate: safeDiv(opens, sends, 100),
    click_to_open_rate: safeDiv(clicks, opens, 100),
    pages_per_session: safeDiv(pageviews, sessions),
    sessions_per_user: safeDiv(sessions, users),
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

function dimSelectExpr(dim: string): string {
  if (dim === 'client_name') return "COALESCE(c.client_name, '')";
  return `m.${dim}`;
}

export class QueryService {
  constructor(private readonly repo: Repository) {}

  async queryMetrics(options: MetricsQueryOptions): Promise<{
    rows: Array<Record<string, unknown>>;
    fields: string[];
    dateFrom: string;
    dateTo: string;
    total: number;
    reportingCurrency: string;
    currenciesDetected: string[];
    fxApplied: boolean;
  }> {
    const { dateFrom, dateTo } = resolveDateRange(options.datePreset, options.dateFrom, options.dateTo);

    const requestedFields = (options.fields && options.fields.length > 0 ? options.fields : DEFAULT_WINDSOR_FIELDS)
      .map((f) => f.trim())
      .filter((f) => VALID_FIELD_IDS.has(f));
    const fields = requestedFields.length > 0 ? requestedFields : DEFAULT_WINDSOR_FIELDS;

    const validSources = (options.sources || [])
      .map((s) => s.trim())
      .filter((s) => s && s !== 'all' && isConnectorId(s));

    const validAccounts = (options.accounts || []).map((a) => a.trim()).filter((a) => a && a !== 'all');
    const validClients = (options.clients || []).map((c) => c.trim()).filter((c) => c && c !== 'all');

    const workspaceId = options.workspaceId || 'ws_default';
    const where: string[] = ['m.date >= $1', 'm.date <= $2', 'c.workspace_id = $3'];
    const params: unknown[] = [dateFrom, dateTo, workspaceId];

    if (validSources.length > 0) {
      params.push(validSources);
      where.push(`m.source = ANY($${params.length}::text[])`);
    }

    if (validAccounts.length > 0) {
      params.push(validAccounts);
      where.push(`(m.account_id = ANY($${params.length}::text[]) OR m.account_name = ANY($${params.length}::text[]))`);
    }

    if (validClients.length > 0) {
      params.push(validClients);
      where.push(`COALESCE(c.client_name, '') = ANY($${params.length}::text[])`);
    }

    const whereSql = where.join(' AND ');
    const limit = Math.min(Math.max(Number(options.limit || 10000), 1), 100000);
    const offset = Math.max(Number(options.offset || 0), 0);

    const groupDimensions = (options.groupBy || [])
      .map((g) => g.trim())
      .filter((g) => DIMENSION_FIELD_IDS.has(g));

    // Detect distinct currencies in scope so multi-currency aggregations normalize accurately
    const curRes = await this.repo.db.query<{ currency: string }>(
      `SELECT DISTINCT UPPER(COALESCE(NULLIF(m.currency, ''), 'USD')) AS currency
       FROM metrics_daily m
       LEFT JOIN connections c ON c.id = m.connection_id
       WHERE ${whereSql}`,
      params
    );
    const detectedCurrencies = curRes.rows.map((r) => String(r.currency || 'USD'));
    const shouldNormalizeFx =
      Boolean(options.reportingCurrency) ||
      (groupDimensions.length > 0 && !groupDimensions.includes('currency') && detectedCurrencies.length > 1);
    const fx = shouldNormalizeFx
      ? await resolveQueryFx(this.repo.db, detectedCurrencies, options.reportingCurrency)
      : {
          reportingCurrency: detectedCurrencies.length === 1 ? detectedCurrencies[0] : 'USD',
          currenciesDetected: detectedCurrencies.length > 0 ? detectedCurrencies : ['USD'],
          fxApplied: false,
          sqlMultiplierExpr: '1.0',
          ratesToUsd: {},
        };

    const spendExpr = fx.fxApplied ? `(m.spend * ${fx.sqlMultiplierExpr})` : 'm.spend';
    const revenueExpr = fx.fxApplied ? `(m.revenue * ${fx.sqlMultiplierExpr})` : 'm.revenue';
    const currencyOutExpr = fx.fxApplied ? `'${fx.reportingCurrency}'` : 'm.currency';

    let rawRows: Array<Record<string, unknown>>;

    if (groupDimensions.length > 0) {
      const selectDims = groupDimensions
        .map((d) => (d === 'currency' && fx.fxApplied ? `'${fx.reportingCurrency}' AS currency` : `${dimSelectExpr(d)} AS ${d}`))
        .join(', ');
      const groupCols = groupDimensions.map((d) => dimSelectExpr(d)).join(', ');
      const sql = `
        SELECT
          ${selectDims},
          ${!groupDimensions.includes('currency') ? `'${fx.reportingCurrency}' AS currency,` : ''}
          SUM(m.impressions) AS impressions,
          SUM(m.reach) AS reach,
          AVG(NULLIF(m.frequency, 0)) AS frequency,
          SUM(m.clicks) AS clicks,
          SUM(m.unique_clicks) AS unique_clicks,
          SUM(m.link_clicks) AS link_clicks,
          SUM(m.outbound_clicks) AS outbound_clicks,
          SUM(m.landing_page_views) AS landing_page_views,
          SUM(${spendExpr}) AS spend,
          SUM(m.engagements) AS engagements,
          SUM(m.reactions) AS reactions,
          SUM(m.comments) AS comments,
          SUM(m.shares) AS shares,
          SUM(m.saves) AS saves,
          SUM(m.follows) AS follows,
          SUM(m.company_page_clicks) AS company_page_clicks,
          SUM(m.other_engagements) AS other_engagements,
          SUM(m.video_views) AS video_views,
          SUM(m.video_thruplays) AS video_thruplays,
          SUM(m.video_p25) AS video_p25,
          SUM(m.video_p50) AS video_p50,
          SUM(m.video_p75) AS video_p75,
          SUM(m.video_p100) AS video_p100,
          SUM(m.conversions) AS conversions,
          SUM(m.post_click_conversions) AS post_click_conversions,
          SUM(m.post_view_conversions) AS post_view_conversions,
          SUM(${revenueExpr}) AS revenue,
          SUM(m.sessions) AS sessions,
          SUM(m.users) AS users,
          SUM(m.pageviews) AS pageviews,
          SUM(m.leads) AS leads,
          SUM(m.lead_form_opens) AS lead_form_opens,
          SUM(m.add_to_cart) AS add_to_cart,
          SUM(m.initiate_checkout) AS initiate_checkout,
          SUM(m.complete_registration) AS complete_registration,
          SUM(m.messaging_conversations) AS messaging_conversations,
          SUM(m.sends) AS sends,
          SUM(m.opens) AS opens
        FROM metrics_daily m
        LEFT JOIN connections c ON c.id = m.connection_id
        WHERE ${whereSql}
        GROUP BY ${groupCols}
        ORDER BY ${groupDimensions.includes('date') ? 'm.date DESC' : `SUM(${spendExpr}) DESC, SUM(${revenueExpr}) DESC`}
        LIMIT ${limit} OFFSET ${offset}
      `;
      const res = await this.repo.db.query<Record<string, unknown>>(sql, params);
      rawRows = res.rows;
    } else {
      const sql = `
        SELECT
          m.date, m.source, m.channel, COALESCE(c.client_name, '') AS client_name,
          m.account_id, m.account_name,
          m.campaign_group, m.campaign_id, m.campaign, m.objective, m.buying_type,
          m.adgroup_id, m.adgroup_name, m.ad_id, m.ad_name, ${currencyOutExpr} AS currency,
          m.impressions, m.reach, m.frequency, m.clicks, m.unique_clicks, m.link_clicks, m.outbound_clicks, m.landing_page_views,
          ${spendExpr} AS spend, m.engagements, m.reactions, m.comments, m.shares, m.saves, m.follows, m.company_page_clicks, m.other_engagements,
          m.video_views, m.video_thruplays, m.video_p25, m.video_p50, m.video_p75, m.video_p100,
          m.conversions, m.post_click_conversions, m.post_view_conversions, ${revenueExpr} AS revenue,
          m.sessions, m.users, m.pageviews, m.leads, m.lead_form_opens,
          m.add_to_cart, m.initiate_checkout, m.complete_registration, m.messaging_conversations,
          m.sends, m.opens
        FROM metrics_daily m
        LEFT JOIN connections c ON c.id = m.connection_id
        WHERE ${whereSql}
        ORDER BY m.date DESC, ${spendExpr} DESC, ${revenueExpr} DESC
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
      reportingCurrency: fx.reportingCurrency,
      currenciesDetected: fx.currenciesDetected,
      fxApplied: fx.fxApplied,
    };
  }

  async getOverview(
    datePreset = 'last_30d',
    filters?: {
      workspaceId?: string;
      sources?: string[];
      accounts?: string[];
      clients?: string[];
      dateFrom?: string;
      dateTo?: string;
      reportingCurrency?: string;
    }
  ): Promise<OverviewData> {
    const workspaceId = filters?.workspaceId || 'ws_default';
    const { dateFrom, dateTo } = resolveDateRange(datePreset, filters?.dateFrom, filters?.dateTo);
    const { previousFrom, previousTo, days } = computePreviousPeriod(dateFrom, dateTo);

    const validSources = (filters?.sources || [])
      .map((s) => s.trim())
      .filter((s) => s && s !== 'all' && isConnectorId(s));
    const validAccounts = (filters?.accounts || [])
      .map((a) => a.trim())
      .filter((a) => a && a !== 'all');
    const validClients = (filters?.clients || [])
      .map((c) => c.trim())
      .filter((c) => c && c !== 'all');

    const buildFilterClause = (from: string, to: string) => {
      const where: string[] = ['m.date >= $1', 'm.date <= $2', 'c.workspace_id = $3'];
      const params: unknown[] = [from, to, workspaceId];

      if (validSources.length > 0) {
        params.push(validSources);
        where.push(`m.source = ANY($${params.length}::text[])`);
      }
      if (validAccounts.length > 0) {
        params.push(validAccounts);
        where.push(`(m.account_id = ANY($${params.length}::text[]) OR m.account_name = ANY($${params.length}::text[]))`);
      }
      if (validClients.length > 0) {
        params.push(validClients);
        where.push(`COALESCE(c.client_name, '') = ANY($${params.length}::text[])`);
      }

      return { whereSql: where.join(' AND '), params };
    };

    const current = buildFilterClause(dateFrom, dateTo);
    const previous = buildFilterClause(previousFrom, previousTo);

    // Resolve FX rates if multiple currencies exist in the filtered window or an explicit reportingCurrency was requested
    const curCheckRes = await this.repo.db.query<{ currency: string }>(
      `SELECT DISTINCT UPPER(COALESCE(NULLIF(m.currency, ''), 'USD')) AS currency
       FROM metrics_daily m
       INNER JOIN connections c ON c.id = m.connection_id
       WHERE (${current.whereSql})`,
      current.params
    );
    const fx = await resolveQueryFx(
      this.repo.db,
      curCheckRes.rows.map((r) => String(r.currency || 'USD')),
      filters?.reportingCurrency
    );
    const spendSql = fx.fxApplied ? `(m.spend * ${fx.sqlMultiplierExpr})` : 'm.spend';
    const revenueSql = fx.fxApplied ? `(m.revenue * ${fx.sqlMultiplierExpr})` : 'm.revenue';

    const kpiSelectSql = `
      SELECT
        COALESCE(SUM(${spendSql}), 0) AS spend,
        COALESCE(SUM(${revenueSql}), 0) AS revenue,
        COALESCE(SUM(m.impressions), 0) AS impressions,
        COALESCE(SUM(m.reach), 0) AS reach,
        COALESCE(SUM(m.clicks), 0) AS clicks,
        COALESCE(SUM(m.conversions), 0) AS conversions,
        COALESCE(SUM(m.sessions), 0) AS sessions,
        COALESCE(SUM(m.users), 0) AS users,
        COALESCE(SUM(m.pageviews), 0) AS pageviews,
        COALESCE(SUM(m.leads), 0) AS leads,
        COALESCE(SUM(m.engagements), 0) AS engagements,
        COALESCE(SUM(m.reactions), 0) AS reactions,
        COALESCE(SUM(m.comments), 0) AS comments,
        COALESCE(SUM(m.shares), 0) AS shares,
        COALESCE(SUM(m.follows), 0) AS follows
      FROM metrics_daily m
      INNER JOIN connections c ON c.id = m.connection_id
    `;

    const [
      kpiRes,
      prevKpiRes,
      byDateRes,
      bySourceRes,
      byAccountRes,
      availableSourcesRes,
      availableClientsRes,
      availableAccountsRes,
      connCount,
      destCount,
      schedCount,
      totalRowsRes,
      filteredRowsRes,
      recentRuns,
      periodRollups,
    ] = await Promise.all([
      this.repo.db.query<Record<string, unknown>>(`${kpiSelectSql} WHERE ${current.whereSql}`, current.params),
      this.repo.db.query<Record<string, unknown>>(`${kpiSelectSql} WHERE ${previous.whereSql}`, previous.params),
      this.repo.db.query<Record<string, unknown>>(
        `SELECT
          m.date,
          COALESCE(SUM(${spendSql}), 0) AS spend,
          COALESCE(SUM(${revenueSql}), 0) AS revenue,
          COALESCE(SUM(m.clicks), 0) AS clicks,
          COALESCE(SUM(m.impressions), 0) AS impressions,
          COALESCE(SUM(m.reach), 0) AS reach,
          COALESCE(SUM(m.engagements), 0) AS engagements,
          COALESCE(SUM(m.follows), 0) AS follows,
          COALESCE(SUM(m.pageviews), 0) AS pageviews,
          COALESCE(SUM(m.conversions), 0) AS conversions,
          COALESCE(SUM(m.sessions), 0) AS sessions
        FROM metrics_daily m
        INNER JOIN connections c ON c.id = m.connection_id
        WHERE ${current.whereSql}
        GROUP BY m.date
        ORDER BY m.date ASC`,
        current.params
      ),
      this.repo.db.query<Record<string, unknown>>(
        `SELECT
          m.source,
          COALESCE(SUM(${spendSql}), 0) AS spend,
          COALESCE(SUM(${revenueSql}), 0) AS revenue,
          COALESCE(SUM(m.clicks), 0) AS clicks,
          COALESCE(SUM(m.impressions), 0) AS impressions,
          COALESCE(SUM(m.reach), 0) AS reach,
          COALESCE(SUM(m.engagements), 0) AS engagements,
          COALESCE(SUM(m.follows), 0) AS follows,
          COALESCE(SUM(m.pageviews), 0) AS pageviews,
          COALESCE(SUM(m.conversions), 0) AS conversions,
          COALESCE(SUM(m.sessions), 0) AS sessions,
          COALESCE(SUM(m.leads), 0) AS leads
        FROM metrics_daily m
        INNER JOIN connections c ON c.id = m.connection_id
        WHERE ${current.whereSql}
        GROUP BY m.source
        ORDER BY SUM(${spendSql}) DESC, SUM(${revenueSql}) DESC, SUM(m.impressions) DESC`,
        current.params
      ),
      this.repo.db.query<Record<string, unknown>>(
        `SELECT
          m.source,
          m.account_id,
          m.account_name,
          COALESCE(MAX(c.client_name), '') AS client_name,
          COALESCE(SUM(${spendSql}), 0) AS spend,
          COALESCE(SUM(${revenueSql}), 0) AS revenue,
          COALESCE(SUM(m.clicks), 0) AS clicks,
          COALESCE(SUM(m.impressions), 0) AS impressions,
          COALESCE(SUM(m.reach), 0) AS reach,
          COALESCE(SUM(m.engagements), 0) AS engagements,
          COALESCE(SUM(m.follows), 0) AS follows,
          COALESCE(SUM(m.pageviews), 0) AS pageviews,
          COALESCE(SUM(m.conversions), 0) AS conversions,
          COALESCE(SUM(m.sessions), 0) AS sessions,
          COALESCE(SUM(m.leads), 0) AS leads
        FROM metrics_daily m
        INNER JOIN connections c ON c.id = m.connection_id
        WHERE ${current.whereSql}
        GROUP BY m.source, m.account_id, m.account_name
        ORDER BY SUM(${spendSql}) DESC, SUM(${revenueSql}) DESC, SUM(m.impressions) DESC, m.account_name ASC`,
        current.params
      ),
      this.repo.db.query<{ source: string }>(
        `SELECT DISTINCT m.source
         FROM metrics_daily m
         INNER JOIN connections c ON c.id = m.connection_id
         WHERE c.workspace_id = $1
         UNION
         SELECT DISTINCT connector_id AS source FROM connections WHERE workspace_id = $1
         ORDER BY source ASC`,
        [workspaceId]
      ),
      this.repo.db.query<{ client_name: string }>(
        `SELECT DISTINCT client_name
         FROM connections
         WHERE workspace_id = $1 AND client_name IS NOT NULL AND TRIM(client_name) <> ''
         ORDER BY client_name ASC`,
        [workspaceId]
      ),
      this.repo.db.query<{ source: string; account_id: string; account_name: string; client_name: string }>(
        `SELECT DISTINCT m.source, m.account_id, m.account_name, COALESCE(c.client_name, '') AS client_name
         FROM metrics_daily m
         INNER JOIN connections c ON c.id = m.connection_id
         WHERE c.workspace_id = $1 AND (m.account_name <> '' OR m.account_id <> '')
         ORDER BY m.account_name ASC, m.source ASC`,
        [workspaceId]
      ),
      this.repo.db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM connections WHERE workspace_id = $1', [
        workspaceId,
      ]),
      this.repo.db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM destinations WHERE workspace_id = $1', [
        workspaceId,
      ]),
      this.repo.db.query<{ count: string }>(
        'SELECT COUNT(*)::text AS count FROM schedules WHERE workspace_id = $1 AND enabled = TRUE',
        [workspaceId]
      ),
      this.repo.db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count
         FROM metrics_daily m
         INNER JOIN connections c ON c.id = m.connection_id
         WHERE c.workspace_id = $1`,
        [workspaceId]
      ),
      this.repo.db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count
         FROM metrics_daily m
         INNER JOIN connections c ON c.id = m.connection_id
         WHERE ${current.whereSql}`,
        current.params
      ),
      this.repo.listSyncRuns(10, workspaceId),
      this.repo.queryPeriodRollups({
        workspaceId,
        dateFrom,
        dateTo,
        sources: validSources.length > 0 ? validSources : undefined,
        accounts: validAccounts.length > 0 ? validAccounts : undefined,
        clients: validClients.length > 0 ? validClients : undefined,
      }),
    ]);

    // Apply exact deduplicated period rollups for non-additive metrics (reach, users) when available for this window
    const kpis = buildOverviewKpis(kpiRes.rows[0]);
    const rollupReachTotal = periodRollups.reduce((s, r) => s + r.reach, 0);
    const rollupUsersTotal = periodRollups.reduce((s, r) => s + r.users, 0);
    const hasExactReach = days === 1 || rollupReachTotal > 0;
    const hasExactUsers = days === 1 || rollupUsersTotal > 0;
    if (days > 1 && rollupReachTotal > 0) {
      kpis.reach = Math.round(rollupReachTotal);
    }
    if (days > 1 && rollupUsersTotal > 0) {
      kpis.users = Math.round(rollupUsersTotal);
    }

    return {
      dateRange: {
        from: dateFrom,
        to: dateTo,
        previousFrom,
        previousTo,
        days,
      },
      currency: {
        reportingCurrency: fx.reportingCurrency,
        currenciesDetected: fx.currenciesDetected,
        fxApplied: fx.fxApplied,
      },
      metricAccuracy: {
        reach: hasExactReach ? 'exact_period' : 'daily_sum_estimate',
        users: hasExactUsers ? 'exact_period' : 'daily_sum_estimate',
        note:
          !hasExactReach || !hasExactUsers
            ? 'Multi-day reach/users without a matching period rollup reflect summed daily uniques and may exceed deduplicated platform totals.'
            : undefined,
      },
      kpis,
      previousKpis: buildOverviewKpis(prevKpiRes.rows[0]),
      byDate: byDateRes.rows.map((r) => ({
        date: String(r.date),
        spend: Number(Number(r.spend || 0).toFixed(2)),
        revenue: Number(Number(r.revenue || 0).toFixed(2)),
        clicks: Math.round(Number(r.clicks || 0)),
        impressions: Math.round(Number(r.impressions || 0)),
        reach: Math.round(Number(r.reach || 0)),
        engagements: Math.round(Number(r.engagements || 0)),
        follows: Math.round(Number(r.follows || 0)),
        pageviews: Math.round(Number(r.pageviews || 0)),
        conversions: Number(Number(r.conversions || 0).toFixed(2)),
        sessions: Math.round(Number(r.sessions || 0)),
      })),
      bySource: bySourceRes.rows.map((r) => {
        const sSpend = Number(Number(r.spend || 0).toFixed(2));
        const sRev = Number(Number(r.revenue || 0).toFixed(2));
        const sImpr = Math.round(Number(r.impressions || 0));
        const sClicks = Math.round(Number(r.clicks || 0));
        const sEng = Math.round(Number(r.engagements || 0));
        const sConv = Number(Number(r.conversions || 0).toFixed(2));
        return {
          source: String(r.source) as ConnectorId,
          spend: sSpend,
          revenue: sRev,
          clicks: sClicks,
          impressions: sImpr,
          reach: Math.round(Number(r.reach || 0)),
          engagements: sEng,
          follows: Math.round(Number(r.follows || 0)),
          pageviews: Math.round(Number(r.pageviews || 0)),
          conversions: sConv,
          sessions: Math.round(Number(r.sessions || 0)),
          leads: Math.round(Number(r.leads || 0)),
          roas: safeDiv(sRev, sSpend),
          ctr: safeDiv(sClicks, sImpr, 100),
          cpa: safeDiv(sSpend, sConv),
          engagementRate: safeDiv(sEng, sImpr, 100),
        };
      }),
      byAccount: byAccountRes.rows.map((r) => {
        const aSpend = Number(Number(r.spend || 0).toFixed(2));
        const aRev = Number(Number(r.revenue || 0).toFixed(2));
        const aImpr = Math.round(Number(r.impressions || 0));
        const aClicks = Math.round(Number(r.clicks || 0));
        const aEng = Math.round(Number(r.engagements || 0));
        const aConv = Number(Number(r.conversions || 0).toFixed(2));
        return {
          source: String(r.source) as ConnectorId,
          accountId: String(r.account_id || ''),
          accountName: String(r.account_name || r.account_id || 'Unknown Account'),
          clientName: r.client_name ? String(r.client_name) : undefined,
          spend: aSpend,
          revenue: aRev,
          clicks: aClicks,
          impressions: aImpr,
          reach: Math.round(Number(r.reach || 0)),
          engagements: aEng,
          follows: Math.round(Number(r.follows || 0)),
          pageviews: Math.round(Number(r.pageviews || 0)),
          conversions: aConv,
          sessions: Math.round(Number(r.sessions || 0)),
          leads: Math.round(Number(r.leads || 0)),
          roas: safeDiv(aRev, aSpend),
          ctr: safeDiv(aClicks, aImpr, 100),
          cpa: safeDiv(aSpend, aConv),
          engagementRate: safeDiv(aEng, aImpr, 100),
        };
      }),
      availableFilters: {
        sources: availableSourcesRes.rows
          .map((r) => String(r.source))
          .filter((s): s is ConnectorId => isConnectorId(s)),
        clients: availableClientsRes.rows.map((r) => String(r.client_name)).filter(Boolean),
        accounts: availableAccountsRes.rows
          .filter((r) => isConnectorId(String(r.source)))
          .map((r) => ({
            source: String(r.source) as ConnectorId,
            accountId: String(r.account_id || ''),
            accountName: String(r.account_name || r.account_id || 'Unknown Account'),
            clientName: r.client_name ? String(r.client_name) : undefined,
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

  async queryBreakdowns(options: {
    workspaceId?: string;
    breakdownTypes?: string[];
    sources?: string[];
    accounts?: string[];
    clients?: string[];
    datePreset?: string;
    dateFrom?: string;
    dateTo?: string;
    groupBy?: string[];
    limit?: number;
    offset?: number;
  }): Promise<{
    rows: Array<Record<string, unknown>>;
    fields: string[];
    dateFrom: string;
    dateTo: string;
    total: number;
  }> {
    const workspaceId = options.workspaceId || 'ws_default';
    const { dateFrom, dateTo } = resolveDateRange(options.datePreset, options.dateFrom, options.dateTo);
    const allowedTypes = new Set(['geo', 'device', 'placement', 'age_gender', 'search_term', 'content']);
    const validTypes = (options.breakdownTypes || []).map((t) => t.trim()).filter((t) => allowedTypes.has(t));
    const validSources = (options.sources || [])
      .map((s) => s.trim())
      .filter((s) => s && s !== 'all' && isConnectorId(s));
    const validAccounts = (options.accounts || []).map((a) => a.trim()).filter((a) => a && a !== 'all');
    const validClients = (options.clients || []).map((c) => c.trim()).filter((c) => c && c !== 'all');

    const where: string[] = ['b.date >= $1', 'b.date <= $2', 'c.workspace_id = $3'];
    const params: unknown[] = [dateFrom, dateTo, workspaceId];

    if (validTypes.length > 0) {
      params.push(validTypes);
      where.push(`b.breakdown_type = ANY($${params.length}::text[])`);
    }
    if (validSources.length > 0) {
      params.push(validSources);
      where.push(`b.source = ANY($${params.length}::text[])`);
    }
    if (validAccounts.length > 0) {
      params.push(validAccounts);
      where.push(`(b.account_id = ANY($${params.length}::text[]) OR b.account_name = ANY($${params.length}::text[]))`);
    }
    if (validClients.length > 0) {
      params.push(validClients);
      where.push(`COALESCE(c.client_name, '') = ANY($${params.length}::text[])`);
    }

    const whereSql = where.join(' AND ');
    const limit = Math.min(Math.max(Number(options.limit || 5000), 1), 50000);
    const offset = Math.max(Number(options.offset || 0), 0);

    const allowedGroupDims = new Set([
      'date',
      'client_name',
      'source',
      'account_id',
      'account_name',
      'breakdown_type',
      'dimension_1',
      'dimension_2',
      'campaign_id',
      'campaign',
      'currency',
    ]);
    const groupDims = (options.groupBy || []).map((g) => g.trim()).filter((g) => allowedGroupDims.has(g));

    const dimExpr = (d: string) => (d === 'client_name' ? "COALESCE(c.client_name, '')" : `b.${d}`);

    let rawRows: Array<Record<string, unknown>>;
    if (groupDims.length > 0) {
      const selectDims = groupDims.map((d) => `${dimExpr(d)} AS ${d}`).join(', ');
      const groupCols = groupDims.map((d) => dimExpr(d)).join(', ');
      const res = await this.repo.db.query<Record<string, unknown>>(
        `SELECT
          ${selectDims},
          COALESCE(MAX(b.thumbnail_url), '') AS thumbnail_url,
          COALESCE(SUM(b.spend), 0) AS spend,
          COALESCE(SUM(b.impressions), 0) AS impressions,
          COALESCE(SUM(b.reach), 0) AS reach,
          COALESCE(SUM(b.clicks), 0) AS clicks,
          COALESCE(SUM(b.conversions), 0) AS conversions,
          COALESCE(SUM(b.revenue), 0) AS revenue,
          COALESCE(SUM(b.leads), 0) AS leads,
          COALESCE(SUM(b.sessions), 0) AS sessions,
          COALESCE(SUM(b.users), 0) AS users,
          COALESCE(SUM(b.pageviews), 0) AS pageviews,
          COALESCE(SUM(b.engagements), 0) AS engagements,
          COALESCE(SUM(b.reactions), 0) AS reactions,
          COALESCE(SUM(b.comments), 0) AS comments,
          COALESCE(SUM(b.shares), 0) AS shares,
          COALESCE(SUM(b.video_views), 0) AS video_views,
          COALESCE(SUM(b.position_sum), 0) AS position_sum
        FROM metrics_breakdowns b
        LEFT JOIN connections c ON c.id = b.connection_id
        WHERE ${whereSql}
        GROUP BY ${groupCols}
        ORDER BY SUM(b.spend) DESC, SUM(b.impressions) DESC, SUM(b.engagements) DESC, SUM(b.clicks) DESC
        LIMIT ${limit} OFFSET ${offset}`,
        params
      );
      rawRows = res.rows;
    } else {
      const res = await this.repo.db.query<Record<string, unknown>>(
        `SELECT
          b.date,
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
          b.position_sum
        FROM metrics_breakdowns b
        LEFT JOIN connections c ON c.id = b.connection_id
        WHERE ${whereSql}
        ORDER BY b.date DESC, b.spend DESC, b.impressions DESC, b.engagements DESC, b.clicks DESC
        LIMIT ${limit} OFFSET ${offset}`,
        params
      );
      rawRows = res.rows;
    }

    const baseFields =
      groupDims.length > 0
        ? [
            ...groupDims,
            'thumbnail_url',
            'spend',
            'impressions',
            'reach',
            'clicks',
            'ctr',
            'cpc',
            'conversions',
            'revenue',
            'roas',
            'leads',
            'sessions',
            'users',
            'pageviews',
            'engagements',
            'reactions',
            'comments',
            'shares',
            'video_views',
            'engagement_rate',
            'position_sum',
            'avg_position',
          ]
        : [
            'date',
            'client_name',
            'source',
            'account_name',
            'breakdown_type',
            'dimension_1',
            'dimension_2',
            'thumbnail_url',
            'campaign',
            'spend',
            'impressions',
            'reach',
            'clicks',
            'ctr',
            'cpc',
            'conversions',
            'revenue',
            'roas',
            'leads',
            'sessions',
            'users',
            'pageviews',
            'engagements',
            'reactions',
            'comments',
            'shares',
            'video_views',
            'engagement_rate',
            'position_sum',
            'avg_position',
          ];

    const rows = rawRows.map((r) => {
      const spend = Number(Number(r.spend || 0).toFixed(2));
      const impressions = Math.round(Number(r.impressions || 0));
      const reach = Math.round(Number(r.reach || 0));
      const clicks = Math.round(Number(r.clicks || 0));
      const conversions = Number(Number(r.conversions || 0).toFixed(2));
      const revenue = Number(Number(r.revenue || 0).toFixed(2));
      const engagements = Math.round(Number(r.engagements || 0));
      const reactions = Math.round(Number(r.reactions || 0));
      const comments = Math.round(Number(r.comments || 0));
      const shares = Math.round(Number(r.shares || 0));
      const videoViews = Math.round(Number(r.video_views || 0));
      const positionSum = Number(r.position_sum || 0);
      const enriched: Record<string, unknown> = {
        ...r,
        spend,
        impressions,
        reach,
        clicks,
        conversions,
        revenue,
        leads: Math.round(Number(r.leads || 0)),
        sessions: Math.round(Number(r.sessions || 0)),
        users: Math.round(Number(r.users || 0)),
        pageviews: Math.round(Number(r.pageviews || 0)),
        engagements,
        reactions,
        comments,
        shares,
        video_views: videoViews,
        engagement_rate: safeDiv(engagements, impressions || reach, 100),
        ctr: safeDiv(clicks, impressions, 100),
        cpc: safeDiv(spend, clicks),
        cpa: safeDiv(spend, conversions),
        roas: safeDiv(revenue, spend),
        position_sum: positionSum,
        avg_position: impressions > 0 ? Number((positionSum / impressions).toFixed(2)) : 0,
      };
      const out: Record<string, unknown> = {};
      for (const f of baseFields) {
        out[f] = enriched[f] ?? '';
      }
      return out;
    });

    return {
      rows,
      fields: baseFields,
      dateFrom,
      dateTo,
      total: rows.length,
    };
  }
}
