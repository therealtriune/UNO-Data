import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';
import { createApp } from '../src/server/app.js';
import type { AppConfig } from '../src/server/config.js';
import {
  consumePasskeyChallenge,
  createPasskeyChallenge,
  isValidPasskeyCounterUpdate,
  resolveWebAuthnConfig,
} from '../src/server/services/passkey-service.js';

// Minimal deterministic CBOR encoder sufficient for WebAuthn COSE P-256 keys & attestationObject.
function cborEncode(val: unknown): Buffer {
  if (typeof val === 'number' && Number.isInteger(val)) {
    if (val >= 0) {
      if (val < 24) return Buffer.from([val]);
      if (val < 256) return Buffer.from([0x18, val]);
      if (val < 65536) {
        const b = Buffer.alloc(3);
        b[0] = 0x19;
        b.writeUInt16BE(val, 1);
        return b;
      }
      const b = Buffer.alloc(5);
      b[0] = 0x1a;
      b.writeUInt32BE(val, 1);
      return b;
    }
    const n = -1 - val;
    if (n < 24) return Buffer.from([0x20 | n]);
    if (n < 256) return Buffer.from([0x38, n]);
    throw new Error('negative int too large');
  }
  if (Buffer.isBuffer(val) || val instanceof Uint8Array) {
    const buf = Buffer.from(val);
    const header = encodeCborLength(0x40, buf.length);
    return Buffer.concat([header, buf]);
  }
  if (typeof val === 'string') {
    const buf = Buffer.from(val, 'utf8');
    const header = encodeCborLength(0x60, buf.length);
    return Buffer.concat([header, buf]);
  }
  if (val instanceof Map) {
    const parts: Buffer[] = [encodeCborLength(0xa0, val.size)];
    for (const [k, v] of val.entries()) {
      parts.push(cborEncode(k), cborEncode(v));
    }
    return Buffer.concat(parts);
  }
  throw new Error(`Unsupported CBOR value: ${typeof val}`);
}

function encodeCborLength(major: number, len: number): Buffer {
  if (len < 24) return Buffer.from([major | len]);
  if (len < 256) return Buffer.from([major | 24, len]);
  if (len < 65536) {
    const b = Buffer.alloc(3);
    b[0] = major | 25;
    b.writeUInt16BE(len, 1);
    return b;
  }
  const b = Buffer.alloc(5);
  b[0] = major | 26;
  b.writeUInt32BE(len, 1);
  return b;
}

function createFakeAuthenticator(rpId: string) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(String(jwk.x), 'base64url');
  const y = Buffer.from(String(jwk.y), 'base64url');
  const credentialId = crypto.randomBytes(32);

  const coseKey = new Map<number, unknown>([
    [1, 2], // kty: EC2
    [3, -7], // alg: ES256
    [-1, 1], // crv: P-256
    [-2, x],
    [-3, y],
  ]);
  const coseKeyBuf = cborEncode(coseKey);
  const rpIdHash = crypto.createHash('sha256').update(rpId).digest();

  return {
    credentialIdB64: credentialId.toString('base64url'),

    buildRegistrationResponse(challenge: string, origin: string, initialCounter = 1) {
      const clientDataJSON = Buffer.from(
        JSON.stringify({
          type: 'webauthn.create',
          challenge,
          origin,
          crossOrigin: false,
        }),
        'utf8'
      );
      const flags = Buffer.from([0x45]); // UP (0x01) | UV (0x04) | AT (0x40)
      const signCount = Buffer.alloc(4);
      signCount.writeUInt32BE(initialCounter, 0);
      const aaguid = Buffer.alloc(16, 0);
      const credIdLen = Buffer.alloc(2);
      credIdLen.writeUInt16BE(credentialId.length, 0);
      const authData = Buffer.concat([rpIdHash, flags, signCount, aaguid, credIdLen, credentialId, coseKeyBuf]);

      const attestationObject = cborEncode(
        new Map<string, unknown>([
          ['fmt', 'none'],
          ['attStmt', new Map()],
          ['authData', authData],
        ])
      );

      return {
        id: credentialId.toString('base64url'),
        rawId: credentialId.toString('base64url'),
        type: 'public-key',
        response: {
          clientDataJSON: clientDataJSON.toString('base64url'),
          attestationObject: attestationObject.toString('base64url'),
          transports: ['internal'],
        },
        clientExtensionResults: {},
        authenticatorAttachment: 'platform',
      };
    },

    buildAuthenticationResponse(challenge: string, origin: string, counter: number) {
      const clientDataJSON = Buffer.from(
        JSON.stringify({
          type: 'webauthn.get',
          challenge,
          origin,
          crossOrigin: false,
        }),
        'utf8'
      );
      const flags = Buffer.from([0x05]); // UP (0x01) | UV (0x04)
      const signCount = Buffer.alloc(4);
      signCount.writeUInt32BE(counter, 0);
      const authenticatorData = Buffer.concat([rpIdHash, flags, signCount]);
      const clientDataHash = crypto.createHash('sha256').update(clientDataJSON).digest();
      const signature = crypto.sign('sha256', Buffer.concat([authenticatorData, clientDataHash]), privateKey);

      return {
        id: credentialId.toString('base64url'),
        rawId: credentialId.toString('base64url'),
        type: 'public-key',
        response: {
          clientDataJSON: clientDataJSON.toString('base64url'),
          authenticatorData: authenticatorData.toString('base64url'),
          signature: signature.toString('base64url'),
        },
        clientExtensionResults: {},
        authenticatorAttachment: 'platform',
      };
    },
  };
}

describe('Passkey (WebAuthn / FIDO2) authentication', () => {
  let db: Database;
  let repo: Repository;
  let app: Express;
  let cookie = '';
  let userId = '';

  const testConfig: AppConfig = {
    port: 0,
    appUrl: 'https://data.unomarketing.net',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'c'.repeat(64),
    adminPassword: null,
    superAdminEmail: 'owner@unomarketing.net',
    enableEmbeddedWorker: false,
    syncAlertWebhookUrl: null,
    webauthn: {
      rpId: 'data.unomarketing.net',
      rpName: 'UNO Data',
      origin: 'https://data.unomarketing.net',
    },
    email: { resendApiKey: null, fromEmail: 'UNO Data <reports@unomarketing.net>' },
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
      email: 'owner@unomarketing.net',
      name: 'Owner',
      password: 'owner-password-123',
      emailVerified: true,
      isSuperAdmin: true,
    });
    userId = owner.id;
    await repo.auth.upsertMember({
      workspaceId: 'ws_default',
      userId: owner.id,
      role: 'owner',
    });
    await repo.auth.updateWorkspace('ws_default', {
      securityPolicy: { requireMfaForAdmins: true },
    });

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'owner@unomarketing.net', password: 'owner-password-123' });
    cookie = (loginRes.headers['set-cookie'] as string[])[0].split(';')[0];
  });

  afterAll(async () => {
    await db.close();
  });

  it('resolves WebAuthn RP config from APP_URL with env override support', () => {
    const derived = resolveWebAuthnConfig({ ...testConfig, webauthn: undefined });
    expect(derived).toEqual({
      rpId: 'data.unomarketing.net',
      rpName: 'UNO Data',
      origin: 'https://data.unomarketing.net',
    });

    const overridden = resolveWebAuthnConfig({
      ...testConfig,
      webauthn: { rpId: 'localhost', rpName: 'Local UNO', origin: 'http://localhost:5173/' },
    });
    expect(overridden).toEqual({
      rpId: 'localhost',
      rpName: 'Local UNO',
      origin: 'http://localhost:5173',
    });
  });

  it('validates replay-protection counter updates accurately', () => {
    expect(isValidPasskeyCounterUpdate(0, 0)).toBe(true); // synced multi-device passkey
    expect(isValidPasskeyCounterUpdate(0, 1)).toBe(true);
    expect(isValidPasskeyCounterUpdate(5, 6)).toBe(true);
    expect(isValidPasskeyCounterUpdate(5, 5)).toBe(false);
    expect(isValidPasskeyCounterUpdate(5, 4)).toBe(false);
    expect(isValidPasskeyCounterUpdate(1, 0)).toBe(false);
  });

  it('enforces single-use challenge consumption and expiry', async () => {
    const ch = await createPasskeyChallenge(db, {
      userId,
      purpose: 'register',
      challenge: 'single-use-test-challenge-1',
    });
    const first = await consumePasskeyChallenge(db, { challengeId: ch.id, purpose: 'register', userId });
    expect(first?.challenge).toBe('single-use-test-challenge-1');
    const replay = await consumePasskeyChallenge(db, { challengeId: ch.id, purpose: 'register', userId });
    expect(replay).toBeNull();

    const expired = await createPasskeyChallenge(db, {
      userId,
      purpose: 'register',
      challenge: 'expired-test-challenge-1',
      ttlMs: -1000,
    });
    expect(await consumePasskeyChallenge(db, { challengeId: expired.id, purpose: 'register', userId })).toBeNull();
  });

  it('requires auth for passkey management endpoints', async () => {
    expect((await request(app).get('/api/auth/passkey')).status).toBe(401);
    expect((await request(app).post('/api/auth/passkey/register/options')).status).toBe(401);
    expect((await request(app).post('/api/auth/passkey/register/verify').send({})).status).toBe(401);
  });

  it('completes real ES256 registration, satisfies requireMfaForAdmins, signs in passwordlessly, blocks replay & wrong origin, and manages lifecycle', async () => {
    const auth = createFakeAuthenticator('data.unomarketing.net');

    // Before registering a passkey, requireMfaForAdmins is unsatisfied (no TOTP, no passkey)
    const beforeStatus = await request(app).get('/api/auth/status').set('Cookie', cookie);
    expect(beforeStatus.body.mfaEnrollmentRequired).toBe(true);
    expect(beforeStatus.body.user.passkeyCount).toBe(0);

    // 1. Reject wrong-origin registration attempt and ensure challenge is consumed
    const badStart = await request(app)
      .post('/api/auth/passkey/register/options')
      .set('Cookie', cookie)
      .set('Origin', 'https://data.unomarketing.net');
    expect(badStart.status).toBe(200);
    const badResp = auth.buildRegistrationResponse(badStart.body.options.challenge, 'https://evil-phish.example', 1);
    const badVerify = await request(app)
      .post('/api/auth/passkey/register/verify')
      .set('Cookie', cookie)
      .set('Origin', 'https://data.unomarketing.net')
      .send({ challengeId: badStart.body.challengeId, response: badResp });
    expect(badVerify.status).toBe(400);

    // 2. Real registration with valid origin & RP ID
    const regStart = await request(app)
      .post('/api/auth/passkey/register/options')
      .set('Cookie', cookie)
      .set('Origin', 'https://data.unomarketing.net');
    expect(regStart.status).toBe(200);
    expect(regStart.body.options.rp.id).toBe('data.unomarketing.net');
    expect(regStart.body.options.authenticatorSelection.userVerification).toBe('required');

    const regResp = auth.buildRegistrationResponse(
      regStart.body.options.challenge,
      'https://data.unomarketing.net',
      1
    );
    const regVerify = await request(app)
      .post('/api/auth/passkey/register/verify')
      .set('Cookie', cookie)
      .set('Origin', 'https://data.unomarketing.net')
      .send({
        challengeId: regStart.body.challengeId,
        label: 'MacBook Touch ID',
        response: regResp,
      });
    expect(regVerify.status).toBe(201);
    expect(regVerify.body.passkey.label).toBe('MacBook Touch ID');
    expect(regVerify.body.passkeyCount).toBe(1);
    const passkeyId = regVerify.body.passkey.id as string;

    // 3. Reject duplicate credential registration
    const dupStart = await request(app)
      .post('/api/auth/passkey/register/options')
      .set('Cookie', cookie)
      .set('Origin', 'https://data.unomarketing.net');
    const dupResp = auth.buildRegistrationResponse(
      dupStart.body.options.challenge,
      'https://data.unomarketing.net',
      1
    );
    const dupVerify = await request(app)
      .post('/api/auth/passkey/register/verify')
      .set('Cookie', cookie)
      .set('Origin', 'https://data.unomarketing.net')
      .send({ challengeId: dupStart.body.challengeId, response: dupResp });
    expect(dupVerify.status).toBe(409);

    // 4. Enrolled passkey now satisfies workspace requireMfaForAdmins policy!
    const afterStatus = await request(app).get('/api/auth/status').set('Cookie', cookie);
    expect(afterStatus.body.mfaEnrollmentRequired).toBe(false);
    expect(afterStatus.body.user.passkeyCount).toBe(1);

    // 5. Discoverable passwordless login with real ES256 signature + counter advance (1 -> 2)
    const loginStart = await request(app).post('/api/auth/passkey/login/options').send({});
    expect(loginStart.status).toBe(200);
    expect(loginStart.body.options.userVerification).toBe('required');
    const assertion = auth.buildAuthenticationResponse(
      loginStart.body.options.challenge,
      'https://data.unomarketing.net',
      2
    );
    const loginVerify = await request(app)
      .post('/api/auth/passkey/login/verify')
      .send({ challengeId: loginStart.body.challengeId, response: assertion });
    expect(loginVerify.status).toBe(200);
    expect(loginVerify.body.authenticated).toBe(true);
    expect(loginVerify.body.user.email).toBe('owner@unomarketing.net');
    expect((loginVerify.headers['set-cookie'] as string[])[0]).toContain('uno_user_session=');

    // 6. Reject stale signature counter replay attack (counter 2 <= stored 2)
    const replayStart = await request(app).post('/api/auth/passkey/login/options').send({
      email: 'owner@unomarketing.net',
    });
    expect(replayStart.body.options.allowCredentials).toHaveLength(1);
    const staleAssertion = auth.buildAuthenticationResponse(
      replayStart.body.options.challenge,
      'https://data.unomarketing.net',
      2
    );
    const replayVerify = await request(app)
      .post('/api/auth/passkey/login/verify')
      .send({ challengeId: replayStart.body.challengeId, response: staleAssertion });
    expect(replayVerify.status).toBe(401);

    // 7. Rename and remove passkey
    const renameRes = await request(app)
      .patch(`/api/auth/passkey/${passkeyId}`)
      .set('Cookie', cookie)
      .set('Origin', 'https://data.unomarketing.net')
      .send({ label: 'Work MacBook Pro' });
    expect(renameRes.status).toBe(200);
    expect(renameRes.body.passkey.label).toBe('Work MacBook Pro');

    const delRes = await request(app)
      .delete(`/api/auth/passkey/${passkeyId}`)
      .set('Cookie', cookie)
      .set('Origin', 'https://data.unomarketing.net');
    expect(delRes.status).toBe(200);
    expect(delRes.body.passkeyCount).toBe(0);

    // 8. Audit trail captured all critical passkey events
    const auditRes = await db.query<{ action: string }>(
      `SELECT action FROM audit_logs WHERE action LIKE 'auth.passkey_%' ORDER BY created_at ASC`
    );
    const actions = auditRes.rows.map((r) => r.action);
    expect(actions).toContain('auth.passkey_added');
    expect(actions).toContain('auth.passkey_login');
    expect(actions).toContain('auth.passkey_replay_detected');
    expect(actions).toContain('auth.passkey_removed');
  });

  it('prevents removing the user’s only sign-in method when no password or Google login exists', async () => {
    const pkOnlyUser = await repo.auth.createUser({
      email: 'passkey-only@unomarketing.net',
      name: 'Passkey Only',
      emailVerified: true,
    });
    await repo.auth.upsertMember({
      workspaceId: 'ws_default',
      userId: pkOnlyUser.id,
      role: 'member',
    });
    const { rawToken } = await repo.auth.createSession({
      userId: pkOnlyUser.id,
      activeWorkspaceId: 'ws_default',
      ttlDays: 1,
    });
    const pkCookie = `uno_user_session=${encodeURIComponent(rawToken)}`;
    const auth = createFakeAuthenticator('data.unomarketing.net');

    const start = await request(app)
      .post('/api/auth/passkey/register/options')
      .set('Cookie', pkCookie)
      .set('Origin', 'https://data.unomarketing.net');
    const reg = auth.buildRegistrationResponse(start.body.options.challenge, 'https://data.unomarketing.net', 0);
    const added = await request(app)
      .post('/api/auth/passkey/register/verify')
      .set('Cookie', pkCookie)
      .set('Origin', 'https://data.unomarketing.net')
      .send({ challengeId: start.body.challengeId, response: reg });
    expect(added.status).toBe(201);

    const blocked = await request(app)
      .delete(`/api/auth/passkey/${added.body.passkey.id}`)
      .set('Cookie', pkCookie)
      .set('Origin', 'https://data.unomarketing.net');
    expect(blocked.status).toBe(400);
    expect(blocked.body.error).toMatch(/only sign-in method/i);
  });
});
