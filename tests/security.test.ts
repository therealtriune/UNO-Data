import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';
import { createApp } from '../src/server/app.js';
import type { AppConfig } from '../src/server/config.js';
import { encryptJson, hashApiKey, hashPasscode, verifyPasscode } from '../src/server/crypto.js';
import {
  assertPublicHostname,
  isBlockedIpAddress,
  safeFetch,
  validateShopifyDomain,
} from '../src/server/services/ssrf-guard.js';
import { normalizeStoreUrl } from '../src/server/connectors/woocommerce.js';
import { normalizeShopDomain } from '../src/server/connectors/shopify.js';
import { compileSandboxedHtml, SANDBOX_CSP_POLICY } from '../src/web/components/AiDashboardFrame.js';

describe('UNO Data P0 Security Hardening', () => {
  let db: Database;
  let repo: Repository;
  let app: Express;

  const testConfig: AppConfig = {
    port: 0,
    appUrl: 'https://data.unomarketing.net',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'e'.repeat(64),
    adminPassword: 'super-secret-admin-pass',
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

  beforeAll(async () => {
    db = await createDatabase({ pgliteDir: 'memory://' });
    await runMigrations(db);
    repo = new Repository(db, testConfig.encryptionKey);
    const ctx = createApp(repo, testConfig);
    app = ctx.app;

    // Seed two distinct clients with demo data
    const c1 = await request(app)
      .post('/api/connections')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({
        connectorId: 'meta_ads',
        name: 'Client A Meta',
        clientName: 'Client A',
        authMode: 'demo',
        lookbackDays: 14,
        credentials: { demo: true },
        syncNow: true,
      });
    expect(c1.status).toBe(201);

    const c2 = await request(app)
      .post('/api/connections')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({
        connectorId: 'google_ads',
        name: 'Client B Google',
        clientName: 'Client B',
        authMode: 'demo',
        lookbackDays: 14,
        credentials: { demo: true },
        syncNow: true,
      });
    expect(c2.status).toBe(201);
  });

  afterAll(async () => {
    await db.close();
  });

  it('enforces API key client isolation and permission scopes across REST API and MCP', async () => {
    const clientAKeyRes = await request(app)
      .post('/api/api-keys')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({
        name: 'Client A BI Key',
        scopes: ['metrics:read', 'dashboards:read'],
        allowedClients: ['Client A'],
      });
    expect(clientAKeyRes.status).toBe(201);
    const clientAKey = clientAKeyRes.body.rawKey as string;
    expect(clientAKeyRes.body.key.allowedClients).toEqual(['Client A']);

    // REST API automatically locks results to Client A
    const defaultRest = await request(app)
      .get('/api/v1/all?date_preset=last_14d&fields=date,client_name,source,spend')
      .set('Authorization', `Bearer ${clientAKey}`);
    expect(defaultRest.status).toBe(200);
    expect(defaultRest.body.data.length).toBeGreaterThan(0);
    expect(defaultRest.body.data.every((r: { client_name: string }) => r.client_name === 'Client A')).toBe(true);

    // Explicitly querying Client B with Client A's key returns 403
    const crossClientRest = await request(app)
      .get('/api/v1/all?client=Client%20B&date_preset=last_14d')
      .set('Authorization', `Bearer ${clientAKey}`);
    expect(crossClientRest.status).toBe(403);

    // MCP list_accounts only exposes Client A
    const mcpAccounts = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${clientAKey}`)
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'list_accounts', arguments: {} },
      });
    expect(mcpAccounts.status).toBe(200);
    const conns = mcpAccounts.body.result.structuredContent.connections as Array<{ clientName: string }>;
    expect(conns.length).toBe(1);
    expect(conns[0].clientName).toBe('Client A');

    // MCP query_metrics rejects Client B
    const mcpCrossClient = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${clientAKey}`)
      .send({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'query_metrics', arguments: { clients: ['Client B'] } },
      });
    expect(mcpCrossClient.status).toBe(200);
    expect(mcpCrossClient.body.error?.code).toBe(-32003);

    // A dashboards-only key cannot access /api/v1/all
    const dashOnlyRes = await request(app)
      .post('/api/api-keys')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({ name: 'Dashboards Only', scopes: ['dashboards:read'] });
    expect(dashOnlyRes.status).toBe(201);
    const restDenied = await request(app)
      .get('/api/v1/all')
      .set('Authorization', `Bearer ${dashOnlyRes.body.rawKey}`);
    expect(restDenied.status).toBe(403);
  });

  it('strips internal chatHistory and versions from verify-code and verify-passcode and locks out OTPs after 5 wrong guesses', async () => {
    const createDash = await request(app)
      .post('/api/dashboards')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({
        title: 'Secret Agency Deck',
        renderMode: 'ai_html',
        htmlCode: '<!DOCTYPE html><html><body>OK</body></html>',
      });
    expect(createDash.status).toBe(201);
    const dash = createDash.body.dashboard;

    // Save sensitive internal chatHistory, versions, and a public passcode
    const patchDash = await request(app)
      .patch(`/api/dashboards/${dash.id}`)
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({
        isPublicLink: true,
        passcode: 'client-secret-2026',
        chatHistory: [{ id: 'm1', role: 'user', content: 'INTERNAL_SECRET_PROMPT_DO_NOT_LEAK', createdAt: new Date().toISOString() }],
        versions: [{ id: 'v1', htmlCode: '<html>draft</html>', prompt: 'INTERNAL_VERSION', createdAt: new Date().toISOString() }],
      });
    expect(patchDash.status).toBe(200);

    // 1. Verify passcode response strips chatHistory & versions
    const passRes = await request(app)
      .post(`/api/public/dashboards/${dash.slug}/verify-passcode`)
      .send({ passcode: 'client-secret-2026' });
    expect(passRes.status).toBe(200);
    expect(passRes.body.dashboard.chatHistory).toEqual([]);
    expect(passRes.body.dashboard.versions).toEqual([]);
    expect(JSON.stringify(passRes.body)).not.toContain('INTERNAL_SECRET_PROMPT_DO_NOT_LEAK');
    expect(JSON.stringify(passRes.body)).not.toContain('INTERNAL_VERSION');

    // 2. Invite client email & test OTP lockout after 5 wrong guesses
    await request(app)
      .post(`/api/dashboards/${dash.id}/shares`)
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({ email: 'viewer@clienta.com', role: 'viewer', sendEmail: false });

    const codeReq = await request(app)
      .post(`/api/public/dashboards/${dash.slug}/request-code`)
      .send({ email: 'viewer@clienta.com' });
    expect(codeReq.status).toBe(200);
    const realCode = codeReq.body.devCode as string;
    expect(realCode).toMatch(/^\d{6}$/);

    // 4 wrong guesses return 401; 5th wrong guess locks the code with 429
    for (let i = 0; i < 4; i++) {
      const wrong = await request(app)
        .post(`/api/public/dashboards/${dash.slug}/verify-code`)
        .send({ email: 'viewer@clienta.com', code: '000000' });
      expect(wrong.status).toBe(401);
    }
    const fifthWrong = await request(app)
      .post(`/api/public/dashboards/${dash.slug}/verify-code`)
      .send({ email: 'viewer@clienta.com', code: '000000' });
    expect(fifthWrong.status).toBe(429);

    // Real code is now invalidated even though it was never used successfully
    const afterLock = await request(app)
      .post(`/api/public/dashboards/${dash.slug}/verify-code`)
      .send({ email: 'viewer@clienta.com', code: realCode });
    expect(afterLock.status).toBe(401);

    // Fresh code works and also strips chatHistory & versions
    const freshReq = await request(app)
      .post(`/api/public/dashboards/${dash.slug}/request-code`)
      .send({ email: 'viewer@clienta.com' });
    expect(freshReq.status).toBe(200);
    const verifyOk = await request(app)
      .post(`/api/public/dashboards/${dash.slug}/verify-code`)
      .send({ email: 'viewer@clienta.com', code: freshReq.body.devCode });
    expect(verifyOk.status).toBe(200);
    expect(verifyOk.body.dashboard.chatHistory).toEqual([]);
    expect(verifyOk.body.dashboard.versions).toEqual([]);
    expect(JSON.stringify(verifyOk.body)).not.toContain('INTERNAL_SECRET_PROMPT_DO_NOT_LEAK');
  });

  it('blocks SSRF via private IPs, IPv4-mapped IPv6, DNS rebinding, redirects, and invalid store domains', async () => {
    // IP blocklist coverage
    expect(isBlockedIpAddress('127.0.0.1')).toBe(true);
    expect(isBlockedIpAddress('169.254.169.254')).toBe(true);
    expect(isBlockedIpAddress('100.64.0.1')).toBe(true);
    expect(isBlockedIpAddress('::1')).toBe(true);
    expect(isBlockedIpAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isBlockedIpAddress('::ffff:169.254.169.254')).toBe(true);
    expect(isBlockedIpAddress('::ffff:7f00:1')).toBe(true);
    expect(isBlockedIpAddress('fc00::1')).toBe(true);
    expect(isBlockedIpAddress('fe80::1')).toBe(true);
    expect(isBlockedIpAddress('93.184.216.34')).toBe(false);

    // DNS rebinding: public-looking domain resolving to AWS metadata IP is blocked
    await expect(
      assertPublicHostname('rebind.evil.test', {
        lookupFn: async () => [{ address: '169.254.169.254', family: 4 }],
      })
    ).rejects.toThrow(/private or internal/i);

    // Redirect SSRF: public domain redirecting to internal metadata endpoint is blocked
    await expect(
      safeFetch('https://public.example.com/start', {
        lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchFn: async () =>
          new Response(null, {
            status: 302,
            headers: { location: 'http://169.254.169.254/latest/meta-data/' },
          }),
      })
    ).rejects.toThrow(/private or internal/i);

    // Cross-origin redirect strips Authorization and provider API key headers
    let capturedAuthHeader: string | null = 'not-called';
    let capturedAnthropicKey: string | null = 'not-called';
    let capturedGeminiKey: string | null = 'not-called';
    await safeFetch('https://origin-a.example.com/start', {
      headers: {
        Authorization: 'Bearer top-secret',
        'x-api-key': 'sk-ant-secret',
        'x-goog-api-key': 'goog-secret',
      },
      lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchFn: async (url, init) => {
        if (String(url).startsWith('https://origin-a.example.com')) {
          return new Response(null, {
            status: 302,
            headers: { location: 'https://origin-b.example.com/target' },
          });
        }
        const h = new Headers(init?.headers);
        capturedAuthHeader = h.get('authorization');
        capturedAnthropicKey = h.get('x-api-key');
        capturedGeminiKey = h.get('x-goog-api-key');
        return new Response('ok', { status: 200 });
      },
    });
    expect(capturedAuthHeader).toBeNull();
    expect(capturedAnthropicKey).toBeNull();
    expect(capturedGeminiKey).toBeNull();

    // Shopify & WooCommerce domain guards
    expect(validateShopifyDomain('https://uno-shop.myshopify.com/admin')).toBe('uno-shop.myshopify.com');
    expect(normalizeShopDomain('uno-shop.myshopify.com')).toBe('uno-shop.myshopify.com');
    expect(() => normalizeShopDomain('169.254.169.254')).toThrow(/myshopify\.com/i);
    expect(() => normalizeShopDomain('evil.com')).toThrow(/myshopify\.com/i);

    expect(normalizeStoreUrl('https://my-store.com/wp-json')).toBe('https://my-store.com');
    expect(() => normalizeStoreUrl('http://127.0.0.1:8080')).toThrow(/private or internal/i);
    expect(() => normalizeStoreUrl('http://postgres.railway.internal')).toThrow(/private or internal/i);
  });

  it('serves isolated sandbox CSP on /api/ai-sandbox-host while keeping strict script-src self on main app', async () => {
    const compiled = compileSandboxedHtml(
      '<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="script-src \'none\'" /><script src="https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js"></script><title>Deck</title></head><body><script>UNO.reportData()</script></body></html>',
      'tok123'
    );
    expect(compiled).toContain('<meta http-equiv="Content-Security-Policy"');
    expect(compiled).not.toContain("script-src 'none'");
    expect(compiled).not.toContain('cdnjs.cloudflare.com');
    expect(compiled).toContain('https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js');
    expect(compiled).toContain('createMemoryStorage');
    expect(compiled).toContain("connect-src 'none'");
    expect(compiled).toContain("form-action 'none'");
    expect(SANDBOX_CSP_POLICY).toContain("default-src 'none'");

    const sandboxRes = await request(app).get('/api/ai-sandbox-host?t=0123456789abcdef01234567');
    expect(sandboxRes.status).toBe(200);
    expect(sandboxRes.headers['content-type']).toMatch(/text\/html/i);
    expect(sandboxRes.headers['cache-control']).toBe('no-store');
    expect(sandboxRes.headers['referrer-policy']).toBe('no-referrer');
    expect(sandboxRes.headers['x-frame-options']).toBe('SAMEORIGIN');
    const sandboxCsp = String(sandboxRes.headers['content-security-policy'] || '');
    expect(sandboxCsp).toContain("script-src 'unsafe-inline' https://cdn.jsdelivr.net");
    expect(sandboxCsp).toContain("connect-src 'none'");
    expect(sandboxCsp).toContain("frame-ancestors 'self'");
    expect(sandboxCsp).not.toContain("'unsafe-eval'");
    expect(sandboxRes.text).toContain('uno:sandbox-ready');
    expect(sandboxRes.text).toContain('uno:sandbox-mount');

    const mainRes = await request(app).get('/privacy');
    const mainCsp = String(mainRes.headers['content-security-policy'] || '');
    expect(mainCsp).toContain("script-src 'self'");
    expect(mainCsp).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(mainCsp).not.toContain("'unsafe-eval'");
  });

  it('rate-limits brute-force admin login, sets security headers, supports scrypt passcodes, and aligns /privacy policy', async () => {
    // Scrypt passcode hash + backwards-compatible SHA-256 verification
    const scryptHash = hashPasscode('my-pass-123');
    expect(scryptHash.startsWith('scrypt:')).toBe(true);
    expect(verifyPasscode('my-pass-123', scryptHash)).toBe(true);
    expect(verifyPasscode('wrong-pass', scryptHash)).toBe(false);
    const legacyHash = hashApiKey('legacy-pass');
    expect(verifyPasscode('legacy-pass', legacyHash)).toBe(true);

    // Fail-closed encryption check in production
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      expect(() => encryptJson({ secret: '1' }, null)).toThrow(/ENCRYPTION_KEY/i);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }

    // Security headers and aligned /privacy disclosure
    const privacyRes = await request(app).get('/privacy');
    expect(privacyRes.status).toBe(200);
    expect(privacyRes.headers['x-content-type-options']).toBe('nosniff');
    expect(privacyRes.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(privacyRes.headers['x-powered-by']).toBeUndefined();
    expect(privacyRes.text).toContain('User-Initiated MCP Integrations');
    expect(privacyRes.text).toContain('Built-In AI Dashboard Studio');
    expect(privacyRes.text).not.toContain('is never transferred to third-party AI/ML services');

    // Rate limiting on /api/auth/login (limit is 10 per 15 min)
    for (let i = 0; i < 10; i++) {
      const attempt = await request(app).post('/api/auth/login').send({ password: 'wrong' });
      expect(attempt.status).toBe(401);
    }
    const throttled = await request(app).post('/api/auth/login').send({ password: 'wrong' });
    expect(throttled.status).toBe(429);
    expect(throttled.headers['retry-after']).toBeDefined();
  });
});
