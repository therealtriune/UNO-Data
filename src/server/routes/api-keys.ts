import { Router } from 'express';
import { z } from 'zod';
import { VALID_API_KEY_SCOPES } from '../../shared/types.js';
import type { Repository } from '../db/repository.js';
import { normalizeRestrictionList, normalizeScopeList } from '../services/api-key-auth.js';
import { auditFromRequest, recordAuditEvent } from '../services/audit-service.js';

const scopeSchema = z.enum(VALID_API_KEY_SCOPES as [string, ...string[]]);

const createKeySchema = z.object({
  name: z.string().min(1).max(100),
  scopes: z.array(scopeSchema).min(1).max(12).default(['read']),
  allowedClients: z.array(z.string().min(1).max(160)).max(100).default([]),
  allowedAccounts: z.array(z.string().min(1).max(200)).max(200).default([]),
});

const updateKeySchema = z.object({
  name: z.string().min(1).max(100).optional(),
  scopes: z.array(scopeSchema).min(1).max(12).optional(),
  allowedClients: z.array(z.string().min(1).max(160)).max(100).optional(),
  allowedAccounts: z.array(z.string().min(1).max(200)).max(200).optional(),
});

import { requireAdminOrOwner } from './auth.js';

export function createApiKeysRouter(repo: Repository): Router {
  const router = Router();
  router.use(requireAdminOrOwner());

  router.get('/', async (req, res) => {
    const keys = await repo.listApiKeys(req.auth?.workspaceId);
    res.json({ keys });
  });

  router.post('/', async (req, res) => {
    const parsed = createKeySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid API key request' });
    }
    const created = await repo.createApiKey(
      parsed.data.name.trim(),
      normalizeScopeList(parsed.data.scopes),
      {
        workspaceId: req.auth?.workspaceId,
        allowedClients: normalizeRestrictionList(parsed.data.allowedClients),
        allowedAccounts: normalizeRestrictionList(parsed.data.allowedAccounts),
      }
    );
    await recordAuditEvent(
      repo.db,
      auditFromRequest(req, 'api_key.created', {
        targetType: 'api_key',
        targetId: created.summary.id,
        metadata: {
          name: created.summary.name,
          prefix: created.summary.keyPrefix,
          scopes: created.summary.scopes,
        },
      })
    );
    return res.status(201).json({
      key: created.summary,
      rawKey: created.rawKey,
    });
  });

  router.patch('/:id', async (req, res) => {
    const parsed = updateKeySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid API key update' });
    }
    if (
      parsed.data.name === undefined &&
      parsed.data.scopes === undefined &&
      parsed.data.allowedClients === undefined &&
      parsed.data.allowedAccounts === undefined
    ) {
      return res.status(400).json({ error: 'Provide a new name, scopes, or client/account restrictions to update.' });
    }
    const updated = await repo.updateApiKey(
      req.params.id,
      {
        name: parsed.data.name?.trim(),
        scopes: parsed.data.scopes ? normalizeScopeList(parsed.data.scopes) : undefined,
        allowedClients:
          parsed.data.allowedClients !== undefined
            ? normalizeRestrictionList(parsed.data.allowedClients)
            : undefined,
        allowedAccounts:
          parsed.data.allowedAccounts !== undefined
            ? normalizeRestrictionList(parsed.data.allowedAccounts)
            : undefined,
      },
      req.auth?.workspaceId
    );
    if (!updated) return res.status(404).json({ error: 'API key not found' });
    await recordAuditEvent(
      repo.db,
      auditFromRequest(req, 'api_key.updated', {
        targetType: 'api_key',
        targetId: updated.id,
        metadata: { scopes: updated.scopes },
      })
    );
    return res.json({ key: updated });
  });

  router.post('/:id/rotate', async (req, res) => {
    const rotated = await repo.rotateApiKey(req.params.id, req.auth?.workspaceId);
    if (!rotated) return res.status(404).json({ error: 'API key not found' });
    await recordAuditEvent(
      repo.db,
      auditFromRequest(req, 'api_key.rotated', {
        targetType: 'api_key',
        targetId: rotated.summary.id,
        metadata: { prefix: rotated.summary.keyPrefix },
      })
    );
    return res.json({
      key: rotated.summary,
      rawKey: rotated.rawKey,
    });
  });

  router.delete('/:id', async (req, res) => {
    const permanent = req.query.permanent === '1' || req.query.permanent === 'true';
    if (permanent) {
      const deleted = await repo.deleteApiKey(req.params.id, req.auth?.workspaceId);
      if (!deleted) return res.status(404).json({ error: 'API key not found' });
      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, 'api_key.deleted', { targetType: 'api_key', targetId: req.params.id })
      );
      return res.json({ ok: true, deleted: true });
    }
    const revoked = await repo.revokeApiKey(req.params.id, req.auth?.workspaceId);
    if (!revoked) return res.status(404).json({ error: 'API key not found or already revoked' });
    await recordAuditEvent(
      repo.db,
      auditFromRequest(req, 'api_key.revoked', { targetType: 'api_key', targetId: req.params.id })
    );
    return res.json({ ok: true });
  });

  return router;
}
