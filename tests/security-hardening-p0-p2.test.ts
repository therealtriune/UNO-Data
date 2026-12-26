import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createDatabase, resolvePgSslConfig, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';
import { createApp } from '../src/server/app.js';
import type { AppConfig } from '../src/server/config.js';
import { getAutoReportingViewsForWorkspace, refreshAutoReportingViews } from '../src/server/db/reporting-views.js';
import { validatePostgresDestinationConnectionString } from '../src/server/destinations/postgres.js';
import { computeTotpCode } from '../src/server/services/totp.js';
import { redactAuditMetadata } from '../src/server/services/audit-service.js';
import { createRateLimiter } from '../src/server/middleware/rate-limit.js';
import express from 'express';

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 0,
    appUrl: 'https://data.unomarketing.net',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'f'.repeat(64),
    adminPassword: 'legacy-admin-password-123',
    allowLegacyAdmin: true,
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

describe('P0-P2 Security Hardening Suite', () => {
  let db: Database;
  let repo: Repository;
  let app: Express;
  const config = makeConfig();

  beforeAll(async () => {
    db = await createDatabase({ pgliteDir: 'memory://' });
    await runMigrations(db);
    repo = new Repository(db, config.encryptionKey);
    app = createApp(repo, config).app;
  });

  afterAll(async () => {
    await db.close();
  });

  it('enforces PostgreSQL TLS cert verification by default and respects explicit opt-out', () => {
    expect(resolvePgSslConfig('postgres://user:pass@localhost:5432/db', {})).toBeUndefined();
    expect(resolvePgSslConfig('postgres://user:pass@127.0.0.1:5432/db', {})).toBeUndefined();
    expect(resolvePgSslConfig('postgres://user:pass@db.example.com:5432/prod', {})).toEqual({
      rejectUnauthorized: true,
    });
    expect(
      resolvePgSslConfig('postgres://user:pass@db.example.com:5432/prod', {
        DATABASE_SSL_REJECT_UNAUTHORIZED: 'false',
      })
    ).toEqual({ rejectUnauthorized: false });
    expect(
      resolvePgSslConfig(
        'postgres://user:pass@db.example.com:5432/prod',
        { DATABASE_SSL_REJECT_UNAUTHORIZED: 'false' },
        { allowInsecureEnv: false }
      )
    ).toEqual({ rejectUnauthorized: true });
  });

  it('blocks SSRF targets on PostgreSQL destinations', async () => {
    await expect(
      validatePostgresDestinationConnectionString('postgres://u:p@127.0.0.1:5432/postgres')
    ).rejects.toThrow(/private or internal/i);
    await expect(
      validatePostgresDestinationConnectionString('postgres://u:p@169.254.169.254:5432/postgres')
    ).rejects.toThrow(/private or internal/i);
    await expect(
      validatePostgresDestinationConnectionString('postgres://u:p@10.0.0.5:5432/postgres')
    ).rejects.toThrow(/private or internal/i);
    await expect(
      validatePostgresDestinationConnectionString('postgres://u:p@metadata.google.internal:5432/db')
    ).rejects.toThrow(/private or internal/i);
    await expect(
      validatePostgresDestinationConnectionString('http://example.com/db')
    ).rejects.toThrow(/postgres:\/\//i);

    const apiRes = await request(app)
      .post('/api/destinations')
      .set('Authorization', `Bearer ${config.adminPassword}`)
      .send({
        type: 'postgres',
        name: 'Blocked Internal PG',
        secretConfig: { connectionString: 'postgres://u:p@169.254.169.254:5432/db' },
      });
    expect(apiRes.status).toBe(400);
    expect(apiRes.body.error).toMatch(/private or internal/i);
  });

  it('isolates looker_reader and scopes auto reporting view names per workspace', async () => {
    const wsA = await repo.auth.createUser({
      email: 'a@hospital-a.org',
      name: 'User A',
      password: 'StrongPassword!123',
      emailVerified: true,
    });
    const workspaceA = await repo.auth.createWorkspace({ name: 'Hospital A', ownerUserId: wsA.id });
    const wsB = await repo.auth.createUser({
      email: 'b@hospital-b.org',
      name: 'User B',
      password: 'StrongPassword!123',
      emailVerified: true,
    });
    const workspaceB = await repo.auth.createWorkspace({ name: 'Hospital B', ownerUserId: wsB.id });

    const cA = await repo.createConnection({
      workspaceId: workspaceA.id,
      connectorId: 'meta_ads',
      name: 'A Meta',
      clientName: 'Keck Secret Client',
      authMode: 'demo',
      credentials: {},
    });
    await repo.upsertMetrics([
      {
        connectionId: cA.id,
        source: 'meta_ads',
        accountId: 'acc_a',
        accountName: 'Acc A',
        date: '2026-12-01',
        campaignId: 'c1',
        campaign: 'C1',
        adgroupId: '',
        adgroupName: '',
        adId: '',
        adName: '',
        channel: 'Paid Social',
        currency: 'USD',
        impressions: 100,
        clicks: 5,
        spend: 10,
        conversions: 1,
        revenue: 50,
        sessions: 0,
        users: 0,
        pageviews: 0,
        leads: 0,
      },
    ]);

    await refreshAutoReportingViews(db);
    expect(getAutoReportingViewsForWorkspace(workspaceA.id).some((v) => v.includes('keck_secret_client'))).toBe(true);
    expect(getAutoReportingViewsForWorkspace(workspaceB.id)).toEqual([]);

    const loginB = await request(app)
      .post('/api/auth/login')
      .send({ email: 'b@hospital-b.org', password: 'StrongPassword!123' });
    expect(loginB.status).toBe(200);
    const cookieB = loginB.headers['set-cookie'];
    const readerRes = await request(app)
      .get('/api/destinations/looker-studio/reader')
      .set('Cookie', cookieB);
    expect(readerRes.status).toBe(200);
    expect(readerRes.body.enabled).toBe(false);
    expect(readerRes.body.pickableViews).toEqual([]);
  });

  it('sets CSP, X-Request-Id, blocks cross-site CSRF Origin, and enforces 1mb default JSON body limit', async () => {
    const health = await request(app).get('/health');
    expect(health.status).toBe(200);
    expect(health.headers['content-security-policy']).toContain("default-src 'self'");
    expect(health.headers['x-request-id']).toBeTruthy();

    const csrfBlocked = await request(app)
      .post('/api/workspaces/current/invitations')
      .set('Origin', 'https://evil.example')
      .send({ email: 'x@example.com', role: 'viewer' });
    expect(csrfBlocked.status).toBe(403);

    const secFetchBlocked = await request(app)
      .post('/api/workspaces/current/invitations')
      .set('Sec-Fetch-Site', 'cross-site')
      .send({ email: 'x@example.com', role: 'viewer' });
    expect(secFetchBlocked.status).toBe(403);

    const bigPayload = { data: 'x'.repeat(1_200_000) };
    const tooLarge = await request(app)
      .post('/api/workspaces')
      .set('Authorization', `Bearer ${config.adminPassword}`)
      .send(bigPayload);
    expect(tooLarge.status).toBe(413);
  });

  it('rejects ?api_key= query params by default on REST API v1 and MCP', async () => {
    const keyCreated = await repo.createApiKey('Header Only Test', ['read', 'mcp:read']);
    const restQuery = await request(app).get(`/api/v1/all?api_key=${encodeURIComponent(keyCreated.rawKey)}`);
    expect(restQuery.status).toBe(401);
    expect(restQuery.body.error).toMatch(/deprecated/i);

    const mcpQuery = await request(app)
      .post(`/mcp?api_key=${encodeURIComponent(keyCreated.rawKey)}`)
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    expect(mcpQuery.status).toBe(401);

    const restHeader = await request(app)
      .get('/api/v1/all')
      .set('Authorization', `Bearer ${keyCreated.rawKey}`);
    expect(restHeader.status).toBe(200);
  });

  it('retires legacy ADMIN_PASSWORD when allowLegacyAdmin is false', async () => {
    const lockedApp = createApp(repo, makeConfig({ allowLegacyAdmin: false })).app;
    const res = await request(lockedApp)
      .get('/api/workspaces')
      .set('Authorization', `Bearer ${config.adminPassword}`);
    expect(res.status).toBe(401);

    const loginRes = await request(lockedApp)
      .post('/api/auth/login')
      .send({ password: config.adminPassword });
    expect(loginRes.status).toBe(400);
  });

  it('supports full TOTP MFA enrollment, login challenge, recovery code single-use, session revoke, and disable', async () => {
    const user = await repo.auth.createUser({
      email: 'mfa-user@example.com',
      name: 'MFA User',
      password: 'StrongPassword!123',
      emailVerified: true,
    });
    await repo.auth.createWorkspace({ name: 'MFA WS', ownerUserId: user.id });

    const login1 = await request(app)
      .post('/api/auth/login')
      .send({ email: 'mfa-user@example.com', password: 'StrongPassword!123' });
    expect(login1.status).toBe(200);
    const cookie1 = login1.headers['set-cookie'];

    const enroll = await request(app).post('/api/auth/mfa/enroll').set('Cookie', cookie1);
    expect(enroll.status).toBe(200);
    const secret = enroll.body.secret as string;
    expect(secret).toBeTruthy();

    const badVerify = await request(app)
      .post('/api/auth/mfa/verify-enroll')
      .set('Cookie', cookie1)
      .send({ code: '000000' });
    expect(badVerify.status).toBe(400);

    const counter = Math.floor(Date.now() / 1000 / 30);
    const validCode = computeTotpCode(secret, counter);
    const verifyEnroll = await request(app)
      .post('/api/auth/mfa/verify-enroll')
      .set('Cookie', cookie1)
      .send({ code: validCode });
    expect(verifyEnroll.status).toBe(200);
    expect(verifyEnroll.body.recoveryCodes).toHaveLength(10);
    const recoveryCode = verifyEnroll.body.recoveryCodes[0] as string;

    // Fresh login now requires MFA and must NOT issue a session cookie yet
    const challenge = await request(app)
      .post('/api/auth/login')
      .send({ email: 'mfa-user@example.com', password: 'StrongPassword!123' });
    expect(challenge.status).toBe(200);
    expect(challenge.body.mfaRequired).toBe(true);
    expect(challenge.body.authenticated).toBe(false);
    expect(challenge.headers['set-cookie']).toBeUndefined();
    const mfaTicket = challenge.body.mfaTicket as string;

    // Invalid MFA code rejected
    const badLoginMfa = await request(app)
      .post('/api/auth/mfa/verify-login')
      .send({ mfaTicket, code: '111111' });
    expect(badLoginMfa.status).toBe(401);

    // Valid TOTP code completes login
    const okLoginMfa = await request(app)
      .post('/api/auth/mfa/verify-login')
      .send({ mfaTicket, code: computeTotpCode(secret, Math.floor(Date.now() / 1000 / 30)) });
    expect(okLoginMfa.status).toBe(200);
    expect(okLoginMfa.body.authenticated).toBe(true);
    const cookie2 = okLoginMfa.headers['set-cookie'];

    // Active sessions lists both sessions and allows revoking the other
    const sessRes = await request(app).get('/api/auth/sessions').set('Cookie', cookie2);
    expect(sessRes.status).toBe(200);
    expect(sessRes.body.sessions.length).toBeGreaterThanOrEqual(2);
    const revokeOthers = await request(app).post('/api/auth/sessions/revoke-others').set('Cookie', cookie2);
    expect(revokeOthers.status).toBe(200);
    expect(revokeOthers.body.revokedCount).toBeGreaterThanOrEqual(1);

    // Recovery code works once, then cannot be replayed
    const challenge2 = await request(app)
      .post('/api/auth/login')
      .send({ email: 'mfa-user@example.com', password: 'StrongPassword!123' });
    const recOk = await request(app)
      .post('/api/auth/mfa/verify-login')
      .send({ mfaTicket: challenge2.body.mfaTicket, code: recoveryCode });
    expect(recOk.status).toBe(200);
    expect(recOk.body.usedRecoveryCode).toBe(true);

    const recReplay = await request(app)
      .post('/api/auth/mfa/verify-login')
      .send({ mfaTicket: challenge2.body.mfaTicket, code: recoveryCode });
    expect(recReplay.status).toBe(401);

    // Disable MFA requires valid password + code
    const disable = await request(app)
      .post('/api/auth/mfa/disable')
      .set('Cookie', recOk.headers['set-cookie'])
      .send({
        password: 'StrongPassword!123',
        code: computeTotpCode(secret, Math.floor(Date.now() / 1000 / 30)),
      });
    expect(disable.status).toBe(200);
    expect(disable.body.mfaEnabled).toBe(false);
  });

  it('enforces per-workspace AI/MCP policy controls and records redacted audit logs', async () => {
    expect(
      redactAuditMetadata({ apiKey: 'uno_secret_123', nested: { password: 'abc', safeField: 'ok' } })
    ).toEqual({ apiKey: '[REDACTED]', nested: { password: '[REDACTED]', safeField: 'ok' } });

    const owner = await repo.auth.createUser({
      email: 'policy@hospital.org',
      name: 'Policy Admin',
      password: 'StrongPassword!123',
      emailVerified: true,
    });
    const ws = await repo.auth.createWorkspace({ name: 'Policy Hospital', ownerUserId: owner.id });

    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'policy@hospital.org', password: 'StrongPassword!123' });
    const cookie = login.headers['set-cookie'];

    const patch = await request(app)
      .patch('/api/workspaces/current')
      .set('Cookie', cookie)
      .send({
        securityPolicy: {
          requireMfaForAdmins: true,
          allowExternalAi: false,
          allowMcpAccess: false,
          allowedEmailDomains: ['hospital.org'],
        },
      });
    expect(patch.status).toBe(200);
    expect(patch.body.workspace.securityPolicy.allowExternalAi).toBe(false);
    expect(patch.body.workspace.securityPolicy.allowMcpAccess).toBe(false);

    // mfaEnrollmentRequired surfaced for admin without MFA
    const statusRes = await request(app).get('/api/auth/status').set('Cookie', cookie);
    expect(statusRes.body.mfaEnrollmentRequired).toBe(true);

    // External AI endpoints return 403
    const aiRes = await request(app)
      .post('/api/ai/providers/discover-models')
      .set('Cookie', cookie)
      .send({ provider: 'openai', apiKey: 'sk-test' });
    expect(aiRes.status).toBe(403);

    // MCP endpoint returns 403 for workspace API key
    const wsKey = await repo.createApiKey('Hospital MCP Key', ['mcp:read'], { workspaceId: ws.id });
    const mcpRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${wsKey.rawKey}`)
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    expect(mcpRes.status).toBe(403);

    // Workspace audit logs endpoint returns workspace-scoped audit entries
    const logsRes = await request(app).get('/api/workspaces/current/audit-logs').set('Cookie', cookie);
    expect(logsRes.status).toBe(200);
    expect(logsRes.body.logs.some((l: { action: string }) => l.action === 'workspace.policy_updated')).toBe(true);
    expect(logsRes.body.logs.every((l: { workspaceId: string }) => l.workspaceId === ws.id)).toBe(true);
  });

  it('persists rate limits across separate limiter instances backed by the database', async () => {
    const miniApp1 = express();
    miniApp1.get('/ping', createRateLimiter({ db, keyPrefix: 'shared_rl_test', windowMs: 60_000, max: 2 }), (_req, res) =>
      res.json({ ok: true })
    );
    const miniApp2 = express();
    miniApp2.get('/ping', createRateLimiter({ db, keyPrefix: 'shared_rl_test', windowMs: 60_000, max: 2 }), (_req, res) =>
      res.json({ ok: true })
    );

    expect((await request(miniApp1).get('/ping')).status).toBe(200);
    expect((await request(miniApp2).get('/ping')).status).toBe(200);
    expect((await request(miniApp1).get('/ping')).status).toBe(429);
  });
});
