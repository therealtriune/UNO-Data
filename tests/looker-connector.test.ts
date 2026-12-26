import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';
import {
  LOOKER_STUDIO_CLIENT_ID,
  refreshTtlDaysForClient,
} from '../src/server/db/mcp-oauth-repository.js';
import { createApp } from '../src/server/app.js';
import type { AppConfig } from '../src/server/config.js';
import { ALL_TIME_START_DATE, DATE_PRESETS, FIELD_CATALOG, resolveDateRange } from '../src/shared/fields.js';
import {
  formulaDependencies,
  LOOKER_CONNECTOR_FIELDS,
  LOOKER_PLATFORM_ALL,
  LOOKER_PLATFORM_ALL_PAID,
} from '../src/shared/looker-fields.js';
import {
  resolveAccountSelection,
  resolveClientSelection,
  resolvePlatformSelection,
} from '../src/server/services/looker-connector-service.js';

function makePkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

const VALID_REDIRECT = 'https://script.google.com/macros/d/1AbCdEfGhIjKlMnOpQrStUvWxYz_123456/usercallback';

describe('Looker Studio Community Connector & Windsor Field Compatibility', () => {
  let db: Database;
  let repo: Repository;
  let app: Express;
  let oauthAccessToken = '';
  let oauthRefreshToken = '';
  let metaConnectionId = '';
  let metaAccountId = '';
  let ga4AccountId = '';

  const testConfig: AppConfig = {
    port: 0,
    appUrl: 'https://data.unomarketing.net',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'b'.repeat(64),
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

    // Seed Meta Ads (paid) + GA4 (analytics) in ws_default
    const meta = await request(app)
      .post('/api/connections')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({
        connectorId: 'meta_ads',
        name: 'Keck Neurology Meta',
        clientName: 'Keck Medicine USC',
        authMode: 'demo',
        lookbackDays: 7,
        credentials: { demo: true },
        syncNow: true,
      });
    expect(meta.status).toBe(201);
    metaConnectionId = String(meta.body.connection.id || '');
    metaAccountId = String(meta.body.connection.accountId || '');

    const ga4 = await request(app)
      .post('/api/connections')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .send({
        connectorId: 'ga4',
        name: 'Keck GA4',
        clientName: 'Keck Medicine USC',
        authMode: 'demo',
        lookbackDays: 7,
        credentials: { demo: true },
        syncNow: true,
      });
    expect(ga4.status).toBe(201);
    ga4AccountId = String(ga4.body.connection.accountId || '');

    // Seed another workspace to verify strict isolation
    await db.query(
      `INSERT INTO workspaces (id, name, slug) VALUES ('ws_other', 'Other Agency', 'other-agency') ON CONFLICT DO NOTHING`
    );
    await db.query(
      `INSERT INTO connections (id, workspace_id, connector_id, name, client_name, auth_mode, status, account_id, account_name, encrypted_credentials)
       VALUES ('conn_other', 'ws_other', 'meta_ads', 'Other Meta', 'Secret Client', 'demo', 'active', 'act_secret', 'Secret Meta Account', '{}')`
    );
    await db.query(
      `INSERT INTO metrics_daily (
        connection_id, source, channel, date, account_id, account_name, campaign_id, campaign,
        adgroup_id, adgroup_name, ad_id, ad_name, currency, spend, impressions, clicks
      ) VALUES ('conn_other', 'meta_ads', 'paid_social', CURRENT_DATE, 'act_secret', 'Secret Meta Account', 'c1', 'Secret Camp', '', '', '', '', 'USD', 999, 9999, 99)`
    );
  });

  afterAll(async () => {
    delete process.env.LOOKER_CONNECTOR_DEPLOYMENT_ID;
    await db.close();
  });

  it('validates the Looker connector field catalog and Windsor-compatible Meta IDs', () => {
    const catalogIds = new Set(FIELD_CATALOG.map((f) => f.id));
    const seen = new Set<string>();
    const nonFormulaIds = new Set<string>();

    for (const f of LOOKER_CONNECTOR_FIELDS) {
      expect(seen.has(f.id), `duplicate field id: ${f.id}`).toBe(false);
      seen.add(f.id);
      if (f.base) {
        expect(catalogIds.has(f.base), `missing base field "${f.base}" for "${f.id}"`).toBe(true);
      }
      if (!f.formula) {
        nonFormulaIds.add(f.id);
      }
    }

    // All formula dependencies must point to fetched (non-formula) fields
    for (const f of LOOKER_CONNECTOR_FIELDS) {
      if (!f.formula) continue;
      for (const dep of formulaDependencies(f.formula)) {
        expect(nonFormulaIds.has(dep), `formula "${f.id}" references invalid/formula field "$${dep}"`).toBe(true);
      }
    }

    // Essential Windsor Meta field IDs for Keck report compatibility
    for (const required of [
      'date',
      'source',
      'datasource',
      'account_id',
      'account_name',
      'campaign',
      'campaign_id',
      'adset_name',
      'adset_id',
      'ad_name',
      'ad_id',
      'spend',
      'totalcost',
      'impressions',
      'reach',
      'frequency',
      'clicks',
      'unique_clicks',
      'link_clicks',
      'actions_link_click',
      'outbound_clicks_outbound_click',
      'ctr',
      'unique_ctr',
      'cpc',
      'cost_per_unique_click',
      'cpm',
      'cpp',
      'actions_landing_page_view',
      'cost_per_action_type_landing_page_view',
      'actions_lead',
      'cost_per_action_type_lead',
      'actions_post_engagement',
      'actions_post_reaction',
      'actions_comment',
      'actions_post',
      'actions_onsite_conversion_post_save',
      'actions_like',
      'actions_video_view',
      'video_thruplay_watched_actions_video_view',
      'video_p25_watched_actions_video_view',
      'video_p50_watched_actions_video_view',
      'video_p75_watched_actions_video_view',
      'video_p100_watched_actions_video_view',
      'cost_per_thruplay_video_view',
      'outbound_clicks_ctr_outbound_click',
      'cost_per_outbound_click_outbound_click',
      'cost_per_action_type_link_click',
    ]) {
      expect(seen.has(required), `missing Windsor field "${required}"`).toBe(true);
    }
  });

  it('supports last_12m, last_year, and all_time date presets', () => {
    expect(DATE_PRESETS.some((p) => p.id === 'all_time' && p.label === 'All time')).toBe(true);
    const now = new Date('2026-12-18T12:00:00Z');
    expect(resolveDateRange('all_time', undefined, undefined, now)).toEqual({
      dateFrom: ALL_TIME_START_DATE,
      dateTo: '2026-12-18',
    });
    expect(resolveDateRange('last_year', undefined, undefined, now)).toEqual({
      dateFrom: '2025-01-01',
      dateTo: '2025-12-31',
    });
    expect(resolveDateRange('last_12m', undefined, undefined, now)).toEqual({
      dateFrom: '2025-12-19',
      dateTo: '2026-12-18',
    });
  });

  it('expands platform blending selections and decodes URL-encoded account/client values', () => {
    const paid = resolvePlatformSelection([LOOKER_PLATFORM_ALL_PAID]);
    expect(paid).toBeDefined();
    expect(paid).toContain('meta_ads');
    expect(paid).toContain('google_ads');
    expect(paid).not.toContain('ga4');

    expect(resolvePlatformSelection([LOOKER_PLATFORM_ALL])).toBeUndefined();
    expect(resolvePlatformSelection(['meta_ads', 'linkedin_ads'])).toEqual(['meta_ads', 'linkedin_ads']);
    expect(resolveAccountSelection(['meta_ads:act%20123'])).toEqual(['act 123']);
    expect(resolveClientSelection(['Keck%20Medicine%20USC', '__all__'])).toEqual(['Keck Medicine USC']);
  });

  it('provisions built-in Looker client, validates redirect URIs, forces read-only scope, and preserves grace token on rotation', async () => {
    const client = await repo.mcpOAuth.getClient(LOOKER_STUDIO_CLIENT_ID);
    expect(client).not.toBeNull();
    expect(client?.tokenEndpointAuthMethod).toBe('none');
    expect(repo.mcpOAuth.isRedirectUriAllowed(client!, VALID_REDIRECT)).toBe(true);
    expect(repo.mcpOAuth.isRedirectUriAllowed(client!, 'https://evil.example/usercallback')).toBe(false);
    expect(repo.mcpOAuth.isRedirectUriAllowed(client!, 'http://script.google.com/macros/d/1234567890123/usercallback')).toBe(false);
    expect(refreshTtlDaysForClient(LOOKER_STUDIO_CLIENT_ID)).toBe(365);

    const pkce = makePkcePair();

    // Consent screen uses Looker copy and hides write option
    const consent = await request(app)
      .get('/oauth/authorize')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .query({
        client_id: LOOKER_STUDIO_CLIENT_ID,
        redirect_uri: VALID_REDIRECT,
        response_type: 'code',
        code_challenge: pkce.challenge,
        code_challenge_method: 'S256',
        state: 'st123',
        scope: 'mcp:read mcp:write',
      });
    expect(consent.status).toBe(200);
    expect(String(consent.headers['content-security-policy'] || '')).toContain('form-action');
    expect(String(consent.headers['content-security-policy'] || '')).toContain('https://script.google.com');
    expect(consent.text).toContain('Looker Studio is asking to read your marketing data');
    expect(consent.text).not.toContain('Read &amp; Write');

    // Attempt to escalate scope to mcp:write on POST — server must force mcp:read
    const approve = await request(app)
      .post('/oauth/authorize')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`)
      .type('form')
      .send({
        client_id: LOOKER_STUDIO_CLIENT_ID,
        redirect_uri: VALID_REDIRECT,
        code_challenge: pkce.challenge,
        code_challenge_method: 'S256',
        state: 'st123',
        workspace_id: 'ws_default',
        scope: 'mcp:read mcp:write',
        decision: 'approve',
      });
    expect(approve.status).toBe(302);
    const redirected = new URL(approve.headers.location);
    expect(redirected.origin + redirected.pathname).toBe(VALID_REDIRECT);
    const code = redirected.searchParams.get('code');
    expect(code).toBeTruthy();

    const tokenRes = await request(app)
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        client_id: LOOKER_STUDIO_CLIENT_ID,
        code,
        redirect_uri: VALID_REDIRECT,
        code_verifier: pkce.verifier,
      });
    expect(tokenRes.status).toBe(200);
    expect(tokenRes.body.scope).toBe('mcp:read');
    expect(String(tokenRes.body.access_token)).toMatch(/^uno_oat_/);

    oauthAccessToken = tokenRes.body.access_token;
    oauthRefreshToken = tokenRes.body.refresh_token;

    // Refresh TTL should be ~365 days
    const row = await db.query<{ days: number }>(
      `SELECT EXTRACT(EPOCH FROM (refresh_expires_at - NOW())) / 86400 AS days
       FROM mcp_oauth_tokens WHERE client_id = $1 LIMIT 1`,
      [LOOKER_STUDIO_CLIENT_ID]
    );
    expect(Number(row.rows[0]?.days)).toBeGreaterThan(360);

    // Rotate access token; Looker Studio refresh token remains reusable for concurrent/retry refreshes
    const originalRefreshToken = oauthRefreshToken;
    const rotated = await request(app)
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'refresh_token',
        client_id: LOOKER_STUDIO_CLIENT_ID,
        refresh_token: originalRefreshToken,
      });
    expect(rotated.status).toBe(200);
    expect(rotated.body.scope).toBe('mcp:read');
    expect(rotated.body.expires_in).toBe(86400);
    expect(rotated.body.refresh_token).toBe(originalRefreshToken);
    const prevAccessToken = oauthAccessToken;
    oauthAccessToken = rotated.body.access_token;
    oauthRefreshToken = rotated.body.refresh_token;

    const graceCheck = await request(app)
      .get('/api/v1/connector/schema')
      .set('Authorization', `Bearer ${prevAccessToken}`);
    expect(graceCheck.status).toBe(200);

    // A second concurrent chart using the same refresh token also succeeds instead of wiping auth
    const concurrentRefresh = await request(app)
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'refresh_token',
        client_id: LOOKER_STUDIO_CLIENT_ID,
        refresh_token: originalRefreshToken,
      });
    expect(concurrentRefresh.status).toBe(200);
    oauthAccessToken = concurrentRefresh.body.access_token;
  });

  it('accepts OAuth token on /api/v1/all and /api/v1/connector/* with workspace isolation and platform blending', async () => {
    const allRes = await request(app)
      .get('/api/v1/all')
      .set('Authorization', `Bearer ${oauthAccessToken}`);
    expect(allRes.status).toBe(200);
    expect(Array.isArray(allRes.body.data)).toBe(true);

    const optRes = await request(app)
      .get('/api/v1/connector/options')
      .set('Authorization', `Bearer ${oauthAccessToken}`);
    expect(optRes.status).toBe(200);
    expect(optRes.body.clients).toContain('Keck Medicine USC');
    expect(optRes.body.clients).not.toContain('Secret Client');
    expect(optRes.body.accounts.some((a: { accountId: string }) => a.accountId === 'act_secret')).toBe(false);
    expect(optRes.body.platforms.some((p: { id: string; paid: boolean }) => p.id === 'meta_ads' && p.paid)).toBe(true);
    expect(optRes.body.platforms.some((p: { id: string; paid: boolean }) => p.id === 'ga4' && !p.paid)).toBe(true);

    // POST /connector/data with __paid__ returns Meta Ads rows and excludes GA4
    const paidRes = await request(app)
      .post('/api/v1/connector/data')
      .set('Authorization', `Bearer ${oauthAccessToken}`)
      .send({
        fields: ['date', 'platform', 'source', 'adset_name', 'spend', 'impressions', 'clicks', 'actions_lead'],
        platforms: [LOOKER_PLATFORM_ALL_PAID],
        clients: [encodeURIComponent('Keck Medicine USC')],
      });
    expect(paidRes.status).toBe(200);
    expect(paidRes.body.rows.length).toBeGreaterThan(0);
    for (const r of paidRes.body.rows as Array<Array<string | number>>) {
      expect(String(r[0])).toMatch(/^\d{8}$/);
      expect(r[2]).toBe('meta_ads');
    }

    // Multiple platforms blended together in one call
    const blendedRes = await request(app)
      .post('/api/v1/connector/data')
      .set('Authorization', `Bearer ${oauthAccessToken}`)
      .send({
        fields: ['source', 'spend', 'sessions'],
        platforms: ['meta_ads', 'ga4'],
        accounts: [`meta_ads:${encodeURIComponent(metaAccountId)}`, `ga4:${encodeURIComponent(ga4AccountId)}`],
      });
    expect(blendedRes.status).toBe(200);
    const sources = new Set((blendedRes.body.rows as Array<Array<string | number>>).map((r) => r[0]));
    expect(sources.has('meta_ads') || sources.has('ga4')).toBe(true);
    expect(sources.has('act_secret')).toBe(false);

    // Invalid token rejected cleanly
    const badRes = await request(app)
      .get('/api/v1/connector/options')
      .set('Authorization', 'Bearer uno_oat_invalidtoken');
    expect(badRes.status).toBe(401);
  });

  it('exposes deployment ID status via /api/destinations/looker-studio/connector', async () => {
    delete process.env.LOOKER_CONNECTOR_DEPLOYMENT_ID;
    const unset = await request(app)
      .get('/api/destinations/looker-studio/connector')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`);
    expect(unset.status).toBe(200);
    expect(unset.body.configured).toBe(false);
    expect(unset.body.connectUrl).toBeNull();

    process.env.LOOKER_CONNECTOR_DEPLOYMENT_ID = 'AKfycbx1234567890abcdef';
    const set = await request(app)
      .get('/api/destinations/looker-studio/connector')
      .set('Authorization', `Bearer ${testConfig.adminPassword}`);
    expect(set.status).toBe(200);
    expect(set.body.configured).toBe(true);
    expect(set.body.connectUrl).toBe(
      'https://lookerstudio.google.com/datasources/create?connectorId=AKfycbx1234567890abcdef'
    );

    const pubStatus = await request(app).get('/api/public/looker-studio');
    expect(pubStatus.status).toBe(200);
    expect(pubStatus.body.configured).toBe(true);
    expect(pubStatus.body.connectUrl).toBe(
      'https://lookerstudio.google.com/datasources/create?connectorId=AKfycbx1234567890abcdef'
    );

    const infoPage = await request(app).get('/looker-studio');
    expect(infoPage.status).toBe(200);
    expect(infoPage.text).toContain('UNO Data for Looker Studio');
    expect(infoPage.text).toContain('/privacy');
    expect(infoPage.text).toContain('/terms');
    expect(infoPage.text).toContain('id="support"');
    expect(infoPage.text).toContain('invite-only');
    expect(infoPage.text).not.toMatch(/PostgreSQL|Railway|Windsor|Supermetrics|AES-256|\/mcp/i);
  });

  it('supports day, day_of_week, week_day, day_of_month, age, and gender dimensions in schema and data queries', async () => {
    // Seed age_gender and device breakdown rows for ws_default (Meta) and ws_other (isolated)
    await repo.db.query(
      `INSERT INTO metrics_breakdowns (
        connection_id, source, account_id, account_name, date, breakdown_type,
        dimension_1, dimension_2, campaign_id, campaign, currency,
        spend, impressions, reach, clicks, conversions, revenue, leads
      ) VALUES
        ($1, 'meta_ads', $2, 'Keck Neurology Meta', '2026-12-21', 'age_gender', '25-34', 'female', 'c_demo', 'Neurology Campaign', 'USD', 120, 4000, 3200, 80, 4, 600, 3),
        ($1, 'meta_ads', $2, 'Keck Neurology Meta', '2026-12-21', 'age_gender', '25-34', 'male',   'c_demo', 'Neurology Campaign', 'USD', 80,  2500, 2100, 50, 2, 300, 1),
        ($1, 'meta_ads', $2, 'Keck Neurology Meta', '2026-12-21', 'device', 'mobile_app', '', 'c_demo', 'Neurology Campaign', 'USD', 140, 4500, 3600, 95, 5, 700, 3),
        ($1, 'meta_ads', $2, 'Keck Neurology Meta', '2026-12-21', 'device', 'desktop',    '', 'c_demo', 'Neurology Campaign', 'USD', 60,  2000, 1700, 35, 1, 200, 1),
        ('conn_other', 'meta_ads', 'act_secret', 'Secret Meta Account', '2026-12-21', 'age_gender', '35-44', 'female', 'c_secret', 'Secret Camp', 'USD', 999, 9999, 9999, 99, 9, 9999, 9),
        ('conn_other', 'meta_ads', 'act_secret', 'Secret Meta Account', '2026-12-21', 'device', 'tablet', '', 'c_secret', 'Secret Camp', 'USD', 500, 5000, 5000, 50, 5, 5000, 5)
      ON CONFLICT DO NOTHING`,
      [metaConnectionId, metaAccountId || 'act_keck_demo']
    );

    const schemaRes = await request(app)
      .get('/api/v1/connector/schema')
      .set('Authorization', `Bearer ${oauthAccessToken}`);
    expect(schemaRes.status).toBe(200);
    const byId = new Map(
      (schemaRes.body.fields as Array<{ id: string; group: string; type: string; conceptType: string }>).map((f) => [f.id, f])
    );
    expect(byId.get('day')).toMatchObject({ group: 'Time', type: 'YEAR_MONTH_DAY', conceptType: 'DIMENSION' });
    expect(byId.get('day_of_week')).toMatchObject({ group: 'Time', type: 'DAY_OF_WEEK', conceptType: 'DIMENSION' });
    expect(byId.get('week_day')).toMatchObject({ group: 'Time', type: 'TEXT', conceptType: 'DIMENSION' });
    expect(byId.get('day_of_month')).toMatchObject({ group: 'Time', type: 'TEXT', conceptType: 'DIMENSION' });
    expect(byId.get('age')).toMatchObject({ group: 'Demographics', type: 'TEXT', conceptType: 'DIMENSION' });
    expect(byId.get('gender')).toMatchObject({ group: 'Demographics', type: 'TEXT', conceptType: 'DIMENSION' });
    expect(byId.get('device')).toMatchObject({ group: 'Breakdowns', type: 'TEXT', conceptType: 'DIMENSION' });

    // Day/weekday transforms on regular metrics_daily query
    const timeRes = await request(app)
      .post('/api/v1/connector/data')
      .set('Authorization', `Bearer ${oauthAccessToken}`)
      .send({
        fields: ['day', 'day_of_week', 'week_day', 'day_of_month', 'spend'],
        platforms: ['meta_ads'],
      });
    expect(timeRes.status).toBe(200);
    expect(timeRes.body.rows.length).toBeGreaterThan(0);
    for (const r of timeRes.body.rows as Array<Array<string | number>>) {
      expect(String(r[0])).toMatch(/^\d{8}$/);
      expect(String(r[1])).toMatch(/^[0-6]$/);
      expect(String(r[2])).toMatch(/^[0-6] (Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)$/);
      expect(String(r[3])).toMatch(/^(0[1-9]|[12]\d|3[01])$/);
    }

    // 2026-12-21 is a Monday (day_of_week = "1", week_day = "1 Monday", day_of_month = "21")
    const demoRes = await request(app)
      .post('/api/v1/connector/data')
      .set('Authorization', `Bearer ${oauthAccessToken}`)
      .send({
        fields: ['day', 'day_of_week', 'week_day', 'day_of_month', 'age', 'gender', 'spend', 'impressions', 'clicks'],
        platforms: ['meta_ads'],
        date_from: '2026-12-21',
        date_to: '2026-12-21',
      });
    expect(demoRes.status).toBe(200);
    expect(demoRes.body.rows).toEqual([
      ['20261221', '1', '1 Monday', '21', '25-34', 'female', 120, 4000, 80],
      ['20261221', '1', '1 Monday', '21', '25-34', 'male', 80, 2500, 50],
    ]);

    // Single demographic dimension (age only) aggregates across genders
    const ageOnlyRes = await request(app)
      .post('/api/v1/connector/data')
      .set('Authorization', `Bearer ${oauthAccessToken}`)
      .send({
        fields: ['age', 'spend', 'impressions'],
        platforms: ['meta_ads'],
        date_from: '2026-12-21',
        date_to: '2026-12-21',
      });
    expect(ageOnlyRes.status).toBe(200);
    expect(ageOnlyRes.body.rows).toEqual([['25-34', 200, 6500]]);

    // Device breakdown query returns Meta device rows isolated to ws_default
    const deviceRes = await request(app)
      .post('/api/v1/connector/data')
      .set('Authorization', `Bearer ${oauthAccessToken}`)
      .send({
        fields: ['day', 'device', 'spend', 'impressions', 'clicks'],
        platforms: ['meta_ads'],
        date_from: '2026-12-21',
        date_to: '2026-12-21',
      });
    expect(deviceRes.status).toBe(200);
    expect(deviceRes.body.rows).toEqual([
      ['20261221', 'mobile_app', 140, 4500, 95],
      ['20261221', 'desktop', 60, 2000, 35],
    ]);

    // Mixed breakdown query keeps device and age cleanly separated instead of colliding on dimension_1
    const mixedRes = await request(app)
      .post('/api/v1/connector/data')
      .set('Authorization', `Bearer ${oauthAccessToken}`)
      .send({
        fields: ['device', 'age', 'spend'],
        platforms: ['meta_ads'],
        date_from: '2026-12-21',
        date_to: '2026-12-21',
      });
    expect(mixedRes.status).toBe(200);
    expect(mixedRes.body.rows).toEqual([
      ['', '25-34', 200],
      ['mobile_app', '', 140],
      ['desktop', '', 60],
    ]);

    // 100% parity with FIELD_CATALOG (every dimension, base metric, and derived metric)
    const lookerIds = new Set(LOOKER_CONNECTOR_FIELDS.map((f) => f.id));
    const missingFromLooker = FIELD_CATALOG.filter((f) => !lookerIds.has(f.id)).map((f) => f.id);
    expect(missingFromLooker, `missing FIELD_CATALOG ids in LOOKER_CONNECTOR_FIELDS: ${missingFromLooker.join(', ')}`).toEqual([]);

    // Geo, placement, search_term, content, thumbnail_url, and position_sum
    await repo.db.query(
      `INSERT INTO metrics_breakdowns (
        connection_id, source, account_id, account_name, date, breakdown_type,
        dimension_1, dimension_2, thumbnail_url, campaign_id, campaign, currency,
        spend, impressions, reach, clicks, conversions, revenue, leads, position_sum
      ) VALUES
        ($1, 'meta_ads', $2, 'Keck Neurology Meta', '2026-12-21', 'geo', 'US', 'California', '', 'c_demo', 'Neurology Campaign', 'USD', 200, 6500, 5000, 130, 6, 900, 4, 0),
        ($1, 'meta_ads', $2, 'Keck Neurology Meta', '2026-12-21', 'placement', 'instagram', 'instagram_reels', '', 'c_demo', 'Neurology Campaign', 'USD', 110, 3800, 3000, 75, 4, 550, 2, 0),
        ($1, 'meta_ads', $2, 'Keck Neurology Meta', '2026-12-21', 'search_term', 'neurology clinic', 'EXACT', '', 'c_demo', 'Neurology Campaign', 'USD', 45, 900, 0, 30, 2, 400, 1, 2250),
        ($1, 'meta_ads', $2, 'Keck Neurology Meta', '2026-12-21', 'content', 'Patient Story Reel', 'https://example.com/reel/1', 'https://example.com/thumb/1.jpg', 'c_demo', 'Neurology Campaign', 'USD', 0, 1200, 950, 40, 0, 0, 0, 0)
      ON CONFLICT DO NOTHING`,
      [metaConnectionId, metaAccountId || 'act_keck_demo']
    );

    const geoRes = await request(app)
      .post('/api/v1/connector/data')
      .set('Authorization', `Bearer ${oauthAccessToken}`)
      .send({
        fields: ['country', 'region', 'spend', 'impressions'],
        platforms: ['meta_ads'],
        date_from: '2026-12-21',
        date_to: '2026-12-21',
      });
    expect(geoRes.status).toBe(200);
    expect(geoRes.body.rows).toEqual([['US', 'California', 200, 6500]]);

    const placementRes = await request(app)
      .post('/api/v1/connector/data')
      .set('Authorization', `Bearer ${oauthAccessToken}`)
      .send({
        fields: ['publisher_platform', 'platform_position', 'spend'],
        platforms: ['meta_ads'],
        date_from: '2026-12-21',
        date_to: '2026-12-21',
      });
    expect(placementRes.status).toBe(200);
    expect(placementRes.body.rows).toEqual([['instagram', 'instagram_reels', 110]]);

    const contentRes = await request(app)
      .post('/api/v1/connector/data')
      .set('Authorization', `Bearer ${oauthAccessToken}`)
      .send({
        fields: ['content_title', 'content_url', 'thumbnail_url', 'impressions'],
        platforms: ['meta_ads'],
        date_from: '2026-12-21',
        date_to: '2026-12-21',
      });
    expect(contentRes.status).toBe(200);
    expect(contentRes.body.rows).toEqual([
      ['Patient Story Reel', 'https://example.com/reel/1', 'https://example.com/thumb/1.jpg', 1200],
    ]);

    const posRes = await request(app)
      .post('/api/v1/connector/data')
      .set('Authorization', `Bearer ${oauthAccessToken}`)
      .send({
        fields: ['search_term', 'match_type', 'position_sum', 'impressions'],
        platforms: ['meta_ads'],
        date_from: '2026-12-21',
        date_to: '2026-12-21',
      });
    expect(posRes.status).toBe(200);
    expect(posRes.body.rows).toEqual([['neurology clinic', 'EXACT', 2250, 900]]);

    // Ensure schema JSON stays well below Apps Script CacheService's 100 KB limit
    expect(JSON.stringify(LOOKER_CONNECTOR_FIELDS).length).toBeLessThan(90_000);
  });
});
