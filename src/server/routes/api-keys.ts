import { Router } from 'express';
import { z } from 'zod';
import type { Repository } from '../db/repository.js';

const createKeySchema = z.object({
  name: z.string().min(1).max(100),
  scopes: z.array(z.string()).default(['read']),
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

  router.delete('/:id', async (req, res) => {
    const revoked = await repo.revokeApiKey(req.params.id);
    if (!revoked) return res.status(404).json({ error: 'API key not found or already revoked' });
    return res.json({ ok: true });
  });

  return router;
}
