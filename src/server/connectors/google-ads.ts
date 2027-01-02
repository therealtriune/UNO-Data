import type { NormalizedBreakdownRow, NormalizedBudgetRow, NormalizedMetricRow } from '../../shared/types.js';
import { refreshGoogleOAuthToken } from '../destinations/google-auth.js';
import {
  type ConnectorAdapter,
  fetchJsonWithRetry,
  generateDemoBreakdowns,
  generateDemoMetrics,
} from './base.js';

const GOOGLE_ADS_VERSION = process.env.GOOGLE_ADS_API_VERSION?.trim() || 'v26';
const GOOGLE_ADS_API = `https://googleads.googleapis.com/${GOOGLE_ADS_VERSION}`;

function buildGoogleAdsHeaders(
  accessToken: string,
  developerToken?: string,
  loginCustomerId?: string
): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };
  // Developer tokens were sunset by Google on Sep 9, 2026 (access now lives on the GCP project);
  // keep sending the header only if explicitly provided for legacy setups.
  if (developerToken?.trim()) {
    headers['developer-token'] = developerToken.trim();
  }
  if (loginCustomerId?.trim()) {
    headers['login-customer-id'] = loginCustomerId.replace(/-/g, '').trim();
  }
  return headers;
}

export const googleAdsConnector: ConnectorAdapter = {
  id: 'google_ads',

  getOAuthUrl({ config, state, redirectUri }) {
    const clientId = config.oauth.google.clientId;
    if (!clientId) throw new Error('GOOGLE_CLIENT_ID is not configured in environment variables.');
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/adwords',
      access_type: 'offline',
      prompt: 'select_account consent',
      state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  },

  async exchangeOAuthCode({ config, code, redirectUri }) {
    const { clientId, clientSecret, developerToken } = config.oauth.google;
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

    const tokenRes = await fetchJsonWithRetry<{ access_token: string; refresh_token?: string }>(
      'https://oauth2.googleapis.com/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      }
    );

    let customerId: string | null = null;
    let customerName: string | null = null;
    let loginCustomerId: string | null = null;
    let currency = 'USD';

    try {
      const listRes = await fetchJsonWithRetry<{ resourceNames?: string[] }>(
        `${GOOGLE_ADS_API}/customers:listAccessibleCustomers`,
        { headers: buildGoogleAdsHeaders(tokenRes.access_token, developerToken) }
      );
      const rootIds = (listRes.resourceNames || []).map((rn) => rn.replace('customers/', '')).filter(Boolean);

      // Prefer the first non-manager (client) enabled account so initial sync pulls real campaign metrics
      // instead of failing with REQUESTED_METRICS_FOR_MANAGER on an agency MCC account.
      for (const rootId of rootIds.slice(0, 10)) {
        try {
          const chunks = await fetchJsonWithRetry<Array<{ results?: Array<Record<string, unknown>> }>>(
            `${GOOGLE_ADS_API}/customers/${rootId}/googleAds:searchStream`,
            {
              method: 'POST',
              headers: buildGoogleAdsHeaders(tokenRes.access_token, developerToken, rootId),
              body: JSON.stringify({
                query: `SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code, customer_client.manager, customer_client.status FROM customer_client WHERE customer_client.status = 'ENABLED'`,
              }),
            }
          );

          for (const chunk of Array.isArray(chunks) ? chunks : []) {
            for (const entry of chunk.results || []) {
              const cc = (entry.customerClient || {}) as Record<string, unknown>;
              const id = String(cc.id || '');
              if (!id || Boolean(cc.manager)) continue;
              customerId = id;
              customerName = String(cc.descriptiveName || `Google Ads ${id}`);
              currency = cc.currencyCode ? String(cc.currencyCode) : 'USD';
              if (id !== rootId) {
                loginCustomerId = rootId;
              }
              break;
            }
            if (customerId) break;
          }
          if (customerId) break;
        } catch {
          // Continue checking remaining accessible customers
        }
      }

      if (!customerId && rootIds[0]) {
        customerId = rootIds[0];
      }
    } catch {
      // User can pick customerId via Configure modal
    }

    return {
      name: customerName ? `Google Ads — ${customerName}` : customerId ? `Google Ads — ${customerId}` : 'Google Ads Account',
      accountId: customerId,
      accountName: customerName || (customerId ? `Customer ${customerId}` : 'Google Ads'),
      currency,
      credentials: {
        refreshToken: tokenRes.refresh_token || '',
        accessToken: tokenRes.access_token,
        customerId: customerId || '',
        ...(loginCustomerId ? { loginCustomerId } : {}),
      },
    };
  },

  async discoverAccounts({ connection, config }) {
    if (connection.authMode === 'demo') return [];
    const developerToken = String(connection.credentials.developerToken || config.oauth.google.developerToken || '');

    let accessToken = String(connection.credentials.accessToken || '');
    if (connection.credentials.refreshToken && config.oauth.google.clientId && config.oauth.google.clientSecret) {
      accessToken = await refreshGoogleOAuthToken({
        clientId: config.oauth.google.clientId,
        clientSecret: config.oauth.google.clientSecret,
        refreshToken: String(connection.credentials.refreshToken),
      });
    }
    if (!accessToken) throw new Error('No Google access token available.');

    const listRes = await fetchJsonWithRetry<{ resourceNames?: string[] }>(
      `${GOOGLE_ADS_API}/customers:listAccessibleCustomers`,
      { headers: buildGoogleAdsHeaders(accessToken, developerToken) }
    );

    const rootIds = (listRes.resourceNames || []).map((rn) => rn.replace('customers/', '')).filter(Boolean);
    const seen = new Map<
      string,
      { id: string; name: string; currency?: string; extra?: string; loginCustomerId?: string; isManager?: boolean }
    >();

    // Inspect each accessible customer (and any MCC child accounts) for human-readable names & currency
    for (const rootId of rootIds.slice(0, 25)) {
      try {
        const chunks = await fetchJsonWithRetry<Array<{ results?: Array<Record<string, unknown>> }>>(
          `${GOOGLE_ADS_API}/customers/${rootId}/googleAds:searchStream`,
          {
            method: 'POST',
            headers: buildGoogleAdsHeaders(accessToken, developerToken, rootId),
            body: JSON.stringify({
              query: `SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code, customer_client.manager, customer_client.status FROM customer_client WHERE customer_client.status = 'ENABLED'`,
            }),
          }
        );

        for (const chunk of Array.isArray(chunks) ? chunks : []) {
          for (const entry of chunk.results || []) {
            const cc = (entry.customerClient || {}) as Record<string, unknown>;
            const id = String(cc.id || '');
            if (!id) continue;
            const isMgr = Boolean(cc.manager);
            if (isMgr) continue; // Manager (MCC) accounts cannot be queried for campaign metrics directly
            const name = String(cc.descriptiveName || `Google Ads ${id}`);
            const currency = cc.currencyCode ? String(cc.currencyCode) : undefined;
            const mccId = id !== rootId ? rootId : undefined;
            const extraParts = [currency, mccId ? `MCC ${mccId}` : 'Direct'].filter(Boolean);
            if (!seen.has(id) || (mccId && !seen.get(id)?.loginCustomerId)) {
              seen.set(id, {
                id,
                name,
                currency,
                extra: extraParts.join(' · '),
                loginCustomerId: mccId,
                isManager: false,
              });
            }
          }
        }
      } catch {
        if (!seen.has(rootId)) {
          seen.set(rootId, { id: rootId, name: `Google Ads Customer ${rootId}` });
        }
      }
    }

    return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name));
  },

  async fetchMetrics({ connection, config, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return {
        rows: generateDemoMetrics(connection, dateFrom, dateTo),
        breakdowns: connection.includeBreakdowns ? generateDemoBreakdowns(connection, dateFrom, dateTo) : [],
      };
    }

    const customerId = String(connection.credentials.customerId || connection.accountId || '').replace(/-/g, '');
    const developerToken = String(connection.credentials.developerToken || config.oauth.google.developerToken || '');
    const loginCustomerId = String(connection.credentials.loginCustomerId || '').replace(/-/g, '');
    const refreshToken = String(connection.credentials.refreshToken || '');

    if (!customerId) {
      throw new Error('Google Ads requires a 10-digit Customer ID. Open Configure to select an account.');
    }

    let accessToken = String(connection.credentials.accessToken || '');
    if (refreshToken && config.oauth.google.clientId && config.oauth.google.clientSecret) {
      accessToken = await refreshGoogleOAuthToken({
        clientId: config.oauth.google.clientId,
        clientSecret: config.oauth.google.clientSecret,
        refreshToken,
      });
    }

    if (!accessToken) {
      throw new Error('Google Ads requires an OAuth access or refresh token.');
    }

    // Query at campaign level so Search, Performance Max (PMax), Display, Shopping, and YouTube campaigns are all included
    const gaql = `
      SELECT
        segments.date,
        customer.id,
        customer.descriptive_name,
        customer.currency_code,
        campaign.id,
        campaign.name,
        campaign.advertising_channel_type,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value,
        metrics.interactions
      FROM campaign
      WHERE segments.date BETWEEN '${dateFrom}' AND '${dateTo}'
        AND metrics.impressions > 0
    `.trim();

    const headers = buildGoogleAdsHeaders(accessToken, developerToken, loginCustomerId || undefined);

    let chunks: Array<{ results?: Array<Record<string, unknown>> }>;
    try {
      chunks = await fetchJsonWithRetry<Array<{ results?: Array<Record<string, unknown>> }>>(
        `${GOOGLE_ADS_API}/customers/${customerId}/googleAds:searchStream`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ query: gaql }),
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('REQUESTED_METRICS_FOR_MANAGER')) {
        throw new Error(
          `Customer ${customerId} is a Manager (MCC) account. Click Configure and select a client ad account underneath it.`
        );
      }
      if (msg.includes('CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION') || msg.includes('DEVELOPER_TOKEN_NOT_APPROVED')) {
        throw new Error(
          `Google Cloud project only has Test Access for Google Ads API. Enable Basic Access in Google Cloud Console → Google Ads API Overview.`
        );
      }
      // Try to extract inner Google Ads error detail message if present
      const innerMatch = msg.match(/"message"\s*:\s*"([^"]+)"/g);
      if (innerMatch && innerMatch.length > 1) {
        const lastMsg = innerMatch[innerMatch.length - 1].replace(/^"message"\s*:\s*"|"$/g, '');
        throw new Error(`Google Ads API: ${lastMsg}`);
      }
      throw err;
    }

    const CHANNEL_MAP: Record<string, string> = {
      SEARCH: 'Paid Search',
      PERFORMANCE_MAX: 'Performance Max',
      VIDEO: 'YouTube Ads',
      DISPLAY: 'Display',
      SHOPPING: 'Shopping',
      DEMAND_GEN: 'Demand Gen',
    };

    const rows: NormalizedMetricRow[] = [];
    for (const chunk of Array.isArray(chunks) ? chunks : []) {
      for (const entry of chunk.results || []) {
        const segments = (entry.segments || {}) as Record<string, unknown>;
        const customer = (entry.customer || {}) as Record<string, unknown>;
        const campaign = (entry.campaign || {}) as Record<string, unknown>;
        const metrics = (entry.metrics || {}) as Record<string, unknown>;
        const channelType = String(campaign.advertisingChannelType || '');

        rows.push({
          source: 'google_ads',
          connectionId: connection.id,
          accountId: String(customer.id || customerId),
          accountName: String(connection.accountName || customer.descriptiveName || customerId),
          date: String(segments.date),
          campaignId: String(campaign.id || ''),
          campaign: String(campaign.name || ''),
          objective: channelType,
          adgroupId: '',
          adgroupName: channelType || 'Campaign',
          adId: '',
          adName: '',
          channel: CHANNEL_MAP[channelType] || 'Paid Search',
          currency: String(customer.currencyCode || connection.currency || 'USD'),
          impressions: Number(metrics.impressions || 0),
          clicks: Number(metrics.clicks || 0),
          engagements: Number(metrics.interactions || 0),
          videoViews: Number(metrics.videoViews || 0),
          spend: Number((Number(metrics.costMicros || 0) / 1_000_000).toFixed(4)),
          conversions: Number(metrics.conversions || 0),
          revenue: Number(metrics.conversionsValue || 0),
          sessions: 0,
          users: 0,
          pageviews: 0,
          leads: 0,
          raw: entry,
        });
      }
    }

    const breakdowns: NormalizedBreakdownRow[] = [];
    if (connection.includeBreakdowns) {
      const accountLabel = connection.accountName || customerId;
      const defaultCurrency = connection.currency || 'USD';
      const COUNTRY_CRITERION_ISO: Record<string, string> = {
        '2840': 'US',
        '2124': 'CA',
        '2826': 'GB',
        '2036': 'AU',
        '2484': 'MX',
        '2276': 'DE',
        '2250': 'FR',
        '2392': 'JP',
        '2076': 'BR',
        '2356': 'IN',
        '2528': 'NL',
        '2724': 'ES',
        '2380': 'IT',
      };

      const runGaql = async (query: string): Promise<Array<Record<string, unknown>>> => {
        const resChunks = await fetchJsonWithRetry<Array<{ results?: Array<Record<string, unknown>> }>>(
          `${GOOGLE_ADS_API}/customers/${customerId}/googleAds:searchStream`,
          { method: 'POST', headers, body: JSON.stringify({ query }) }
        );
        const flat: Array<Record<string, unknown>> = [];
        for (const c of Array.isArray(resChunks) ? resChunks : []) {
          for (const entry of c.results || []) flat.push(entry);
        }
        return flat;
      };

      // 1) Device breakdown
      try {
        const devEntries = await runGaql(`
          SELECT segments.date, segments.device, customer.id, customer.descriptive_name, customer.currency_code,
                 campaign.id, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros,
                 metrics.conversions, metrics.conversions_value
          FROM campaign
          WHERE segments.date BETWEEN '${dateFrom}' AND '${dateTo}' AND metrics.impressions > 0
        `.trim());
        for (const entry of devEntries) {
          const segments = (entry.segments || {}) as Record<string, unknown>;
          const customer = (entry.customer || {}) as Record<string, unknown>;
          const campaign = (entry.campaign || {}) as Record<string, unknown>;
          const metrics = (entry.metrics || {}) as Record<string, unknown>;
          const device = String(segments.device || '').toLowerCase();
          if (!device) continue;
          breakdowns.push({
            source: 'google_ads',
            connectionId: connection.id,
            accountId: String(customer.id || customerId),
            accountName: String(connection.accountName || customer.descriptiveName || accountLabel),
            date: String(segments.date),
            breakdownType: 'device',
            dimension1: device,
            campaignId: String(campaign.id || ''),
            campaign: String(campaign.name || ''),
            currency: String(customer.currencyCode || defaultCurrency),
            spend: Number((Number(metrics.costMicros || 0) / 1_000_000).toFixed(4)),
            impressions: Number(metrics.impressions || 0),
            clicks: Number(metrics.clicks || 0),
            conversions: Number(metrics.conversions || 0),
            revenue: Number(metrics.conversionsValue || 0),
          });
        }
      } catch (err) {
        console.warn('[google_ads] Device breakdown skipped:', err instanceof Error ? err.message : String(err));
      }

      // 2) Geo breakdown (country criterion)
      try {
        const geoEntries = await runGaql(`
          SELECT segments.date, geographic_view.country_criterion_id, customer.id, customer.descriptive_name,
                 customer.currency_code, campaign.id, campaign.name, metrics.impressions, metrics.clicks,
                 metrics.cost_micros, metrics.conversions, metrics.conversions_value
          FROM geographic_view
          WHERE segments.date BETWEEN '${dateFrom}' AND '${dateTo}' AND metrics.impressions > 0
        `.trim());
        for (const entry of geoEntries) {
          const segments = (entry.segments || {}) as Record<string, unknown>;
          const geoView = (entry.geographicView || {}) as Record<string, unknown>;
          const customer = (entry.customer || {}) as Record<string, unknown>;
          const campaign = (entry.campaign || {}) as Record<string, unknown>;
          const metrics = (entry.metrics || {}) as Record<string, unknown>;
          const rawCountry = String(geoView.countryCriterionId || '');
          if (!rawCountry) continue;
          breakdowns.push({
            source: 'google_ads',
            connectionId: connection.id,
            accountId: String(customer.id || customerId),
            accountName: String(connection.accountName || customer.descriptiveName || accountLabel),
            date: String(segments.date),
            breakdownType: 'geo',
            dimension1: COUNTRY_CRITERION_ISO[rawCountry] || rawCountry,
            campaignId: String(campaign.id || ''),
            campaign: String(campaign.name || ''),
            currency: String(customer.currencyCode || defaultCurrency),
            spend: Number((Number(metrics.costMicros || 0) / 1_000_000).toFixed(4)),
            impressions: Number(metrics.impressions || 0),
            clicks: Number(metrics.clicks || 0),
            conversions: Number(metrics.conversions || 0),
            revenue: Number(metrics.conversionsValue || 0),
          });
        }
      } catch (err) {
        console.warn('[google_ads] Geo breakdown skipped:', err instanceof Error ? err.message : String(err));
      }

      // 3) Search Term breakdown
      try {
        const stEntries = await runGaql(`
          SELECT segments.date, search_term_view.search_term, customer.id, customer.descriptive_name,
                 customer.currency_code, campaign.id, campaign.name, metrics.impressions, metrics.clicks,
                 metrics.cost_micros, metrics.conversions, metrics.conversions_value
          FROM search_term_view
          WHERE segments.date BETWEEN '${dateFrom}' AND '${dateTo}' AND metrics.impressions > 0
        `.trim());
        for (const entry of stEntries) {
          const segments = (entry.segments || {}) as Record<string, unknown>;
          const stView = (entry.searchTermView || {}) as Record<string, unknown>;
          const customer = (entry.customer || {}) as Record<string, unknown>;
          const campaign = (entry.campaign || {}) as Record<string, unknown>;
          const metrics = (entry.metrics || {}) as Record<string, unknown>;
          const term = String(stView.searchTerm || '').trim();
          if (!term) continue;
          breakdowns.push({
            source: 'google_ads',
            connectionId: connection.id,
            accountId: String(customer.id || customerId),
            accountName: String(connection.accountName || customer.descriptiveName || accountLabel),
            date: String(segments.date),
            breakdownType: 'search_term',
            dimension1: term,
            campaignId: String(campaign.id || ''),
            campaign: String(campaign.name || ''),
            currency: String(customer.currencyCode || defaultCurrency),
            spend: Number((Number(metrics.costMicros || 0) / 1_000_000).toFixed(4)),
            impressions: Number(metrics.impressions || 0),
            clicks: Number(metrics.clicks || 0),
            conversions: Number(metrics.conversions || 0),
            revenue: Number(metrics.conversionsValue || 0),
          });
        }
      } catch (err) {
        console.warn('[google_ads] Search term breakdown skipped:', err instanceof Error ? err.message : String(err));
      }

      // 4) Call View breakdown (aggregate call quality by date, campaign, hour-of-day, and duration bucket — zero PII)
      try {
        const callEntries = await runGaql(`
          SELECT campaign.id, campaign.name, customer.id, customer.descriptive_name, customer.currency_code,
                 call_view.start_call_date_time, call_view.call_status, call_view.call_duration_seconds, call_view.type
          FROM call_view
          WHERE call_view.start_call_date_time >= '${dateFrom} 00:00:00'
            AND call_view.start_call_date_time <= '${dateTo} 23:59:59'
        `.trim());
        const callBuckets = new Map<string, NormalizedBreakdownRow>();
        for (const entry of callEntries) {
          const callView = (entry.callView || {}) as Record<string, unknown>;
          const customer = (entry.customer || {}) as Record<string, unknown>;
          const campaign = (entry.campaign || {}) as Record<string, unknown>;
          const startDt = String(callView.startCallDateTime || '').trim();
          const dtMatch = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):/.exec(startDt);
          if (!dtMatch) continue;
          const callDate = dtMatch[1];
          if (callDate < dateFrom || callDate > dateTo) continue;
          const hourTag = `call_h${dtMatch[2]}`;
          const status = String(callView.callStatus || '').toUpperCase();
          const isReceived = status === 'RECEIVED';
          const isMissed = status === 'MISSED';
          const durSec = Math.max(0, Math.round(Number(callView.callDurationSeconds || 0)));
          const durBucket =
            durSec < 30 ? 'b0' : durSec < 60 ? 'b1' : durSec < 180 ? 'b2' : durSec < 300 ? 'b3' : 'b4';
          const callType = String(callView.type || '').toUpperCase();
          const isMobile = callType === 'HIGH_END_MOBILE_SEARCH';
          const isManual = callType === 'MANUALLY_DIALED';
          const campId = String(campaign.id || '');
          const campName = String(campaign.name || '');
          const key = `${callDate}|${campId}|${hourTag}|${durBucket}`;
          let agg = callBuckets.get(key);
          if (!agg) {
            agg = {
              source: 'google_ads',
              connectionId: connection.id,
              accountId: String(customer.id || customerId),
              accountName: String(connection.accountName || customer.descriptiveName || accountLabel),
              date: callDate,
              breakdownType: 'content',
              dimension1: hourTag,
              dimension2: durBucket,
              campaignId: campId,
              campaign: campName,
              currency: String(customer.currencyCode || defaultCurrency),
              spend: 0,
              impressions: 0,
              clicks: 0,
              conversions: 0,
              revenue: 0,
              pageviews: 0,
              leads: 0,
              sessions: 0,
            };
            callBuckets.set(key, agg);
          }
          agg.impressions = (agg.impressions || 0) + 1;
          if (isReceived) {
            agg.clicks = (agg.clicks || 0) + 1;
            agg.pageviews = (agg.pageviews || 0) + durSec;
          } else if (isMissed) {
            agg.conversions = (agg.conversions || 0) + 1;
          }
          if (isMobile) agg.leads = (agg.leads || 0) + 1;
          else if (isManual) agg.sessions = (agg.sessions || 0) + 1;
        }
        for (const row of callBuckets.values()) {
          breakdowns.push(row);
        }
      } catch (err) {
        console.warn('[google_ads] Call view breakdown skipped:', err instanceof Error ? err.message : String(err));
      }
    }

    // Sync live configured campaign daily budgets (campaign_budget.amount_micros) separately
    // so paused/$0-spend campaigns are captured and permission/API quirks never break metrics sync.
    const budgets: NormalizedBudgetRow[] = [];
    try {
      const budgetGaql = `
        SELECT
          customer.id,
          customer.descriptive_name,
          customer.currency_code,
          campaign.id,
          campaign.name,
          campaign.status,
          campaign.advertising_channel_type,
          campaign_budget.amount_micros,
          campaign_budget.explicitly_shared
        FROM campaign
        WHERE campaign.status != 'REMOVED'
      `.trim();
      const budgetChunks = await fetchJsonWithRetry<Array<{ results?: Array<Record<string, unknown>> }>>(
        `${GOOGLE_ADS_API}/customers/${customerId}/googleAds:searchStream`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ query: budgetGaql }),
        }
      );
      const seenBudgetCamps = new Set<string>();
      for (const chunk of Array.isArray(budgetChunks) ? budgetChunks : []) {
        for (const entry of chunk.results || []) {
          const customer = (entry.customer || {}) as Record<string, unknown>;
          const campaign = (entry.campaign || {}) as Record<string, unknown>;
          const cb = (entry.campaignBudget || {}) as Record<string, unknown>;
          const campName = String(campaign.name || '').trim();
          if (!campName || seenBudgetCamps.has(campName)) continue;
          seenBudgetCamps.add(campName);
          const micros = Number(cb.amountMicros || 0);
          const dailyBudget = Number.isFinite(micros) && micros > 0 ? Number((micros / 1_000_000).toFixed(2)) : 0;
          const channelTypeRaw = String(campaign.advertisingChannelType || '');
          const status = String(campaign.status || '');
          budgets.push({
            source: 'google_ads',
            accountId: String(customer.id || customerId),
            accountName: String(connection.accountName || customer.descriptiveName || customerId),
            campaign: campName,
            month: '',
            platformDailyBudget: dailyBudget,
            currency: String(customer.currencyCode || connection.currency || 'USD'),
            channelType: CHANNEL_MAP[channelTypeRaw] || channelTypeRaw || 'Paid Search',
            isActive: status === 'ENABLED',
            budgetSource: 'google_ads_api',
            raw: {
              campaignId: String(campaign.id || ''),
              status,
              advertisingChannelType: channelTypeRaw,
              explicitlyShared: Boolean(cb.explicitlyShared),
            },
          });
        }
      }
    } catch (err) {
      console.warn('[google_ads] Campaign budget sync skipped:', err instanceof Error ? err.message : String(err));
    }

    return { rows, breakdowns, budgets };
  },
};
