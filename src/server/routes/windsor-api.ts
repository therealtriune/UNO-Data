import { Router, type Request, type Response } from 'express';
import { isConnectorId } from '../../shared/connectors.js';
import type { AppConfig } from '../config.js';
import type { Repository } from '../db/repository.js';
import {
  enforceApiKeyDataScope,
  hasApiKeyPermission,
  type VerifiedApiKey,
} from '../services/api-key-auth.js';
import { AnomalyAndMmmService } from '../services/anomaly-service.js';
import { AttributionService } from '../services/attribution-service.js';
import { QueryService, serializeToCsv, serializeToNdjson } from '../services/query-service.js';
import { extractSurveyPayloads, SurveyService } from '../services/survey-service.js';
import {
  buildConnectorOptions,
  LOOKER_MAX_ROWS,
  resolveAccountSelection,
  resolveClientSelection,
  resolvePlatformSelection,
  runConnectorQuery,
} from '../services/looker-connector-service.js';
import { LOOKER_CONNECTOR_FIELDS } from '../../shared/looker-fields.js';
import { isRequestAuthenticated } from './auth.js';

function extractApiKey(req: Request): { value: string; fromQuery: boolean } | null {
  const headerKey = req.headers['x-api-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) {
    return { value: headerKey.trim(), fromQuery: false };
  }
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return { value: auth.slice(7).trim(), fromQuery: false };
  }
  if (typeof req.query.api_key === 'string' && req.query.api_key.trim()) {
    return { value: req.query.api_key.trim(), fromQuery: true };
  }
  return null;
}

function splitCsvParam(value: unknown): string[] | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function createWindsorApiRouter(repo: Repository, config: AppConfig): Router {
  const router = Router();
  const queryService = new QueryService(repo);

  async function resolveCaller(
    req: Request,
    res: Response
  ): Promise<
    | { mode: 'admin'; workspaceId: string; clientScope: string | null }
    | { mode: 'api_key'; workspaceId: string; key: VerifiedApiKey }
    | null
  > {
    const extracted = extractApiKey(req);
    if (extracted) {
      if (extracted.fromQuery && !config.allowQueryApiKey) {
        res.status(401).json({
          error:
            'Query parameter ?api_key= is deprecated for security. Send your key in Authorization: Bearer YOUR_KEY or the x-api-key header instead.',
        });
        return null;
      }
      const rawKey = extracted.value;
      // OAuth access tokens (uno_oat_*) come from connected apps such as the Looker Studio connector.
      const isOAuthToken = rawKey.startsWith('uno_oat_');
      const verified = isOAuthToken
        ? await repo.mcpOAuth.verifyAccessToken(rawKey)
        : await repo.verifyApiKey(rawKey);
      if (!verified) {
        res.status(401).json({
          error: isOAuthToken
            ? 'Your UNO Data sign-in has expired or was revoked. Reconnect to continue.'
            : 'Invalid or revoked API key. Pass Authorization: Bearer YOUR_KEY or x-api-key.',
        });
        return null;
      }
      if (extracted.fromQuery) {
        const policy = await repo.auth.getWorkspaceSecurityPolicy(verified.workspaceId);
        if (!policy.allowQueryApiKey) {
          res.status(401).json({
            error:
              'Query parameter ?api_key= is disabled for this workspace. Send your key in Authorization: Bearer YOUR_KEY or the x-api-key header instead.',
          });
          return null;
        }
      }
      if (!hasApiKeyPermission(verified.scopes, 'metrics:read')) {
        res.status(403).json({
          error: 'API key does not have permission to read metrics (requires "read" or "metrics:read" scope).',
        });
        return null;
      }
      return { mode: 'api_key', workspaceId: verified.workspaceId, key: verified };
    }

    if (req.query.preview === '1') {
      const sessionAuth = await isRequestAuthenticated(req, repo, config);
      if (sessionAuth) {
        return {
          mode: 'admin',
          workspaceId: sessionAuth.workspaceId,
          clientScope: sessionAuth.role === 'client' && !sessionAuth.isSuperAdmin ? sessionAuth.clientScope : null,
        };
      }
    }

    res.status(401).json({
      error: 'Invalid or missing API key. Pass Authorization: Bearer YOUR_KEY or x-api-key.',
    });
    return null;
  }

  async function handleQuery(req: Request, res: Response, forcedConnector?: string) {
    try {
      const caller = await resolveCaller(req, res);
      if (!caller) return;

      let sources: string[] | undefined;
      if (forcedConnector && forcedConnector !== 'all') {
        if (!isConnectorId(forcedConnector)) {
          return res.status(400).json({ error: `Unknown connector "${forcedConnector}".` });
        }
        sources = [forcedConnector];
      } else {
        sources = splitCsvParam(req.query.source) || splitCsvParam(req.query.connector);
      }

      let accounts = splitCsvParam(req.query.select_accounts) || splitCsvParam(req.query.accounts);
      let clients = splitCsvParam(req.query.client) || splitCsvParam(req.query.clients);

      if (caller.mode === 'api_key') {
        const scoped = enforceApiKeyDataScope(caller.key, { clients, accounts });
        if (!scoped.ok) {
          return res.status(403).json({ error: scoped.error });
        }
        clients = scoped.clients;
        accounts = scoped.accounts;
      } else if (caller.clientScope) {
        clients = [caller.clientScope];
      }

      const reportingCurrency =
        typeof req.query.reporting_currency === 'string'
          ? req.query.reporting_currency
          : typeof req.query.currency === 'string'
          ? req.query.currency
          : undefined;

      const result = await queryService.queryMetrics({
        workspaceId: caller.workspaceId,
        sources,
        accounts,
        clients,
        datePreset: typeof req.query.date_preset === 'string' ? req.query.date_preset : undefined,
        dateFrom: typeof req.query.date_from === 'string' ? req.query.date_from : undefined,
        dateTo: typeof req.query.date_to === 'string' ? req.query.date_to : undefined,
        fields: splitCsvParam(req.query.fields),
        groupBy: splitCsvParam(req.query.group_by),
        reportingCurrency,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
        offset: req.query.offset ? Number(req.query.offset) : undefined,
      });

      const format = String(req.query.format || 'json').toLowerCase();

      if (format === 'csv') {
        const csv = serializeToCsv(result.rows, result.fields);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `inline; filename="uno-data-${forcedConnector || 'all'}-${result.dateFrom}_${result.dateTo}.csv"`
        );
        return res.send(csv);
      }

      if (format === 'ndjson') {
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        return res.send(serializeToNdjson(result.rows));
      }

      return res.json({
        data: result.rows,
        meta: {
          connector: forcedConnector || 'all',
          date_from: result.dateFrom,
          date_to: result.dateTo,
          fields: result.fields,
          row_count: result.total,
          reporting_currency: result.reportingCurrency,
          currencies_detected: result.currenciesDetected,
          fx_applied: result.fxApplied,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return res.status(500).json({ error: message });
    }
  }

  async function handleBreakdowns(req: Request, res: Response) {
    try {
      const caller = await resolveCaller(req, res);
      if (!caller) return;

      let accounts = splitCsvParam(req.query.select_accounts) || splitCsvParam(req.query.accounts);
      let clients = splitCsvParam(req.query.client) || splitCsvParam(req.query.clients);

      if (caller.mode === 'api_key') {
        const scoped = enforceApiKeyDataScope(caller.key, { clients, accounts });
        if (!scoped.ok) {
          return res.status(403).json({ error: scoped.error });
        }
        clients = scoped.clients;
        accounts = scoped.accounts;
      } else if (caller.clientScope) {
        clients = [caller.clientScope];
      }

      const result = await queryService.queryBreakdowns({
        workspaceId: caller.workspaceId,
        breakdownTypes: splitCsvParam(req.query.breakdown_type) || splitCsvParam(req.query.type),
        sources: splitCsvParam(req.query.source) || splitCsvParam(req.query.connector),
        accounts,
        clients,
        datePreset: typeof req.query.date_preset === 'string' ? req.query.date_preset : undefined,
        dateFrom: typeof req.query.date_from === 'string' ? req.query.date_from : undefined,
        dateTo: typeof req.query.date_to === 'string' ? req.query.date_to : undefined,
        groupBy: splitCsvParam(req.query.group_by),
        limit: req.query.limit ? Number(req.query.limit) : undefined,
        offset: req.query.offset ? Number(req.query.offset) : undefined,
      });

      const format = String(req.query.format || 'json').toLowerCase();
      if (format === 'csv') {
        const csv = serializeToCsv(result.rows, result.fields);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `inline; filename="uno-data-breakdowns-${result.dateFrom}_${result.dateTo}.csv"`
        );
        return res.send(csv);
      }

      if (format === 'ndjson') {
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        return res.send(serializeToNdjson(result.rows));
      }

      return res.json({
        data: result.rows,
        meta: {
          endpoint: 'breakdowns',
          date_from: result.dateFrom,
          date_to: result.dateTo,
          fields: result.fields,
          row_count: result.total,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return res.status(500).json({ error: message });
    }
  }

  const attributionService = new AttributionService(repo);

  async function handleAttribution(req: Request, res: Response) {
    try {
      const caller = await resolveCaller(req, res);
      if (!caller) return;

      let accounts = splitCsvParam(req.query.select_accounts) || splitCsvParam(req.query.accounts);
      let clients = splitCsvParam(req.query.client) || splitCsvParam(req.query.clients) || splitCsvParam(req.query.select_clients);
      if (caller.mode === 'api_key') {
        const scoped = enforceApiKeyDataScope(caller.key, { clients, accounts });
        if (!scoped.ok) return res.status(403).json({ error: scoped.error });
        clients = scoped.clients;
        accounts = scoped.accounts;
      } else if (caller.clientScope) {
        clients = [caller.clientScope];
      }

      const data = await attributionService.getAttributionSummary({
        workspaceId: caller.workspaceId,
        datePreset: typeof req.query.date_preset === 'string' ? req.query.date_preset : 'last_30d',
        dateFrom: typeof req.query.date_from === 'string' ? req.query.date_from : undefined,
        dateTo: typeof req.query.date_to === 'string' ? req.query.date_to : undefined,
        sources: splitCsvParam(req.query.source) || splitCsvParam(req.query.sources),
        accounts,
        clients,
        reportingCurrency:
          typeof req.query.reporting_currency === 'string'
            ? req.query.reporting_currency
            : typeof req.query.currency === 'string'
            ? req.query.currency
            : undefined,
      });
      return res.json(data);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  }

  async function handleCreativeFatigue(req: Request, res: Response) {
    try {
      const caller = await resolveCaller(req, res);
      if (!caller) return;

      let accounts = splitCsvParam(req.query.select_accounts) || splitCsvParam(req.query.accounts);
      let clients = splitCsvParam(req.query.client) || splitCsvParam(req.query.clients) || splitCsvParam(req.query.select_clients);
      if (caller.mode === 'api_key') {
        const scoped = enforceApiKeyDataScope(caller.key, { clients, accounts });
        if (!scoped.ok) return res.status(403).json({ error: scoped.error });
        clients = scoped.clients;
        accounts = scoped.accounts;
      } else if (caller.clientScope) {
        clients = [caller.clientScope];
      }

      const data = await attributionService.getCreativeFatigue({
        workspaceId: caller.workspaceId,
        datePreset: typeof req.query.date_preset === 'string' ? req.query.date_preset : 'last_30d',
        dateFrom: typeof req.query.date_from === 'string' ? req.query.date_from : undefined,
        dateTo: typeof req.query.date_to === 'string' ? req.query.date_to : undefined,
        sources: splitCsvParam(req.query.source) || splitCsvParam(req.query.sources),
        accounts,
        clients,
        reportingCurrency:
          typeof req.query.reporting_currency === 'string'
            ? req.query.reporting_currency
            : typeof req.query.currency === 'string'
            ? req.query.currency
            : undefined,
        minSpend: req.query.min_spend !== undefined ? Number(req.query.min_spend) : undefined,
        limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
      });
      return res.json(data);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  }

  const anomalyService = new AnomalyAndMmmService(repo);
  const surveyService = new SurveyService(repo);

  async function handleAnomalies(req: Request, res: Response) {
    try {
      const caller = await resolveCaller(req, res);
      if (!caller) return;

      let accounts = splitCsvParam(req.query.select_accounts) || splitCsvParam(req.query.accounts);
      let clients = splitCsvParam(req.query.client) || splitCsvParam(req.query.clients) || splitCsvParam(req.query.select_clients);
      if (caller.mode === 'api_key') {
        const scoped = enforceApiKeyDataScope(caller.key, { clients, accounts });
        if (!scoped.ok) return res.status(403).json({ error: scoped.error });
        clients = scoped.clients;
        accounts = scoped.accounts;
      } else if (caller.clientScope) {
        clients = [caller.clientScope];
      }

      const data = await anomalyService.getAnomaliesAndPacing({
        workspaceId: caller.workspaceId,
        asOfDate: typeof req.query.as_of_date === 'string' ? req.query.as_of_date : undefined,
        sources: splitCsvParam(req.query.source) || splitCsvParam(req.query.sources),
        accounts,
        clients,
        reportingCurrency:
          typeof req.query.reporting_currency === 'string'
            ? req.query.reporting_currency
            : typeof req.query.currency === 'string'
            ? req.query.currency
            : undefined,
      });
      return res.json(data);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  }

  async function handleMmmExport(req: Request, res: Response) {
    try {
      const caller = await resolveCaller(req, res);
      if (!caller) return;

      let accounts = splitCsvParam(req.query.select_accounts) || splitCsvParam(req.query.accounts);
      let clients = splitCsvParam(req.query.client) || splitCsvParam(req.query.clients) || splitCsvParam(req.query.select_clients);
      if (caller.mode === 'api_key') {
        const scoped = enforceApiKeyDataScope(caller.key, { clients, accounts });
        if (!scoped.ok) return res.status(403).json({ error: scoped.error });
        clients = scoped.clients;
        accounts = scoped.accounts;
      } else if (caller.clientScope) {
        clients = [caller.clientScope];
      }

      const granularity = req.query.granularity === 'daily' ? 'daily' : 'weekly';
      const result = await anomalyService.exportMmmDataset({
        workspaceId: caller.workspaceId,
        datePreset: typeof req.query.date_preset === 'string' ? req.query.date_preset : 'last_90d',
        dateFrom: typeof req.query.date_from === 'string' ? req.query.date_from : undefined,
        dateTo: typeof req.query.date_to === 'string' ? req.query.date_to : undefined,
        granularity,
        accounts,
        clients,
        reportingCurrency:
          typeof req.query.reporting_currency === 'string'
            ? req.query.reporting_currency
            : typeof req.query.currency === 'string'
            ? req.query.currency
            : undefined,
      });

      const format = String(req.query.format || 'json').toLowerCase();
      if (format === 'csv') {
        const csv = serializeToCsv(result.rows, result.columns);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `inline; filename="uno-data-mmm-${granularity}-${result.dateFrom}_${result.dateTo}.csv"`
        );
        return res.send(csv);
      }
      return res.json(result);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  }

  async function handleSurveyIngest(req: Request, res: Response) {
    try {
      const extracted = extractApiKey(req);
      let allowedClients: string[] = [];
      let workspaceId = 'ws_default';
      if (extracted) {
        if (extracted.fromQuery && !config.allowQueryApiKey) {
          return res.status(401).json({
            error:
              'Query parameter ?api_key= is deprecated for security. Send Authorization: Bearer YOUR_WRITE_KEY or the x-api-key header.',
          });
        }
        const verified = await repo.verifyApiKey(extracted.value);
        if (!verified) {
          return res.status(401).json({ error: 'Invalid or revoked API key.' });
        }
        if (extracted.fromQuery) {
          const policy = await repo.auth.getWorkspaceSecurityPolicy(verified.workspaceId);
          if (!policy.allowQueryApiKey) {
            return res.status(401).json({
              error:
                'Query parameter ?api_key= is disabled for this workspace. Send Authorization: Bearer YOUR_WRITE_KEY or the x-api-key header.',
            });
          }
        }
        if (!hasApiKeyPermission(verified.scopes, 'sync:write')) {
          return res.status(403).json({
            error: 'API key lacks write permission to ingest surveys (requires "sync:write", "mcp:write", or "admin" scope).',
          });
        }
        allowedClients = verified.allowedClients;
        workspaceId = verified.workspaceId;
      } else {
        const sessionAuth = await isRequestAuthenticated(req, repo, config);
        if (!sessionAuth || sessionAuth.role === 'client' || sessionAuth.role === 'viewer') {
          return res.status(401).json({ error: 'Missing API key. Send Authorization: Bearer YOUR_WRITE_KEY.' });
        }
        workspaceId = sessionAuth.workspaceId;
      }

      const defaultClient =
        typeof req.query.client === 'string' && req.query.client.trim()
          ? req.query.client.trim()
          : allowedClients.length === 1
          ? allowedClients[0]
          : undefined;
      const payloads = extractSurveyPayloads(req.body, {
        clientName: defaultClient,
        sourcePlatform: typeof req.query.platform === 'string' ? req.query.platform : 'webhook',
      });
      if (payloads.length === 0) {
        return res.status(400).json({ error: 'No valid survey responses found. Provide at least an "answer" field.' });
      }

      if (allowedClients.length > 0) {
        const allowedLower = new Set(allowedClients.map((c) => c.toLowerCase()));
        for (const p of payloads) {
          if (!p.clientName && allowedClients.length === 1) {
            p.clientName = allowedClients[0];
          }
          if (!p.clientName || !allowedLower.has(p.clientName.toLowerCase())) {
            return res.status(403).json({
              error: `API key is restricted to client(s): ${allowedClients.join(', ')}.`,
            });
          }
        }
      }

      const result = await surveyService.ingestResponses(payloads, workspaceId);
      return res.status(201).json(result);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  }

  // ---------------------------------------------------------------------------
  // Looker Studio connector endpoints (used by apps-script/looker-studio-connector)
  // ---------------------------------------------------------------------------
  router.get('/connector/schema', async (req, res) => {
    const caller = await resolveCaller(req, res);
    if (!caller) return;
    res.setHeader('Cache-Control', 'private, max-age=300');
    return res.json({ fields: LOOKER_CONNECTOR_FIELDS });
  });

  router.get('/connector/options', async (req, res) => {
    try {
      const caller = await resolveCaller(req, res);
      if (!caller) return;
      const allowedClients =
        caller.mode === 'api_key' ? caller.key.allowedClients : caller.clientScope ? [caller.clientScope] : [];
      return res.json(await buildConnectorOptions(repo, caller.workspaceId, allowedClients));
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // GET (query string) or POST (JSON body; Apps Script uses POST to avoid URL length limits)
  const handleConnectorData = async (req: Request, res: Response) => {
    try {
      const caller = await resolveCaller(req, res);
      if (!caller) return;

      const body = req.method === 'POST' && req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const param = (key: string): string[] | undefined => {
        const v = body[key] !== undefined ? body[key] : req.query[key];
        if (Array.isArray(v)) {
          const list = v.map((x) => String(x).trim()).filter(Boolean);
          return list.length > 0 ? list : undefined;
        }
        return splitCsvParam(v);
      };
      const scalar = (key: string): string | undefined => {
        const v = body[key] !== undefined ? body[key] : req.query[key];
        return typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : undefined;
      };

      const fieldIds = param('fields') || [];
      if (fieldIds.length === 0) {
        return res.status(400).json({ error: 'Pass at least one field in ?fields=' });
      }

      let accounts = resolveAccountSelection(param('accounts'));
      let clients = resolveClientSelection(param('clients'));
      if (caller.mode === 'api_key') {
        const scoped = enforceApiKeyDataScope(caller.key, { clients, accounts });
        if (!scoped.ok) return res.status(403).json({ error: scoped.error });
        clients = scoped.clients;
        accounts = scoped.accounts;
      } else if (caller.clientScope) {
        clients = [caller.clientScope];
      }

      const result = await runConnectorQuery(queryService, {
        workspaceId: caller.workspaceId,
        fieldIds,
        platforms: resolvePlatformSelection(param('platforms')),
        accounts,
        clients,
        dateFrom: scalar('date_from'),
        dateTo: scalar('date_to'),
        maxRows: scalar('max_rows') ? Number(scalar('max_rows')) : LOOKER_MAX_ROWS,
      });

      return res.json({
        fields: result.fields,
        rows: result.rows,
        meta: {
          date_from: result.dateFrom,
          date_to: result.dateTo,
          row_count: result.rows.length,
          truncated: result.truncated,
          unknown_fields: result.unknownFields,
        },
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  };
  router.get('/connector/data', (req, res) => void handleConnectorData(req, res));
  router.post('/connector/data', (req, res) => void handleConnectorData(req, res));

  router.get('/all', (req, res) => void handleQuery(req, res, 'all'));
  router.get('/breakdowns', (req, res) => void handleBreakdowns(req, res));
  router.get('/attribution', (req, res) => void handleAttribution(req, res));
  router.get('/creative-fatigue', (req, res) => void handleCreativeFatigue(req, res));
  router.get('/anomalies', (req, res) => void handleAnomalies(req, res));
  router.get('/mmm-export', (req, res) => void handleMmmExport(req, res));
  router.post('/surveys/ingest', (req, res) => void handleSurveyIngest(req, res));
  router.get('/:connector', (req, res) => void handleQuery(req, res, req.params.connector));

  return router;
}
