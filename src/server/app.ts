import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import cors from 'cors';
import type { AppConfig } from './config.js';
import type { Repository } from './db/repository.js';
import { SyncEngine } from './services/sync-engine.js';
import { SyncScheduler } from './services/scheduler.js';
import { createAuthRouter, requireAdmin } from './routes/auth.js';
import { createWindsorApiRouter } from './routes/windsor-api.js';
import { createConnectionsRouter } from './routes/connections.js';
import { createDestinationsRouter } from './routes/destinations.js';
import { createSchedulesRouter } from './routes/schedules.js';
import { createApiKeysRouter } from './routes/api-keys.js';
import { createOverviewRouter } from './routes/overview.js';

export interface AppContext {
  app: Express;
  syncEngine: SyncEngine;
  scheduler: SyncScheduler;
}

export function createApp(repo: Repository, config: AppConfig): AppContext {
  const app = express();
  const syncEngine = new SyncEngine(repo, config);
  const scheduler = new SyncScheduler(repo, syncEngine);

  app.use(cors());
  app.use(express.json({ limit: '5mb' }));

  app.get('/health', async (_req, res) => {
    try {
      await repo.db.query('SELECT 1');
      res.json({
        ok: true,
        driver: repo.db.driver,
        activeCronJobs: scheduler.activeCount(),
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Auth routes (public)
  app.use('/api/auth', createAuthRouter(config));

  // Windsor-compatible unified data API (authenticated via API key or admin preview)
  app.use('/api/v1', createWindsorApiRouter(repo, config));

  // Management API (protected if ADMIN_PASSWORD is set)
  const adminGuard = requireAdmin(config);
  app.use('/api/connections', (req, res, next) => {
    // Allow OAuth callbacks from third-party redirects without failing cross-site cookie edge cases
    if (req.path.startsWith('/oauth/') && req.path.endsWith('/callback')) {
      return next();
    }
    return adminGuard(req, res, next);
  }, createConnectionsRouter(repo, syncEngine, config));

  app.use('/api/destinations', adminGuard, createDestinationsRouter(repo, syncEngine));
  app.use('/api/schedules', adminGuard, createSchedulesRouter(repo, scheduler));
  app.use('/api/api-keys', adminGuard, createApiKeysRouter(repo));
  app.use('/api', adminGuard, createOverviewRouter(repo, config, scheduler));

  // Serve built React SPA in production
  const webDist = path.resolve(process.cwd(), 'dist/web');
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path === '/health') return next();
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  return { app, syncEngine, scheduler };
}
