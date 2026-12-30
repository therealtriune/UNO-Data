import { formatIsoDate, resolveDateRange } from '../../shared/fields.js';
import { isConnectorId } from '../../shared/connectors.js';
import type {
  AnomalyAlertItem,
  AnomalyAndPacingData,
  MmmExportResult,
  PacingClientRow,
} from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import type { Repository } from '../db/repository.js';
import {
  AttributionService,
  COMMERCE_SOURCES,
  PAID_MEDIA_SOURCES,
} from './attribution-service.js';
import { buildFxSqlMultiplier, resolveQueryFx } from './fx-service.js';
import { safeFetch } from './ssrf-guard.js';

function safeDiv(num: number, den: number, digits = 2): number {
  if (!den || !Number.isFinite(den)) return 0;
  return Number((num / den).toFixed(digits));
}

function pctChange(current: number, baseline: number): number | null {
  if (!Number.isFinite(baseline) || baseline === 0) return null;
  return Number((((current - baseline) / Math.abs(baseline)) * 100).toFixed(1));
}

/** Returns ISO Monday (YYYY-MM-DD) for the week containing `isoDate` — standard Google Meridian / Meta Robyn grain. */
export function toIsoWeekMonday(isoDate: string): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  const day = dt.getUTCDay(); // 0=Sun, 1=Mon, ...
  const diffToMonday = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diffToMonday);
  return formatIsoDate(dt);
}

export class AnomalyAndMmmService {
  private readonly lastDigestDateByWorkspace = new Map<string, string>();

  constructor(private readonly repo: Repository) {}

  async getAnomaliesAndPacing(options: {
    workspaceId?: string;
    asOfDate?: string;
    clients?: string[];
    accounts?: string[];
    sources?: string[];
    reportingCurrency?: string;
  } = {}): Promise<AnomalyAndPacingData> {
    const workspaceId = options.workspaceId || 'ws_default';
    const validClients = (options.clients || []).map((c) => c.trim()).filter((c) => c && c !== 'all');
    const validAccounts = (options.accounts || []).map((a) => a.trim()).filter((a) => a && a !== 'all');
    const requestedSources = (options.sources || [])
      .map((s) => s.trim())
      .filter((s) => s && s !== 'all' && isConnectorId(s));
    const activePaid =
      requestedSources.length > 0
        ? PAID_MEDIA_SOURCES.filter((s) => requestedSources.includes(s))
        : [...PAID_MEDIA_SOURCES];

    // Default to yesterday UTC (most recent completed day) unless caller passes explicit asOfDate
    const now = new Date();
    const yesterday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1));
    const evaluatedDate =
      options.asOfDate && /^\d{4}-\d{2}-\d{2}$/.test(options.asOfDate)
        ? options.asOfDate
        : formatIsoDate(yesterday);

    const evalDt = new Date(`${evaluatedDate}T00:00:00Z`);
    const baseEndDt = new Date(evalDt.getTime() - 86_400_000);
    const baseStartDt = new Date(evalDt.getTime() - 14 * 86_400_000);
    const baselineFrom = formatIsoDate(baseStartDt);
    const baselineTo = formatIsoDate(baseEndDt);

    // Month-to-date & prior month bounds anchored to evaluatedDate
    const mtdStartDt = new Date(Date.UTC(evalDt.getUTCFullYear(), evalDt.getUTCMonth(), 1));
    const daysInMonth = new Date(Date.UTC(evalDt.getUTCFullYear(), evalDt.getUTCMonth() + 1, 0)).getUTCDate();
    const daysElapsed = Math.max(1, evalDt.getUTCDate());
    const priorMonthStartDt = new Date(Date.UTC(evalDt.getUTCFullYear(), evalDt.getUTCMonth() - 1, 1));
    const priorMonthEndDt = new Date(Date.UTC(evalDt.getUTCFullYear(), evalDt.getUTCMonth(), 0));
    const mtdFrom = formatIsoDate(mtdStartDt);
    const priorMonthFrom = formatIsoDate(priorMonthStartDt);
    const priorMonthTo = formatIsoDate(priorMonthEndDt);

    const earliestDate = priorMonthFrom < baselineFrom ? priorMonthFrom : baselineFrom;

    const where: string[] = ['m.date >= $1', 'm.date <= $2', 'm.source = ANY($3::text[])', 'c.workspace_id = $4'];
    const params: unknown[] = [
      earliestDate,
      evaluatedDate,
      activePaid.length > 0 ? [...activePaid] : [...PAID_MEDIA_SOURCES],
      workspaceId,
    ];
    if (validAccounts.length > 0) {
      params.push(validAccounts);
      where.push(`(m.account_id = ANY($${params.length}::text[]) OR m.account_name = ANY($${params.length}::text[]))`);
    }
    if (validClients.length > 0) {
      params.push(validClients);
      where.push(`COALESCE(c.client_name, '') = ANY($${params.length}::text[])`);
    }
    const whereSql = where.join(' AND ');

    const curCheck = await this.repo.db.query<{ currency: string }>(
      `SELECT DISTINCT UPPER(COALESCE(NULLIF(m.currency, ''), 'USD')) AS currency
       FROM metrics_daily m LEFT JOIN connections c ON c.id = m.connection_id
       WHERE ${whereSql}`,
      params
    );
    const fx = await resolveQueryFx(
      this.repo.db,
      curCheck.rows.map((r) => String(r.currency || 'USD')),
      options.reportingCurrency
    );
    const spendSql = fx.fxApplied ? `(m.spend * ${fx.sqlMultiplierExpr})` : 'm.spend';
    const revSql = fx.fxApplied ? `(m.revenue * ${fx.sqlMultiplierExpr})` : 'm.revenue';
    const oMult = fx.fxApplied
      ? buildFxSqlMultiplier('o.currency', fx.reportingCurrency, fx.currenciesDetected, fx.ratesToUsd)
      : '1.0';
    const oRevSql = fx.fxApplied ? `(o.net_revenue * ${oMult})` : 'o.net_revenue';

    const acctParams = [...params, evaluatedDate, baselineFrom, baselineTo];
    const evalIdx = acctParams.length - 2;
    const bFromIdx = acctParams.length - 1;
    const bToIdx = acctParams.length;

    const pacingParams = [...params, mtdFrom, evaluatedDate, priorMonthFrom, priorMonthTo];
    const mFromIdx = pacingParams.length - 3;
    const mToIdx = pacingParams.length - 2;
    const pmFromIdx = pacingParams.length - 1;
    const pmToIdx = pacingParams.length;

    const ordWhere: string[] = ['o.order_date >= $1', 'o.order_date <= $2', 'c.workspace_id = $3'];
    const ordParams: unknown[] = [mtdFrom, evaluatedDate, workspaceId];
    if (validClients.length > 0) {
      ordParams.push(validClients);
      ordWhere.push(`COALESCE(c.client_name, '') = ANY($${ordParams.length}::text[])`);
    }

    const [acctRes, pacingRes, mtdRevOrdersRes, fatigueRes] = await Promise.all([
      this.repo.db.query<Record<string, unknown>>(
        `SELECT
           COALESCE(NULLIF(MAX(c.client_name), ''), 'Unassigned') AS client_name,
           m.source,
           m.account_id,
           MAX(m.account_name) AS account_name,
           COALESCE(SUM(CASE WHEN m.date = $${evalIdx} THEN ${spendSql} ELSE 0 END), 0) AS eval_spend,
           COALESCE(SUM(CASE WHEN m.date = $${evalIdx} THEN ${revSql} ELSE 0 END), 0) AS eval_revenue,
           COALESCE(SUM(CASE WHEN m.date = $${evalIdx} THEN m.conversions ELSE 0 END), 0) AS eval_conversions,
           COALESCE(SUM(CASE WHEN m.date >= $${bFromIdx} AND m.date <= $${bToIdx} THEN ${spendSql} ELSE 0 END), 0) AS base_spend,
           COALESCE(SUM(CASE WHEN m.date >= $${bFromIdx} AND m.date <= $${bToIdx} THEN ${revSql} ELSE 0 END), 0) AS base_revenue,
           COALESCE(SUM(CASE WHEN m.date >= $${bFromIdx} AND m.date <= $${bToIdx} THEN m.conversions ELSE 0 END), 0) AS base_conversions,
           COUNT(DISTINCT CASE WHEN m.date >= $${bFromIdx} AND m.date <= $${bToIdx} AND m.spend > 0 THEN m.date END)::int AS base_active_days
         FROM metrics_daily m
         LEFT JOIN connections c ON c.id = m.connection_id
         WHERE ${whereSql}
         GROUP BY m.source, m.account_id`,
        acctParams
      ),
      this.repo.db.query<Record<string, unknown>>(
        `SELECT
           COALESCE(NULLIF(c.client_name, ''), 'Unassigned') AS client_name,
           COALESCE(SUM(CASE WHEN m.date >= $${mFromIdx} AND m.date <= $${mToIdx} THEN ${spendSql} ELSE 0 END), 0) AS mtd_spend,
           COALESCE(SUM(CASE WHEN m.date >= $${pmFromIdx} AND m.date <= $${pmToIdx} THEN ${spendSql} ELSE 0 END), 0) AS prior_month_spend
         FROM metrics_daily m
         LEFT JOIN connections c ON c.id = m.connection_id
         WHERE ${whereSql}
         GROUP BY COALESCE(NULLIF(c.client_name, ''), 'Unassigned')
         ORDER BY mtd_spend DESC`,
        pacingParams
      ),
      this.repo.db.query<{ client_name: string; verified_revenue: number }>(
        `SELECT
           COALESCE(NULLIF(c.client_name, ''), 'Unassigned') AS client_name,
           COALESCE(SUM(${oRevSql}), 0) AS verified_revenue
         FROM commerce_orders o
         LEFT JOIN connections c ON c.id = o.connection_id
         WHERE ${ordWhere.join(' AND ')}
         GROUP BY COALESCE(NULLIF(c.client_name, ''), 'Unassigned')`,
        ordParams
      ),
      new AttributionService(this.repo).getCreativeFatigue({
        workspaceId,
        datePreset: 'custom',
        dateFrom: baselineFrom,
        dateTo: evaluatedDate,
        clients: validClients.length > 0 ? validClients : undefined,
        accounts: validAccounts.length > 0 ? validAccounts : undefined,
        sources: requestedSources.length > 0 ? requestedSources : undefined,
        reportingCurrency: fx.reportingCurrency,
        minSpend: 50,
        limit: 20,
      }),
    ]);

    const anomalies: AnomalyAlertItem[] = [];

    for (const r of acctRes.rows) {
      const clientName = String(r.client_name || 'Unassigned');
      const source = String(r.source);
      const accountName = String(r.account_name || r.account_id || source);
      const evalSpend = Number(Number(r.eval_spend || 0).toFixed(2));
      const evalRevenue = Number(Number(r.eval_revenue || 0).toFixed(2));
      const evalConv = Number(r.eval_conversions || 0);
      const baseSpend = Number(r.base_spend || 0);
      const baseRevenue = Number(r.base_revenue || 0);
      const baseConv = Number(r.base_conversions || 0);
      const activeDays = Math.max(1, Number(r.base_active_days || 0));
      const avgDailySpend = Number((baseSpend / activeDays).toFixed(2));

      // 1. Sudden Zero-Spend (disapproved ads / billing card failure)
      if (avgDailySpend >= 50 && activeDays >= 3 && evalSpend === 0) {
        anomalies.push({
          id: `zero_spend:${source}:${r.account_id}`,
          severity: 'critical',
          category: 'zero_spend',
          clientName,
          source,
          accountName,
          title: `Zero spend on ${accountName}`,
          detail: `Recorded $0 spend on ${evaluatedDate} vs. $${avgDailySpend.toFixed(0)}/day trailing average (${activeDays} active days). Check billing or disapproved ads.`,
          currentValue: 0,
          baselineValue: avgDailySpend,
          changePct: -100,
        });
        continue;
      }

      // 2. Spend Spike or Drop (±40% vs trailing daily avg)
      if (avgDailySpend >= 25 && activeDays >= 3) {
        const spendPct = pctChange(evalSpend, avgDailySpend);
        if (spendPct !== null && spendPct >= 40) {
          anomalies.push({
            id: `spend_spike:${source}:${r.account_id}`,
            severity: spendPct >= 80 ? 'critical' : 'warning',
            category: 'spend_spike',
            clientName,
            source,
            accountName,
            title: `Spend spiked +${spendPct}% on ${accountName}`,
            detail: `Spent $${evalSpend.toFixed(2)} on ${evaluatedDate} vs. $${avgDailySpend.toFixed(2)}/day 14d baseline.`,
            currentValue: evalSpend,
            baselineValue: avgDailySpend,
            changePct: spendPct,
          });
        } else if (spendPct !== null && spendPct <= -40) {
          anomalies.push({
            id: `spend_drop:${source}:${r.account_id}`,
            severity: 'warning',
            category: 'spend_drop',
            clientName,
            source,
            accountName,
            title: `Spend dropped ${spendPct}% on ${accountName}`,
            detail: `Spent $${evalSpend.toFixed(2)} on ${evaluatedDate} vs. $${avgDailySpend.toFixed(2)}/day 14d baseline.`,
            currentValue: evalSpend,
            baselineValue: avgDailySpend,
            changePct: spendPct,
          });
        }
      }

      // 3. CPA Spike (>= +35% vs trailing baseline)
      if (evalConv >= 2 && baseConv >= 5) {
        const evalCpa = safeDiv(evalSpend, evalConv);
        const baseCpa = safeDiv(baseSpend, baseConv);
        const cpaPct = pctChange(evalCpa, baseCpa);
        if (cpaPct !== null && cpaPct >= 35) {
          anomalies.push({
            id: `cpa_spike:${source}:${r.account_id}`,
            severity: cpaPct >= 65 ? 'critical' : 'warning',
            category: 'cpa_spike',
            clientName,
            source,
            accountName,
            title: `CPA climbed +${cpaPct}% on ${accountName}`,
            detail: `CPA reached $${evalCpa.toFixed(2)} on ${evaluatedDate} vs. $${baseCpa.toFixed(2)} 14d baseline.`,
            currentValue: evalCpa,
            baselineValue: baseCpa,
            changePct: cpaPct,
          });
        }
      }

      // 4. ROAS Drop (<= -30% vs trailing baseline)
      if (evalSpend >= 50 && baseRevenue > 0 && baseSpend > 0) {
        const evalRoas = safeDiv(evalRevenue, evalSpend);
        const baseRoas = safeDiv(baseRevenue, baseSpend);
        const roasPct = pctChange(evalRoas, baseRoas);
        if (roasPct !== null && roasPct <= -30 && baseRoas >= 1) {
          anomalies.push({
            id: `roas_drop:${source}:${r.account_id}`,
            severity: roasPct <= -50 ? 'critical' : 'warning',
            category: 'roas_drop',
            clientName,
            source,
            accountName,
            title: `Platform ROAS dropped ${roasPct}% on ${accountName}`,
            detail: `ROAS fell to ${evalRoas.toFixed(2)}x on ${evaluatedDate} vs. ${baseRoas.toFixed(2)}x 14d baseline.`,
            currentValue: evalRoas,
            baselineValue: baseRoas,
            changePct: roasPct,
          });
        }
      }
    }

    // 5. Roll up critical creative fatigue items into anomaly feed
    for (const ad of fatigueRes.items.filter((i) => i.status === 'fatigued').slice(0, 5)) {
      anomalies.push({
        id: `fatigue:${ad.source}:${ad.accountId}:${ad.adId}`,
        severity: 'warning',
        category: 'creative_fatigue',
        clientName: ad.clientName || 'Unassigned',
        source: ad.source,
        accountName: ad.accountName,
        title: `Creative fatigued: ${ad.adName}`,
        detail: `${ad.reasons.join(' · ')} ($${ad.recentSpend.toFixed(0)} recent spend at risk).`,
        currentValue: ad.fatigueScore,
        baselineValue: 0,
        changePct: ad.ctrChangePct,
      });
    }

    // Sort critical -> warning -> info
    const sevRank = { critical: 0, warning: 1, info: 2 };
    anomalies.sort((a, b) => sevRank[a.severity] - sevRank[b.severity] || Math.abs(b.changePct || 0) - Math.abs(a.changePct || 0));

    const mtdRevMap = new Map(mtdRevOrdersRes.rows.map((r) => [String(r.client_name), Number(r.verified_revenue || 0)]));
    const pacingByClient: PacingClientRow[] = pacingRes.rows.map((r) => {
      const clientName = String(r.client_name || 'Unassigned');
      const mtdSpend = Number(Number(r.mtd_spend || 0).toFixed(2));
      const priorMonthSpend = Number(Number(r.prior_month_spend || 0).toFixed(2));
      const projectedMonthSpend = Number(((mtdSpend / daysElapsed) * daysInMonth).toFixed(2));
      const mtdVerifiedRevenue = Number((mtdRevMap.get(clientName) || 0).toFixed(2));
      return {
        clientName,
        mtdSpend,
        projectedMonthSpend,
        priorMonthSpend,
        vsPriorMonthPct: pctChange(projectedMonthSpend, priorMonthSpend),
        mtdVerifiedRevenue,
        mtdMer: safeDiv(mtdVerifiedRevenue, mtdSpend),
        daysElapsed,
        daysInMonth,
      };
    });

    const criticalCount = anomalies.filter((a) => a.severity === 'critical').length;
    const warningCount = anomalies.filter((a) => a.severity === 'warning').length;
    const infoCount = anomalies.filter((a) => a.severity === 'info').length;

    return {
      evaluatedDate,
      baselineRange: { from: baselineFrom, to: baselineTo },
      currency: {
        reportingCurrency: fx.reportingCurrency,
        currenciesDetected: fx.currenciesDetected,
        fxApplied: fx.fxApplied,
      },
      summary: {
        criticalCount,
        warningCount,
        infoCount,
        totalCount: anomalies.length,
      },
      anomalies,
      pacingByClient,
    };
  }

  /**
   * Formats and posts a concise Slack/Discord anomaly & pacing digest to the
   * workspace's encrypted alert webhook (or legacy global SYNC_ALERT_WEBHOOK_URL for ws_default only).
   */
  async sendAnomalyDigest(
    config: AppConfig,
    options: { workspaceId?: string; force?: boolean; asOfDate?: string; clients?: string[] } = {}
  ): Promise<{ sent: boolean; reason?: string; anomalyCount: number; message: string }> {
    const workspaceId = options.workspaceId || 'ws_default';
    const data = await this.getAnomaliesAndPacing({
      workspaceId,
      asOfDate: options.asOfDate,
      clients: options.clients,
    });

    const lines: string[] = [
      `*[UNO Data Daily Anomaly & Pacing Digest — ${data.evaluatedDate}]*`,
      `Alerts: ${data.summary.criticalCount} critical · ${data.summary.warningCount} warning`,
    ];

    for (const a of data.anomalies.slice(0, 8)) {
      const icon = a.severity === 'critical' ? '🔴' : a.severity === 'warning' ? '🟠' : '🔵';
      lines.push(`${icon} [${a.clientName}] ${a.title} — ${a.detail}`);
    }

    if (data.pacingByClient.length > 0) {
      lines.push('');
      lines.push('*MTD Spend Pacing:*');
      for (const p of data.pacingByClient.slice(0, 6)) {
        const vs = p.vsPriorMonthPct !== null ? ` (${p.vsPriorMonthPct > 0 ? '+' : ''}${p.vsPriorMonthPct}% vs prior mo)` : '';
        const merStr = p.mtdMer > 0 ? ` · MER ${p.mtdMer.toFixed(2)}x` : '';
        lines.push(`• ${p.clientName}: $${p.mtdSpend.toLocaleString()} MTD → $${p.projectedMonthSpend.toLocaleString()} proj${vs}${merStr}`);
      }
    }

    const message = lines.join('\n');
    const webhookUrl = await this.repo.resolveAlertWebhookUrl(workspaceId, config.syncAlertWebhookUrl);

    if (!webhookUrl) {
      return { sent: false, reason: 'Workspace alert webhook is not configured.', anomalyCount: data.summary.totalCount, message };
    }

    if (!options.force) {
      if (this.lastDigestDateByWorkspace.get(workspaceId) === data.evaluatedDate) {
        return { sent: false, reason: 'Already sent digest for this date.', anomalyCount: data.summary.totalCount, message };
      }
      if (data.summary.criticalCount === 0 && data.summary.warningCount === 0) {
        return { sent: false, reason: 'No critical or warning anomalies detected.', anomalyCount: 0, message };
      }
    }

    await safeFetch(webhookUrl, {
      method: 'POST',
      requireHttps: true,
      timeoutMs: 10_000,
      maxRedirects: 2,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: message,
        content: message,
        service: 'uno-data',
        eventType: 'anomaly_digest',
        workspaceId,
        evaluatedDate: data.evaluatedDate,
        summary: data.summary,
        appUrl: config.appUrl,
        timestamp: new Date().toISOString(),
      }),
    });

    this.lastDigestDateByWorkspace.set(workspaceId, data.evaluatedDate);
    return { sent: true, anomalyCount: data.summary.totalCount, message };
  }

  /**
   * Exports a clean wide-format time-series matrix ready for Google Meridian or Meta Robyn MMM:
   * columns = date, revenue, orders, new_customer_orders, new_customer_revenue,
   *           <paid_source>_spend, <paid_source>_impressions, ga4_sessions, organic_clicks, email_sends.
   */
  async exportMmmDataset(options: {
    workspaceId?: string;
    datePreset?: string;
    dateFrom?: string;
    dateTo?: string;
    granularity?: 'weekly' | 'daily';
    clients?: string[];
    accounts?: string[];
    reportingCurrency?: string;
  } = {}): Promise<MmmExportResult> {
    const workspaceId = options.workspaceId || 'ws_default';
    const granularity = options.granularity === 'daily' ? 'daily' : 'weekly';
    const { dateFrom, dateTo } = resolveDateRange(options.datePreset || 'last_90d', options.dateFrom, options.dateTo);
    const validClients = (options.clients || []).map((c) => c.trim()).filter((c) => c && c !== 'all');
    const validAccounts = (options.accounts || []).map((a) => a.trim()).filter((a) => a && a !== 'all');

    const mWhere: string[] = ['m.date >= $1', 'm.date <= $2', 'c.workspace_id = $3'];
    const mParams: unknown[] = [dateFrom, dateTo, workspaceId];
    const oWhere: string[] = ['o.order_date >= $1', 'o.order_date <= $2', 'c.workspace_id = $3'];
    const oParams: unknown[] = [dateFrom, dateTo, workspaceId];

    if (validAccounts.length > 0) {
      mParams.push(validAccounts);
      mWhere.push(`(m.account_id = ANY($${mParams.length}::text[]) OR m.account_name = ANY($${mParams.length}::text[]))`);
      oParams.push(validAccounts);
      oWhere.push(`(o.account_id = ANY($${oParams.length}::text[]) OR o.account_name = ANY($${oParams.length}::text[]))`);
    }
    if (validClients.length > 0) {
      mParams.push(validClients);
      mWhere.push(`COALESCE(c.client_name, '') = ANY($${mParams.length}::text[])`);
      oParams.push(validClients);
      oWhere.push(`COALESCE(c.client_name, '') = ANY($${oParams.length}::text[])`);
    }

    const [mCurRes, oCurRes] = await Promise.all([
      this.repo.db.query<{ currency: string }>(
        `SELECT DISTINCT UPPER(COALESCE(NULLIF(m.currency, ''), 'USD')) AS currency
         FROM metrics_daily m LEFT JOIN connections c ON c.id = m.connection_id
         WHERE ${mWhere.join(' AND ')}`,
        mParams
      ),
      this.repo.db.query<{ currency: string }>(
        `SELECT DISTINCT UPPER(COALESCE(NULLIF(o.currency, ''), 'USD')) AS currency
         FROM commerce_orders o LEFT JOIN connections c ON c.id = o.connection_id
         WHERE ${oWhere.join(' AND ')}`,
        oParams
      ),
    ]);

    const fx = await resolveQueryFx(
      this.repo.db,
      [
        ...mCurRes.rows.map((r) => String(r.currency || 'USD')),
        ...oCurRes.rows.map((r) => String(r.currency || 'USD')),
      ],
      options.reportingCurrency
    );
    const mSpendSql = fx.fxApplied ? `(m.spend * ${fx.sqlMultiplierExpr})` : 'm.spend';
    const mRevSql = fx.fxApplied ? `(m.revenue * ${fx.sqlMultiplierExpr})` : 'm.revenue';
    const oMult = fx.fxApplied
      ? buildFxSqlMultiplier('o.currency', fx.reportingCurrency, fx.currenciesDetected, fx.ratesToUsd)
      : '1.0';
    const oRevSql = fx.fxApplied ? `(o.net_revenue * ${oMult})` : 'o.net_revenue';

    const [metricsRes, ordersRes] = await Promise.all([
      this.repo.db.query<{
        date: string;
        source: string;
        spend: number;
        impressions: number;
        clicks: number;
        revenue: number;
        conversions: number;
        sessions: number;
        sends: number;
      }>(
        `SELECT
           m.date,
           m.source,
           COALESCE(SUM(${mSpendSql}), 0) AS spend,
           COALESCE(SUM(m.impressions), 0) AS impressions,
           COALESCE(SUM(m.clicks), 0) AS clicks,
           COALESCE(SUM(${mRevSql}), 0) AS revenue,
           COALESCE(SUM(m.conversions), 0) AS conversions,
           COALESCE(SUM(m.sessions), 0) AS sessions,
           COALESCE(SUM(m.sends), 0) AS sends
         FROM metrics_daily m LEFT JOIN connections c ON c.id = m.connection_id
         WHERE ${mWhere.join(' AND ')}
         GROUP BY m.date, m.source
         ORDER BY m.date ASC`,
        mParams
      ),
      this.repo.db.query<{
        date: string;
        revenue: number;
        orders: number;
        new_orders: number;
        new_revenue: number;
      }>(
        `SELECT
           o.order_date AS date,
           COALESCE(SUM(${oRevSql}), 0) AS revenue,
           COUNT(*)::int AS orders,
           COALESCE(SUM(CASE WHEN o.is_new_customer THEN 1 ELSE 0 END), 0)::int AS new_orders,
           COALESCE(SUM(CASE WHEN o.is_new_customer THEN ${oRevSql} ELSE 0 END), 0) AS new_revenue
         FROM commerce_orders o LEFT JOIN connections c ON c.id = o.connection_id
         WHERE ${oWhere.join(' AND ')}
         GROUP BY o.order_date
         ORDER BY o.order_date ASC`,
        oParams
      ),
    ]);

    const bucketKey = (d: string) => (granularity === 'weekly' ? toIsoWeekMonday(d) : d);
    const paidChannelsSeen = new Set<string>();
    const hasCommerceOrders = ordersRes.rows.length > 0;
    const paidSet = new Set<string>(PAID_MEDIA_SOURCES);
    const commerceSet = new Set<string>(COMMERCE_SOURCES);

    const periods = new Map<string, Record<string, number>>();
    const ensurePeriod = (key: string) => {
      let row = periods.get(key);
      if (!row) {
        row = {
          revenue: 0,
          orders: 0,
          new_customer_orders: 0,
          new_customer_revenue: 0,
          ga4_sessions: 0,
          organic_clicks: 0,
          email_sends: 0,
        };
        periods.set(key, row);
      }
      return row;
    };

    for (const o of ordersRes.rows) {
      const p = ensurePeriod(bucketKey(o.date));
      p.revenue += Number(o.revenue || 0);
      p.orders += Number(o.orders || 0);
      p.new_customer_orders += Number(o.new_orders || 0);
      p.new_customer_revenue += Number(o.new_revenue || 0);
    }

    for (const m of metricsRes.rows) {
      const p = ensurePeriod(bucketKey(m.date));
      if (paidSet.has(m.source)) {
        paidChannelsSeen.add(m.source);
        p[`${m.source}_spend`] = (p[`${m.source}_spend`] || 0) + Number(m.spend || 0);
        p[`${m.source}_impressions`] = (p[`${m.source}_impressions`] || 0) + Number(m.impressions || 0);
      } else if (!hasCommerceOrders && commerceSet.has(m.source)) {
        p.revenue += Number(m.revenue || 0);
        p.orders += Number(m.conversions || 0);
      } else if (m.source === 'ga4') {
        p.ga4_sessions += Number(m.sessions || 0);
      } else if (m.source === 'google_search_console') {
        p.organic_clicks += Number(m.clicks || 0);
      } else if (m.source === 'klaviyo' || m.source === 'mailchimp' || m.source === 'sfmc') {
        p.email_sends += Number(m.sends || 0);
      }
    }

    const sortedChannels = Array.from(paidChannelsSeen).sort();
    const columns: string[] = [
      'date',
      'revenue',
      'orders',
      'new_customer_orders',
      'new_customer_revenue',
      ...sortedChannels.flatMap((ch) => [`${ch}_spend`, `${ch}_impressions`]),
      'ga4_sessions',
      'organic_clicks',
      'email_sends',
    ];

    const sortedKeys = Array.from(periods.keys()).sort();
    const rows: Array<Record<string, string | number>> = sortedKeys.map((date) => {
      const raw = periods.get(date)!;
      const out: Record<string, string | number> = { date };
      for (const col of columns) {
        if (col === 'date') continue;
        const val = raw[col] || 0;
        out[col] = col.endsWith('_impressions') || col.endsWith('_orders') || col === 'orders' || col === 'ga4_sessions' || col === 'organic_clicks' || col === 'email_sends'
          ? Math.round(val)
          : Number(val.toFixed(2));
      }
      return out;
    });

    return {
      granularity,
      dateFrom,
      dateTo,
      reportingCurrency: fx.reportingCurrency,
      fxApplied: fx.fxApplied,
      columns,
      rows,
      rowCount: rows.length,
    };
  }
}
