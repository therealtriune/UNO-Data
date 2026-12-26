import type { AiSdkQueryRequest } from '../../shared/ai-dashboards.js';
import type { DashboardLayoutMode } from '../../shared/dashboards.js';
import { formatIsoDate, resolveDateRange } from '../../shared/fields.js';
import { isConnectorId } from '../../shared/connectors.js';
import type { ConnectorId, DatePreset } from '../../shared/types.js';
import type { Repository } from '../db/repository.js';
import { AttributionService } from './attribution-service.js';
import { resolveQueryFx, type FxResolution } from './fx-service.js';
import { QueryService } from './query-service.js';

export interface DashboardScopeInfo {
  id: string;
  workspaceId?: string;
  slug: string;
  title: string;
  description: string;
  clientScope: string | null;
  accountScope: string[];
  defaultDatePreset: DatePreset;
  layoutMode: DashboardLayoutMode;
}

export interface AiSdkQueryContext {
  workspaceId?: string;
  dashboard: DashboardScopeInfo;
  datePreset?: string;
  dateFrom?: string;
  dateTo?: string;
  enforcedClientScope?: string | null;
  enforcedAccountScope?: string[] | null;
}

function safeDiv(num: number, den: number, multiplier = 1): number {
  if (!den || !Number.isFinite(den)) return 0;
  return Number(((num / den) * multiplier).toFixed(4));
}

function pctDelta(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || previous === 0) {
    return current === 0 ? 0 : null;
  }
  return Number((((current - previous) / Math.abs(previous)) * 100).toFixed(1));
}

function computeComparisonRange(
  dateFrom: string,
  dateTo: string,
  compareMode: 'previous_period' | 'weekdays_matched' | 'none' = 'previous_period'
): { previousFrom: string; previousTo: string; days: number } {
  const start = new Date(`${dateFrom}T00:00:00Z`);
  const end = new Date(`${dateTo}T00:00:00Z`);
  const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1);

  if (compareMode === 'weekdays_matched') {
    // Shift backward by the smallest whole number of weeks >= days (preserves Mon-Sun alignment)
    const shiftWeeks = Math.max(1, Math.ceil(days / 7));
    const shiftMs = shiftWeeks * 7 * 86_400_000;
    return {
      previousFrom: formatIsoDate(new Date(start.getTime() - shiftMs)),
      previousTo: formatIsoDate(new Date(end.getTime() - shiftMs)),
      days,
    };
  }

  const prevEnd = new Date(start.getTime() - 86_400_000);
  const prevStart = new Date(prevEnd.getTime() - (days - 1) * 86_400_000);
  return {
    previousFrom: formatIsoDate(prevStart),
    previousTo: formatIsoDate(prevEnd),
    days,
  };
}

function mapKpiRow(row: Record<string, unknown> | undefined) {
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
  const videoViews = Math.round(Number(k.video_views || 0));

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
    cpm: safeDiv(spend, impressions, 1000),
    cpa: safeDiv(spend, conversions),
    cpl: safeDiv(spend, leads),
    conversionRate: safeDiv(conversions, clicks, 100),
    sessions,
    users,
    pageviews,
    leads,
    engagements,
    reactions,
    comments,
    shares,
    follows,
    videoViews,
    engagementRate: safeDiv(engagements, impressions, 100),
  };
}

function mapDateRow(r: Record<string, unknown>) {
  const spend = Number(Number(r.spend || 0).toFixed(2));
  const revenue = Number(Number(r.revenue || 0).toFixed(2));
  const clicks = Math.round(Number(r.clicks || 0));
  const impressions = Math.round(Number(r.impressions || 0));
  const conversions = Number(Number(r.conversions || 0).toFixed(2));
  const engagements = Math.round(Number(r.engagements || 0));
  return {
    date: String(r.date),
    spend,
    revenue,
    clicks,
    impressions,
    reach: Math.round(Number(r.reach || 0)),
    engagements,
    follows: Math.round(Number(r.follows || 0)),
    pageviews: Math.round(Number(r.pageviews || 0)),
    conversions,
    leads: Math.round(Number(r.leads || 0)),
    sessions: Math.round(Number(r.sessions || 0)),
    users: Math.round(Number(r.users || 0)),
    roas: safeDiv(revenue, spend),
    ctr: safeDiv(clicks, impressions, 100),
    cpc: safeDiv(spend, clicks),
    cpa: safeDiv(spend, conversions),
    engagementRate: safeDiv(engagements, impressions, 100),
  };
}

function resolveScopedAccounts(
  enforced: string[] | null | undefined,
  requested: string[] | undefined
): string[] | undefined {
  const cleanEnforced = (enforced || []).map((a) => a.trim()).filter(Boolean);
  const cleanRequested = (requested || []).map((a) => a.trim()).filter(Boolean);

  if (cleanEnforced.length > 0) {
    if (cleanRequested.length > 0) {
      const allowed = new Set(cleanEnforced.map((a) => a.toLowerCase()));
      const narrowed = cleanRequested.filter((a) => allowed.has(a.toLowerCase()));
      return narrowed.length > 0 ? narrowed : cleanEnforced;
    }
    return cleanEnforced;
  }
  return cleanRequested.length > 0 ? cleanRequested : undefined;
}

function sortRows(
  rows: Array<Record<string, unknown>>,
  sortBy?: string,
  sortDir: 'asc' | 'desc' = 'desc',
  groupBy?: string[]
): Array<Record<string, unknown>> {
  const key = sortBy?.trim();
  if (!key) {
    if (groupBy && groupBy.length === 1 && groupBy[0] === 'date') {
      return [...rows].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    }
    return rows;
  }
  const dir = sortDir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const av = a[key];
    const bv = b[key];
    if (key === 'date' || (typeof av === 'string' && typeof bv === 'string')) {
      return String(av || '').localeCompare(String(bv || '')) * dir;
    }
    const an = Number(av || 0);
    const bn = Number(bv || 0);
    return (an - bn) * dir;
  });
}

function buildWhereClause(
  from: string,
  to: string,
  filters: { workspaceId?: string; sources?: string[]; accounts?: string[]; clients?: string[]; campaign?: string }
) {
  const workspaceId = filters.workspaceId || 'ws_default';
  const where: string[] = ['m.date >= $1', 'm.date <= $2', 'c.workspace_id = $3'];
  const params: unknown[] = [from, to, workspaceId];

  const validSources = (filters.sources || []).filter((s) => s && s.toLowerCase() !== 'all' && isConnectorId(s));
  const validAccounts = (filters.accounts || [])
    .map((a) => a.trim().toLowerCase())
    .filter((a) => a && a !== 'all');
  const validClients = (filters.clients || [])
    .map((c) => c.trim().toLowerCase())
    .filter((c) => c && c !== 'all');
  const cleanCampaign = filters.campaign?.trim();

  if (validSources.length > 0) {
    params.push(validSources);
    where.push(`m.source = ANY($${params.length}::text[])`);
  }
  if (validAccounts.length > 0) {
    params.push(validAccounts);
    where.push(
      `(LOWER(TRIM(COALESCE(m.account_id, ''))) = ANY($${params.length}::text[]) OR LOWER(TRIM(COALESCE(m.account_name, ''))) = ANY($${params.length}::text[]))`
    );
  }
  if (validClients.length > 0) {
    params.push(validClients);
    where.push(`LOWER(TRIM(COALESCE(c.client_name, ''))) = ANY($${params.length}::text[])`);
  }
  if (cleanCampaign && !/^(all|all\s+campaigns|all\s+channels|all\s+sources)$/i.test(cleanCampaign)) {
    params.push(cleanCampaign);
    where.push(`m.campaign = $${params.length}`);
  }

  return {
    whereSql: where.join(' AND '),
    params,
    joinSql: 'INNER JOIN connections c ON c.id = m.connection_id',
  };
}

function buildKpiAggSelect(spendSql = 'm.spend', revenueSql = 'm.revenue'): string {
  return `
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
  COALESCE(SUM(m.follows), 0) AS follows,
  COALESCE(SUM(m.video_views), 0) AS video_views
`;
}

async function resolveScopeFx(
  repo: Repository,
  cur: { whereSql: string; params: unknown[]; joinSql: string },
  reportingCurrency?: string
): Promise<FxResolution> {
  const curCheckRes = await repo.db.query<{ currency: string }>(
    `SELECT DISTINCT UPPER(COALESCE(NULLIF(m.currency, ''), 'USD')) AS currency
     FROM metrics_daily m ${cur.joinSql}
     WHERE ${cur.whereSql}`,
    cur.params
  );
  return resolveQueryFx(
    repo.db,
    curCheckRes.rows.map((r) => String(r.currency || 'USD')),
    reportingCurrency
  );
}

async function executeFastSummary(
  repo: Repository,
  dateFrom: string,
  dateTo: string,
  filters: { workspaceId?: string; sources?: string[]; accounts?: string[]; clients?: string[]; campaign?: string; reportingCurrency?: string },
  compareMode: 'previous_period' | 'weekdays_matched' | 'none' = 'previous_period',
  precomputedFx?: FxResolution
) {
  const { previousFrom, previousTo, days } = computeComparisonRange(dateFrom, dateTo, compareMode);
  const cur = buildWhereClause(dateFrom, dateTo, filters);
  const prev = buildWhereClause(previousFrom, previousTo, filters);
  const fx = precomputedFx || (await resolveScopeFx(repo, cur, filters.reportingCurrency));
  const spendSql = fx.fxApplied ? `(m.spend * ${fx.sqlMultiplierExpr})` : 'm.spend';
  const revenueSql = fx.fxApplied ? `(m.revenue * ${fx.sqlMultiplierExpr})` : 'm.revenue';
  const kpiAgg = buildKpiAggSelect(spendSql, revenueSql);

  const validSources = (filters.sources || []).filter((s) => s && s !== 'all' && isConnectorId(s));
  const validAccounts = (filters.accounts || []).filter((a) => a && a !== 'all');
  const validClients = (filters.clients || []).filter((c) => c && c !== 'all');
  const canUseRollups = !filters.campaign?.trim();

  const [kpiRes, prevKpiRes, byDateRes, prevByDateRes, bySourceRes, byAccountRes, periodRollups] = await Promise.all([
    repo.db.query<Record<string, unknown>>(
      `SELECT ${kpiAgg} FROM metrics_daily m ${cur.joinSql} WHERE ${cur.whereSql}`,
      cur.params
    ),
    compareMode === 'none'
      ? Promise.resolve({ rows: [] as Array<Record<string, unknown>> })
      : repo.db.query<Record<string, unknown>>(
          `SELECT ${kpiAgg} FROM metrics_daily m ${prev.joinSql} WHERE ${prev.whereSql}`,
          prev.params
        ),
    repo.db.query<Record<string, unknown>>(
      `SELECT m.date, ${kpiAgg} FROM metrics_daily m ${cur.joinSql} WHERE ${cur.whereSql} GROUP BY m.date ORDER BY m.date ASC`,
      cur.params
    ),
    compareMode === 'none'
      ? Promise.resolve({ rows: [] as Array<Record<string, unknown>> })
      : repo.db.query<Record<string, unknown>>(
          `SELECT m.date, ${kpiAgg} FROM metrics_daily m ${prev.joinSql} WHERE ${prev.whereSql} GROUP BY m.date ORDER BY m.date ASC`,
          prev.params
        ),
    repo.db.query<Record<string, unknown>>(
      `SELECT m.source, ${kpiAgg} FROM metrics_daily m ${cur.joinSql} WHERE ${cur.whereSql} GROUP BY m.source ORDER BY SUM(${spendSql}) DESC, SUM(${revenueSql}) DESC`,
      cur.params
    ),
    repo.db.query<Record<string, unknown>>(
      `SELECT m.source, m.account_id, m.account_name, ${kpiAgg} FROM metrics_daily m ${cur.joinSql} WHERE ${cur.whereSql} GROUP BY m.source, m.account_id, m.account_name ORDER BY SUM(${spendSql}) DESC, SUM(${revenueSql}) DESC`,
      cur.params
    ),
    canUseRollups
      ? repo.queryPeriodRollups({
          workspaceId: filters.workspaceId,
          dateFrom,
          dateTo,
          sources: validSources.length > 0 ? validSources : undefined,
          accounts: validAccounts.length > 0 ? validAccounts : undefined,
          clients: validClients.length > 0 ? validClients : undefined,
        })
      : Promise.resolve([]),
  ]);

  const kpis = mapKpiRow(kpiRes.rows[0]);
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
    dateRange: { from: dateFrom, to: dateTo, previousFrom, previousTo, days },
    currency: {
      reportingCurrency: fx.reportingCurrency,
      currenciesDetected: fx.currenciesDetected,
      fxApplied: fx.fxApplied,
    },
    metricAccuracy: {
      reach: hasExactReach ? ('exact_period' as const) : ('daily_sum_estimate' as const),
      users: hasExactUsers ? ('exact_period' as const) : ('daily_sum_estimate' as const),
      note:
        !hasExactReach || !hasExactUsers
          ? 'Multi-day reach/users without a matching period rollup reflect summed daily uniques (upper bound).'
          : undefined,
    },
    kpis,
    previousKpis: mapKpiRow(prevKpiRes.rows[0]),
    byDate: byDateRes.rows.map(mapDateRow),
    previousByDate: prevByDateRes.rows.map(mapDateRow),
    bySource: bySourceRes.rows.map((r) => ({
      source: String(r.source) as ConnectorId,
      ...mapKpiRow(r),
    })),
    byAccount: byAccountRes.rows.map((r) => ({
      source: String(r.source) as ConnectorId,
      accountId: String(r.account_id || ''),
      accountName: String(r.account_name || r.account_id || ''),
      ...mapKpiRow(r),
    })),
  };
}

/**
 * Single-call executive report dataset powering agency-grade interactive dashboards:
 * returns current & previous KPIs, daily series + comparison-period daily overlay,
 * platform mix + deltas, full campaign table with period deltas & spend share,
 * monthly spend pacing projection, and auto-computed Account Health diagnostics.
 */
async function executeReportData(
  repo: Repository,
  datePreset: string,
  dateFrom: string,
  dateTo: string,
  filters: { workspaceId?: string; sources?: string[]; accounts?: string[]; clients?: string[]; campaign?: string; reportingCurrency?: string },
  compareMode: 'previous_period' | 'weekdays_matched' | 'none',
  ctx: AiSdkQueryContext
) {
  const { previousFrom, previousTo, days } = computeComparisonRange(dateFrom, dateTo, compareMode);
  const cur = buildWhereClause(dateFrom, dateTo, filters);
  const prev = buildWhereClause(previousFrom, previousTo, filters);

  // Month-to-date pacing bounds anchored to the active dateTo month
  const endDt = new Date(`${dateTo}T00:00:00Z`);
  const mtdStart = new Date(Date.UTC(endDt.getUTCFullYear(), endDt.getUTCMonth(), 1));
  const daysInMonth = new Date(Date.UTC(endDt.getUTCFullYear(), endDt.getUTCMonth() + 1, 0)).getUTCDate();
  const daysElapsed = Math.max(1, endDt.getUTCDate());
  const priorMonthStart = new Date(Date.UTC(endDt.getUTCFullYear(), endDt.getUTCMonth() - 1, 1));
  const priorMonthEnd = new Date(Date.UTC(endDt.getUTCFullYear(), endDt.getUTCMonth(), 0));
  const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const monthLabel = monthNames[endDt.getUTCMonth()];
  const priorMonthLabel = monthNames[priorMonthStart.getUTCMonth()];

  const mtdClause = buildWhereClause(formatIsoDate(mtdStart), formatIsoDate(endDt), filters);
  const priorMonthClause = buildWhereClause(formatIsoDate(priorMonthStart), formatIsoDate(priorMonthEnd), filters);

  // Unfiltered-by-campaign clause so campaign dropdown & table stay populated when a campaign is selected
  const allCampaignsClause = buildWhereClause(dateFrom, dateTo, {
    workspaceId: filters.workspaceId,
    sources: filters.sources,
    accounts: filters.accounts,
    clients: filters.clients,
  });
  const allCampaignsPrevClause = buildWhereClause(previousFrom, previousTo, {
    workspaceId: filters.workspaceId,
    sources: filters.sources,
    accounts: filters.accounts,
    clients: filters.clients,
  });

  const fx = await resolveScopeFx(repo, allCampaignsClause, filters.reportingCurrency);
  const spendSql = fx.fxApplied ? `(m.spend * ${fx.sqlMultiplierExpr})` : 'm.spend';
  const revenueSql = fx.fxApplied ? `(m.revenue * ${fx.sqlMultiplierExpr})` : 'm.revenue';
  const kpiAgg = buildKpiAggSelect(spendSql, revenueSql);

  const [
    summaryData,
    prevSourceRes,
    campaignsCurRes,
    campaignsPrevRes,
    mtdRes,
    priorMonthRes,
    latestDateRes,
  ] = await Promise.all([
    executeFastSummary(repo, dateFrom, dateTo, filters, compareMode, fx),
    compareMode === 'none'
      ? Promise.resolve({ rows: [] as Array<Record<string, unknown>> })
      : repo.db.query<Record<string, unknown>>(
          `SELECT m.source, ${kpiAgg} FROM metrics_daily m ${prev.joinSql} WHERE ${prev.whereSql} GROUP BY m.source`,
          prev.params
        ),
    repo.db.query<Record<string, unknown>>(
      `SELECT
        m.campaign,
        m.source,
        COALESCE(MAX(NULLIF(m.channel, '')), m.source) AS channel,
        COALESCE(MAX(NULLIF(m.objective, '')), '') AS objective,
        ${kpiAgg}
      FROM metrics_daily m
      ${allCampaignsClause.joinSql}
      WHERE ${allCampaignsClause.whereSql} AND m.campaign <> ''
      GROUP BY m.campaign, m.source
      ORDER BY SUM(${spendSql}) DESC, SUM(m.clicks) DESC, SUM(m.impressions) DESC
      LIMIT 150`,
      allCampaignsClause.params
    ),
    compareMode === 'none'
      ? Promise.resolve({ rows: [] as Array<Record<string, unknown>> })
      : repo.db.query<Record<string, unknown>>(
          `SELECT m.campaign, m.source, ${kpiAgg}
           FROM metrics_daily m
           ${allCampaignsPrevClause.joinSql}
           WHERE ${allCampaignsPrevClause.whereSql} AND m.campaign <> ''
           GROUP BY m.campaign, m.source`,
          allCampaignsPrevClause.params
        ),
    repo.db.query<Record<string, unknown>>(
      `SELECT COALESCE(SUM(${spendSql}), 0) AS spend, COALESCE(SUM(m.conversions), 0) AS conversions, COALESCE(SUM(${revenueSql}), 0) AS revenue
       FROM metrics_daily m ${mtdClause.joinSql} WHERE ${mtdClause.whereSql}`,
      mtdClause.params
    ),
    repo.db.query<Record<string, unknown>>(
      `SELECT COALESCE(SUM(${spendSql}), 0) AS spend, COALESCE(SUM(m.conversions), 0) AS conversions, COALESCE(SUM(${revenueSql}), 0) AS revenue
       FROM metrics_daily m ${priorMonthClause.joinSql} WHERE ${priorMonthClause.whereSql}`,
      priorMonthClause.params
    ),
    repo.db.query<{ max_date: string | null }>(
      `SELECT MAX(m.date) AS max_date FROM metrics_daily m ${allCampaignsClause.joinSql} WHERE ${allCampaignsClause.whereSql}`,
      allCampaignsClause.params
    ),
  ]);

  // Platform mix with period deltas & share
  const prevSourceMap = new Map(prevSourceRes.rows.map((r) => [String(r.source), mapKpiRow(r)]));
  const totalSpendAll = summaryData.kpis.spend;
  const totalConvAll = summaryData.kpis.conversions;
  const bySource = summaryData.bySource.map((s) => {
    const prevS = prevSourceMap.get(s.source);
    return {
      ...s,
      spendSharePct: safeDiv(s.spend, totalSpendAll, 100),
      conversionSharePct: safeDiv(s.conversions, totalConvAll, 100),
      prevSpend: prevS?.spend ?? 0,
      prevConversions: prevS?.conversions ?? 0,
      spendDeltaPct: prevS ? pctDelta(s.spend, prevS.spend) : null,
      convDeltaPct: prevS ? pctDelta(s.conversions, prevS.conversions) : null,
    };
  });

  // Campaigns table with period-over-period deltas and spend share
  const prevCampMap = new Map(
    campaignsPrevRes.rows.map((r) => [`${String(r.source)}::${String(r.campaign)}`, mapKpiRow(r)])
  );
  const totalCampSpend = campaignsCurRes.rows.reduce((sum, r) => sum + Number(r.spend || 0), 0);

  const byCampaign = campaignsCurRes.rows.map((r) => {
    const k = mapKpiRow(r);
    const key = `${String(r.source)}::${String(r.campaign)}`;
    const prevK = prevCampMap.get(key);
    return {
      campaign: String(r.campaign),
      source: String(r.source) as ConnectorId,
      channel: String(r.channel || r.source),
      objective: String(r.objective || ''),
      ...k,
      spendSharePct: safeDiv(k.spend, totalCampSpend, 100),
      prevSpend: prevK?.spend ?? 0,
      prevConversions: prevK?.conversions ?? 0,
      prevCpa: prevK?.cpa ?? 0,
      prevCtr: prevK?.ctr ?? 0,
      prevRevenue: prevK?.revenue ?? 0,
      spendDeltaPct: prevK ? pctDelta(k.spend, prevK.spend) : null,
      convDeltaPct: prevK ? pctDelta(k.conversions, prevK.conversions) : null,
      cpaDeltaPct: prevK ? pctDelta(k.cpa, prevK.cpa) : null,
      ctrDeltaPct: prevK ? pctDelta(k.ctr, prevK.ctr) : null,
    };
  });

  // Monthly Pacing
  const mtdSpend = Number(Number(mtdRes.rows[0]?.spend || 0).toFixed(2));
  const mtdConversions = Number(Number(mtdRes.rows[0]?.conversions || 0).toFixed(2));
  const mtdRevenue = Number(Number(mtdRes.rows[0]?.revenue || 0).toFixed(2));
  const priorMonthSpend = Number(Number(priorMonthRes.rows[0]?.spend || 0).toFixed(2));
  const priorMonthConversions = Number(Number(priorMonthRes.rows[0]?.conversions || 0).toFixed(2));
  const dailyRunRate = Number((mtdSpend / daysElapsed).toFixed(2));
  const projectedSpend = Number((dailyRunRate * daysInMonth).toFixed(2));
  const projectedConversions = Number(((mtdConversions / daysElapsed) * daysInMonth).toFixed(1));

  const pacing = {
    monthLabel,
    priorMonthLabel,
    mtdStart: formatIsoDate(mtdStart),
    mtdEnd: formatIsoDate(endDt),
    daysElapsed,
    daysInMonth,
    mtdSpend,
    mtdConversions,
    mtdRevenue,
    dailyRunRate,
    projectedSpend,
    projectedConversions,
    priorMonthSpend,
    priorMonthConversions,
    vsPriorMonthPct: pctDelta(projectedSpend, priorMonthSpend),
  };

  // Auto-computed Account Health Diagnostics (actionable flags for expandable drawers!)
  const avgCpa = summaryData.kpis.cpa;
  const zeroConvSpenders = byCampaign.filter((c) => c.spend >= 50 && c.conversions === 0);
  const highCpaCampaigns =
    avgCpa > 0
      ? byCampaign.filter((c) => c.conversions > 0 && c.cpa > avgCpa * 1.35)
      : [];
  const droppingConvCampaigns = byCampaign.filter(
    (c) => c.prevConversions >= 5 && c.convDeltaPct !== null && c.convDeltaPct <= -20
  );
  const lowCtrCampaigns = byCampaign.filter((c) => c.impressions >= 1000 && c.ctr < 1.0);
  const topPerformers = byCampaign
    .filter((c) => c.conversions >= 3 && (avgCpa === 0 || c.cpa <= avgCpa * 0.85 || c.roas >= 3))
    .slice(0, 12);

  const diagnostics = [
    {
      id: 'zero_conv_spend',
      severity: zeroConvSpenders.length > 0 ? 'critical' : 'good',
      count: zeroConvSpenders.length,
      title: 'Spend with zero conversions',
      description:
        zeroConvSpenders.length > 0
          ? `Campaigns spending $50+ in this range with 0 attributed conversions ($${Math.round(
              zeroConvSpenders.reduce((s, c) => s + c.spend, 0)
            ).toLocaleString()} total spend).`
          : 'No campaigns spent $50+ without recording a conversion.',
      items: zeroConvSpenders.slice(0, 20),
    },
    {
      id: 'high_cpa',
      severity: highCpaCampaigns.length > 0 ? 'warning' : 'good',
      count: highCpaCampaigns.length,
      title: 'Above-average cost per conversion',
      description:
        avgCpa > 0
          ? `Campaigns running more than 35% above the blended CPA of $${avgCpa.toFixed(2)}.`
          : 'Blended CPA is not yet active for this date window.',
      items: highCpaCampaigns.slice(0, 20),
    },
    {
      id: 'declining_conversions',
      severity: droppingConvCampaigns.length > 0 ? 'warning' : 'good',
      count: droppingConvCampaigns.length,
      title: 'Conversion volume down 20%+',
      description:
        droppingConvCampaigns.length > 0
          ? 'Campaigns that dropped at least 20% in conversions versus the comparison period.'
          : 'No high-volume campaigns dropped more than 20% versus the comparison period.',
      items: droppingConvCampaigns.slice(0, 20),
    },
    {
      id: 'low_ctr',
      severity: lowCtrCampaigns.length > 0 ? 'warning' : 'good',
      count: lowCtrCampaigns.length,
      title: 'Low click-through rate (< 1.0%)',
      description: 'Campaigns with 1,000+ impressions and CTR under 1.0% — candidates for creative or audience refresh.',
      items: lowCtrCampaigns.slice(0, 20),
    },
    {
      id: 'top_performers',
      severity: 'good',
      count: topPerformers.length,
      title: 'Top efficiency winners',
      description: 'High-converting campaigns outperforming blended efficiency benchmarks — prime candidates to scale budget.',
      items: topPerformers,
    },
  ];

  // Fetch individual post / Reel / video performance (content breakdowns) for organic social & video dashboards
  const qs = new QueryService(repo);
  let contentRows: Array<Record<string, unknown>> = [];
  try {
    const contentBdRes = await qs.queryBreakdowns({
      workspaceId: filters.workspaceId,
      breakdownTypes: ['content'],
      sources: filters.sources,
      accounts: filters.accounts,
      clients: filters.clients,
      dateFrom,
      dateTo,
      groupBy: ['source', 'campaign', 'dimension_1', 'dimension_2'],
      limit: 1500,
    });
    contentRows = contentBdRes.rows;
  } catch (err) {
    console.warn('[ai-sdk-query] Content breakdown skipped:', err instanceof Error ? err.message : String(err));
  }

  // Up to 1,000 posts total, round-robin balanced across channels so no single channel can crowd out another
  const MAX_BY_CONTENT = 1000;
  let balancedContentRows: Array<Record<string, unknown>> = contentRows;
  if (contentRows.length > MAX_BY_CONTENT) {
    const buckets = new Map<string, Array<Record<string, unknown>>>();
    for (const r of contentRows) {
      const src = String(r.source || '');
      const fmt = String(r.campaign || '');
      const key =
        src === 'youtube_analytics'
          ? 'youtube'
          : /facebook/i.test(fmt)
          ? 'facebook'
          : /instagram/i.test(fmt)
          ? 'instagram'
          : src || 'other';
      const list = buckets.get(key);
      if (list) list.push(r);
      else buckets.set(key, [r]);
    }
    const channelLists = Array.from(buckets.values());
    const indices = channelLists.map(() => 0);
    const picked: Array<Record<string, unknown>> = [];
    while (picked.length < MAX_BY_CONTENT) {
      let progressed = false;
      for (let i = 0; i < channelLists.length && picked.length < MAX_BY_CONTENT; i++) {
        if (indices[i] < channelLists[i].length) {
          picked.push(channelLists[i][indices[i]++]);
          progressed = true;
        }
      }
      if (!progressed) break;
    }
    balancedContentRows = picked;
  }

  const byContent = balancedContentRows.map((r) => {
    const impressions = Math.round(Number(r.impressions || 0));
    const reach = Math.round(Number(r.reach || 0));
    const views = Math.round(Number(r.video_views || r.impressions || 0));
    const engagements = Math.round(Number(r.engagements || r.clicks || 0));
    const likes = Math.round(Number(r.reactions || 0));
    const comments = Math.round(Number(r.comments || 0));
    const shares = Math.round(Number(r.shares || 0));
    const subs = Math.round(Number(r.conversions || 0));
    const url = String(r.dimension_2 || '');
    let thumbnailUrl = String(r.thumbnail_url || '').trim();
    if (!thumbnailUrl && url) {
      const ytMatch = /(?:youtube\.com\/(?:shorts\/|watch\?v=)|youtu\.be\/)([A-Za-z0-9_-]{11})/i.exec(url);
      if (ytMatch?.[1]) {
        thumbnailUrl = `https://i.ytimg.com/vi/${ytMatch[1]}/hqdefault.jpg`;
      }
    }
    return {
      title: String(r.dimension_1 || ''),
      url,
      thumbnailUrl,
      format: String(r.campaign || r.source || ''),
      source: String(r.source || ''),
      views,
      impressions,
      reach,
      engagements,
      likes,
      comments,
      shares,
      subs,
      engagementRate: safeDiv(engagements, impressions || reach, 100),
    };
  });

  return {
    meta: {
      title: ctx.dashboard.title,
      description: ctx.dashboard.description,
      layoutMode: ctx.dashboard.layoutMode,
      datePreset,
      compareMode,
      dateRange: { from: dateFrom, to: dateTo, previousFrom, previousTo, days },
      dataThrough: latestDateRes.rows[0]?.max_date || dateTo,
      currency: summaryData.currency,
      metricAccuracy: summaryData.metricAccuracy,
      campaign: filters.campaign?.trim() || null,
      clientScope: ctx.enforcedClientScope || null,
      accountScope: filters.accounts || [],
      availableSources: Array.from(new Set(summaryData.byAccount.map((a) => a.source))),
      availableAccounts: summaryData.byAccount.map((a) => ({
        source: a.source,
        accountId: a.accountId,
        accountName: a.accountName,
      })),
      availableCampaigns: byCampaign.map((c) => c.campaign),
    },
    currency: summaryData.currency,
    metricAccuracy: summaryData.metricAccuracy,
    kpis: summaryData.kpis,
    previousKpis: summaryData.previousKpis,
    byDate: summaryData.byDate,
    previousByDate: summaryData.previousByDate,
    bySource,
    byAccount: summaryData.byAccount,
    byCampaign,
    byContent,
    pacing,
    diagnostics,
  };
}

export async function executeAiSdkQuery(
  repo: Repository,
  req: AiSdkQueryRequest,
  ctx: AiSdkQueryContext
): Promise<Record<string, unknown>> {
  const qs = new QueryService(repo);
  const workspaceId = ctx.workspaceId || ctx.dashboard.workspaceId || 'ws_default';
  const datePreset = req.datePreset || ctx.datePreset || ctx.dashboard.defaultDatePreset || 'last_30d';
  const dateFromInput = req.dateFrom || ctx.dateFrom;
  const dateToInput = req.dateTo || ctx.dateTo;
  const { dateFrom, dateTo } = resolveDateRange(datePreset, dateFromInput, dateToInput);
  const compareMode = req.compareMode || 'previous_period';

  // Strict server-side isolation: NEVER allow iframe to escape enforced clientScope or accountScope
  const clients = ctx.enforcedClientScope?.trim() ? [ctx.enforcedClientScope.trim()] : undefined;
  const accounts = resolveScopedAccounts(ctx.enforcedAccountScope, req.accounts);
  const sources = Array.isArray(req.sources)
    ? req.sources.map((s) => String(s).trim()).filter((s) => s && s !== 'all')
    : undefined;
  const campaign = typeof req.campaign === 'string' && req.campaign.trim() && req.campaign !== 'all'
    ? req.campaign.trim()
    : undefined;
  const reportingCurrency = typeof req.reportingCurrency === 'string' && req.reportingCurrency.trim()
    ? req.reportingCurrency.trim().toUpperCase()
    : undefined;

  if (req.action === 'reportData') {
    return executeReportData(
      repo,
      datePreset,
      dateFrom,
      dateTo,
      { workspaceId, sources, accounts, clients, campaign, reportingCurrency },
      compareMode,
      ctx
    );
  }

  if (req.action === 'meta') {
    const { previousFrom, previousTo, days } = computeComparisonRange(dateFrom, dateTo, compareMode);
    const allAccounts = await repo.listSyncedAccounts(workspaceId);
    const scopedAccounts = allAccounts.filter((a) => {
      if (clients && clients.length > 0) {
        if (!clients.some((c) => c.toLowerCase() === (a.clientName || '').toLowerCase())) return false;
      }
      if (accounts && accounts.length > 0) {
        const allowed = new Set(accounts.map((x) => x.toLowerCase()));
        if (!allowed.has(a.accountName.toLowerCase()) && !allowed.has(a.accountId.toLowerCase())) return false;
      }
      return true;
    });
    return {
      title: ctx.dashboard.title,
      description: ctx.dashboard.description,
      layoutMode: ctx.dashboard.layoutMode,
      datePreset,
      dateRange: { from: dateFrom, to: dateTo, previousFrom, previousTo, days },
      clientScope: ctx.enforcedClientScope || null,
      accountScope: accounts || [],
      availableSources: Array.from(new Set(scopedAccounts.map((a) => a.source))),
      availableAccounts: scopedAccounts.map((a) => ({
        source: a.source,
        accountId: a.accountId,
        accountName: a.accountName,
      })),
    };
  }

  if (req.action === 'attribution') {
    const attributionService = new AttributionService(repo);
    return (await attributionService.getAttributionSummary({
      workspaceId,
      datePreset,
      dateFrom: dateFromInput,
      dateTo: dateToInput,
      sources,
      accounts,
      clients,
      reportingCurrency,
    })) as unknown as Record<string, unknown>;
  }

  if (req.action === 'creativeFatigue') {
    const attributionService = new AttributionService(repo);
    return (await attributionService.getCreativeFatigue({
      workspaceId,
      datePreset,
      dateFrom: dateFromInput,
      dateTo: dateToInput,
      sources,
      accounts,
      clients,
      reportingCurrency,
      minSpend: req.minSpend,
      limit: req.limit,
    })) as unknown as Record<string, unknown>;
  }

  if (req.action === 'summary') {
    return executeFastSummary(
      repo,
      dateFrom,
      dateTo,
      { workspaceId, sources, accounts, clients, campaign, reportingCurrency },
      compareMode
    );
  }

  if (req.action === 'breakdowns') {
    const limit = Math.min(1000, Math.max(1, Number(req.limit || 25)));
    const breakdownTypes = req.breakdownType?.trim() ? [req.breakdownType.trim()] : undefined;
    const groupBy =
      Array.isArray(req.groupBy) && req.groupBy.length > 0 ? req.groupBy.map((g) => String(g).trim()) : ['dimension_1'];

    const res = await qs.queryBreakdowns({
      workspaceId,
      breakdownTypes,
      sources,
      accounts,
      clients,
      dateFrom,
      dateTo,
      groupBy,
      limit: Math.min(1500, limit * 3),
    });

    const sorted = sortRows(res.rows, req.sortBy, req.sortDir || 'desc', groupBy).slice(0, limit);
    return {
      rows: sorted,
      dateRange: { from: dateFrom, to: dateTo },
      rowCount: sorted.length,
    };
  }

  // Default: action === 'query'
  const limit = Math.min(1000, Math.max(1, Number(req.limit || 100)));
  const groupBy = Array.isArray(req.groupBy)
    ? req.groupBy.map((g) => String(g).trim()).filter(Boolean)
    : undefined;
  const requestedFields = Array.isArray(req.fields)
    ? req.fields.map((f) => String(f).trim()).filter(Boolean)
    : Array.isArray(req.metrics)
    ? Array.from(new Set([...(groupBy || []), ...req.metrics.map((m) => String(m).trim()).filter(Boolean)]))
    : undefined;

  const res = await qs.queryMetrics({
    workspaceId,
    sources,
    accounts,
    clients,
    datePreset,
    dateFrom: dateFromInput,
    dateTo: dateToInput,
    fields: requestedFields && requestedFields.length > 0 ? requestedFields : undefined,
    groupBy: groupBy && groupBy.length > 0 ? groupBy : undefined,
    limit: Math.min(2000, limit * 3),
    reportingCurrency,
  });

  const sorted = sortRows(res.rows, req.sortBy, req.sortDir || 'desc', groupBy).slice(0, limit);
  return {
    rows: sorted,
    dateRange: { from: res.dateFrom, to: res.dateTo },
    rowCount: sorted.length,
    currency: {
      reportingCurrency: res.reportingCurrency,
      currenciesDetected: res.currenciesDetected,
      fxApplied: res.fxApplied,
    },
  };
}
