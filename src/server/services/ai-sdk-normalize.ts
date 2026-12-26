import { CONNECTOR_DEFINITIONS, isConnectorId } from '../../shared/connectors.js';
import { FIELD_CATALOG, isKnownDatePreset } from '../../shared/fields.js';
import type { ConnectorId } from '../../shared/types.js';

/** A window.UNO call asked for something that does not exist. Routes answer with HTTP 400. */
export class SdkQueryError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = 'SdkQueryError';
  }
}

/** A name as the report wrote it, paired with the column it resolves to. */
export interface ResolvedField {
  requested: string;
  id: string;
}

export const BREAKDOWN_TYPES = ['content', 'geo', 'device', 'placement', 'age_gender', 'search_term'] as const;

const METRIC_IDS = new Set(FIELD_CATALOG.filter((f) => f.kind !== 'dimension').map((f) => f.id));
const DIMENSION_IDS = new Set(FIELD_CATALOG.filter((f) => f.kind === 'dimension').map((f) => f.id));

export const BREAKDOWN_GROUP_IDS = [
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
];

const SOURCE_ALIASES: Record<string, ConnectorId[]> = {
  meta: ['meta_ads'],
  facebook_ads: ['meta_ads'],
  instagram_ads: ['meta_ads'],
  // These names cover both paid and organic activity.
  facebook: ['meta_ads', 'meta_organic'],
  instagram: ['meta_ads', 'meta_organic'],
  facebook_organic: ['meta_organic'],
  instagram_organic: ['meta_organic'],
  google: ['google_ads'],
  adwords: ['google_ads'],
  google_adwords: ['google_ads'],
  google_analytics: ['ga4'],
  analytics: ['ga4'],
  gsc: ['google_search_console'],
  search_console: ['google_search_console'],
  bing: ['microsoft_ads'],
  bing_ads: ['microsoft_ads'],
  microsoft: ['microsoft_ads'],
  tiktok: ['tiktok_ads'],
  linkedin: ['linkedin_ads', 'linkedin_organic'],
  youtube: ['youtube_analytics'],
  hubspot_crm: ['hubspot'],
  gbp: ['google_business_profile'],
  google_my_business: ['google_business_profile'],
  pinterest: ['pinterest_ads'],
  snapchat: ['snapchat_ads'],
  reddit: ['reddit_ads'],
};

const BREAKDOWN_TYPE_ALIASES: Record<string, string> = {
  country: 'geo',
  countries: 'geo',
  region: 'geo',
  location: 'geo',
  geography: 'geo',
  devices: 'device',
  device_type: 'device',
  device_platform: 'device',
  placements: 'placement',
  age: 'age_gender',
  gender: 'age_gender',
  demographic: 'age_gender',
  demographics: 'age_gender',
  keyword: 'search_term',
  keywords: 'search_term',
  query: 'search_term',
  queries: 'search_term',
  search_terms: 'search_term',
  search_query: 'search_term',
  post: 'content',
  posts: 'content',
  video: 'content',
  videos: 'content',
};

const METRIC_ALIASES: Record<string, string> = {
  cost: 'spend',
  views: 'video_views',
  likes: 'reactions',
  followers: 'follows',
  page_views: 'pageviews',
  conv_rate: 'conversion_rate',
  cvr: 'conversion_rate',
};

const DIMENSION_ALIASES: Record<string, string> = {
  day: 'date',
  platform: 'source',
  account: 'account_name',
  client: 'client_name',
  campaign_name: 'campaign',
  adset: 'adgroup_name',
  ad_set: 'adgroup_name',
  adset_name: 'adgroup_name',
  ad_group: 'adgroup_name',
  adgroup: 'adgroup_name',
  ad_group_name: 'adgroup_name',
  ad: 'ad_name',
};

const BREAKDOWN_GROUP_ALIASES: Record<string, string> = {
  day: 'date',
  platform: 'source',
  account: 'account_name',
  client: 'client_name',
  campaign_name: 'campaign',
  format: 'campaign',
  type: 'breakdown_type',
  dimension1: 'dimension_1',
  dimension2: 'dimension_2',
  dimension: 'dimension_1',
  country: 'dimension_1',
  geo: 'dimension_1',
  device: 'dimension_1',
  placement: 'dimension_1',
  publisher_platform: 'dimension_1',
  age: 'dimension_1',
  search_term: 'dimension_1',
  keyword: 'dimension_1',
  query: 'dimension_1',
  content: 'dimension_1',
  title: 'dimension_1',
  region: 'dimension_2',
  state: 'dimension_2',
  gender: 'dimension_2',
  platform_position: 'dimension_2',
  match_type: 'dimension_2',
  url: 'dimension_2',
};

/** "videoViews", "Video Views" and "video-views" all become "video_views". */
function toSnakeCase(value: string): string {
  return value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function lookup<T>(table: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
}

function isEverything(value: string): boolean {
  return /^(all|any|every|everything)(_(campaigns?|channels?|sources?|platforms?|accounts?))?$/.test(toSnakeCase(value));
}

const SOURCES_BY_NAME = new Map<string, ConnectorId>(
  (Object.keys(CONNECTOR_DEFINITIONS) as ConnectorId[]).map((id) => [toSnakeCase(CONNECTOR_DEFINITIONS[id].name), id])
);

export function resolveSdkSources(requested: string[] | undefined): string[] | undefined {
  const named = (requested || []).filter((s) => s.trim() && !isEverything(s));
  if (named.length === 0) return undefined;

  const resolved = new Set<string>();
  for (const raw of named) {
    const key = toSnakeCase(raw);
    const byName = SOURCES_BY_NAME.get(key);
    const matches =
      Object.prototype.hasOwnProperty.call(CONNECTOR_DEFINITIONS, key) && isConnectorId(key)
        ? [key]
        : byName
        ? [byName]
        : lookup(SOURCE_ALIASES, key);
    if (!matches) {
      throw new SdkQueryError(`Unknown source "${raw}". Use a source ID from meta.availableSources, such as meta_ads or google_ads.`);
    }
    matches.forEach((m) => resolved.add(m));
  }
  return Array.from(resolved);
}

export function resolveSdkCampaign(requested: string | undefined): string | undefined {
  const clean = requested?.trim();
  return clean && !isEverything(clean) ? clean : undefined;
}

export function resolveSdkBreakdownType(requested: string | undefined): string | undefined {
  if (!requested?.trim() || isEverything(requested)) return undefined;
  const key = toSnakeCase(requested);
  const id = (BREAKDOWN_TYPES as readonly string[]).includes(key) ? key : lookup(BREAKDOWN_TYPE_ALIASES, key);
  if (!id) {
    throw new SdkQueryError(`Unknown breakdownType "${requested}". Use one of: ${BREAKDOWN_TYPES.join(', ')}.`);
  }
  return id;
}

function resolveFields(
  requested: string[] | undefined,
  resolve: (key: string) => string | undefined,
  describeError: (raw: string) => string
): ResolvedField[] {
  return (requested || [])
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((raw) => {
      const id = resolve(toSnakeCase(raw));
      if (!id) throw new SdkQueryError(describeError(raw));
      return { requested: raw, id };
    });
}

function resolveDimension(key: string): string | undefined {
  return DIMENSION_IDS.has(key) ? key : lookup(DIMENSION_ALIASES, key);
}

function resolveMetric(key: string): string | undefined {
  return METRIC_IDS.has(key) ? key : lookup(METRIC_ALIASES, key);
}

/** Not a stored column: UNO.query builds it from the date, as the Monday that starts the week. */
export const WEEK_GROUP = 'week';
const WEEK_NAMES = new Set([WEEK_GROUP, 'weekly', 'week_start', 'week_of']);

export function resolveQueryGroupBy(requested: string[] | undefined): ResolvedField[] {
  return resolveFields(requested, (key) => (WEEK_NAMES.has(key) ? WEEK_GROUP : resolveDimension(key)), (raw) => {
    const isBreakdown = Boolean(
      lookup(BREAKDOWN_GROUP_ALIASES, toSnakeCase(raw)) || /^dimension_[12]$/.test(toSnakeCase(raw))
    );
    return isBreakdown
      ? `UNO.query cannot group by "${raw}". Use UNO.breakdowns with a breakdownType for device, geo, placement, age_gender, search_term or content rows.`
      : `Unknown groupBy "${raw}". Use one of: ${WEEK_GROUP}, ${Array.from(DIMENSION_IDS).join(', ')}.`;
  });
}

/** Search position exists only on breakdown rows. */
const BREAKDOWN_ONLY_METRIC = 'avg_position';

/**
 * Metrics may also name dimensions, which reports use to label their rows. Earlier prompts listed
 * avg_position for every method, so query skips it instead of failing reports built from them.
 */
export function resolveQueryFields(requested: string[] | undefined): ResolvedField[] {
  return resolveFields(
    requested?.filter((raw) => toSnakeCase(raw) !== BREAKDOWN_ONLY_METRIC),
    (key) => resolveMetric(key) || resolveDimension(key),
    (raw) => `Unknown metric "${raw}". Use snake_case metric IDs such as spend, clicks, conversions, revenue or video_views.`
  );
}

export function isDimensionId(id: string): boolean {
  return DIMENSION_IDS.has(id);
}

export function resolveBreakdownGroupBy(requested: string[] | undefined): ResolvedField[] {
  return resolveFields(
    requested,
    (key) => (BREAKDOWN_GROUP_IDS.includes(key) ? key : lookup(BREAKDOWN_GROUP_ALIASES, key)),
    (raw) => `Unknown breakdown groupBy "${raw}". Use one of: ${BREAKDOWN_GROUP_IDS.join(', ')}.`
  );
}

/** Sort keys only affect order, so an unknown one falls back to the default order. */
export function resolveSortKey(requested: string | undefined, groupBy: ResolvedField[]): string | undefined {
  if (!requested?.trim()) return undefined;
  const key = toSnakeCase(requested);
  const grouped = groupBy.find((g) => toSnakeCase(g.requested) === key || g.id === key);
  if (key === BREAKDOWN_ONLY_METRIC) return key;
  return grouped?.id || resolveMetric(key) || resolveDimension(key);
}

/** "custom" only labels explicit dates, so without them the dashboard default applies. */
export function resolveSdkDatePreset(requested: string | undefined, fallback: string | undefined): string {
  if (requested?.trim() && toSnakeCase(requested) !== 'custom') {
    if (!isKnownDatePreset(requested)) {
      throw new SdkQueryError(
        `Unknown datePreset "${requested}". Use a listed preset, last_<N>d, or dateFrom and dateTo.`
      );
    }
    return requested;
  }
  return fallback && isKnownDatePreset(fallback) ? fallback : 'last_30d';
}
