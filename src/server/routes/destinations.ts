import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { isConnectorId } from '../../shared/connectors.js';
import type { ConnectorId, DatePreset, DestinationType, SyncMode } from '../../shared/types.js';
import type { Repository } from '../db/repository.js';
import type { SyncEngine } from '../services/sync-engine.js';
import { getReportingReaderStatus } from '../db/reporting-reader.js';
import { getAutoReportingViewsForWorkspace } from '../db/reporting-views.js';
import { validatePostgresDestinationConnectionString } from '../destinations/postgres.js';
import { auditFromRequest, recordAuditEvent } from '../services/audit-service.js';

const createDestSchema = z.object({
  type: z.enum(['google_sheets', 'postgres', 'bigquery', 'looker_studio']),
  name: z.string().min(1).max(120),
  publicConfig: z.record(z.string(), z.unknown()).default({}),
  secretConfig: z.record(z.string(), z.unknown()).default({}),
  sourceFilter: z.array(z.string()).default([]),
  datePreset: z
    .enum(['today', 'yesterday', 'last_7d', 'last_14d', 'last_30d', 'last_90d', 'this_month', 'last_month', 'this_year', 'last_12m', 'last_year', 'all_time'])
    .default('last_30d'),
  syncMode: z.enum(['replace', 'upsert', 'append']).default('replace'),
});

import { requireNonClient, requireWriteAccess } from './auth.js';

export function createDestinationsRouter(repo: Repository, syncEngine: SyncEngine): Router {
  const router = Router();
  router.use(requireNonClient());

  router.get('/', async (req, res) => {
    const destinations = await repo.listDestinations(req.auth?.workspaceId);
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

  router.get('/looker-studio/reader', (req, res) => {
    const status = getReportingReaderStatus();
    const pickableViews = status.enabled ? getAutoReportingViewsForWorkspace(req.auth?.workspaceId || '') : [];
    res.json({ ...status, pickableViews });
  });

  router.get('/looker-studio/connector', (_req, res) => {
    const deploymentId = (process.env.LOOKER_CONNECTOR_DEPLOYMENT_ID || '').trim();
    const valid = /^[A-Za-z0-9_-]{10,200}$/.test(deploymentId);
    res.json({
      configured: valid,
      deploymentId: valid ? deploymentId : null,
      connectUrl: valid
        ? `https://lookerstudio.google.com/datasources/create?connectorId=${encodeURIComponent(deploymentId)}`
        : null,
    });
  });

  router.post('/', requireWriteAccess(), async (req, res) => {
    try {
      const parsed = createDestSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid destination config' });
      }
      const d = parsed.data;
      if (d.type === 'postgres') {
        const connStr = String(d.secretConfig.connectionString || '').trim();
        if (!connStr) {
          return res.status(400).json({ error: 'PostgreSQL connectionString is required.' });
        }
        try {
          await validatePostgresDestinationConnectionString(connStr);
        } catch (err) {
          await recordAuditEvent(
            repo.db,
            auditFromRequest(req, 'destination.create_blocked', {
              targetType: 'destination',
              outcome: 'denied',
              metadata: { type: d.type, reason: err instanceof Error ? err.message : String(err) },
            })
          );
          return res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid PostgreSQL destination host.' });
        }
      }
      const sourceFilter = d.sourceFilter.filter(isConnectorId) as ConnectorId[];
      const destination = await repo.createDestination({
        workspaceId: req.auth?.workspaceId,
        type: d.type as DestinationType,
        name: d.name.trim(),
        publicConfig: d.publicConfig,
        secretConfig: d.secretConfig,
        sourceFilter,
        datePreset: d.datePreset as DatePreset,
        syncMode: d.syncMode as SyncMode,
      });
      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, 'destination.created', {
          targetType: 'destination',
          targetId: destination.id,
          metadata: { type: destination.type, name: destination.name },
        })
      );
      return res.status(201).json({ destination });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/:id/test', requireWriteAccess(), async (req, res) => {
    try {
      const result = await syncEngine.testDestination(req.params.id, req.auth?.workspaceId);
      res.json(result);
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/:id/sync', requireWriteAccess(), async (req, res) => {
    try {
      const result = await syncEngine.syncDestination(req.params.id, 'manual', req.auth?.workspaceId);
      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, 'destination.synced', {
          targetType: 'destination',
          targetId: req.params.id,
        })
      );
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.delete('/:id', requireWriteAccess(), async (req, res) => {
    const deleted = await repo.deleteDestination(req.params.id, req.auth?.workspaceId);
    if (!deleted) return res.status(404).json({ error: 'Destination not found' });
    await recordAuditEvent(
      repo.db,
      auditFromRequest(req, 'destination.deleted', {
        targetType: 'destination',
        targetId: req.params.id,
      })
    );
    return res.json({ ok: true });
  });

  return router;
}
