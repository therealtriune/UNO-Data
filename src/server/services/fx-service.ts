import type { Database } from '../db/index.js';
import { safeFetch } from './ssrf-guard.js';

/**
 * Fallback exchange rates expressed as: 1 unit of <currency> = X USD.
 * Used immediately offline/in tests and updated daily in `fx_rates` from ECB/Frankfurter.
 */
export const FALLBACK_RATES_TO_USD: Record<string, number> = {
  USD: 1.0,
  EUR: 1.08,
  GBP: 1.27,
  CAD: 0.72,
  AUD: 0.65,
  NZD: 0.6,
  CHF: 1.13,
  JPY: 0.0066,
  MXN: 0.05,
  BRL: 0.17,
  SEK: 0.094,
  NOK: 0.091,
  DKK: 0.145,
  INR: 0.0118,
  SGD: 0.74,
  HKD: 0.128,
  ZAR: 0.055,
  AED: 0.2723,
  PLN: 0.25,
  ILS: 0.27,
  KRW: 0.00072,
  CNY: 0.138,
};

export interface FxResolution {
  reportingCurrency: string;
  currenciesDetected: string[];
  fxApplied: boolean;
  /** SQL expression returning numeric multiplier to convert a row's native currency into reportingCurrency */
  sqlMultiplierExpr: string;
  ratesToUsd: Record<string, number>;
}

const VALID_CURRENCY_RE = /^[A-Z]{3}$/;

export function normalizeCurrencyCode(raw?: string | null): string | null {
  if (!raw) return null;
  const clean = raw.trim().toUpperCase();
  return VALID_CURRENCY_RE.test(clean) ? clean : null;
}

export async function getRatesToUsd(db: Database): Promise<Record<string, number>> {
  const merged: Record<string, number> = { ...FALLBACK_RATES_TO_USD };
  try {
    const res = await db.query<{ currency: string; rate_to_usd: number }>(
      'SELECT currency, rate_to_usd FROM fx_rates'
    );
    for (const row of res.rows) {
      const code = normalizeCurrencyCode(row.currency);
      const rate = Number(row.rate_to_usd);
      if (code && Number.isFinite(rate) && rate > 0) {
        merged[code] = rate;
      }
    }
  } catch {
    // Table may not exist yet in partial test setups; fallback rates cover major currencies
  }
  merged.USD = 1.0;
  return merged;
}

export async function upsertFxRates(
  db: Database,
  ratesToUsd: Record<string, number>,
  source = 'manual'
): Promise<number> {
  let count = 0;
  for (const [rawCode, rawRate] of Object.entries(ratesToUsd)) {
    const code = normalizeCurrencyCode(rawCode);
    const rate = Number(rawRate);
    if (!code || !Number.isFinite(rate) || rate <= 0) continue;
    await db.query(
      `INSERT INTO fx_rates (currency, rate_to_usd, source, updated_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (currency) DO UPDATE SET
         rate_to_usd = EXCLUDED.rate_to_usd,
         source = EXCLUDED.source,
         updated_at = NOW()`,
      [code, rate, source]
    );
    count += 1;
  }
  return count;
}

export async function refreshLiveFxRates(db: Database): Promise<{ updated: number; source: string }> {
  const res = await safeFetch('https://api.frankfurter.dev/v1/latest?base=USD', {
    timeoutMs: 8_000,
    requireHttps: true,
    maxRedirects: 2,
  });
  if (!res.ok) {
    throw new Error(`FX rate fetch failed (HTTP ${res.status})`);
  }
  const data = (await res.json()) as { rates?: Record<string, number> };
  const ratesToUsd: Record<string, number> = { USD: 1.0 };
  for (const [cur, perUsd] of Object.entries(data.rates || {})) {
    const code = normalizeCurrencyCode(cur);
    const n = Number(perUsd);
    if (code && Number.isFinite(n) && n > 0) {
      ratesToUsd[code] = Number((1 / n).toFixed(8));
    }
  }
  const updated = await upsertFxRates(db, ratesToUsd, 'frankfurter_ecb');
  return { updated, source: 'frankfurter_ecb' };
}

export function convertCurrencyAmount(
  amount: number,
  fromCurrency: string,
  toCurrency: string,
  ratesToUsd: Record<string, number>
): number {
  const from = normalizeCurrencyCode(fromCurrency) || 'USD';
  const to = normalizeCurrencyCode(toCurrency) || 'USD';
  if (from === to) return amount;
  const fromRate = ratesToUsd[from] ?? 1.0;
  const toRate = ratesToUsd[to] ?? 1.0;
  if (!toRate) return amount;
  return (amount * fromRate) / toRate;
}

export function buildFxSqlMultiplier(
  currencyExpr: string,
  targetCurrency: string,
  currenciesInScope: string[],
  ratesToUsd: Record<string, number>
): string {
  const target = normalizeCurrencyCode(targetCurrency) || 'USD';
  const targetRateToUsd = ratesToUsd[target] ?? 1.0;
  const cases: string[] = [];

  for (const raw of currenciesInScope) {
    const code = normalizeCurrencyCode(raw);
    if (!code || code === target) continue;
    const fromRateToUsd = ratesToUsd[code];
    if (!fromRateToUsd || !Number.isFinite(fromRateToUsd)) continue;
    const mult = Number((fromRateToUsd / targetRateToUsd).toFixed(8));
    cases.push(`WHEN '${code}' THEN ${mult}`);
  }

  if (cases.length === 0) return '1.0';
  return `(CASE UPPER(COALESCE(NULLIF(${currencyExpr}, ''), 'USD')) ${cases.join(' ')} ELSE 1.0 END)`;
}

/**
 * Inspects distinct currencies in the filtered query scope and returns a safe SQL multiplier expression.
 * - If all rows share a single currency and no explicit targetCurrency was requested: multiplier = 1.0 (zero rounding drift).
 * - If multiple currencies exist OR caller requests a specific reportingCurrency: converts spend/revenue to target currency.
 */
export async function resolveQueryFx(
  db: Database,
  currenciesDetected: string[],
  requestedReportingCurrency?: string | null
): Promise<FxResolution> {
  const normalized = Array.from(
    new Set(currenciesDetected.map((c) => normalizeCurrencyCode(c) || 'USD'))
  );
  const explicitTarget = normalizeCurrencyCode(requestedReportingCurrency);

  if (normalized.length <= 1 && !explicitTarget) {
    const onlyCurrency = normalized[0] || 'USD';
    return {
      reportingCurrency: onlyCurrency,
      currenciesDetected: normalized.length > 0 ? normalized : ['USD'],
      fxApplied: false,
      sqlMultiplierExpr: '1.0',
      ratesToUsd: { [onlyCurrency]: 1.0 },
    };
  }

  const target = explicitTarget || 'USD';
  const needsConversion = normalized.some((c) => c !== target);
  if (!needsConversion) {
    return {
      reportingCurrency: target,
      currenciesDetected: normalized.length > 0 ? normalized : [target],
      fxApplied: false,
      sqlMultiplierExpr: '1.0',
      ratesToUsd: { [target]: 1.0 },
    };
  }

  const ratesToUsd = await getRatesToUsd(db);
  const sqlMultiplierExpr = buildFxSqlMultiplier('m.currency', target, normalized, ratesToUsd);
  return {
    reportingCurrency: target,
    currenciesDetected: normalized,
    fxApplied: true,
    sqlMultiplierExpr,
    ratesToUsd,
  };
}
