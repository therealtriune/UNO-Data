import type { DashboardWidget, WidgetQueryResult } from '../../shared/dashboards.js';
import { formatIsoDate, resolveDateRange } from '../../shared/fields.js';
import type { Repository } from '../db/repository.js';
import { QueryService } from './query-service.js';

export interface DashboardQueryContext {
  datePreset?: string;
  dateFrom?: string;
  dateTo?: string;
  clientFilter?: string | null;
  enforcedClientScope?: string | null;
  accountFilter?: string[] | null;
  enforcedAccountScope?: string[] | null;
  sourceFilter?: string | null;
}

function computePreviousRange(dateFrom: string, dateTo: string): { previousFrom: string; previousTo: string } {
  const start = new Date(`${dateFrom}T00:00:00Z`);
  const end = new Date(`${dateTo}T00:00:00Z`);
  const diffDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1);
  const prevEnd = new Date(start.getTime() - 86_400_000);
  const prevStart = new Date(prevEnd.getTime() - (diffDays - 1) * 86_400_000);
  return {
    previousFrom: formatIsoDate(prevStart),
    previousTo: formatIsoDate(prevEnd),
  };
}

function safeMetricNumber(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function buildTotalsFromAggRows(rows: Array<Record<string, unknown>>, metrics: string[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const m of metrics) totals[m] = 0;
  if (rows.length === 0) return totals;

  // If already aggregated into 1 total row (no groupBy), read directly
  if (rows.length === 1) {
    for (const m of metrics) {
      totals[m] = safeMetricNumber(rows[0][m]);
    }
    return totals;
  }

  // Fallback summation across multiple rows
  for (const r of rows) {
    for (const m of metrics) {
      totals[m] += safeMetricNumber(r[m]);
    }
  }
  return totals;
}

async function runSingleWidgetQuery(
  qs: QueryService,
  widget: DashboardWidget,
  ctx: DashboardQueryContext
): Promise<WidgetQueryResult> {
  if (widget.type === 'text') {
    return { widgetId: widget.id, type: widget.type, rows: [] };
  }

  const cfg = widget.config;
  const dataset = cfg.dataset || 'metrics';
  const metrics = cfg.metrics && cfg.metrics.length > 0 ? cfg.metrics : ['spend'];
  const { dateFrom, dateTo } = resolveDateRange(
    ctx.datePreset || 'last_30d',
    ctx.dateFrom,
    ctx.dateTo
  );

  // Strict client isolation: if dashboard/share has an enforcedClientScope, ALWAYS lock to it
  const effectiveClient =
    ctx.enforcedClientScope?.trim() ||
    cfg.clientOverride?.trim() ||
    (ctx.clientFilter && ctx.clientFilter !== 'all' ? ctx.clientFilter.trim() : null);
  const clients = effectiveClient ? [effectiveClient] : undefined;

  const sources =
    cfg.sources && cfg.sources.length > 0
      ? cfg.sources
      : ctx.sourceFilter && ctx.sourceFilter !== 'all'
      ? [ctx.sourceFilter]
      : undefined;

  // Account scoping: enforce dashboard-level accountScope securely while allowing per-widget narrowing
  const cleanEnforcedAccounts = (ctx.enforcedAccountScope || []).map((a) => a.trim()).filter(Boolean);
  const cleanFilterAccounts = (ctx.accountFilter || []).map((a) => a.trim()).filter(Boolean);
  const cleanWidgetAccounts = (cfg.accounts || []).map((a) => a.trim()).filter(Boolean);

  let accounts: string[] | undefined;
  if (cleanEnforcedAccounts.length > 0) {
    if (cleanWidgetAccounts.length > 0) {
      const allowed = new Set(cleanEnforcedAccounts.map((a) => a.toLowerCase()));
      const narrowed = cleanWidgetAccounts.filter((a) => allowed.has(a.toLowerCase()));
      accounts = narrowed.length > 0 ? narrowed : cleanEnforcedAccounts;
    } else {
      accounts = cleanEnforcedAccounts;
    }
  } else if (cleanWidgetAccounts.length > 0) {
    accounts = cleanWidgetAccounts;
  } else if (cleanFilterAccounts.length > 0) {
    accounts = cleanFilterAccounts;
  }

  try {
    if (dataset === 'breakdowns') {
      const dim = cfg.dimension === 'dimension_2' ? 'dimension_2' : cfg.dimension || 'dimension_1';
      const breakdownTypes = cfg.breakdownType ? [cfg.breakdownType] : undefined;

      if (widget.type === 'kpi') {
        const current = await qs.queryBreakdowns({
          breakdownTypes,
          sources,
          accounts,
          clients,
          dateFrom,
          dateTo,
          groupBy: ['breakdown_type'],
          limit: 50,
        });
        const totals = buildTotalsFromAggRows(current.rows, metrics);
        let previousTotals: Record<string, number> | undefined;
        if (cfg.showDelta) {
          const { previousFrom, previousTo } = computePreviousRange(dateFrom, dateTo);
          const prev = await qs.queryBreakdowns({
            breakdownTypes,
            sources,
            accounts,
            clients,
            dateFrom: previousFrom,
            dateTo: previousTo,
            groupBy: ['breakdown_type'],
            limit: 50,
          });
          previousTotals = buildTotalsFromAggRows(prev.rows, metrics);
        }
        return { widgetId: widget.id, type: widget.type, rows: current.rows, totals, previousTotals };
      }

      const groupCols = widget.type === 'line' ? ['date'] : [dim];
      const res = await qs.queryBreakdowns({
        breakdownTypes,
        sources,
        accounts,
        clients,
        dateFrom,
        dateTo,
        groupBy: groupCols,
        limit: Math.min(200, Math.max(5, cfg.limit || 20)),
      });

      const sortKey = cfg.sortBy || metrics[0];
      const sortDir = cfg.sortDir || 'desc';
      const sorted = [...res.rows].sort((a, b) => {
        if (widget.type === 'line') {
          return String(a.date || '').localeCompare(String(b.date || ''));
        }
        const av = safeMetricNumber(a[sortKey]);
        const bv = safeMetricNumber(b[sortKey]);
        return sortDir === 'asc' ? av - bv : bv - av;
      });

      return {
        widgetId: widget.id,
        type: widget.type,
        rows: sorted.slice(0, cfg.limit || 20),
      };
    }

    // Standard `metrics` dataset (metrics_daily)
    if (widget.type === 'kpi') {
      const primaryMetric = metrics[0];
      // Aggregate total by querying grouped by date and rolling up accurately via base components
      const baseFields = Array.from(
        new Set([
          ...metrics,
          'spend',
          'revenue',
          'impressions',
          'reach',
          'clicks',
          'link_clicks',
          'conversions',
          'leads',
          'sessions',
          'users',
          'pageviews',
          'engagements',
          'reactions',
          'follows',
          'video_views',
          'video_thruplays',
          'sends',
          'opens',
        ])
      );

      const computeRolledUpTotals = (rows: Array<Record<string, unknown>>): Record<string, number> => {
        const sum = (k: string) => rows.reduce((acc, r) => acc + safeMetricNumber(r[k]), 0);
        const spend = sum('spend');
        const revenue = sum('revenue');
        const impressions = sum('impressions');
        const reach = sum('reach');
        const clicks = sum('clicks');
        const linkClicks = sum('link_clicks');
        const conversions = sum('conversions');
        const leads = sum('leads');
        const sessions = sum('sessions');
        const users = sum('users');
        const pageviews = sum('pageviews');
        const engagements = sum('engagements');
        const reactions = sum('reactions');
        const follows = sum('follows');
        const videoViews = sum('video_views');
        const videoThruplays = sum('video_thruplays');
        const sends = sum('sends');
        const opens = sum('opens');

        const derived: Record<string, number> = {
          spend,
          revenue,
          impressions,
          reach,
          clicks,
          link_clicks: linkClicks,
          conversions,
          leads,
          sessions,
          users,
          pageviews,
          engagements,
          reactions,
          follows,
          video_views: videoViews,
          video_thruplays: videoThruplays,
          sends,
          opens,
          roas: spend > 0 ? Number((revenue / spend).toFixed(4)) : 0,
          ctr: impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(4)) : 0,
          cpc: clicks > 0 ? Number((spend / clicks).toFixed(4)) : 0,
          cpm: impressions > 0 ? Number(((spend / impressions) * 1000).toFixed(4)) : 0,
          cpa: conversions > 0 ? Number((spend / conversions).toFixed(4)) : 0,
          cpl: leads > 0 ? Number((spend / leads).toFixed(4)) : 0,
        };
        const out: Record<string, number> = {};
        for (const m of metrics) out[m] = derived[m] ?? sum(m);
        return out;
      };

      const dailyRes = await qs.queryMetrics({
        sources,
        accounts,
        clients,
        dateFrom,
        dateTo,
        fields: ['date', ...baseFields],
        groupBy: ['date'],
        limit: 400,
      });

      const sortedDaily = [...dailyRes.rows].sort((a, b) =>
        String(a.date || '').localeCompare(String(b.date || ''))
      );
      const totals = computeRolledUpTotals(sortedDaily);
      const sparkline = cfg.showSparkline
        ? sortedDaily.map((r) => ({
            date: String(r.date || ''),
            value: safeMetricNumber(r[primaryMetric]),
          }))
        : undefined;

      let previousTotals: Record<string, number> | undefined;
      if (cfg.showDelta) {
        const { previousFrom, previousTo } = computePreviousRange(dateFrom, dateTo);
        const prevRes = await qs.queryMetrics({
          sources,
          accounts,
          clients,
          dateFrom: previousFrom,
          dateTo: previousTo,
          fields: ['date', ...baseFields],
          groupBy: ['date'],
          limit: 400,
        });
        previousTotals = computeRolledUpTotals(prevRes.rows);
      }

      return {
        widgetId: widget.id,
        type: widget.type,
        rows: sortedDaily,
        totals,
        previousTotals,
        sparkline,
      };
    }

    const dim = widget.type === 'line' ? 'date' : cfg.dimension || 'source';
    const fields = Array.from(new Set([dim, ...metrics]));
    const res = await qs.queryMetrics({
      sources,
      accounts,
      clients,
      dateFrom,
      dateTo,
      fields,
      groupBy: [dim],
      limit: widget.type === 'line' ? 400 : 250,
    });

    const sortKey = cfg.sortBy || metrics[0];
    const sortDir = cfg.sortDir || 'desc';
    const sorted = [...res.rows].sort((a, b) => {
      if (widget.type === 'line' || dim === 'date') {
        return String(a.date || '').localeCompare(String(b.date || ''));
      }
      const av = safeMetricNumber(a[sortKey]);
      const bv = safeMetricNumber(b[sortKey]);
      return sortDir === 'asc' ? av - bv : bv - av;
    });

    const maxRows = widget.type === 'line' ? 400 : Math.min(100, Math.max(3, cfg.limit || 12));
    return {
      widgetId: widget.id,
      type: widget.type,
      rows: sorted.slice(0, maxRows),
    };
  } catch (err) {
    return {
      widgetId: widget.id,
      type: widget.type,
      rows: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function executeDashboardWidgets(
  repo: Repository,
  widgets: DashboardWidget[],
  ctx: DashboardQueryContext
): Promise<Record<string, WidgetQueryResult>> {
  const qs = new QueryService(repo);
  const results = await Promise.all(widgets.map((w) => runSingleWidgetQuery(qs, w, ctx)));
  const map: Record<string, WidgetQueryResult> = {};
  for (const r of results) {
    map[r.widgetId] = r;
  }
  return map;
}
