import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';
import { createApp } from '../src/server/app.js';
import type { AppConfig } from '../src/server/config.js';

describe('UNO Data Streamable HTTP MCP Server (/mcp)', () => {
  let db: Database;
  let app: Express;
  let readOnlyKey: string;
  let writeKey: string;

  const testConfig: AppConfig = {
    port: 0,
    appUrl: 'https://data.unomarketing.net',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'c'.repeat(64),
    adminPassword: null,
    enableEmbeddedWorker: false,
    syncAlertWebhookUrl: null,
    email: {
      resendApiKey: null,
      fromEmail: 'UNO Data Reports <reports@unomarketing.net>',
    },
    oauth: {
      meta: {},
      google: {},
      microsoftAds: {},
      tiktok: {},
      linkedin: {},
      linkedinOrganic: {},
      shopify: {},
      hubspot: {},
      salesforce: { loginUrl: 'https://login.salesforce.com' },
      pinterest: {},
      snapchat: {},
      reddit: {},
      amazonAds: {},
      adroll: {},
    },
  };

  beforeAll(async () => {
    db = await createDatabase({ pgliteDir: 'memory://' });
    await runMigrations(db);
    const repo = new Repository(db, testConfig.encryptionKey);
    const initial = await repo.ensureDefaultApiKey();
    readOnlyKey = initial.rawKey!;
    const createdWrite = await repo.createApiKey('MCP Write Key', ['read', 'dashboards:write', 'sync:write']);
    writeKey = createdWrite.rawKey;
    const ctx = createApp(repo, testConfig);
    app = ctx.app;

    const suiteRes = await request(app).post('/api/connections/demo-suite');
    expect(suiteRes.status).toBe(200);
  });

  afterAll(async () => {
    await db.close();
  });

  it('rejects unauthenticated requests to /mcp', async () => {
    const res = await request(app).post('/mcp').send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26' },
    });
    expect(res.status).toBe(401);
  });

  it('handles initialize, notifications/initialized, ping, scoped tools/list, and resources', async () => {
    const initRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${readOnlyKey}`)
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          clientInfo: { name: 'test-client', version: '1.0' },
        },
      });
    expect(initRes.status).toBe(200);
    expect(initRes.body.result.protocolVersion).toBe('2025-06-18');
    expect(initRes.body.result.serverInfo.name).toBe('uno-data');

    const notifRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${readOnlyKey}`)
      .send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(notifRes.status).toBe(202);

    // Read-only key sees read tools only (no write/sync tools)
    const roToolsRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${readOnlyKey}`)
      .send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    expect(roToolsRes.status).toBe(200);
    const roNames = roToolsRes.body.result.tools.map((t: { name: string }) => t.name);
    expect(roNames).toContain('list_accounts');
    expect(roNames).toContain('get_overview');
    expect(roNames).toContain('query_metrics');
    expect(roNames).toContain('query_breakdowns');
    expect(roNames).not.toContain('upsert_ai_dashboard');
    expect(roNames).not.toContain('trigger_sync');

    // Write-scoped key sees all tools including write/sync
    const rwToolsRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${writeKey}`)
      .send({ jsonrpc: '2.0', id: 20, method: 'tools/list' });
    expect(rwToolsRes.status).toBe(200);
    const rwNames = rwToolsRes.body.result.tools.map((t: { name: string }) => t.name);
    expect(rwNames).toContain('upsert_ai_dashboard');
    expect(rwNames).toContain('trigger_sync');

    const resRead = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${readOnlyKey}`)
      .send({ jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: 'uno://schema' } });
    expect(resRead.status).toBe(200);
    expect(resRead.body.result.contents[0].text).toContain('roas');
  });

  it('blocks write tools for read-only keys and executes analytics, dashboard upsert, and sync tools for write-scoped keys', async () => {
    // Read-only key is denied upsert_ai_dashboard and trigger_sync
    const deniedUpsert = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${readOnlyKey}`)
      .send({
        jsonrpc: '2.0',
        id: 90,
        method: 'tools/call',
        params: {
          name: 'upsert_ai_dashboard',
          arguments: {
            title: 'Unauthorized Board',
            html_code: '<!DOCTYPE html><html><body>hacked</body></html>',
          },
        },
      });
    expect(deniedUpsert.status).toBe(200);
    expect(deniedUpsert.body.error?.code).toBe(-32003);

    const deniedSync = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${readOnlyKey}`)
      .send({
        jsonrpc: '2.0',
        id: 91,
        method: 'tools/call',
        params: { name: 'trigger_sync', arguments: { source: 'meta_ads' } },
      });
    expect(deniedSync.status).toBe(200);
    expect(deniedSync.body.error?.code).toBe(-32003);

    const accountsRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${readOnlyKey}`)
      .send({
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: { name: 'list_accounts', arguments: {} },
      });
    expect(accountsRes.status).toBe(200);
    expect(accountsRes.body.result.structuredContent.connectionCount).toBe(6);

    const overviewRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${readOnlyKey}`)
      .send({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: { name: 'get_overview', arguments: { date_preset: 'last_14d' } },
      });
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.result.structuredContent.kpis.spend).toBeGreaterThan(0);

    const queryRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${readOnlyKey}`)
      .send({
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: {
          name: 'query_metrics',
          arguments: { date_preset: 'last_14d', group_by: ['source'], sort_by: 'spend', limit: 10 },
        },
      });
    expect(queryRes.status).toBe(200);
    expect(queryRes.body.result.structuredContent.rows.length).toBe(6);

    // Create AI Dashboard via MCP with write-scoped key and fetch its scoped summary
    const upsertRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${writeKey}`)
      .send({
        jsonrpc: '2.0',
        id: 13,
        method: 'tools/call',
        params: {
          name: 'upsert_ai_dashboard',
          arguments: {
            title: 'MCP Executive Deck',
            html_code: '<!DOCTYPE html><html><body><div id="kpi">Ready</div></body></html>',
            layout_mode: 'landscape_16_9',
          },
        },
      });
    expect(upsertRes.status).toBe(200);
    const createdId = upsertRes.body.result.structuredContent.id as string;
    expect(upsertRes.body.result.structuredContent.action).toBe('created');

    const dashSummaryRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${writeKey}`)
      .send({
        jsonrpc: '2.0',
        id: 14,
        method: 'tools/call',
        params: { name: 'get_dashboard_summary', arguments: { dashboard_id: createdId } },
      });
    expect(dashSummaryRes.status).toBe(200);
    expect(dashSummaryRes.body.result.structuredContent.summary.kpis.spend).toBeGreaterThan(0);
    expect(dashSummaryRes.body.result.structuredContent.dashboard.htmlCode).toBeUndefined();

    const dashSummaryWithHtmlRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${writeKey}`)
      .send({
        jsonrpc: '2.0',
        id: 140,
        method: 'tools/call',
        params: { name: 'get_dashboard_summary', arguments: { dashboard_id: createdId, include_html: true } },
      });
    expect(dashSummaryWithHtmlRes.status).toBe(200);
    expect(dashSummaryWithHtmlRes.body.result.structuredContent.dashboard.htmlCode).toContain('<div id="kpi">Ready</div>');

    // Trigger sync via MCP for meta_ads with write-scoped key
    const syncRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${writeKey}`)
      .send({
        jsonrpc: '2.0',
        id: 15,
        method: 'tools/call',
        params: { name: 'trigger_sync', arguments: { source: 'meta_ads', lookback_days: 7 } },
      });
    expect(syncRes.status).toBe(200);
    expect(syncRes.body.result.structuredContent.synced).toBe(1);
    expect(syncRes.body.result.structuredContent.results[0].ok).toBe(true);
  });
});
