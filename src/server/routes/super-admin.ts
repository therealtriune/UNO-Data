import { Router } from 'express';
import { z } from 'zod';
import type { WorkspaceRole } from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import type { Repository } from '../db/repository.js';
import { auditFromRequest, listAuditLogs, recordAuditEvent } from '../services/audit-service.js';
import { sendWorkspaceInviteEmail } from '../services/email-service.js';
import { buildAuthStatus, requireSuperAdmin } from './auth.js';

const securityPolicyAdminSchema = z.object({
  requireMfaForAdmins: z.boolean().optional(),
  allowExternalAi: z.boolean().optional(),
  allowMcpAccess: z.boolean().optional(),
  allowQueryApiKey: z.boolean().optional(),
  allowedEmailDomains: z.array(z.string().trim().max(120)).max(25).optional(),
});

const updateUserAdminSchema = z.object({
  isSuperAdmin: z.boolean().optional(),
  emailVerified: z.boolean().optional(),
});

const updateWorkspaceAdminSchema = z.object({
  name: z.string().trim().min(1, 'Workspace name is required').max(120).optional(),
  brandColor: z.string().trim().max(24).nullable().optional(),
  logoUrl: z.string().trim().max(500).nullable().optional(),
  themePreset: z.enum(['default', 'keck_usc', 'adstronaut']).nullable().optional(),
  securityPolicy: securityPolicyAdminSchema.optional(),
});

const updateWaitlistSchema = z.object({
  status: z.enum(['pending', 'invited', 'declined']),
});

const inviteWaitlistSchema = z.object({
  workspaceId: z.string().trim().min(1, 'Workspace is required'),
  role: z.enum(['admin', 'member', 'viewer']).optional(),
  sendEmail: z.boolean().optional(),
});

export function createSuperAdminRouter(repo: Repository, config: AppConfig): Router {
  const router = Router();
  router.use(requireSuperAdmin());

  router.get('/audit-logs', async (req, res) => {
    try {
      const workspaceId = typeof req.query.workspaceId === 'string' && req.query.workspaceId.trim()
        ? req.query.workspaceId.trim()
        : undefined;
      const actionPrefix = typeof req.query.action === 'string' ? req.query.action : undefined;
      const limit = Number(req.query.limit || 100);
      const offset = Number(req.query.offset || 0);
      const logs = await listAuditLogs(repo.db, { workspaceId, actionPrefix, limit, offset });
      return res.json({ logs });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load audit logs' });
    }
  });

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
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid workspace update.' });
      }
      const updated = await repo.auth.updateWorkspace(req.params.id, {
        ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
        ...(parsed.data.brandColor !== undefined ? { brandColor: parsed.data.brandColor } : {}),
        ...(parsed.data.logoUrl !== undefined ? { logoUrl: parsed.data.logoUrl } : {}),
        ...(parsed.data.themePreset !== undefined ? { themePreset: parsed.data.themePreset } : {}),
        ...(parsed.data.securityPolicy !== undefined ? { securityPolicy: parsed.data.securityPolicy } : {}),
      });
      if (!updated) {
        return res.status(404).json({ error: 'Workspace not found.' });
      }
      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, 'super_admin.workspace_updated', {
          workspaceId: req.params.id,
          targetType: 'workspace',
          targetId: req.params.id,
          metadata: { fields: Object.keys(parsed.data) },
        })
      );
      const status = await buildAuthStatus(req, repo, config);
      return res.json({ ok: true, workspace: updated, auth: status });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update workspace' });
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

      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, 'super_admin.workspace_deleted', {
          workspaceId: 'ws_default',
          targetType: 'workspace',
          targetId,
        })
      );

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
      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, 'super_admin.user_updated', {
          workspaceId: req.auth?.workspaceId || 'ws_default',
          targetType: 'user',
          targetId,
          metadata: {
            isSuperAdmin: parsed.data.isSuperAdmin,
            emailVerified: parsed.data.emailVerified,
          },
        })
      );
      return res.json({ ok: true, user: repo.auth.toPublicUser(updated) });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update user' });
    }
  });

  router.get('/waitlist', async (_req, res) => {
    try {
      const entries = await repo.auth.listWaitlistEntries();
      return res.json({ entries });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load waitlist entries' });
    }
  });

  router.patch('/waitlist/:id', async (req, res) => {
    try {
      const parsed = updateWaitlistSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid waitlist status.' });
      }
      const updated = await repo.auth.updateWaitlistEntry(req.params.id, {
        status: parsed.data.status,
      });
      if (!updated) return res.status(404).json({ error: 'Waitlist entry not found.' });
      return res.json({ ok: true, entry: updated });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update waitlist entry' });
    }
  });

  router.post('/waitlist/:id/invite', async (req, res) => {
    try {
      const parsed = inviteWaitlistSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid invite payload.' });
      }
      const entry = await repo.auth.getWaitlistEntryById(req.params.id);
      if (!entry) return res.status(404).json({ error: 'Waitlist entry not found.' });

      const ws = await repo.auth.getWorkspaceById(parsed.data.workspaceId, 'owner');
      if (!ws) return res.status(404).json({ error: 'Selected workspace not found.' });

      const role: WorkspaceRole = parsed.data.role || 'member';
      const { invitation, rawToken } = await repo.auth.createInvitation({
        workspaceId: ws.id,
        email: entry.email,
        role,
        invitedByUserId: req.auth!.userId,
      });

      const inviteUrl = `${config.appUrl}/invite/${encodeURIComponent(rawToken)}`;
      let emailSent = false;
      let warning: string | undefined;

      if (parsed.data.sendEmail !== false) {
        try {
          const mail = await sendWorkspaceInviteEmail(config, {
            to: invitation.email,
            workspaceName: ws.name,
            inviterName: req.auth!.name || req.auth!.email || 'UNO Data Team',
            role: invitation.role,
            inviteUrl,
            themePreset: ws.themePreset,
            brandColor: ws.brandColor,
            logoUrl: ws.logoUrl,
          });
          emailSent = mail.sent;
          warning = mail.warning;
        } catch (err) {
          warning = err instanceof Error ? err.message : 'Email delivery failed; copy the invite link manually.';
        }
      }

      const updated = await repo.auth.updateWaitlistEntry(entry.id, {
        status: 'invited',
        invitedWorkspaceId: ws.id,
        invitedAt: new Date(),
      });

      return res.status(201).json({
        ok: true,
        entry: updated,
        invitation,
        inviteUrl,
        emailSent,
        warning,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to invite waitlist entry' });
    }
  });

  router.delete('/waitlist/:id', async (req, res) => {
    try {
      const deleted = await repo.auth.deleteWaitlistEntry(req.params.id);
      if (!deleted) return res.status(404).json({ error: 'Waitlist entry not found.' });
      return res.json({ ok: true, deletedId: req.params.id });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete waitlist entry' });
    }
  });

  return router;
}
