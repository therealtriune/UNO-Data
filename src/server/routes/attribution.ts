import { Router } from 'express';
import type { AppConfig } from '../config.js';
import type { Repository } from '../db/repository.js';
import { AnomalyAndMmmService } from '../services/anomaly-service.js';
import { AttributionService } from '../services/attribution-service.js';
import { serializeToCsv } from '../services/query-service.js';
import { extractSurveyPayloads, SurveyService } from '../services/survey-service.js';

function parseList(raw: unknown): string[] | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const list = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && s !== 'all');
  return list.length > 0 ? list : undefined;
}

export function createAttributionRouter(repo: Repository, config: AppConfig): Router {
  const router = Router();
  const attributionService = new AttributionService(repo);
  const anomalyService = new AnomalyAndMmmService(repo);
  const surveyService = new SurveyService(repo);

  router.get('/summary', async (req, res) => {
    try {
      const data = await attributionService.getAttributionSummary({
        datePreset: typeof req.query.date_preset === 'string' ? req.query.date_preset : 'last_30d',
        dateFrom: typeof req.query.date_from === 'string' ? req.query.date_from : undefined,
        dateTo: typeof req.query.date_to === 'string' ? req.query.date_to : undefined,
        sources: parseList(req.query.sources || req.query.source),
        accounts: parseList(req.query.accounts || req.query.account),
        clients: parseList(req.query.clients || req.query.client),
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
  });

  router.get('/creative-fatigue', async (req, res) => {
    try {
      const data = await attributionService.getCreativeFatigue({
        datePreset: typeof req.query.date_preset === 'string' ? req.query.date_preset : 'last_30d',
        dateFrom: typeof req.query.date_from === 'string' ? req.query.date_from : undefined,
        dateTo: typeof req.query.date_to === 'string' ? req.query.date_to : undefined,
        sources: parseList(req.query.sources || req.query.source),
        accounts: parseList(req.query.accounts || req.query.account),
        clients: parseList(req.query.clients || req.query.client),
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
  });

  router.get('/anomalies', async (req, res) => {
    try {
      const data = await anomalyService.getAnomaliesAndPacing({
        asOfDate: typeof req.query.as_of_date === 'string' ? req.query.as_of_date : undefined,
        sources: parseList(req.query.sources || req.query.source),
        accounts: parseList(req.query.accounts || req.query.account),
        clients: parseList(req.query.clients || req.query.client),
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
  });

  router.post('/anomalies/send-digest', async (req, res) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const clients = Array.isArray(body.clients)
        ? body.clients.map((c) => String(c).trim()).filter(Boolean)
        : undefined;
      const result = await anomalyService.sendAnomalyDigest(config, {
        force: body.force !== false,
        asOfDate: typeof body.asOfDate === 'string' ? body.asOfDate : undefined,
        clients,
      });
      return res.json(result);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get('/mmm-export', async (req, res) => {
    try {
      const granularity = req.query.granularity === 'daily' ? 'daily' : 'weekly';
      const result = await anomalyService.exportMmmDataset({
        datePreset: typeof req.query.date_preset === 'string' ? req.query.date_preset : 'last_90d',
        dateFrom: typeof req.query.date_from === 'string' ? req.query.date_from : undefined,
        dateTo: typeof req.query.date_to === 'string' ? req.query.date_to : undefined,
        granularity,
        accounts: parseList(req.query.accounts || req.query.account),
        clients: parseList(req.query.clients || req.query.client),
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
          `attachment; filename="uno-data-mmm-${granularity}-${result.dateFrom}_${result.dateTo}.csv"`
        );
        return res.send(csv);
      }
      return res.json(result);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/surveys/ingest', async (req, res) => {
    try {
      const payloads = extractSurveyPayloads(req.body, {
        clientName: typeof req.query.client === 'string' ? req.query.client : undefined,
        sourcePlatform: typeof req.query.platform === 'string' ? req.query.platform : 'admin',
      });
      if (payloads.length === 0) {
        return res.status(400).json({ error: 'No valid survey responses found. Provide at least an "answer" field.' });
      }
      const result = await surveyService.ingestResponses(payloads);
      return res.status(201).json(result);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  return router;
}
