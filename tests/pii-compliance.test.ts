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
import { runRetentionCleanup } from '../src/server/services/retention-service.js';
import { hashCustomerIdentifier } from '../src/server/services/utm-parser.js';

describe('PII Compliance: Pseudonymization, Connector Guard, Retention & DSR Rights', () => {
  let db: Database;
  let repo: Repository;
  let app: Express;

  const testConfig: AppConfig = {
    port: 0,
    appUrl: 'https://data.unomarketing.net',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'a'.repeat(64),
    piiHashKey: 'test-pii-hash-secret-key-2026',
    retention: {
      expiredAuthDays: 30,
      waitlistDays: 365,
    },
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
  });

  afterAll(async () => {
    await db.close();
  });

  it('produces keyed HMAC-SHA256 customer pseudonyms (different keys produce different hashes)', () => {
    const hA1 = hashCustomerIdentifier('Patient@Example.com', 'key-alpha');
    const hA2 = hashCustomerIdentifier('  patient@example.com  ', 'key-alpha');
    const hB = hashCustomerIdentifier('patient@example.com', 'key-beta');

    expect(hA1).toBe(hA2);
    expect(hA1).not.toBe(hB);
    expect(hA1.length).toBe(24);
    expect(hA1).not.toContain('patient');
  });

  it('prevents connectors from requesting prohibited direct PII fields or storing rawJson', () => {
    const connectorsDir = path.resolve(process.cwd(), 'src/server/connectors');
    const files = fs.readdirSync(connectorsDir).filter((f) => f.endsWith('.ts'));
    const bannedPatterns = [
      'customer_phone_number',
      'caller_name',
      'caller_number',
      'recording_url',
      'patient_name',
      'date_of_birth',
      'billing_address',
      'shipping_address',
      'rawJson',
    ];

    const violations: string[] = [];
    for (const file of files) {
      const content = fs.readFileSync(path.join(connectorsDir, file), 'utf8');
      for (const pattern of bannedPatterns) {
        if (content.includes(pattern)) {
          violations.push(`${file} contains "${pattern}"`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('publishes updated /privacy disclosures for Passkeys, subprocessors, retention, DSRs, and HIPAA boundary', async () => {
    const res = await request(app).get('/privacy');
    expect(res.status).toBe(200);
    expect(res.text).toContain('Passkeys');
    expect(res.text).toContain('Siteimprove');
    expect(res.text).toContain('Railway');
    expect(res.text).toContain('Resend');
    expect(res.text).toContain('HMAC-SHA256');
    expect(res.text).toContain('/api/auth/export');
    expect(res.text).toContain('/api/auth/account');
    expect(res.text).toContain('CCPA/CPRA');
    expect(res.text).toContain('Business Associate Agreement');
  });

  it('runs automated retention cleanup without deleting active records or mutating audit_logs', async () => {
    const activeUser = await repo.auth.createUser({
      email: 'active-ret@unomarketing.net',
      name: 'Active User',
      password: 'password-1234',
      emailVerified: true,
    });
    const oldDate = new Date(Date.now() - 45 * 86_400_000).toISOString();
    const veryOldDate = new Date(Date.now() - 400 * 86_400_000).toISOString();
    const futureDate = new Date(Date.now() + 7 * 86_400_000).toISOString();

    // Insert one expired session and one active session
    await db.query(
      `INSERT INTO user_sessions (id, user_id, token_hash, expires_at) VALUES ($1,$2,$3,$4)`,
      ['sess_old', activeUser.id, 'hash_old_1', oldDate]
    );
    await db.query(
      `INSERT INTO user_sessions (id, user_id, token_hash, expires_at) VALUES ($1,$2,$3,$4)`,
      ['sess_active', activeUser.id, 'hash_active_1', futureDate]
    );

    // Insert one expired auth token and one expired webauthn challenge
    await db.query(
      `INSERT INTO auth_tokens (id, user_id, purpose, token_hash, expires_at) VALUES ($1,$2,'verify_email',$3,$4)`,
      ['tok_old', activeUser.id, 'tok_hash_old_1', oldDate]
    );
    await db.query(
      `INSERT INTO webauthn_challenges (id, user_id, purpose, challenge, expires_at) VALUES ($1,$2,'register',$3,$4)`,
      ['wac_old', activeUser.id, 'chal_old_1', oldDate]
    );

    // Insert stale pending waitlist entry (>365d) and recent waitlist entry
    await db.query(
      `INSERT INTO waitlist_entries (id, email, name, status, created_at) VALUES ($1,$2,'Old','pending',$3)`,
      ['wl_old', 'old-waitlist@example.com', veryOldDate]
    );
    await db.query(
      `INSERT INTO waitlist_entries (id, email, name, status, created_at) VALUES ($1,$2,'New','pending',NOW())`,
      ['wl_new', 'new-waitlist@example.com']
    );

    // Seed an audit log entry and confirm retention cleanup never removes it
    await db.query(
      `INSERT INTO audit_logs (id, action, created_at) VALUES ($1,'auth.login',$2)`,
      ['aud_keep', veryOldDate]
    );

    const result = await runRetentionCleanup(db, testConfig);
    expect(result.expiredSessionsDeleted).toBe(1);
    expect(result.expiredAuthTokensDeleted).toBe(1);
    expect(result.expiredChallengesDeleted).toBe(1);
    expect(result.staleWaitlistDeleted).toBe(1);

    const remainingSess = await db.query<{ id: string }>(`SELECT id FROM user_sessions WHERE user_id = $1`, [activeUser.id]);
    expect(remainingSess.rows.map((r) => r.id)).toEqual(['sess_active']);

    const remainingWl = await db.query<{ id: string }>(`SELECT id FROM waitlist_entries ORDER BY id`);
    expect(remainingWl.rows.map((r) => r.id)).toEqual(['wl_new']);

    const remainingAudit = await db.query<{ id: string }>(`SELECT id FROM audit_logs WHERE id = 'aud_keep'`);
    expect(remainingAudit.rows).toHaveLength(1);
  });

  it('supports self-serve data export, blocks sole owner of shared workspace, and cascades account deletion', async () => {
    const owner = await repo.auth.createUser({
      email: 'dsr-owner@example.com',
      name: 'DSR Owner',
      password: 'dsr-password-123',
      emailVerified: true,
    });
    const member = await repo.auth.createUser({
      email: 'dsr-member@example.com',
      name: 'DSR Member',
      password: 'dsr-password-456',
      emailVerified: true,
    });
    const ws = await repo.auth.createWorkspace({ name: 'Shared DSR Team', ownerUserId: owner.id });
    await repo.auth.upsertMember({ workspaceId: ws.id, userId: member.id, role: 'member' });

    const ownerLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'dsr-owner@example.com', password: 'dsr-password-123' });
    const ownerCookie = (ownerLogin.headers['set-cookie'] as string[])[0].split(';')[0];

    const memberLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'dsr-member@example.com', password: 'dsr-password-456' });
    const memberCookie = (memberLogin.headers['set-cookie'] as string[])[0].split(';')[0];

    // 1. Export returns user profile, workspaces, sessions, and never leaks passwordHash
    const exportRes = await request(app).get('/api/auth/export').set('Cookie', memberCookie);
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers['content-disposition']).toContain('uno-data-account-export.json');
    expect(exportRes.body.user.email).toBe('dsr-member@example.com');
    expect(exportRes.body.user.passwordHash).toBeUndefined();
    expect(exportRes.body.workspaces).toHaveLength(1);
    expect(Array.isArray(exportRes.body.sessions)).toBe(true);

    // 2. Sole owner of shared workspace is blocked from deleting until ownership is transferred
    const blocked = await request(app)
      .delete('/api/auth/account')
      .set('Cookie', ownerCookie)
      .set('Origin', 'https://data.unomarketing.net')
      .send({ confirmEmail: 'dsr-owner@example.com', password: 'dsr-password-123' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toMatch(/transfer ownership/i);

    // 3. Wrong password rejected
    const badPw = await request(app)
      .delete('/api/auth/account')
      .set('Cookie', memberCookie)
      .set('Origin', 'https://data.unomarketing.net')
      .send({ confirmEmail: 'dsr-member@example.com', password: 'wrong-password' });
    expect(badPw.status).toBe(401);

    // 4. Member deletes own account cleanly -> cascades sessions & memberships, writes anonymized audit event
    const delRes = await request(app)
      .delete('/api/auth/account')
      .set('Cookie', memberCookie)
      .set('Origin', 'https://data.unomarketing.net')
      .send({ confirmEmail: 'dsr-member@example.com', password: 'dsr-password-456' });
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBe(true);

    expect(await repo.auth.findUserById(member.id)).toBeNull();
    const sessAfter = await db.query(`SELECT id FROM user_sessions WHERE user_id = $1`, [member.id]);
    expect(sessAfter.rows).toHaveLength(0);

    const delAudit = await db.query<{ actor_email: string; ip_address: string | null }>(
      `SELECT actor_email, ip_address FROM audit_logs WHERE action = 'auth.account_deleted' AND target_id = $1`,
      [member.id]
    );
    expect(delAudit.rows).toHaveLength(1);
    expect(delAudit.rows[0].actor_email).toBe('[deleted]');
    expect(delAudit.rows[0].ip_address).toBeNull();

    // 5. Former sole owner can now delete their account since no other members remain
    const ownerDel = await request(app)
      .delete('/api/auth/account')
      .set('Cookie', ownerCookie)
      .set('Origin', 'https://data.unomarketing.net')
      .send({ confirmEmail: 'dsr-owner@example.com', password: 'dsr-password-123' });
    expect(ownerDel.status).toBe(200);
    expect(await repo.auth.findUserById(owner.id)).toBeNull();
  });
});
