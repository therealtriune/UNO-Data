import type { Database } from './index.js';
import { getReportingReaderStatus, readReportingReaderSettings } from './reporting-reader.js';

/**
 * Auto-generated, pickable reporting views for BI tools (Looker Studio's PostgreSQL table list).
 * Instead of typing a custom query, users choose e.g. `uno_keck_medicine_usc__meta_ads`.
 *
 *   uno_<source>                    every client for one platform      (uno_meta_ads)
 *   uno_<client>__all_platforms     one client, every platform         (uno_keck_medicine_usc__all_platforms)
 *   uno_<client>__<source>          one client, one platform           (uno_keck_medicine_usc__meta_ads)
 *
 * All views select from uno_looker_metrics (so they share its 54 columns) and are tagged with a
 * COMMENT marker so the refresher only ever drops views it created.
 */
export const AUTO_VIEW_MARKER = 'uno:auto-reporting-view';
const MAX_IDENT = 63;

export interface AutoViewSpec {
  name: string;
  source: string | null;
  client: string | null;
}

export function slugifyIdent(value: string, maxLen = 40): string {
  const slug = value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLen)
    .replace(/_+$/g, '');
  return slug;
}

function quoteLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function quoteIdent(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

/** Computes the desired set of views from (source, client_name) pairs present in the data. */
export function planAutoViews(pairs: Array<{ source: string; client: string }>): AutoViewSpec[] {
  const specs = new Map<string, AutoViewSpec>();
  const add = (spec: AutoViewSpec) => {
    if (spec.name.length > MAX_IDENT || !/^uno_[a-z0-9_]+$/.test(spec.name)) return;
    if (!specs.has(spec.name)) specs.set(spec.name, spec);
  };
  for (const { source, client } of pairs) {
    const sourceSlug = slugifyIdent(source, 24);
    const clientName = client.trim();
    const clientSlug = clientName ? slugifyIdent(clientName, 32) : '';
    if (sourceSlug && sourceSlug !== 'looker_metrics' && sourceSlug !== 'looker_breakdowns') {
      add({ name: `uno_${sourceSlug}`, source, client: null });
    }
    if (clientSlug) {
      add({ name: `uno_${clientSlug}__all_platforms`, source: null, client: clientName });
      if (sourceSlug) add({ name: `uno_${clientSlug}__${sourceSlug}`, source, client: clientName });
    }
  }
  return [...specs.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function buildAutoViewSql(spec: AutoViewSpec): string {
  const where: string[] = [];
  if (spec.source) where.push(`source = ${quoteLiteral(spec.source)}`);
  if (spec.client) where.push(`client_name = ${quoteLiteral(spec.client)}`);
  return `CREATE OR REPLACE VIEW ${quoteIdent(spec.name)} AS SELECT * FROM uno_looker_metrics${
    where.length ? ` WHERE ${where.join(' AND ')}` : ''
  }`;
}

let lastViews: string[] = [];
let lastViewWorkspaces = new Map<string, Set<string>>();

export function getAutoReportingViews(): string[] {
  return lastViews;
}

/** Returns only auto-generated reporting view names belonging to the specified workspace. */
export function getAutoReportingViewsForWorkspace(workspaceId: string): string[] {
  if (!workspaceId) return [];
  const wsSet = lastViewWorkspaces.get(workspaceId);
  if (!wsSet) return [];
  return [...wsSet].sort((a, b) => a.localeCompare(b));
}

/**
 * Auto-generated cross-tenant SQL views are only needed when the legacy shared BI
 * login (`LOOKER_READER_ALLOW_CROSS_TENANT=true`) is explicitly enabled.
 */
export function shouldAutoRefreshReportingViews(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(readReportingReaderSettings(env).allowCrossTenant);
}

/**
 * Creates/updates/drops the auto views to match current data and grants the read-only
 * reporting login (if provisioned) SELECT on them. Never throws.
 */
export async function refreshAutoReportingViews(
  db: Database,
  options: { requireCrossTenantEnabled?: boolean; env?: NodeJS.ProcessEnv } = {}
): Promise<string[]> {
  if (options.requireCrossTenantEnabled && !shouldAutoRefreshReportingViews(options.env)) {
    return [];
  }
  try {
    const pairsRes = await db.query<{ source: string; client: string; workspace_id: string }>(
      `SELECT DISTINCT m.source AS source, COALESCE(c.client_name, '') AS client, COALESCE(c.workspace_id, 'ws_default') AS workspace_id
       FROM (SELECT DISTINCT connection_id, source FROM metrics_daily) m
       LEFT JOIN connections c ON c.id = m.connection_id
       WHERE m.source IS NOT NULL AND m.source <> ''`
    );
    const desired = planAutoViews(pairsRes.rows);
    const desiredNames = new Set(desired.map((d) => d.name));

    const wsViews = new Map<string, Set<string>>();
    for (const row of pairsRes.rows) {
      const wsId = row.workspace_id || 'ws_default';
      const rowSpecs = planAutoViews([{ source: row.source, client: row.client }]);
      if (!wsViews.has(wsId)) wsViews.set(wsId, new Set());
      const bucket = wsViews.get(wsId)!;
      for (const spec of rowSpecs) {
        bucket.add(spec.name);
      }
    }

    const existingRes = await db.query<{ name: string }>(
      `SELECT c.relname AS name
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
       JOIN pg_description d ON d.objoid = c.oid AND d.objsubid = 0
       WHERE c.relkind = 'v' AND d.description = $1`,
      [AUTO_VIEW_MARKER]
    );
    for (const { name } of existingRes.rows) {
      if (!desiredNames.has(name)) {
        await db.query(`DROP VIEW IF EXISTS ${quoteIdent(name)}`);
      }
    }

    const reader = readReportingReaderSettings();
    const grantReader = db.driver === 'postgres' && getReportingReaderStatus().enabled && Boolean(reader.allowCrossTenant);
    const created: string[] = [];
    for (const spec of desired) {
      try {
        // Skip names that collide with a relation we did not create (never overwrite app tables).
        const clash = await db.query<{ ours: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM pg_description d WHERE d.objoid = c.oid AND d.objsubid = 0 AND d.description = $2
           ) AS ours
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
           WHERE c.relname = $1`,
          [spec.name, AUTO_VIEW_MARKER]
        );
        if (clash.rows.length > 0 && !clash.rows[0].ours) continue;
        try {
          await db.query(buildAutoViewSql(spec));
        } catch {
          // Column set changed (CREATE OR REPLACE cannot drop/reorder columns): rebuild.
          await db.query(`DROP VIEW IF EXISTS ${quoteIdent(spec.name)}`);
          await db.query(buildAutoViewSql(spec));
        }
        await db.query(`COMMENT ON VIEW ${quoteIdent(spec.name)} IS ${quoteLiteral(AUTO_VIEW_MARKER)}`);
        if (grantReader) {
          await db.query(`GRANT SELECT ON ${quoteIdent(spec.name)} TO ${quoteIdent(reader.user)}`);
        }
        created.push(spec.name);
      } catch (err) {
        console.warn(`[reporting-views] Skipped ${spec.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    lastViews = created;
    lastViewWorkspaces = wsViews;
    return created;
  } catch (err) {
    console.warn(`[reporting-views] Refresh failed: ${err instanceof Error ? err.message : String(err)}`);
    return lastViews;
  }
}
