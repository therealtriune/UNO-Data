import { Router } from 'express';
import { z } from 'zod';
import type { Repository } from '../db/repository.js';

const createKeySchema = z.object({
  name: z.string().min(1).max(100),
  scopes: z.array(z.string()).default(['read']),
});

const updateKeySchema = z.object({
  name: z.string().min(1).max(100).optional(),
  scopes: z.array(z.string()).optional(),
});

export function createApiKeysRouter(repo: Repository): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const keys = await repo.listApiKeys();
    res.json({ keys });
  });

  router.post('/', async (req, res) => {
    const parsed = createKeySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid API key request' });
    }
    const created = await repo.createApiKey(parsed.data.name.trim(), parsed.data.scopes);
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
    if (parsed.data.name === undefined && parsed.data.scopes === undefined) {
      return res.status(400).json({ error: 'Provide a new name or scopes to update.' });
    }
    const updated = await repo.updateApiKey(req.params.id, {
      name: parsed.data.name?.trim(),
      scopes: parsed.data.scopes,
    });
    if (!updated) return res.status(404).json({ error: 'API key not found' });
    return res.json({ key: updated });
  });

  router.post('/:id/rotate', async (req, res) => {
    const rotated = await repo.rotateApiKey(req.params.id);
    if (!rotated) return res.status(404).json({ error: 'API key not found' });
    return res.json({
      key: rotated.summary,
      rawKey: rotated.rawKey,
    });
  });

  router.delete('/:id', async (req, res) => {
    const permanent = req.query.permanent === '1' || req.query.permanent === 'true';
    if (permanent) {
      const deleted = await repo.deleteApiKey(req.params.id);
      if (!deleted) return res.status(404).json({ error: 'API key not found' });
      return res.json({ ok: true, deleted: true });
    }
    const revoked = await repo.revokeApiKey(req.params.id);
    if (!revoked) return res.status(404).json({ error: 'API key not found or already revoked' });
    return res.json({ ok: true });
  });

  return router;
}
