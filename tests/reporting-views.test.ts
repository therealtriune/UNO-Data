import { describe, expect, it } from 'vitest';
import { buildAutoViewSql, planAutoViews, slugifyIdent } from '../src/server/db/reporting-views.js';

describe('pickable reporting views', () => {
  it('slugifies client names into safe identifiers', () => {
    expect(slugifyIdent('Keck Medicine USC')).toBe('keck_medicine_usc');
    expect(slugifyIdent("  O'Brien & Sons, Inc. ")).toBe('o_brien_sons_inc');
    expect(slugifyIdent('Café Déjà Vu')).toBe('cafe_deja_vu');
  });

  it('plans platform, client and client x platform views', () => {
    const names = planAutoViews([
      { source: 'meta_ads', client: 'Keck Medicine USC' },
      { source: 'google_ads', client: 'Keck Medicine USC' },
      { source: 'meta_ads', client: '' },
    ]).map((v) => v.name);
    expect(names).toEqual([
      'uno_google_ads',
      'uno_keck_medicine_usc__all_platforms',
      'uno_keck_medicine_usc__google_ads',
      'uno_keck_medicine_usc__meta_ads',
      'uno_meta_ads',
    ]);
  });

  it('builds escaped view SQL over uno_looker_metrics', () => {
    const [spec] = planAutoViews([{ source: 'meta_ads', client: "O'Brien" }]).filter((v) => v.client && v.source);
    expect(buildAutoViewSql(spec)).toBe(
      `CREATE OR REPLACE VIEW "uno_o_brien__meta_ads" AS SELECT * FROM uno_looker_metrics WHERE source = 'meta_ads' AND client_name = 'O''Brien'`
    );
  });
});
