import { Router, type Request, type Response } from 'express';
import { CONNECTOR_LIST } from '../../shared/connectors.js';
import {
  DASHBOARD_DIMENSIONS,
  DASHBOARD_METRICS,
  DEFAULT_DASHBOARD_THEME,
  type DashboardLayoutMode,
} from '../../shared/dashboards.js';
import { FIELD_CATALOG, resolveDateRange } from '../../shared/fields.js';
import type { ConnectorId, DatePreset, NormalizedBudgetRow } from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import type { Repository } from '../db/repository.js';
import { executeAiSdkQuery } from '../services/ai-sdk-query.js';
import {
  enforceApiKeyDataScope,
  hasApiKeyPermission,
  isDashboardAllowedByKey,
  isRecordAllowedByKey,
  type RequiredPermission,
  type VerifiedApiKey,
} from '../services/api-key-auth.js';
import { AnomalyAndMmmService } from '../services/anomaly-service.js';
import { AttributionService } from '../services/attribution-service.js';
import { syncBudgetSheet } from '../services/budget-sync-service.js';
import { QueryService } from '../services/query-service.js';
import type { SyncEngine } from '../services/sync-engine.js';

const MCP_SERVER_INFO = {
  name: 'uno-data',
  version: '1.0.0',
};

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'list_accounts',
    description:
      'List all connected marketing, analytics, commerce, and CRM accounts in UNO Data along with client tags, platform IDs, sync status, row counts, and last sync timestamps.',
    inputSchema: {
      type: 'object',
      properties: {
        source: {
          type: 'string',
          description: 'Optional connector ID filter (e.g. meta_ads, google_ads, ga4, mailchimp).',
        },
        client: {
          type: 'string',
          description: 'Optional client name filter (case-insensitive substring match).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_overview',
    description:
      'Get blended cross-channel marketing KPIs, period-over-period comparisons (previousKpis), daily trend series, and breakdowns by platform and account.',
    inputSchema: {
      type: 'object',
      properties: {
        date_preset: {
          type: 'string',
          description: 'Date preset: last_7d, last_14d, last_30d, last_90d, mtd, last_month, ytd (default: last_30d).',
        },
        date_from: { type: 'string', description: 'Optional ISO start date (YYYY-MM-DD).' },
        date_to: { type: 'string', description: 'Optional ISO end date (YYYY-MM-DD).' },
        sources: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional list of connector IDs to include (e.g. ["meta_ads", "google_ads"]).',
        },
        accounts: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional list of account names or account IDs to filter by.',
        },
        clients: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional list of client names to filter by.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'query_metrics',
    description:
      `Query normalized metrics across all ${CONNECTOR_LIST.length} UNO Data connectors with flexible grouping (date, source, account_name, client_name, campaign, adgroup_name, ad_name, channel), sorting, and automatic derived ratios (roas, ctr, cpc, cpa, cpl, cpm, engagement_rate, open_rate, etc.).`,
    inputSchema: {
      type: 'object',
      properties: {
        date_preset: { type: 'string', description: 'Date preset (default: last_30d).' },
        date_from: { type: 'string', description: 'Optional ISO start date (YYYY-MM-DD).' },
        date_to: { type: 'string', description: 'Optional ISO end date (YYYY-MM-DD).' },
        sources: { type: 'array', items: { type: 'string' }, description: 'Optional connector IDs.' },
        accounts: { type: 'array', items: { type: 'string' }, description: 'Optional account names or IDs.' },
        clients: { type: 'array', items: { type: 'string' }, description: 'Optional client names.' },
        group_by: {
          type: 'array',
          items: { type: 'string' },
          description: 'Dimensions to group by: date, source, account_name, client_name, campaign, adgroup_name, ad_name, channel.',
        },
        fields: {
          type: 'array',
          items: { type: 'string' },
          description: 'Specific dimensions/metrics to return (if omitted, returns standard metrics + derived ratios).',
        },
        sort_by: { type: 'string', description: 'Metric or dimension key to sort by (e.g. spend, revenue, date).' },
        sort_dir: { type: 'string', enum: ['asc', 'desc'], description: 'Sort direction (default: desc).' },
        limit: { type: 'number', description: 'Maximum rows to return (1-500, default: 50).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'query_breakdowns',
    description:
      'Query dimensional breakdowns (content/posts/videos, geo, device, placement, age_gender, search_term) across supported connectors.',
    inputSchema: {
      type: 'object',
      properties: {
        breakdown_type: {
          type: 'string',
          enum: ['content', 'geo', 'device', 'placement', 'age_gender', 'search_term'],
          description: 'Breakdown segment type to query. Use "content" for individual posts, Reels, Shorts, and videos.',
        },
        date_preset: { type: 'string', description: 'Date preset (default: last_30d).' },
        date_from: { type: 'string', description: 'Optional ISO start date (YYYY-MM-DD).' },
        date_to: { type: 'string', description: 'Optional ISO end date (YYYY-MM-DD).' },
        sources: { type: 'array', items: { type: 'string' } },
        accounts: { type: 'array', items: { type: 'string' } },
        clients: { type: 'array', items: { type: 'string' } },
        group_by: {
          type: 'array',
          items: { type: 'string' },
          description: 'Grouping columns such as ["dimension_1"] or ["dimension_1", "dimension_2"].',
        },
        sort_by: { type: 'string', description: 'Optional sort field (e.g. spend, impressions, clicks).' },
        sort_dir: { type: 'string', enum: ['asc', 'desc'] },
        limit: { type: 'number', description: 'Maximum rows to return (1-200, default: 25).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'list_dashboards',
    description:
      'List all saved UNO Data Studio widget dashboards and AI HTML dashboards with their IDs, slugs, live URLs, client/account scopes, and layout modes.',
    inputSchema: {
      type: 'object',
      properties: {
        render_mode: {
          type: 'string',
          enum: ['studio_widgets', 'ai_html'],
          description: 'Optional filter by dashboard type.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_dashboard_summary',
    description:
      'Fetch a specific dashboard configuration plus its live scoped KPI summary, previous-period comparison, and source/account breakdown.',
    inputSchema: {
      type: 'object',
      properties: {
        dashboard_id: { type: 'string', description: 'Dashboard ID (from list_dashboards) or slug.' },
        date_preset: { type: 'string', description: 'Optional date preset override.' },
        date_from: { type: 'string', description: 'Optional ISO start date.' },
        date_to: { type: 'string', description: 'Optional ISO end date.' },
        include_html: {
          type: 'boolean',
          description: 'When true, include the saved htmlCode and description for AI HTML dashboards.',
        },
      },
      required: ['dashboard_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'upsert_ai_dashboard',
    description:
      'Create a new AI HTML Dashboard or update an existing AI Dashboard with live HTML/CSS/Chart.js code wired to the window.UNO live data SDK. Returns the saved dashboard ID and live preview URL.',
    inputSchema: {
      type: 'object',
      properties: {
        dashboard_id: {
          type: 'string',
          description: 'Optional existing dashboard ID to update. Omit to create a new AI Dashboard.',
        },
        title: { type: 'string', description: 'Dashboard title (required when creating a new dashboard).' },
        description: { type: 'string', description: 'Optional short summary.' },
        html_code: {
          type: 'string',
          description: 'Complete standalone HTML document (<!DOCTYPE html>...</html>) using window.UNO for live data.',
        },
        client_scope: { type: 'string', description: 'Optional client name scope.' },
        account_scope: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional list of account names or IDs to lock this dashboard to.',
        },
        layout_mode: {
          type: 'string',
          enum: ['landscape_16_9', 'portrait_letter'],
          description: 'Preferred PDF/presentation layout (default: landscape_16_9).',
        },
        default_date_preset: { type: 'string', description: 'Default date preset (default: last_30d).' },
      },
      required: ['html_code'],
      additionalProperties: false,
    },
  },
  {
    name: 'trigger_sync',
    description:
      'Trigger an immediate data sync for a specific connection ID, or for all active connections matching a source or client.',
    inputSchema: {
      type: 'object',
      properties: {
        connection_id: { type: 'string', description: 'Specific connection ID to sync.' },
        source: { type: 'string', description: 'Optional connector ID to sync all matching connections.' },
        client: { type: 'string', description: 'Optional client name to sync all matching connections.' },
        lookback_days: { type: 'number', description: 'Optional lookback days override (1-365).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'list_supported_connectors',
    description: `List all ${CONNECTOR_LIST.length} data source connectors supported by UNO Data with categories and auth capabilities.`,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'get_budgets',
    description:
      'Query monthly campaign budgets synced from Google Sheets merged with live platform daily budgets (e.g. Google Ads campaign_budget.amount_micros) for a given YYYY-MM month.',
    inputSchema: {
      type: 'object',
      properties: {
        month: { type: 'string', description: 'Optional month in YYYY-MM format (defaults to current month or latest synced month).' },
        sources: { type: 'array', items: { type: 'string' }, description: 'Optional source filter (e.g. ["google_ads"]).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'list_budget_sheets',
    description: 'List configured Google Sheet budget sources for the current workspace (secrets redacted).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'upsert_budget_sheet',
    description:
      'Create or update a Google Sheet budget sync configuration (supports service_account, oauth, or public_csv) and optionally trigger an immediate sync.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Optional existing budget sheet ID to update.' },
        name: { type: 'string', description: 'Human-readable name for the budget sheet.' },
        spreadsheet_id: { type: 'string', description: 'Google Spreadsheet ID from the sheet URL.' },
        sheet_tab: { type: 'string', description: 'Exact tab name containing monthly budget columns (e.g. "USC Keck Recommended Budgets FY27").' },
        daily_upload_tab: { type: 'string', description: 'Optional tab name for daily budget uploads (e.g. "Daily Budget (Upload)").' },
        default_source: { type: 'string', description: 'Default connector source (default: google_ads).' },
        default_account_name: { type: 'string', description: 'Optional account name to scope these budgets to.' },
        campaign_map: { type: 'object', description: 'Optional map of sheet campaign names to platform campaign slugs (or { campaign, source, channelType }).' },
        auth_mode: { type: 'string', enum: ['service_account', 'oauth', 'public_csv'], description: 'Auth method used to read the Google Sheet.' },
        secret_config: { type: 'object', description: 'Optional credentials ({ serviceAccountJson } or { refreshToken }). Stored encrypted at rest.' },
        sync_enabled: { type: 'boolean', description: 'Whether daily scheduled sync is enabled (default: true).' },
        sync_now: { type: 'boolean', description: 'Run an immediate sync after saving (default: false).' },
      },
      required: ['name', 'spreadsheet_id', 'sheet_tab'],
      additionalProperties: false,
    },
  },
  {
    name: 'sync_budget_sheet',
    description: 'Trigger an immediate sync for a configured Google Sheet budget source by ID.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Budget sheet ID returned by list_budget_sheets / upsert_budget_sheet.' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'upsert_budget_rows',
    description: 'Upsert normalized monthly or daily campaign budget rows directly into the workspace campaign_budgets table.',
    inputSchema: {
      type: 'object',
      properties: {
        rows: {
          type: 'array',
          description: 'Normalized budget rows to upsert.',
          items: {
            type: 'object',
            properties: {
              source: { type: 'string' },
              accountId: { type: 'string' },
              accountName: { type: 'string' },
              campaign: { type: 'string' },
              sheetName: { type: 'string' },
              month: { type: 'string', description: 'YYYY-MM or empty string for platform daily snapshot.' },
              monthlyBudget: { type: 'number' },
              sheetDailyUpload: { type: 'number' },
              platformDailyBudget: { type: 'number' },
              currency: { type: 'string' },
              channelType: { type: 'string' },
              isActive: { type: 'boolean' },
              endsAfterMonth: { type: 'string' },
              budgetSource: { type: 'string', enum: ['google_sheet', 'google_ads_api', 'merged'] },
              raw: { type: 'object' },
            },
            required: ['source', 'campaign', 'month'],
          },
        },
      },
      required: ['rows'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_attribution_summary',
    description:
      'Get Attribution Lite executive summary: MER, aMER (new-customer MER), blended CAC & nCAC, new vs. returning customer split, Platform-Reported vs. Verified first-party commerce revenue over-reporting gap, and channel/campaign UTM & Click-ID reconciliation.',
    inputSchema: {
      type: 'object',
      properties: {
        date_preset: { type: 'string', description: 'Date preset (default: last_30d).' },
        date_from: { type: 'string', description: 'Optional ISO start date (YYYY-MM-DD).' },
        date_to: { type: 'string', description: 'Optional ISO end date (YYYY-MM-DD).' },
        sources: { type: 'array', items: { type: 'string' }, description: 'Optional connector IDs.' },
        accounts: { type: 'array', items: { type: 'string' }, description: 'Optional account names or IDs.' },
        clients: { type: 'array', items: { type: 'string' }, description: 'Optional client names.' },
        reporting_currency: { type: 'string', description: 'Optional 3-letter reporting currency (e.g. USD, EUR, CAD).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_creative_fatigue',
    description:
      'Detect fatigued paid media ads by comparing recent 7d vs. prior 7d CTR drops, CPM inflation, CPA creep, and high audience frequency, ranked by fatigue score and spend at risk.',
    inputSchema: {
      type: 'object',
      properties: {
        date_preset: { type: 'string', description: 'Date preset (default: last_30d).' },
        date_from: { type: 'string', description: 'Optional ISO start date (YYYY-MM-DD).' },
        date_to: { type: 'string', description: 'Optional ISO end date (YYYY-MM-DD).' },
        sources: { type: 'array', items: { type: 'string' }, description: 'Optional paid media connector IDs.' },
        accounts: { type: 'array', items: { type: 'string' } },
        clients: { type: 'array', items: { type: 'string' } },
        min_spend: { type: 'number', description: 'Minimum recent spend threshold (default: 10).' },
        limit: { type: 'number', description: 'Maximum ads to return (1-200, default: 30).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_anomalies_and_pacing',
    description:
      'Detect daily paid-media anomalies (zero-spend outages, +/-40% spend spikes/drops, CPA spikes, ROAS drops, critical creative fatigue) and month-to-date spend pacing projections by client.',
    inputSchema: {
      type: 'object',
      properties: {
        as_of_date: { type: 'string', description: 'Optional ISO date to evaluate (YYYY-MM-DD, defaults to yesterday UTC).' },
        sources: { type: 'array', items: { type: 'string' } },
        accounts: { type: 'array', items: { type: 'string' } },
        clients: { type: 'array', items: { type: 'string' } },
        reporting_currency: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'export_mmm_dataset',
    description:
      'Export a wide-format weekly (or daily) Marketing Mix Modeling dataset ready for Google Meridian or Meta Robyn with FX-normalized verified revenue, orders, per-channel spend & impressions, and organic/email controls.',
    inputSchema: {
      type: 'object',
      properties: {
        date_preset: { type: 'string', description: 'Date preset (default: last_90d).' },
        date_from: { type: 'string' },
        date_to: { type: 'string' },
        granularity: { type: 'string', enum: ['weekly', 'daily'], description: 'Time bucket grain (default: weekly ISO Monday).' },
        accounts: { type: 'array', items: { type: 'string' } },
        clients: { type: 'array', items: { type: 'string' } },
        reporting_currency: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
];

const MCP_RESOURCES = [
  {
    uri: 'uno://accounts',
    name: 'Connected Accounts & Clients',
    description: 'Live inventory of all connected platforms, client names, account IDs, and sync status in UNO Data.',
    mimeType: 'application/json',
  },
  {
    uri: 'uno://schema',
    name: 'UNO Data Metrics & Dimensions Schema',
    description: 'Complete catalog of queryable metrics, derived ratios, dimensions, and breakdown types.',
    mimeType: 'application/json',
  },
];

function extractApiKey(req: Request): { value: string; fromQuery: boolean } | null {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    const token = auth.slice(7).trim();
    if (token) return { value: token, fromQuery: false };
  }
  const headerKey = req.headers['x-api-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) {
    return { value: headerKey.trim(), fromQuery: false };
  }
  if (typeof req.query.api_key === 'string' && req.query.api_key.trim()) {
    return { value: req.query.api_key.trim(), fromQuery: true };
  }
  return null;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const cleaned = value.map((v) => String(v).trim()).filter(Boolean);
  return cleaned.length > 0 ? cleaned : undefined;
}

function sortRows(
  rows: Array<Record<string, unknown>>,
  sortBy?: string,
  sortDir: 'asc' | 'desc' = 'desc',
  groupBy?: string[]
): Array<Record<string, unknown>> {
  const key = sortBy?.trim();
  if (!key) {
    if (groupBy && groupBy.length === 1 && groupBy[0] === 'date') {
      return [...rows].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    }
    return rows;
  }
  const dir = sortDir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const av = a[key];
    const bv = b[key];
    if (key === 'date' || (typeof av === 'string' && typeof bv === 'string')) {
      return String(av || '').localeCompare(String(bv || '')) * dir;
    }
    return (Number(av || 0) - Number(bv || 0)) * dir;
  });
}

function rpcOk(id: string | number | null, result: unknown) {
  return { jsonrpc: '2.0', id, result };
}

function rpcError(id: string | number | null, code: number, message: string, data?: unknown) {
  return {
    jsonrpc: '2.0',
    id,
    error: data !== undefined ? { code, message, data } : { code, message },
  };
}

const TOOL_REQUIRED_PERMISSION: Record<string, RequiredPermission> = {
  list_accounts: 'metrics:read',
  get_overview: 'metrics:read',
  query_metrics: 'metrics:read',
  query_breakdowns: 'metrics:read',
  list_supported_connectors: 'metrics:read',
  get_budgets: 'metrics:read',
  list_budget_sheets: 'metrics:read',
  get_attribution_summary: 'metrics:read',
  get_creative_fatigue: 'metrics:read',
  get_anomalies_and_pacing: 'metrics:read',
  export_mmm_dataset: 'metrics:read',
  list_dashboards: 'dashboards:read',
  get_dashboard_summary: 'dashboards:read',
  upsert_ai_dashboard: 'dashboards:write',
  trigger_sync: 'sync:write',
  upsert_budget_sheet: 'sync:write',
  sync_budget_sheet: 'sync:write',
  upsert_budget_rows: 'sync:write',
};

class McpPermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'McpPermissionError';
  }
}

export function createMcpRouter(repo: Repository, syncEngine: SyncEngine, config: AppConfig): Router {
  const router = Router();
  const queryService = new QueryService(repo);
  const attributionService = new AttributionService(repo);
  const anomalyService = new AnomalyAndMmmService(repo);

  // Explicit CORS headers for MCP clients (Mcp-Session-Id & MCP-Protocol-Version)
  router.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-API-Key, Mcp-Session-Id, MCP-Protocol-Version, Accept'
    );
    res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, MCP-Protocol-Version, WWW-Authenticate');
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    return next();
  });

  async function authenticate(req: Request, res: Response): Promise<VerifiedApiKey | null> {
    const metadataUrl = `${config.appUrl.replace(/\/+$/, '')}/.well-known/oauth-protected-resource`;
    const extracted = extractApiKey(req);
    if (!extracted) {
      res.setHeader(
        'WWW-Authenticate',
        `Bearer resource_metadata="${metadataUrl}", scope="mcp:read"`
      );
      res.status(401).json({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32001,
          message:
            'Authentication required. Connect via MCP OAuth 2.1 sign-in or send Authorization: Bearer YOUR_API_KEY.',
        },
      });
      return null;
    }

    if (extracted.fromQuery && !config.allowQueryApiKey) {
      res.status(401).json({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32001,
          message:
            'Query parameter ?api_key= is deprecated for security. Send Authorization: Bearer YOUR_API_KEY or the x-api-key header.',
        },
      });
      return null;
    }

    const rawKey = extracted.value;
    const verified =
      (await repo.verifyApiKey(rawKey)) ||
      (await repo.mcpOAuth.verifyAccessToken(rawKey));

    if (!verified) {
      res.setHeader(
        'WWW-Authenticate',
        `Bearer error="invalid_token", resource_metadata="${metadataUrl}", scope="mcp:read"`
      );
      res.status(401).json({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32001,
          message: 'Invalid, expired, or revoked UNO Data MCP token or API key.',
        },
      });
      return null;
    }

    const policy = await repo.auth.getWorkspaceSecurityPolicy(verified.workspaceId);
    if (policy.allowMcpAccess === false) {
      res.status(403).json({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32003,
          message: 'MCP access is disabled by this workspace security policy.',
        },
      });
      return null;
    }
    if (extracted.fromQuery && !policy.allowQueryApiKey) {
      res.status(401).json({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32001,
          message:
            'Query parameter ?api_key= is disabled for this workspace. Send Authorization: Bearer YOUR_API_KEY or the x-api-key header.',
        },
      });
      return null;
    }
    return verified;
  }

  function assertToolPermission(key: VerifiedApiKey, toolName: string): void {
    const required = TOOL_REQUIRED_PERMISSION[toolName];
    if (!required) {
      throw new Error(`Unknown tool: ${toolName}`);
    }
    if (!hasApiKeyPermission(key.scopes, required)) {
      throw new McpPermissionError(
        `API key lacks required scope "${required}" to invoke tool "${toolName}". Generate or update an API key with "${required}" (or "mcp:write") in UNO Data -> Settings.`
      );
    }
  }

  function getAuthorizedTools(key: VerifiedApiKey): McpToolDefinition[] {
    return MCP_TOOLS.filter((tool) => {
      const required = TOOL_REQUIRED_PERMISSION[tool.name];
      return required ? hasApiKeyPermission(key.scopes, required) : false;
    });
  }

  async function callTool(name: string, args: Record<string, unknown>, key: VerifiedApiKey): Promise<unknown> {
    assertToolPermission(key, name);
    const workspaceId = key.workspaceId;

    switch (name) {
      case 'list_accounts': {
        const sourceFilter = typeof args.source === 'string' ? args.source.trim().toLowerCase() : '';
        const clientFilter = typeof args.client === 'string' ? args.client.trim().toLowerCase() : '';
        const [connections, syncedAccounts] = await Promise.all([
          repo.listConnections(workspaceId),
          repo.listSyncedAccounts(workspaceId),
        ]);

        const filteredConns = connections.filter((c) => {
          if (!isRecordAllowedByKey(key, c)) return false;
          if (sourceFilter && c.connectorId.toLowerCase() !== sourceFilter) return false;
          if (clientFilter && !(c.clientName || '').toLowerCase().includes(clientFilter)) return false;
          return true;
        });

        const filteredSynced = syncedAccounts.filter((a) => {
          if (!isRecordAllowedByKey(key, a)) return false;
          if (sourceFilter && a.source.toLowerCase() !== sourceFilter) return false;
          if (clientFilter && !(a.clientName || '').toLowerCase().includes(clientFilter)) return false;
          return true;
        });

        return {
          connectionCount: filteredConns.length,
          connections: filteredConns.map((c) => ({
            id: c.id,
            source: c.connectorId,
            name: c.name,
            accountId: c.accountId,
            accountName: c.accountName,
            clientName: c.clientName,
            currency: c.currency,
            status: c.status,
            rowCount: c.rowCount,
            lastSyncedAt: c.lastSyncedAt,
            lastError: c.lastError,
          })),
          syncedAccounts: filteredSynced,
        };
      }

      case 'get_overview': {
        const scoped = enforceApiKeyDataScope(key, {
          accounts: asStringArray(args.accounts),
          clients: asStringArray(args.clients),
        });
        if (!scoped.ok) throw new McpPermissionError(scoped.error);

        const datePreset = typeof args.date_preset === 'string' ? args.date_preset : 'last_30d';
        const ov = await queryService.getOverview(datePreset, {
          workspaceId,
          sources: asStringArray(args.sources),
          accounts: scoped.accounts,
          clients: scoped.clients,
          dateFrom: typeof args.date_from === 'string' ? args.date_from : undefined,
          dateTo: typeof args.date_to === 'string' ? args.date_to : undefined,
        });
        return {
          dateRange: ov.dateRange,
          kpis: ov.kpis,
          previousKpis: ov.previousKpis,
          bySource: ov.bySource,
          byAccount: ov.byAccount || [],
          byDate: ov.byDate,
        };
      }

      case 'get_attribution_summary': {
        const scoped = enforceApiKeyDataScope(key, {
          accounts: asStringArray(args.accounts),
          clients: asStringArray(args.clients),
        });
        if (!scoped.ok) throw new McpPermissionError(scoped.error);

        return attributionService.getAttributionSummary({
          workspaceId,
          datePreset: typeof args.date_preset === 'string' ? args.date_preset : 'last_30d',
          dateFrom: typeof args.date_from === 'string' ? args.date_from : undefined,
          dateTo: typeof args.date_to === 'string' ? args.date_to : undefined,
          sources: asStringArray(args.sources),
          accounts: scoped.accounts,
          clients: scoped.clients,
          reportingCurrency:
            typeof args.reporting_currency === 'string' ? args.reporting_currency : undefined,
        });
      }

      case 'get_creative_fatigue': {
        const scoped = enforceApiKeyDataScope(key, {
          accounts: asStringArray(args.accounts),
          clients: asStringArray(args.clients),
        });
        if (!scoped.ok) throw new McpPermissionError(scoped.error);

        return attributionService.getCreativeFatigue({
          workspaceId,
          datePreset: typeof args.date_preset === 'string' ? args.date_preset : 'last_30d',
          dateFrom: typeof args.date_from === 'string' ? args.date_from : undefined,
          dateTo: typeof args.date_to === 'string' ? args.date_to : undefined,
          sources: asStringArray(args.sources),
          accounts: scoped.accounts,
          clients: scoped.clients,
          minSpend: args.min_spend !== undefined ? Number(args.min_spend) : undefined,
          limit: args.limit !== undefined ? Number(args.limit) : 30,
        });
      }

      case 'get_anomalies_and_pacing': {
        const scoped = enforceApiKeyDataScope(key, {
          accounts: asStringArray(args.accounts),
          clients: asStringArray(args.clients),
        });
        if (!scoped.ok) throw new McpPermissionError(scoped.error);

        return anomalyService.getAnomaliesAndPacing({
          workspaceId,
          asOfDate: typeof args.as_of_date === 'string' ? args.as_of_date : undefined,
          sources: asStringArray(args.sources),
          accounts: scoped.accounts,
          clients: scoped.clients,
          reportingCurrency:
            typeof args.reporting_currency === 'string' ? args.reporting_currency : undefined,
        });
      }

      case 'export_mmm_dataset': {
        const scoped = enforceApiKeyDataScope(key, {
          accounts: asStringArray(args.accounts),
          clients: asStringArray(args.clients),
        });
        if (!scoped.ok) throw new McpPermissionError(scoped.error);

        return anomalyService.exportMmmDataset({
          workspaceId,
          datePreset: typeof args.date_preset === 'string' ? args.date_preset : 'last_90d',
          dateFrom: typeof args.date_from === 'string' ? args.date_from : undefined,
          dateTo: typeof args.date_to === 'string' ? args.date_to : undefined,
          granularity: args.granularity === 'daily' ? 'daily' : 'weekly',
          accounts: scoped.accounts,
          clients: scoped.clients,
          reportingCurrency:
            typeof args.reporting_currency === 'string' ? args.reporting_currency : undefined,
        });
      }

      case 'query_metrics': {
        const scoped = enforceApiKeyDataScope(key, {
          accounts: asStringArray(args.accounts),
          clients: asStringArray(args.clients),
        });
        if (!scoped.ok) throw new McpPermissionError(scoped.error);

        const datePreset = typeof args.date_preset === 'string' ? args.date_preset : 'last_30d';
        const groupBy = asStringArray(args.group_by);
        const fields = asStringArray(args.fields);
        const limit = Math.min(500, Math.max(1, Number(args.limit || 50)));
        const sortBy = typeof args.sort_by === 'string' ? args.sort_by : undefined;
        const sortDir = args.sort_dir === 'asc' ? 'asc' : 'desc';

        const res = await queryService.queryMetrics({
          workspaceId,
          sources: asStringArray(args.sources),
          accounts: scoped.accounts,
          clients: scoped.clients,
          datePreset,
          dateFrom: typeof args.date_from === 'string' ? args.date_from : undefined,
          dateTo: typeof args.date_to === 'string' ? args.date_to : undefined,
          fields,
          groupBy,
          limit: Math.min(1000, limit * 3),
        });

        const sorted = sortRows(res.rows, sortBy, sortDir, groupBy).slice(0, limit);
        return {
          dateRange: { from: res.dateFrom, to: res.dateTo },
          rowCount: sorted.length,
          fields: res.fields,
          rows: sorted,
        };
      }

      case 'query_breakdowns': {
        const scoped = enforceApiKeyDataScope(key, {
          accounts: asStringArray(args.accounts),
          clients: asStringArray(args.clients),
        });
        if (!scoped.ok) throw new McpPermissionError(scoped.error);

        const datePreset = typeof args.date_preset === 'string' ? args.date_preset : 'last_30d';
        const dateFromInput = typeof args.date_from === 'string' ? args.date_from : undefined;
        const dateToInput = typeof args.date_to === 'string' ? args.date_to : undefined;
        const { dateFrom, dateTo } = resolveDateRange(datePreset, dateFromInput, dateToInput);
        const breakdownTypes =
          typeof args.breakdown_type === 'string' && args.breakdown_type.trim()
            ? [args.breakdown_type.trim()]
            : undefined;
        const groupBy = asStringArray(args.group_by) || ['dimension_1'];
        const limit = Math.min(200, Math.max(1, Number(args.limit || 25)));
        const sortBy = typeof args.sort_by === 'string' ? args.sort_by : undefined;
        const sortDir = args.sort_dir === 'asc' ? 'asc' : 'desc';

        const res = await queryService.queryBreakdowns({
          workspaceId,
          breakdownTypes,
          sources: asStringArray(args.sources),
          accounts: scoped.accounts,
          clients: scoped.clients,
          dateFrom,
          dateTo,
          groupBy,
          limit: Math.min(500, limit * 3),
        });

        const sorted = sortRows(res.rows, sortBy, sortDir, groupBy).slice(0, limit);
        return {
          dateRange: { from: dateFrom, to: dateTo },
          rowCount: sorted.length,
          rows: sorted,
        };
      }

      case 'list_dashboards': {
        const mode =
          args.render_mode === 'ai_html' || args.render_mode === 'studio_widgets'
            ? args.render_mode
            : undefined;
        const dashboards = (await repo.listDashboards(mode, workspaceId)).filter((d) => isDashboardAllowedByKey(key, d));
        return {
          count: dashboards.length,
          dashboards: dashboards.map((d) => ({
            id: d.id,
            slug: d.slug,
            title: d.title,
            description: d.description,
            renderMode: d.renderMode,
            layoutMode: d.layoutMode,
            clientScope: d.clientScope,
            accountScope: d.accountScope,
            defaultDatePreset: d.defaultDatePreset,
            isPublicLink: d.isPublicLink,
            viewerUrl: `${config.appUrl}/d/${d.slug}`,
            updatedAt: d.updatedAt,
          })),
        };
      }

      case 'get_dashboard_summary': {
        const idOrSlug = typeof args.dashboard_id === 'string' ? args.dashboard_id.trim() : '';
        if (!idOrSlug) throw new Error('dashboard_id is required.');
        const byId = await repo.getDashboardById(idOrSlug, workspaceId);
        const bySlug = byId ? null : await repo.getDashboardBySlug(idOrSlug);
        const dash = byId || (bySlug && bySlug.workspaceId === workspaceId ? bySlug.dashboard : null);
        if (!dash) throw new Error(`Dashboard not found: ${idOrSlug}`);
        if (!isDashboardAllowedByKey(key, dash)) {
          throw new McpPermissionError(`API key does not have access to dashboard "${dash.title}".`);
        }

        const datePreset = typeof args.date_preset === 'string' ? args.date_preset : dash.defaultDatePreset;
        const summary = await executeAiSdkQuery(
          repo,
          {
            action: 'summary',
            datePreset,
            dateFrom: typeof args.date_from === 'string' ? args.date_from : undefined,
            dateTo: typeof args.date_to === 'string' ? args.date_to : undefined,
          },
          {
            workspaceId,
            dashboard: dash,
            datePreset,
            dateFrom: typeof args.date_from === 'string' ? args.date_from : undefined,
            dateTo: typeof args.date_to === 'string' ? args.date_to : undefined,
            enforcedClientScope: dash.clientScope,
            enforcedAccountScope: dash.accountScope,
          }
        );

        return {
          dashboard: {
            id: dash.id,
            slug: dash.slug,
            title: dash.title,
            renderMode: dash.renderMode,
            layoutMode: dash.layoutMode,
            clientScope: dash.clientScope,
            accountScope: dash.accountScope,
            viewerUrl: `${config.appUrl}/d/${dash.slug}`,
            ...(args.include_html === true
              ? {
                  description: dash.description,
                  htmlCode: dash.htmlCode,
                }
              : {}),
          },
          summary,
        };
      }

      case 'upsert_ai_dashboard': {
        const htmlCode = typeof args.html_code === 'string' ? args.html_code.trim() : '';
        if (!htmlCode || htmlCode.length < 20) {
          throw new Error('html_code must contain a valid HTML document.');
        }
        const existingId = typeof args.dashboard_id === 'string' ? args.dashboard_id.trim() : '';
        const layoutMode: DashboardLayoutMode =
          args.layout_mode === 'portrait_letter' ? 'portrait_letter' : 'landscape_16_9';
        let accountScope = asStringArray(args.account_scope);
        let clientScope =
          typeof args.client_scope === 'string' ? args.client_scope.trim() || null : undefined;

        if (existingId) {
          const existingDash = await repo.getDashboardById(existingId, workspaceId);
          if (!existingDash) throw new Error(`Dashboard not found: ${existingId}`);
          if (!isDashboardAllowedByKey(key, existingDash)) {
            throw new McpPermissionError(`API key cannot modify dashboard "${existingDash.title}" outside its allowed scope.`);
          }
          const nextClientScope = clientScope !== undefined ? clientScope : existingDash.clientScope;
          const nextAccountScope = accountScope !== undefined ? accountScope : existingDash.accountScope;
          if (!isDashboardAllowedByKey(key, { clientScope: nextClientScope, accountScope: nextAccountScope })) {
            throw new McpPermissionError('Cannot set dashboard client_scope or account_scope outside this API key’s restrictions.');
          }

          const updated = await repo.updateDashboard(
            existingId,
            {
              title: typeof args.title === 'string' && args.title.trim() ? args.title.trim() : undefined,
              description: typeof args.description === 'string' ? args.description : undefined,
              renderMode: 'ai_html',
              htmlCode,
              layoutMode: args.layout_mode ? layoutMode : undefined,
              clientScope,
              accountScope,
              defaultDatePreset:
                typeof args.default_date_preset === 'string'
                  ? (args.default_date_preset as DatePreset)
                  : undefined,
            },
            workspaceId
          );
          if (!updated) throw new Error(`Dashboard not found: ${existingId}`);
          return {
            action: 'updated',
            id: updated.id,
            slug: updated.slug,
            title: updated.title,
            studioUrl: `${config.appUrl}/ai-dashboards`,
            viewerUrl: `${config.appUrl}/d/${updated.slug}`,
          };
        }

        // Enforce key restrictions when creating a new dashboard
        if (key.allowedClients.length > 0 && !clientScope) {
          if (key.allowedClients.length === 1) {
            clientScope = key.allowedClients[0];
          } else {
            throw new McpPermissionError('client_scope is required when creating a dashboard with a client-scoped API key.');
          }
        }
        if (key.allowedAccounts.length > 0 && (!accountScope || accountScope.length === 0)) {
          accountScope = [...key.allowedAccounts];
        }
        if (!isDashboardAllowedByKey(key, { clientScope: clientScope ?? null, accountScope: accountScope || [] })) {
          throw new McpPermissionError('Cannot create a dashboard outside this API key’s client/account restrictions.');
        }

        const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : 'MCP AI Dashboard';
        const created = await repo.createDashboard({
          workspaceId,
          title,
          description:
            typeof args.description === 'string' && args.description.trim()
              ? args.description.trim()
              : 'Live AI Dashboard created via UNO Data MCP',
          clientScope: clientScope ?? null,
          accountScope: accountScope || [],
          defaultDatePreset: (typeof args.default_date_preset === 'string'
            ? args.default_date_preset
            : 'last_30d') as DatePreset,
          layoutMode,
          renderMode: 'ai_html',
          htmlCode,
          theme: { ...DEFAULT_DASHBOARD_THEME },
          pages: [],
        });

        return {
          action: 'created',
          id: created.id,
          slug: created.slug,
          title: created.title,
          studioUrl: `${config.appUrl}/ai-dashboards`,
          viewerUrl: `${config.appUrl}/d/${created.slug}`,
        };
      }

      case 'trigger_sync': {
        const connectionId = typeof args.connection_id === 'string' ? args.connection_id.trim() : '';
        const lookbackDays =
          args.lookback_days !== undefined
            ? Math.min(365, Math.max(1, Math.round(Number(args.lookback_days))))
            : undefined;

        if (connectionId) {
          const allConns = await repo.listConnections(workspaceId);
          const target = allConns.find((c) => c.id === connectionId);
          if (!target) throw new Error(`Connection not found: ${connectionId}`);
          if (!isRecordAllowedByKey(key, target)) {
            throw new McpPermissionError(`API key cannot trigger sync for connection "${target.name}" outside its allowed scope.`);
          }
          const result = await syncEngine.syncConnection(connectionId, {
            trigger: 'manual',
            lookbackDays,
          });
          return { synced: 1, results: [{ connectionId, ok: true, ...result }] };
        }

        const sourceFilter = typeof args.source === 'string' ? args.source.trim().toLowerCase() : '';
        const clientFilter = typeof args.client === 'string' ? args.client.trim().toLowerCase() : '';
        const allConns = await repo.listConnections(workspaceId);
        const targets = allConns.filter((c) => {
          if (!isRecordAllowedByKey(key, c)) return false;
          if (sourceFilter && c.connectorId.toLowerCase() !== sourceFilter) return false;
          if (clientFilter && !(c.clientName || '').toLowerCase().includes(clientFilter)) return false;
          return true;
        });

        if (targets.length === 0) {
          throw new Error('No matching connections found to sync.');
        }

        const results: Array<Record<string, unknown>> = [];
        for (const conn of targets.slice(0, 15)) {
          try {
            const res = await syncEngine.syncConnection(conn.id, {
              trigger: 'manual',
              lookbackDays,
            });
            results.push({ connectionId: conn.id, name: conn.name, source: conn.connectorId, ok: true, ...res });
          } catch (err) {
            results.push({
              connectionId: conn.id,
              name: conn.name,
              source: conn.connectorId,
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }
        return { synced: results.length, results };
      }

      case 'list_supported_connectors': {
        return {
          count: CONNECTOR_LIST.length,
          connectors: CONNECTOR_LIST.map((c) => ({
            id: c.id,
            name: c.name,
            category: c.category,
            description: c.description,
            supportsOAuth: c.supportsOAuth,
            supportsToken: c.supportsToken,
          })),
        };
      }

      case 'get_budgets': {
        const month =
          typeof args.month === 'string' && /^\d{4}-\d{2}$/.test(args.month)
            ? args.month
            : undefined;
        const sources = Array.isArray(args.sources)
          ? args.sources.map((s) => String(s || '').trim()).filter(Boolean)
          : undefined;
        return repo.queryBudgets({
          workspaceId: key.workspaceId,
          month,
          sources,
          accountNames: key.allowedAccounts && key.allowedAccounts.length > 0 ? key.allowedAccounts : undefined,
        });
      }

      case 'list_budget_sheets': {
        if (
          (key.allowedClients && key.allowedClients.length > 0) ||
          (key.allowedAccounts && key.allowedAccounts.length > 0)
        ) {
          throw new Error('Scoped API keys cannot list workspace-wide budget sheet configurations.');
        }
        const sheets = await repo.listBudgetSheets(key.workspaceId);
        return { count: sheets.length, sheets };
      }

      case 'upsert_budget_sheet': {
        if (
          (key.allowedClients && key.allowedClients.length > 0) ||
          (key.allowedAccounts && key.allowedAccounts.length > 0)
        ) {
          throw new Error('Scoped API keys cannot manage workspace-wide budget sheet configurations.');
        }
        const name = typeof args.name === 'string' ? args.name.trim() : '';
        const spreadsheetId = typeof args.spreadsheet_id === 'string' ? args.spreadsheet_id.trim() : '';
        const sheetTab = typeof args.sheet_tab === 'string' ? args.sheet_tab.trim() : '';
        if (!name || !spreadsheetId || !sheetTab) {
          throw new Error('name, spreadsheet_id, and sheet_tab are required.');
        }
        const saved = await repo.upsertBudgetSheet({
          id: typeof args.id === 'string' ? args.id.trim() : undefined,
          workspaceId: key.workspaceId,
          name,
          spreadsheetId,
          sheetTab,
          dailyUploadTab: typeof args.daily_upload_tab === 'string' ? args.daily_upload_tab.trim() : null,
          defaultSource: (typeof args.default_source === 'string' ? args.default_source.trim() : 'google_ads') as ConnectorId,
          defaultAccountName: typeof args.default_account_name === 'string' ? args.default_account_name.trim() : null,
          campaignMap:
            args.campaign_map && typeof args.campaign_map === 'object' && !Array.isArray(args.campaign_map)
              ? (args.campaign_map as Record<string, string | { campaign: string; source?: ConnectorId; channelType?: string }>)
              : undefined,
          authMode:
            args.auth_mode === 'oauth' || args.auth_mode === 'public_csv' || args.auth_mode === 'service_account'
              ? args.auth_mode
              : undefined,
          secretConfig:
            args.secret_config && typeof args.secret_config === 'object' && !Array.isArray(args.secret_config)
              ? (args.secret_config as Record<string, unknown>)
              : undefined,
          syncEnabled: typeof args.sync_enabled === 'boolean' ? args.sync_enabled : undefined,
        });
        let syncResult: { rowsUpserted: number; months: string[] } | null = null;
        if (args.sync_now === true) {
          syncResult = await syncBudgetSheet(repo, config, saved);
        }
        const { secretConfig: _omit, ...summary } = saved;
        return { sheet: summary, syncResult };
      }

      case 'sync_budget_sheet': {
        if (
          (key.allowedClients && key.allowedClients.length > 0) ||
          (key.allowedAccounts && key.allowedAccounts.length > 0)
        ) {
          throw new Error('Scoped API keys cannot sync workspace-wide budget sheet configurations.');
        }
        const id = typeof args.id === 'string' ? args.id.trim() : '';
        if (!id) throw new Error('id is required.');
        const sheet = await repo.getBudgetSheetById(id, key.workspaceId);
        if (!sheet) throw new Error(`Budget sheet "${id}" not found.`);
        const res = await syncBudgetSheet(repo, config, sheet);
        return { ok: true, id: sheet.id, ...res };
      }

      case 'upsert_budget_rows': {
        if (
          (key.allowedClients && key.allowedClients.length > 0) ||
          (key.allowedAccounts && key.allowedAccounts.length > 0)
        ) {
          throw new Error('Scoped API keys cannot upsert workspace-wide budget rows.');
        }
        const rawRows = Array.isArray(args.rows) ? args.rows : [];
        if (rawRows.length === 0) throw new Error('rows must be a non-empty array.');
        const normalized: NormalizedBudgetRow[] = rawRows
          .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
          .map((r) => ({
            source: String(r.source || 'google_ads') as ConnectorId,
            accountId: r.accountId ? String(r.accountId) : '',
            accountName: r.accountName ? String(r.accountName) : '',
            campaign: String(r.campaign || '').trim(),
            sheetName: r.sheetName ? String(r.sheetName) : undefined,
            month: String(r.month ?? '').trim(),
            monthlyBudget: Number(r.monthlyBudget ?? 0),
            sheetDailyUpload: Number(r.sheetDailyUpload ?? 0),
            platformDailyBudget: r.platformDailyBudget === undefined ? undefined : Number(r.platformDailyBudget),
            currency: r.currency ? String(r.currency) : 'USD',
            channelType: r.channelType ? String(r.channelType) : undefined,
            isActive: r.isActive !== undefined ? Boolean(r.isActive) : true,
            endsAfterMonth: typeof r.endsAfterMonth === 'string' ? r.endsAfterMonth : null,
            budgetSource: (r.budgetSource === 'google_ads_api' || r.budgetSource === 'merged'
              ? r.budgetSource
              : 'google_sheet') as NormalizedBudgetRow['budgetSource'],
            raw: r.raw && typeof r.raw === 'object' ? (r.raw as Record<string, unknown>) : {},
          }))
          .filter((r) => Boolean(r.campaign));
        const upserted = await repo.upsertCampaignBudgets(key.workspaceId, normalized);
        return { ok: true, upserted };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }

  async function handleRpcMessage(
    msg: JsonRpcRequest,
    key: VerifiedApiKey
  ): Promise<Record<string, unknown> | null> {
    if (!msg || typeof msg !== 'object' || typeof msg.method !== 'string') {
      return rpcError(msg?.id ?? null, -32600, 'Invalid JSON-RPC request');
    }

    const id = msg.id !== undefined ? msg.id : null;
    const isNotification = msg.id === undefined;
    const method = msg.method;
    const params = (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Record<string, unknown>;

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return null;
    }

    if (method === 'ping') {
      return isNotification ? null : rpcOk(id, {});
    }

    if (method === 'initialize') {
      const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
        ? requested
        : SUPPORTED_PROTOCOL_VERSIONS[0];
      return rpcOk(id, {
        protocolVersion,
        capabilities: {
          tools: { listChanged: false },
          resources: { subscribe: false, listChanged: false },
        },
        serverInfo: MCP_SERVER_INFO,
        instructions:
          `UNO Data MCP Server provides live cross-channel marketing analytics across ${CONNECTOR_LIST.length} connected platforms, client/account filtering, breakdown queries, saved dashboards, and on-demand syncs. Start with list_accounts to discover exact client names and account names before querying.`,
      });
    }

    if (method === 'tools/list') {
      return rpcOk(id, { tools: getAuthorizedTools(key) });
    }

    if (method === 'tools/call') {
      const toolName = typeof params.name === 'string' ? params.name : '';
      const toolArgs = (
        params.arguments && typeof params.arguments === 'object' ? params.arguments : {}
      ) as Record<string, unknown>;
      if (!toolName) {
        return rpcError(id, -32602, 'Missing required parameter: name');
      }
      try {
        const result = await callTool(toolName, toolArgs, key);
        return rpcOk(id, {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          structuredContent: result,
        });
      } catch (err) {
        if (err instanceof McpPermissionError) {
          return rpcError(id, -32003, err.message);
        }
        const message = err instanceof Error ? err.message : String(err);
        return rpcOk(id, {
          isError: true,
          content: [{ type: 'text', text: message }],
        });
      }
    }

    if (method === 'resources/list') {
      const allowedResources = hasApiKeyPermission(key.scopes, 'metrics:read') ? MCP_RESOURCES : [];
      return rpcOk(id, { resources: allowedResources });
    }

    if (method === 'resources/read') {
      if (!hasApiKeyPermission(key.scopes, 'metrics:read')) {
        return rpcError(id, -32003, 'API key lacks required scope "metrics:read" to read MCP resources.');
      }
      const uri = typeof params.uri === 'string' ? params.uri : '';
      if (uri === 'uno://accounts') {
        const data = await callTool('list_accounts', {}, key);
        return rpcOk(id, {
          contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }],
        });
      }
      if (uri === 'uno://schema') {
        const schema = {
          metrics: DASHBOARD_METRICS.map((m) => ({ id: m.id, label: m.label, category: m.category, format: m.format })),
          dimensions: DASHBOARD_DIMENSIONS,
          fields: FIELD_CATALOG,
          breakdownTypes: ['content', 'geo', 'device', 'placement', 'age_gender', 'search_term'],
          datePresets: ['last_7d', 'last_14d', 'last_30d', 'last_90d', 'mtd', 'last_month', 'ytd'],
        };
        return rpcOk(id, {
          contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(schema, null, 2) }],
        });
      }
      return rpcError(id, -32002, `Resource not found: ${uri}`);
    }

    if (method === 'prompts/list') {
      return rpcOk(id, { prompts: [] });
    }

    if (isNotification) {
      return null;
    }

    return rpcError(id, -32601, `Method not found: ${method}`);
  }

  // Streamable HTTP POST /mcp (and /api/mcp)
  router.post('/', async (req, res) => {
    const verifiedKey = await authenticate(req, res);
    if (!verifiedKey) return;

    const body = req.body;
    if (Array.isArray(body)) {
      if (body.length === 0) {
        return res.status(400).json(rpcError(null, -32600, 'Empty JSON-RPC batch'));
      }
      const responses: Array<Record<string, unknown>> = [];
      for (const item of body) {
        const out = await handleRpcMessage(item as JsonRpcRequest, verifiedKey);
        if (out) responses.push(out);
      }
      if (responses.length === 0) {
        return res.status(202).end();
      }
      return res.status(200).json(responses);
    }

    const msg = body as JsonRpcRequest;
    const response = await handleRpcMessage(msg, verifiedKey);
    if (!response) {
      return res.status(202).end();
    }

    return res.status(200).json(response);
  });

  // Streamable HTTP GET: 405 for SSE stream requests (stateless mode), JSON server info otherwise
  router.get('/', async (req, res) => {
    const verifiedKey = await authenticate(req, res);
    if (!verifiedKey) return;
    const accept = String(req.headers.accept || '');
    if (accept.includes('text/event-stream')) {
      res.setHeader('Allow', 'POST, DELETE');
      return res.status(405).json(
        rpcError(null, -32000, 'Method not allowed. UNO Data MCP runs in stateless Streamable HTTP mode. Use POST /mcp.')
      );
    }
    const authorizedTools = getAuthorizedTools(verifiedKey);
    return res.json({
      ok: true,
      server: MCP_SERVER_INFO,
      protocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
      transport: 'streamable-http',
      endpoint: `${config.appUrl}/mcp`,
      scopes: verifiedKey.scopes,
      toolCount: authorizedTools.length,
      tools: authorizedTools.map((t) => t.name),
    });
  });

  // Streamable HTTP DELETE: acknowledge session close cleanly
  router.delete('/', async (req, res) => {
    const verifiedKey = await authenticate(req, res);
    if (!verifiedKey) return;
    return res.status(204).end();
  });

  return router;
}
