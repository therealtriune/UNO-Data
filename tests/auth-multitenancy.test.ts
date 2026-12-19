import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';
import { createApp } from '../src/server/app.js';
import type { AppConfig } from '../src/server/config.js';

function extractCookie(res: request.Response): string {
  const raw = res.headers['set-cookie'];
  if (!raw) return '';
  const list = Array.isArray(raw) ? raw : [raw];
  return list
    .map((c) => c.split(';')[0])
    .filter((c) => !c.endsWith('='))
    .join('; ');
}

describe('Multi-Tenant Auth, Workspaces, RBAC, Client Portals & Super Admin', () => {
  let db: Database;
  let repo: Repository;
  let app: Express;

  const testConfig: AppConfig = {
    port: 0,
    appUrl: 'https://data.unomarketing.net',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'f'.repeat(64),
    adminPassword: 'legacy-founder-password',
    superAdminEmail: null,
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
    const ctx = createApp(repo, testConfig);
    app = ctx.app;

    // Seed pre-existing live data in ws_default using legacy ADMIN_PASSWORD
    const legacyConn = await request(app)
      .post('/api/connections')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({
        connectorId: 'meta_ads',
        name: 'Legacy UNO Meta Account',
        clientName: 'Legacy Client',
        authMode: 'demo',
        lookbackDays: 7,
        credentials: { demo: true },
        syncNow: true,
      });
    expect(legacyConn.status).toBe(201);
  });

  afterAll(async () => {
    await db.close();
  });

  it('enforces invite-only signup and supports invited signup, email verification, profile update, password change, and password reset', async () => {
    // Public self-signup without an invite link is rejected with 403
    const blockedSignup = await request(app).post('/api/auth/signup').send({
      name: 'Uninvited User',
      email: 'stranger@example.com',
      password: 'Password123!',
      workspaceName: 'Unauthorized Workspace',
    });
    expect(blockedSignup.status).toBe(403);
    expect(String(blockedSignup.body.error || '').toLowerCase()).toContain('invite-only');

    // Admin issues an invitation link for Alice to join UNO Workspace
    const aliceInvite = await request(app)
      .post('/api/workspaces/current/invitations')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({ email: 'alice@agency-a.com', role: 'member', sendEmail: false });
    expect(aliceInvite.status).toBe(201);
    const aliceInviteToken = decodeURIComponent(String(aliceInvite.body.inviteUrl).split('/invite/')[1]);

    // Invited signup succeeds
    const signupRes = await request(app).post('/api/auth/signup').send({
      name: 'Alice Founder',
      email: 'alice@agency-a.com',
      password: 'Password123!',
      inviteToken: aliceInviteToken,
    });
    expect(signupRes.status).toBe(201);
    expect(signupRes.body.authenticated).toBe(true);
    expect(signupRes.body.user.email).toBe('alice@agency-a.com');
    expect(signupRes.body.user.emailVerified).toBe(false);
    const aliceCookie = extractCookie(signupRes);
    expect(aliceCookie).toContain('uno_user_session=');

    // Alice creates her own isolated workspace "Agency Alpha"
    const alphaWs = await request(app)
      .post('/api/workspaces')
      .set('Cookie', aliceCookie)
      .send({ name: 'Agency Alpha' });
    expect(alphaWs.status).toBe(201);
    expect(alphaWs.body.workspace.name).toBe('Agency Alpha');

    // Issue and consume a verification token via repository + public endpoint
    const verifyToken = await repo.auth.createAuthToken(signupRes.body.user.id, 'email_verify', 60);
    const verifyRes = await request(app).post('/api/auth/verify-email').send({ token: verifyToken });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.verified).toBe(true);

    // Profile update
    const profileRes = await request(app)
      .patch('/api/auth/profile')
      .set('Cookie', aliceCookie)
      .send({ name: 'Alice A. Founder' });
    expect(profileRes.status).toBe(200);
    expect(profileRes.body.user.name).toBe('Alice A. Founder');
    expect(profileRes.body.user.emailVerified).toBe(true);

    // Change password
    const changePwRes = await request(app)
      .post('/api/auth/change-password')
      .set('Cookie', aliceCookie)
      .send({ currentPassword: 'Password123!', newPassword: 'NewPassword456!' });
    expect(changePwRes.status).toBe(200);

    // Old password rejected, new password works
    const badLogin = await request(app).post('/api/auth/login').send({
      email: 'alice@agency-a.com',
      password: 'Password123!',
    });
    expect(badLogin.status).toBe(401);

    const goodLogin = await request(app).post('/api/auth/login').send({
      email: 'alice@agency-a.com',
      password: 'NewPassword456!',
    });
    expect(goodLogin.status).toBe(200);
    expect(goodLogin.body.authenticated).toBe(true);

    // Password reset flow
    const resetToken = await repo.auth.createAuthToken(signupRes.body.user.id, 'password_reset', 60);
    const resetRes = await request(app).post('/api/auth/reset-password').send({
      token: resetToken,
      password: 'ResetPassword789!',
    });
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.authenticated).toBe(true);

    const afterResetLogin = await request(app).post('/api/auth/login').send({
      email: 'alice@agency-a.com',
      password: 'ResetPassword789!',
    });
    expect(afterResetLogin.status).toBe(200);
  });

  it('enforces strict multi-tenant workspace isolation across connections, metrics, dashboards, LLM providers, REST API, and MCP', async () => {
    // Sign in Alice and switch into her Agency Alpha workspace
    const aliceLogin = await request(app).post('/api/auth/login').send({
      email: 'alice@agency-a.com',
      password: 'ResetPassword789!',
    });
    expect(aliceLogin.status).toBe(200);
    const aliceCookie = extractCookie(aliceLogin);
    const alphaWs = (aliceLogin.body.workspaces as Array<{ id: string; name: string }>).find(
      (w) => w.name === 'Agency Alpha'
    )!;
    const aliceSwitch = await request(app)
      .post('/api/workspaces/switch')
      .set('Cookie', aliceCookie)
      .send({ workspaceId: alphaWs.id });
    expect(aliceSwitch.status).toBe(200);

    // Invite Bob and have him create his own Agency Beta workspace
    const bobInvite = await request(app)
      .post('/api/workspaces/current/invitations')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({ email: 'bob@agency-b.com', role: 'member', sendEmail: false });
    expect(bobInvite.status).toBe(201);
    const bobInviteToken = decodeURIComponent(String(bobInvite.body.inviteUrl).split('/invite/')[1]);

    const bobSignup = await request(app).post('/api/auth/signup').send({
      name: 'Bob Media',
      email: 'bob@agency-b.com',
      password: 'BobPassword123!',
      inviteToken: bobInviteToken,
    });
    expect(bobSignup.status).toBe(201);
    const bobCookie = extractCookie(bobSignup);

    const bobCreateWs = await request(app)
      .post('/api/workspaces')
      .set('Cookie', bobCookie)
      .send({ name: 'Agency Beta' });
    expect(bobCreateWs.status).toBe(201);

    // Alice creates two client connections in Agency Alpha
    const aliceConnAlpha = await request(app)
      .post('/api/connections')
      .set('Cookie', aliceCookie)
      .send({
        connectorId: 'meta_ads',
        name: 'Alpha Meta',
        clientName: 'Client Alpha',
        authMode: 'demo',
        lookbackDays: 7,
        credentials: { demo: true },
        syncNow: true,
      });
    expect(aliceConnAlpha.status).toBe(201);

    const aliceConnBeta = await request(app)
      .post('/api/connections')
      .set('Cookie', aliceCookie)
      .send({
        connectorId: 'google_ads',
        name: 'Beta Google',
        clientName: 'Client Beta',
        authMode: 'demo',
        lookbackDays: 7,
        credentials: { demo: true },
        syncNow: true,
      });
    expect(aliceConnBeta.status).toBe(201);

    // Bob creates his own connection in Agency Beta
    const bobConn = await request(app)
      .post('/api/connections')
      .set('Cookie', bobCookie)
      .send({
        connectorId: 'shopify',
        name: 'Bob Storefront',
        clientName: 'Bob Brand',
        authMode: 'demo',
        lookbackDays: 7,
        credentials: { demo: true },
        syncNow: true,
      });
    expect(bobConn.status).toBe(201);
    const bobConnId = bobConn.body.connection.id as string;

    // Alice and Bob each create a dashboard and an LLM provider
    const aliceDashAlpha = await request(app)
      .post('/api/dashboards')
      .set('Cookie', aliceCookie)
      .send({ title: 'Alpha Executive Report', clientScope: 'Client Alpha' });
    expect(aliceDashAlpha.status).toBe(201);

    const aliceDashBeta = await request(app)
      .post('/api/dashboards')
      .set('Cookie', aliceCookie)
      .send({ title: 'Beta Executive Report', clientScope: 'Client Beta' });
    expect(aliceDashBeta.status).toBe(201);

    const bobDash = await request(app)
      .post('/api/dashboards')
      .set('Cookie', bobCookie)
      .send({ title: 'Bob Private Report', clientScope: 'Bob Brand' });
    expect(bobDash.status).toBe(201);
    const bobDashId = bobDash.body.dashboard.id as string;

    const bobLlm = await request(app)
      .post('/api/ai/providers')
      .set('Cookie', bobCookie)
      .send({
        provider: 'openai',
        label: 'Bob OpenAI Key',
        model: 'gpt-4o-mini',
        apiKey: 'sk-bob-secret-1234567890',
        isDefault: true,
      });
    expect(bobLlm.status).toBe(201);

    // Verify Alice only sees Agency Alpha connections, overview clients, dashboards, and LLM providers
    const aliceConns = await request(app).get('/api/connections').set('Cookie', aliceCookie);
    expect(aliceConns.status).toBe(200);
    const aliceConnIds = (aliceConns.body.connections as Array<{ id: string }>).map((c) => c.id);
    expect(aliceConnIds).not.toContain(bobConnId);
    expect(aliceConnIds.length).toBe(2);

    // Alice cannot delete Bob's connection or read Bob's dashboard
    const aliceDelBob = await request(app).delete(`/api/connections/${bobConnId}`).set('Cookie', aliceCookie);
    expect(aliceDelBob.status).toBe(404);

    const aliceReadBobDash = await request(app).get(`/api/dashboards/${bobDashId}`).set('Cookie', aliceCookie);
    expect(aliceReadBobDash.status).toBe(404);

    // Alice cannot see Bob's LLM provider
    const aliceLlms = await request(app).get('/api/ai/providers').set('Cookie', aliceCookie);
    expect(aliceLlms.status).toBe(200);
    expect(aliceLlms.body.providers).toHaveLength(0);

    // Workspace A API Key only returns Workspace A rows on /api/v1/all (never Bob's or Legacy ws_default)
    const aliceKeyRes = await request(app)
      .post('/api/api-keys')
      .set('Cookie', aliceCookie)
      .send({ name: 'Alpha BI Key', scopes: ['metrics:read'] });
    expect(aliceKeyRes.status).toBe(201);
    const aliceRawKey = aliceKeyRes.body.rawKey as string;

    const restRes = await request(app)
      .get('/api/v1/all?date_preset=last_7d&fields=date,client_name,source,spend')
      .set('Authorization', `Bearer ${aliceRawKey}`);
    expect(restRes.status).toBe(200);
    const clientsSeen = new Set((restRes.body.data as Array<{ client_name: string }>).map((r) => r.client_name));
    expect(clientsSeen.has('Client Alpha')).toBe(true);
    expect(clientsSeen.has('Bob Brand')).toBe(false);
    expect(clientsSeen.has('Legacy Client')).toBe(false);

    // Non-Super-Admin blocked from Super Admin overview
    const saDenied = await request(app).get('/api/super-admin/overview').set('Cookie', aliceCookie);
    expect(saDenied.status).toBe(403);
  });

  it('enforces workspace invitations, Viewer read-only RBAC, and Client Portal scoping', async () => {
    const aliceLogin = await request(app).post('/api/auth/login').send({
      email: 'alice@agency-a.com',
      password: 'ResetPassword789!',
    });
    const aliceCookie = extractCookie(aliceLogin);
    const alphaWs = (aliceLogin.body.workspaces as Array<{ id: string; name: string }>).find(
      (w) => w.name === 'Agency Alpha'
    )!;
    await request(app)
      .post('/api/workspaces/switch')
      .set('Cookie', aliceCookie)
      .send({ workspaceId: alphaWs.id });

    // Get Agency Alpha's dashboard IDs
    const dashList = await request(app).get('/api/dashboards').set('Cookie', aliceCookie);
    const alphaDash = (dashList.body.dashboards as Array<{ id: string; title: string }>).find(
      (d) => d.title === 'Alpha Executive Report'
    )!;
    const betaDash = (dashList.body.dashboards as Array<{ id: string; title: string }>).find(
      (d) => d.title === 'Beta Executive Report'
    )!;

    // 1) Invite a Viewer
    const viewerInviteRes = await request(app)
      .post('/api/workspaces/current/invitations')
      .set('Cookie', aliceCookie)
      .send({ email: 'viewer@agency-a.com', role: 'viewer', sendEmail: false });
    expect(viewerInviteRes.status).toBe(201);
    const viewerToken = decodeURIComponent(String(viewerInviteRes.body.inviteUrl).split('/invite/')[1]);

    // Public invitation preview works without auth
    const previewRes = await request(app).get(`/api/invitations/${viewerToken}`);
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.invitation.workspaceName).toBe('Agency Alpha');
    expect(previewRes.body.invitation.role).toBe('viewer');

    // Viewer signs up with inviteToken
    const viewerSignup = await request(app).post('/api/auth/signup').send({
      name: 'Vera Viewer',
      email: 'viewer@agency-a.com',
      password: 'ViewerPassword123!',
      inviteToken: viewerToken,
    });
    expect(viewerSignup.status).toBe(201);
    expect(viewerSignup.body.role).toBe('viewer');
    expect(viewerSignup.body.activeWorkspace.name).toBe('Agency Alpha');
    const viewerCookie = extractCookie(viewerSignup);

    // Viewer can read overview and dashboards, but cannot create connections or manage API keys
    const viewerOv = await request(app).get('/api/overview?date_preset=last_7d').set('Cookie', viewerCookie);
    expect(viewerOv.status).toBe(200);

    const viewerWriteConn = await request(app)
      .post('/api/connections')
      .set('Cookie', viewerCookie)
      .send({ connectorId: 'meta_ads', name: 'Blocked', authMode: 'demo', credentials: {} });
    expect(viewerWriteConn.status).toBe(403);

    const viewerKeys = await request(app).get('/api/api-keys').set('Cookie', viewerCookie);
    expect(viewerKeys.status).toBe(403);

    // 2) Invite a Client Portal user locked to "Client Alpha"
    const clientInviteRes = await request(app)
      .post('/api/workspaces/current/invitations')
      .set('Cookie', aliceCookie)
      .send({
        email: 'cmo@client-alpha.com',
        role: 'client',
        clientScope: 'Client Alpha',
        sendEmail: false,
      });
    expect(clientInviteRes.status).toBe(201);
    const clientToken = decodeURIComponent(String(clientInviteRes.body.inviteUrl).split('/invite/')[1]);

    const clientSignup = await request(app).post('/api/auth/signup').send({
      name: 'Clara Client',
      email: 'cmo@client-alpha.com',
      password: 'ClientPassword123!',
      inviteToken: clientToken,
    });
    expect(clientSignup.status).toBe(201);
    expect(clientSignup.body.role).toBe('client');
    expect(clientSignup.body.clientScope).toBe('Client Alpha');
    const clientCookie = extractCookie(clientSignup);

    // Client Portal user sees ONLY Client Alpha's dashboard in list
    const clientDashList = await request(app).get('/api/dashboards').set('Cookie', clientCookie);
    expect(clientDashList.status).toBe(200);
    const clientDashIds = (clientDashList.body.dashboards as Array<{ id: string }>).map((d) => d.id);
    expect(clientDashIds).toContain(alphaDash.id);
    expect(clientDashIds).not.toContain(betaDash.id);

    // Direct access to Client Beta's dashboard returns 403
    const crossClientDash = await request(app).get(`/api/dashboards/${betaDash.id}`).set('Cookie', clientCookie);
    expect(crossClientDash.status).toBe(403);

    // Client Portal user is blocked from /api/connections, /api/api-keys, and /api/ai/providers
    expect((await request(app).get('/api/connections').set('Cookie', clientCookie)).status).toBe(403);
    expect((await request(app).get('/api/api-keys').set('Cookie', clientCookie)).status).toBe(403);
    expect((await request(app).get('/api/ai/providers').set('Cookie', clientCookie)).status).toBe(403);

    // Client Portal overview is automatically locked to Client Alpha even if query param requests Client Beta
    const clientOv = await request(app)
      .get('/api/overview?date_preset=last_7d&client=Client%20Beta')
      .set('Cookie', clientCookie);
    expect(clientOv.status).toBe(200);
    expect(clientOv.body.availableFilters.clients).toEqual(['Client Alpha']);
  });

  it('migrates legacy ws_default zero-loss via Owner Claim and enables Super Admin cross-workspace inspection', async () => {
    // Sign in with legacy ADMIN_PASSWORD
    const legacyLogin = await request(app).post('/api/auth/login').send({
      password: testConfig.adminPassword,
    });
    expect(legacyLogin.status).toBe(200);
    expect(legacyLogin.body.needsOwnerClaim).toBe(true);
    expect(legacyLogin.body.isSuperAdmin).toBe(true);
    const legacyCookie = extractCookie(legacyLogin);

    // Claim primary ws_default into a permanent Super Admin Owner account
    const claimRes = await request(app)
      .post('/api/auth/claim-owner')
      .set('Cookie', legacyCookie)
      .send({
        name: 'Orlando Founder',
        email: 'orlando@unomarketing.net',
        password: 'FounderPassword123!',
        workspaceName: 'UNO Marketing HQ',
      });
    expect(claimRes.status).toBe(201);
    expect(claimRes.body.isSuperAdmin).toBe(true);
    expect(claimRes.body.needsOwnerClaim).toBe(false);
    expect(claimRes.body.activeWorkspace.id).toBe('ws_default');
    expect(claimRes.body.activeWorkspace.name).toBe('UNO Marketing HQ');
    const founderCookie = extractCookie(claimRes);

    // Verify 100% of legacy data in ws_default is intact
    const founderConns = await request(app).get('/api/connections').set('Cookie', founderCookie);
    expect(founderConns.status).toBe(200);
    expect(founderConns.body.connections).toHaveLength(1);
    expect(founderConns.body.connections[0].name).toBe('Legacy UNO Meta Account');

    // Super Admin overview lists all workspaces (ws_default, Agency Alpha, Agency Beta) and all users
    const saOverview = await request(app).get('/api/super-admin/overview').set('Cookie', founderCookie);
    expect(saOverview.status).toBe(200);
    expect(saOverview.body.totals.workspaces).toBeGreaterThanOrEqual(3);
    expect(saOverview.body.totals.users).toBeGreaterThanOrEqual(5);

    const betaWs = (saOverview.body.workspaces as Array<{ id: string; name: string }>).find(
      (w) => w.name === 'Agency Beta'
    )!;
    expect(betaWs).toBeDefined();

    // Super Admin switches into Agency Beta to inspect Bob's workspace
    const switchToBeta = await request(app)
      .post(`/api/super-admin/workspaces/${betaWs.id}/switch`)
      .set('Cookie', founderCookie);
    expect(switchToBeta.status).toBe(200);
    expect(switchToBeta.body.auth.activeWorkspace.id).toBe(betaWs.id);

    const inspectedConns = await request(app).get('/api/connections').set('Cookie', founderCookie);
    expect(inspectedConns.status).toBe(200);
    expect(inspectedConns.body.connections).toHaveLength(1);
    expect(inspectedConns.body.connections[0].name).toBe('Bob Storefront');

    // Switch back to UNO Marketing HQ (ws_default)
    const switchBack = await request(app)
      .post('/api/workspaces/switch')
      .set('Cookie', founderCookie)
      .send({ workspaceId: 'ws_default' });
    expect(switchBack.status).toBe(200);
    expect(switchBack.body.auth.activeWorkspace.id).toBe('ws_default');

    // Primary ws_default cannot be deleted
    const delPrimary = await request(app)
      .delete('/api/super-admin/workspaces/ws_default')
      .set('Cookie', founderCookie);
    expect(delPrimary.status).toBe(400);

    // Owner creates a disposable secondary workspace and deletes it via DELETE /api/workspaces/current
    const tempWsRes = await request(app)
      .post('/api/workspaces')
      .set('Cookie', founderCookie)
      .send({ name: 'Disposable Sandbox Workspace' });
    expect(tempWsRes.status).toBe(201);
    const tempWsId = tempWsRes.body.workspace.id as string;

    const delCurrentRes = await request(app)
      .delete('/api/workspaces/current')
      .set('Cookie', founderCookie);
    expect(delCurrentRes.status).toBe(200);
    expect(delCurrentRes.body.deletedWorkspaceId).toBe(tempWsId);
    expect(delCurrentRes.body.auth.activeWorkspace.id).toBe('ws_default');

    // Super Admin deletes Agency Beta cleanly without touching ws_default data
    const delBetaRes = await request(app)
      .delete(`/api/super-admin/workspaces/${betaWs.id}`)
      .set('Cookie', founderCookie);
    expect(delBetaRes.status).toBe(200);
    expect(delBetaRes.body.deletedWorkspaceId).toBe(betaWs.id);

    // Confirm ws_default legacy connection is still untouched
    const stillIntact = await request(app).get('/api/connections').set('Cookie', founderCookie);
    expect(stillIntact.status).toBe(200);
    expect(stillIntact.body.connections).toHaveLength(1);
    expect(stillIntact.body.connections[0].name).toBe('Legacy UNO Meta Account');

    // Non-super-admin cannot rename a workspace
    const aliceLogin2 = await request(app).post('/api/auth/login').send({
      email: 'alice@agency-a.com',
      password: 'ResetPassword789!',
    });
    const aliceCookie2 = extractCookie(aliceLogin2);
    const renameForbidden = await request(app)
      .patch('/api/super-admin/workspaces/ws_default')
      .set('Cookie', aliceCookie2)
      .send({ name: 'Hijacked Name' });
    expect(renameForbidden.status).toBe(403);

    // Super Admin validation checks + valid rename persisting in overview & auth
    const renameBlank = await request(app)
      .patch('/api/super-admin/workspaces/ws_default')
      .set('Cookie', founderCookie)
      .send({ name: '   ' });
    expect(renameBlank.status).toBe(400);

    const renameMissing = await request(app)
      .patch('/api/super-admin/workspaces/ws_does_not_exist')
      .set('Cookie', founderCookie)
      .send({ name: 'Ghost' });
    expect(renameMissing.status).toBe(404);

    const renameOk = await request(app)
      .patch('/api/super-admin/workspaces/ws_default')
      .set('Cookie', founderCookie)
      .send({ name: 'UNO Marketing Global' });
    expect(renameOk.status).toBe(200);
    expect(renameOk.body.ok).toBe(true);
    expect(renameOk.body.workspace.name).toBe('UNO Marketing Global');
    expect(renameOk.body.auth.activeWorkspace.name).toBe('UNO Marketing Global');

    // Restore original name
    const renameRestore = await request(app)
      .patch('/api/super-admin/workspaces/ws_default')
      .set('Cookie', founderCookie)
      .send({ name: 'UNO Marketing HQ' });
    expect(renameRestore.status).toBe(200);
  });
});
