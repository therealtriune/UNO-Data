import type {
  BudgetSheetSummary,
  ConnectorId,
  NormalizedBudgetRow,
} from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import type { Repository, StoredBudgetSheet } from '../db/repository.js';
import {
  getGoogleServiceAccountAccessToken,
  refreshGoogleOAuthToken,
} from '../destinations/google-auth.js';
import { safeFetch } from './ssrf-guard.js';

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

export interface MatrixCell {
  value: string;
  /** Optional background color hex (uppercase #RRGGBB) when fetched via Google Sheets API grid data. */
  bgHex?: string | null;
}

export interface CampaignMapTarget {
  campaign: string;
  source?: ConnectorId;
  channelType?: string;
}

/**
 * Parse strings like "$ 1,250.00", "1500", "$ - .00", "-" into numeric dollars.
 */
export function parseCurrencyCell(raw: unknown): number {
  if (raw === null || raw === undefined) return 0;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  const cleaned = String(raw).replace(/[$,\s]/g, '').trim();
  if (!cleaned || cleaned === '-' || cleaned === '-.00' || cleaned === '--') return 0;
  const val = Number(cleaned);
  return Number.isFinite(val) ? val : 0;
}

/**
 * Convert column header like "July 26", "Sept 26", "Dec 2026", "2026-12", "Jan '27" into "YYYY-MM".
 */
export function parseMonthHeader(raw: string): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;

  // Exact ISO month: 2026-12
  const iso = s.match(/^(\d{4})-(\d{1,2})$/);
  if (iso) {
    const m = Number(iso[2]);
    if (m >= 1 && m <= 12) return `${iso[1]}-${String(m).padStart(2, '0')}`;
  }

  // Month name + 2- or 4-digit year: "July 26", "Sept '26", "Dec 2026", "Jan-27"
  const named = s.match(/^([A-Za-z]+)\.?\s*['\-/\s]\s*(\d{2}|\d{4})$/);
  if (named) {
    const m = MONTH_NAME_MAP[named[1].toLowerCase()];
    if (m) {
      let y = Number(named[2]);
      if (y < 100) y += 2000;
      if (y >= 2000 && y <= 2100) {
        return `${y}-${String(m).padStart(2, '0')}`;
      }
    }
  }

  return null;
}

/**
 * True when a spreadsheet cell background looks neutral grey (e.g. Google Sheets #B7B7B7 / #CCCCCC / #D9D9D9),
 * skipping pure white (#FFFFFF) and warm/tinted highlight colors.
 */
export function isGreyBackgroundHex(hex?: string | null): boolean {
  if (!hex) return false;
  const clean = hex.replace(/^#/, '').toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(clean)) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  // Neutral saturation (r ≈ g ≈ b) and distinctly darker than white (<= 225)
  return max - min <= 14 && max <= 225 && min >= 90;
}

/**
 * Convert an RFC 4180 CSV document into MatrixCell[][] rows.
 */
export function parseCsvToMatrix(csvText: string): MatrixCell[][] {
  const rows: MatrixCell[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      // ignore CR, handle on LF or EOF
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row.map((value) => ({ value })));
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row.map((value) => ({ value })));
  }
  return rows;
}

function rgbFloatToHex(color?: { red?: number; green?: number; blue?: number } | null): string | null {
  if (!color) return null;
  const toByte = (v?: number) => Math.max(0, Math.min(255, Math.round((Number(v ?? 0)) * 255)));
  const r = toByte(color.red);
  const g = toByte(color.green);
  const b = toByte(color.blue);
  if (r === 255 && g === 255 && b === 255) return null;
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`.toUpperCase();
}

function resolveCampaignTarget(
  sheetName: string,
  campaignMap: BudgetSheetSummary['campaignMap'],
  defaultSource: ConnectorId
): CampaignMapTarget {
  const clean = sheetName.trim();
  const mapped = campaignMap[clean] ?? campaignMap[clean.toLowerCase()];
  if (typeof mapped === 'string' && mapped.trim()) {
    return {
      campaign: mapped.trim(),
      source: defaultSource,
    };
  }
  if (mapped && typeof mapped === 'object' && mapped.campaign) {
    return {
      campaign: mapped.campaign.trim(),
      source: mapped.source || defaultSource,
      channelType: mapped.channelType,
    };
  }
  // If already a slug (e.g. keck_cvi), preserve verbatim; otherwise normalize cleanly
  if (/^[a-z0-9_-]+$/i.test(clean) && clean.includes('_')) {
    return { campaign: clean, source: defaultSource };
  }
  const slug = clean
    .toLowerCase()
    .replace(/\[([^\]]+)\]/g, ' $1 ')
    .replace(/[()&/+]/g, ' ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return { campaign: slug || clean, source: defaultSource };
}

function inferChannelTypeFromCampaign(campaign: string, explicit?: string): string {
  if (explicit) return explicit;
  const c = campaign.toLowerCase();
  if (c.includes('youtube')) return 'YouTube';
  if (c.includes('pmax')) return 'Performance Max';
  if (c.includes('meta') || c.includes('neuro |') || c.includes('neuro_fb')) return 'Meta Awareness';
  return 'Paid Search';
}

const SKIP_ROW_PATTERNS = [
  /^recommended budget total/i,
  /^youtube total/i,
  /^grand total/i,
  /^total\b/i,
  /^q[1-4]\s+total/i,
  /^sub\s*total/i,
  /^campaign$/i,
];

/**
 * Parse a "Daily Budget (Upload)" sheet tab into a map of campaign -> daily budget ($).
 */
export function parseDailyUploadMatrix(matrix: MatrixCell[][]): Record<string, number> {
  const out: Record<string, number> = {};
  for (let r = 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!row || row.length < 2) continue;
    const campaign = String(row[0]?.value || '').trim();
    if (!campaign || SKIP_ROW_PATTERNS.some((re) => re.test(campaign))) continue;
    const val = parseCurrencyCell(row[1]?.value);
    if (val > 0 && out[campaign] === undefined) {
      out[campaign] = Number(val.toFixed(2));
    }
  }
  return out;
}

/**
 * Pure parser converting a monthly budget matrix (FY24/FY25/FY26/FY27 style) + optional daily upload map
 * into normalized monthly budget rows with greyed-out inactive detection and `endsAfterMonth` flags.
 */
export function parseBudgetSheetMatrix(params: {
  matrix: MatrixCell[][];
  dailyUploadMap?: Record<string, number>;
  campaignMap?: BudgetSheetSummary['campaignMap'];
  defaultSource?: ConnectorId;
  defaultAccountName?: string | null;
  currency?: string;
}): NormalizedBudgetRow[] {
  const {
    matrix,
    dailyUploadMap = {},
    campaignMap = {},
    defaultSource = 'google_ads',
    defaultAccountName = null,
    currency = 'USD',
  } = params;

  // Locate header row containing >= 2 parseable month labels (e.g. July 26, Aug 26, ..., Dec 26)
  let headerRowIdx = -1;
  const monthCols: Array<{ col: number; month: string }> = [];
  for (let r = 0; r < Math.min(matrix.length, 10); r++) {
    const found: Array<{ col: number; month: string }> = [];
    const row = matrix[r] || [];
    for (let c = 0; c < row.length; c++) {
      const parsed = parseMonthHeader(row[c]?.value || '');
      if (parsed) found.push({ col: c, month: parsed });
    }
    if (found.length >= 2) {
      headerRowIdx = r;
      monthCols.push(...found);
      break;
    }
  }

  if (headerRowIdx === -1 || monthCols.length === 0) {
    throw new Error('Could not find monthly budget headers (e.g. "July 26", "Dec 26", "2026-12") in the first 10 rows.');
  }

  // Sort month columns chronologically so `endsAfterMonth` detection is exact
  monthCols.sort((a, b) => a.month.localeCompare(b.month));

  const results: NormalizedBudgetRow[] = [];
  const seenKeys = new Set<string>();

  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const row = matrix[r] || [];
    const rawName = String(row[0]?.value || '').trim();
    if (!rawName) continue;
    if (SKIP_ROW_PATTERNS.some((re) => re.test(rawName))) continue;

    // Skip duplicate alt-rows once a campaign has already been emitted (keep first/primary active row)
    const target = resolveCampaignTarget(rawName, campaignMap, defaultSource);
    const channelType = inferChannelTypeFromCampaign(target.campaign, target.channelType);
    const sheetDailyUpload = dailyUploadMap[target.campaign] ?? dailyUploadMap[rawName] ?? 0;

    // Extract per-month entries for this row to detect greyed-out cells & endsAfterMonth
    const monthEntries = monthCols.map(({ col, month }) => {
      const cell = row[col];
      const amount = parseCurrencyCell(cell?.value);
      const greyed = isGreyBackgroundHex(cell?.bgHex);
      return { month, amount: Number(amount.toFixed(2)), greyed };
    });

    // Skip rows with zero across the entire sheet only if they are also greyed or below a blank section gap?
    // Keep them marked isActive: false so dashboards can display greyed-out no-budget rows!
    const lastActiveMonth = [...monthEntries].reverse().find((m) => m.amount > 0 && !m.greyed)?.month ?? null;

    for (let i = 0; i < monthEntries.length; i++) {
      const entry = monthEntries[i];
      const key = `${target.source}|${target.campaign}|${entry.month}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      const isActive = entry.amount > 0 && !entry.greyed;
      const nextEntry = monthEntries[i + 1];
      const endsAfterMonth =
        isActive && nextEntry && (nextEntry.amount <= 0 || nextEntry.greyed) ? entry.month : null;

      results.push({
        source: target.source || defaultSource,
        accountId: '',
        accountName: defaultAccountName || '',
        campaign: target.campaign,
        sheetName: rawName,
        month: entry.month,
        monthlyBudget: isActive ? entry.amount : 0,
        sheetDailyUpload: isActive ? sheetDailyUpload : 0,
        currency,
        channelType,
        isActive,
        endsAfterMonth,
        budgetSource: 'google_sheet',
        raw: {
          sheetTabRow: r + 1,
          greyedOut: entry.greyed,
          lastActiveMonth,
          rawAmount: entry.amount,
        },
      });
    }
  }

  return results;
}

async function resolveSheetAccessToken(
  sheet: StoredBudgetSheet,
  config: AppConfig
): Promise<string | null> {
  if (sheet.authMode === 'public_csv') return null;
  if (sheet.secretConfig.serviceAccountJson) {
    const auth = await getGoogleServiceAccountAccessToken(sheet.secretConfig.serviceAccountJson, [
      'https://www.googleapis.com/auth/spreadsheets.readonly',
    ]);
    return auth.accessToken;
  }
  if (
    sheet.secretConfig.refreshToken &&
    config.oauth.google.clientId &&
    config.oauth.google.clientSecret
  ) {
    return refreshGoogleOAuthToken({
      clientId: config.oauth.google.clientId,
      clientSecret: config.oauth.google.clientSecret,
      refreshToken: String(sheet.secretConfig.refreshToken),
    });
  }
  if (sheet.secretConfig.accessToken) {
    return String(sheet.secretConfig.accessToken);
  }
  throw new Error(
    `Budget sheet "${sheet.name}" uses authMode "${sheet.authMode}" but has no valid credentials configured.`
  );
}

async function fetchTabMatrixViaApi(
  spreadsheetId: string,
  tabName: string,
  token: string,
  includeColors: boolean
): Promise<MatrixCell[][]> {
  const encodedRange = encodeURIComponent(`'${tabName}'!A1:R100`);
  if (includeColors) {
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?ranges=${encodedRange}&includeGridData=true&fields=sheets.data.rowData.values(formattedValue,effectiveFormat.backgroundColor)`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Google Sheets grid read failed (${res.status}) for tab "${tabName}": ${txt.slice(0, 200)}`);
    }
    const body = (await res.json()) as {
      sheets?: Array<{
        data?: Array<{
          rowData?: Array<{
            values?: Array<{
              formattedValue?: string;
              effectiveFormat?: { backgroundColor?: { red?: number; green?: number; blue?: number } };
            }>;
          }>;
        }>;
      }>;
    };
    const rowData = body.sheets?.[0]?.data?.[0]?.rowData || [];
    return rowData.map((r) =>
      (r.values || []).map((cell) => ({
        value: String(cell.formattedValue ?? ''),
        bgHex: rgbFloatToHex(cell.effectiveFormat?.backgroundColor),
      }))
    );
  }

  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodedRange}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Google Sheets values read failed (${res.status}) for tab "${tabName}": ${txt.slice(0, 200)}`);
  }
  const body = (await res.json()) as { values?: string[][] };
  return (body.values || []).map((row) => row.map((v) => ({ value: String(v ?? '') })));
}

async function fetchTabMatrixViaPublicCsv(spreadsheetId: string, tabName: string): Promise<MatrixCell[][]> {
  const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
    spreadsheetId
  )}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tabName)}`;
  const res = await safeFetch(url, { headers: { Accept: 'text/csv' } });
  if (!res.ok) {
    throw new Error(`Public CSV fetch failed (${res.status}) for tab "${tabName}". Ensure the sheet is shared or configure Google auth.`);
  }
  const text = await res.text();
  return parseCsvToMatrix(text);
}

/**
 * Fetch and sync one configured Google Sheet budget source into `campaign_budgets`.
 */
export async function syncBudgetSheet(
  repo: Repository,
  config: AppConfig,
  sheet: StoredBudgetSheet
): Promise<{ rowsUpserted: number; months: string[] }> {
  try {
    const token = await resolveSheetAccessToken(sheet, config);
    const mainMatrix = token
      ? await fetchTabMatrixViaApi(sheet.spreadsheetId, sheet.sheetTab, token, true)
      : await fetchTabMatrixViaPublicCsv(sheet.spreadsheetId, sheet.sheetTab);

    let dailyUploadMap: Record<string, number> = {};
    if (sheet.dailyUploadTab?.trim()) {
      try {
        const dailyMatrix = token
          ? await fetchTabMatrixViaApi(sheet.spreadsheetId, sheet.dailyUploadTab.trim(), token, false)
          : await fetchTabMatrixViaPublicCsv(sheet.spreadsheetId, sheet.dailyUploadTab.trim());
        dailyUploadMap = parseDailyUploadMatrix(dailyMatrix);
      } catch (err) {
        console.warn(
          `[budget-sync] Daily upload tab "${sheet.dailyUploadTab}" skipped:`,
          err instanceof Error ? err.message : String(err)
        );
      }
    }

    const parsedRows = parseBudgetSheetMatrix({
      matrix: mainMatrix,
      dailyUploadMap,
      campaignMap: sheet.campaignMap,
      defaultSource: sheet.defaultSource,
      defaultAccountName: sheet.defaultAccountName,
    });

    const rowsUpserted = await repo.upsertCampaignBudgets(sheet.workspaceId, parsedRows);
    const months = Array.from(new Set(parsedRows.map((r) => r.month).filter(Boolean))).sort();
    await repo.markBudgetSheetSync(sheet.id, { status: 'success', lastError: null });
    return { rowsUpserted, months };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await repo.markBudgetSheetSync(sheet.id, { status: 'error', lastError: message });
    throw err;
  }
}

export async function syncAllEnabledBudgetSheets(
  repo: Repository,
  config: AppConfig,
  workspaceId?: string
): Promise<{ synced: number; failed: number; errors: string[] }> {
  const sheets = await repo.listStoredBudgetSheets(workspaceId, true);
  let synced = 0;
  let failed = 0;
  const errors: string[] = [];
  for (const sheet of sheets) {
    try {
      await syncBudgetSheet(repo, config, sheet);
      synced++;
    } catch (err) {
      failed++;
      errors.push(`${sheet.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { synced, failed, errors };
}
