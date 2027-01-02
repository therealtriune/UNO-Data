import { createHash } from 'node:crypto';
import type { NormalizedMetricRow } from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import {
  getGoogleServiceAccountAccessToken,
  refreshGoogleOAuthToken,
} from '../destinations/google-auth.js';
import {
  type ConnectorAdapter,
  type DiscoveredAccount,
  fetchJsonWithRetry,
  generateDemoMetrics,
  runLockedTokenRefresh,
  type TokenRefreshHooks,
} from './base.js';

const GOOGLE_SHEETS_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets.readonly',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
];

function stableId(prefix: string, input: string): string {
  const slug = input.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32);
  const digest = createHash('sha256').update(input).digest('hex').slice(0, 10);
  return `${prefix}${slug || 'row'}_${digest}`;
}

export function extractSpreadsheetId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/i);
  if (match) return match[1];
  return trimmed;
}

export function parseCsvMatrix(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const text = csvText.replace(/^\uFEFF/, '');

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((v) => v.length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((v) => v.length > 0)) {
      rows.push(row);
    }
  }

  return rows;
}

function normalizeHeader(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

export function parseFlexibleDate(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const iso = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) {
    const [, y, m, d] = iso;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  const us = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (us) {
    const [, m, d, y] = us;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return null;
}

function parseNumericCell(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[$,%\s,]/g, '').trim();
  if (!cleaned) return 0;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : 0;
}

function findColumnIndex(headers: string[], aliases: string[]): number {
  for (const alias of aliases) {
    const idx = headers.indexOf(alias);
    if (idx !== -1) return idx;
  }
  return -1;
}

export function mapMatrixToMetricRows(params: {
  matrix: string[][];
  connectionId: string;
  accountId: string;
  accountName: string;
  defaultChannel: string;
  defaultCurrency: string;
  dateFrom: string;
  dateTo: string;
}): NormalizedMetricRow[] {
  if (params.matrix.length < 2) return [];
  const headers = params.matrix[0].map(normalizeHeader);

  const dateIdx = findColumnIndex(headers, ['date', 'day', 'report_date', 'flight_date', 'month']);
  if (dateIdx === -1) {
    throw new Error(
      'Google Sheets / CSV source requires a "date" column (e.g. YYYY-MM-DD or MM/DD/YYYY).'
    );
  }

  const channelIdx = findColumnIndex(headers, ['channel', 'media_type', 'medium', 'source_channel', 'tactic']);
  const campaignIdx = findColumnIndex(headers, ['campaign', 'campaign_name', 'flight', 'initiative', 'program']);
  const campaignIdIdx = findColumnIndex(headers, ['campaign_id', 'flight_id', 'id']);
  const adgroupIdx = findColumnIndex(headers, ['adgroup', 'adgroup_name', 'ad_group', 'market', 'dma', 'placement']);
  const adIdx = findColumnIndex(headers, ['ad', 'ad_name', 'creative', 'spot', 'asset']);
  const currencyIdx = findColumnIndex(headers, ['currency', 'currency_code']);
  const spendIdx = findColumnIndex(headers, ['spend', 'cost', 'media_spend', 'amount', 'budget_spent']);
  const impressionsIdx = findColumnIndex(headers, ['impressions', 'impr', 'views', 'gross_impressions', 'circulation']);
  const reachIdx = findColumnIndex(headers, ['reach', 'unique_reach', 'households']);
  const clicksIdx = findColumnIndex(headers, ['clicks', 'scans', 'qr_scans', 'website_visits']);
  const conversionsIdx = findColumnIndex(headers, ['conversions', 'orders', 'appointments', 'bookings', 'completed_actions']);
  const revenueIdx = findColumnIndex(headers, ['revenue', 'sales', 'attributed_revenue', 'value', 'pipeline_value']);
  const leadsIdx = findColumnIndex(headers, ['leads', 'inquiries', 'calls', 'form_fills']);
  const sessionsIdx = findColumnIndex(headers, ['sessions', 'visits']);
  const usersIdx = findColumnIndex(headers, ['users', 'visitors']);
  const pageviewsIdx = findColumnIndex(headers, ['pageviews', 'page_views']);

  const buckets = new Map<string, NormalizedMetricRow>();

  for (let i = 1; i < params.matrix.length; i++) {
    const line = params.matrix[i];
    const date = parseFlexibleDate(line[dateIdx] || '');
    if (!date) continue;
    if (date < params.dateFrom || date > params.dateTo) continue;

    const channel = (channelIdx >= 0 ? line[channelIdx] : '')?.trim() || params.defaultChannel || 'Offline Media';
    const campaign =
      (campaignIdx >= 0 ? line[campaignIdx] : '')?.trim() || `${channel} Campaign`;
    const campaignId =
      (campaignIdIdx >= 0 ? line[campaignIdIdx] : '')?.trim() || stableId('sheet_cmp_', `${channel}:${campaign}`);
    const adgroupName = (adgroupIdx >= 0 ? line[adgroupIdx] : '')?.trim() || '';
    const adgroupId = adgroupName ? stableId('sheet_ag_', `${campaignId}:${adgroupName}`) : '';
    const adName = (adIdx >= 0 ? line[adIdx] : '')?.trim() || '';
    const adId = adName ? stableId('sheet_ad_', `${campaignId}:${adgroupName}:${adName}`) : '';
    const currency = ((currencyIdx >= 0 ? line[currencyIdx] : '')?.trim() || params.defaultCurrency || 'USD').toUpperCase();

    const spend = Number(parseNumericCell(spendIdx >= 0 ? line[spendIdx] : undefined).toFixed(2));
    const impressions = Math.round(parseNumericCell(impressionsIdx >= 0 ? line[impressionsIdx] : undefined));
    const reach = Math.round(parseNumericCell(reachIdx >= 0 ? line[reachIdx] : undefined));
    const clicks = Math.round(parseNumericCell(clicksIdx >= 0 ? line[clicksIdx] : undefined));
    const conversions = Number(parseNumericCell(conversionsIdx >= 0 ? line[conversionsIdx] : undefined).toFixed(4));
    const revenue = Number(parseNumericCell(revenueIdx >= 0 ? line[revenueIdx] : undefined).toFixed(2));
    const leads = Math.round(parseNumericCell(leadsIdx >= 0 ? line[leadsIdx] : undefined));
    const sessions = Math.round(parseNumericCell(sessionsIdx >= 0 ? line[sessionsIdx] : undefined));
    const users = Math.round(parseNumericCell(usersIdx >= 0 ? line[usersIdx] : undefined));
    const pageviews = Math.round(parseNumericCell(pageviewsIdx >= 0 ? line[pageviewsIdx] : undefined));

    if (
      spend === 0 &&
      impressions === 0 &&
      reach === 0 &&
      clicks === 0 &&
      conversions === 0 &&
      revenue === 0 &&
      leads === 0 &&
      sessions === 0 &&
      users === 0 &&
      pageviews === 0
    ) {
      continue;
    }

    const bucketKey = `${date}|${campaignId}|${adgroupId}|${adId}|${channel}`;
    const existing = buckets.get(bucketKey);
    if (existing) {
      existing.spend = Number((existing.spend + spend).toFixed(2));
      existing.impressions += impressions;
      existing.reach = (existing.reach || 0) + reach;
      existing.clicks += clicks;
      existing.conversions = Number((existing.conversions + conversions).toFixed(4));
      existing.revenue = Number((existing.revenue + revenue).toFixed(2));
      existing.leads += leads;
      existing.sessions += sessions;
      existing.users += users;
      existing.pageviews += pageviews;
    } else {
      buckets.set(bucketKey, {
        source: 'google_sheets_source',
        connectionId: params.connectionId,
        accountId: params.accountId,
        accountName: params.accountName,
        date,
        campaignId,
        campaign,
        adgroupId,
        adgroupName,
        adId,
        adName,
        channel,
        currency,
        impressions,
        reach,
        clicks,
        linkClicks: clicks,
        spend,
        conversions,
        revenue,
        sessions,
        users,
        pageviews,
        leads,
      });
    }
  }

  return Array.from(buckets.values());
}

async function resolveGoogleSheetsAccessToken(
  credentials: Record<string, unknown>,
  config: AppConfig,
  hooks: TokenRefreshHooks = {}
): Promise<{ accessToken: string; updatedCredentials?: Record<string, unknown>; usingSharedServiceAccount?: boolean }> {
  if (credentials.serviceAccountJson) {
    const saAuth = await getGoogleServiceAccountAccessToken(credentials.serviceAccountJson, GOOGLE_SHEETS_SCOPES);
    return { accessToken: saAuth.accessToken };
  }

  const hasPerConnectionOAuth = Boolean(
    String(credentials.refreshToken || '').trim() || String(credentials.accessToken || '').trim()
  );

  if (!hasPerConnectionOAuth && config.googleSheetsServiceAccountJson) {
    const saAuth = await getGoogleServiceAccountAccessToken(config.googleSheetsServiceAccountJson, [
      'https://www.googleapis.com/auth/spreadsheets.readonly',
    ]);
    return { accessToken: saAuth.accessToken, usingSharedServiceAccount: true };
  }

  return runLockedTokenRefresh(credentials, hooks, async (latestCreds) => {
    const refreshToken = String(latestCreds.refreshToken || '').trim();
    const accessToken = String(latestCreds.accessToken || '').trim();
    const expiresAt = Number(latestCreds.expiresAt || 0);

    if (
      refreshToken &&
      config.oauth.google.clientId &&
      config.oauth.google.clientSecret &&
      (!accessToken || (expiresAt > 0 && Date.now() > expiresAt - 5 * 60 * 1000))
    ) {
      const freshToken = await refreshGoogleOAuthToken({
        clientId: config.oauth.google.clientId,
        clientSecret: config.oauth.google.clientSecret,
        refreshToken,
      });
      return {
        accessToken: freshToken,
        updatedCredentials: {
          ...latestCreds,
          accessToken: freshToken,
          expiresAt: Date.now() + 55 * 60 * 1000,
        },
      };
    }

    if (!accessToken) {
      throw new Error(
        config.googleSheetsServiceAccountEmail
          ? `Share your Google Sheet (Viewer access) with ${config.googleSheetsServiceAccountEmail}, or paste CSV data directly.`
          : 'Google Sheets source requires a Service Account JSON, Google OAuth, or pasted CSV data.'
      );
    }
    return { accessToken };
  });
}

async function listAccessibleSpreadsheets(accessToken: string): Promise<DiscoveredAccount[]> {
  const params = new URLSearchParams({
    q: "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false",
    fields: 'files(id,name,modifiedTime)',
    orderBy: 'modifiedTime desc',
    pageSize: '50',
    includeItemsFromAllDrives: 'true',
    supportsAllDrives: 'true',
  });
  const res = await fetchJsonWithRetry<{
    files?: Array<{ id?: string; name?: string; modifiedTime?: string }>;
  }>(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return (res.files || [])
    .filter((f) => Boolean(f.id))
    .map((f) => ({
      id: String(f.id),
      name: f.name || `Spreadsheet ${f.id}`,
      currency: 'USD',
      extra: f.modifiedTime ? `Updated ${String(f.modifiedTime).slice(0, 10)}` : undefined,
    }));
}

export const googleSheetsSourceConnector: ConnectorAdapter = {
  id: 'google_sheets_source',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientId = config.oauth.google.clientId;
    if (!clientId) throw new Error('GOOGLE_CLIENT_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      access_type: 'offline',
      prompt: 'consent',
      scope: GOOGLE_SHEETS_SCOPES.join(' '),
      state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  },

  async exchangeOAuthCode({ config, code, redirectUri }) {
    const { clientId, clientSecret } = config.oauth.google;
    if (!clientId || !clientSecret) {
      throw new Error('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set.');
    }

    const body = new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    });

    const tokenRes = await fetchJsonWithRetry<{
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
    }>('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    let spreadsheetId: string | null = null;
    let spreadsheetName: string | null = null;
    try {
      const sheets = await listAccessibleSpreadsheets(tokenRes.access_token);
      if (sheets[0]) {
        spreadsheetId = sheets[0].id;
        spreadsheetName = sheets[0].name;
      }
    } catch {
      // User can pick spreadsheet in Configure modal
    }

    return {
      name: spreadsheetName ? `Google Sheets — ${spreadsheetName}` : 'Google Sheets / Offline Media',
      accountId: spreadsheetId,
      accountName: spreadsheetName,
      currency: 'USD',
      credentials: {
        accessToken: tokenRes.access_token,
        refreshToken: tokenRes.refresh_token || '',
        expiresAt: tokenRes.expires_in ? Date.now() + tokenRes.expires_in * 1000 : null,
        spreadsheetId: spreadsheetId || '',
      },
    };
  },

  async discoverAccounts({ connection, config, onCredentialsUpdated, withTokenRefreshLock }) {
    if (connection.authMode === 'demo') return [];
    if (connection.credentials.csvData && !connection.credentials.accessToken && !connection.credentials.refreshToken && !connection.credentials.serviceAccountJson) {
      return [
        {
          id: connection.accountId || 'csv_upload',
          name: connection.accountName || connection.name || 'Custom CSV Media Feed',
          currency: connection.currency || 'USD',
        },
      ];
    }
    const { accessToken, usingSharedServiceAccount } = await resolveGoogleSheetsAccessToken(
      connection.credentials,
      config,
      {
        onCredentialsUpdated,
        withTokenRefreshLock,
      }
    );
    // Never enumerate shared service account Drive files across workspaces; users paste their own Sheet URL/ID
    if (usingSharedServiceAccount) return [];
    return listAccessibleSpreadsheets(accessToken);
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo, onCredentialsUpdated, withTokenRefreshLock }) {
    if (connection.authMode === 'demo') {
      return {
        rows: generateDemoMetrics(connection, dateFrom, dateTo),
        replacesDateRange: true,
      };
    }

    const defaultChannel = String(connection.credentials.defaultChannel || 'Offline Media').trim() || 'Offline Media';
    const defaultCurrency = (connection.currency || 'USD').toUpperCase();

    // Mode 1: Direct pasted CSV data (no Google auth required)
    const rawCsv = String(connection.credentials.csvData || '').trim();
    if (rawCsv && !String(connection.credentials.spreadsheetId || connection.accountId || '').trim()) {
      const matrix = parseCsvMatrix(rawCsv);
      const accountId = connection.accountId || stableId('csv_', connection.name || connection.id);
      const accountName = connection.accountName || connection.name || 'Custom CSV Media';
      return {
        rows: mapMatrixToMetricRows({
          matrix,
          connectionId: connection.id,
          accountId,
          accountName,
          defaultChannel,
          defaultCurrency,
          dateFrom,
          dateTo,
        }),
        replacesDateRange: true,
      };
    }

    // Mode 2: Google Sheets API v4 (OAuth or Service Account)
    const spreadsheetId = extractSpreadsheetId(
      String(connection.credentials.spreadsheetId || connection.accountId || '')
    );
    if (!spreadsheetId) {
      throw new Error(
        'Google Sheets source requires a Spreadsheet ID / URL (or paste CSV data in the CSV field).'
      );
    }

    const { accessToken, updatedCredentials } = await resolveGoogleSheetsAccessToken(
      connection.credentials,
      config,
      { onCredentialsUpdated, withTokenRefreshLock }
    );

    const meta = await fetchJsonWithRetry<{
      properties?: { title?: string };
      sheets?: Array<{ properties?: { title?: string } }>;
    }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=properties.title,sheets.properties.title`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );

    const configuredRange = String(
      connection.credentials.sheetRange || connection.credentials.sheetName || ''
    ).trim();
    const firstTab = meta.sheets?.[0]?.properties?.title || 'Sheet1';
    const rawRange = configuredRange
      ? configuredRange.includes('!')
        ? configuredRange
        : `'${configuredRange.replace(/'/g, "''")}'!A1:Z50000`
      : `'${firstTab.replace(/'/g, "''")}'!A1:Z50000`;
    const range = encodeURIComponent(rawRange);

    const valRes = await fetchJsonWithRetry<{ values?: unknown[][] }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${range}?valueRenderOption=FORMATTED_VALUE`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );

    const matrix: string[][] = (valRes.values || []).map((row) =>
      Array.isArray(row) ? row.map((cell) => (cell === null || cell === undefined ? '' : String(cell).trim())) : []
    );

    const accountName = connection.accountName || meta.properties?.title || `Spreadsheet ${spreadsheetId}`;

    return {
      rows: mapMatrixToMetricRows({
        matrix,
        connectionId: connection.id,
        accountId: spreadsheetId,
        accountName,
        defaultChannel,
        defaultCurrency,
        dateFrom,
        dateTo,
      }),
      replacesDateRange: true,
      updatedCredentials,
    };
  },
};
