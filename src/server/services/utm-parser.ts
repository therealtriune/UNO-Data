import crypto from 'node:crypto';
import type { NormalizedCommerceOrder } from '../../shared/types.js';
import type { StoredConnection } from '../db/repository.js';
import { formatIsoDate } from '../../shared/fields.js';

export interface ParsedOrderAttribution {
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmContent: string;
  utmTerm: string;
  clickIdType: string;
  clickId: string;
  referringDomain: string;
  attributedChannel: string;
}

const CLICK_ID_KEYS: Array<{ param: string; type: string; channel: string }> = [
  { param: 'fbclid', type: 'fbclid', channel: 'Meta Ads' },
  { param: 'gclid', type: 'gclid', channel: 'Google Ads' },
  { param: 'gbraid', type: 'gbraid', channel: 'Google Ads' },
  { param: 'wbraid', type: 'wbraid', channel: 'Google Ads' },
  { param: 'ttclid', type: 'ttclid', channel: 'TikTok Ads' },
  { param: 'msclkid', type: 'msclkid', channel: 'Microsoft Ads' },
  { param: 'li_fat_id', type: 'li_fat_id', channel: 'LinkedIn Ads' },
  { param: 'sccid', type: 'sccid', channel: 'Snapchat Ads' },
  { param: 'epik', type: 'epik', channel: 'Pinterest Ads' },
  { param: 'rdt_cid', type: 'rdt_cid', channel: 'Reddit Ads' },
];

const EPHEMERAL_PII_HASH_KEY = crypto.randomBytes(32).toString('hex');

function resolvePiiHashKey(explicitKey?: string | null): Buffer {
  const configured = explicitKey?.trim() || process.env.PII_HASH_KEY?.trim();
  if (configured) {
    return crypto.createHash('sha256').update(configured).digest();
  }
  const encKey = process.env.ENCRYPTION_KEY?.trim();
  if (encKey) {
    // Domain-separate customer pseudonymization key from the AES-GCM encryption key.
    return crypto.createHmac('sha256', encKey).update('uno-data:pii-hash:v1').digest();
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('PII_HASH_KEY or ENCRYPTION_KEY is required in production for customer identifier hashing.');
  }
  return crypto.createHash('sha256').update(EPHEMERAL_PII_HASH_KEY).digest();
}

/**
 * Privacy-safe keyed HMAC-SHA256 pseudonym for customer deduplication (never stores raw email or PII).
 * Resistant to rainbow-table / dictionary reversal against low-entropy email addresses.
 */
export function hashCustomerIdentifier(raw?: string | number | null, explicitKey?: string | null): string {
  if (raw === undefined || raw === null) return '';
  const clean = String(raw).trim().toLowerCase();
  if (!clean) return '';
  return crypto.createHmac('sha256', resolvePiiHashKey(explicitKey)).update(clean).digest('hex').slice(0, 24);
}

export function extractDomain(rawUrl?: string | null): string {
  if (!rawUrl) return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const url = /^https?:\/\//i.test(trimmed) ? new URL(trimmed) : new URL(`https://${trimmed}`);
    return url.hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

function safeDecode(val: string | null | undefined): string {
  if (!val) return '';
  const clean = val.trim();
  if (!clean) return '';
  try {
    return decodeURIComponent(clean.replace(/\+/g, ' '));
  } catch {
    return clean;
  }
}

function extractQueryParams(rawUrl?: string | null): URLSearchParams {
  if (!rawUrl) return new URLSearchParams();
  const trimmed = rawUrl.trim();
  if (!trimmed) return new URLSearchParams();
  try {
    const url = /^https?:\/\//i.test(trimmed)
      ? new URL(trimmed)
      : new URL(trimmed.startsWith('/') ? `https://example.invalid${trimmed}` : `https://example.invalid/?${trimmed}`);
    return url.searchParams;
  } catch {
    const qIdx = trimmed.indexOf('?');
    return new URLSearchParams(qIdx >= 0 ? trimmed.slice(qIdx + 1) : '');
  }
}

export function resolveAttributedChannel(input: {
  clickIdType?: string;
  utmSource?: string;
  utmMedium?: string;
  referringDomain?: string;
}): string {
  const clickType = (input.clickIdType || '').trim().toLowerCase();
  for (const spec of CLICK_ID_KEYS) {
    if (clickType === spec.type) return spec.channel;
  }

  const src = (input.utmSource || '').trim().toLowerCase();
  const med = (input.utmMedium || '').trim().toLowerCase();
  const ref = (input.referringDomain || '').trim().toLowerCase();
  const isPaidMedium = /(cpc|ppc|paid|paidsocial|paid_social|display|retargeting|cpm|ads|sponsored)/i.test(med);

  if (/(facebook|fb|instagram|ig|meta)/i.test(src)) {
    return isPaidMedium || src === 'fb' || src === 'ig' || src === 'meta' ? 'Meta Ads' : 'Organic Social';
  }
  if (/(google|adwords)/i.test(src)) {
    return isPaidMedium || src === 'adwords' ? 'Google Ads' : 'Organic Search';
  }
  if (/tiktok/i.test(src)) {
    return isPaidMedium ? 'TikTok Ads' : 'Organic Social';
  }
  if (/(bing|microsoft)/i.test(src)) {
    return isPaidMedium ? 'Microsoft Ads' : 'Organic Search';
  }
  if (/linkedin/i.test(src)) {
    return isPaidMedium ? 'LinkedIn Ads' : 'Organic Social';
  }
  if (/pinterest/i.test(src)) {
    return isPaidMedium ? 'Pinterest Ads' : 'Organic Social';
  }
  if (/snapchat/i.test(src)) {
    return isPaidMedium ? 'Snapchat Ads' : 'Organic Social';
  }
  if (/reddit/i.test(src)) {
    return isPaidMedium ? 'Reddit Ads' : 'Organic Social';
  }
  if (/amazon/i.test(src)) {
    return isPaidMedium ? 'Amazon Ads' : 'Referral';
  }
  if (/(chatgpt|openai)/i.test(src)) {
    return isPaidMedium || src === 'chatgpt_ads' ? 'ChatGPT Ads' : 'Referral';
  }
  if (/(dv360|dbm|doubleclick)/i.test(src)) {
    return isPaidMedium || src === 'dv360' ? 'Google DV360' : 'Referral';
  }
  if (/(tradedesk|thetradedesk|the_trade_desk|\bttd\b)/i.test(src)) {
    return isPaidMedium || src === 'ttd' || src === 'the_trade_desk' ? 'The Trade Desk' : 'Referral';
  }
  if (/(klaviyo|mailchimp|email|newsletter|sms|attentive|postscript)/i.test(src) || /(email|sms)/i.test(med)) {
    return 'Email & SMS';
  }
  if (/organic/i.test(med)) {
    return /social/i.test(med) ? 'Organic Social' : 'Organic Search';
  }
  if (src || med) {
    return isPaidMedium ? 'Other Paid' : 'Referral';
  }

  if (ref) {
    if (/(google\.|bing\.|duckduckgo\.|yahoo\.|ecosia\.)/i.test(ref)) return 'Organic Search';
    if (/(facebook\.|instagram\.|t\.co|twitter\.|x\.com|tiktok\.|linkedin\.|youtube\.|pinterest\.|reddit\.)/i.test(ref)) {
      return 'Organic Social';
    }
    return 'Referral';
  }

  return 'Direct / Unattributed';
}

export function parseAttributionFromUrl(
  landingUrl?: string | null,
  referrerUrl?: string | null,
  explicit?: {
    utmSource?: string;
    utmMedium?: string;
    utmCampaign?: string;
    utmContent?: string;
    utmTerm?: string;
    clickIdType?: string;
    clickId?: string;
  }
): ParsedOrderAttribution {
  const params = extractQueryParams(landingUrl);

  const utmSource = safeDecode(explicit?.utmSource || params.get('utm_source'));
  const utmMedium = safeDecode(explicit?.utmMedium || params.get('utm_medium'));
  const utmCampaign = safeDecode(explicit?.utmCampaign || params.get('utm_campaign'));
  const utmContent = safeDecode(explicit?.utmContent || params.get('utm_content'));
  const utmTerm = safeDecode(explicit?.utmTerm || params.get('utm_term'));

  let clickIdType = (explicit?.clickIdType || '').trim().toLowerCase();
  let clickId = (explicit?.clickId || '').trim();
  if (!clickId) {
    for (const spec of CLICK_ID_KEYS) {
      const found = params.get(spec.param);
      if (found && found.trim()) {
        clickIdType = spec.type;
        clickId = found.trim().slice(0, 128);
        break;
      }
    }
  }

  const referringDomain = extractDomain(referrerUrl);
  const attributedChannel = resolveAttributedChannel({
    clickIdType,
    utmSource,
    utmMedium,
    referringDomain,
  });

  return {
    utmSource: utmSource.slice(0, 120),
    utmMedium: utmMedium.slice(0, 120),
    utmCampaign: utmCampaign.slice(0, 180),
    utmContent: utmContent.slice(0, 180),
    utmTerm: utmTerm.slice(0, 180),
    clickIdType,
    clickId,
    referringDomain: referringDomain.slice(0, 120),
    attributedChannel,
  };
}

/**
 * Generates deterministic, realistic demo commerce orders with UTM/Click-IDs & new/returning mix
 * so Sandbox Mode immediately powers Attribution Lite (MER, aMER, nCAC, Channel Reconciliation).
 */
export function generateDemoCommerceOrders(
  connection: StoredConnection,
  source: 'shopify' | 'woocommerce' | 'stripe',
  dateFrom: string,
  dateTo: string
): NormalizedCommerceOrder[] {
  const orders: NormalizedCommerceOrder[] = [];
  const start = new Date(`${dateFrom}T00:00:00Z`);
  const end = new Date(`${dateTo}T00:00:00Z`);
  const accountId = connection.accountId || `${source}_demo`;
  const accountName = connection.accountName || connection.name;
  const currency = connection.currency || 'USD';

  const channels: Array<{
    utmSource: string;
    utmMedium: string;
    utmCampaign: string;
    clickIdType: string;
    channel: string;
    weight: number;
    newCustRate: number;
    baseAov: number;
  }> = [
    { utmSource: 'facebook', utmMedium: 'paid_social', utmCampaign: 'Prospecting — Broad Lookalike', clickIdType: 'fbclid', channel: 'Meta Ads', weight: 4, newCustRate: 0.72, baseAov: 94 },
    { utmSource: 'google', utmMedium: 'cpc', utmCampaign: 'Search — High Intent Brand', clickIdType: 'gclid', channel: 'Google Ads', weight: 3, newCustRate: 0.58, baseAov: 112 },
    { utmSource: 'tiktok', utmMedium: 'paid_social', utmCampaign: 'UGC Spark Ads — Scale', clickIdType: 'ttclid', channel: 'TikTok Ads', weight: 2, newCustRate: 0.84, baseAov: 76 },
    { utmSource: 'klaviyo', utmMedium: 'email', utmCampaign: 'VIP Winback & Drops', clickIdType: '', channel: 'Email & SMS', weight: 2, newCustRate: 0.14, baseAov: 118 },
    { utmSource: '', utmMedium: '', utmCampaign: '', clickIdType: '', channel: 'Direct / Unattributed', weight: 2, newCustRate: 0.32, baseAov: 102 },
  ];

  let dayIdx = 0;
  for (let dt = new Date(start.getTime()); dt <= end; dt.setUTCDate(dt.getUTCDate() + 1)) {
    const iso = formatIsoDate(dt);
    dayIdx += 1;
    let seq = 0;

    for (const ch of channels) {
      const count = Math.max(1, ch.weight + ((dayIdx + seq) % 2));
      for (let i = 0; i < count; i++) {
        seq += 1;
        const seed = (dayIdx * 31 + seq * 17) % 100;
        const isNew = seed / 100 < ch.newCustRate;
        const gross = Number((ch.baseAov * (0.78 + ((seed % 45) / 100))).toFixed(2));
        const refunded = seed % 19 === 0 ? Number((gross * 0.25).toFixed(2)) : 0;
        const net = Number(Math.max(0, gross - refunded).toFixed(2));
        orders.push({
          connectionId: connection.id,
          source,
          accountId,
          accountName,
          orderId: `${source}_demo_${iso}_${seq}`,
          orderDate: iso,
          orderedAt: `${iso}T${String(9 + (seq % 12)).padStart(2, '0')}:15:00Z`,
          currency,
          grossRevenue: gross,
          netRevenue: net,
          refundedAmount: refunded,
          customerHash: hashCustomerIdentifier(`demo_cust_${isNew ? `${iso}_${seq}` : `ret_${seq % 20}`}`),
          isNewCustomer: isNew,
          utmSource: ch.utmSource,
          utmMedium: ch.utmMedium,
          utmCampaign: ch.utmCampaign,
          clickIdType: ch.clickIdType,
          clickId: ch.clickIdType ? `${ch.clickIdType}_${iso}_${seq}` : '',
          referringDomain: ch.utmSource ? `${ch.utmSource}.com` : '',
          attributedChannel: ch.channel,
        });
      }
    }
  }

  return orders;
}
