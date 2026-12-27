import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';
import { createApp } from '../src/server/app.js';
import type { AppConfig } from '../src/server/config.js';
import { sendWorkspaceInviteEmail } from '../src/server/services/email-service.js';

describe('Workspace Theme Presets & Co-Branded Invites', () => {
  let db: Database;
  let repo: Repository;
  let app: Express;
  let cookie = '';

  const testConfig: AppConfig = {
    port: 0,
    appUrl: 'https://data.unomarketing.net',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'e'.repeat(64),
    adminPassword: 'theme-admin-password',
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

    const owner = await repo.auth.createUser({
      email: 'founder@unomarketing.net',
      name: 'Founder',
      password: 'owner-password-123',
      emailVerified: true,
      isSuperAdmin: true,
    });
    await repo.auth.upsertMember({
      workspaceId: 'ws_default',
      userId: owner.id,
      role: 'owner',
    });

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'founder@unomarketing.net', password: 'owner-password-123' });
    cookie = (loginRes.headers['set-cookie'] as string[])[0].split(';')[0];
  });

  afterAll(async () => {
    await db.close();
  });

  it('creates a keck_usc themed workspace, persists logoUrl, and creates an admin invite', async () => {
    const createRes = await request(app)
      .post('/api/workspaces')
      .set('Cookie', cookie)
      .send({
        name: 'Keck Medicine of USC',
        brandColor: '#990000',
        logoUrl: '/keck-medicine-usc-logo.png',
        themePreset: 'keck_usc',
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.workspace).toMatchObject({
      name: 'Keck Medicine of USC',
      brandColor: '#990000',
      logoUrl: '/keck-medicine-usc-logo.png',
      themePreset: 'keck_usc',
    });

    const updateRes = await request(app)
      .patch('/api/workspaces/current')
      .set('Cookie', cookie)
      .send({
        name: 'Keck Medicine of USC',
        themePreset: 'keck_usc',
      });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.workspace.themePreset).toBe('keck_usc');

    const inviteRes = await request(app)
      .post('/api/workspaces/current/invitations')
      .set('Cookie', cookie)
      .send({
        email: 'Orlando.Solano@med.usc.edu',
        role: 'admin',
        sendEmail: false,
      });
    expect(inviteRes.status).toBe(201);
    expect(inviteRes.body.invitation.role).toBe('admin');
    expect(inviteRes.body.invitation.email.toLowerCase()).toBe('orlando.solano@med.usc.edu');
    expect(inviteRes.body.inviteUrl).toContain('https://data.unomarketing.net/invite/');

    // Ensure sendWorkspaceInviteEmail accepts Keck theme metadata cleanly without throwing
    const mailRes = await sendWorkspaceInviteEmail(testConfig, {
      to: 'Orlando.Solano@med.usc.edu',
      workspaceName: 'Keck Medicine of USC',
      inviterName: 'UNO Data Team',
      role: 'admin',
      inviteUrl: inviteRes.body.inviteUrl,
      themePreset: 'keck_usc',
      brandColor: '#990000',
      logoUrl: '/keck-medicine-usc-logo.png',
    });
    expect(mailRes.sent).toBe(false);
    expect(mailRes.warning).toBeTruthy();
  });

  it('creates an adstronaut themed workspace, persists logoUrl, and creates an admin invite', async () => {
    const createRes = await request(app)
      .post('/api/workspaces')
      .set('Cookie', cookie)
      .send({
        name: 'https://www.adstronautmarketing.com',
        brandColor: '#070C15',
        logoUrl: '/adstronaut-marketing-logo.png',
        themePreset: 'adstronaut',
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.workspace).toMatchObject({
      name: 'https://www.adstronautmarketing.com',
      brandColor: '#070C15',
      logoUrl: '/adstronaut-marketing-logo.png',
      themePreset: 'adstronaut',
    });

    const inviteRes = await request(app)
      .post('/api/workspaces/current/invitations')
      .set('Cookie', cookie)
      .send({
        email: 'Michael@adstronautmarketing.com',
        role: 'admin',
        sendEmail: false,
      });
    expect(inviteRes.status).toBe(201);
    expect(inviteRes.body.invitation.role).toBe('admin');
    expect(inviteRes.body.invitation.email.toLowerCase()).toBe('michael@adstronautmarketing.com');
    expect(inviteRes.body.inviteUrl).toContain('https://data.unomarketing.net/invite/');

    const mailRes = await sendWorkspaceInviteEmail(testConfig, {
      to: 'Michael@adstronautmarketing.com',
      workspaceName: 'https://www.adstronautmarketing.com',
      inviterName: 'UNO Data Team',
      role: 'admin',
      inviteUrl: inviteRes.body.inviteUrl,
      themePreset: 'adstronaut',
      brandColor: '#070C15',
      logoUrl: '/adstronaut-marketing-logo.png',
    });
    expect(mailRes.sent).toBe(false);
    expect(mailRes.warning).toBeTruthy();
  });
});
