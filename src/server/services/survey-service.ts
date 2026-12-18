import crypto from 'node:crypto';
import { formatIsoDate } from '../../shared/fields.js';
import type {
  SurveyAttributionSummary,
  SurveyResponseInput,
} from '../../shared/types.js';
import type { Repository } from '../db/repository.js';
import { buildFxSqlMultiplier, resolveQueryFx } from './fx-service.js';

/**
 * Normalizes free-text or multiple-choice post-purchase "How did you hear about us?"
 * responses into clean marketing channels (capturing dark social, podcasts, influencers, WOM).
 */
export function normalizeSurveyChannel(rawAnswer: string): string {
  const clean = String(rawAnswer || '').trim();
  const lower = clean.toLowerCase();
  if (!lower) return 'Other / Unspecified';

  if (/\b(podcast|spotify|apple podcasts|joe rogan|huberman|radio)\b/i.test(lower)) return 'Podcast / Audio';
  if (/\b(friend|family|word of mouth|colleague|coworker|referred|referral|someone told|wife|husband|partner|mom|dad|sister|brother)\b/i.test(lower)) {
    return 'Word of Mouth';
  }
  if (/\b(influencer|creator|ambassador|sponsored post|affiliate|athlete|celebrity)\b/i.test(lower)) {
    return 'Influencer / Creator';
  }
  if (/\b(tiktok|tik tok|tt)\b/i.test(lower)) return 'TikTok';
  if (/\b(youtube|yt|shorts)\b/i.test(lower)) return 'YouTube';
  if (/\b(instagram|insta|ig|facebook|fb|meta|reels)\b/i.test(lower)) return 'Meta (IG / FB)';
  if (/\b(google|search|bing|seo|googled)\b/i.test(lower)) return 'Google / Search';
  if (/\b(reddit|subreddit)\b/i.test(lower)) return 'Reddit';
  if (/\b(pinterest|pin)\b/i.test(lower)) return 'Pinterest';
  if (/\b(snapchat|snap)\b/i.test(lower)) return 'Snapchat';
  if (/\b(linkedin)\b/i.test(lower)) return 'LinkedIn';
  if (/\b(twitter|x\.com|tweet)\b/i.test(lower)) return 'X / Twitter';
  if (/\b(email|newsletter|sms|text message|klaviyo|mailchimp)\b/i.test(lower)) return 'Email & SMS';
  if (/\b(tv|television|billboard|magazine|press|article|news|print|event|store|retail|in-person|in person)\b/i.test(lower)) {
    return 'Offline / PR / Retail';
  }
  if (/\b(chatgpt|claude|perplexity|ai|llm)\b/i.test(lower)) return 'AI Search (LLM)';

  return clean.length <= 40 ? clean : 'Other / Unspecified';
}

/**
 * Extracts normalized survey responses from Fairing, KnoCommerce, Typeform, Shopify, or generic webhook JSON.
 */
export function extractSurveyPayloads(
  body: unknown,
  defaults?: { clientName?: string; sourcePlatform?: string }
): SurveyResponseInput[] {
  if (!body || typeof body !== 'object') return [];
  const raw = body as Record<string, unknown>;

  // Batch array wrapper: { responses: [...] } or direct array
  const items: Array<Record<string, unknown>> = Array.isArray(body)
    ? (body as Array<Record<string, unknown>>)
    : Array.isArray(raw.responses)
    ? (raw.responses as Array<Record<string, unknown>>)
    : Array.isArray(raw.data)
    ? (raw.data as Array<Record<string, unknown>>)
    : [raw];

  const out: SurveyResponseInput[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;

    // Support Fairing / KnoCommerce / Typeform / Generic field names
    const answerRaw =
      item.answer ??
      item.response ??
      item.raw_answer ??
      item.rawAnswer ??
      item.attribution_response ??
      item.selected_option ??
      (Array.isArray((item.form_response as Record<string, unknown> | undefined)?.answers)
        ? (() => {
            const first = ((item.form_response as Record<string, unknown>).answers as Array<Record<string, unknown>>)[0];
            if (!first) return '';
            const choice = first.choice as Record<string, unknown> | undefined;
            return choice?.label ?? first.text ?? '';
          })()
        : '');

    const answer = String(answerRaw || '').trim();
    if (!answer) continue;

    const orderId = String(
      item.order_id ?? item.orderId ?? item.shopify_order_id ?? item.external_order_id ?? ''
    ).trim();
    const clientName = String(
      item.client_name ?? item.clientName ?? item.client ?? defaults?.clientName ?? ''
    ).trim();
    const sourcePlatform = String(
      item.source_platform ?? item.sourcePlatform ?? item.platform ?? defaults?.sourcePlatform ?? 'webhook'
    )
      .trim()
      .toLowerCase();

    const rawDate = String(
      item.response_date ?? item.responseDate ?? item.date ?? item.created_at ?? item.submitted_at ?? ''
    ).trim();
    const responseDate = /^\d{4}-\d{2}-\d{2}/.test(rawDate)
      ? rawDate.slice(0, 10)
      : formatIsoDate(new Date());

    const explicitId = String(item.response_id ?? item.responseId ?? item.id ?? '').trim();
    const responseId =
      explicitId ||
      (orderId
        ? `ord_${orderId}`
        : `srv_${crypto.createHash('sha256').update(`${clientName}|${responseDate}|${answer}|${Date.now()}`).digest('hex').slice(0, 16)}`);

    const revRaw = item.order_revenue ?? item.orderRevenue ?? item.revenue ?? item.order_total ?? item.total_price;
    const orderRevenue = revRaw !== undefined && revRaw !== null && Number.isFinite(Number(revRaw))
      ? Number(revRaw)
      : undefined;

    const currency = String(item.currency || 'USD').trim().toUpperCase().slice(0, 3) || 'USD';
    const isNewRaw = item.is_new_customer ?? item.isNewCustomer ?? item.new_customer;
    const isNewCustomer =
      typeof isNewRaw === 'boolean'
        ? isNewRaw
        : isNewRaw === 'false' || isNewRaw === 0 || isNewRaw === '0'
        ? false
        : true;

    out.push({
      clientName,
      sourcePlatform: sourcePlatform || 'webhook',
      orderId,
      responseId,
      responseDate,
      answer,
      orderRevenue,
      currency,
      isNewCustomer,
      metadata: typeof item.metadata === 'object' && item.metadata !== null
        ? (item.metadata as Record<string, unknown>)
        : {},
    });
  }

  return out;
}

export class SurveyService {
  constructor(private readonly repo: Repository) {}

  async ingestResponses(
    inputs: SurveyResponseInput[],
    workspaceId = 'ws_default'
  ): Promise<{
    ingested: number;
    enrichedFromOrders: number;
    channels: string[];
  }> {
    if (inputs.length === 0) return { ingested: 0, enrichedFromOrders: 0, channels: [] };

    let ingested = 0;
    let enrichedFromOrders = 0;
    const channels = new Set<string>();

    for (const item of inputs) {
      const answer = String(item.answer || '').trim();
      if (!answer) continue;

      let clientName = (item.clientName || '').trim();
      let orderRevenue = item.orderRevenue ?? 0;
      let currency = (item.currency || 'USD').toUpperCase();
      let isNewCustomer = item.isNewCustomer ?? true;
      const orderId = (item.orderId || '').trim();

      // Automatically enrich revenue, currency, clientName, and new-customer flag from commerce_orders if orderId matches
      if (orderId) {
        const orderRes = await this.repo.db.query<{
          net_revenue: number;
          currency: string;
          is_new_customer: boolean;
          client_name: string | null;
        }>(
          `SELECT o.net_revenue, o.currency, o.is_new_customer, c.client_name
           FROM commerce_orders o
           INNER JOIN connections c ON c.id = o.connection_id
           WHERE o.order_id = $1 AND c.workspace_id = $2
           ORDER BY o.synced_at DESC
           LIMIT 1`,
          [orderId, workspaceId]
        );
        const matched = orderRes.rows[0];
        if (matched) {
          enrichedFromOrders += 1;
          if (!item.orderRevenue || item.orderRevenue <= 0) {
            orderRevenue = Number(matched.net_revenue || 0);
          }
          if (!item.currency && matched.currency) {
            currency = String(matched.currency).toUpperCase();
          }
          if (!clientName && matched.client_name) {
            clientName = String(matched.client_name);
          }
          if (item.isNewCustomer === undefined) {
            isNewCustomer = Boolean(matched.is_new_customer);
          }
        }
      }

      const normalizedChannel = normalizeSurveyChannel(answer);
      channels.add(normalizedChannel);
      const responseDate = item.responseDate && /^\d{4}-\d{2}-\d{2}$/.test(item.responseDate)
        ? item.responseDate
        : formatIsoDate(new Date());
      const sourcePlatform = (item.sourcePlatform || 'webhook').trim().toLowerCase() || 'webhook';
      const responseId = (item.responseId || '').trim() || `srv_${crypto.randomUUID().slice(0, 12)}`;

      await this.repo.db.query(
        `INSERT INTO survey_responses (
           workspace_id, client_name, source_platform, order_id, response_id, response_date,
           raw_answer, normalized_channel, order_revenue, currency, is_new_customer, metadata_json
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)
         ON CONFLICT (client_name, source_platform, response_id)
         DO UPDATE SET
           workspace_id = EXCLUDED.workspace_id,
           order_id = COALESCE(NULLIF(EXCLUDED.order_id, ''), survey_responses.order_id),
           response_date = EXCLUDED.response_date,
           raw_answer = EXCLUDED.raw_answer,
           normalized_channel = EXCLUDED.normalized_channel,
           order_revenue = CASE WHEN EXCLUDED.order_revenue > 0 THEN EXCLUDED.order_revenue ELSE survey_responses.order_revenue END,
           currency = EXCLUDED.currency,
           is_new_customer = EXCLUDED.is_new_customer,
           metadata_json = EXCLUDED.metadata_json`,
        [
          workspaceId,
          clientName,
          sourcePlatform,
          orderId,
          responseId,
          responseDate,
          answer.slice(0, 500),
          normalizedChannel,
          Number(Number(orderRevenue || 0).toFixed(2)),
          currency,
          Boolean(isNewCustomer),
          JSON.stringify(item.metadata || {}),
        ]
      );
      ingested += 1;
    }

    return { ingested, enrichedFromOrders, channels: Array.from(channels) };
  }

  async getSurveyAttribution(options: {
    workspaceId?: string;
    dateFrom: string;
    dateTo: string;
    clients?: string[];
    reportingCurrency?: string;
  }): Promise<SurveyAttributionSummary> {
    const workspaceId = options.workspaceId || 'ws_default';
    const where: string[] = ['response_date >= $1', 'response_date <= $2', 'workspace_id = $3'];
    const params: unknown[] = [options.dateFrom, options.dateTo, workspaceId];

    const validClients = (options.clients || []).map((c) => c.trim()).filter((c) => c && c !== 'all');
    if (validClients.length > 0) {
      params.push(validClients);
      where.push(`client_name = ANY($${params.length}::text[])`);
    }
    const whereSql = where.join(' AND ');

    const curRes = await this.repo.db.query<{ currency: string }>(
      `SELECT DISTINCT UPPER(COALESCE(NULLIF(currency, ''), 'USD')) AS currency FROM survey_responses WHERE ${whereSql}`,
      params
    );
    const fx = await resolveQueryFx(
      this.repo.db,
      curRes.rows.map((r) => String(r.currency || 'USD')),
      options.reportingCurrency
    );
    const mult = fx.fxApplied
      ? buildFxSqlMultiplier('currency', fx.reportingCurrency, fx.currenciesDetected, fx.ratesToUsd)
      : '1.0';
    const revSql = fx.fxApplied ? `(order_revenue * ${mult})` : 'order_revenue';

    const rowsRes = await this.repo.db.query<{
      normalized_channel: string;
      responses: number;
      attributed_revenue: number;
      new_customer_responses: number;
    }>(
      `SELECT
         normalized_channel,
         COUNT(*)::int AS responses,
         COALESCE(SUM(${revSql}), 0) AS attributed_revenue,
         COALESCE(SUM(CASE WHEN is_new_customer THEN 1 ELSE 0 END), 0)::int AS new_customer_responses
       FROM survey_responses
       WHERE ${whereSql}
       GROUP BY normalized_channel
       ORDER BY COUNT(*) DESC, SUM(${revSql}) DESC`,
      params
    );

    const totalResponses = rowsRes.rows.reduce((s, r) => s + Number(r.responses || 0), 0);
    const totalSurveyRevenue = Number(
      rowsRes.rows.reduce((s, r) => s + Number(r.attributed_revenue || 0), 0).toFixed(2)
    );

    return {
      totalResponses,
      totalSurveyRevenue,
      byChannel: rowsRes.rows.map((r) => {
        const responses = Number(r.responses || 0);
        return {
          channel: String(r.normalized_channel || 'Other / Unspecified'),
          responses,
          sharePct: totalResponses > 0 ? Number(((responses / totalResponses) * 100).toFixed(1)) : 0,
          attributedRevenue: Number(Number(r.attributed_revenue || 0).toFixed(2)),
          newCustomerResponses: Number(r.new_customer_responses || 0),
        };
      }),
    };
  }
}
