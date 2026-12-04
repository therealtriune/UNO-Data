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

  app.get('/privacy', (_req, res) => {
    res.type('html').send(`<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Privacy Policy — UNO Data</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;max-width:720px;margin:48px auto;padding:0 20px;line-height:1.6;color:#1a1917;background:#f7f5f0}h1{font-size:26px}h2{font-size:17px;margin-top:24px}</style>
</head>
<body>
<h1>Privacy Policy — UNO Data</h1>
<p>UNO Data is a self-hosted marketing analytics and ETL application operated privately by UNO Marketing Creative.</p>
<h2>1. Data Accessed</h2>
<p>When you authorize third-party platforms (such as Google Analytics 4, Google Ads, Meta Ads, TikTok Ads, LinkedIn Ads, Shopify, Stripe, HubSpot, or Salesforce), UNO Data accesses only read-only marketing, analytics, commerce, and CRM reporting metrics explicitly authorized via OAuth 2.0 or API credentials.</p>
<h2>2. Data Storage &amp; Security</h2>
<p>OAuth tokens and credentials are encrypted at rest using AES-256-GCM inside the operator's private PostgreSQL database. Reporting metrics are stored solely for the operator's internal dashboards, spreadsheets, and data warehouse syncs.</p>
<h2>3. Data Sharing &amp; Deletion</h2>
<p>UNO Data does not sell, share, or transfer your Google or third-party user data to external third parties. You may revoke access at any time from your Google Account security settings or by deleting the connection inside UNO Data, which permanently removes its stored tokens and synced rows.</p>
</body></html>`);
  });

  app.get('/terms', (_req, res) => {
    res.type('html').send(`<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Terms of Service — UNO Data</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;max-width:720px;margin:48px auto;padding:0 20px;line-height:1.6;color:#1a1917;background:#f7f5f0}h1{font-size:26px}</style>
</head>
<body>
<h1>Terms of Service — UNO Data</h1>
<p>UNO Data is an internal, self-hosted data integration tool operated by UNO Marketing Creative for authorized team members and connected client accounts. Use is restricted to authorized personnel.</p>
</body></html>`);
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
