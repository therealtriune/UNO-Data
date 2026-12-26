import type { Database } from './index.js';

/** Reporting views exposed to BI tools (Looker Studio, etc.) through the read-only login. */
export const REPORTING_VIEWS = ['uno_looker_metrics', 'uno_looker_breakdowns'] as const;

export const DEFAULT_READER_USER = 'looker_reader';

const IDENT_RE = /^[a-z_][a-z0-9_]{0,62}$/;

export interface ReportingReaderSettings {
  user: string;
  password: string | null;
  allowCrossTenant?: boolean;
}

export interface ReportingReaderStatus {
  enabled: boolean;
  user: string;
  views: string[];
  /** Why the login is not active (missing password, tenant isolation, PGlite dev database, error, ...). */
  reason?: string;
}

let lastStatus: ReportingReaderStatus = {
  enabled: false,
  user: DEFAULT_READER_USER,
  views: [...REPORTING_VIEWS],
  reason: 'Not configured',
};

export function getReportingReaderStatus(): ReportingReaderStatus {
  return lastStatus;
}

export function readReportingReaderSettings(env: NodeJS.ProcessEnv = process.env): ReportingReaderSettings {
  return {
    user: (env.LOOKER_READER_USER?.trim().toLowerCase() || DEFAULT_READER_USER),
    password: env.LOOKER_READER_PASSWORD?.trim() || null,
    allowCrossTenant: env.LOOKER_READER_ALLOW_CROSS_TENANT === 'true',
  };
}

function quoteIdent(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function quoteLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Builds the SQL that provisions a login which can ONLY read the reporting views.
 * Views run with their owner's privileges, so SELECT on the view is enough; the role gets
 * no access to the underlying tables (connections, tokens, users, ...).
 */
export function buildReportingReaderStatements(opts: {
  user: string;
  password: string;
  database: string;
  roleExists: boolean;
}): string[] {
  if (!IDENT_RE.test(opts.user)) {
    throw new Error(`Invalid LOOKER_READER_USER "${opts.user}" (use lowercase letters, digits and underscores)`);
  }
  if (opts.password.length < 12) {
    throw new Error('LOOKER_READER_PASSWORD must be at least 12 characters');
  }
  const role = quoteIdent(opts.user);
  const attrs = `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD ${quoteLiteral(opts.password)}`;
  return [
    opts.roleExists ? `ALTER ROLE ${role} WITH ${attrs}` : `CREATE ROLE ${role} WITH ${attrs}`,
    `ALTER ROLE ${role} SET default_transaction_read_only = on`,
    `ALTER ROLE ${role} SET statement_timeout = '120s'`,
    `GRANT CONNECT ON DATABASE ${quoteIdent(opts.database)} TO ${role}`,
    `GRANT USAGE ON SCHEMA public TO ${role}`,
    `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${role}`,
    `REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM ${role}`,
    `GRANT SELECT ON ${REPORTING_VIEWS.join(', ')} TO ${role}`,
  ];
}

/**
 * Creates/refreshes the read-only reporting login. Runs on every startup right after the
 * reporting views are recreated (DROP VIEW wipes grants), so access survives redeploys.
 * Never throws: failures are logged and surfaced via getReportingReaderStatus().
 *
 * Security default: disabled unless LOOKER_READER_ALLOW_CROSS_TENANT=true is explicitly set,
 * because PostgreSQL reporting views span all workspaces under the owner role.
 */
export async function ensureReportingReader(
  db: Database,
  settings: ReportingReaderSettings = readReportingReaderSettings()
): Promise<ReportingReaderStatus> {
  const base = { user: settings.user, views: [...REPORTING_VIEWS] };
  if (db.driver !== 'postgres') {
    lastStatus = { ...base, enabled: false, reason: 'Only available on the production PostgreSQL database' };
    return lastStatus;
  }
  if (!settings.allowCrossTenant) {
    if (IDENT_RE.test(settings.user)) {
      try {
        const existing = await db.query<{ rolname: string }>('SELECT rolname FROM pg_roles WHERE rolname = $1', [
          settings.user,
        ]);
        if (existing.rows.length > 0) {
          const role = quoteIdent(settings.user);
          await db.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${role}`);
          await db.query(`ALTER ROLE ${role} NOLOGIN`);
        }
      } catch (err) {
        console.warn('[reporting-reader] Could not revoke legacy cross-tenant role:', err instanceof Error ? err.message : String(err));
      }
    }
    lastStatus = {
      ...base,
      enabled: false,
      reason: 'Disabled by default for multi-tenant isolation. Use workspace-scoped OAuth Looker Studio connector instead (or set LOOKER_READER_ALLOW_CROSS_TENANT=true only for single-tenant deployments).',
    };
    return lastStatus;
  }
  if (!settings.password) {
    lastStatus = { ...base, enabled: false, reason: 'LOOKER_READER_PASSWORD is not set' };
    return lastStatus;
  }
  try {
    const dbName = await db.query<{ name: string }>('SELECT current_database() AS name');
    const existing = await db.query<{ rolname: string }>('SELECT rolname FROM pg_roles WHERE rolname = $1', [
      settings.user,
    ]);
    const statements = buildReportingReaderStatements({
      user: settings.user,
      password: settings.password,
      database: dbName.rows[0]?.name ?? 'railway',
      roleExists: existing.rows.length > 0,
    });
    for (const sql of statements) {
      try {
        await db.query(sql);
      } catch (err) {
        // Another process may have created the role concurrently; retry as ALTER.
        if (sql.startsWith('CREATE ROLE') && /already exists/i.test(String((err as Error)?.message))) {
          await db.query(sql.replace(/^CREATE ROLE/, 'ALTER ROLE'));
          continue;
        }
        throw err;
      }
    }
    lastStatus = { ...base, enabled: true };
    console.warn(`[reporting-reader] WARNING: Cross-tenant read-only login "${settings.user}" enabled (LOOKER_READER_ALLOW_CROSS_TENANT=true).`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    lastStatus = { ...base, enabled: false, reason: message };
    console.warn(`[reporting-reader] Could not provision read-only login: ${message}`);
  }
  return lastStatus;
}
