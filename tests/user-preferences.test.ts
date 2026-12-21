import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';
import { createApp } from '../src/server/app.js';
import type { AppConfig } from '../src/server/config.js';

describe('Per-User Overview KPI Card Preferences', () => {
  let db: Database;
  let repo: Repository;
  let app: Express;
  let cookieA = '';
  let cookieB = '';

  const testConfig: AppConfig = {
    port: 0,
    appUrl: 'https://data.unomarketing.net',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'd'.repeat(64),
    adminPassword: 'pref-admin-password',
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
    repo = new Repository(db, testConfig.encryptionKey);
    app = createApp(repo, testConfig).app;

    const userA = await repo.auth.createUser({
      email: 'alice@example.com',
      name: 'Alice',
      password: 'password-alice-123',
      emailVerified: true,
    });
    await repo.auth.upsertMember({
      workspaceId: 'ws_default',
      userId: userA.id,
      role: 'admin',
    });

    const userB = await repo.auth.createUser({
      email: 'bob@example.com',
      name: 'Bob',
      password: 'password-bob-123',
      emailVerified: true,
    });
    await repo.auth.upsertMember({
      workspaceId: 'ws_default',
      userId: userB.id,
      role: 'member',
    });

    const loginA = await request(app)
      .post('/api/auth/login')
      .send({ email: 'alice@example.com', password: 'password-alice-123' });
    cookieA = (loginA.headers['set-cookie'] as string[])[0].split(';')[0];

    const loginB = await request(app)
      .post('/api/auth/login')
      .send({ email: 'bob@example.com', password: 'password-bob-123' });
    cookieB = (loginB.headers['set-cookie'] as string[])[0].split(';')[0];
  });

  afterAll(async () => {
    await db.close();
  });

  it('rejects invalid metric IDs and persists valid KPI card choices per user', async () => {
    const bad = await request(app)
      .patch('/api/auth/preferences')
      .set('Cookie', cookieA)
      .send({ overviewKpiCards: ['not_a_real_metric'] });
    expect(bad.status).toBe(400);

    const customCards = ['cpm', 'cpl', 'roas', 'cvr', 'sessions', 'follows'];
    const saveA = await request(app)
      .patch('/api/auth/preferences')
      .set('Cookie', cookieA)
      .send({ overviewKpiCards: customCards });
    expect(saveA.status).toBe(200);
    expect(saveA.body.user.preferences.overviewKpiCards).toEqual(customCards);

    // Reloading auth status for Alice returns her saved cards
    const statusA = await request(app).get('/api/auth/status').set('Cookie', cookieA);
    expect(statusA.status).toBe(200);
    expect(statusA.body.user.preferences.overviewKpiCards).toEqual(customCards);

    // Bob remains unaffected (per-user isolation)
    const statusB = await request(app).get('/api/auth/status').set('Cookie', cookieB);
    expect(statusB.status).toBe(200);
    expect(statusB.body.user.preferences?.overviewKpiCards).toBeUndefined();

    // Passing null resets Alice's cards back to default
    const resetA = await request(app)
      .patch('/api/auth/preferences')
      .set('Cookie', cookieA)
      .send({ overviewKpiCards: null });
    expect(resetA.status).toBe(200);
    expect(resetA.body.user.preferences?.overviewKpiCards).toBeUndefined();
  });
});
