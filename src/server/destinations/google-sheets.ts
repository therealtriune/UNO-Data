import type { AppConfig } from '../config.js';
import type { StoredDestination } from '../db/repository.js';
import { getGoogleServiceAccountAccessToken, refreshGoogleOAuthToken } from './google-auth.js';

async function resolveSheetsToken(dest: StoredDestination, config: AppConfig): Promise<string> {
  if (dest.secretConfig.serviceAccountJson) {
    const auth = await getGoogleServiceAccountAccessToken(dest.secretConfig.serviceAccountJson, [
      'https://www.googleapis.com/auth/spreadsheets',
    ]);
    return auth.accessToken;
  }
  if (dest.secretConfig.refreshToken && config.oauth.google.clientId && config.oauth.google.clientSecret) {
    return refreshGoogleOAuthToken({
      clientId: config.oauth.google.clientId,
      clientSecret: config.oauth.google.clientSecret,
      refreshToken: String(dest.secretConfig.refreshToken),
    });
  }
  if (dest.secretConfig.accessToken) {
    return String(dest.secretConfig.accessToken);
  }
  throw new Error('Google Sheets destination requires Service Account JSON or Google OAuth credentials.');
}

export async function testGoogleSheetsDestination(
  dest: StoredDestination,
  config: AppConfig
): Promise<{ ok: boolean; message: string }> {
  const spreadsheetId = String(dest.config.spreadsheetId || '').trim();
  if (!spreadsheetId) throw new Error('spreadsheetId is required.');

  const token = await resolveSheetsToken(dest, config);
  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=properties.title,sheets.properties.title`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const body = (await res.json()) as {
    properties?: { title?: string };
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(body.error?.message || `Sheets API HTTP ${res.status}`);
  }
  return { ok: true, message: `Connected to spreadsheet "${body.properties?.title || spreadsheetId}"` };
}

export async function syncToGoogleSheets(
  dest: StoredDestination,
  rows: Array<Record<string, unknown>>,
  columns: string[],
  config: AppConfig
): Promise<number> {
  const spreadsheetId = String(dest.config.spreadsheetId || '').trim();
  const sheetName = String(dest.config.sheetName || 'UNO_Data').trim();
  if (!spreadsheetId) throw new Error('spreadsheetId is required for Google Sheets sync.');

  const token = await resolveSheetsToken(dest, config);
  const baseUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}`;

  // Ensure sheet tab exists
  const metaRes = await fetch(`${baseUrl}?fields=sheets.properties.title`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!metaRes.ok) {
    const errText = await metaRes.text();
    throw new Error(`Unable to read Google Spreadsheet (${metaRes.status}): ${errText.slice(0, 240)}`);
  }
  const meta = (await metaRes.json()) as { sheets?: Array<{ properties?: { title?: string } }> };
  const exists = (meta.sheets || []).some((s) => s.properties?.title === sheetName);

  if (!exists) {
    const addRes = await fetch(`${baseUrl}:batchUpdate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [{ addSheet: { properties: { title: sheetName } } }],
      }),
    });
    if (!addRes.ok) {
      const errText = await addRes.text();
      throw new Error(`Failed to create sheet tab "${sheetName}": ${errText.slice(0, 200)}`);
    }
  }

  const values: Array<Array<string | number>> = [];
  if (dest.syncMode !== 'append') {
    values.push(columns);
  }
  for (const row of rows) {
    values.push(
      columns.map((col) => {
        const val = row[col];
        if (val === null || val === undefined) return '';
        if (typeof val === 'number') return val;
        return String(val);
      })
    );
  }

  const encodedRange = encodeURIComponent(`'${sheetName}'!A1`);

  if (dest.syncMode === 'append') {
    const appendRes = await fetch(
      `${baseUrl}/values/${encodedRange}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ values }),
      }
    );
    if (!appendRes.ok) {
      const errText = await appendRes.text();
      throw new Error(`Google Sheets append failed (${appendRes.status}): ${errText.slice(0, 240)}`);
    }
  } else {
    // Clear tab before writing
    await fetch(`${baseUrl}/values/${encodeURIComponent(`'${sheetName}'!A:ZZ`)}:clear`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });

    const updateRes = await fetch(`${baseUrl}/values/${encodedRange}?valueInputOption=USER_ENTERED`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ values }),
    });
    if (!updateRes.ok) {
      const errText = await updateRes.text();
      throw new Error(`Google Sheets update failed (${updateRes.status}): ${errText.slice(0, 240)}`);
    }
  }

  return rows.length;
}
