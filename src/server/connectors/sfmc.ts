import type { NormalizedMetricRow } from '../../shared/types.js';
import { type ConnectorAdapter, fetchJsonWithRetry, generateDemoMetrics } from './base.js';

const SFMC_HOST_PATTERN = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.marketingcloudapis\.com$/i;
const SOAP_PAGE_LIMIT = 20;
const SMS_PAGE_SIZE = 200;
const SMS_PAGE_LIMIT = 25;
const REQUEST_TIMEOUT_MS = 30_000;

interface CachedSfmcToken {
  accessToken: string;
  restBaseUrl: string;
  soapBaseUrl: string;
  expiresAtMs: number;
}

const tokenCache = new Map<string, CachedSfmcToken>();

export function clearSfmcTokenCacheForTests(): void {
  tokenCache.clear();
}

export function normalizeSfmcBaseUrl(rawUrl: string, label: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error(`SFMC requires a valid ${label}.`);
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error(`Invalid SFMC ${label}: expected an https://<subdomain>.marketingcloudapis.com URL.`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`SFMC ${label} must use HTTPS.`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`SFMC ${label} must not contain embedded credentials.`);
  }
  if (parsed.port && parsed.port !== '443') {
    throw new Error(`SFMC ${label} must use the default HTTPS port.`);
  }
  if (parsed.search || parsed.hash) {
    throw new Error(`SFMC ${label} must not include query strings or fragments.`);
  }
  if (!SFMC_HOST_PATTERN.test(parsed.hostname)) {
    throw new Error(
      `SFMC ${label} host "${parsed.hostname}" is not allowed. Expected a *.marketingcloudapis.com endpoint.`
    );
  }
  return `https://${parsed.hostname.toLowerCase()}`;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractXmlTag(xml: string, tagName: string): string {
  const pattern = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${tagName}>`, 'i');
  const match = xml.match(pattern);
  return match ? decodeXmlEntities(match[1].trim()) : '';
}

function extractXmlBlocks(xml: string, tagName: string): string[] {
  const pattern = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${tagName}>`, 'gi');
  const blocks: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml)) !== null) {
    blocks.push(match[1]);
  }
  return blocks;
}

function sanitizeErrorSnippet(raw: string, secrets: string[]): string {
  let clean = raw;
  for (const secret of secrets) {
    if (secret && secret.length >= 6) {
      clean = clean.split(secret).join('[redacted]');
    }
  }
  return clean.replace(/\s+/g, ' ').trim().slice(0, 400);
}

interface SfmcAuthCredentials {
  authBaseUrl: string;
  clientId: string;
  clientSecret: string;
  businessUnitMid: string;
  configuredRestBaseUrl: string;
  configuredSoapBaseUrl: string;
  smsDataExtensionKey: string;
}

function parseSfmcCredentials(credentials: Record<string, unknown>, accountId?: string | null): SfmcAuthCredentials {
  const rawAuthUrl = String(credentials.authBaseUrl || credentials.authUrl || '').trim();
  const clientId = String(credentials.clientId || '').trim();
  const clientSecret = String(credentials.clientSecret || '').trim();
  const businessUnitMid = String(credentials.businessUnitMid || credentials.accountId || accountId || '')
    .replace(/[^0-9]/g, '')
    .trim();
  const configuredRestBaseUrl = String(credentials.restBaseUrl || '').trim();
  const configuredSoapBaseUrl = String(credentials.soapBaseUrl || '').trim();
  const smsDataExtensionKey = String(credentials.smsDataExtensionKey || '').trim();

  if (!rawAuthUrl || !clientId || !clientSecret) {
    throw new Error(
      'Salesforce Marketing Cloud requires authBaseUrl, clientId, and clientSecret from a Server-to-Server Installed Package.'
    );
  }

  return {
    authBaseUrl: normalizeSfmcBaseUrl(rawAuthUrl, 'Authentication Base URI'),
    clientId,
    clientSecret,
    businessUnitMid,
    configuredRestBaseUrl: configuredRestBaseUrl
      ? normalizeSfmcBaseUrl(configuredRestBaseUrl, 'REST Base URI')
      : '',
    configuredSoapBaseUrl: configuredSoapBaseUrl
      ? normalizeSfmcBaseUrl(configuredSoapBaseUrl, 'SOAP Base URI')
      : '',
    smsDataExtensionKey,
  };
}

interface SfmcTokenResponse {
  access_token?: string;
  expires_in?: number;
  rest_instance_url?: string;
  soap_instance_url?: string;
}

async function acquireSfmcToken(creds: SfmcAuthCredentials): Promise<CachedSfmcToken> {
  const cacheKey = `${creds.authBaseUrl}|${creds.clientId}|${creds.businessUnitMid}`;
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs > Date.now()) {
    return cached;
  }

  const body: Record<string, unknown> = {
    grant_type: 'client_credentials',
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
  };
  if (creds.businessUnitMid) {
    body.account_id = creds.businessUnitMid;
  }

  let res: SfmcTokenResponse;
  try {
    res = await fetchJsonWithRetry<SfmcTokenResponse>(
      `${creds.authBaseUrl}/v2/token`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      },
      2,
      REQUEST_TIMEOUT_MS
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `SFMC authentication failed: ${sanitizeErrorSnippet(msg, [creds.clientSecret])}`
    );
  }

  const accessToken = String(res.access_token || '').trim();
  if (!accessToken) {
    throw new Error('SFMC token endpoint did not return an access_token.');
  }

  const restRaw = String(res.rest_instance_url || creds.configuredRestBaseUrl || '').trim();
  const soapRaw = String(res.soap_instance_url || creds.configuredSoapBaseUrl || '').trim();
  const restBaseUrl = restRaw ? normalizeSfmcBaseUrl(restRaw, 'REST Base URI') : '';
  const soapBaseUrl = soapRaw ? normalizeSfmcBaseUrl(soapRaw, 'SOAP Base URI') : '';

  const expiresInSec = Number(res.expires_in || 1080);
  const ttlMs = Math.max(60, (Number.isFinite(expiresInSec) ? expiresInSec : 1080) - 60) * 1000;

  const entry: CachedSfmcToken = {
    accessToken,
    restBaseUrl,
    soapBaseUrl,
    expiresAtMs: Date.now() + ttlMs,
  };
  tokenCache.set(cacheKey, entry);
  return entry;
}

const SOAP_SEND_PROPERTIES = [
  'ID',
  'EmailName',
  'Subject',
  'SentDate',
  'SendDate',
  'Status',
  'NumberSent',
  'NumberDelivered',
  'UniqueOpens',
  'UniqueClicks',
  'HardBounces',
  'SoftBounces',
  'OtherBounces',
  'Unsubscribes',
  'Duplicates',
  'InvalidAddresses',
  'ForwardedEmails',
] as const;

function buildSendRetrieveEnvelope(params: {
  accessToken: string;
  dateFrom?: string;
  dateTo?: string;
  continueRequestId?: string;
}): string {
  const header = `<soap:Header><fueloauth xmlns="http://exacttarget.com">${escapeXml(params.accessToken)}</fueloauth></soap:Header>`;

  if (params.continueRequestId) {
    return (
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
      header +
      `<soap:Body><RetrieveRequestMsg xmlns="http://exacttarget.com/wsdl/partnerAPI">` +
      `<RetrieveRequest><ContinueRequest>${escapeXml(params.continueRequestId)}</ContinueRequest></RetrieveRequest>` +
      `</RetrieveRequestMsg></soap:Body></soap:Envelope>`
    );
  }

  const propsXml = SOAP_SEND_PROPERTIES.map((p) => `<Properties>${p}</Properties>`).join('');
  const filterXml =
    params.dateFrom && params.dateTo
      ? `<Filter xsi:type="SimpleFilterPart">` +
        `<Property>SentDate</Property>` +
        `<SimpleOperator>between</SimpleOperator>` +
        `<DateValue>${escapeXml(params.dateFrom)}T00:00:00</DateValue>` +
        `<DateValue>${escapeXml(params.dateTo)}T23:59:59</DateValue>` +
        `</Filter>`
      : '';

  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
    header +
    `<soap:Body><RetrieveRequestMsg xmlns="http://exacttarget.com/wsdl/partnerAPI">` +
    `<RetrieveRequest><ObjectType>Send</ObjectType>${propsXml}${filterXml}</RetrieveRequest>` +
    `</RetrieveRequestMsg></soap:Body></soap:Envelope>`
  );
}

async function fetchSoapWithRetry(url: string, body: string, secrets: string[]): Promise<string> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/xml; charset=UTF-8',
          SOAPAction: 'Retrieve',
        },
        body,
        signal: controller.signal,
      });
      const text = await res.text();
      if (res.ok) return text;
      if ((res.status === 429 || res.status >= 500) && attempt < 2) {
        await new Promise((r) => setTimeout(r, Math.min(8_000, 400 * Math.pow(2, attempt))));
        continue;
      }
      throw new Error(`HTTP ${res.status} from SFMC SOAP API: ${sanitizeErrorSnippet(text, secrets)}`);
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      lastError = isAbort
        ? new Error(`SFMC SOAP request timed out after ${Math.round(REQUEST_TIMEOUT_MS / 1000)}s.`)
        : err instanceof Error
        ? err
        : new Error(String(err));
      if (attempt < 2 && !lastError.message.startsWith('HTTP 4')) {
        await new Promise((r) => setTimeout(r, Math.min(8_000, 400 * Math.pow(2, attempt))));
        continue;
      }
      throw lastError;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new Error('SFMC SOAP request failed.');
}

function parseIsoDate(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const isoMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString().slice(0, 10);
}

function toSafeCount(raw: unknown): number {
  const n = Number(String(raw ?? '').replace(/,/g, '').trim());
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function toSafeFloat(raw: unknown): number {
  const n = Number(String(raw ?? '').replace(/[$,\s]/g, '').trim());
  return Number.isFinite(n) && n > 0 ? Number(n.toFixed(2)) : 0;
}

function slugifyId(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 100);
}

function mergeMetricRow(buckets: Map<string, NormalizedMetricRow>, row: NormalizedMetricRow): void {
  const key = `${row.date}|${row.campaignId}|${row.adgroupId}|${row.adId}`;
  const existing = buckets.get(key);
  if (!existing) {
    buckets.set(key, row);
    return;
  }
  existing.impressions += row.impressions;
  existing.sends = (existing.sends || 0) + (row.sends || 0);
  existing.opens = (existing.opens || 0) + (row.opens || 0);
  existing.clicks += row.clicks;
  existing.uniqueClicks = (existing.uniqueClicks || 0) + (row.uniqueClicks || 0);
  existing.linkClicks = (existing.linkClicks || 0) + (row.linkClicks || 0);
  existing.engagements = (existing.engagements || 0) + (row.engagements || 0);
  existing.conversions += row.conversions;
  existing.revenue = Number((existing.revenue + row.revenue).toFixed(2));
  if (existing.raw && row.raw) {
    const numericKeys = [
      'numberSent',
      'numberDelivered',
      'uniqueOpens',
      'uniqueClicks',
      'hardBounces',
      'softBounces',
      'otherBounces',
      'unsubscribes',
      'duplicates',
      'invalidAddresses',
      'forwardedEmails',
      'bounces',
    ];
    for (const k of numericKeys) {
      if (typeof row.raw[k] === 'number' || typeof existing.raw[k] === 'number') {
        existing.raw[k] = Number(existing.raw[k] || 0) + Number(row.raw[k] || 0);
      }
    }
  }
}

async function fetchSfmcEmailSends(params: {
  connectionId: string;
  accountId: string;
  accountName: string;
  currency: string;
  soapBaseUrl: string;
  accessToken: string;
  clientSecret: string;
  dateFrom: string;
  dateTo: string;
}): Promise<NormalizedMetricRow[]> {
  if (!params.soapBaseUrl) {
    throw new Error('SFMC token response did not include soap_instance_url. Set SOAP Base URI in connection settings.');
  }

  const endpoint = `${params.soapBaseUrl}/Service.asmx`;
  const buckets = new Map<string, NormalizedMetricRow>();
  let continueRequestId: string | undefined;

  for (let page = 0; page < SOAP_PAGE_LIMIT; page++) {
    const envelope = buildSendRetrieveEnvelope({
      accessToken: params.accessToken,
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
      continueRequestId,
    });
    const xml = await fetchSoapWithRetry(endpoint, envelope, [params.accessToken, params.clientSecret]);

    const fault = extractXmlTag(xml, 'faultstring');
    if (fault) {
      throw new Error(`SFMC SOAP fault: ${sanitizeErrorSnippet(fault, [params.accessToken, params.clientSecret])}`);
    }

    const overallStatus = extractXmlTag(xml, 'OverallStatus');
    if (overallStatus && /^error/i.test(overallStatus)) {
      throw new Error(`SFMC SOAP Retrieve failed: ${overallStatus}`);
    }

    const results = extractXmlBlocks(xml, 'Results');
    for (const block of results) {
      const sendId = extractXmlTag(block, 'ID');
      if (!sendId) continue;

      const sentDateRaw = extractXmlTag(block, 'SentDate') || extractXmlTag(block, 'SendDate');
      const date = parseIsoDate(sentDateRaw);
      if (!date || date < params.dateFrom || date > params.dateTo) continue;

      const emailName = extractXmlTag(block, 'EmailName');
      const subject = extractXmlTag(block, 'Subject');
      const status = extractXmlTag(block, 'Status');

      const numberSent = toSafeCount(extractXmlTag(block, 'NumberSent'));
      const numberDelivered = toSafeCount(extractXmlTag(block, 'NumberDelivered'));
      const uniqueOpens = toSafeCount(extractXmlTag(block, 'UniqueOpens'));
      const uniqueClicks = toSafeCount(extractXmlTag(block, 'UniqueClicks'));
      const hardBounces = toSafeCount(extractXmlTag(block, 'HardBounces'));
      const softBounces = toSafeCount(extractXmlTag(block, 'SoftBounces'));
      const otherBounces = toSafeCount(extractXmlTag(block, 'OtherBounces'));
      const unsubscribes = toSafeCount(extractXmlTag(block, 'Unsubscribes'));
      const duplicates = toSafeCount(extractXmlTag(block, 'Duplicates'));
      const invalidAddresses = toSafeCount(extractXmlTag(block, 'InvalidAddresses'));
      const forwardedEmails = toSafeCount(extractXmlTag(block, 'ForwardedEmails'));

      if (numberSent === 0 && uniqueOpens === 0 && uniqueClicks === 0) continue;

      const campaign = emailName || subject || `SFMC Email Send ${sendId}`;
      mergeMetricRow(buckets, {
        source: 'sfmc',
        connectionId: params.connectionId,
        accountId: params.accountId,
        accountName: params.accountName,
        date,
        campaignId: sendId,
        campaign,
        objective: 'email',
        adgroupId: 'email',
        adgroupName: 'SFMC Email Studio',
        adId: '',
        adName: subject,
        channel: 'Email Marketing',
        currency: params.currency,
        impressions: numberSent,
        clicks: uniqueClicks,
        uniqueClicks,
        linkClicks: uniqueClicks,
        engagements: uniqueOpens + uniqueClicks,
        spend: 0,
        sends: numberSent,
        opens: uniqueOpens,
        conversions: 0,
        revenue: 0,
        sessions: 0,
        users: 0,
        pageviews: 0,
        leads: 0,
        // Strictly aggregate send job counters only — no subscriber or recipient data.
        raw: {
          channelType: 'email',
          sendId,
          status,
          numberSent,
          numberDelivered,
          uniqueOpens,
          uniqueClicks,
          hardBounces,
          softBounces,
          otherBounces,
          unsubscribes,
          duplicates,
          invalidAddresses,
          forwardedEmails,
        },
      });
    }

    if (overallStatus === 'MoreDataAvailable') {
      const nextReqId = extractXmlTag(xml, 'RequestID');
      if (!nextReqId || nextReqId === continueRequestId) break;
      continueRequestId = nextReqId;
    } else {
      break;
    }
  }

  return Array.from(buckets.values());
}

interface SfmcDataExtensionRowsetResponse {
  count?: number;
  page?: number;
  pageSize?: number;
  items?: Array<{
    keys?: Record<string, unknown>;
    values?: Record<string, unknown>;
  }>;
}

const SMS_KEY_ALIASES = {
  date: ['date', 'actiondate', 'senddate', 'sentdate', 'eventdate', 'reportdate', 'day'],
  campaign: ['campaign', 'campaignname', 'messagename', 'name', 'smscampaign'],
  campaignId: ['campaignid', 'messageid', 'smsid', 'id'],
  sends: ['sends', 'sent', 'numbersent', 'messagessent', 'totalsent', 'outbound'],
  delivered: ['delivered', 'numberdelivered', 'messagesdelivered', 'totaldelivered'],
  opens: ['opens', 'uniqueopens'],
  clicks: ['clicks', 'uniqueclicks', 'linkclicks'],
  bounces: ['bounces', 'failed', 'undelivered', 'errors'],
  unsubscribes: ['unsubscribes', 'optouts', 'stops', 'optout'],
  conversions: ['conversions', 'orders'],
  revenue: ['revenue'],
} as const;

function normalizeColKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function pickAllowlistedField(normalized: Map<string, unknown>, aliases: readonly string[]): unknown {
  for (const alias of aliases) {
    if (normalized.has(alias)) {
      const v = normalized.get(alias);
      if (v !== undefined && v !== null && String(v).trim() !== '') return v;
    }
  }
  return undefined;
}

async function fetchSfmcSmsAggregate(params: {
  connectionId: string;
  accountId: string;
  accountName: string;
  currency: string;
  restBaseUrl: string;
  accessToken: string;
  clientSecret: string;
  smsDataExtensionKey: string;
  dateFrom: string;
  dateTo: string;
}): Promise<NormalizedMetricRow[]> {
  if (!params.restBaseUrl) {
    throw new Error('SFMC token response did not include rest_instance_url. Set REST Base URI in connection settings.');
  }

  const buckets = new Map<string, NormalizedMetricRow>();
  const encodedKey = encodeURIComponent(params.smsDataExtensionKey);

  for (let page = 1; page <= SMS_PAGE_LIMIT; page++) {
    const url = `${params.restBaseUrl}/data/v1/customobjectdata/key/${encodedKey}/rowset?$page=${page}&$pageSize=${SMS_PAGE_SIZE}`;
    let res: SfmcDataExtensionRowsetResponse;
    try {
      res = await fetchJsonWithRetry<SfmcDataExtensionRowsetResponse>(
        url,
        {
          headers: {
            Authorization: `Bearer ${params.accessToken}`,
            Accept: 'application/json',
          },
        },
        2,
        REQUEST_TIMEOUT_MS
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(
        `SFMC SMS Data Extension fetch failed: ${sanitizeErrorSnippet(msg, [params.accessToken, params.clientSecret])}`
      );
    }

    const items = res.items || [];
    if (items.length === 0) break;

    for (const item of items) {
      // Allowlist-only extraction: any non-aggregate or subscriber/phone/email columns are immediately dropped.
      const normalized = new Map<string, unknown>();
      for (const sourceObj of [item.keys, item.values]) {
        if (!sourceObj || typeof sourceObj !== 'object') continue;
        for (const [k, v] of Object.entries(sourceObj)) {
          normalized.set(normalizeColKey(k), v);
        }
      }

      const rawDate = String(pickAllowlistedField(normalized, SMS_KEY_ALIASES.date) ?? '');
      const date = parseIsoDate(rawDate);
      if (!date || date < params.dateFrom || date > params.dateTo) continue;

      const sends = toSafeCount(pickAllowlistedField(normalized, SMS_KEY_ALIASES.sends));
      const numberDelivered = toSafeCount(pickAllowlistedField(normalized, SMS_KEY_ALIASES.delivered));
      const opens = toSafeCount(pickAllowlistedField(normalized, SMS_KEY_ALIASES.opens));
      const clicks = toSafeCount(pickAllowlistedField(normalized, SMS_KEY_ALIASES.clicks));
      const bounces = toSafeCount(pickAllowlistedField(normalized, SMS_KEY_ALIASES.bounces));
      const unsubscribes = toSafeCount(pickAllowlistedField(normalized, SMS_KEY_ALIASES.unsubscribes));
      const conversions = toSafeFloat(pickAllowlistedField(normalized, SMS_KEY_ALIASES.conversions));
      const revenue = toSafeFloat(pickAllowlistedField(normalized, SMS_KEY_ALIASES.revenue));

      if (sends === 0 && numberDelivered === 0 && clicks === 0 && conversions === 0) continue;

      const rawCampaign = String(pickAllowlistedField(normalized, SMS_KEY_ALIASES.campaign) ?? '').trim();
      const rawCampaignId = String(pickAllowlistedField(normalized, SMS_KEY_ALIASES.campaignId) ?? '').trim();
      const campaign = rawCampaign || (rawCampaignId ? `SMS Campaign ${rawCampaignId}` : 'SFMC SMS Campaign');
      const campaignId = rawCampaignId ? `sms_${slugifyId(rawCampaignId) || rawCampaignId}` : `sms_${slugifyId(campaign) || 'default'}`;

      mergeMetricRow(buckets, {
        source: 'sfmc',
        connectionId: params.connectionId,
        accountId: params.accountId,
        accountName: params.accountName,
        date,
        campaignId,
        campaign,
        objective: 'sms',
        adgroupId: 'sms',
        adgroupName: 'SFMC MobileConnect',
        adId: '',
        adName: '',
        channel: 'SMS Marketing',
        currency: params.currency,
        impressions: sends,
        clicks,
        uniqueClicks: clicks,
        linkClicks: clicks,
        engagements: opens + clicks,
        spend: 0,
        sends,
        opens,
        conversions,
        revenue,
        sessions: 0,
        users: 0,
        pageviews: 0,
        leads: 0,
        // Strictly aggregate numeric counters only — zero subscriber or contact columns persisted.
        raw: {
          channelType: 'sms',
          numberSent: sends,
          numberDelivered,
          uniqueClicks: clicks,
          bounces,
          unsubscribes,
        },
      });
    }

    const totalCount = Number(res.count || 0);
    if (items.length < SMS_PAGE_SIZE || (totalCount > 0 && page * SMS_PAGE_SIZE >= totalCount)) {
      break;
    }
  }

  return Array.from(buckets.values());
}

interface SfmcTokenContextResponse {
  enterpriseId?: number | string;
  organizationId?: number | string;
  enterprise?: { id?: number | string; name?: string };
  organization?: { id?: number | string; name?: string };
}

export const sfmcConnector: ConnectorAdapter = {
  id: 'sfmc',

  async discoverAccounts({ connection }) {
    if (connection.authMode === 'demo') return [];
    const creds = parseSfmcCredentials(connection.credentials, connection.accountId);
    const token = await acquireSfmcToken(creds);
    const fallbackId = creds.businessUnitMid || new URL(creds.authBaseUrl).hostname.split('.')[0];

    if (!token.restBaseUrl) {
      return [{ id: fallbackId, name: `SFMC Business Unit ${fallbackId}` }];
    }

    try {
      const ctx = await fetchJsonWithRetry<SfmcTokenContextResponse>(
        `${token.restBaseUrl}/platform/v1/tokenContext`,
        {
          headers: {
            Authorization: `Bearer ${token.accessToken}`,
            Accept: 'application/json',
          },
        },
        2,
        REQUEST_TIMEOUT_MS
      );
      const mid = String(ctx.organization?.id ?? ctx.organizationId ?? ctx.enterprise?.id ?? ctx.enterpriseId ?? fallbackId);
      const name = String(ctx.organization?.name ?? ctx.enterprise?.name ?? `SFMC Business Unit ${mid}`);
      const extra = ctx.enterpriseId && String(ctx.enterpriseId) !== mid ? `Enterprise ${ctx.enterpriseId}` : undefined;
      return [{ id: mid, name, ...(extra ? { extra } : {}) }];
    } catch {
      return [{ id: fallbackId, name: `SFMC Business Unit ${fallbackId}` }];
    }
  },

  async fetchMetrics({ connection, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return { rows: generateDemoMetrics(connection, dateFrom, dateTo) };
    }

    const creds = parseSfmcCredentials(connection.credentials, connection.accountId);
    const token = await acquireSfmcToken(creds);

    const subdomain = new URL(creds.authBaseUrl).hostname.split('.')[0];
    const accountId = creds.businessUnitMid || connection.accountId || subdomain;
    const accountName = connection.accountName || `SFMC BU ${accountId}`;
    const currency = connection.currency || 'USD';

    const errors: string[] = [];
    const rows: NormalizedMetricRow[] = [];

    try {
      const emailRows = await fetchSfmcEmailSends({
        connectionId: connection.id,
        accountId,
        accountName,
        currency,
        soapBaseUrl: token.soapBaseUrl,
        accessToken: token.accessToken,
        clientSecret: creds.clientSecret,
        dateFrom,
        dateTo,
      });
      rows.push(...emailRows);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!creds.smsDataExtensionKey) {
        throw err;
      }
      errors.push(`Email: ${msg}`);
      console.warn('[sfmc] Email Studio SOAP sync skipped:', sanitizeErrorSnippet(msg, [creds.clientSecret, token.accessToken]));
    }

    if (creds.smsDataExtensionKey) {
      try {
        const smsRows = await fetchSfmcSmsAggregate({
          connectionId: connection.id,
          accountId,
          accountName,
          currency,
          restBaseUrl: token.restBaseUrl,
          accessToken: token.accessToken,
          clientSecret: creds.clientSecret,
          smsDataExtensionKey: creds.smsDataExtensionKey,
          dateFrom,
          dateTo,
        });
        rows.push(...smsRows);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`SMS: ${msg}`);
        console.warn('[sfmc] MobileConnect SMS sync skipped:', sanitizeErrorSnippet(msg, [creds.clientSecret, token.accessToken]));
      }
    }

    if (errors.length === 2 || (errors.length > 0 && rows.length === 0 && !creds.smsDataExtensionKey)) {
      throw new Error(`SFMC sync failed — ${errors.join(' | ')}`);
    }
    if (errors.length > 0 && creds.smsDataExtensionKey && rows.length === 0) {
      // Only one channel failed and the other succeeded with 0 rows for the date window; keep warning visible if email failed too
      if (errors.some((e) => e.startsWith('Email:'))) {
        throw new Error(`SFMC sync incomplete — ${errors.join(' | ')}`);
      }
    }

    return { rows };
  },
};
