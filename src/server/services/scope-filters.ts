import { isConnectorId } from '../../shared/connectors.js';

export interface ScopeFilterInput {
  sources?: string[];
  accounts?: string[];
  clients?: string[];
  campaign?: string;
}

function cleanList(values: string[] | undefined): string[] {
  return (values || []).map((v) => v.trim()).filter((v) => v && v.toLowerCase() !== 'all');
}

/**
 * Appends the source / account / client / campaign conditions shared by every metrics read.
 * Names match case-insensitively and ignore surrounding spaces, so one scope returns the
 * same rows from every query path. `alias` is the data table; connections must be joined as `c`.
 */
export function appendScopeFilters(
  where: string[],
  params: unknown[],
  alias: string,
  filters: ScopeFilterInput
): void {
  const sources = cleanList(filters.sources).filter((s) => isConnectorId(s));
  const accounts = cleanList(filters.accounts).map((a) => a.toLowerCase());
  const clients = cleanList(filters.clients).map((c) => c.toLowerCase());
  const campaign = filters.campaign?.trim().toLowerCase();

  if (sources.length > 0) {
    params.push(sources);
    where.push(`${alias}.source = ANY($${params.length}::text[])`);
  }
  if (accounts.length > 0) {
    params.push(accounts);
    where.push(
      `(LOWER(TRIM(COALESCE(${alias}.account_id, ''))) = ANY($${params.length}::text[]) OR LOWER(TRIM(COALESCE(${alias}.account_name, ''))) = ANY($${params.length}::text[]))`
    );
  }
  if (clients.length > 0) {
    params.push(clients);
    where.push(`LOWER(TRIM(COALESCE(c.client_name, ''))) = ANY($${params.length}::text[])`);
  }
  if (campaign) {
    params.push(campaign);
    where.push(`LOWER(TRIM(COALESCE(${alias}.campaign, ''))) = $${params.length}`);
  }
}
