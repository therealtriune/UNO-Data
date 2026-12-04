import type { StoredDestination } from '../db/repository.js';
import { getGoogleServiceAccountAccessToken } from './google-auth.js';

const BQ_SCHEMA_FIELDS = [
  { name: 'date', type: 'DATE', mode: 'REQUIRED' },
  { name: 'source', type: 'STRING', mode: 'REQUIRED' },
  { name: 'channel', type: 'STRING', mode: 'NULLABLE' },
  { name: 'account_id', type: 'STRING', mode: 'NULLABLE' },
  { name: 'account_name', type: 'STRING', mode: 'NULLABLE' },
  { name: 'campaign_id', type: 'STRING', mode: 'NULLABLE' },
  { name: 'campaign', type: 'STRING', mode: 'NULLABLE' },
  { name: 'adgroup_id', type: 'STRING', mode: 'NULLABLE' },
  { name: 'adgroup_name', type: 'STRING', mode: 'NULLABLE' },
  { name: 'ad_id', type: 'STRING', mode: 'NULLABLE' },
  { name: 'ad_name', type: 'STRING', mode: 'NULLABLE' },
  { name: 'currency', type: 'STRING', mode: 'NULLABLE' },
  { name: 'impressions', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'clicks', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'spend', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'conversions', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'revenue', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'sessions', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'users', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'pageviews', type: 'FLOAT64', mode: 'NULLABLE' },
  { name: 'leads', type: 'FLOAT64', mode: 'NULLABLE' },
];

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

export async function syncToBigQuery(
  dest: StoredDestination,
  rows: Array<Record<string, unknown>>
): Promise<number> {
  const saAuth = await getGoogleServiceAccountAccessToken(dest.secretConfig.serviceAccountJson, [
    'https://www.googleapis.com/auth/bigquery',
  ]);
  const projectId = String(dest.config.projectId || saAuth.projectId || '').trim();
  const datasetId = String(dest.config.datasetId || 'uno_data').trim();
  const tableId = String(dest.config.tableId || 'marketing_metrics').trim();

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
          location: String(dest.config.location || 'US'),
        }),
      }
    );
    if (!createDs.ok) {
      throw new Error(`Failed to create BigQuery dataset: ${(await createDs.text()).slice(0, 240)}`);
    }
  }

  if (rows.length === 0) return 0;

  const ndjson = rows
    .map((r) =>
      JSON.stringify({
        date: String(r.date || ''),
        source: String(r.source || ''),
        channel: String(r.channel || ''),
        account_id: String(r.account_id || ''),
        account_name: String(r.account_name || ''),
        campaign_id: String(r.campaign_id || ''),
        campaign: String(r.campaign || ''),
        adgroup_id: String(r.adgroup_id || ''),
        adgroup_name: String(r.adgroup_name || ''),
        ad_id: String(r.ad_id || ''),
        ad_name: String(r.ad_name || ''),
        currency: String(r.currency || 'USD'),
        impressions: Number(r.impressions || 0),
        clicks: Number(r.clicks || 0),
        spend: Number(r.spend || 0),
        conversions: Number(r.conversions || 0),
        revenue: Number(r.revenue || 0),
        sessions: Number(r.sessions || 0),
        users: Number(r.users || 0),
        pageviews: Number(r.pageviews || 0),
        leads: Number(r.leads || 0),
      })
    )
    .join('\n');

  const boundary = `uno_bq_${Date.now()}`;
  const metadata = {
    configuration: {
      load: {
        destinationTable: { projectId, datasetId, tableId },
        schema: { fields: BQ_SCHEMA_FIELDS },
        sourceFormat: 'NEWLINE_DELIMITED_JSON',
        writeDisposition: dest.syncMode === 'append' ? 'WRITE_APPEND' : 'WRITE_TRUNCATE',
        createDisposition: 'CREATE_IF_NEEDED',
      },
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
