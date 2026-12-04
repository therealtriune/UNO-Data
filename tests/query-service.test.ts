import { describe, expect, it } from 'vitest';
import { resolveDateRange } from '../src/shared/fields.js';
import { attachDerivedMetrics, serializeToCsv, serializeToNdjson } from '../src/server/services/query-service.js';

describe('query-service helpers', () => {
  it('computes derived marketing metrics accurately and safely handles divide-by-zero', () => {
    const enriched = attachDerivedMetrics({
      spend: 200,
      impressions: 10000,
      clicks: 250,
      conversions: 20,
      revenue: 1000,
      sessions: 0,
    });

    expect(enriched.ctr).toBe(2.5);
    expect(enriched.cpc).toBe(0.8);
    expect(enriched.cpm).toBe(20);
    expect(enriched.cpa).toBe(10);
    expect(enriched.roas).toBe(5);
    expect(enriched.conversion_rate).toBe(8);
    expect(enriched.aov).toBe(50);

    const zero = attachDerivedMetrics({ spend: 0, impressions: 0, clicks: 0, conversions: 0, revenue: 0 });
    expect(zero.ctr).toBe(0);
    expect(zero.cpc).toBe(0);
    expect(zero.roas).toBe(0);
    expect(zero.cpa).toBe(0);
  });

  it('escapes RFC 4180 CSV values with commas and quotes', () => {
    const csv = serializeToCsv(
      [{ campaign: 'Q4 "Holiday", Promo', spend: 123.45 }],
      ['campaign', 'spend']
    );
    expect(csv).toBe('campaign,spend\r\n"Q4 ""Holiday"", Promo",123.45');
  });

  it('serializes NDJSON lines cleanly', () => {
    const ndjson = serializeToNdjson([{ a: 1 }, { a: 2 }]);
    expect(ndjson).toBe('{"a":1}\n{"a":2}');
  });

  it('resolves Windsor date presets deterministically', () => {
    const now = new Date('2026-06-15T12:00:00Z');
    expect(resolveDateRange('today', undefined, undefined, now)).toEqual({
      dateFrom: '2026-06-15',
      dateTo: '2026-06-15',
    });
    expect(resolveDateRange('last_7d', undefined, undefined, now)).toEqual({
      dateFrom: '2026-06-09',
      dateTo: '2026-06-15',
    });
    expect(resolveDateRange('this_month', undefined, undefined, now)).toEqual({
      dateFrom: '2026-06-01',
      dateTo: '2026-06-15',
    });
    expect(resolveDateRange('last_month', undefined, undefined, now)).toEqual({
      dateFrom: '2026-05-01',
      dateTo: '2026-05-31',
    });
  });
});
