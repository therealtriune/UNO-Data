import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { AppConfig } from '../src/server/config.js';
import { createApp } from '../src/server/app.js';
import { createDatabase, resolvePgPoolMax, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository, shouldStoreRawMetricsJson } from '../src/server/db/repository.js';
import {
  refreshAutoReportingViews,
  shouldAutoRefreshReportingViews,
} from '../src/server/db/reporting-views.js';
import { SurveyService } from '../src/server/services/survey-service.js';
import { AnomalyAndMmmService } from '../src/server/services/anomaly-service.js';

const testConfig: AppConfig = {
  port: 0,
  appUrl: 'http://localhost:3000',
  databaseUrl: null,
  pgliteDir: 'memory://',
  encryptionKey: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  adminPassword: null,
  allowLegacyAdmin: false,
  allowQueryApiKey: false,
  sessionTtlDays: 7,
  sessionIdleHours: 24,
  enableEmbeddedWorker: false,
  syncAlertWebhookUrl: 'https://hooks.example.com/global-default-only',
  email: {
    resendApiKey: null,
    fromEmail: 'UNO Data <noreply@unomarketing.net>',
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

describe('Multi-tenant security & capacity hardening (P0/P1)', () => {
  let db: Database;
  let repo: Repository;
  let app: ReturnType<typeof createApp>['app'];
  let workspaceBId: string;
  let ownerBCookie: string[];

  beforeAll(async () => {
    db = await createDatabase({ pgliteDir: 'memory://' });
    await runMigrations(db);
    repo = new Repository(db, testConfig.encryptionKey);
    const created = createApp(repo, testConfig);
    app = created.app;

    // Seed an owner in Workspace B
    const userB = await repo.auth.createUser({
      email: 'owner-b@agency-b.com',
      name: 'Agency B Owner',
      password: 'StrongPassword!123',
      emailVerified: true,
    });
    const wsB = await repo.auth.createWorkspace({
      name: 'Agency B Workspace',
      ownerUserId: userB.id,
    });
    workspaceBId = wsB.id;

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'owner-b@agency-b.com', password: 'StrongPassword!123' });
    expect(loginRes.status).toBe(200);
    ownerBCookie = loginRes.headers['set-cookie'];
  });

  afterAll(async () => {
    await db.close();
  });

  it('prevents cross-tenant survey_responses hijack when two workspaces share (client_name, source_platform, response_id)', async () => {
    const surveyService = new SurveyService(repo);

    await surveyService.ingestResponses(
      [
        {
          clientName: 'Shared Brand',
          sourcePlatform: 'fairing',
          responseId: 'resp_001',
          responseDate: '2026-12-20',
          answer: 'TikTok',
          orderRevenue: 250,
          currency: 'USD',
          isNewCustomer: true,
        },
      ],
      'ws_default'
    );

    // Tenant B ingests the exact same (client_name, source_platform, response_id)
    await surveyService.ingestResponses(
      [
        {
          clientName: 'Shared Brand',
          sourcePlatform: 'fairing',
          responseId: 'resp_001',
          responseDate: '2026-12-20',
          answer: 'Podcast',
          orderRevenue: 900,
          currency: 'USD',
          isNewCustomer: true,
        },
      ],
      workspaceBId
    );

    // Re-ingest within Tenant B should still upsert cleanly without creating a 3rd row
    await surveyService.ingestResponses(
      [
        {
          clientName: 'Shared Brand',
          sourcePlatform: 'fairing',
          responseId: 'resp_001',
          responseDate: '2026-12-20',
          answer: 'Podcast',
          orderRevenue: 950,
          currency: 'USD',
          isNewCustomer: true,
        },
      ],
      workspaceBId
    );

    const rawRows = await db.query<{ workspace_id: string; normalized_channel: string; order_revenue: number }>(
      `SELECT workspace_id, normalized_channel, order_revenue
       FROM survey_responses
       WHERE client_name = 'Shared Brand' AND source_platform = 'fairing' AND response_id = 'resp_001'
       ORDER BY workspace_id ASC`
    );
    expect(rawRows.rows).toHaveLength(2);

    const attrDefault = await surveyService.getSurveyAttribution({
      workspaceId: 'ws_default',
      dateFrom: '2026-12-01',
      dateTo: '2026-12-31',
      clients: ['Shared Brand'],
    });
    expect(attrDefault.totalResponses).toBe(1);
    expect(attrDefault.totalSurveyRevenue).toBe(250);
    expect(attrDefault.byChannel[0]?.channel).toMatch(/TikTok/i);

    const attrB = await surveyService.getSurveyAttribution({
      workspaceId: workspaceBId,
      dateFrom: '2026-12-01',
      dateTo: '2026-12-31',
      clients: ['Shared Brand'],
    });
    expect(attrB.totalResponses).toBe(1);
    expect(attrB.totalSurveyRevenue).toBe(950);
    expect(attrB.byChannel[0]?.channel).toMatch(/Podcast/i);
  });

  it('encrypts per-workspace alert webhooks, blocks SSRF URLs, masks secrets, and isolates non-default tenants from global SYNC_ALERT_WEBHOOK_URL', async () => {
    // 1. Before configuring its own webhook, Workspace B MUST NOT inherit global SYNC_ALERT_WEBHOOK_URL
    expect(await repo.resolveAlertWebhookUrl(workspaceBId, testConfig.syncAlertWebhookUrl)).toBeNull();
    // ws_default keeps backwards-compatible fallback to SYNC_ALERT_WEBHOOK_URL
    expect(await repo.resolveAlertWebhookUrl('ws_default', testConfig.syncAlertWebhookUrl)).toBe(
      testConfig.syncAlertWebhookUrl
    );

    const statusBefore = await request(app).get('/api/system/status').set('Cookie', ownerBCookie);
    expect(statusBefore.status).toBe(200);
    expect(statusBefore.body.syncAlertConfigured).toBe(false);

    // Anomaly digest for Workspace B must NOT post to global SYNC_ALERT_WEBHOOK_URL
    const anomalySvc = new AnomalyAndMmmService(repo);
    const digestBefore = await anomalySvc.sendAnomalyDigest(testConfig, {
      workspaceId: workspaceBId,
      force: true,
      asOfDate: '2026-12-20',
    });
    expect(digestBefore.sent).toBe(false);
    expect(digestBefore.reason).toMatch(/not configured/i);

    // 2. Reject HTTP and private/metadata SSRF webhook URLs
    const httpReject = await request(app)
      .patch('/api/workspaces/current')
      .set('Cookie', ownerBCookie)
      .send({ alertWebhookUrl: 'http://hooks.slack.com/services/T0/B0/SECRET' });
    expect(httpReject.status).toBe(400);

    const ssrfReject = await request(app)
      .patch('/api/workspaces/current')
      .set('Cookie', ownerBCookie)
      .send({ alertWebhookUrl: 'https://169.254.169.254/latest/meta-data/' });
    expect(ssrfReject.status).toBe(400);

    // 3. Save valid public HTTPS webhook URL
    const secretWebhook = 'https://hooks.slack.com/services/T12345/B67890/SuperSecretTokenXYZ';
    const saveRes = await request(app)
      .patch('/api/workspaces/current')
      .set('Cookie', ownerBCookie)
      .send({ alertWebhookUrl: secretWebhook });
    expect(saveRes.status).toBe(200);
    expect(saveRes.body.workspace.alertWebhookConfigured).toBe(true);
    expect(saveRes.body.workspace.alertWebhookHint).toBe('hooks.slack.com');
    expect(JSON.stringify(saveRes.body)).not.toContain('SuperSecretTokenXYZ');

    // Stored encrypted at rest (no plaintext secret in DB column)
    const dbRow = await db.query<{ encrypted_alert_webhook_url: string | null; alert_webhook_hint: string | null }>(
      'SELECT encrypted_alert_webhook_url, alert_webhook_hint FROM workspaces WHERE id = $1',
      [workspaceBId]
    );
    expect(dbRow.rows[0]?.encrypted_alert_webhook_url).toBeTruthy();
    expect(dbRow.rows[0]?.encrypted_alert_webhook_url).not.toContain('SuperSecretTokenXYZ');
    expect(dbRow.rows[0]?.alert_webhook_hint).toBe('hooks.slack.com');

    // Audit log must never store the raw webhook URL
    const auditRows = await db.query<{ metadata_json: unknown }>(
      `SELECT metadata_json FROM audit_logs WHERE workspace_id = $1 AND action = 'workspace.updated'`,
      [workspaceBId]
    );
    expect(JSON.stringify(auditRows.rows)).not.toContain('SuperSecretTokenXYZ');

    // Decrypts properly for Workspace B only
    expect(await repo.resolveAlertWebhookUrl(workspaceBId, testConfig.syncAlertWebhookUrl)).toBe(secretWebhook);
    const statusAfter = await request(app).get('/api/system/status').set('Cookie', ownerBCookie);
    expect(statusAfter.status).toBe(200);
    expect(statusAfter.body.syncAlertConfigured).toBe(true);

    // 4. Clearing webhook removes ciphertext and returns to isolated null
    const clearRes = await request(app)
      .patch('/api/workspaces/current')
      .set('Cookie', ownerBCookie)
      .send({ alertWebhookUrl: null });
    expect(clearRes.status).toBe(200);
    expect(clearRes.body.workspace.alertWebhookConfigured).toBe(false);
    expect(clearRes.body.workspace.alertWebhookHint).toBeNull();
    expect(await repo.resolveAlertWebhookUrl(workspaceBId, testConfig.syncAlertWebhookUrl)).toBeNull();
  });

  it('skips metrics_daily scan in refreshAutoReportingViews when LOOKER_READER_ALLOW_CROSS_TENANT is not enabled', async () => {
    expect(shouldAutoRefreshReportingViews({} as NodeJS.ProcessEnv)).toBe(false);
    expect(
      shouldAutoRefreshReportingViews({ LOOKER_READER_ALLOW_CROSS_TENANT: 'true' } as NodeJS.ProcessEnv)
    ).toBe(true);

    let queriesExecuted = 0;
    const spyDb = {
      driver: 'postgres',
      async query() {
        queriesExecuted += 1;
        return { rows: [], rowCount: 0 };
      },
    } as unknown as Database;

    const views = await refreshAutoReportingViews(spyDb, {
      requireCrossTenantEnabled: true,
      env: {} as NodeJS.ProcessEnv,
    });
    expect(views).toEqual([]);
    expect(queriesExecuted).toBe(0);
  });

  it('resolves PG_POOL_MAX with default 20 and clamps to [5, 100]', () => {
    expect(resolvePgPoolMax({} as NodeJS.ProcessEnv)).toBe(20);
    expect(resolvePgPoolMax({ PG_POOL_MAX: '35' } as NodeJS.ProcessEnv)).toBe(35);
    expect(resolvePgPoolMax({ PG_POOL_MAX: '2' } as NodeJS.ProcessEnv)).toBe(5);
    expect(resolvePgPoolMax({ PG_POOL_MAX: '500' } as NodeJS.ProcessEnv)).toBe(100);
    expect(resolvePgPoolMax({ PG_POOL_MAX: 'not-a-number' } as NodeJS.ProcessEnv)).toBe(20);
  });

  it('omits metrics_daily.raw_json by default and persists it only when STORE_RAW_METRICS_JSON=true', async () => {
    expect(shouldStoreRawMetricsJson({} as NodeJS.ProcessEnv)).toBe(false);
    expect(shouldStoreRawMetricsJson({ STORE_RAW_METRICS_JSON: 'true' } as NodeJS.ProcessEnv)).toBe(true);

    const conn = await repo.createConnection({
      workspaceId: 'ws_default',
      connectorId: 'meta_ads',
      name: 'Raw JSON Test Conn',
      authMode: 'token',
      accountId: 'act_raw_test',
      accountName: 'Raw Test',
      credentials: { accessToken: 'tok_test' },
    });

    const sampleRow = {
      source: 'meta_ads' as const,
      connectionId: conn.id,
      accountId: 'act_raw_test',
      accountName: 'Raw Test',
      date: '2026-12-21',
      campaignId: 'cmp_1',
      campaign: 'Campaign 1',
      adgroupId: '',
      adgroupName: '',
      adId: '',
      adName: '',
      channel: 'Paid Social',
      currency: 'USD',
      impressions: 1000,
      clicks: 50,
      spend: 25,
      conversions: 2,
      revenue: 120,
      sessions: 0,
      users: 0,
      pageviews: 0,
      leads: 0,
      raw: { bulkyVendorPayload: 'x'.repeat(200) },
    };

    const prevEnv = process.env.STORE_RAW_METRICS_JSON;
    try {
      delete process.env.STORE_RAW_METRICS_JSON;
      await repo.upsertMetrics([sampleRow]);
      const defaultRow = await db.query<{ raw_json: unknown }>(
        'SELECT raw_json FROM metrics_daily WHERE connection_id = $1 AND date = $2',
        [conn.id, '2026-12-21']
      );
      expect(defaultRow.rows[0]?.raw_json).toBeNull();

      process.env.STORE_RAW_METRICS_JSON = 'true';
      await repo.upsertMetrics([sampleRow]);
      const optInRow = await db.query<{ raw_json: { bulkyVendorPayload?: string } | null }>(
        'SELECT raw_json FROM metrics_daily WHERE connection_id = $1 AND date = $2',
        [conn.id, '2026-12-21']
      );
      expect(optInRow.rows[0]?.raw_json?.bulkyVendorPayload).toHaveLength(200);
    } finally {
      if (prevEnv === undefined) {
        delete process.env.STORE_RAW_METRICS_JSON;
      } else {
        process.env.STORE_RAW_METRICS_JSON = prevEnv;
      }
    }
  });
});
