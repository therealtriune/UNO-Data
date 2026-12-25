import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';
import { createApp } from '../src/server/app.js';
import type { AppConfig } from '../src/server/config.js';

describe('Public Waitlist & Super Admin Approval Flow', () => {
  let db: Database;
  let repo: Repository;
  let app: Express;
  let superCookie = '';
  let memberCookie = '';

  const testConfig: AppConfig = {
    port: 0,
    appUrl: 'https://data.unomarketing.net',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'e'.repeat(64),
    adminPassword: 'waitlist-admin-password',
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

    const superUser = await repo.auth.createUser({
      email: 'founder@unomarketing.net',
      name: 'Founder',
      password: 'founder-password-123',
      emailVerified: true,
      isSuperAdmin: true,
    });
    await repo.auth.upsertMember({
      workspaceId: 'ws_default',
      userId: superUser.id,
      role: 'owner',
    });

    const memberUser = await repo.auth.createUser({
      email: 'member@example.com',
      name: 'Member',
      password: 'member-password-123',
      emailVerified: true,
    });
    await repo.auth.upsertMember({
      workspaceId: 'ws_default',
      userId: memberUser.id,
      role: 'member',
    });

    const superLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'founder@unomarketing.net', password: 'founder-password-123' });
    superCookie = (superLogin.headers['set-cookie'] as string[])[0].split(';')[0];

    const memberLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'member@example.com', password: 'member-password-123' });
    memberCookie = (memberLogin.headers['set-cookie'] as string[])[0].split(';')[0];
  });

  afterAll(async () => {
    await db.close();
  });

  it('serves /waitlist, /request-access, updated /looker-studio, and /terms', async () => {
    const wl = await request(app).get('/waitlist');
    expect(wl.status).toBe(200);
    expect(wl.text).toContain('Join the UNO Data Waitlist');
    expect(wl.text).toContain('/privacy');
    expect(wl.text).toContain('/terms');

    const ra = await request(app).get('/request-access');
    expect(ra.status).toBe(200);
    expect(ra.text).toContain('Join the UNO Data Waitlist');

    const ls = await request(app).get('/looker-studio');
    expect(ls.status).toBe(200);
    expect(ls.text).toContain('/waitlist?source=looker-studio');
    expect(ls.text).toContain('support@unomarketing.net');

    const terms = await request(app).get('/terms');
    expect(terms.status).toBe(200);
    expect(terms.text).toContain('approved waitlist members');
    expect(terms.text).toContain('/waitlist');
  });

  it('keeps appsscript.json OAuth scope unchanged and links to /waitlist in description', () => {
    const manifestPath = path.resolve(
      process.cwd(),
      'apps-script/looker-studio-connector/appsscript.json'
    );
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    expect(manifest.oauthScopes).toEqual(['https://www.googleapis.com/auth/script.external_request']);
    expect(manifest.dataStudio.description).toContain('https://data.unomarketing.net/waitlist');
  });

  it('validates input and stores idempotent public waitlist signups', async () => {
    const bad = await request(app).post('/api/public/waitlist').send({ email: 'not-an-email' });
    expect(bad.status).toBe(400);

    const first = await request(app).post('/api/public/waitlist').send({
      email: 'Lead@Agency.com',
      name: 'Jordan Lee',
      company: 'Agency Co',
      useCase: 'Looker Studio Reporting',
      source: 'looker-studio',
      notes: 'Meta + Google Ads',
    });
    expect(first.status).toBe(201);
    expect(first.body.ok).toBe(true);
    expect(first.body.alreadyRegistered).toBe(false);

    const dup = await request(app).post('/api/public/waitlist').send({
      email: 'lead@agency.com',
      name: 'Should Not Overwrite',
    });
    expect(dup.status).toBe(200);
    expect(dup.body.ok).toBe(true);
    expect(dup.body.alreadyRegistered).toBe(true);
  });

  it('restricts waitlist admin routes to Super Admin and issues real invitations', async () => {
    const anon = await request(app).get('/api/super-admin/waitlist');
    expect(anon.status).toBe(401);

    const nonAdmin = await request(app)
      .get('/api/super-admin/waitlist')
      .set('Cookie', memberCookie);
    expect(nonAdmin.status).toBe(403);

    const listRes = await request(app)
      .get('/api/super-admin/waitlist')
      .set('Cookie', superCookie);
    expect(listRes.status).toBe(200);
    expect(listRes.body.entries).toHaveLength(1);
    const entry = listRes.body.entries[0];
    expect(entry.email).toBe('lead@agency.com');
    expect(entry.name).toBe('Jordan Lee');
    expect(entry.source).toBe('looker-studio');
    expect(entry.status).toBe('pending');

    const overview = await request(app)
      .get('/api/super-admin/overview')
      .set('Cookie', superCookie);
    expect(overview.status).toBe(200);
    expect(overview.body.totals.waitlistPending).toBe(1);

    const inviteRes = await request(app)
      .post(`/api/super-admin/waitlist/${entry.id}/invite`)
      .set('Cookie', superCookie)
      .send({ workspaceId: 'ws_default', role: 'member', sendEmail: false });
    expect(inviteRes.status).toBe(201);
    expect(inviteRes.body.ok).toBe(true);
    expect(inviteRes.body.entry.status).toBe('invited');
    expect(inviteRes.body.inviteUrl).toMatch(/^https:\/\/data\.unomarketing\.net\/invite\/.+/);

    const token = decodeURIComponent(inviteRes.body.inviteUrl.split('/invite/')[1]);
    const preview = await request(app).get(`/api/invitations/${encodeURIComponent(token)}`);
    expect(preview.status).toBe(200);
    expect(preview.body.invitation.email).toBe('lead@agency.com');

    const declineRes = await request(app)
      .patch(`/api/super-admin/waitlist/${entry.id}`)
      .set('Cookie', superCookie)
      .send({ status: 'declined' });
    expect(declineRes.status).toBe(200);
    expect(declineRes.body.entry.status).toBe('declined');

    const delRes = await request(app)
      .delete(`/api/super-admin/waitlist/${entry.id}`)
      .set('Cookie', superCookie);
    expect(delRes.status).toBe(200);

    const afterDel = await request(app)
      .get('/api/super-admin/waitlist')
      .set('Cookie', superCookie);
    expect(afterDel.body.entries).toHaveLength(0);
  });

  it('routes waitlist alert emails to support@unomarketing.net with applicant reply_to', async () => {
    const emailConfig: AppConfig = {
      ...testConfig,
      email: {
        resendApiKey: 're_test_key',
        fromEmail: 'UNO Data <reports@unomarketing.net>',
      },
    };
    const emailApp = createApp(repo, emailConfig).app;
    const sentPayloads: Array<{ to: string[]; subject: string; reply_to?: string }> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      sentPayloads.push(body);
      return new Response(JSON.stringify({ id: 'msg_test' }), { status: 200 });
    });

    try {
      const res = await request(emailApp).post('/api/public/waitlist').send({
        email: 'prospect@brand.com',
        name: 'Sam Patel',
        company: 'Brand Inc',
        source: 'looker-studio',
      });
      expect(res.status).toBe(201);
      await new Promise((r) => setTimeout(r, 30));

      const confirm = sentPayloads.find((p) => p.to.includes('prospect@brand.com'));
      const alert = sentPayloads.find((p) => p.to.includes('support@unomarketing.net'));
      expect(confirm).toBeDefined();
      expect(confirm?.reply_to).toBe('support@unomarketing.net');
      expect(alert).toBeDefined();
      expect(alert?.reply_to).toBe('prospect@brand.com');
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
