import { Router } from 'express';
import { z } from 'zod';
import type { WorkspaceRole } from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import type { Repository } from '../db/repository.js';
import { auditFromRequest, listAuditLogs, recordAuditEvent } from '../services/audit-service.js';
import { sendWorkspaceInviteEmail } from '../services/email-service.js';
import { validatePublicUrlSyntax } from '../services/ssrf-guard.js';
import {
  buildAuthStatus,
  requireAdminOrOwner,
  requireAuth,
  requireNonClient,
} from './auth.js';

const securityPolicySchema = z.object({
  requireMfaForAdmins: z.boolean().optional(),
  allowExternalAi: z.boolean().optional(),
  allowMcpAccess: z.boolean().optional(),
  allowQueryApiKey: z.boolean().optional(),
  allowedEmailDomains: z.array(z.string().trim().max(120)).max(25).optional(),
});

const createWorkspaceSchema = z.object({
  name: z.string().trim().min(1, 'Workspace name is required').max(120),
  brandColor: z.string().trim().max(24).nullable().optional(),
  logoUrl: z.string().trim().max(500).nullable().optional(),
  themePreset: z.enum(['default', 'keck_usc', 'adstronaut']).nullable().optional(),
});

const updateWorkspaceSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  brandColor: z.string().trim().max(24).nullable().optional(),
  logoUrl: z.string().trim().max(500).nullable().optional(),
  themePreset: z.enum(['default', 'keck_usc', 'adstronaut']).nullable().optional(),
  securityPolicy: securityPolicySchema.optional(),
  alertWebhookUrl: z.string().trim().max(1000).nullable().optional(),
});

const inviteSchema = z.object({
  email: z.string().trim().email('Enter a valid email address').max(200),
  role: z.enum(['admin', 'member', 'viewer', 'client']),
  clientScope: z.string().trim().max(160).nullable().optional(),
  sendEmail: z.boolean().optional(),
});

const updateMemberSchema = z.object({
  role: z.enum(['owner', 'admin', 'member', 'viewer', 'client']),
  clientScope: z.string().trim().max(160).nullable().optional(),
});

export function createWorkspacesRouter(repo: Repository, config: AppConfig): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    try {
      const auth = req.auth!;
      if (auth.userId) {
        const workspaces = await repo.auth.listUserWorkspaces(auth.userId);
        return res.json({ workspaces, activeWorkspaceId: auth.workspaceId });
      }
      const ws = await repo.auth.getWorkspaceById(auth.workspaceId, auth.role);
      return res.json({ workspaces: ws ? [ws] : [], activeWorkspaceId: auth.workspaceId });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list workspaces' });
    }
  });

  router.post('/', requireNonClient(), async (req, res) => {
    try {
      const auth = req.auth!;
      if (!auth.userId) {
        return res.status(400).json({
          error: 'Claim your Super Admin email account first before creating additional workspaces.',
        });
      }
      const parsed = createWorkspaceSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid workspace name' });
      }

      const workspace = await repo.auth.createWorkspace({
        name: parsed.data.name,
        ownerUserId: auth.userId,
        brandColor: parsed.data.brandColor ?? null,
        logoUrl: parsed.data.logoUrl ?? null,
        themePreset: parsed.data.themePreset ?? null,
      });

      if (auth.sessionId) {
        await repo.auth.updateSessionWorkspace(auth.sessionId, workspace.id);
      }

      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, 'workspace.created', {
          workspaceId: workspace.id,
          targetType: 'workspace',
          targetId: workspace.id,
          metadata: { name: workspace.name },
        })
      );

      const status = await buildAuthStatus(req, repo, config);
      return res.status(201).json({ workspace, auth: status });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create workspace' });
    }
  });

  router.patch('/current', requireAdminOrOwner(), async (req, res) => {
    try {
      const parsed = updateWorkspaceSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid workspace update' });
      }
      const { alertWebhookUrl, ...workspacePatch } = parsed.data;
      if (alertWebhookUrl !== undefined) {
        if (alertWebhookUrl === null || alertWebhookUrl === '') {
          await repo.setWorkspaceAlertWebhook(req.auth!.workspaceId, null);
        } else {
          let validatedUrl: URL;
          try {
            validatedUrl = validatePublicUrlSyntax(alertWebhookUrl, { requireHttps: true });
          } catch (err) {
            return res.status(400).json({
              error: `Invalid alertWebhookUrl: ${err instanceof Error ? err.message : 'must be a public HTTPS URL'}`,
            });
          }
          await repo.setWorkspaceAlertWebhook(req.auth!.workspaceId, validatedUrl.toString());
        }
      }

      const updated = await repo.auth.updateWorkspace(req.auth!.workspaceId, workspacePatch);
      if (!updated) return res.status(404).json({ error: 'Workspace not found' });
      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, parsed.data.securityPolicy ? 'workspace.policy_updated' : 'workspace.updated', {
          targetType: 'workspace',
          targetId: req.auth!.workspaceId,
          metadata: {
            fields: Object.keys(parsed.data),
            ...(alertWebhookUrl !== undefined ? { alertWebhookUpdated: true, alertWebhookCleared: !alertWebhookUrl } : {}),
            ...(parsed.data.securityPolicy ? { securityPolicy: parsed.data.securityPolicy } : {}),
          },
        })
      );
      return res.json({ workspace: updated });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update workspace' });
    }
  });

  router.get('/current/audit-logs', requireAdminOrOwner(), async (req, res) => {
    try {
      const limit = Number(req.query.limit || 100);
      const offset = Number(req.query.offset || 0);
      const actionPrefix = typeof req.query.action === 'string' ? req.query.action : undefined;
      const logs = await listAuditLogs(repo.db, {
        workspaceId: req.auth!.workspaceId,
        limit,
        offset,
        actionPrefix,
      });
      return res.json({ logs });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load audit logs' });
    }
  });

  router.delete('/current', async (req, res) => {
    try {
      const auth = req.auth!;
      if (auth.role !== 'owner' && !auth.isSuperAdmin) {
        return res.status(403).json({ error: 'Only a Workspace Owner can delete a workspace.' });
      }
      if (auth.workspaceId === 'ws_default') {
        return res.status(400).json({ error: 'The primary UNO Workspace cannot be deleted.' });
      }

      const userWorkspaces = auth.userId ? await repo.auth.listUserWorkspaces(auth.userId) : [];
      const remaining = userWorkspaces.filter((w) => w.id !== auth.workspaceId);
      if (!auth.isSuperAdmin && remaining.length === 0) {
        return res.status(400).json({
          error: 'You cannot delete your only workspace. Create another workspace first.',
        });
      }

      const deletedId = auth.workspaceId;
      const deleted = await repo.auth.deleteWorkspace(deletedId);
      if (!deleted) {
        return res.status(404).json({ error: 'Workspace not found.' });
      }

      const nextWorkspaceId =
        remaining.find((w) => w.id === 'ws_default')?.id ||
        remaining[0]?.id ||
        'ws_default';

      if (auth.sessionId) {
        await repo.auth.updateSessionWorkspace(auth.sessionId, nextWorkspaceId);
      }

      const status = await buildAuthStatus(req, repo, config);
      return res.json({ ok: true, deletedWorkspaceId: deletedId, auth: status });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete workspace';
      return res.status(msg.includes('cannot be deleted') ? 400 : 500).json({ error: msg });
    }
  });

  router.post('/switch', async (req, res) => {
    try {
      const auth = req.auth!;
      const targetId = typeof req.body?.workspaceId === 'string' ? req.body.workspaceId.trim() : '';
      if (!targetId) {
        return res.status(400).json({ error: 'workspaceId is required.' });
      }
      if (!auth.userId || !auth.sessionId) {
        return res.status(400).json({ error: 'Workspace switching requires a signed-in user session.' });
      }

      const membership = await repo.auth.getMembership(targetId, auth.userId);
      if (!membership && !auth.isSuperAdmin) {
        return res.status(403).json({ error: 'You do not have access to this workspace.' });
      }
      const exists = await repo.auth.getWorkspaceById(targetId, membership?.role || 'owner');
      if (!exists) {
        return res.status(404).json({ error: 'Workspace not found.' });
      }

      await repo.auth.updateSessionWorkspace(auth.sessionId, targetId);
      const status = await buildAuthStatus(req, repo, config);
      return res.json({ ok: true, auth: status });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to switch workspace' });
    }
  });

  router.get('/current/members', requireNonClient(), async (req, res) => {
    try {
      const workspaceId = req.auth!.workspaceId;
      const [members, invitations, clientsRes] = await Promise.all([
        repo.auth.listWorkspaceMembers(workspaceId),
        repo.auth.listWorkspaceInvitations(workspaceId),
        repo.db.query<{ client_name: string }>(
          `SELECT DISTINCT client_name FROM connections
           WHERE workspace_id = $1 AND client_name IS NOT NULL AND TRIM(client_name) <> ''
           ORDER BY client_name ASC`,
          [workspaceId]
        ),
      ]);
      return res.json({
        members,
        invitations,
        availableClients: clientsRes.rows.map((r) => String(r.client_name)).filter(Boolean),
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load workspace team' });
    }
  });

  router.post('/current/invitations', requireAdminOrOwner(), async (req, res) => {
    try {
      const parsed = inviteSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid invitation payload' });
      }
      if (parsed.data.role === 'client' && !parsed.data.clientScope?.trim()) {
        return res.status(400).json({
          error: 'Please select or enter a Client Name scope when inviting a Client Portal user.',
        });
      }

      const workspaceId = req.auth!.workspaceId;
      const ws = await repo.auth.getWorkspaceById(workspaceId, 'owner');
      const { invitation, rawToken } = await repo.auth.createInvitation({
        workspaceId,
        email: parsed.data.email,
        role: parsed.data.role as WorkspaceRole,
        clientScope: parsed.data.role === 'client' ? parsed.data.clientScope?.trim() || null : null,
        invitedByUserId: req.auth!.userId,
      });

      const inviteUrl = `${config.appUrl}/invite/${encodeURIComponent(rawToken)}`;
      let emailSent = false;
      let warning: string | undefined;

      if (parsed.data.sendEmail !== false) {
        try {
          const mail = await sendWorkspaceInviteEmail(config, {
            to: invitation.email,
            workspaceName: ws?.name || 'UNO Data Workspace',
            inviterName: req.auth!.name || req.auth!.email || 'Workspace Admin',
            role: invitation.role,
            clientScope: invitation.clientScope,
            inviteUrl,
            themePreset: ws?.themePreset,
            brandColor: ws?.brandColor,
            logoUrl: ws?.logoUrl,
          });
          emailSent = mail.sent;
          warning = mail.warning;
        } catch (err) {
          warning = err instanceof Error ? err.message : 'Email delivery failed; share the invite link manually.';
        }
      }

      return res.status(201).json({
        invitation,
        inviteUrl,
        emailSent,
        warning,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create invitation' });
    }
  });

  router.delete('/current/invitations/:id', requireAdminOrOwner(), async (req, res) => {
    const deleted = await repo.auth.revokeInvitation(req.auth!.workspaceId, req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Invitation not found' });
    return res.json({ ok: true });
  });

  router.patch('/current/members/:userId', requireAdminOrOwner(), async (req, res) => {
    try {
      const parsed = updateMemberSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid role update' });
      }
      if (parsed.data.role === 'client' && !parsed.data.clientScope?.trim()) {
        return res.status(400).json({ error: 'Client Portal users must be assigned a Client Name scope.' });
      }

      const workspaceId = req.auth!.workspaceId;
      const targetUserId = req.params.userId;
      const existing = await repo.auth.getMembership(workspaceId, targetUserId);
      if (!existing) return res.status(404).json({ error: 'Member not found' });

      if (existing.role === 'owner' && req.auth!.role !== 'owner' && !req.auth!.isSuperAdmin) {
        return res.status(403).json({ error: 'Only a Workspace Owner can modify another Owner.' });
      }

      if (existing.role === 'owner' && parsed.data.role !== 'owner') {
        const owners = await repo.auth.countWorkspaceOwners(workspaceId);
        if (owners <= 1) {
          return res.status(400).json({ error: 'Cannot downgrade the last Owner of this workspace.' });
        }
      }

      if (parsed.data.role === 'owner' && req.auth!.role !== 'owner' && !req.auth!.isSuperAdmin) {
        return res.status(403).json({ error: 'Only a Workspace Owner can promote another Owner.' });
      }

      await repo.auth.updateMemberRole(workspaceId, targetUserId, parsed.data.role, parsed.data.clientScope);
      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, 'workspace.member_role_updated', {
          workspaceId,
          targetType: 'user',
          targetId: targetUserId,
          metadata: {
            previousRole: existing.role,
            newRole: parsed.data.role,
            clientScope: parsed.data.clientScope || null,
          },
        })
      );
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update member' });
    }
  });

  router.delete('/current/members/:userId', requireAdminOrOwner(), async (req, res) => {
    try {
      const workspaceId = req.auth!.workspaceId;
      const targetUserId = req.params.userId;
      const existing = await repo.auth.getMembership(workspaceId, targetUserId);
      if (!existing) return res.status(404).json({ error: 'Member not found' });

      if (existing.role === 'owner' && req.auth!.role !== 'owner' && !req.auth!.isSuperAdmin) {
        return res.status(403).json({ error: 'Only a Workspace Owner can remove another Owner.' });
      }

      if (existing.role === 'owner') {
        const owners = await repo.auth.countWorkspaceOwners(workspaceId);
        if (owners <= 1) {
          return res.status(400).json({ error: 'Cannot remove the last Owner of this workspace.' });
        }
      }

      await repo.auth.removeMember(workspaceId, targetUserId);
      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, 'workspace.member_removed', {
          workspaceId,
          targetType: 'user',
          targetId: targetUserId,
          metadata: { removedRole: existing.role },
        })
      );
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to remove member' });
    }
  });

  return router;
}

export function createInvitationsRouter(repo: Repository, config: AppConfig): Router {
  const router = Router();

  router.get('/:token', async (req, res) => {
    try {
      const preview = await repo.auth.getInvitationByToken(req.params.token);
      if (!preview) {
        return res.status(404).json({ error: 'Invitation link not found.' });
      }
      return res.json({ invitation: preview });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load invitation' });
    }
  });

  router.post('/:token/accept', requireAuth(repo, config), async (req, res) => {
    try {
      const auth = req.auth!;
      if (!auth.userId) {
        return res.status(400).json({ error: 'Please sign in with a user account to accept this invitation.' });
      }
      const accepted = await repo.auth.acceptInvitation(req.params.token, auth.userId);
      if (!accepted) {
        return res.status(400).json({ error: 'This invitation link is invalid, expired, or already used.' });
      }
      if (auth.sessionId) {
        await repo.auth.updateSessionWorkspace(auth.sessionId, accepted.workspaceId);
      }
      const status = await buildAuthStatus(req, repo, config);
      return res.json({ ok: true, workspaceId: accepted.workspaceId, role: accepted.role, auth: status });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to accept invitation' });
    }
  });

  return router;
}
