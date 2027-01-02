import { Router } from 'express';
import { z } from 'zod';
import type { ConnectorId } from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import type { Repository } from '../db/repository.js';
import { syncBudgetSheet } from '../services/budget-sync-service.js';
import { requireNonClient, requireWriteAccess } from './auth.js';

const campaignMapValueSchema = z.union([
  z.string().min(1).max(200),
  z.object({
    campaign: z.string().min(1).max(200),
    source: z.string().min(1).max(60).optional(),
    channelType: z.string().max(80).optional(),
  }),
]);

const upsertSheetSchema = z.object({
  id: z.string().min(1).max(120).optional(),
  name: z.string().min(1).max(160),
  spreadsheetId: z.string().min(10).max(120),
  sheetTab: z.string().min(1).max(160),
  dailyUploadTab: z.string().max(160).nullable().optional(),
  defaultSource: z.string().min(1).max(60).optional(),
  defaultAccountName: z.string().max(160).nullable().optional(),
  campaignMap: z.record(z.string(), campaignMapValueSchema).optional(),
  authMode: z.enum(['service_account', 'oauth', 'public_csv']).optional(),
  secretConfig: z.record(z.string(), z.unknown()).optional(),
  syncEnabled: z.boolean().optional(),
  syncNow: z.boolean().optional(),
});

export function createBudgetsRouter(repo: Repository, config: AppConfig): Router {
  const router = Router();
  router.use(requireNonClient());

  router.get('/', async (req, res) => {
    try {
      const workspaceId = req.auth?.workspaceId || 'ws_default';
      const month = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
        ? req.query.month
        : undefined;
      const sourceParam = typeof req.query.sources === 'string' ? req.query.sources.trim() : '';
      const sources = sourceParam ? sourceParam.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
      const data = await repo.queryBudgets({ workspaceId, month, sources });
      return res.json(data);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get('/sheets', async (req, res) => {
    try {
      const workspaceId = req.auth?.workspaceId || 'ws_default';
      const sheets = await repo.listBudgetSheets(workspaceId);
      return res.json({ sheets });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/sheets', requireWriteAccess(), async (req, res) => {
    try {
      const workspaceId = req.auth?.workspaceId || 'ws_default';
      const parsed = upsertSheetSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid budget sheet payload', details: parsed.error.flatten() });
      }
      const d = parsed.data;
      const saved = await repo.upsertBudgetSheet({
        id: d.id,
        workspaceId,
        name: d.name,
        spreadsheetId: d.spreadsheetId,
        sheetTab: d.sheetTab,
        dailyUploadTab: d.dailyUploadTab ?? null,
        defaultSource: (d.defaultSource || 'google_ads') as ConnectorId,
        defaultAccountName: d.defaultAccountName ?? null,
        campaignMap: d.campaignMap as Record<string, string | { campaign: string; source?: ConnectorId; channelType?: string }>,
        authMode: d.authMode,
        secretConfig: d.secretConfig,
        syncEnabled: d.syncEnabled,
      });

      let syncResult: { rowsUpserted: number; months: string[] } | null = null;
      if (d.syncNow) {
        syncResult = await syncBudgetSheet(repo, config, saved);
      }
      const { secretConfig: _omit, ...summary } = saved;
      return res.status(d.id ? 200 : 201).json({ sheet: summary, syncResult });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/sheets/:id/sync', requireWriteAccess(), async (req, res) => {
    try {
      const workspaceId = req.auth?.workspaceId || 'ws_default';
      const sheet = await repo.getBudgetSheetById(req.params.id, workspaceId);
      if (!sheet) return res.status(404).json({ error: 'Budget sheet not found' });
      const syncResult = await syncBudgetSheet(repo, config, sheet);
      return res.json({ ok: true, id: sheet.id, ...syncResult });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.delete('/sheets/:id', requireWriteAccess(), async (req, res) => {
    try {
      const workspaceId = req.auth?.workspaceId || 'ws_default';
      const deleted = await repo.deleteBudgetSheet(req.params.id, workspaceId);
      if (!deleted) return res.status(404).json({ error: 'Budget sheet not found' });
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  return router;
}
