import { formatIsoDate, resolveDateRange } from '../../shared/fields.js';
import { isConnectorId } from '../../shared/connectors.js';
import type {
  AttributionCampaignRow,
  AttributionChannelRow,
  AttributionDailyPoint,
  AttributionKpis,
  AttributionSummaryData,
  ConnectorId,
  CreativeFatigueData,
  CreativeFatigueItem,
  CreativeFatigueStatus,
} from '../../shared/types.js';
import type { Repository } from '../db/repository.js';
import { buildFxSqlMultiplier, resolveQueryFx } from './fx-service.js';
import { SurveyService } from './survey-service.js';

export const PAID_MEDIA_SOURCES: readonly ConnectorId[] = [
  'meta_ads',
  'google_ads',
  'microsoft_ads',
  'tiktok_ads',
  'linkedin_ads',
  'pinterest_ads',
  'snapchat_ads',
  'reddit_ads',
  'amazon_ads',
  'amazon_dsp',
  'apple_ads',
  'adroll',
  'stackadapt',
  'chatgpt_ads',
  'google_sheets_source',
  'dv360',
  'the_trade_desk',
];

export const COMMERCE_SOURCES: readonly ConnectorId[] = ['shopify', 'woocommerce', 'stripe'];

export const CONNECTOR_TO_CHANNEL: Record<string, string> = {
  meta_ads: 'Meta Ads',
  google_ads: 'Google Ads',
  microsoft_ads: 'Microsoft Ads',
  tiktok_ads: 'TikTok Ads',
  linkedin_ads: 'LinkedIn Ads',
  pinterest_ads: 'Pinterest Ads',
  snapchat_ads: 'Snapchat Ads',
  reddit_ads: 'Reddit Ads',
  amazon_ads: 'Amazon Ads',
  amazon_dsp: 'Amazon DSP',
  apple_ads: 'Apple Ads',
  adroll: 'AdRoll',
  stackadapt: 'StackAdapt',
  chatgpt_ads: 'ChatGPT Ads',
  google_sheets_source: 'Offline & Sheets',
  dv360: 'Google DV360',
  the_trade_desk: 'The Trade Desk',
};

const CHANNEL_TO_CONNECTOR: Record<string, ConnectorId> = {
  'Meta Ads': 'meta_ads',
  'Google Ads': 'google_ads',
  'Microsoft Ads': 'microsoft_ads',
  'TikTok Ads': 'tiktok_ads',
  'LinkedIn Ads': 'linkedin_ads',
  'Pinterest Ads': 'pinterest_ads',
  'Snapchat Ads': 'snapchat_ads',
  'Reddit Ads': 'reddit_ads',
  'Amazon Ads': 'amazon_ads',
  'Amazon DSP': 'amazon_dsp',
  'Apple Ads': 'apple_ads',
  AdRoll: 'adroll',
  StackAdapt: 'stackadapt',
  'ChatGPT Ads': 'chatgpt_ads',
  'Offline & Sheets': 'google_sheets_source',
  'Google DV360': 'dv360',
  'The Trade Desk': 'the_trade_desk',
};

function safeDiv(num: number, den: number, multiplier = 1, digits = 2): number {
  if (!den || !Number.isFinite(den)) return 0;
  return Number(((num / den) * multiplier).toFixed(digits));
}

function pctDelta(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || previous === 0) {
    return current === 0 ? 0 : null;
  }
  return Number((((current - previous) / Math.abs(previous)) * 100).toFixed(1));
}

function computePreviousRange(dateFrom: string, dateTo: string) {
  const start = new Date(`${dateFrom}T00:00:00Z`);
  const end = new Date(`${dateTo}T00:00:00Z`);
  const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1);
  const prevEnd = new Date(start.getTime() - 86_400_000);
  const prevStart = new Date(prevEnd.getTime() - (days - 1) * 86_400_000);
  return {
    previousFrom: formatIsoDate(prevStart),
    previousTo: formatIsoDate(prevEnd),
    days,
  };
}

function buildAttributionKpis(input: {
  paidSpend: number;
  verifiedRevenue: number;
  platformReportedRevenue: number;
  platformReportedConversions: number;
  totalOrders: number;
  newCustomerOrders: number;
  newCustomerRevenue: number;
}): AttributionKpis {
  const paidSpend = Number(input.paidSpend.toFixed(2));
  const verifiedRevenue = Number(input.verifiedRevenue.toFixed(2));
  const platformReportedRevenue = Number(input.platformReportedRevenue.toFixed(2));
  const platformReportedConversions = Number(input.platformReportedConversions.toFixed(2));
  const totalOrders = Math.round(input.totalOrders);
  const newCustomerOrders = Math.round(input.newCustomerOrders);
  const returningCustomerOrders = Math.max(0, totalOrders - newCustomerOrders);
  const newCustomerRevenue = Number(input.newCustomerRevenue.toFixed(2));
  const returningCustomerRevenue = Number(Math.max(0, verifiedRevenue - newCustomerRevenue).toFixed(2));
  const newCustomerPct = safeDiv(newCustomerOrders, totalOrders, 100, 1);

  const mer = safeDiv(verifiedRevenue, paidSpend, 1, 2);
  const amer = safeDiv(newCustomerRevenue, paidSpend, 1, 2);
  const platformRoas = safeDiv(platformReportedRevenue, paidSpend, 1, 2);
  const overReportingDelta = Number((platformReportedRevenue - verifiedRevenue).toFixed(2));
  const overReportingPct =
    verifiedRevenue > 0
      ? Number((((platformReportedRevenue - verifiedRevenue) / verifiedRevenue) * 100).toFixed(1))
      : null;

  return {
    paidSpend,
    verifiedRevenue,
    platformReportedRevenue,
    platformReportedConversions,
    totalOrders,
    newCustomerOrders,
    returningCustomerOrders,
    newCustomerRevenue,
    returningCustomerRevenue,
    newCustomerPct,
    mer,
    amer,
    platformRoas,
    overReportingDelta,
    overReportingPct,
    cac: safeDiv(paidSpend, totalOrders, 1, 2),
    ncac: safeDiv(paidSpend, newCustomerOrders, 1, 2),
    aov: safeDiv(verifiedRevenue, totalOrders, 1, 2),
    newCustomerAov: safeDiv(newCustomerRevenue, newCustomerOrders, 1, 2),
  };
}

export interface AttributionFilterOptions {
  workspaceId?: string;
  datePreset?: string;
  dateFrom?: string;
  dateTo?: string;
  sources?: string[];
  accounts?: string[];
  clients?: string[];
  reportingCurrency?: string;
}

export interface CreativeFatigueOptions extends AttributionFilterOptions {
  minSpend?: number;
  limit?: number;
}

/**
 * Pure creative fatigue scorer for unit testing and production scoring.
 */
export function evaluateCreativeFatigue(input: {
  recentSpend: number;
  priorSpend: number;
  recentImpressions: number;
  priorImpressions: number;
  recentReach: number;
  recentClicks: number;
  priorClicks: number;
  recentConversions: number;
  priorConversions: number;
}): {
  status: CreativeFatigueStatus;
  fatigueScore: number;
  recentFrequency: number;
  recentCtr: number;
  priorCtr: number;
  ctrChangePct: number | null;
  recentCpm: number;
  priorCpm: number;
  cpmChangePct: number | null;
  recentCpa: number;
  priorCpa: number;
  cpaChangePct: number | null;
  reasons: string[];
} {
  const recentCtr = safeDiv(input.recentClicks, input.recentImpressions, 100, 2);
  const priorCtr = safeDiv(input.priorClicks, input.priorImpressions, 100, 2);
  const ctrChangePct = priorCtr > 0 ? pctDelta(recentCtr, priorCtr) : null;

  const recentCpm = safeDiv(input.recentSpend, input.recentImpressions, 1000, 2);
  const priorCpm = safeDiv(input.priorSpend, input.priorImpressions, 1000, 2);
  const cpmChangePct = priorCpm > 0 ? pctDelta(recentCpm, priorCpm) : null;

  const recentCpa = safeDiv(input.recentSpend, input.recentConversions, 1, 2);
  const priorCpa = safeDiv(input.priorSpend, input.priorConversions, 1, 2);
  const cpaChangePct = priorCpa > 0 && recentCpa > 0 ? pctDelta(recentCpa, priorCpa) : null;

  const recentFrequency = input.recentReach > 0 ? safeDiv(input.recentImpressions, input.recentReach, 1, 2) : 0;

  let score = 0;
  const reasons: string[] = [];

  if (ctrChangePct !== null && ctrChangePct <= -20 && input.priorImpressions >= 500) {
    score += ctrChangePct <= -35 ? 40 : 28;
    reasons.push(`CTR dropped ${Math.abs(ctrChangePct)}% (${priorCtr.toFixed(2)}% -> ${recentCtr.toFixed(2)}%)`);
  }
  if (cpmChangePct !== null && cpmChangePct >= 20 && input.priorImpressions >= 500) {
    score += cpmChangePct >= 35 ? 30 : 20;
    reasons.push(`CPM rose ${cpmChangePct}% ($${priorCpm.toFixed(2)} -> $${recentCpm.toFixed(2)})`);
  }
  if (recentFrequency >= 3.0) {
    score += recentFrequency >= 4.0 ? 30 : 18;
    reasons.push(`High audience frequency (${recentFrequency.toFixed(2)}x)`);
  }
  if (cpaChangePct !== null && cpaChangePct >= 25 && input.priorConversions >= 2) {
    score += cpaChangePct >= 45 ? 30 : 20;
    reasons.push(`CPA climbed ${cpaChangePct}% ($${priorCpa.toFixed(2)} -> $${recentCpa.toFixed(2)})`);
  }
  if (input.recentSpend >= 100 && input.recentConversions === 0 && input.priorConversions >= 2) {
    score += 35;
    reasons.push(`Spent $${Math.round(input.recentSpend)} recently with 0 conversions (was ${Math.round(input.priorConversions)})`);
  }

  const clamped = Math.min(100, score);
  const status: CreativeFatigueStatus =
    clamped >= 45 ? 'fatigued' : clamped >= 20 ? 'watch' : 'healthy';

  return {
    status,
    fatigueScore: clamped,
    recentFrequency,
    recentCtr,
    priorCtr,
    ctrChangePct,
    recentCpm,
    priorCpm,
    cpmChangePct,
    recentCpa,
    priorCpa,
    cpaChangePct,
    reasons,
  };
}

export class AttributionService {
  constructor(private readonly repo: Repository) {}

  async getAttributionSummary(options: AttributionFilterOptions = {}): Promise<AttributionSummaryData> {
    const workspaceId = options.workspaceId || 'ws_default';
    const { dateFrom, dateTo } = resolveDateRange(options.datePreset || 'last_30d', options.dateFrom, options.dateTo);
    const { previousFrom, previousTo, days } = computePreviousRange(dateFrom, dateTo);

    const requestedSources = (options.sources || [])
      .map((s) => s.trim())
      .filter((s) => s && s !== 'all' && isConnectorId(s));
    const validAccounts = (options.accounts || []).map((a) => a.trim()).filter((a) => a && a !== 'all');
    const validClients = (options.clients || []).map((c) => c.trim()).filter((c) => c && c !== 'all');

    const activePaidSources =
      requestedSources.length > 0
        ? PAID_MEDIA_SOURCES.filter((s) => requestedSources.includes(s))
        : [...PAID_MEDIA_SOURCES];
    const activeCommerceSources =
      requestedSources.length > 0
        ? COMMERCE_SOURCES.filter((s) => requestedSources.includes(s))
        : [...COMMERCE_SOURCES];

    const buildMetricsFilter = (from: string, to: string, sourceList: readonly string[]) => {
      const where: string[] = ['m.date >= $1', 'm.date <= $2', 'm.source = ANY($3::text[])', 'c.workspace_id = $4'];
      const params: unknown[] = [from, to, [...sourceList], workspaceId];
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

    const buildOrdersFilter = (from: string, to: string) => {
      const where: string[] = ['o.order_date >= $1', 'o.order_date <= $2', 'c.workspace_id = $3'];
      const params: unknown[] = [from, to, workspaceId];
      if (activeCommerceSources.length > 0 && requestedSources.length > 0) {
        params.push([...activeCommerceSources]);
        where.push(`o.source = ANY($${params.length}::text[])`);
      }
      if (validAccounts.length > 0) {
        params.push(validAccounts);
        where.push(`(o.account_id = ANY($${params.length}::text[]) OR o.account_name = ANY($${params.length}::text[]))`);
      }
      if (validClients.length > 0) {
        params.push(validClients);
        where.push(`COALESCE(c.client_name, '') = ANY($${params.length}::text[])`);
      }
      return { whereSql: where.join(' AND '), params };
    };

    const curPaid = buildMetricsFilter(dateFrom, dateTo, activePaidSources.length > 0 ? activePaidSources : PAID_MEDIA_SOURCES);
    const prevPaid = buildMetricsFilter(previousFrom, previousTo, activePaidSources.length > 0 ? activePaidSources : PAID_MEDIA_SOURCES);
    const curOrders = buildOrdersFilter(dateFrom, dateTo);
    const prevOrders = buildOrdersFilter(previousFrom, previousTo);
    const curFallbackComm = buildMetricsFilter(dateFrom, dateTo, activeCommerceSources.length > 0 ? activeCommerceSources : COMMERCE_SOURCES);
    const prevFallbackComm = buildMetricsFilter(previousFrom, previousTo, activeCommerceSources.length > 0 ? activeCommerceSources : COMMERCE_SOURCES);

    // Detect currencies across both paid metrics and commerce orders
    const [paidCurRes, orderCurRes, commDailyCurRes] = await Promise.all([
      this.repo.db.query<{ currency: string }>(
        `SELECT DISTINCT UPPER(COALESCE(NULLIF(m.currency, ''), 'USD')) AS currency
         FROM metrics_daily m LEFT JOIN connections c ON c.id = m.connection_id
         WHERE ${curPaid.whereSql}`,
        curPaid.params
      ),
      this.repo.db.query<{ currency: string }>(
        `SELECT DISTINCT UPPER(COALESCE(NULLIF(o.currency, ''), 'USD')) AS currency
         FROM commerce_orders o LEFT JOIN connections c ON c.id = o.connection_id
         WHERE ${curOrders.whereSql}`,
        curOrders.params
      ),
      this.repo.db.query<{ currency: string }>(
        `SELECT DISTINCT UPPER(COALESCE(NULLIF(m.currency, ''), 'USD')) AS currency
         FROM metrics_daily m LEFT JOIN connections c ON c.id = m.connection_id
         WHERE ${curFallbackComm.whereSql}`,
        curFallbackComm.params
      ),
    ]);

    const detectedCurrencies = Array.from(
      new Set([
        ...paidCurRes.rows.map((r) => String(r.currency || 'USD')),
        ...orderCurRes.rows.map((r) => String(r.currency || 'USD')),
        ...commDailyCurRes.rows.map((r) => String(r.currency || 'USD')),
      ])
    );

    const fx = await resolveQueryFx(this.repo.db, detectedCurrencies, options.reportingCurrency);
    const mMult = fx.fxApplied ? fx.sqlMultiplierExpr : '1.0';
    const oMult = fx.fxApplied
      ? buildFxSqlMultiplier('o.currency', fx.reportingCurrency, fx.currenciesDetected, fx.ratesToUsd)
      : '1.0';
    const mSpendSql = fx.fxApplied ? `(m.spend * ${mMult})` : 'm.spend';
    const mRevSql = fx.fxApplied ? `(m.revenue * ${mMult})` : 'm.revenue';
    const oRevSql = fx.fxApplied ? `(o.net_revenue * ${oMult})` : 'o.net_revenue';

    const [
      curPaidTotalsRes,
      prevPaidTotalsRes,
      curOrdersTotalsRes,
      prevOrdersTotalsRes,
      curPaidByDateRes,
      curOrdersByDateRes,
      curPaidBySourceRes,
      curOrdersByChannelRes,
      curPaidByCampaignRes,
      curOrdersByCampaignRes,
      curFallbackTotalsRes,
      prevFallbackTotalsRes,
      curFallbackByDateRes,
      availableClientsRes,
      availableSourcesRes,
    ] = await Promise.all([
      this.repo.db.query<Record<string, unknown>>(
        `SELECT COALESCE(SUM(${mSpendSql}), 0) AS spend, COALESCE(SUM(${mRevSql}), 0) AS revenue, COALESCE(SUM(m.conversions), 0) AS conversions
         FROM metrics_daily m LEFT JOIN connections c ON c.id = m.connection_id
         WHERE ${curPaid.whereSql}`,
        curPaid.params
      ),
      this.repo.db.query<Record<string, unknown>>(
        `SELECT COALESCE(SUM(${mSpendSql}), 0) AS spend, COALESCE(SUM(${mRevSql}), 0) AS revenue, COALESCE(SUM(m.conversions), 0) AS conversions
         FROM metrics_daily m LEFT JOIN connections c ON c.id = m.connection_id
         WHERE ${prevPaid.whereSql}`,
        prevPaid.params
      ),
      this.repo.db.query<Record<string, unknown>>(
        `SELECT
           COUNT(*)::int AS total_orders,
           COALESCE(SUM(${oRevSql}), 0) AS verified_revenue,
           COALESCE(SUM(CASE WHEN o.is_new_customer THEN 1 ELSE 0 END), 0)::int AS new_orders,
           COALESCE(SUM(CASE WHEN o.is_new_customer THEN ${oRevSql} ELSE 0 END), 0) AS new_revenue
         FROM commerce_orders o LEFT JOIN connections c ON c.id = o.connection_id
         WHERE ${curOrders.whereSql}`,
        curOrders.params
      ),
      this.repo.db.query<Record<string, unknown>>(
        `SELECT
           COUNT(*)::int AS total_orders,
           COALESCE(SUM(${oRevSql}), 0) AS verified_revenue,
           COALESCE(SUM(CASE WHEN o.is_new_customer THEN 1 ELSE 0 END), 0)::int AS new_orders,
           COALESCE(SUM(CASE WHEN o.is_new_customer THEN ${oRevSql} ELSE 0 END), 0) AS new_revenue
         FROM commerce_orders o LEFT JOIN connections c ON c.id = o.connection_id
         WHERE ${prevOrders.whereSql}`,
        prevOrders.params
      ),
      this.repo.db.query<Record<string, unknown>>(
        `SELECT m.date, COALESCE(SUM(${mSpendSql}), 0) AS spend, COALESCE(SUM(${mRevSql}), 0) AS revenue
         FROM metrics_daily m LEFT JOIN connections c ON c.id = m.connection_id
         WHERE ${curPaid.whereSql}
         GROUP BY m.date ORDER BY m.date ASC`,
        curPaid.params
      ),
      this.repo.db.query<Record<string, unknown>>(
        `SELECT
           o.order_date AS date,
           COUNT(*)::int AS total_orders,
           COALESCE(SUM(${oRevSql}), 0) AS verified_revenue,
           COALESCE(SUM(CASE WHEN o.is_new_customer THEN 1 ELSE 0 END), 0)::int AS new_orders,
           COALESCE(SUM(CASE WHEN o.is_new_customer THEN ${oRevSql} ELSE 0 END), 0) AS new_revenue
         FROM commerce_orders o LEFT JOIN connections c ON c.id = o.connection_id
         WHERE ${curOrders.whereSql}
         GROUP BY o.order_date ORDER BY o.order_date ASC`,
        curOrders.params
      ),
      this.repo.db.query<Record<string, unknown>>(
        `SELECT m.source, COALESCE(SUM(${mSpendSql}), 0) AS spend, COALESCE(SUM(${mRevSql}), 0) AS revenue, COALESCE(SUM(m.conversions), 0) AS conversions
         FROM metrics_daily m LEFT JOIN connections c ON c.id = m.connection_id
         WHERE ${curPaid.whereSql}
         GROUP BY m.source`,
        curPaid.params
      ),
      this.repo.db.query<Record<string, unknown>>(
        `SELECT
           o.attributed_channel AS channel,
           COUNT(*)::int AS verified_orders,
           COALESCE(SUM(${oRevSql}), 0) AS verified_revenue,
           COALESCE(SUM(CASE WHEN o.is_new_customer THEN 1 ELSE 0 END), 0)::int AS new_orders,
           COALESCE(SUM(CASE WHEN o.is_new_customer THEN ${oRevSql} ELSE 0 END), 0) AS new_revenue
         FROM commerce_orders o LEFT JOIN connections c ON c.id = o.connection_id
         WHERE ${curOrders.whereSql}
         GROUP BY o.attributed_channel`,
        curOrders.params
      ),
      this.repo.db.query<Record<string, unknown>>(
        `SELECT m.campaign, m.source, COALESCE(SUM(${mSpendSql}), 0) AS spend, COALESCE(SUM(${mRevSql}), 0) AS revenue
         FROM metrics_daily m LEFT JOIN connections c ON c.id = m.connection_id
         WHERE ${curPaid.whereSql} AND m.campaign <> ''
         GROUP BY m.campaign, m.source`,
        curPaid.params
      ),
      this.repo.db.query<Record<string, unknown>>(
        `SELECT
           o.utm_campaign AS campaign,
           o.attributed_channel AS channel,
           COUNT(*)::int AS verified_orders,
           COALESCE(SUM(${oRevSql}), 0) AS verified_revenue,
           COALESCE(SUM(CASE WHEN o.is_new_customer THEN 1 ELSE 0 END), 0)::int AS new_orders
         FROM commerce_orders o LEFT JOIN connections c ON c.id = o.connection_id
         WHERE ${curOrders.whereSql} AND o.utm_campaign <> ''
         GROUP BY o.utm_campaign, o.attributed_channel`,
        curOrders.params
      ),
      this.repo.db.query<Record<string, unknown>>(
        `SELECT COALESCE(SUM(${mRevSql}), 0) AS revenue, COALESCE(SUM(m.conversions), 0) AS orders
         FROM metrics_daily m LEFT JOIN connections c ON c.id = m.connection_id
         WHERE ${curFallbackComm.whereSql}`,
        curFallbackComm.params
      ),
      this.repo.db.query<Record<string, unknown>>(
        `SELECT COALESCE(SUM(${mRevSql}), 0) AS revenue, COALESCE(SUM(m.conversions), 0) AS orders
         FROM metrics_daily m LEFT JOIN connections c ON c.id = m.connection_id
         WHERE ${prevFallbackComm.whereSql}`,
        prevFallbackComm.params
      ),
      this.repo.db.query<Record<string, unknown>>(
        `SELECT m.date, COALESCE(SUM(${mRevSql}), 0) AS revenue, COALESCE(SUM(m.conversions), 0) AS orders
         FROM metrics_daily m LEFT JOIN connections c ON c.id = m.connection_id
         WHERE ${curFallbackComm.whereSql}
         GROUP BY m.date ORDER BY m.date ASC`,
        curFallbackComm.params
      ),
      this.repo.db.query<{ client_name: string }>(
        `SELECT DISTINCT client_name FROM connections WHERE workspace_id = $1 AND client_name IS NOT NULL AND TRIM(client_name) <> '' ORDER BY client_name ASC`,
        [workspaceId]
      ),
      this.repo.db.query<{ source: string }>(
        `SELECT DISTINCT connector_id AS source FROM connections WHERE workspace_id = $1 ORDER BY source ASC`,
        [workspaceId]
      ),
    ]);

    const orderCountCur = Number(curOrdersTotalsRes.rows[0]?.total_orders || 0);
    const fallbackRevCur = Number(curFallbackTotalsRes.rows[0]?.revenue || 0);
    const fallbackOrdersCur = Number(curFallbackTotalsRes.rows[0]?.orders || 0);
    const revenueSource: AttributionSummaryData['revenueSource'] =
      orderCountCur > 0 ? 'commerce_orders' : fallbackRevCur > 0 || fallbackOrdersCur > 0 ? 'commerce_daily_fallback' : 'none';

    const curPaidRow = curPaidTotalsRes.rows[0] || {};
    const prevPaidRow = prevPaidTotalsRes.rows[0] || {};
    const curOrdRow = curOrdersTotalsRes.rows[0] || {};
    const prevOrdRow = prevOrdersTotalsRes.rows[0] || {};

    const kpis = buildAttributionKpis({
      paidSpend: Number(curPaidRow.spend || 0),
      verifiedRevenue: revenueSource === 'commerce_orders' ? Number(curOrdRow.verified_revenue || 0) : fallbackRevCur,
      platformReportedRevenue: Number(curPaidRow.revenue || 0),
      platformReportedConversions: Number(curPaidRow.conversions || 0),
      totalOrders: revenueSource === 'commerce_orders' ? orderCountCur : fallbackOrdersCur,
      newCustomerOrders: revenueSource === 'commerce_orders' ? Number(curOrdRow.new_orders || 0) : 0,
      newCustomerRevenue: revenueSource === 'commerce_orders' ? Number(curOrdRow.new_revenue || 0) : 0,
    });

    const prevFallbackRev = Number(prevFallbackTotalsRes.rows[0]?.revenue || 0);
    const prevFallbackOrders = Number(prevFallbackTotalsRes.rows[0]?.orders || 0);
    const prevOrderCount = Number(prevOrdRow.total_orders || 0);

    const previousKpis = buildAttributionKpis({
      paidSpend: Number(prevPaidRow.spend || 0),
      verifiedRevenue: prevOrderCount > 0 ? Number(prevOrdRow.verified_revenue || 0) : prevFallbackRev,
      platformReportedRevenue: Number(prevPaidRow.revenue || 0),
      platformReportedConversions: Number(prevPaidRow.conversions || 0),
      totalOrders: prevOrderCount > 0 ? prevOrderCount : prevFallbackOrders,
      newCustomerOrders: prevOrderCount > 0 ? Number(prevOrdRow.new_orders || 0) : 0,
      newCustomerRevenue: prevOrderCount > 0 ? Number(prevOrdRow.new_revenue || 0) : 0,
    });

    // Daily trend series combining paid spend & verified revenue
    const paidByDate = new Map(
      curPaidByDateRes.rows.map((r) => [
        String(r.date),
        { spend: Number(r.spend || 0), platformRev: Number(r.revenue || 0) },
      ])
    );
    const ordersByDate = new Map(
      (revenueSource === 'commerce_orders' ? curOrdersByDateRes.rows : curFallbackByDateRes.rows).map((r) => [
        String(r.date),
        {
          verifiedRev: Number(r.verified_revenue ?? r.revenue ?? 0),
          totalOrders: Number(r.total_orders ?? r.orders ?? 0),
          newOrders: Number(r.new_orders || 0),
          newRev: Number(r.new_revenue || 0),
        },
      ])
    );
    const allDates = Array.from(new Set([...paidByDate.keys(), ...ordersByDate.keys()])).sort();
    const byDate: AttributionDailyPoint[] = allDates.map((date) => {
      const p = paidByDate.get(date) || { spend: 0, platformRev: 0 };
      const o = ordersByDate.get(date) || { verifiedRev: 0, totalOrders: 0, newOrders: 0, newRev: 0 };
      return {
        date,
        paidSpend: Number(p.spend.toFixed(2)),
        verifiedRevenue: Number(o.verifiedRev.toFixed(2)),
        platformReportedRevenue: Number(p.platformRev.toFixed(2)),
        newCustomerRevenue: Number(o.newRev.toFixed(2)),
        totalOrders: Math.round(o.totalOrders),
        newCustomerOrders: Math.round(o.newOrders),
        mer: safeDiv(o.verifiedRev, p.spend, 1, 2),
        amer: safeDiv(o.newRev, p.spend, 1, 2),
        ncac: safeDiv(p.spend, o.newOrders, 1, 2),
        platformRoas: safeDiv(p.platformRev, p.spend, 1, 2),
      };
    });

    // Channel reconciliation table
    const channelMap = new Map<
      string,
      {
        connectorId: ConnectorId | null;
        paidSpend: number;
        platformReportedRevenue: number;
        platformReportedConversions: number;
        verifiedRevenue: number;
        verifiedOrders: number;
        newCustomerOrders: number;
        newCustomerRevenue: number;
      }
    >();

    for (const r of curPaidBySourceRes.rows) {
      const src = String(r.source) as ConnectorId;
      const ch = CONNECTOR_TO_CHANNEL[src] || src;
      const cur = channelMap.get(ch) || {
        connectorId: src,
        paidSpend: 0,
        platformReportedRevenue: 0,
        platformReportedConversions: 0,
        verifiedRevenue: 0,
        verifiedOrders: 0,
        newCustomerOrders: 0,
        newCustomerRevenue: 0,
      };
      cur.paidSpend += Number(r.spend || 0);
      cur.platformReportedRevenue += Number(r.revenue || 0);
      cur.platformReportedConversions += Number(r.conversions || 0);
      channelMap.set(ch, cur);
    }

    for (const r of curOrdersByChannelRes.rows) {
      const ch = String(r.channel || 'Direct / Unattributed');
      const cur = channelMap.get(ch) || {
        connectorId: CHANNEL_TO_CONNECTOR[ch] || null,
        paidSpend: 0,
        platformReportedRevenue: 0,
        platformReportedConversions: 0,
        verifiedRevenue: 0,
        verifiedOrders: 0,
        newCustomerOrders: 0,
        newCustomerRevenue: 0,
      };
      cur.verifiedRevenue += Number(r.verified_revenue || 0);
      cur.verifiedOrders += Number(r.verified_orders || 0);
      cur.newCustomerOrders += Number(r.new_orders || 0);
      cur.newCustomerRevenue += Number(r.new_revenue || 0);
      channelMap.set(ch, cur);
    }

    const totalVerifiedForShare = Array.from(channelMap.values()).reduce((s, c) => s + c.verifiedRevenue, 0);
    const byChannel: AttributionChannelRow[] = Array.from(channelMap.entries())
      .map(([channel, d]) => {
        const verifiedRoas = safeDiv(d.verifiedRevenue, d.paidSpend, 1, 2);
        const platformRoas = safeDiv(d.platformReportedRevenue, d.paidSpend, 1, 2);
        const roasDiscrepancyPct =
          d.verifiedRevenue > 0 && d.platformReportedRevenue > 0
            ? Number((((d.platformReportedRevenue - d.verifiedRevenue) / d.verifiedRevenue) * 100).toFixed(1))
            : null;
        return {
          channel,
          connectorId: d.connectorId,
          paidSpend: Number(d.paidSpend.toFixed(2)),
          platformReportedRevenue: Number(d.platformReportedRevenue.toFixed(2)),
          platformReportedConversions: Number(d.platformReportedConversions.toFixed(2)),
          verifiedRevenue: Number(d.verifiedRevenue.toFixed(2)),
          verifiedOrders: Math.round(d.verifiedOrders),
          newCustomerOrders: Math.round(d.newCustomerOrders),
          newCustomerRevenue: Number(d.newCustomerRevenue.toFixed(2)),
          verifiedRoas,
          platformRoas,
          roasDiscrepancyPct,
          verifiedCpa: safeDiv(d.paidSpend, d.verifiedOrders, 1, 2),
          ncac: safeDiv(d.paidSpend, d.newCustomerOrders, 1, 2),
          shareOfVerifiedRevenuePct: safeDiv(d.verifiedRevenue, totalVerifiedForShare, 100, 1),
        };
      })
      .sort((a, b) => b.verifiedRevenue + b.paidSpend - (a.verifiedRevenue + a.paidSpend));

    // Campaign-level verified UTM matching
    const campMap = new Map<
      string,
      {
        campaign: string;
        channel: string;
        paidSpend: number;
        platformReportedRevenue: number;
        verifiedRevenue: number;
        verifiedOrders: number;
        newCustomerOrders: number;
      }
    >();

    for (const r of curPaidByCampaignRes.rows) {
      const name = String(r.campaign || '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const ch = CONNECTOR_TO_CHANNEL[String(r.source)] || String(r.source);
      const cur = campMap.get(key) || {
        campaign: name,
        channel: ch,
        paidSpend: 0,
        platformReportedRevenue: 0,
        verifiedRevenue: 0,
        verifiedOrders: 0,
        newCustomerOrders: 0,
      };
      cur.paidSpend += Number(r.spend || 0);
      cur.platformReportedRevenue += Number(r.revenue || 0);
      campMap.set(key, cur);
    }

    for (const r of curOrdersByCampaignRes.rows) {
      const name = String(r.campaign || '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const cur = campMap.get(key) || {
        campaign: name,
        channel: String(r.channel || 'Direct / Unattributed'),
        paidSpend: 0,
        platformReportedRevenue: 0,
        verifiedRevenue: 0,
        verifiedOrders: 0,
        newCustomerOrders: 0,
      };
      cur.verifiedRevenue += Number(r.verified_revenue || 0);
      cur.verifiedOrders += Number(r.verified_orders || 0);
      cur.newCustomerOrders += Number(r.new_orders || 0);
      campMap.set(key, cur);
    }

    const byCampaign: AttributionCampaignRow[] = Array.from(campMap.values())
      .map((c) => ({
        campaign: c.campaign,
        channel: c.channel,
        paidSpend: Number(c.paidSpend.toFixed(2)),
        platformReportedRevenue: Number(c.platformReportedRevenue.toFixed(2)),
        verifiedRevenue: Number(c.verifiedRevenue.toFixed(2)),
        verifiedOrders: Math.round(c.verifiedOrders),
        newCustomerOrders: Math.round(c.newCustomerOrders),
        verifiedRoas: safeDiv(c.verifiedRevenue, c.paidSpend, 1, 2),
        platformRoas: safeDiv(c.platformReportedRevenue, c.paidSpend, 1, 2),
        verifiedCpa: safeDiv(c.paidSpend, c.verifiedOrders, 1, 2),
      }))
      .sort((a, b) => b.verifiedRevenue + b.paidSpend - (a.verifiedRevenue + a.paidSpend))
      .slice(0, 50);

    const surveyService = new SurveyService(this.repo);
    const surveyAttribution = await surveyService.getSurveyAttribution({
      workspaceId,
      dateFrom,
      dateTo,
      clients: validClients.length > 0 ? validClients : undefined,
      reportingCurrency: fx.reportingCurrency,
    });

    return {
      dateRange: { from: dateFrom, to: dateTo, previousFrom, previousTo, days },
      currency: {
        reportingCurrency: fx.reportingCurrency,
        currenciesDetected: fx.currenciesDetected,
        fxApplied: fx.fxApplied,
      },
      revenueSource,
      kpis,
      previousKpis,
      deltas: {
        paidSpendPct: pctDelta(kpis.paidSpend, previousKpis.paidSpend),
        verifiedRevenuePct: pctDelta(kpis.verifiedRevenue, previousKpis.verifiedRevenue),
        merPct: pctDelta(kpis.mer, previousKpis.mer),
        amerPct: pctDelta(kpis.amer, previousKpis.amer),
        ncacPct: pctDelta(kpis.ncac, previousKpis.ncac),
        newCustomerOrdersPct: pctDelta(kpis.newCustomerOrders, previousKpis.newCustomerOrders),
      },
      byDate,
      byChannel,
      byCampaign,
      surveyAttribution,
      availableFilters: {
        clients: availableClientsRes.rows.map((r) => String(r.client_name)),
        sources: availableSourcesRes.rows.map((r) => String(r.source)).filter(isConnectorId),
      },
    };
  }

  async getCreativeFatigue(options: CreativeFatigueOptions = {}): Promise<CreativeFatigueData> {
    const workspaceId = options.workspaceId || 'ws_default';
    const { dateFrom, dateTo } = resolveDateRange(options.datePreset || 'last_30d', options.dateFrom, options.dateTo);
    const startDt = new Date(`${dateFrom}T00:00:00Z`);
    const endDt = new Date(`${dateTo}T00:00:00Z`);
    const totalDays = Math.max(2, Math.round((endDt.getTime() - startDt.getTime()) / 86_400_000) + 1);

    // Compare the most recent 7 days (or half the window if shorter) against the immediately preceding equal window
    const halfWindow = Math.max(1, Math.min(7, Math.floor(totalDays / 2)));
    const recentToDt = endDt;
    const recentFromDt = new Date(recentToDt.getTime() - (halfWindow - 1) * 86_400_000);
    const priorToDt = new Date(recentFromDt.getTime() - 86_400_000);
    const priorFromDt = new Date(priorToDt.getTime() - (halfWindow - 1) * 86_400_000);

    const recentFrom = formatIsoDate(recentFromDt);
    const recentTo = formatIsoDate(recentToDt);
    const priorFrom = formatIsoDate(priorFromDt);
    const priorTo = formatIsoDate(priorToDt);

    const requestedSources = (options.sources || [])
      .map((s) => s.trim())
      .filter((s) => s && s !== 'all' && isConnectorId(s));
    const activePaidSources =
      requestedSources.length > 0
        ? PAID_MEDIA_SOURCES.filter((s) => requestedSources.includes(s))
        : [...PAID_MEDIA_SOURCES];
    const validAccounts = (options.accounts || []).map((a) => a.trim()).filter((a) => a && a !== 'all');
    const validClients = (options.clients || []).map((c) => c.trim()).filter((c) => c && c !== 'all');

    const where: string[] = ['m.date >= $1', 'm.date <= $2', 'm.source = ANY($3::text[])', 'c.workspace_id = $4'];
    const params: unknown[] = [
      priorFrom,
      recentTo,
      activePaidSources.length > 0 ? [...activePaidSources] : [...PAID_MEDIA_SOURCES],
      workspaceId,
    ];
    if (validAccounts.length > 0) {
      params.push(validAccounts);
      where.push(`(m.account_id = ANY($${params.length}::text[]) OR m.account_name = ANY($${params.length}::text[]))`);
    }
    if (validClients.length > 0) {
      params.push(validClients);
      where.push(`COALESCE(c.client_name, '') = ANY($${params.length}::text[])`);
    }
    const whereSql = where.join(' AND ');

    const curCheck = await this.repo.db.query<{ currency: string }>(
      `SELECT DISTINCT UPPER(COALESCE(NULLIF(m.currency, ''), 'USD')) AS currency
       FROM metrics_daily m LEFT JOIN connections c ON c.id = m.connection_id
       WHERE ${whereSql}`,
      params
    );
    const fx = await resolveQueryFx(
      this.repo.db,
      curCheck.rows.map((r) => String(r.currency || 'USD')),
      options.reportingCurrency
    );
    const spendSql = fx.fxApplied ? `(m.spend * ${fx.sqlMultiplierExpr})` : 'm.spend';

    params.push(recentFrom, recentTo, priorFrom, priorTo);
    const rFromIdx = params.length - 3;
    const rToIdx = params.length - 2;
    const pFromIdx = params.length - 1;
    const pToIdx = params.length;

    const minSpend = Math.max(0, Number(options.minSpend ?? 10));
    const limit = Math.min(200, Math.max(1, Number(options.limit ?? 50)));

    const res = await this.repo.db.query<Record<string, unknown>>(
      `SELECT
         m.source,
         m.account_id,
         MAX(m.account_name) AS account_name,
         COALESCE(MAX(c.client_name), '') AS client_name,
         COALESCE(NULLIF(m.campaign, ''), m.campaign_id, 'Untitled Campaign') AS campaign,
         COALESCE(MAX(NULLIF(m.adgroup_name, '')), '') AS adgroup_name,
         COALESCE(NULLIF(m.ad_id, ''), NULLIF(m.ad_name, ''), NULLIF(m.campaign_id, ''), m.campaign) AS ad_key,
         COALESCE(MAX(NULLIF(m.ad_name, '')), MAX(NULLIF(m.adgroup_name, '')), MAX(NULLIF(m.campaign, '')), 'Untitled Ad') AS ad_name,
         COALESCE(SUM(CASE WHEN m.date >= $${rFromIdx} AND m.date <= $${rToIdx} THEN ${spendSql} ELSE 0 END), 0) AS recent_spend,
         COALESCE(SUM(CASE WHEN m.date >= $${pFromIdx} AND m.date <= $${pToIdx} THEN ${spendSql} ELSE 0 END), 0) AS prior_spend,
         COALESCE(SUM(CASE WHEN m.date >= $${rFromIdx} AND m.date <= $${rToIdx} THEN m.impressions ELSE 0 END), 0) AS recent_impressions,
         COALESCE(SUM(CASE WHEN m.date >= $${pFromIdx} AND m.date <= $${pToIdx} THEN m.impressions ELSE 0 END), 0) AS prior_impressions,
         COALESCE(SUM(CASE WHEN m.date >= $${rFromIdx} AND m.date <= $${rToIdx} THEN m.reach ELSE 0 END), 0) AS recent_reach,
         COALESCE(SUM(CASE WHEN m.date >= $${rFromIdx} AND m.date <= $${rToIdx} THEN m.clicks ELSE 0 END), 0) AS recent_clicks,
         COALESCE(SUM(CASE WHEN m.date >= $${pFromIdx} AND m.date <= $${pToIdx} THEN m.clicks ELSE 0 END), 0) AS prior_clicks,
         COALESCE(SUM(CASE WHEN m.date >= $${rFromIdx} AND m.date <= $${rToIdx} THEN m.conversions ELSE 0 END), 0) AS recent_conversions,
         COALESCE(SUM(CASE WHEN m.date >= $${pFromIdx} AND m.date <= $${pToIdx} THEN m.conversions ELSE 0 END), 0) AS prior_conversions
       FROM metrics_daily m
       LEFT JOIN connections c ON c.id = m.connection_id
       WHERE ${whereSql}
       GROUP BY m.source, m.account_id, COALESCE(NULLIF(m.campaign, ''), m.campaign_id, 'Untitled Campaign'),
                COALESCE(NULLIF(m.ad_id, ''), NULLIF(m.ad_name, ''), NULLIF(m.campaign_id, ''), m.campaign)
       HAVING SUM(CASE WHEN m.date >= $${rFromIdx} AND m.date <= $${rToIdx} THEN ${spendSql} ELSE 0 END) >= ${minSpend}`,
      params
    );

    const items: CreativeFatigueItem[] = res.rows.map((r) => {
      const recentSpend = Number(Number(r.recent_spend || 0).toFixed(2));
      const priorSpend = Number(Number(r.prior_spend || 0).toFixed(2));
      const recentImpressions = Math.round(Number(r.recent_impressions || 0));
      const priorImpressions = Math.round(Number(r.prior_impressions || 0));
      const recentReach = Math.round(Number(r.recent_reach || 0));
      const recentClicks = Math.round(Number(r.recent_clicks || 0));
      const priorClicks = Math.round(Number(r.prior_clicks || 0));
      const recentConversions = Number(Number(r.recent_conversions || 0).toFixed(2));
      const priorConversions = Number(Number(r.prior_conversions || 0).toFixed(2));

      const scored = evaluateCreativeFatigue({
        recentSpend,
        priorSpend,
        recentImpressions,
        priorImpressions,
        recentReach,
        recentClicks,
        priorClicks,
        recentConversions,
        priorConversions,
      });

      return {
        source: String(r.source) as ConnectorId,
        accountId: String(r.account_id || ''),
        accountName: String(r.account_name || r.account_id || ''),
        clientName: String(r.client_name || ''),
        campaign: String(r.campaign || ''),
        adgroupName: String(r.adgroup_name || ''),
        adId: String(r.ad_key || ''),
        adName: String(r.ad_name || ''),
        status: scored.status,
        fatigueScore: scored.fatigueScore,
        recentSpend,
        priorSpend,
        recentImpressions,
        recentReach,
        recentFrequency: scored.recentFrequency,
        recentCtr: scored.recentCtr,
        priorCtr: scored.priorCtr,
        ctrChangePct: scored.ctrChangePct,
        recentCpm: scored.recentCpm,
        priorCpm: scored.priorCpm,
        cpmChangePct: scored.cpmChangePct,
        recentCpa: scored.recentCpa,
        priorCpa: scored.priorCpa,
        cpaChangePct: scored.cpaChangePct,
        recentConversions,
        reasons: scored.reasons,
      };
    });

    items.sort((a, b) => b.fatigueScore - a.fatigueScore || b.recentSpend - a.recentSpend);

    const fatiguedCount = items.filter((i) => i.status === 'fatigued').length;
    const watchCount = items.filter((i) => i.status === 'watch').length;
    const healthyCount = items.filter((i) => i.status === 'healthy').length;
    const spendAtRisk = Number(
      items
        .filter((i) => i.status === 'fatigued' || i.status === 'watch')
        .reduce((s, i) => s + i.recentSpend, 0)
        .toFixed(2)
    );

    return {
      dateRange: { from: dateFrom, to: dateTo, recentFrom, recentTo, priorFrom, priorTo },
      currency: {
        reportingCurrency: fx.reportingCurrency,
        currenciesDetected: fx.currenciesDetected,
        fxApplied: fx.fxApplied,
      },
      summary: {
        totalActiveAds: items.length,
        fatiguedCount,
        watchCount,
        healthyCount,
        spendAtRisk,
      },
      items: items.slice(0, limit),
    };
  }
}
