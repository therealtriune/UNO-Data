import { describe, expect, it } from 'vitest';
import {
  buildReportingReaderStatements,
  ensureReportingReader,
  readReportingReaderSettings,
} from '../src/server/db/reporting-reader.js';

describe('read-only reporting login', () => {
  it('grants SELECT only on the reporting views and locks the role down', () => {
    const sql = buildReportingReaderStatements({
      user: 'looker_reader',
      password: "it's-a-strong-pass",
      database: 'railway',
      roleExists: false,
    });
    expect(sql[0]).toMatch(/^CREATE ROLE "looker_reader" WITH LOGIN NOSUPERUSER/);
    expect(sql[0]).toContain("PASSWORD 'it''s-a-strong-pass'");
    expect(sql).toContain('ALTER ROLE "looker_reader" SET default_transaction_read_only = on');
    expect(sql).toContain('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM "looker_reader"');
    expect(sql[sql.length - 1]).toBe('GRANT SELECT ON uno_looker_metrics, uno_looker_breakdowns TO "looker_reader"');
    expect(sql.some((s) => /GRANT\s+(ALL|INSERT|UPDATE|DELETE)/i.test(s))).toBe(false);
  });

  it('uses ALTER when the role already exists', () => {
    const sql = buildReportingReaderStatements({
      user: 'looker_reader',
      password: 'another-long-password',
      database: 'railway',
      roleExists: true,
    });
    expect(sql[0]).toMatch(/^ALTER ROLE "looker_reader" WITH LOGIN/);
  });

  it('rejects unsafe usernames and short passwords', () => {
    expect(() =>
      buildReportingReaderStatements({ user: 'bad"; DROP', password: 'long-enough-pass', database: 'railway', roleExists: false })
    ).toThrow(/Invalid LOOKER_READER_USER/);
    expect(() =>
      buildReportingReaderStatements({ user: 'looker_reader', password: 'short', database: 'railway', roleExists: false })
    ).toThrow(/at least 12/);
  });

  it('reads settings from env with a safe default user', () => {
    expect(readReportingReaderSettings({ LOOKER_READER_PASSWORD: ' secret-value-123 ' } as NodeJS.ProcessEnv)).toEqual({
      user: 'looker_reader',
      password: 'secret-value-123',
    });
  });

  it('is a no-op on PGlite', async () => {
    const fakeDb = { driver: 'pglite' } as unknown as Parameters<typeof ensureReportingReader>[0];
    const status = await ensureReportingReader(fakeDb, { user: 'looker_reader', password: 'long-enough-pass' });
    expect(status.enabled).toBe(false);
  });
});
