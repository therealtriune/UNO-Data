import { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { Repository } from '../db/repository.js';
import { buildAuthStatus, requireSuperAdmin } from './auth.js';

const updateUserAdminSchema = z.object({
  isSuperAdmin: z.boolean().optional(),
  emailVerified: z.boolean().optional(),
});

const updateWorkspaceAdminSchema = z.object({
  name: z.string().trim().min(1, 'Workspace name is required').max(120),
  brandColor: z.string().trim().max(24).nullable().optional(),
});

export function createSuperAdminRouter(repo: Repository, config: AppConfig): Router {
  const router = Router();
  router.use(requireSuperAdmin());

  router.get('/overview', async (_req, res) => {
    try {
      const data = await repo.auth.getSuperAdminOverview();
      return res.json(data);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load super-admin overview' });
    }
  });

  router.patch('/workspaces/:id', async (req, res) => {
    try {
      const parsed = updateWorkspaceAdminSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid workspace name.' });
      }
      const updated = await repo.auth.updateWorkspace(req.params.id, {
        name: parsed.data.name,
        ...(parsed.data.brandColor !== undefined ? { brandColor: parsed.data.brandColor } : {}),
      });
      if (!updated) {
        return res.status(404).json({ error: 'Workspace not found.' });
      }
      const status = await buildAuthStatus(req, repo, config);
      return res.json({ ok: true, workspace: updated, auth: status });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to rename workspace' });
    }
  });

  router.post('/workspaces/:id/switch', async (req, res) => {
    try {
      const auth = req.auth!;
      if (!auth.sessionId) {
        return res.status(400).json({
          error: 'Claim your Super Admin email account first to switch between workspaces.',
        });
      }
      const ws = await repo.auth.getWorkspaceById(req.params.id, 'owner');
      if (!ws) return res.status(404).json({ error: 'Workspace not found.' });
      await repo.auth.updateSessionWorkspace(auth.sessionId, ws.id);
      const status = await buildAuthStatus(req, repo, config);
      return res.json({ ok: true, auth: status });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to inspect workspace' });
    }
  });

  router.delete('/workspaces/:id', async (req, res) => {
    try {
      const targetId = req.params.id;
      if (targetId === 'ws_default') {
        return res.status(400).json({ error: 'The primary UNO Workspace cannot be deleted.' });
      }
      const deleted = await repo.auth.deleteWorkspace(targetId);
      if (!deleted) {
        return res.status(404).json({ error: 'Workspace not found.' });
      }

      const auth = req.auth!;
      if (auth.sessionId && auth.workspaceId === targetId) {
        await repo.auth.updateSessionWorkspace(auth.sessionId, 'ws_default');
      }

      const status = await buildAuthStatus(req, repo, config);
      return res.json({ ok: true, deletedWorkspaceId: targetId, auth: status });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete workspace';
      return res.status(msg.includes('cannot be deleted') ? 400 : 500).json({ error: msg });
    }
  });

  router.patch('/users/:id', async (req, res) => {
    try {
      const parsed = updateUserAdminSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid user update payload.' });
      }
      const targetId = req.params.id;
      if (parsed.data.isSuperAdmin === false && req.auth?.userId === targetId) {
        return res.status(400).json({ error: 'You cannot revoke your own Super Admin access.' });
      }
      if (parsed.data.isSuperAdmin !== undefined) {
        await repo.auth.setUserSuperAdmin(targetId, parsed.data.isSuperAdmin);
      }
      if (parsed.data.emailVerified === true) {
        await repo.auth.markEmailVerified(targetId);
      }
      const updated = await repo.auth.findUserById(targetId);
      if (!updated) return res.status(404).json({ error: 'User not found.' });
      return res.json({ ok: true, user: repo.auth.toPublicUser(updated) });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update user' });
    }
  });

  return router;
}
