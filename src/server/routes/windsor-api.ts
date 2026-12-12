import { Router, type Request, type Response } from 'express';
import { isConnectorId } from '../../shared/connectors.js';
import type { AppConfig } from '../config.js';
import type { Repository } from '../db/repository.js';
import { QueryService, serializeToCsv, serializeToNdjson } from '../services/query-service.js';
import { isAdminAuthenticated } from './auth.js';

function extractApiKey(req: Request): string | null {
  if (typeof req.query.api_key === 'string' && req.query.api_key.trim()) {
    return req.query.api_key.trim();
  }
  const headerKey = req.headers['x-api-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) {
    return headerKey.trim();
  }
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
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

  async function handleQuery(req: Request, res: Response, forcedConnector?: string) {
    try {
      const rawKey = extractApiKey(req);
      let authorized = false;

      if (rawKey) {
        const verified = await repo.verifyApiKey(rawKey);
        if (verified) authorized = true;
      } else if (req.query.preview === '1' && isAdminAuthenticated(req, config)) {
        authorized = true;
      }

      if (!authorized) {
        return res.status(401).json({
          error: 'Invalid or missing API key. Pass ?api_key=YOUR_KEY or Authorization: Bearer YOUR_KEY.',
        });
      }

      let sources: string[] | undefined;
      if (forcedConnector && forcedConnector !== 'all') {
        if (!isConnectorId(forcedConnector)) {
          return res.status(400).json({ error: `Unknown connector "${forcedConnector}".` });
        }
        sources = [forcedConnector];
      } else {
        sources = splitCsvParam(req.query.source) || splitCsvParam(req.query.connector);
      }

      const result = await queryService.queryMetrics({
        sources,
        accounts: splitCsvParam(req.query.select_accounts) || splitCsvParam(req.query.accounts),
        clients: splitCsvParam(req.query.client) || splitCsvParam(req.query.clients),
        datePreset: typeof req.query.date_preset === 'string' ? req.query.date_preset : undefined,
        dateFrom: typeof req.query.date_from === 'string' ? req.query.date_from : undefined,
        dateTo: typeof req.query.date_to === 'string' ? req.query.date_to : undefined,
        fields: splitCsvParam(req.query.fields),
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
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return res.status(500).json({ error: message });
    }
  }

  async function handleBreakdowns(req: Request, res: Response) {
    try {
      const rawKey = extractApiKey(req);
      let authorized = false;

      if (rawKey) {
        const verified = await repo.verifyApiKey(rawKey);
        if (verified) authorized = true;
      } else if (req.query.preview === '1' && isAdminAuthenticated(req, config)) {
        authorized = true;
      }

      if (!authorized) {
        return res.status(401).json({
          error: 'Invalid or missing API key. Pass ?api_key=YOUR_KEY or Authorization: Bearer YOUR_KEY.',
        });
      }

      const result = await queryService.queryBreakdowns({
        breakdownTypes: splitCsvParam(req.query.breakdown_type) || splitCsvParam(req.query.type),
        sources: splitCsvParam(req.query.source) || splitCsvParam(req.query.connector),
        accounts: splitCsvParam(req.query.select_accounts) || splitCsvParam(req.query.accounts),
        clients: splitCsvParam(req.query.client) || splitCsvParam(req.query.clients),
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

  router.get('/all', (req, res) => void handleQuery(req, res, 'all'));
  router.get('/breakdowns', (req, res) => void handleBreakdowns(req, res));
  router.get('/:connector', (req, res) => void handleQuery(req, res, req.params.connector));

  return router;
}
