import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';
import { createApp } from '../src/server/app.js';
import type { AppConfig } from '../src/server/config.js';
import { HELP_GUIDES } from '../src/web/content/helpGuides.js';

describe('Help Guides (behind sign-in) & Unlisted MCP Developer Docs (/docs/mcp)', () => {
  let db: Database;
  let app: Express;

  const testConfig: AppConfig = {
    port: 0,
    appUrl: 'https://data.unomarketing.net',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'c'.repeat(64),
    adminPassword: 'test-admin-password',
    superAdminEmail: 'founder@unomarketing.net',
    enableEmbeddedWorker: false,
    syncAlertWebhookUrl: null,
    email: {
      resendApiKey: null,
      fromEmail: 'UNO Data <reports@unomarketing.net>',
    },
    oauth: {
      meta: {},
      google: {},
      googleAuth: {},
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
    app = createApp(repo, testConfig).app;
  });

  afterAll(async () => {
    await db.close();
  });

  it('does not serve public Help Center fallback HTML in front of sign-in on /help or /guides', async () => {
    for (const route of ['/help', '/guides', '/help/looker-studio-guide']) {
      const res = await request(app).get(route);
      expect(res.text).not.toContain('id="help-center"');
      expect(res.text).not.toContain('UNO Data Help Center & Guides');
    }
  });

  it('keeps PublicSite free of /help links or HelpCenterView references', () => {
    const publicSite = fs.readFileSync(
      path.resolve(process.cwd(), 'src/web/pages/PublicSite.tsx'),
      'utf8'
    );
    expect(publicSite).not.toContain('HelpCenterView');
    expect(publicSite).not.toContain("'/help'");
    expect(publicSite).not.toContain('Help &amp; Guides');
  });

  it('serves unlisted MCP developer docs at /docs/mcp with noindex and all 13 real MCP tools', async () => {
    const res = await request(app).get('/docs/mcp');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text).toContain('content="noindex,nofollow"');
    expect(res.text).toContain('UNO Data MCP & API Reference');
    expect(res.text).toContain('https://data.unomarketing.net/mcp');
    expect(res.text).toContain('https://data.unomarketing.net/.well-known/oauth-authorization-server');
    expect(res.text).toContain('https://data.unomarketing.net/oauth/register');
    for (const toolName of [
      'list_accounts',
      'get_overview',
      'query_metrics',
      'query_breakdowns',
      'list_supported_connectors',
      'get_attribution_summary',
      'get_creative_fatigue',
      'get_anomalies_and_pacing',
      'export_mmm_dataset',
      'list_dashboards',
      'get_dashboard_summary',
      'upsert_ai_dashboard',
      'trigger_sync',
    ]) {
      expect(res.text).toContain(toolName);
    }
    expect(res.text).toContain('uno://accounts');
    expect(res.text).toContain('uno://schema');
  });

  it('keeps Help Guides content free of forbidden strings, em-dashes, and /mcp links', () => {
    const serialized = JSON.stringify(HELP_GUIDES);
    expect(serialized).not.toMatch(/postgresql|railway|windsor|supermetrics/i);
    expect(serialized).not.toMatch(/\bmcp\b/i);
    expect(serialized).not.toContain('\u2014');
  });

  it('uses hex colors only in Help Guides & Docs source files', () => {
    const files = ['src/web/content/helpGuides.ts', 'src/web/pages/HelpCenter.tsx'];
    for (const rel of files) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      expect(content).not.toMatch(/\brgba?\s*\(/i);
      expect(content).not.toContain('\u2014');
    }
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/web/index.css'), 'utf8');
    const hcSection = css.slice(css.indexOf('/* Help Center'));
    expect(hcSection.length).toBeGreaterThan(100);
    expect(hcSection).not.toMatch(/\brgba?\s*\(/i);
  });
});
