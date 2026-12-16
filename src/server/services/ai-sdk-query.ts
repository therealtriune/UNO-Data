import type { AiSdkQueryRequest } from '../../shared/ai-dashboards.js';
import type { DashboardLayoutMode } from '../../shared/dashboards.js';
import { formatIsoDate, resolveDateRange } from '../../shared/fields.js';
import { isConnectorId } from '../../shared/connectors.js';
import type { ConnectorId, DatePreset } from '../../shared/types.js';
import type { Repository } from '../db/repository.js';
import { QueryService } from './query-service.js';

export interface DashboardScopeInfo {
  id: string;
  slug: string;
  title: string;
  description: string;
  clientScope: string | null;
  accountScope: string[];
  defaultDatePreset: DatePreset;
  layoutMode: DashboardLayoutMode;
}

export interface AiSdkQueryContext {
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

function computePreviousRange(dateFrom: string, dateTo: string): {
  previousFrom: string;
  previousTo: string;
  days: number;
} {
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

async function executeFastSummary(
  repo: Repository,
  dateFrom: string,
  dateTo: string,
  filters: { sources?: string[]; accounts?: string[]; clients?: string[] }
) {
  const { previousFrom, previousTo, days } = computePreviousRange(dateFrom, dateTo);
  const validSources = (filters.sources || []).filter((s) => s && s !== 'all' && isConnectorId(s));
  const validAccounts = (filters.accounts || []).filter((a) => a && a !== 'all');
  const validClients = (filters.clients || []).filter((c) => c && c !== 'all');

  const buildClause = (from: string, to: string) => {
    const where: string[] = ['m.date >= $1', 'm.date <= $2'];
    const params: unknown[] = [from, to];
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

  const cur = buildClause(dateFrom, dateTo);
  const prev = buildClause(previousFrom, previousTo);
  const joinSql = validClients.length > 0 ? 'LEFT JOIN connections c ON c.id = m.connection_id' : '';

  const kpiSql = (whereSql: string) => `
    SELECT
      COALESCE(SUM(m.spend), 0) AS spend,
      COALESCE(SUM(m.revenue), 0) AS revenue,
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
    ${joinSql}
    WHERE ${whereSql}
  `;

  const [kpiRes, prevKpiRes, byDateRes, bySourceRes, byAccountRes] = await Promise.all([
    repo.db.query<Record<string, unknown>>(kpiSql(cur.whereSql), cur.params),
    repo.db.query<Record<string, unknown>>(kpiSql(prev.whereSql), prev.params),
    repo.db.query<Record<string, unknown>>(
      `SELECT
        m.date,
        COALESCE(SUM(m.spend), 0) AS spend,
        COALESCE(SUM(m.revenue), 0) AS revenue,
        COALESCE(SUM(m.clicks), 0) AS clicks,
        COALESCE(SUM(m.impressions), 0) AS impressions,
        COALESCE(SUM(m.reach), 0) AS reach,
        COALESCE(SUM(m.engagements), 0) AS engagements,
        COALESCE(SUM(m.follows), 0) AS follows,
        COALESCE(SUM(m.pageviews), 0) AS pageviews,
        COALESCE(SUM(m.conversions), 0) AS conversions,
        COALESCE(SUM(m.sessions), 0) AS sessions
      FROM metrics_daily m
      ${joinSql}
      WHERE ${cur.whereSql}
      GROUP BY m.date
      ORDER BY m.date ASC`,
      cur.params
    ),
    repo.db.query<Record<string, unknown>>(
      `SELECT
        m.source,
        COALESCE(SUM(m.spend), 0) AS spend,
        COALESCE(SUM(m.revenue), 0) AS revenue,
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
      ${joinSql}
      WHERE ${cur.whereSql}
      GROUP BY m.source
      ORDER BY SUM(m.spend) DESC, SUM(m.revenue) DESC`,
      cur.params
    ),
    repo.db.query<Record<string, unknown>>(
      `SELECT
        m.source,
        m.account_id,
        m.account_name,
        COALESCE(SUM(m.spend), 0) AS spend,
        COALESCE(SUM(m.revenue), 0) AS revenue,
        COALESCE(SUM(m.clicks), 0) AS clicks,
        COALESCE(SUM(m.impressions), 0) AS impressions,
        COALESCE(SUM(m.reach), 0) AS reach,
        COALESCE(SUM(m.engagements), 0) AS engagements,
        COALESCE(SUM(m.conversions), 0) AS conversions,
        COALESCE(SUM(m.sessions), 0) AS sessions,
        COALESCE(SUM(m.leads), 0) AS leads
      FROM metrics_daily m
      ${joinSql}
      WHERE ${cur.whereSql}
      GROUP BY m.source, m.account_id, m.account_name
      ORDER BY SUM(m.spend) DESC, SUM(m.revenue) DESC`,
      cur.params
    ),
  ]);

  return {
    dateRange: { from: dateFrom, to: dateTo, previousFrom, previousTo, days },
    kpis: mapKpiRow(kpiRes.rows[0]),
    previousKpis: mapKpiRow(prevKpiRes.rows[0]),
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
      const aConv = Number(Number(r.conversions || 0).toFixed(2));
      const aEng = Math.round(Number(r.engagements || 0));
      return {
        source: String(r.source) as ConnectorId,
        accountId: String(r.account_id || ''),
        accountName: String(r.account_name || r.account_id || ''),
        spend: aSpend,
        revenue: aRev,
        clicks: aClicks,
        impressions: aImpr,
        reach: Math.round(Number(r.reach || 0)),
        engagements: aEng,
        conversions: aConv,
        sessions: Math.round(Number(r.sessions || 0)),
        leads: Math.round(Number(r.leads || 0)),
        roas: safeDiv(aRev, aSpend),
        ctr: safeDiv(aClicks, aImpr, 100),
        cpa: safeDiv(aSpend, aConv),
        engagementRate: safeDiv(aEng, aImpr, 100),
      };
    }),
  };
}

export async function executeAiSdkQuery(
  repo: Repository,
  req: AiSdkQueryRequest,
  ctx: AiSdkQueryContext
): Promise<Record<string, unknown>> {
  const qs = new QueryService(repo);
  const datePreset = req.datePreset || ctx.datePreset || ctx.dashboard.defaultDatePreset || 'last_30d';
  const dateFromInput = req.dateFrom || ctx.dateFrom;
  const dateToInput = req.dateTo || ctx.dateTo;
  const { dateFrom, dateTo } = resolveDateRange(datePreset, dateFromInput, dateToInput);

  // Strict server-side isolation: NEVER allow iframe to escape enforced clientScope or accountScope
  const clients = ctx.enforcedClientScope?.trim() ? [ctx.enforcedClientScope.trim()] : undefined;
  const accounts = resolveScopedAccounts(ctx.enforcedAccountScope, req.accounts);
  const sources = Array.isArray(req.sources)
    ? req.sources.map((s) => String(s).trim()).filter((s) => s && s !== 'all')
    : undefined;

  if (req.action === 'meta') {
    const { previousFrom, previousTo, days } = computePreviousRange(dateFrom, dateTo);
    const allAccounts = await repo.listSyncedAccounts();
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

  if (req.action === 'summary') {
    return executeFastSummary(repo, dateFrom, dateTo, { sources, accounts, clients });
  }

  if (req.action === 'breakdowns') {
    const limit = Math.min(200, Math.max(1, Number(req.limit || 25)));
    const breakdownTypes = req.breakdownType?.trim() ? [req.breakdownType.trim()] : undefined;
    const groupBy =
      Array.isArray(req.groupBy) && req.groupBy.length > 0 ? req.groupBy.map((g) => String(g).trim()) : ['dimension_1'];

    const res = await qs.queryBreakdowns({
      breakdownTypes,
      sources,
      accounts,
      clients,
      dateFrom,
      dateTo,
      groupBy,
      limit: Math.min(500, limit * 3),
    });

    const sorted = sortRows(res.rows, req.sortBy, req.sortDir || 'desc', groupBy).slice(0, limit);
    return {
      rows: sorted,
      dateRange: { from: dateFrom, to: dateTo },
      rowCount: sorted.length,
    };
  }

  // Default: action === 'query'
  const limit = Math.min(500, Math.max(1, Number(req.limit || 100)));
  const groupBy = Array.isArray(req.groupBy)
    ? req.groupBy.map((g) => String(g).trim()).filter(Boolean)
    : undefined;
  const requestedFields = Array.isArray(req.fields)
    ? req.fields.map((f) => String(f).trim()).filter(Boolean)
    : Array.isArray(req.metrics)
    ? Array.from(new Set([...(groupBy || []), ...req.metrics.map((m) => String(m).trim()).filter(Boolean)]))
    : undefined;

  const res = await qs.queryMetrics({
    sources,
    accounts,
    clients,
    datePreset,
    dateFrom: dateFromInput,
    dateTo: dateToInput,
    fields: requestedFields && requestedFields.length > 0 ? requestedFields : undefined,
    groupBy: groupBy && groupBy.length > 0 ? groupBy : undefined,
    limit: Math.min(1000, limit * 3),
  });

  const sorted = sortRows(res.rows, req.sortBy, req.sortDir || 'desc', groupBy).slice(0, limit);
  return {
    rows: sorted,
    dateRange: { from: res.dateFrom, to: res.dateTo },
    rowCount: sorted.length,
  };
}
