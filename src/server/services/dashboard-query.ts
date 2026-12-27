import type { DashboardWidget, WidgetQueryResult } from '../../shared/dashboards.js';
import { formatIsoDate, resolveDateRange } from '../../shared/fields.js';
import type { Repository } from '../db/repository.js';
import { attachDerivedMetrics, QueryService } from './query-service.js';

export interface DashboardQueryContext {
  workspaceId?: string;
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
          workspaceId: ctx.workspaceId,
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
            workspaceId: ctx.workspaceId,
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
        workspaceId: ctx.workspaceId,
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
      const RAW_METRIC_COLUMNS = [
        'spend',
        'revenue',
        'impressions',
        'reach',
        'clicks',
        'unique_clicks',
        'link_clicks',
        'outbound_clicks',
        'landing_page_views',
        'engagements',
        'reactions',
        'comments',
        'shares',
        'saves',
        'follows',
        'company_page_clicks',
        'other_engagements',
        'video_views',
        'video_thruplays',
        'video_p25',
        'video_p50',
        'video_p75',
        'video_p100',
        'conversions',
        'post_click_conversions',
        'post_view_conversions',
        'sessions',
        'users',
        'pageviews',
        'leads',
        'lead_form_opens',
        'add_to_cart',
        'initiate_checkout',
        'complete_registration',
        'messaging_conversations',
        'sends',
        'opens',
        'dci_score',
        'a11y_score',
        'qa_score',
        'seo_score',
        'issue_count',
      ];
      const SNAPSHOT_AVG_COLUMNS = new Set([
        'dci_score',
        'a11y_score',
        'qa_score',
        'seo_score',
        'issue_count',
      ]);
      const baseFields = Array.from(new Set([...metrics, ...RAW_METRIC_COLUMNS]));

      const computeRolledUpTotals = (rows: Array<Record<string, unknown>>): Record<string, number> => {
        const rawSums: Record<string, number> = {};
        for (const col of RAW_METRIC_COLUMNS) {
          if (SNAPSHOT_AVG_COLUMNS.has(col)) {
            const nonZero = rows.map((r) => safeMetricNumber(r[col])).filter((v) => v > 0);
            rawSums[col] = nonZero.length > 0 ? nonZero.reduce((a, b) => a + b, 0) / nonZero.length : 0;
          } else {
            rawSums[col] = rows.reduce((acc, r) => acc + safeMetricNumber(r[col]), 0);
          }
        }
        const enriched = attachDerivedMetrics(rawSums);
        const out: Record<string, number> = {};
        for (const m of metrics) {
          out[m] = safeMetricNumber(enriched[m] ?? rows.reduce((acc, r) => acc + safeMetricNumber(r[m]), 0));
        }
        return out;
      };

      const dailyRes = await qs.queryMetrics({
        workspaceId: ctx.workspaceId,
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
          workspaceId: ctx.workspaceId,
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
      workspaceId: ctx.workspaceId,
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
