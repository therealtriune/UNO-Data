import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { createApp } from '../src/server/app.js';
import { createDatabase } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';
import type { AppConfig } from '../src/server/config.js';
import { ErrorBoundary } from '../src/web/components/ErrorBoundary.js';

const ROOT = path.resolve(import.meta.dirname, '..');

function readText(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function makeTestConfig(): AppConfig {
  return {
    port: 0,
    appUrl: 'https://data.unomarketing.net',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'e'.repeat(64),
    adminPassword: 'test-admin-password-456',
    allowLegacyAdmin: false,
    allowQueryApiKey: false,
    sessionTtlDays: 7,
    sessionIdleHours: 24,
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
}

describe('Phase 3: Frontend performance, ErrorBoundary, SEO & 404', () => {
  it('ErrorBoundary exposes getDerivedStateFromError with fallback message', () => {
    const state = ErrorBoundary.getDerivedStateFromError(new Error('boom'));
    expect(state).toEqual({ hasError: true, message: 'boom' });

    const empty = ErrorBoundary.getDerivedStateFromError(new Error(''));
    expect(empty.hasError).toBe(true);
    expect(empty.message.length).toBeGreaterThan(0);
  });

  it('index.html includes canonical, theme-color, apple-touch-icon, Open Graph, and Twitter Card meta tags', () => {
    const html = readText('src/web/index.html');
    expect(html).toContain('rel="canonical"');
    expect(html).toContain('rel="apple-touch-icon"');
    expect(html).toContain('name="theme-color"');
    expect(html).toContain('property="og:title"');
    expect(html).toContain('property="og:description"');
    expect(html).toContain('property="og:image"');
    expect(html).toContain('name="twitter:card"');
    expect(html).toContain('name="twitter:title"');
    expect(html).toContain('name="twitter:image"');
  });

  it('App.tsx lazy-loads all page routes, wraps with ErrorBoundary/Suspense, and uses /api-explorer with alias support', () => {
    const appSource = readText('src/web/App.tsx');
    expect(appSource).toContain("api: '/api-explorer'");
    expect(appSource).toContain("path === '/apiandexplore'");
    expect(appSource).toContain('lazy(() => import(');
    expect(appSource).toContain('<ErrorBoundary');
    expect(appSource).toContain('<Suspense');
    expect(appSource).not.toContain('window.dispatchEvent(new PopStateEvent');
    expect(appSource).not.toContain('return null;\n  }\n\n  if (authCheckFailed)');
  });

  it('every dialog component in src/web uses useModalA11y', () => {
    const dialogFiles = [
      'src/web/App.tsx',
      'src/web/pages/TeamPage.tsx',
      'src/web/pages/SuperAdminPage.tsx',
      'src/web/components/ConfirmModal.tsx',
      'src/web/components/ConnectModal.tsx',
      'src/web/components/ConfigureConnectionModal.tsx',
      'src/web/components/DestinationModal.tsx',
      'src/web/components/LlmSettingsModal.tsx',
      'src/web/components/ScheduleModal.tsx',
      'src/web/components/ShareDashboardModal.tsx',
      'src/web/components/ThemeStudioDrawer.tsx',
      'src/web/components/WidgetEditorModal.tsx',
    ];
    for (const rel of dialogFiles) {
      expect(readText(rel), `${rel} should use useModalA11y`).toContain('useModalA11y');
    }
  });

  it('PublicSite.tsx renders a dedicated 404 view for unknown paths', () => {
    const pub = readText('src/web/pages/PublicSite.tsx');
    expect(pub).toContain("'not_found'");
    expect(pub).toContain("return 'not_found';");
    expect(pub).toContain("page === 'not_found'");
  });

  it('Express serves HTTP 404 for unknown non-SPA paths and 200 for known SPA routes when built web assets exist', async () => {
    const distIndex = path.join(ROOT, 'dist/web/index.html');
    if (!fs.existsSync(distIndex)) {
      return;
    }

    const db = await createDatabase({ pgliteDir: 'memory://' });
    try {
      await runMigrations(db);
      const config = makeTestConfig();
      const repo = new Repository(db, config.encryptionKey);
      const { app } = createApp(repo, config);

      const knownRes = await request(app).get('/connectors');
      expect(knownRes.status).toBe(200);

      const apiExplorerAliasRes = await request(app).get('/api-explorer');
      expect(apiExplorerAliasRes.status).toBe(200);

      const legacyAliasRes = await request(app).get('/apiandexplore');
      expect(legacyAliasRes.status).toBe(200);

      const notFoundRes = await request(app).get('/definitely-not-a-real-route-xyz');
      expect(notFoundRes.status).toBe(404);
      expect(notFoundRes.text).toContain('<!DOCTYPE html>');
    } finally {
      await db.close();
    }
  });
});
