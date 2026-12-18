import crypto from 'node:crypto';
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

function makePkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

describe('MCP OAuth 2.1 (RFC 9728, RFC 8414, RFC 7591, PKCE S256 & Refresh Rotation)', () => {
  let db: Database;
  let repo: Repository;
  let app: Express;

  const testConfig: AppConfig = {
    port: 0,
    appUrl: 'https://data.unomarketing.net',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'a'.repeat(64),
    adminPassword: 'founder-admin-password',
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
    const ctx = createApp(repo, testConfig);
    app = ctx.app;

    // Seed a connection in ws_default
    const conn = await request(app)
      .post('/api/connections')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({
        connectorId: 'meta_ads',
        name: 'UNO Primary Meta Ads',
        clientName: 'UNO Client',
        authMode: 'demo',
        lookbackDays: 7,
        credentials: { demo: true },
        syncNow: true,
      });
    expect(conn.status).toBe(201);
  });

  afterAll(async () => {
    await db.close();
  });

  it('publishes RFC 9728 & RFC 8414 metadata and sends WWW-Authenticate on unauthenticated /mcp calls', async () => {
    const unauth = await request(app).post('/mcp').send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(unauth.status).toBe(401);
    expect(unauth.headers['www-authenticate']).toContain(
      'resource_metadata="https://data.unomarketing.net/.well-known/oauth-protected-resource"'
    );

    const prm = await request(app).get('/.well-known/oauth-protected-resource');
    expect(prm.status).toBe(200);
    expect(prm.body.resource).toBe('https://data.unomarketing.net/mcp');
    expect(prm.body.authorization_servers).toEqual(['https://data.unomarketing.net']);

    const asMeta = await request(app).get('/.well-known/oauth-authorization-server');
    expect(asMeta.status).toBe(200);
    expect(asMeta.body.issuer).toBe('https://data.unomarketing.net');
    expect(asMeta.body.authorization_endpoint).toBe('https://data.unomarketing.net/oauth/authorize');
    expect(asMeta.body.token_endpoint).toBe('https://data.unomarketing.net/oauth/token');
    expect(asMeta.body.registration_endpoint).toBe('https://data.unomarketing.net/oauth/register');
    expect(asMeta.body.code_challenge_methods_supported).toEqual(['S256']);
  });

  it('completes Dynamic Client Registration, inline sign-in, PKCE S256 token exchange, MCP calls, refresh rotation, and revocation', async () => {
    // 1. Founder claims primary workspace so we have a real user account
    const claimRes = await request(app)
      .post('/api/auth/claim-owner')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({
        name: 'Orlando',
        email: 'founder@unomarketing.net',
        password: 'FounderPassword123!',
        workspaceName: 'UNO Workspace',
      });
    expect(claimRes.status).toBe(201);

    // 2. Dynamic Client Registration (RFC 7591)
    const redirectUri = 'https://claude.ai/api/mcp/auth_callback';
    const dcr = await request(app)
      .post('/oauth/register')
      .send({
        client_name: 'Claude Desktop',
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      });
    expect(dcr.status).toBe(201);
    const clientId = dcr.body.client_id as string;
    expect(clientId).toMatch(/^mcpc_/);

    // 3. Unauthenticated GET /oauth/authorize shows sign-in screen
    const { verifier, challenge } = makePkcePair();
    const state = 'xyz-state-123';
    const authorizeQuery = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      scope: 'mcp:read mcp:write',
      state,
    }).toString();

    const loginScreen = await request(app).get(`/oauth/authorize?${authorizeQuery}`);
    expect(loginScreen.status).toBe(200);
    expect(loginScreen.text).toContain('Sign in to UNO Data');
    expect(loginScreen.text).toContain('Claude Desktop');

    // 4. Sign in via POST /oauth/authorize/login
    const inlineLogin = await request(app)
      .post('/oauth/authorize/login')
      .type('form')
      .send({
        return_to: `/oauth/authorize?${authorizeQuery}`,
        email: 'founder@unomarketing.net',
        password: 'FounderPassword123!',
      });
    expect(inlineLogin.status).toBe(303);
    const userCookie = extractCookie(inlineLogin);
    expect(userCookie).toContain('uno_user_session=');

    // 5. Authenticated GET /oauth/authorize shows Workspace Consent screen
    const consentScreen = await request(app)
      .get(`/oauth/authorize?${authorizeQuery}`)
      .set('Cookie', userCookie);
    expect(consentScreen.status).toBe(200);
    expect(consentScreen.text).toContain('Authorize access');
    expect(consentScreen.text).toContain('UNO Workspace');

    // 6. Approve consent -> 302 redirect to redirect_uri with code & state
    const approveRes = await request(app)
      .post('/oauth/authorize')
      .set('Cookie', userCookie)
      .type('form')
      .send({
        client_id: clientId,
        redirect_uri: redirectUri,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
        workspace_id: 'ws_default',
        scope: 'mcp:read',
        decision: 'approve',
      });
    expect(approveRes.status).toBe(302);
    const redirectLoc = new URL(approveRes.headers.location as string);
    expect(redirectLoc.origin + redirectLoc.pathname).toBe(redirectUri);
    expect(redirectLoc.searchParams.get('state')).toBe(state);
    const authCode = redirectLoc.searchParams.get('code')!;
    expect(authCode).toMatch(/^mcpcode_/);

    // 7. Wrong PKCE code_verifier is rejected (note: code is consumed on attempt, so issue a second code for happy path)
    const wrongPkce = await request(app)
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        client_id: clientId,
        redirect_uri: redirectUri,
        code: authCode,
        code_verifier: 'wrong-verifier-value',
      });
    expect(wrongPkce.status).toBe(400);
    expect(wrongPkce.body.error).toBe('invalid_grant');

    // Issue fresh code & exchange with valid PKCE verifier
    const approveRes2 = await request(app)
      .post('/oauth/authorize')
      .set('Cookie', userCookie)
      .type('form')
      .send({
        client_id: clientId,
        redirect_uri: redirectUri,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
        workspace_id: 'ws_default',
        scope: 'mcp:read',
        decision: 'approve',
      });
    const authCode2 = new URL(approveRes2.headers.location as string).searchParams.get('code')!;

    const tokenRes = await request(app)
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        client_id: clientId,
        redirect_uri: redirectUri,
        code: authCode2,
        code_verifier: verifier,
      });
    expect(tokenRes.status).toBe(200);
    expect(tokenRes.body.token_type).toBe('Bearer');
    expect(tokenRes.body.access_token).toMatch(/^uno_oat_/);
    expect(tokenRes.body.refresh_token).toMatch(/^uno_ort_/);
    const accessToken = tokenRes.body.access_token as string;
    const refreshToken = tokenRes.body.refresh_token as string;

    // 8. Call /mcp using the OAuth Bearer access token
    const mcpList = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_accounts', arguments: {} } });
    expect(mcpList.status).toBe(200);
    expect(mcpList.body.result.structuredContent.connections).toHaveLength(1);
    expect(mcpList.body.result.structuredContent.connections[0].name).toBe('UNO Primary Meta Ads');

    // Read-only OAuth scope blocks write tool (trigger_sync)
    const mcpWriteBlocked = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'trigger_sync', arguments: {} } });
    expect(mcpWriteBlocked.status).toBe(200);
    expect(mcpWriteBlocked.body.error.code).toBe(-32003);

    // 9. Refresh token rotates access + refresh tokens
    const refreshed = await request(app)
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: refreshToken,
      });
    expect(refreshed.status).toBe(200);
    const newAccessToken = refreshed.body.access_token as string;
    expect(newAccessToken).not.toBe(accessToken);

    // Old access token is now invalid; new access token works
    const oldTokenTry = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    expect(oldTokenTry.status).toBe(401);

    const newTokenTry = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${newAccessToken}`)
      .send({ jsonrpc: '2.0', id: 4, method: 'tools/list' });
    expect(newTokenTry.status).toBe(200);

    // 10. Workspace admin sees the authorized app in /api/mcp-oauth/connections and revokes it
    const activeApps = await request(app).get('/api/mcp-oauth/connections').set('Cookie', userCookie);
    expect(activeApps.status).toBe(200);
    expect(activeApps.body.connections).toHaveLength(1);
    expect(activeApps.body.connections[0].clientName).toBe('Claude Desktop');

    const revokeRes = await request(app)
      .delete(`/api/mcp-oauth/connections/${activeApps.body.connections[0].id}`)
      .set('Cookie', userCookie);
    expect(revokeRes.status).toBe(200);

    // Revoked token is rejected immediately
    const afterRevoke = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${newAccessToken}`)
      .send({ jsonrpc: '2.0', id: 5, method: 'tools/list' });
    expect(afterRevoke.status).toBe(401);
  });
});
