import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { isConnectorId } from '../../shared/connectors.js';
import type { ConnectorId, DatePreset, DestinationType, SyncMode } from '../../shared/types.js';
import type { Repository } from '../db/repository.js';
import type { SyncEngine } from '../services/sync-engine.js';

const createDestSchema = z.object({
  type: z.enum(['google_sheets', 'postgres', 'bigquery', 'looker_studio']),
  name: z.string().min(1).max(120),
  publicConfig: z.record(z.unknown()).default({}),
  secretConfig: z.record(z.unknown()).default({}),
  sourceFilter: z.array(z.string()).default([]),
  datePreset: z
    .enum(['today', 'yesterday', 'last_7d', 'last_14d', 'last_30d', 'last_90d', 'this_month', 'last_month', 'this_year'])
    .default('last_30d'),
  syncMode: z.enum(['replace', 'upsert', 'append']).default('replace'),
});

export function createDestinationsRouter(repo: Repository, syncEngine: SyncEngine): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const destinations = await repo.listDestinations();
    res.json({ destinations });
  });

  router.get('/looker-studio/bundle', (_req, res) => {
    try {
      const dir = path.resolve(process.cwd(), 'apps-script/looker-studio-connector');
      const codeGs = fs.readFileSync(path.join(dir, 'Code.gs'), 'utf8');
      const manifestJson = fs.readFileSync(path.join(dir, 'appsscript.json'), 'utf8');
      res.json({ codeGs, manifestJson });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load Looker Studio bundle' });
    }
  });

  router.post('/', async (req, res) => {
    try {
      const parsed = createDestSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid destination config' });
      }
      const d = parsed.data;
      const sourceFilter = d.sourceFilter.filter(isConnectorId) as ConnectorId[];
      const destination = await repo.createDestination({
        type: d.type as DestinationType,
        name: d.name.trim(),
        publicConfig: d.publicConfig,
        secretConfig: d.secretConfig,
        sourceFilter,
        datePreset: d.datePreset as DatePreset,
        syncMode: d.syncMode as SyncMode,
      });
      return res.status(201).json({ destination });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/:id/test', async (req, res) => {
    try {
      const result = await syncEngine.testDestination(req.params.id);
      res.json(result);
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/:id/sync', async (req, res) => {
    try {
      const result = await syncEngine.syncDestination(req.params.id, 'manual');
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.delete('/:id', async (req, res) => {
    const deleted = await repo.deleteDestination(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Destination not found' });
    return res.json({ ok: true });
  });

  return router;
}
