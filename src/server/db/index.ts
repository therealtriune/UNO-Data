import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import { PGlite } from '@electric-sql/pglite';

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface Database {
  driver: 'postgres' | 'pglite';
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

export async function createDatabase(options: {
  databaseUrl?: string | null;
  pgliteDir?: string;
}): Promise<Database> {
  if (options.databaseUrl && /^postgres(ql)?:\/\//i.test(options.databaseUrl)) {
    const ssl =
      options.databaseUrl.includes('localhost') || options.databaseUrl.includes('127.0.0.1')
        ? undefined
        : { rejectUnauthorized: false };
    const pool = new Pool({
      connectionString: options.databaseUrl,
      ssl,
      max: 10,
    });

    await pool.query('SELECT 1');

    return {
      driver: 'postgres',
      async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
        const res = await pool.query(sql, params);
        return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
      },
      async exec(sql: string) {
        await pool.query(sql);
      },
      async close() {
        await pool.end();
      },
    };
  }

  const target = options.pgliteDir || './data/pglite';
  if (target !== 'memory://') {
    fs.mkdirSync(path.resolve(target), { recursive: true });
  }
  const pglite = target === 'memory://' ? new PGlite() : new PGlite(path.resolve(target));
  await pglite.waitReady;

  return {
    driver: 'pglite',
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
      const res = await pglite.query<T>(sql, params);
      return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
    },
    async exec(sql: string) {
      await pglite.exec(sql);
    },
    async close() {
      await pglite.close();
    },
  };
}
