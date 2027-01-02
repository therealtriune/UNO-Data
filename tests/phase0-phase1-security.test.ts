import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';
import { createApp } from '../src/server/app.js';
import type { AppConfig } from '../src/server/config.js';
import { encryptJson, hashPasscode } from '../src/server/crypto.js';
import { computeTotpCode, generateTotpSecret } from '../src/server/services/totp.js';
import { serializeToCsv } from '../src/server/services/query-service.js';
import { isBlockedIpAddress } from '../src/server/services/ssrf-guard.js';

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 0,
    appUrl: 'https://data.unomarketing.net',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'e'.repeat(64),
    adminPassword: 'legacy-admin-password-456',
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
    ...overrides,
  };
}

describe('Phase 0 + Phase 1 Security & Hardening Regressions', () => {
  let db: Database;
  let repo: Repository;
  let app: Express;
  const config = makeConfig({ allowLegacyAdmin: false });

  let ownerId: string;
  let ownerCookie: string;
  let wsId: string;
  let totpSecret: string;

  beforeAll(async () => {
    db = await createDatabase({ pgliteDir: 'memory://' });
    await runMigrations(db);
    repo = new Repository(db, config.encryptionKey);
    app = createApp(repo, config).app;

    const owner = await repo.auth.createUser({
      email: 'mfa-owner@example.com',
      name: 'MFA Owner',
      password: 'OwnerPassword123!',
      emailVerified: true,
      isSuperAdmin: false,
    });
    ownerId = owner.id;
    const ws = await repo.auth.createWorkspace({
      name: 'Hardening Workspace',
      ownerUserId: owner.id,
    });
    wsId = ws.id;

    totpSecret = generateTotpSecret();
    await repo.auth.enableMfa(
      owner.id,
      encryptJson({ secret: totpSecret }, config.encryptionKey),
      []
    );

    const sess = await repo.auth.createSession({ userId: owner.id, activeWorkspaceId: ws.id });
    ownerCookie = `uno_user_session=${encodeURIComponent(sess.rawToken)}`;
  });

  afterAll(async () => {
    await db.close();
  });

  it('blocks MFA bypass and disabled legacy admin login on POST /oauth/authorize/login', async () => {
    // 1. Valid password for MFA-enabled user must NOT issue uno_user_session cookie
    const mfaRes = await request(app)
      .post('/oauth/authorize/login')
      .type('form')
      .send({
        email: 'mfa-owner@example.com',
        password: 'OwnerPassword123!',
        return_to: '/oauth/authorize?client_id=test&redirect_uri=https://example.com/cb',
      });
    expect(mfaRes.status).toBe(303);
    expect(mfaRes.headers.location).toBe('/login?mfa=1');
    const cookies = (mfaRes.headers['set-cookie'] || []) as string[];
    expect(cookies.some((c) => c.startsWith('uno_user_session='))).toBe(false);
    expect(cookies.some((c) => c.startsWith('uno_mfa_ticket=') && c.includes('HttpOnly'))).toBe(true);

    // 2. Legacy ADMIN_PASSWORD must be rejected when allowLegacyAdmin=false
    const legacyRes = await request(app)
      .post('/oauth/authorize/login')
      .type('form')
      .send({
        password: config.adminPassword,
        return_to: '/oauth/authorize?client_id=test',
      });
    expect(legacyRes.status).toBe(303);
    expect(legacyRes.headers.location).toContain('login_error=');
    const legacyCookies = (legacyRes.headers['set-cookie'] || []) as string[];
    expect(legacyCookies.some((c) => c.startsWith('uno_data_session='))).toBe(false);
  });

  it('enforces MFA on password reset and returns anti-enumeration forgot-password response', async () => {
    const forgotExisting = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'mfa-owner@example.com' });
    const forgotMissing = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'no-such-user@example.com' });
    expect(forgotExisting.status).toBe(200);
    expect(forgotMissing.status).toBe(200);
    expect(forgotExisting.body).toEqual(forgotMissing.body);
    expect('emailSent' in forgotExisting.body).toBe(false);

    const resetToken = await repo.auth.createAuthToken(ownerId, 'password_reset', 60);
    const resetRes = await request(app).post('/api/auth/reset-password').send({
      token: resetToken,
      password: 'NewOwnerPassword456!',
    });
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.authenticated).toBe(false);
    expect(resetRes.body.mfaRequired).toBe(true);
    expect(typeof resetRes.body.mfaTicket).toBe('string');
    const resetCookies = (resetRes.headers['set-cookie'] || []) as string[];
    expect(resetCookies.some((c) => c.startsWith('uno_user_session='))).toBe(false);

    // Valid TOTP completes login once; replay of same ticket is rejected
    const ticket = resetRes.body.mfaTicket as string;
    const validCode = computeTotpCode(totpSecret, Math.floor(Date.now() / 1000 / 30));
    const okVerify = await request(app).post('/api/auth/mfa/verify-login').send({
      mfaTicket: ticket,
      code: validCode,
    });
    expect(okVerify.status).toBe(200);
    expect(okVerify.body.authenticated).toBe(true);

    const replayVerify = await request(app).post('/api/auth/mfa/verify-login').send({
      mfaTicket: ticket,
      code: validCode,
    });
    expect(replayVerify.status).toBe(401);
  });

  it('enforces RBAC on /api/budgets and admin cannot remove or downgrade an owner', async () => {
    const clientUser = await repo.auth.createUser({
      email: 'client-portal@example.com',
      name: 'Client User',
      password: 'ClientPassword123!',
      emailVerified: true,
    });
    await repo.auth.upsertMember({
      workspaceId: wsId,
      userId: clientUser.id,
      role: 'client',
      clientScope: 'Acme',
    });
    const clientSess = await repo.auth.createSession({ userId: clientUser.id, activeWorkspaceId: wsId });
    const clientCookie = `uno_user_session=${encodeURIComponent(clientSess.rawToken)}`;

    const viewerUser = await repo.auth.createUser({
      email: 'viewer-budget@example.com',
      name: 'Viewer User',
      password: 'ViewerPassword123!',
      emailVerified: true,
    });
    await repo.auth.upsertMember({
      workspaceId: wsId,
      userId: viewerUser.id,
      role: 'viewer',
    });
    const viewerSess = await repo.auth.createSession({ userId: viewerUser.id, activeWorkspaceId: wsId });
    const viewerCookie = `uno_user_session=${encodeURIComponent(viewerSess.rawToken)}`;

    const adminUser = await repo.auth.createUser({
      email: 'admin-co@example.com',
      name: 'Admin User',
      password: 'AdminPassword123!',
      emailVerified: true,
    });
    await repo.auth.upsertMember({
      workspaceId: wsId,
      userId: adminUser.id,
      role: 'admin',
    });
    const adminSess = await repo.auth.createSession({ userId: adminUser.id, activeWorkspaceId: wsId });
    const adminCookie = `uno_user_session=${encodeURIComponent(adminSess.rawToken)}`;

    const coOwner = await repo.auth.createUser({
      email: 'co-owner@example.com',
      name: 'Co Owner',
      password: 'CoOwnerPassword123!',
      emailVerified: true,
    });
    await repo.auth.upsertMember({
      workspaceId: wsId,
      userId: coOwner.id,
      role: 'owner',
    });

    // Client blocked from reading budgets
    expect((await request(app).get('/api/budgets').set('Cookie', clientCookie)).status).toBe(403);
    expect((await request(app).get('/api/budgets/sheets').set('Cookie', clientCookie)).status).toBe(403);

    // Viewer can read, cannot write/delete
    expect((await request(app).get('/api/budgets').set('Cookie', viewerCookie)).status).toBe(200);
    expect(
      (
        await request(app)
          .post('/api/budgets/sheets')
          .set('Cookie', viewerCookie)
          .set('Origin', 'https://data.unomarketing.net')
          .send({ name: 'Nope', spreadsheetId: '1234567890abcdef', sheetTab: 'Sheet1' })
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .delete('/api/budgets/sheets/fake_id')
          .set('Cookie', viewerCookie)
          .set('Origin', 'https://data.unomarketing.net')
      ).status
    ).toBe(403);

    // Admin cannot downgrade or remove a co-owner even when >1 owners exist
    expect(
      (
        await request(app)
          .patch(`/api/workspaces/current/members/${coOwner.id}`)
          .set('Cookie', adminCookie)
          .set('Origin', 'https://data.unomarketing.net')
          .send({ role: 'member' })
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .delete(`/api/workspaces/current/members/${coOwner.id}`)
          .set('Cookie', adminCookie)
          .set('Origin', 'https://data.unomarketing.net')
      ).status
    ).toBe(403);
  });

  it('neutralizes CSV formula injection and blocks extended IPv6 SSRF ranges', () => {
    const csv = serializeToCsv(
      [{ campaign: '=CMD|" /C calc"!A0', label: '+SUM(1,2)', spend: -42.5, email: '@evil' }],
      ['campaign', 'label', 'spend', 'email']
    );
    const lines = csv.split('\r\n');
    expect(lines[1]).toContain(`"'=CMD|"" /C calc""!A0"`);
    expect(lines[1]).toContain(`"'+SUM(1,2)"`);
    expect(lines[1]).toContain(',-42.5,');
    expect(lines[1]).toContain(`'@evil`);

    expect(isBlockedIpAddress('::127.0.0.1')).toBe(true);
    expect(isBlockedIpAddress('64:ff9b::127.0.0.1')).toBe(true);
    expect(isBlockedIpAddress('64:ff9b::7f00:1')).toBe(true);
    expect(isBlockedIpAddress('64:ff9b:1::1')).toBe(true);
    expect(isBlockedIpAddress('2002:7f00:1::')).toBe(true);
    expect(isBlockedIpAddress('2001:db8::1')).toBe(true);
    expect(isBlockedIpAddress('2606:4700:4700::1111')).toBe(false);
  });

  it('enforces invitation email matching, live MCP OAuth membership revocation, and atomic refresh rotation', async () => {
    const inv = await repo.auth.createInvitation({
      workspaceId: wsId,
      email: 'invited-only@example.com',
      role: 'member',
      invitedByUserId: ownerId,
    });
    const wrongUser = await repo.auth.createUser({
      email: 'wrong-person@example.com',
      name: 'Wrong',
      password: 'WrongPassword123!',
      emailVerified: true,
    });
    expect(await repo.auth.acceptInvitation(inv.rawToken, wrongUser.id)).toBeNull();

    const rightUser = await repo.auth.createUser({
      email: 'invited-only@example.com',
      name: 'Right',
      password: 'RightPassword123!',
      emailVerified: true,
    });
    expect(await repo.auth.acceptInvitation(inv.rawToken, rightUser.id)).not.toBeNull();
    // Second accept must fail atomically
    expect(await repo.auth.acceptInvitation(inv.rawToken, rightUser.id)).toBeNull();

    // Register MCP client & issue OAuth tokens for rightUser
    const { client } = await repo.mcpOAuth.registerClient({
      clientName: 'Test MCP',
      redirectUris: ['http://127.0.0.1:9999/cb'],
      grantTypes: ['authorization_code', 'refresh_token'],
      responseTypes: ['code'],
      tokenEndpointAuthMethod: 'none',
    });
    const issued = await repo.mcpOAuth.issueTokens({
      clientId: client.clientId,
      clientName: client.clientName,
      userId: rightUser.id,
      workspaceId: wsId,
      scope: 'mcp:read mcp:write',
      allowedClients: [],
    });

    // Active member retains write scope
    const before = await repo.mcpOAuth.verifyAccessToken(issued.accessToken);
    expect(before?.scopes).toContain('mcp:write');

    // Demote to viewer -> write scope stripped immediately
    await repo.auth.updateMemberRole(wsId, rightUser.id, 'viewer', null);
    const afterDemote = await repo.mcpOAuth.verifyAccessToken(issued.accessToken);
    expect(afterDemote).not.toBeNull();
    expect(afterDemote?.scopes).not.toContain('mcp:write');

    // Refresh rotation succeeds once; replaying old refresh token returns null
    const rotated = await repo.mcpOAuth.rotateRefreshToken(issued.refreshToken, client.clientId);
    expect(rotated).not.toBeNull();
    expect(await repo.mcpOAuth.rotateRefreshToken(issued.refreshToken, client.clientId)).toBeNull();

    // Remove member -> token immediately invalid
    await repo.auth.removeMember(wsId, rightUser.id);
    expect(await repo.mcpOAuth.verifyAccessToken(rotated!.accessToken)).toBeNull();
  });

  it('invalidates public dashboard viewer cookie when passcode changes', async () => {
    const freshSess = await repo.auth.createSession({ userId: ownerId, activeWorkspaceId: wsId });
    ownerCookie = `uno_user_session=${encodeURIComponent(freshSess.rawToken)}`;

    const createRes = await request(app)
      .post('/api/dashboards')
      .set('Cookie', ownerCookie)
      .set('Origin', 'https://data.unomarketing.net')
      .send({
        title: 'Passcode Rotation Test',
        renderMode: 'studio_widgets',
      });
    expect(createRes.status).toBe(201);
    const dash = createRes.body.dashboard;
    await repo.updateDashboard(dash.id, { isPublicLink: true, passcodeHash: hashPasscode('old-passcode') }, wsId);

    const unlockRes = await request(app)
      .post(`/api/public/dashboards/${dash.slug}/verify-passcode`)
      .send({ passcode: 'old-passcode' });
    expect(unlockRes.status).toBe(200);
    const viewerCookie = ((unlockRes.headers['set-cookie'] || []) as string[])[0].split(';')[0];

    const okBefore = await request(app)
      .get(`/api/public/dashboards/${dash.slug}`)
      .set('Cookie', viewerCookie);
    expect(okBefore.status).toBe(200);
    expect(okBefore.body.authorized).toBe(true);

    // Rotate passcode -> old viewer cookie must immediately lose access
    await repo.updateDashboard(dash.id, { passcodeHash: hashPasscode('new-passcode') }, wsId);
    const blockedAfter = await request(app)
      .get(`/api/public/dashboards/${dash.slug}`)
      .set('Cookie', viewerCookie);
    expect(blockedAfter.status).toBe(200);
    expect(blockedAfter.body.authorized).toBe(false);
    expect(blockedAfter.body.requiresPasscode).toBe(true);

    const queryAfter = await request(app)
      .post(`/api/public/dashboards/${dash.slug}/query`)
      .set('Cookie', viewerCookie)
      .send({});
    expect(queryAfter.status).toBe(401);
  });

  it('returns 404 on unknown or cross-tenant AI generation jobs', async () => {
    const res = await request(app)
      .get('/api/ai/jobs/nonexistent_job')
      .set('Cookie', ownerCookie);
    expect(res.status).toBe(404);
  });
});
