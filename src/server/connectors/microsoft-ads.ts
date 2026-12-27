import zlib from 'node:zlib';
import type { NormalizedBreakdownRow, NormalizedMetricRow } from '../../shared/types.js';
import {
  type ConnectorAdapter,
  fetchJsonWithRetry,
  generateDemoBreakdowns,
  generateDemoMetrics,
  runLockedTokenRefresh,
  type TokenRefreshHooks,
} from './base.js';

const MS_AUTH_URL = 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize';
const MS_TOKEN_URL = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
const MS_SCOPE = 'https://ads.microsoft.com/msads.manage offline_access';
const CUSTOMER_MGMT_API = 'https://clientcenter.api.bingads.microsoft.com/CustomerManagement/v13';
const REPORTING_API = 'https://reporting.api.bingads.microsoft.com/Reporting/v13';

async function refreshMicrosoftToken(params: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}): Promise<{ accessToken: string; refreshToken?: string; expiresIn?: number }> {
  const body = new URLSearchParams({
    client_id: params.clientId,
    client_secret: params.clientSecret,
    refresh_token: params.refreshToken,
    grant_type: 'refresh_token',
    scope: MS_SCOPE,
  });

  const tokenRes = await fetchJsonWithRetry<{ access_token: string; refresh_token?: string; expires_in?: number }>(
    MS_TOKEN_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    }
  );
  return {
    accessToken: tokenRes.access_token,
    refreshToken: tokenRes.refresh_token,
    expiresIn: tokenRes.expires_in,
  };
}

async function resolveMicrosoftAccessToken(
  connectionCredentials: Record<string, unknown>,
  clientId: string | undefined,
  clientSecret: string | undefined,
  hooks: TokenRefreshHooks
): Promise<{ accessToken: string; updatedCredentials?: Record<string, unknown> }> {
  return runLockedTokenRefresh(connectionCredentials, hooks, async (latestCreds) => {
    const currentAccess = String(latestCreds.accessToken || '');
    const refreshToken = String(latestCreds.refreshToken || '');
    const expiresAt = Number(latestCreds.expiresAt || 0);
    if (currentAccess && expiresAt > Date.now() + 5 * 60 * 1000) {
      return { accessToken: currentAccess };
    }
    if (refreshToken && clientId && clientSecret) {
      const refreshed = await refreshMicrosoftToken({ clientId, clientSecret, refreshToken });
      const updatedCredentials = {
        ...latestCreds,
        accessToken: refreshed.accessToken,
        refreshToken: refreshed.refreshToken || refreshToken,
        expiresAt: refreshed.expiresIn ? Date.now() + refreshed.expiresIn * 1000 : Date.now() + 50 * 60 * 1000,
      };
      return { accessToken: refreshed.accessToken, updatedCredentials };
    }
    return { accessToken: currentAccess };
  });
}

function buildBingHeaders(params: {
  accessToken: string;
  developerToken: string;
  customerId?: string;
  accountId?: string;
}): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${params.accessToken}`,
    DeveloperToken: params.developerToken,
    'Content-Type': 'application/json',
  };
  if (params.customerId) headers.CustomerId = params.customerId;
  if (params.accountId) headers.CustomerAccountId = params.accountId;
  return headers;
}

/**
 * Extracts the first CSV text entry from a standard ZIP buffer using Node's built-in zlib
 * (reads Central Directory EOCD so entries written with data descriptors work reliably).
 */
function extractFirstCsvFromZip(buf: Buffer): string {
  // Check PKZip magic bytes
  if (buf.length < 22 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
    return buf.toString('utf8');
  }

  // Locate End of Central Directory (0x06054b50) from end of buffer
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    return buf.toString('utf8');
  }

  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);

  let cursor = cdOffset;
  for (let entryIdx = 0; entryIdx < totalEntries && cursor + 46 <= buf.length; entryIdx++) {
    if (buf.readUInt32LE(cursor) !== 0x02014b50) break;
    const compressionMethod = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const fileNameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);
    const fileName = buf.subarray(cursor + 46, cursor + 46 + fileNameLen).toString('utf8');

    cursor += 46 + fileNameLen + extraLen + commentLen;

    if (fileName.endsWith('/')) continue;

    if (localHeaderOffset + 30 > buf.length) continue;
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataSlice = buf.subarray(dataStart, dataStart + compressedSize);

    if (compressionMethod === 0) {
      return dataSlice.toString('utf8');
    }
    if (compressionMethod === 8) {
      return zlib.inflateRawSync(dataSlice).toString('utf8');
    }
  }

  throw new Error('Microsoft Ads report ZIP archive contained no readable CSV file.');
}

function parseCsvRows(csvText: string): Array<Record<string, string>> {
  const cleaned = csvText.replace(/^\uFEFF/, '').trim();
  if (!cleaned) return [];

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && cleaned[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((c) => c.trim() !== '')) rows.push(row);

  // Skip any metadata preamble lines until we find the TimePeriod header
  const headerIndex = rows.findIndex((r) => r.some((cell) => cell.trim() === 'TimePeriod'));
  if (headerIndex === -1 || headerIndex >= rows.length - 1) return [];

  const headers = rows[headerIndex].map((h) => h.trim());
  const records: Array<Record<string, string>> = [];
  for (let i = headerIndex + 1; i < rows.length; i++) {
    const line = rows[i];
    if (line.length < 2) continue;
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => {
      rec[h] = (line[idx] || '').trim();
    });
    if (rec.TimePeriod && /^\d{4}-\d{2}-\d{2}/.test(rec.TimePeriod)) {
      records.push(rec);
    }
  }
  return records;
}

function parseDateParts(iso: string): { Year: number; Month: number; Day: number } {
  const [y, m, d] = iso.split('-').map((n) => Number(n));
  return { Year: y, Month: m, Day: d };
}

function parseNumeric(val: string | undefined): number {
  if (!val) return 0;
  const cleaned = val.replace(/[$,%\s,]/g, '');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : 0;
}

async function runMicrosoftReport(params: {
  headers: Record<string, string>;
  accountId: string;
  reportType:
    | 'CampaignPerformanceReportRequest'
    | 'GeographicPerformanceReportRequest'
    | 'SearchQueryPerformanceReportRequest';
  columns: string[];
  dateFrom: string;
  dateTo: string;
}): Promise<Array<Record<string, string>>> {
  const submitRes = await fetchJsonWithRetry<{ ReportRequestId?: string }>(
    `${REPORTING_API}/GenerateReport/Submit`,
    {
      method: 'POST',
      headers: params.headers,
      body: JSON.stringify({
        ReportRequest: {
          Type: params.reportType,
          Format: 'Csv',
          FormatVersion: '2.0',
          ReturnOnlyCompleteData: false,
          ExcludeColumnHeaders: false,
          ExcludeReportHeader: true,
          ExcludeReportFooter: true,
          ReportName: `UNO_${params.reportType}_${Date.now()}`,
          Aggregation: 'Daily',
          Columns: params.columns,
          Scope: {
            AccountIds: [Number(params.accountId)],
          },
          Time: {
            CustomDateRangeStart: parseDateParts(params.dateFrom),
            CustomDateRangeEnd: parseDateParts(params.dateTo),
          },
        },
      }),
    }
  );

  const reportRequestId = submitRes.ReportRequestId;
  if (!reportRequestId) {
    throw new Error(`Microsoft Ads did not return a ReportRequestId for ${params.reportType}.`);
  }

  let downloadUrl: string | null = null;
  for (let attempt = 0; attempt < 24; attempt++) {
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, 2500));
    }
    const pollRes = await fetchJsonWithRetry<{
      ReportRequestStatus?: { Status?: string; ReportDownloadUrl?: string | null };
    }>(`${REPORTING_API}/GenerateReport/Poll`, {
      method: 'POST',
      headers: params.headers,
      body: JSON.stringify({ ReportRequestId: reportRequestId }),
    });

    const status = pollRes.ReportRequestStatus?.Status;
    if (status === 'Success') {
      downloadUrl = pollRes.ReportRequestStatus?.ReportDownloadUrl || null;
      break;
    }
    if (status === 'Error') {
      throw new Error(`Microsoft Ads report ${params.reportType} failed during generation.`);
    }
  }

  // When a date range has zero data, Microsoft returns Success with a null/empty ReportDownloadUrl
  if (!downloadUrl) return [];

  const fileRes = await fetch(downloadUrl, { signal: AbortSignal.timeout(45_000) });
  if (!fileRes.ok) {
    throw new Error(`Microsoft Ads report download failed (HTTP ${fileRes.status}).`);
  }
  const buffer = Buffer.from(await fileRes.arrayBuffer());
  const csvText = extractFirstCsvFromZip(buffer);
  return parseCsvRows(csvText);
}

export const microsoftAdsConnector: ConnectorAdapter = {
  id: 'microsoft_ads',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientId = config.oauth.microsoftAds.clientId;
    if (!clientId) throw new Error('MICROSOFT_ADS_CLIENT_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: MS_SCOPE,
      prompt: 'select_account',
      state,
    });
    return `${MS_AUTH_URL}?${params.toString()}`;
  },

  async exchangeOAuthCode({ config, code, redirectUri }) {
    const { clientId, clientSecret, developerToken } = config.oauth.microsoftAds;
    if (!clientId || !clientSecret) {
      throw new Error('MICROSOFT_ADS_CLIENT_ID and MICROSOFT_ADS_CLIENT_SECRET must be set.');
    }

    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code,
      grant_type: 'authorization_code',
      scope: MS_SCOPE,
    });

    const tokenRes = await fetchJsonWithRetry<{ access_token: string; refresh_token?: string }>(MS_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    let customerId: string | null = null;
    let accountId: string | null = null;
    let accountName: string | null = null;

    if (developerToken) {
      try {
        const headers = buildBingHeaders({ accessToken: tokenRes.access_token, developerToken });
        const userRes = await fetchJsonWithRetry<{ User?: { CustomerId?: number | string } }>(
          `${CUSTOMER_MGMT_API}/User/Query`,
          { method: 'POST', headers, body: JSON.stringify({ UserId: null }) }
        );
        if (userRes.User?.CustomerId) {
          customerId = String(userRes.User.CustomerId);
          const accRes = await fetchJsonWithRetry<{
            AccountsInfo?: Array<{ Id?: number | string; Name?: string }>;
          }>(`${CUSTOMER_MGMT_API}/AccountsInfo/Query`, {
            method: 'POST',
            headers: buildBingHeaders({
              accessToken: tokenRes.access_token,
              developerToken,
              customerId,
            }),
            body: JSON.stringify({ CustomerId: Number(customerId), OnlyParentAccounts: false }),
          });
          const primary = accRes.AccountsInfo?.[0];
          if (primary?.Id) {
            accountId = String(primary.Id);
            accountName = primary.Name || `Bing Account ${accountId}`;
          }
        }
      } catch (err) {
        console.warn('[microsoft_ads] Account auto-discovery skipped:', err instanceof Error ? err.message : String(err));
      }
    }

    return {
      name: accountName ? `Microsoft Ads — ${accountName}` : 'Microsoft Ads Account',
      accountId,
      accountName,
      currency: 'USD',
      credentials: {
        accessToken: tokenRes.access_token,
        refreshToken: tokenRes.refresh_token || '',
        customerId: customerId || '',
        accountId: accountId || '',
      },
    };
  },

  async discoverAccounts({ connection, config, onCredentialsUpdated, withTokenRefreshLock }) {
    if (connection.authMode === 'demo') return [];
    const developerToken = String(
      connection.credentials.developerToken || config.oauth.microsoftAds.developerToken || ''
    ).trim();
    if (!developerToken) {
      throw new Error('MICROSOFT_ADS_DEVELOPER_TOKEN is required to discover Microsoft Ads accounts.');
    }

    const { accessToken } = await resolveMicrosoftAccessToken(
      connection.credentials,
      config.oauth.microsoftAds.clientId,
      config.oauth.microsoftAds.clientSecret,
      { onCredentialsUpdated, withTokenRefreshLock }
    );
    if (!accessToken) throw new Error('No Microsoft Ads access token available.');

    const baseHeaders = buildBingHeaders({ accessToken, developerToken });
    const userRes = await fetchJsonWithRetry<{ User?: { CustomerId?: number | string } }>(
      `${CUSTOMER_MGMT_API}/User/Query`,
      { method: 'POST', headers: baseHeaders, body: JSON.stringify({ UserId: null }) }
    );
    const customerId = String(connection.credentials.customerId || userRes.User?.CustomerId || '');
    if (!customerId) return [];

    const accRes = await fetchJsonWithRetry<{
      AccountsInfo?: Array<{ Id?: number | string; Name?: string; Number?: string; AccountLifeCycleStatus?: string }>;
    }>(`${CUSTOMER_MGMT_API}/AccountsInfo/Query`, {
      method: 'POST',
      headers: buildBingHeaders({ accessToken, developerToken, customerId }),
      body: JSON.stringify({ CustomerId: Number(customerId), OnlyParentAccounts: false }),
    });

    return (accRes.AccountsInfo || [])
      .filter((a) => a.Id)
      .map((a) => ({
        id: String(a.Id),
        name: a.Name || `Account ${a.Id}`,
        extra: [`CID ${customerId}`, a.Number, a.AccountLifeCycleStatus].filter(Boolean).join(' · '),
      }));
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo, onCredentialsUpdated, withTokenRefreshLock }) {
    if (connection.authMode === 'demo') {
      return {
        rows: generateDemoMetrics(connection, dateFrom, dateTo),
        breakdowns: connection.includeBreakdowns ? generateDemoBreakdowns(connection, dateFrom, dateTo) : [],
      };
    }

    const developerToken = String(
      connection.credentials.developerToken || config.oauth.microsoftAds.developerToken || ''
    ).trim();
    const customerId = String(connection.credentials.customerId || '').trim();
    const accountId = String(connection.credentials.accountId || connection.accountId || '').trim();

    if (!developerToken || !accountId) {
      throw new Error('Microsoft Ads requires a Developer Token and Account ID (AID).');
    }

    const { accessToken, updatedCredentials } = await resolveMicrosoftAccessToken(
      connection.credentials,
      config.oauth.microsoftAds.clientId,
      config.oauth.microsoftAds.clientSecret,
      { onCredentialsUpdated, withTokenRefreshLock }
    );
    if (!accessToken) {
      throw new Error('Microsoft Ads requires an OAuth access or refresh token.');
    }

    const headers = buildBingHeaders({
      accessToken,
      developerToken,
      customerId: customerId || undefined,
      accountId,
    });

    const records = await runMicrosoftReport({
      headers,
      accountId,
      reportType: 'CampaignPerformanceReportRequest',
      columns: [
        'TimePeriod',
        'AccountId',
        'AccountName',
        'CurrencyCode',
        'CampaignId',
        'CampaignName',
        'CampaignType',
        'Impressions',
        'Clicks',
        'Spend',
        'Conversions',
        'Revenue',
      ],
      dateFrom,
      dateTo,
    });

    const rows: NormalizedMetricRow[] = records.map((rec) => {
      const cType = rec.CampaignType || 'Search';
      return {
        source: 'microsoft_ads',
        connectionId: connection.id,
        accountId: rec.AccountId || accountId,
        accountName: connection.accountName || rec.AccountName || `Bing Ads ${accountId}`,
        date: rec.TimePeriod.slice(0, 10),
        campaignId: rec.CampaignId || '',
        campaign: rec.CampaignName || '',
        objective: cType,
        adgroupId: '',
        adgroupName: cType,
        adId: '',
        adName: '',
        channel: cType.toLowerCase().includes('audience') ? 'Display' : 'Paid Search',
        currency: rec.CurrencyCode || connection.currency || 'USD',
        impressions: Math.round(parseNumeric(rec.Impressions)),
        clicks: Math.round(parseNumeric(rec.Clicks)),
        spend: Number(parseNumeric(rec.Spend).toFixed(4)),
        conversions: Number(parseNumeric(rec.Conversions).toFixed(4)),
        revenue: Number(parseNumeric(rec.Revenue).toFixed(4)),
        sessions: 0,
        users: 0,
        pageviews: 0,
        leads: 0,
        raw: rec,
      };
    });

    const breakdowns: NormalizedBreakdownRow[] = [];
    if (connection.includeBreakdowns) {
      const accountLabel = connection.accountName || `Bing Ads ${accountId}`;
      const defaultCurrency = connection.currency || 'USD';

      // 1) Device breakdown
      try {
        const devRecords = await runMicrosoftReport({
          headers,
          accountId,
          reportType: 'CampaignPerformanceReportRequest',
          columns: [
            'TimePeriod',
            'DeviceType',
            'CampaignId',
            'CampaignName',
            'CurrencyCode',
            'Impressions',
            'Clicks',
            'Spend',
            'Conversions',
            'Revenue',
          ],
          dateFrom,
          dateTo,
        });
        for (const rec of devRecords) {
          const device = (rec.DeviceType || 'unknown').toLowerCase();
          breakdowns.push({
            source: 'microsoft_ads',
            connectionId: connection.id,
            accountId,
            accountName: accountLabel,
            date: rec.TimePeriod.slice(0, 10),
            breakdownType: 'device',
            dimension1: device,
            campaignId: rec.CampaignId || '',
            campaign: rec.CampaignName || '',
            currency: rec.CurrencyCode || defaultCurrency,
            spend: Number(parseNumeric(rec.Spend).toFixed(4)),
            impressions: Math.round(parseNumeric(rec.Impressions)),
            clicks: Math.round(parseNumeric(rec.Clicks)),
            conversions: Number(parseNumeric(rec.Conversions).toFixed(4)),
            revenue: Number(parseNumeric(rec.Revenue).toFixed(4)),
          });
        }
      } catch (err) {
        console.warn('[microsoft_ads] Device breakdown skipped:', err instanceof Error ? err.message : String(err));
      }

      // 2) Geo breakdown
      try {
        const geoRecords = await runMicrosoftReport({
          headers,
          accountId,
          reportType: 'GeographicPerformanceReportRequest',
          columns: [
            'TimePeriod',
            'Country',
            'State',
            'CampaignId',
            'CampaignName',
            'CurrencyCode',
            'Impressions',
            'Clicks',
            'Spend',
            'Conversions',
            'Revenue',
          ],
          dateFrom,
          dateTo,
        });
        for (const rec of geoRecords) {
          if (!rec.Country) continue;
          breakdowns.push({
            source: 'microsoft_ads',
            connectionId: connection.id,
            accountId,
            accountName: accountLabel,
            date: rec.TimePeriod.slice(0, 10),
            breakdownType: 'geo',
            dimension1: rec.Country,
            dimension2: rec.State || '',
            campaignId: rec.CampaignId || '',
            campaign: rec.CampaignName || '',
            currency: rec.CurrencyCode || defaultCurrency,
            spend: Number(parseNumeric(rec.Spend).toFixed(4)),
            impressions: Math.round(parseNumeric(rec.Impressions)),
            clicks: Math.round(parseNumeric(rec.Clicks)),
            conversions: Number(parseNumeric(rec.Conversions).toFixed(4)),
            revenue: Number(parseNumeric(rec.Revenue).toFixed(4)),
          });
        }
      } catch (err) {
        console.warn('[microsoft_ads] Geo breakdown skipped:', err instanceof Error ? err.message : String(err));
      }

      // 3) Search Query breakdown
      try {
        const sqRecords = await runMicrosoftReport({
          headers,
          accountId,
          reportType: 'SearchQueryPerformanceReportRequest',
          columns: [
            'TimePeriod',
            'SearchQuery',
            'CampaignId',
            'CampaignName',
            'CurrencyCode',
            'Impressions',
            'Clicks',
            'Spend',
            'Conversions',
            'Revenue',
          ],
          dateFrom,
          dateTo,
        });
        for (const rec of sqRecords) {
          if (!rec.SearchQuery) continue;
          breakdowns.push({
            source: 'microsoft_ads',
            connectionId: connection.id,
            accountId,
            accountName: accountLabel,
            date: rec.TimePeriod.slice(0, 10),
            breakdownType: 'search_term',
            dimension1: rec.SearchQuery,
            campaignId: rec.CampaignId || '',
            campaign: rec.CampaignName || '',
            currency: rec.CurrencyCode || defaultCurrency,
            spend: Number(parseNumeric(rec.Spend).toFixed(4)),
            impressions: Math.round(parseNumeric(rec.Impressions)),
            clicks: Math.round(parseNumeric(rec.Clicks)),
            conversions: Number(parseNumeric(rec.Conversions).toFixed(4)),
            revenue: Number(parseNumeric(rec.Revenue).toFixed(4)),
          });
        }
      } catch (err) {
        console.warn('[microsoft_ads] Search term breakdown skipped:', err instanceof Error ? err.message : String(err));
      }
    }

    return { rows, breakdowns, updatedCredentials };
  },
};
