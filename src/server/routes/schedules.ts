import { Router } from 'express';
import cron from 'node-cron';
import { z } from 'zod';
import type { Repository } from '../db/repository.js';
import type { SyncScheduler } from '../services/scheduler.js';

const createScheduleSchema = z.object({
  name: z.string().min(1).max(120),
  targetType: z.enum(['connection', 'destination', 'all_sources']),
  targetId: z.string().nullable().optional(),
  cronExpression: z.string().min(5),
  lookbackDays: z.number().int().min(1).max(365).default(7),
  enabled: z.boolean().default(true),
});

export function createSchedulesRouter(repo: Repository, scheduler: SyncScheduler): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const schedules = await repo.listSchedules();
    res.json({ schedules, activeCronCount: scheduler.activeCount() });
  });

  router.get('/runs', async (req, res) => {
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    const runs = await repo.listSyncRuns(limit);
    res.json({ runs });
  });

  router.post('/', async (req, res) => {
    try {
      const parsed = createScheduleSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid schedule' });
      }
      if (!cron.validate(parsed.data.cronExpression)) {
        return res.status(400).json({ error: `Invalid cron expression: "${parsed.data.cronExpression}"` });
      }
      const schedule = await repo.createSchedule(parsed.data);
      await scheduler.reload();
      return res.status(201).json({ schedule });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.patch('/:id', async (req, res) => {
    try {
      const patch = req.body || {};
      if (patch.cronExpression && !cron.validate(String(patch.cronExpression))) {
        return res.status(400).json({ error: `Invalid cron expression: "${patch.cronExpression}"` });
      }
      const updated = await repo.updateSchedule(req.params.id, {
        enabled: typeof patch.enabled === 'boolean' ? patch.enabled : undefined,
        cronExpression: typeof patch.cronExpression === 'string' ? patch.cronExpression : undefined,
        lookbackDays: typeof patch.lookbackDays === 'number' ? patch.lookbackDays : undefined,
        name: typeof patch.name === 'string' ? patch.name : undefined,
      });
      if (!updated) return res.status(404).json({ error: 'Schedule not found' });
      await scheduler.reload();
      return res.json({ schedule: updated });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/:id/run', async (req, res) => {
    try {
      const schedules = await repo.listSchedules();
      const target = schedules.find((s) => s.id === req.params.id);
      if (!target) return res.status(404).json({ error: 'Schedule not found' });
      await scheduler.executeSchedule(target);
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.delete('/:id', async (req, res) => {
    const deleted = await repo.deleteSchedule(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Schedule not found' });
    await scheduler.reload();
    return res.json({ ok: true });
  });

  return router;
}
