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
  /**
   * Acquires a non-blocking exclusive lock for `key` (Postgres session advisory lock on a dedicated
   * PoolClient, or in-process lock set on PGlite) for the duration of `fn()`.
   */
  withAdvisoryLock<T>(key: string, fn: () => Promise<T>): Promise<{ acquired: boolean; result?: T }>;
}

const ADVISORY_LOCK_NAMESPACE = 847291;

export function hashAdvisoryKey32(key: string): number {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  // Signed 32-bit int accepted by Postgres pg_try_advisory_lock(int4, int4)
  return hash | 0;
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
      async withAdvisoryLock<T>(key: string, fn: () => Promise<T>) {
        const lockId = hashAdvisoryKey32(key);
        const client = await pool.connect();
        let acquired = false;
        try {
          const lockRes = await client.query<{ locked: boolean }>(
            'SELECT pg_try_advisory_lock($1, $2) AS locked',
            [ADVISORY_LOCK_NAMESPACE, lockId]
          );
          acquired = Boolean(lockRes.rows[0]?.locked);
          if (!acquired) {
            return { acquired: false };
          }
          const result = await fn();
          return { acquired: true, result };
        } finally {
          if (acquired) {
            try {
              await client.query('SELECT pg_advisory_unlock($1, $2)', [ADVISORY_LOCK_NAMESPACE, lockId]);
            } catch (err) {
              console.warn('[db] Failed to release advisory lock:', err instanceof Error ? err.message : String(err));
            }
          }
          client.release();
        }
      },
    };
  }

  const target = options.pgliteDir || './data/pglite';
  if (target !== 'memory://') {
    fs.mkdirSync(path.resolve(target), { recursive: true });
  }
  const pglite = target === 'memory://' ? new PGlite() : new PGlite(path.resolve(target));
  await pglite.waitReady;
  const localLocks = new Set<string>();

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
    async withAdvisoryLock<T>(key: string, fn: () => Promise<T>) {
      if (localLocks.has(key)) {
        return { acquired: false };
      }
      localLocks.add(key);
      try {
        const result = await fn();
        return { acquired: true, result };
      } finally {
        localLocks.delete(key);
      }
    },
  };
}
