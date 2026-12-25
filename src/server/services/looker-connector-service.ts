import { CONNECTOR_DEFINITIONS, isConnectorId } from '../../shared/connectors.js';
import {
  LOOKER_CONNECTOR_FIELD_MAP,
  LOOKER_PLATFORM_ALL,
  LOOKER_PLATFORM_ALL_PAID,
  type LookerConnectorField,
} from '../../shared/looker-fields.js';
import type { ConnectorId } from '../../shared/types.js';
import type { Repository } from '../db/repository.js';
import type { QueryService } from './query-service.js';

const PAGE_SIZE = 100_000;
export const LOOKER_MAX_ROWS = 300_000;

export interface ConnectorOptions {
  workspace: { id: string; name: string };
  platforms: Array<{ id: string; name: string; category: string; paid: boolean; accountCount: number }>;
  clients: string[];
  accounts: Array<{
    value: string;
    label: string;
    source: string;
    platformName: string;
    accountId: string;
    accountName: string;
    clientName: string | null;
  }>;
}

export function platformName(source: string): string {
  return isConnectorId(source) ? CONNECTOR_DEFINITIONS[source].name : source;
}

export function paidPlatformIds(): ConnectorId[] {
  return (Object.keys(CONNECTOR_DEFINITIONS) as ConnectorId[]).filter(
    (id) => CONNECTOR_DEFINITIONS[id].category === 'paid_media'
  );
}

/** Everything the Looker Studio config screen needs to render its dropdowns. */
export async function buildConnectorOptions(
  repo: Repository,
  workspaceId: string,
  allowedClients: string[] = []
): Promise<ConnectorOptions> {
  const allowed = new Set(allowedClients.map((c) => c.toLowerCase()));
  const synced = (await repo.listSyncedAccounts(workspaceId)).filter(
    (a) => allowed.size === 0 || (a.clientName && allowed.has(a.clientName.toLowerCase()))
  );

  const platformCounts = new Map<string, number>();
  const clients = new Set<string>();
  const seen = new Set<string>();
  const accounts: ConnectorOptions['accounts'] = [];
  for (const a of synced) {
    if (a.clientName) clients.add(a.clientName);
    const rawId = a.accountId || a.accountName;
    const value = `${a.source}:${encodeURIComponent(rawId)}`;
    if (seen.has(value)) continue;
    seen.add(value);
    platformCounts.set(a.source, (platformCounts.get(a.source) || 0) + 1);
    const pName = platformName(a.source);
    const idSuffix = a.accountId && a.accountId !== a.accountName ? ` (${a.accountId})` : '';
    accounts.push({
      value,
      label: `${pName} · ${a.accountName || a.accountId}${idSuffix}`,
      source: a.source,
      platformName: pName,
      accountId: a.accountId,
      accountName: a.accountName,
      clientName: a.clientName,
    });
  }
  accounts.sort((x, y) => x.label.localeCompare(y.label));

  const platforms = Array.from(platformCounts.entries())
    .map(([id, accountCount]) => ({
      id,
      name: platformName(id),
      category: isConnectorId(id) ? CONNECTOR_DEFINITIONS[id].category : 'other',
      paid: isConnectorId(id) && CONNECTOR_DEFINITIONS[id].category === 'paid_media',
      accountCount,
    }))
    .sort((a, b) => Number(b.paid) - Number(a.paid) || a.name.localeCompare(b.name));

  let wsName = 'UNO Data Workspace';
  try {
    const res = await repo.db.query<{ name: string }>('SELECT name FROM workspaces WHERE id = $1 LIMIT 1', [workspaceId]);
    if (res.rows[0]?.name) wsName = String(res.rows[0].name);
  } catch {
    // name is cosmetic only
  }

  return {
    workspace: { id: workspaceId, name: wsName },
    platforms,
    clients: Array.from(clients).sort((a, b) => a.localeCompare(b)),
    accounts,
  };
}

/** Expands platform selections (including "all paid" / "all") into concrete connector IDs. */
export function resolvePlatformSelection(values: string[] | undefined): string[] | undefined {
  if (!values || values.length === 0) return undefined;
  if (values.includes(LOOKER_PLATFORM_ALL) || values.includes('all')) return undefined;
  const out = new Set<string>();
  for (const v of values) {
    if (v === LOOKER_PLATFORM_ALL_PAID) {
      paidPlatformIds().forEach((id) => out.add(id));
    } else if (isConnectorId(v)) {
      out.add(v);
    }
  }
  return out.size > 0 ? Array.from(out) : undefined;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Accepts "meta_ads:123456" (from the account picker, optionally URL-encoded) or plain account IDs / names. */
export function resolveAccountSelection(values: string[] | undefined): string[] | undefined {
  if (!values || values.length === 0) return undefined;
  const out = new Set<string>();
  for (const v of values) {
    if (!v || v === 'all' || v === LOOKER_PLATFORM_ALL) continue;
    const idx = v.indexOf(':');
    if (idx > 0 && isConnectorId(v.slice(0, idx))) {
      const id = safeDecode(v.slice(idx + 1).trim());
      if (id) out.add(id);
    } else {
      out.add(safeDecode(v.trim()));
    }
  }
  return out.size > 0 ? Array.from(out) : undefined;
}

/** Decodes URL-encoded client names from connector option values. */
export function resolveClientSelection(values: string[] | undefined): string[] | undefined {
  if (!values || values.length === 0) return undefined;
  const out = values
    .map((c) => safeDecode(c.trim()))
    .filter((c) => c && c !== '__all__' && c !== 'all');
  return out.length > 0 ? Array.from(new Set(out)) : undefined;
}

function isoDatePart(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? '').slice(0, 10);
}

function isoWeek(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}${String(week).padStart(2, '0')}`;
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const BREAKDOWN_PAGE_SIZE = 50_000;
const BREAKDOWN_GROUP_DIMS = new Set([
  'date',
  'client_name',
  'source',
  'account_id',
  'account_name',
  'campaign_id',
  'campaign',
  'currency',
]);

function weekdayIndex(iso: string): number | null {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d.getUTCDay();
}

function formatValue(field: LookerConnectorField, raw: unknown): string | number | null {
  if (field.conceptType === 'METRIC') {
    const n = Number(raw);
    return Number.isFinite(n) ? n : 0;
  }
  if (
    field.type === 'YEAR_MONTH_DAY' ||
    field.transform === 'year_month' ||
    field.transform === 'year_week' ||
    field.transform === 'year' ||
    field.transform === 'day_of_week' ||
    field.transform === 'week_day' ||
    field.transform === 'day_of_month'
  ) {
    const iso = isoDatePart(raw);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    if (field.transform === 'year_month') return iso.slice(0, 4) + iso.slice(5, 7);
    if (field.transform === 'year_week') return isoWeek(iso);
    if (field.transform === 'year') return iso.slice(0, 4);
    if (field.transform === 'day_of_month') return iso.slice(8, 10);
    if (field.transform === 'day_of_week' || field.transform === 'week_day') {
      const idx = weekdayIndex(iso);
      if (idx === null) return null;
      return field.transform === 'week_day' ? `${idx} ${WEEKDAY_NAMES[idx]}` : String(idx);
    }
    return iso.replace(/-/g, '');
  }
  if (field.transform === 'platform_name') return platformName(String(raw ?? ''));
  return raw === null || raw === undefined ? '' : String(raw);
}

export interface ConnectorQueryInput {
  workspaceId: string;
  fieldIds: string[];
  platforms?: string[];
  accounts?: string[];
  clients?: string[];
  dateFrom?: string;
  dateTo?: string;
  maxRows?: number;
}

export interface ConnectorQueryResult {
  fields: string[];
  rows: Array<Array<string | number | null>>;
  dateFrom: string;
  dateTo: string;
  truncated: boolean;
  unknownFields: string[];
}

/**
 * Runs a Looker Studio getData request: maps connector field IDs onto base fields, groups by
 * the requested dimensions only (so Looker receives pre-aggregated rows), pages through the
 * query service, and returns value arrays in the exact order the fields were requested.
 *
 * When any requested field is backed by a breakdown table (e.g. age or gender), the query
 * automatically routes to queryBreakdowns('age_gender') so demographic dimensions work across
 * Meta Ads and any other breakdown-enabled source without changing the Apps Script connector.
 */
export async function runConnectorQuery(
  queryService: QueryService,
  input: ConnectorQueryInput
): Promise<ConnectorQueryResult> {
  const fields = input.fieldIds.map((id) => LOOKER_CONNECTOR_FIELD_MAP.get(id) || null);
  const unknownFields = input.fieldIds.filter((_, i) => !fields[i]);

  const requestedBreakdownTypes = Array.from(
    new Set(fields.map((f) => f?.breakdownType).filter((t): t is NonNullable<typeof t> => Boolean(t)))
  );
  const needsBreakdownMetric = fields.some((f) => Boolean(f?.breakdownMetric));
  const breakdownTypes =
    requestedBreakdownTypes.length > 0
      ? requestedBreakdownTypes
      : needsBreakdownMetric
        ? (['search_term'] as const)
        : [];

  const isoDate = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  const reqFrom = isoDate(input.dateFrom);
  const reqTo = isoDate(input.dateTo);

  const maxRows = Math.min(Math.max(Number(input.maxRows) || LOOKER_MAX_ROWS, 1), LOOKER_MAX_ROWS);
  const collected: Array<Record<string, unknown>> = [];
  let dateFrom = reqFrom || '';
  let dateTo = reqTo || '';
  let offset = 0;
  let truncated = false;

  if (breakdownTypes.length > 0) {
    const bdGroupDims = new Set<string>();
    if (breakdownTypes.length > 1) bdGroupDims.add('breakdown_type');
    for (const f of fields) {
      if (!f || f.conceptType !== 'DIMENSION') continue;
      if (f.breakdownField && f.breakdownField !== 'thumbnail_url') {
        bdGroupDims.add(f.breakdownField);
      } else if (f.base && BREAKDOWN_GROUP_DIMS.has(f.base)) {
        bdGroupDims.add(f.base);
      }
    }
    const groupBy = bdGroupDims.size > 0 ? Array.from(bdGroupDims) : ['source'];

    for (;;) {
      const pageLimit = Math.min(BREAKDOWN_PAGE_SIZE, maxRows - collected.length);
      const page = await queryService.queryBreakdowns({
        workspaceId: input.workspaceId,
        breakdownTypes: Array.from(breakdownTypes),
        sources: input.platforms,
        accounts: input.accounts,
        clients: input.clients,
        dateFrom: reqFrom,
        dateTo: reqTo,
        datePreset: reqFrom && reqTo ? undefined : 'last_30d',
        groupBy,
        limit: pageLimit,
        offset,
      });
      dateFrom = page.dateFrom;
      dateTo = page.dateTo;
      collected.push(...page.rows);
      if (page.rows.length < pageLimit) break;
      if (collected.length >= maxRows) {
        truncated = true;
        break;
      }
      offset += page.rows.length;
    }

    const rows = collected.map((raw) =>
      fields.map((f) => {
        if (!f) return null;
        if (f.breakdownField) {
          if (breakdownTypes.length > 1 && raw.breakdown_type !== f.breakdownType) return '';
          return formatValue(f, raw[f.breakdownField]);
        }
        if (f.breakdownMetric) return formatValue(f, raw[f.breakdownMetric]);
        if (!f.base) return null;
        return formatValue(f, raw[f.base]);
      })
    );

    return { fields: input.fieldIds, rows, dateFrom, dateTo, truncated, unknownFields };
  }

  const dimBases = new Set<string>();
  const metricBases = new Set<string>();
  for (const f of fields) {
    if (!f || !f.base) continue;
    (f.conceptType === 'DIMENSION' ? dimBases : metricBases).add(f.base);
  }
  // Metric-only requests (scorecards) still need a grain; "source" keeps it tiny.
  const groupBy = dimBases.size > 0 ? Array.from(dimBases) : ['source'];
  const baseFields = Array.from(new Set([...groupBy, ...metricBases]));

  for (;;) {
    const pageLimit = Math.min(PAGE_SIZE, maxRows - collected.length);
    const page = await queryService.queryMetrics({
      workspaceId: input.workspaceId,
      sources: input.platforms,
      accounts: input.accounts,
      clients: input.clients,
      dateFrom: reqFrom,
      dateTo: reqTo,
      datePreset: reqFrom && reqTo ? undefined : 'last_30d',
      fields: baseFields,
      groupBy,
      limit: pageLimit,
      offset,
    });
    dateFrom = page.dateFrom;
    dateTo = page.dateTo;
    collected.push(...page.rows);
    if (page.rows.length < pageLimit) break;
    if (collected.length >= maxRows) {
      truncated = true;
      break;
    }
    offset += page.rows.length;
  }

  const rows = collected.map((raw) =>
    fields.map((f) => {
      if (!f || !f.base) return null; // calculated or unknown fields are computed by Looker
      return formatValue(f, raw[f.base]);
    })
  );

  return { fields: input.fieldIds, rows, dateFrom, dateTo, truncated, unknownFields };
}
