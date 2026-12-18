import { Router } from 'express';
import type { Repository } from '../db/repository.js';
import { AttributionService } from '../services/attribution-service.js';

function parseList(raw: unknown): string[] | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const list = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && s !== 'all');
  return list.length > 0 ? list : undefined;
}

export function createAttributionRouter(repo: Repository): Router {
  const router = Router();
  const attributionService = new AttributionService(repo);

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

  return router;
}
