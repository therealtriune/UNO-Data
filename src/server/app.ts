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
import { createDashboardsAdminRouter, createDashboardsPublicRouter } from './routes/dashboards.js';
import { createAiRouter } from './routes/ai.js';
import { createMcpRouter } from './routes/mcp.js';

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
  app.use(express.json({ limit: '15mb' }));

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
<style>body{font-family:system-ui,-apple-system,sans-serif;max-width:760px;margin:48px auto;padding:0 20px 64px;line-height:1.65;color:#2A211D;background:#FBF1E7}h1{font-size:28px;margin-bottom:4px}h2{font-size:18px;margin-top:26px;color:#1C1613}p,li{font-size:15px}ul{padding-left:20px}.meta{color:#6E625B;font-size:13px;margin-bottom:24px}.box{background:#FFFCF8;border:1px solid #E8DCD0;border-radius:10px;padding:16px 20px;margin-top:16px}</style>
</head>
<body>
<h1>Privacy Policy — UNO Data</h1>
<p class="meta">Effective Date: December 2026 · Operated by UNO Marketing Creative (<a href="https://www.unomarketing.net">unomarketing.net</a>) · Contact: <a href="mailto:orlando@unomarketing.net">orlando@unomarketing.net</a></p>
<p>UNO Data (<a href="https://data.unomarketing.net">https://data.unomarketing.net</a>) is a marketing analytics and reporting platform operated by UNO Marketing Creative for our agency team and authorized clients.</p>

<h2>1. Data Accessed</h2>
<p>UNO Data accesses only the marketing, analytics, commerce, and CRM reporting data that an authorized user explicitly connects via OAuth 2.0 or API credentials. Specifically, for Google APIs:</p>
<ul>
  <li><strong>Google Analytics 4 (<code>https://www.googleapis.com/auth/analytics.readonly</code>):</strong> Read-only access to GA4 account/property lists and aggregated website performance metrics (date, channel grouping, source/medium, sessions, users, pageviews, conversions, and ecommerce revenue).</li>
  <li><strong>Google Ads (<code>https://www.googleapis.com/auth/adwords</code>):</strong> Read-only reporting queries for accessible Google Ads customer accounts and aggregated campaign/ad group metrics (date, campaign, impressions, clicks, spend/cost, conversions, and conversion value). UNO Data does not create, edit, pause, or delete Google Ads campaigns or settings.</li>
</ul>
<p>UNO Data does not access Gmail, Google Drive, Google Photos, Contacts, Calendar, or any personally identifiable end-user website visitor records.</p>

<h2>2. How We Use Google User Data</h2>
<p>Raw and aggregated Google user data is used exclusively to provide user-facing marketing reporting features inside UNO Data: normalizing cross-channel performance metrics, displaying charts and tables in the authenticated workspace, and syncing user-authorized reports to the user's own dashboards, spreadsheets, or databases. Google user data is never used for targeted advertising, ad retargeting, creditworthiness/lending, or any purpose unrelated to providing the user-facing analytics service.</p>

<h2>3. Data Sharing &amp; Transfer</h2>
<p>UNO Data does <strong>not</strong> sell, rent, trade, or transfer raw or aggregated Google user data to third parties, data brokers, or advertising networks. Data is stored only on UNO Data managed cloud PostgreSQL infrastructure strictly to operate the application, and is exported only to destinations explicitly configured and owned by the authorized user (such as their own BI reports, spreadsheets, or warehouse).</p>

<h2>4. Limited Use &amp; AI/ML Policy</h2>
<div class="box">
  <p style="margin:0 0 10px 0"><strong>Google API Limited Use Compliance:</strong> UNO Data's use and transfer to any other app of information received from Google APIs will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>
  <p style="margin:0"><strong>No AI/ML Training:</strong> Raw and aggregated/anonymized Google user data is never used to develop, improve, or train generalized artificial intelligence (AI) or machine learning (ML) models, and is never transferred to third-party AI/ML services.</p>
</div>

<h2>5. Data Protection &amp; Security</h2>
<ul>
  <li>All OAuth access tokens and refresh tokens are encrypted at rest using <strong>AES-256-GCM</strong> authenticated encryption inside our private PostgreSQL database.</li>
  <li>All data in transit between Google APIs, UNO Data, and connected reporting tools is encrypted over <strong>HTTPS / TLS</strong>.</li>
  <li>Workspace access is protected by HMAC-signed HttpOnly session cookies, and read-only reporting API keys are stored only as one-way <strong>SHA-256</strong> hashes.</li>
</ul>

<h2>6. Data Retention &amp; Deletion</h2>
<p>OAuth tokens and synced reporting metrics are retained only while the corresponding data source connection remains active in UNO Data. Users can revoke access or delete their data at any time:</p>
<ul>
  <li><strong>In-App Deletion:</strong> Deleting a connection in UNO Data (<em>Data Sources → Remove</em>) immediately and permanently deletes its encrypted OAuth tokens and all synced reporting rows (<code>ON DELETE CASCADE</code>) from PostgreSQL.</li>
  <li><strong>Google Account Revocation:</strong> Users may revoke UNO Data's OAuth access at any time from <a href="https://myaccount.google.com/permissions">Google Account Security Permissions</a>, which immediately stops all future API access.</li>
  <li><strong>Deletion Requests:</strong> Email <a href="mailto:orlando@unomarketing.net">orlando@unomarketing.net</a> to request immediate manual deletion of any stored account data; requests are fulfilled within 7 business days.</li>
</ul>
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

  // Public / Client Viewer shared dashboards API (self-guarded via admin cookie, viewer cookie, or public link)
  app.use('/api/public/dashboards', createDashboardsPublicRouter(repo, config));

  // Unified REST API (authenticated via API key or admin preview)
  app.use('/api/v1', createWindsorApiRouter(repo, config));

  // Streamable HTTP MCP Server (authenticated via UNO Data API key)
  const mcpRouter = createMcpRouter(repo, syncEngine, config);
  app.use('/mcp', mcpRouter);
  app.use('/api/mcp', mcpRouter);

  // Management API (protected if ADMIN_PASSWORD is set)
  const adminGuard = requireAdmin(config);
  app.use('/api/connections', (req, res, next) => {
    // Allow OAuth callbacks from third-party redirects without failing cross-site cookie edge cases
    if (req.path.startsWith('/oauth/') && req.path.endsWith('/callback')) {
      return next();
    }
    return adminGuard(req, res, next);
  }, createConnectionsRouter(repo, syncEngine, config));

  app.use('/api/dashboards', adminGuard, createDashboardsAdminRouter(repo, config));
  app.use('/api/ai', (req, res, next) => {
    if (req.path === '/oauth/openrouter/callback') {
      return next();
    }
    return adminGuard(req, res, next);
  }, createAiRouter(repo, config));
  app.use('/api/destinations', adminGuard, createDestinationsRouter(repo, syncEngine));
  app.use('/api/schedules', adminGuard, createSchedulesRouter(repo, scheduler));
  app.use('/api/api-keys', adminGuard, createApiKeysRouter(repo));
  app.use('/api', adminGuard, createOverviewRouter(repo, config, scheduler));

  // Serve built React SPA in production
  const webDist = path.resolve(process.cwd(), 'dist/web');
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path === '/health' || req.path === '/mcp') return next();
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  return { app, syncEngine, scheduler };
}
