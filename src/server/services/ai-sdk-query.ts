import type { AiSdkQueryRequest } from '../../shared/ai-dashboards.js';
import type { DashboardSummary } from '../../shared/dashboards.js';
import { resolveDateRange } from '../../shared/fields.js';
import type { Repository } from '../db/repository.js';
import { QueryService } from './query-service.js';

export interface AiSdkQueryContext {
  dashboard: DashboardSummary;
  datePreset?: string;
  dateFrom?: string;
  dateTo?: string;
  enforcedClientScope?: string | null;
  enforcedAccountScope?: string[] | null;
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
    const ov = await qs.getOverview(datePreset, {
      sources,
      accounts,
      clients,
      dateFrom: dateFromInput,
      dateTo: dateToInput,
    });
    return {
      title: ctx.dashboard.title,
      description: ctx.dashboard.description,
      layoutMode: ctx.dashboard.layoutMode,
      datePreset,
      dateRange: ov.dateRange || { from: dateFrom, to: dateTo },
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
    const ov = await qs.getOverview(datePreset, {
      sources,
      accounts,
      clients,
      dateFrom: dateFromInput,
      dateTo: dateToInput,
    });
    return {
      dateRange: ov.dateRange,
      kpis: ov.kpis,
      previousKpis: ov.previousKpis,
      byDate: ov.byDate,
      bySource: ov.bySource,
      byAccount: ov.byAccount || [],
    };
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
