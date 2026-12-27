import { createHash } from 'node:crypto';
import type { BreakdownType, NormalizedBreakdownRow, NormalizedMetricRow } from '../../shared/types.js';
import { type ConnectorAdapter, type DiscoveredAccount, fetchJsonWithRetry } from './base.js';

const SITEIMPROVE_US_API = 'https://api.siteimprove.com/v2';
const SITEIMPROVE_EU_API = 'https://api.eu.siteimprove.com/v2';

function resolveBaseUrl(credentials: Record<string, unknown>): string {
  const region = String(credentials.region || 'us').trim().toLowerCase();
  if (region === 'eu' || region === 'europe') return SITEIMPROVE_EU_API;
  return SITEIMPROVE_US_API;
}

function siteimproveHeaders(username: string, apiKey: string): Record<string, string> {
  const basic = Buffer.from(`${username}:${apiKey}`, 'utf8').toString('base64');
  return {
    Authorization: `Basic ${basic}`,
    Accept: 'application/json',
  };
}

function compactDate(isoDate: string): string {
  return isoDate.replace(/-/g, '');
}

function normalizeIsoDate(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  const isoMatch = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const compactMatch = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compactMatch) return `${compactMatch[1]}-${compactMatch[2]}-${compactMatch[3]}`;
  return null;
}

function listDates(dateFrom: string, dateTo: string): string[] {
  const dates: string[] = [];
  const start = new Date(`${dateFrom}T00:00:00Z`);
  const end = new Date(`${dateTo}T00:00:00Z`);
  const cursor = new Date(start.getTime());
  while (cursor <= end) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function seededRand(seed: string): number {
  const h = createHash('sha256').update(seed).digest();
  return h.readUInt32BE(0) / 0xffffffff;
}

function stableId(prefix: string, name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 28);
  return `${prefix}${slug}_${createHash('sha256').update(name).digest('hex').slice(0, 8)}`;
}

function roundScore(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Number(Math.min(100, n).toFixed(2));
}

function extractScore(obj: Record<string, unknown> | undefined | null, keys: string[]): number {
  if (!obj || typeof obj !== 'object') return 0;
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) return roundScore(val);
    if (typeof val === 'string' && val.trim() !== '' && Number.isFinite(Number(val))) {
      return roundScore(Number(val));
    }
    if (val && typeof val === 'object') {
      const nested = (val as Record<string, unknown>).total ?? (val as Record<string, unknown>).score;
      if (typeof nested === 'number' && Number.isFinite(nested)) return roundScore(nested);
    }
  }
  return 0;
}

interface SiteimproveSite {
  id: number | string;
  site_name?: string;
  url?: string;
  product?: string[];
}

interface SiteimproveDciOverview {
  total?: number;
  a11y?: { total?: number; a11y_next_gen?: number; accessibility?: number };
  qa?: { total?: number; quality_assurance?: number };
  seo?: { total?: number };
  accessibility?: { total?: number };
  quality_assurance?: { total?: number };
}

async function tryFetchJson<T>(url: string, headers: Record<string, string>): Promise<T | null> {
  try {
    return await fetchJsonWithRetry<T>(url, { headers });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Optional Siteimprove modules return 403/404 when not included in the customer's plan.
    if (/\b(403|404|406)\b/.test(msg)) return null;
    throw err;
  }
}

function generateSiteimproveDemoMetrics(
  connection: { id: string; accountId: string | null; accountName: string | null; currency: string },
  dateFrom: string,
  dateTo: string
): NormalizedMetricRow[] {
  const accountId = connection.accountId || 'si_demo_site_01';
  const accountName = connection.accountName || 'Siteimprove Demo Site';
  const dates = listDates(dateFrom, dateTo);
  const rows: NormalizedMetricRow[] = [];

  dates.forEach((date, idx) => {
    const progress = dates.length > 1 ? idx / (dates.length - 1) : 1;
    const wave = seededRand(`${accountId}:${date}:wave`) - 0.5;
    const a11y = Number((78 + progress * 6.5 + wave * 2.2).toFixed(2));
    const qa = Number((82 + progress * 5.2 + wave * 1.8).toFixed(2));
    const seo = Number((75 + progress * 7.0 + wave * 2.4).toFixed(2));
    const dci = Number(((a11y + qa + seo) / 3).toFixed(2));
    const issues = Math.max(12, Math.round(68 - progress * 22 + wave * 8));
    const sessions = Math.round(1450 + seededRand(`${accountId}:${date}:s`) * 650);
    const pageviews = Math.round(sessions * (2.2 + seededRand(`${accountId}:${date}:p`) * 0.6));
    const users = Math.round(sessions * (0.78 + seededRand(`${accountId}:${date}:u`) * 0.1));

    rows.push({
      source: 'siteimprove',
      connectionId: connection.id,
      accountId,
      accountName,
      date,
      campaignId: 'si_site_health',
      campaign: `${accountName} · Digital Quality & Traffic`,
      adgroupId: 'all',
      adgroupName: 'All Pages',
      adId: 'site_overview',
      adName: 'Site Overview',
      channel: 'Web Quality & Analytics',
      currency: connection.currency || 'USD',
      impressions: 0,
      clicks: 0,
      spend: 0,
      conversions: 0,
      revenue: 0,
      sessions,
      users,
      pageviews,
      leads: 0,
      dciScore: dci,
      a11yScore: a11y,
      qaScore: qa,
      seoScore: seo,
      issueCount: issues,
    });
  });

  return rows;
}

function generateSiteimproveDemoBreakdowns(
  connection: { id: string; accountId: string | null; accountName: string | null; currency: string },
  dateFrom: string,
  dateTo: string,
  breakdownTypes: BreakdownType[]
): NormalizedBreakdownRow[] {
  const accountId = connection.accountId || 'si_demo_site_01';
  const accountName = connection.accountName || 'Siteimprove Demo Site';
  const rows: NormalizedBreakdownRow[] = [];

  if (breakdownTypes.includes('content')) {
    const sampleItems = [
      { dim1: 'Missing image alt text', dim2: 'Level A · Confirmed', campaign: 'Accessibility Issue', impressions: 42, sessions: 0, pageviews: 0 },
      { dim1: 'Insufficient color contrast', dim2: 'Level AA · Confirmed', campaign: 'Accessibility Issue', impressions: 31, sessions: 0, pageviews: 0 },
      { dim1: 'Broken internal links', dim2: 'Quality Assurance', campaign: 'QA Issue', impressions: 14, sessions: 0, pageviews: 0 },
      { dim1: '/services/oncology', dim2: 'https://example.org/services/oncology', campaign: 'Popular Page', impressions: 0, sessions: 4820, pageviews: 9640 },
      { dim1: '/services/neurology', dim2: 'https://example.org/services/neurology', campaign: 'Popular Page', impressions: 0, sessions: 3590, pageviews: 7180 },
      { dim1: '/doctors/find-a-physician', dim2: 'https://example.org/doctors/find-a-physician', campaign: 'Popular Page', impressions: 0, sessions: 6140, pageviews: 14210 },
    ];
    for (const item of sampleItems) {
      rows.push({
        source: 'siteimprove',
        connectionId: connection.id,
        accountId,
        accountName,
        date: dateTo,
        breakdownType: 'content',
        dimension1: item.dim1,
        dimension2: item.dim2,
        campaignId: stableId('si_bd_', item.campaign),
        campaign: item.campaign,
        currency: connection.currency || 'USD',
        impressions: item.impressions,
        sessions: item.sessions,
        pageviews: item.pageviews,
      });
    }
  }

  if (breakdownTypes.includes('device')) {
    const devices = [
      { name: 'Mobile', sessions: 12840, pageviews: 25680 },
      { name: 'Desktop', sessions: 8620, pageviews: 22410 },
      { name: 'Tablet', sessions: 940, pageviews: 2160 },
    ];
    for (const d of devices) {
      rows.push({
        source: 'siteimprove',
        connectionId: connection.id,
        accountId,
        accountName,
        date: dateTo,
        breakdownType: 'device',
        dimension1: d.name,
        dimension2: dateFrom,
        campaignId: 'si_analytics_devices',
        campaign: 'Visitor Devices',
        currency: connection.currency || 'USD',
        sessions: d.sessions,
        pageviews: d.pageviews,
      });
    }
  }

  return rows;
}

async function resolveSite(
  baseUrl: string,
  headers: Record<string, string>,
  credentials: Record<string, unknown>,
  connection: { accountId: string | null; accountName: string | null }
): Promise<{ siteId: string; siteName: string; products: Set<string> }> {
  const configuredSiteId = String(credentials.siteId || connection.accountId || '').trim();
  const res = await fetchJsonWithRetry<{ items?: SiteimproveSite[] }>(`${baseUrl}/sites?page_size=100`, { headers });
  const sites = res.items || [];

  if (configuredSiteId) {
    const match = sites.find((s) => String(s.id) === configuredSiteId);
    if (match) {
      return {
        siteId: String(match.id),
        siteName: match.site_name || match.url || `Site ${match.id}`,
        products: new Set((match.product || []).map((p) => String(p).toLowerCase())),
      };
    }
    return {
      siteId: configuredSiteId,
      siteName: connection.accountName || `Siteimprove Site ${configuredSiteId}`,
      products: new Set(),
    };
  }

  const first = sites[0];
  if (!first) {
    throw new Error('No Siteimprove sites found for this username and API key.');
  }
  return {
    siteId: String(first.id),
    siteName: first.site_name || first.url || `Site ${first.id}`,
    products: new Set((first.product || []).map((p) => String(p).toLowerCase())),
  };
}

export const siteimproveConnector: ConnectorAdapter = {
  id: 'siteimprove',

  async discoverAccounts({ connection }): Promise<DiscoveredAccount[]> {
    if (connection.authMode === 'demo') return [];
    const username = String(connection.credentials.username || '').trim();
    const apiKey = String(connection.credentials.apiKey || '').trim();
    if (!username || !apiKey) return [];

    const baseUrl = resolveBaseUrl(connection.credentials);
    const headers = siteimproveHeaders(username, apiKey);
    const res = await fetchJsonWithRetry<{ items?: SiteimproveSite[] }>(`${baseUrl}/sites?page_size=100`, { headers });
    return (res.items || []).map((s) => ({
      id: String(s.id),
      name: s.site_name || s.url || `Siteimprove ${s.id}`,
      currency: connection.currency || 'USD',
    }));
  },

  async fetchMetrics({ connection, dateFrom, dateTo }) {
    if (connection.authMode === 'demo') {
      return {
        rows: generateSiteimproveDemoMetrics(connection, dateFrom, dateTo),
        breakdowns: connection.includeBreakdowns
          ? generateSiteimproveDemoBreakdowns(connection, dateFrom, dateTo, ['content', 'device'])
          : [],
      };
    }

    const username = String(connection.credentials.username || '').trim();
    const apiKey = String(connection.credentials.apiKey || '').trim();
    if (!username || !apiKey) {
      throw new Error('Siteimprove requires both a Username (email) and an API Key (Integrations → API → API Keys).');
    }

    const baseUrl = resolveBaseUrl(connection.credentials);
    const headers = siteimproveHeaders(username, apiKey);
    const { siteId, siteName, products } = await resolveSite(baseUrl, headers, connection.credentials, connection);
    const currency = connection.currency || 'USD';

    const buckets = new Map<
      string,
      {
        date: string;
        dciScore: number;
        a11yScore: number;
        qaScore: number;
        seoScore: number;
        issueCount: number;
        sessions: number;
        users: number;
        pageviews: number;
      }
    >();

    const ensureBucket = (date: string) => {
      const existing = buckets.get(date);
      if (existing) return existing;
      const created = {
        date,
        dciScore: 0,
        a11yScore: 0,
        qaScore: 0,
        seoScore: 0,
        issueCount: 0,
        sessions: 0,
        users: 0,
        pageviews: 0,
      };
      buckets.set(date, created);
      return created;
    };

    // 1. Digital Certainty Index (DCI) overview snapshot
    const dciOverview = await tryFetchJson<SiteimproveDciOverview>(`${baseUrl}/sites/${encodeURIComponent(siteId)}/dci/overview`, headers);
    const snapshotA11y = roundScore(dciOverview?.a11y?.total ?? dciOverview?.a11y?.a11y_next_gen ?? dciOverview?.accessibility?.total ?? 0);
    const snapshotQa = roundScore(dciOverview?.qa?.total ?? dciOverview?.quality_assurance?.total ?? 0);
    const snapshotSeo = roundScore(dciOverview?.seo?.total ?? 0);
    const snapshotDci = roundScore(dciOverview?.total ?? 0);

    // 2. Confirmed Accessibility issue count (Next Gen preferred, legacy fallback)
    let confirmedIssues = 0;
    const a11ySummary =
      (await tryFetchJson<Record<string, unknown>>(
        `${baseUrl}/sites/${encodeURIComponent(siteId)}/a11y/overview/summary`,
        headers
      )) ||
      (await tryFetchJson<Record<string, unknown>>(
        `${baseUrl}/sites/${encodeURIComponent(siteId)}/accessibility/overview/summary`,
        headers
      ));
    if (a11ySummary) {
      const rawIssues =
        Number((a11ySummary.issues as Record<string, unknown> | undefined)?.confirmed ?? a11ySummary.issues ?? a11ySummary.total_issues ?? 0);
      if (Number.isFinite(rawIssues) && rawIssues > 0) confirmedIssues = Math.round(rawIssues);
    }

    // 3. DCI history (maps daily historical scores in range)
    const dciHistory = await tryFetchJson<{
      items?: Array<Record<string, unknown>>;
      history?: Array<Record<string, unknown>>;
    }>(`${baseUrl}/sites/${encodeURIComponent(siteId)}/dci/history?page_size=1000`, headers);

    const historyItems = dciHistory?.items || dciHistory?.history || [];
    for (const item of historyItems) {
      const date = normalizeIsoDate(String(item.timestamp || item.date || ''));
      if (!date || date < dateFrom || date > dateTo) continue;
      const b = ensureBucket(date);
      const total = extractScore(item, ['total', 'dci', 'dci_score']);
      const a11y = extractScore(item, ['a11y', 'accessibility', 'a11y_score']);
      const qa = extractScore(item, ['qa', 'quality_assurance', 'qa_score']);
      const seo = extractScore(item, ['seo', 'seo_score']);
      if (total > 0) b.dciScore = total;
      if (a11y > 0) b.a11yScore = a11y;
      if (qa > 0) b.qaScore = qa;
      if (seo > 0) b.seoScore = seo;
    }

    // Always record today's / dateTo snapshot if overview returned valid scores
    if (snapshotDci > 0 || snapshotA11y > 0 || snapshotQa > 0 || snapshotSeo > 0 || confirmedIssues > 0) {
      const snap = ensureBucket(dateTo);
      if (snapshotDci > 0) snap.dciScore = snapshotDci;
      if (snapshotA11y > 0) snap.a11yScore = snapshotA11y;
      if (snapshotQa > 0) snap.qaScore = snapshotQa;
      if (snapshotSeo > 0) snap.seoScore = snapshotSeo;
      if (confirmedIssues > 0) snap.issueCount = confirmedIssues;
    }

    // 4. Analytics traffic history (optional module — skip gracefully when unavailable)
    const shouldTryAnalytics = products.size === 0 || products.has('analytics');
    if (shouldTryAnalytics) {
      const period = `${compactDate(dateFrom)}_${compactDate(dateTo)}`;
      const analyticsHistory = await tryFetchJson<{
        items?: Array<Record<string, unknown>>;
      }>(
        `${baseUrl}/sites/${encodeURIComponent(siteId)}/analytics/overview/history?period=${encodeURIComponent(period)}&page_size=1000`,
        headers
      );
      for (const item of analyticsHistory?.items || []) {
        const date = normalizeIsoDate(String(item.timestamp || item.date || ''));
        if (!date || date < dateFrom || date > dateTo) continue;
        const b = ensureBucket(date);
        const visits = Number(item.visits ?? item.sessions ?? 0);
        const pageViews = Number(item.page_views ?? item.pageviews ?? 0);
        const uniqueVisitors = Number(item.unique_visitors ?? item.users ?? 0);
        if (Number.isFinite(visits) && visits > 0) b.sessions = visits;
        if (Number.isFinite(pageViews) && pageViews > 0) b.pageviews = pageViews;
        if (Number.isFinite(uniqueVisitors) && uniqueVisitors > 0) b.users = uniqueVisitors;
      }
    }

    const rows: NormalizedMetricRow[] = Array.from(buckets.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((b) => ({
        source: 'siteimprove',
        connectionId: connection.id,
        accountId: siteId,
        accountName: siteName,
        date: b.date,
        campaignId: 'si_site_health',
        campaign: `${siteName} · Digital Quality & Traffic`,
        adgroupId: 'all',
        adgroupName: 'All Pages',
        adId: 'site_overview',
        adName: 'Site Overview',
        channel: 'Web Quality & Analytics',
        currency,
        impressions: 0,
        clicks: 0,
        spend: 0,
        conversions: 0,
        revenue: 0,
        sessions: Math.round(b.sessions),
        users: Math.round(b.users),
        pageviews: Math.round(b.pageviews),
        leads: 0,
        dciScore: b.dciScore,
        a11yScore: b.a11yScore,
        qaScore: b.qaScore,
        seoScore: b.seoScore,
        issueCount: Math.round(b.issueCount),
      }));

    const breakdowns: NormalizedBreakdownRow[] = [];
    if (connection.includeBreakdowns) {
      const period = `${compactDate(dateFrom)}_${compactDate(dateTo)}`;

      const a11yIssues = await tryFetchJson<{ items?: Array<Record<string, unknown>> }>(
        `${baseUrl}/sites/${encodeURIComponent(siteId)}/a11y/issue_kinds/confirmed/issues?page_size=50`,
        headers
      );
      for (const issue of a11yIssues?.items || []) {
        const title = String(issue.help || issue.title || issue.check || issue.id || 'Accessibility Issue').trim();
        const conformance = String(issue.conformance_level || issue.severity || 'Confirmed').trim();
        const occurrences = Number(issue.occurrences ?? issue.pages ?? 0);
        breakdowns.push({
          source: 'siteimprove',
          connectionId: connection.id,
          accountId: siteId,
          accountName: siteName,
          date: dateTo,
          breakdownType: 'content',
          dimension1: title,
          dimension2: conformance,
          campaignId: 'si_a11y_issues',
          campaign: 'Accessibility Issue',
          currency,
          impressions: Number.isFinite(occurrences) && occurrences > 0 ? Math.round(occurrences) : 0,
        });
      }

      if (shouldTryAnalytics) {
        const topPages = await tryFetchJson<{ items?: Array<Record<string, unknown>> }>(
          `${baseUrl}/sites/${encodeURIComponent(siteId)}/analytics/content/most_popular_pages?period=${encodeURIComponent(period)}&page_size=50`,
          headers
        );
        for (const page of topPages?.items || []) {
          const title = String(page.title || page.url || 'Untitled Page').trim();
          const url = String(page.url || '').trim();
          breakdowns.push({
            source: 'siteimprove',
            connectionId: connection.id,
            accountId: siteId,
            accountName: siteName,
            date: dateTo,
            breakdownType: 'content',
            dimension1: title,
            dimension2: url,
            campaignId: 'si_popular_pages',
            campaign: 'Popular Page',
            currency,
            sessions: Math.round(Number(page.visits ?? 0) || 0),
            pageviews: Math.round(Number(page.page_views ?? 0) || 0),
          });
        }

        const devices = await tryFetchJson<{ items?: Array<Record<string, unknown>> }>(
          `${baseUrl}/sites/${encodeURIComponent(siteId)}/analytics/visitors/devices?period=${encodeURIComponent(period)}&page_size=50`,
          headers
        );
        for (const dev of devices?.items || []) {
          const name = String(dev.device_type || dev.name || 'Unknown').trim();
          breakdowns.push({
            source: 'siteimprove',
            connectionId: connection.id,
            accountId: siteId,
            accountName: siteName,
            date: dateTo,
            breakdownType: 'device',
            dimension1: name,
            dimension2: dateFrom,
            campaignId: 'si_analytics_devices',
            campaign: 'Visitor Devices',
            currency,
            sessions: Math.round(Number(dev.visits ?? 0) || 0),
            pageviews: Math.round(Number(dev.page_views ?? 0) || 0),
          });
        }
      }
    }

    return { rows, breakdowns };
  },
};
