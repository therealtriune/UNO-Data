import type { StoredDestination } from '../db/repository.js';
import { getGoogleServiceAccountAccessToken } from './google-auth.js';
import type { WarehouseSyncScope } from './postgres.js';

export const BQ_SCHEMA_FIELDS = [
  { name: 'date', type: 'DATE', mode: 'REQUIRED' },
  { name: 'source', type: 'STRING', mode: 'REQUIRED' },
  { name: 'channel', type: 'STRING', mode: 'NULLABLE' },
  { name: 'client_name', type: 'STRING', mode: 'NULLABLE' },
  { name: 'account_id', type: 'STRING', mode: 'NULLABLE' },
  { name: 'account_name', type: 'STRING', mode: 'NULLABLE' },
  { name: 'campaign_group', type: 'STRING', mode: 'NULLABLE' },
  { name: 'campaign_id', type: 'STRING', mode: 'NULLABLE' },
  { name: 'campaign', type: 'STRING', mode: 'NULLABLE' },
  { name: 'objective', type: 'STRING', mode: 'NULLABLE' },
  { name: 'buying_type', type: 'STRING', mode: 'NULLABLE' },
  { name: 'adgroup_id', type: 'STRING', mode: 'NULLABLE' },
  { name: 'adgroup_name', type: 'STRING', mode: 'NULLABLE' },
  { name: 'ad_id', type: 'STRING', mode: 'NULLABLE' },
  { name: 'ad_name', type: 'STRING', mode: 'NULLABLE' },
  { name: 'currency', type: 'STRING', mode: 'NULLABLE' },
  { name: 'spend', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'impressions', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'reach', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'frequency', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'clicks', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'unique_clicks', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'link_clicks', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'outbound_clicks', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'landing_page_views', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'engagements', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'reactions', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'comments', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'shares', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'saves', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'follows', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'company_page_clicks', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'other_engagements', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'video_views', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'video_thruplays', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'video_p25', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'video_p50', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'video_p75', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'video_p100', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'conversions', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'post_click_conversions', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'post_view_conversions', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'revenue', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'leads', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'lead_form_opens', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'add_to_cart', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'initiate_checkout', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'complete_registration', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'messaging_conversations', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'sends', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'opens', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'dci_score', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'a11y_score', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'qa_score', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'seo_score', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'issue_count', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'sessions', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'users', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'pageviews', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'ctr', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'link_ctr', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'cpc', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'cost_per_link_click', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'cpm', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'cpa', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'cpl', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'roas', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'engagement_rate', type: 'FLOAT64', mode: 'NULLABLE' },
] as const;

export function serializeBigQueryRow(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of BQ_SCHEMA_FIELDS) {
    const raw = r[field.name];
    if (field.type === 'FLOAT64') {
      const n = Number(raw || 0);
      out[field.name] = Number.isFinite(n) ? n : 0;
    } else if (field.name === 'currency') {
      out[field.name] = String(raw || 'USD');
    } else {
      out[field.name] = String(raw || '');
    }
  }
  return out;
}

function validateBqIdentifier(id: string, label: string): string {
  const clean = id.trim();
  if (!/^[a-zA-Z0-9_-]+$/.test(clean)) {
    throw new Error(`Invalid BigQuery ${label}: "${id}".`);
  }
  return clean;
}

export async function testBigQueryDestination(dest: StoredDestination): Promise<{ ok: boolean; message: string }> {
  const saAuth = await getGoogleServiceAccountAccessToken(dest.secretConfig.serviceAccountJson, [
    'https://www.googleapis.com/auth/bigquery',
  ]);
  const projectId = String(dest.config.projectId || saAuth.projectId || '').trim();
  const datasetId = String(dest.config.datasetId || '').trim();
  if (!projectId || !datasetId) {
    throw new Error('BigQuery requires projectId and datasetId.');
  }

  const res = await fetch(
    `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(projectId)}/datasets/${encodeURIComponent(datasetId)}`,
    { headers: { Authorization: `Bearer ${saAuth.accessToken}` } }
  );

  if (res.status === 404) {
    return { ok: true, message: `Authenticated to project "${projectId}" (dataset "${datasetId}" will be auto-created on first sync).` };
  }
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`BigQuery error (${res.status}): ${txt.slice(0, 240)}`);
  }
  return { ok: true, message: `Connected to BigQuery dataset ${projectId}.${datasetId}` };
}

async function deleteBigQueryDateRange(params: {
  accessToken: string;
  projectId: string;
  datasetId: string;
  tableId: string;
  location: string;
  dateFrom: string;
  dateTo: string;
  sources?: string[];
}): Promise<void> {
  const safeProject = validateBqIdentifier(params.projectId, 'projectId');
  const safeDataset = validateBqIdentifier(params.datasetId, 'datasetId');
  const safeTable = validateBqIdentifier(params.tableId, 'tableId');

  const queryParameters: Array<Record<string, unknown>> = [
    { name: 'dateFrom', parameterType: { type: 'DATE' }, parameterValue: { value: params.dateFrom } },
    { name: 'dateTo', parameterType: { type: 'DATE' }, parameterValue: { value: params.dateTo } },
  ];
  let query = `DELETE FROM \`${safeProject}.${safeDataset}.${safeTable}\` WHERE date >= @dateFrom AND date <= @dateTo`;
  if (params.sources && params.sources.length > 0) {
    queryParameters.push({
      name: 'sources',
      parameterType: { type: 'ARRAY', arrayType: { type: 'STRING' } },
      parameterValue: { arrayValues: params.sources.map((s) => ({ value: s })) },
    });
    query += ' AND source IN UNNEST(@sources)';
  }

  const res = await fetch(
    `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(params.projectId)}/queries`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query,
        useLegacySql: false,
        parameterMode: 'NAMED',
        queryParameters,
        location: params.location,
        timeoutMs: 60_000,
      }),
    }
  );

  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`BigQuery date-range cleanup failed (${res.status}): ${txt.slice(0, 240)}`);
  }
}

export async function syncToBigQuery(
  dest: StoredDestination,
  rows: Array<Record<string, unknown>>,
  scope?: WarehouseSyncScope
): Promise<number> {
  const saAuth = await getGoogleServiceAccountAccessToken(dest.secretConfig.serviceAccountJson, [
    'https://www.googleapis.com/auth/bigquery',
  ]);
  const projectId = String(dest.config.projectId || saAuth.projectId || '').trim();
  const datasetId = String(dest.config.datasetId || 'uno_data').trim();
  const tableId = String(dest.config.tableId || 'marketing_metrics').trim();
  const location = String(dest.config.location || 'US').trim();

  if (!projectId) throw new Error('BigQuery projectId is required.');

  // Ensure dataset exists
  const dsCheck = await fetch(
    `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(projectId)}/datasets/${encodeURIComponent(datasetId)}`,
    { headers: { Authorization: `Bearer ${saAuth.accessToken}` } }
  );
  if (dsCheck.status === 404) {
    const createDs = await fetch(
      `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(projectId)}/datasets`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${saAuth.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          datasetReference: { projectId, datasetId },
          location,
        }),
      }
    );
    if (!createDs.ok) {
      throw new Error(`Failed to create BigQuery dataset: ${(await createDs.text()).slice(0, 240)}`);
    }
  }

  if (rows.length === 0) return 0;

  // Safe date-range replacement: when replacing or upserting with a date window, delete only that window
  // instead of truncating the entire historical BigQuery table.
  let writeDisposition: 'WRITE_APPEND' | 'WRITE_TRUNCATE' =
    dest.syncMode === 'append' ? 'WRITE_APPEND' : 'WRITE_TRUNCATE';

  if (dest.syncMode !== 'append' && scope?.dateFrom && scope?.dateTo) {
    const tableCheck = await fetch(
      `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(projectId)}/datasets/${encodeURIComponent(datasetId)}/tables/${encodeURIComponent(tableId)}`,
      { headers: { Authorization: `Bearer ${saAuth.accessToken}` } }
    );
    if (tableCheck.ok) {
      await deleteBigQueryDateRange({
        accessToken: saAuth.accessToken,
        projectId,
        datasetId,
        tableId,
        location,
        dateFrom: scope.dateFrom,
        dateTo: scope.dateTo,
        sources: scope.sources,
      });
    }
    writeDisposition = 'WRITE_APPEND';
  }

  const ndjson = rows.map((r) => JSON.stringify(serializeBigQueryRow(r))).join('\n');

  const boundary = `uno_bq_${Date.now()}`;
  const loadConfig: Record<string, unknown> = {
    destinationTable: { projectId, datasetId, tableId },
    schema: { fields: BQ_SCHEMA_FIELDS },
    sourceFormat: 'NEWLINE_DELIMITED_JSON',
    writeDisposition,
    createDisposition: 'CREATE_IF_NEEDED',
  };
  if (writeDisposition === 'WRITE_APPEND') {
    loadConfig.schemaUpdateOptions = ['ALLOW_FIELD_ADDITION'];
  }

  const metadata = {
    configuration: {
      load: loadConfig,
    },
  };

  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/octet-stream\r\n\r\n` +
    `${ndjson}\r\n` +
    `--${boundary}--`;

  const uploadRes = await fetch(
    `https://bigquery.googleapis.com/upload/bigquery/v2/projects/${encodeURIComponent(projectId)}/jobs?uploadType=multipart`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${saAuth.accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );

  const jobRes = (await uploadRes.json()) as {
    status?: { errorResult?: { message?: string } };
    error?: { message?: string };
  };

  if (!uploadRes.ok || jobRes.error || jobRes.status?.errorResult) {
    throw new Error(
      jobRes.status?.errorResult?.message ||
        jobRes.error?.message ||
        `BigQuery load job failed (${uploadRes.status})`
    );
  }

  return rows.length;
}
