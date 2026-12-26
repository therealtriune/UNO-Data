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

describe('Email Verification Security & UX Flows', () => {
  let db: Database;
  let repo: Repository;
  let app: Express;

  const testConfig: AppConfig = {
    port: 0,
    appUrl: 'https://data.unomarketing.net',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'c'.repeat(64),
    adminPassword: 'verify-test-password',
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
  });

  afterAll(async () => {
    await db.close();
  });

  it('does not expose account info on missing, malformed, or unknown tokens', async () => {
    const missing = await request(app).post('/api/auth/verify-email').send({});
    expect(missing.status).toBe(400);
    expect(missing.body).toMatchObject({ ok: false, verified: false, status: 'invalid' });

    const short = await request(app).post('/api/auth/verify-email').send({ token: 'short' });
    expect(short.status).toBe(400);
    expect(short.body).toMatchObject({ ok: false, verified: false, status: 'invalid' });

    const unknown = await request(app)
      .post('/api/auth/verify-email')
      .send({ token: 'nonexistent_token_value_1234567890' });
    expect(unknown.status).toBe(400);
    expect(unknown.body).toMatchObject({ ok: false, verified: false, status: 'invalid' });
    expect(unknown.body.email).toBeUndefined();
    expect(unknown.body.userId).toBeUndefined();
    expect(unknown.body.name).toBeUndefined();
  });

  it('rejects password_reset tokens sent to /api/auth/verify-email', async () => {
    const user = await repo.auth.createUser({
      email: 'reset-only@example.com',
      name: 'Reset Only',
      password: 'Password123!',
      emailVerified: false,
    });
    const resetToken = await repo.auth.createAuthToken(user.id, 'password_reset', 60);
    const res = await request(app).post('/api/auth/verify-email').send({ token: resetToken });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ ok: false, verified: false, status: 'invalid' });
    const reloaded = await repo.auth.findUserById(user.id);
    expect(reloaded?.emailVerified).toBe(false);
  });

  it('handles passive GET /verify-email without consuming tokens, and handles first-click + duplicate clicks cleanly', async () => {
    const user = await repo.auth.createUser({
      email: 'clicker@example.com',
      name: 'Clicker',
      password: 'Password123!',
      emailVerified: false,
    });
    const token = await repo.auth.createAuthToken(user.id, 'email_verify', 60);

    // Passive GET (like Outlook Safe Links / link previews) must NOT consume the token
    const getRes = await request(app).get(`/verify-email?token=${encodeURIComponent(token)}`);
    if (getRes.headers['cache-control']) {
      expect(String(getRes.headers['cache-control'])).toContain('no-store');
    }
    if (getRes.headers['referrer-policy']) {
      expect(String(getRes.headers['referrer-policy'])).toBe('no-referrer');
    }
    const stillUnverified = await repo.auth.findUserById(user.id);
    expect(stillUnverified?.emailVerified).toBe(false);

    // First explicit confirmation verifies the account and consumes the token
    const first = await request(app).post('/api/auth/verify-email').send({ token });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      ok: true,
      verified: true,
      alreadyVerified: false,
      status: 'verified',
    });
    expect(first.body.email).toBeUndefined();
    expect(first.body.userId).toBeUndefined();

    // Duplicate click / second tab returns already_verified (no misleading invalid/expired error)
    const second = await request(app).post('/api/auth/verify-email').send({ token });
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({
      ok: true,
      verified: true,
      alreadyVerified: true,
      status: 'already_verified',
    });
    expect(second.body.email).toBeUndefined();
    expect(second.body.userId).toBeUndefined();
  });

  it('distinguishes superseded, used, expired, and already_verified tokens accurately', async () => {
    const user = await repo.auth.createUser({
      email: 'states@example.com',
      name: 'States User',
      password: 'Password123!',
      emailVerified: false,
    });

    // Superseded token (older token invalidated when a newer one is issued)
    const oldToken = await repo.auth.createAuthToken(user.id, 'email_verify', 60);
    // Ensure strict ordering for created_at comparison in PGlite/Postgres
    await db.query(`UPDATE auth_tokens SET created_at = NOW() - INTERVAL '5 minutes' WHERE used_at IS NULL`);
    const newToken = await repo.auth.createAuthToken(user.id, 'email_verify', 60);

    const supersededRes = await request(app).post('/api/auth/verify-email').send({ token: oldToken });
    expect(supersededRes.status).toBe(400);
    expect(supersededRes.body).toMatchObject({ ok: false, verified: false, status: 'superseded' });

    // Expired token on still-unverified user
    await db.query(`UPDATE auth_tokens SET expires_at = NOW() - INTERVAL '1 minute' WHERE used_at IS NULL`);
    const expiredRes = await request(app).post('/api/auth/verify-email').send({ token: newToken });
    expect(expiredRes.status).toBe(400);
    expect(expiredRes.body).toMatchObject({ ok: false, verified: false, status: 'expired' });

    // Used token where user is still unverified (no newer token exists)
    const soloUser = await repo.auth.createUser({
      email: 'used-unverified@example.com',
      name: 'Used Unverified',
      password: 'Password123!',
      emailVerified: false,
    });
    const usedToken = await repo.auth.createAuthToken(soloUser.id, 'email_verify', 60);
    await db.query(`UPDATE auth_tokens SET used_at = NOW() WHERE user_id = $1`, [soloUser.id]);
    const usedRes = await request(app).post('/api/auth/verify-email').send({ token: usedToken });
    expect(usedRes.status).toBe(400);
    expect(usedRes.body).toMatchObject({ ok: false, verified: false, status: 'used' });

    // Once user is verified (e.g., via Google OAuth or Super Admin), expired & superseded links report already_verified
    await repo.auth.markEmailVerified(user.id);
    const oldAfterVerify = await request(app).post('/api/auth/verify-email').send({ token: oldToken });
    expect(oldAfterVerify.status).toBe(200);
    expect(oldAfterVerify.body).toMatchObject({
      ok: true,
      verified: true,
      alreadyVerified: true,
      status: 'already_verified',
    });
    const expiredAfterVerify = await request(app).post('/api/auth/verify-email').send({ token: newToken });
    expect(expiredAfterVerify.status).toBe(200);
    expect(expiredAfterVerify.body).toMatchObject({
      ok: true,
      verified: true,
      alreadyVerified: true,
      status: 'already_verified',
    });

    // Fresh unused token for an already-verified user is consumed and returns already_verified
    const freshOnVerified = await repo.auth.createAuthToken(user.id, 'email_verify', 60);
    const freshRes = await request(app).post('/api/auth/verify-email').send({ token: freshOnVerified });
    expect(freshRes.status).toBe(200);
    expect(freshRes.body).toMatchObject({
      ok: true,
      verified: true,
      alreadyVerified: true,
      status: 'already_verified',
    });
    const tokRow = await db.query<{ used_at: string | null }>(
      `SELECT used_at FROM auth_tokens WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [user.id]
    );
    expect(tokRow.rows[0]?.used_at).not.toBeNull();
  });

  it('handles signed-in verification status checks without leaking across accounts', async () => {
    const userA = await repo.auth.createUser({
      email: 'user-a@example.com',
      name: 'User A',
      password: 'Password123!',
      emailVerified: false,
    });
    const userB = await repo.auth.createUser({
      email: 'user-b@example.com',
      name: 'User B',
      password: 'Password123!',
      emailVerified: false,
    });
    await repo.auth.upsertMember({ workspaceId: 'ws_default', userId: userA.id, role: 'member' });
    await repo.auth.upsertMember({ workspaceId: 'ws_default', userId: userB.id, role: 'member' });

    const loginB = await request(app)
      .post('/api/auth/login')
      .send({ email: 'user-b@example.com', password: 'Password123!' });
    const cookieB = (loginB.headers['set-cookie'] as string[])[0].split(';')[0];

    // User A's token submitted while User B is signed in must NOT verify User B or leak User A's email
    const tokenA = await repo.auth.createAuthToken(userA.id, 'email_verify', 60);
    const verifyA = await request(app)
      .post('/api/auth/verify-email')
      .set('Cookie', cookieB)
      .send({ token: tokenA });
    expect(verifyA.status).toBe(200);
    expect(verifyA.body.status).toBe('verified');
    expect(JSON.stringify(verifyA.body)).not.toContain('user-a@example.com');

    const statusB = await request(app).get('/api/auth/status').set('Cookie', cookieB);
    expect(statusB.status).toBe(200);
    expect(statusB.body.user.emailVerified).toBe(false);

    // User B resending and verifying their own token flips their session status cleanly
    const tokenB = await repo.auth.createAuthToken(userB.id, 'email_verify', 60);
    const verifyB = await request(app)
      .post('/api/auth/verify-email')
      .set('Cookie', cookieB)
      .send({ token: tokenB });
    expect(verifyB.status).toBe(200);
    expect(verifyB.body.status).toBe('verified');

    const statusBAfter = await request(app).get('/api/auth/status').set('Cookie', cookieB);
    expect(statusBAfter.body.user.emailVerified).toBe(true);
  });

  it('guards both signed-in and signed-out UI entry points against auto-consuming tokens on page load', () => {
    const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/web/App.tsx'), 'utf8');
    const authViewsSource = fs.readFileSync(path.resolve(process.cwd(), 'src/web/components/AuthViews.tsx'), 'utf8');

    // Signed-in App.tsx must only call api.verifyEmail inside handleConfirmSignedInVerify, not inside mount useEffect
    const appEffectStart = appSource.indexOf('// Initial auth bootstrap');
    const appEffectEnd = appSource.indexOf('const handleAuthenticated');
    expect(appEffectStart).toBeGreaterThan(-1);
    expect(appEffectEnd).toBeGreaterThan(appEffectStart);
    expect(appSource.slice(appEffectStart, appEffectEnd)).not.toContain('api.verifyEmail(');
    expect(appSource).toContain('Confirm Email Verification');
    expect(appSource).toContain('already_verified_session');
    expect(appSource).toContain('other_account');

    // Signed-out AuthViews.tsx must only call api.verifyEmail inside handleConfirmVerifyEmail, not inside useEffect
    const avEffectStart = authViewsSource.indexOf("if (mode !== 'verify') return;");
    const avEffectEnd = authViewsSource.indexOf('const handleConfirmVerifyEmail');
    expect(avEffectStart).toBeGreaterThan(-1);
    expect(avEffectEnd).toBeGreaterThan(avEffectStart);
    expect(authViewsSource.slice(avEffectStart, avEffectEnd)).not.toContain('api.verifyEmail(');
    expect(authViewsSource).toContain('Confirm Email Verification');
  });
});
