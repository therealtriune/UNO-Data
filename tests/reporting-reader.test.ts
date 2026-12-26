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

  it('reads settings from env with a safe default user and cross-tenant disabled', () => {
    expect(readReportingReaderSettings({ LOOKER_READER_PASSWORD: ' secret-value-123 ' } as NodeJS.ProcessEnv)).toEqual({
      user: 'looker_reader',
      password: 'secret-value-123',
      allowCrossTenant: false,
    });
    expect(
      readReportingReaderSettings({
        LOOKER_READER_PASSWORD: 'secret-value-123',
        LOOKER_READER_ALLOW_CROSS_TENANT: 'true',
      } as NodeJS.ProcessEnv).allowCrossTenant
    ).toBe(true);
  });

  it('disables cross-tenant reader by default on postgres without granting access', async () => {
    const queries: string[] = [];
    const fakeDb = {
      driver: 'postgres',
      async query(sql: string) {
        queries.push(sql);
        if (sql.includes('pg_roles')) return { rows: [{ rolname: 'looker_reader' }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      },
    } as unknown as Parameters<typeof ensureReportingReader>[0];
    const status = await ensureReportingReader(fakeDb, {
      user: 'looker_reader',
      password: 'long-enough-password',
      allowCrossTenant: false,
    });
    expect(status.enabled).toBe(false);
    expect(status.reason).toMatch(/multi-tenant isolation/i);
    expect(queries.some((q) => /REVOKE ALL ON ALL TABLES/i.test(q))).toBe(true);
    expect(queries.some((q) => /ALTER ROLE "looker_reader" NOLOGIN/i.test(q))).toBe(true);
    expect(queries.some((q) => /GRANT SELECT/i.test(q))).toBe(false);
  });

  it('is a no-op on PGlite', async () => {
    const fakeDb = { driver: 'pglite' } as unknown as Parameters<typeof ensureReportingReader>[0];
    const status = await ensureReportingReader(fakeDb, { user: 'looker_reader', password: 'long-enough-pass' });
    expect(status.enabled).toBe(false);
  });
});
