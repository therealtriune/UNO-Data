import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONNECTOR_LIST } from '../src/shared/connectors.js';
import { getConnectorAdapter } from '../src/server/connectors/registry.js';
import {
  clearSfmcTokenCacheForTests,
  normalizeSfmcBaseUrl,
  sfmcConnector,
} from '../src/server/connectors/sfmc.js';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository, type StoredConnection } from '../src/server/db/repository.js';
import { QueryService } from '../src/server/services/query-service.js';
import type { AppConfig } from '../src/server/config.js';

const testConfig: AppConfig = {
  port: 0,
  appUrl: 'https://data.unomarketing.net',
  databaseUrl: null,
  pgliteDir: 'memory://',
  encryptionKey: 'b'.repeat(64),
  piiHashKey: 'test-pii-hash-sfmc',
  retention: { expiredAuthDays: 30, waitlistDays: 365 },
  adminPassword: null,
  superAdminEmail: 'owner@unomarketing.net',
  enableEmbeddedWorker: false,
  syncAlertWebhookUrl: null,
  webauthn: { rpId: 'data.unomarketing.net', rpName: 'UNO Data', origin: 'https://data.unomarketing.net' },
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

function makeConnection(overrides: Partial<StoredConnection> = {}): StoredConnection {
  return {
    id: 'conn_sfmc_test',
    workspaceId: 'ws_default',
    connectorId: 'sfmc',
    name: 'Keck SFMC BU',
    authMode: 'token',
    status: 'connected',
    oauthGrantId: null,
    accountId: '514001234',
    accountName: 'Keck Medicine SFMC',
    clientName: 'Keck Medicine of USC',
    includeBreakdowns: false,
    tokenExpiresAt: null,
    consecutiveFailures: 0,
    nextRetryAt: null,
    currency: 'USD',
    lookbackDays: 30,
    lastSyncedAt: null,
    lastError: null,
    rowCount: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    credentials: {
      authBaseUrl: 'https://mc12345.auth.marketingcloudapis.com',
      clientId: 'sfmc_client_id_abc',
      clientSecret: 'sfmc_secret_should_never_leak',
      businessUnitMid: '514001234',
    },
    ...overrides,
  };
}

describe('Salesforce Marketing Cloud (SFMC) Connector', () => {
  const originalFetch = globalThis.fetch;
  let db: Database;
  let repo: Repository;

  beforeAll(async () => {
    db = await createDatabase({ pgliteDir: 'memory://' });
    await runMigrations(db);
    repo = new Repository(db, testConfig.encryptionKey);
  });

  afterAll(async () => {
    await db.close();
  });

  beforeEach(() => {
    clearSfmcTokenCacheForTests();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('is registered in CONNECTOR_LIST and CONNECTOR_REGISTRY', () => {
    const def = CONNECTOR_LIST.find((c) => c.id === 'sfmc');
    expect(def).toBeDefined();
    expect(def?.supportsOAuth).toBe(false);
    expect(def?.supportsToken).toBe(true);
    expect(getConnectorAdapter('sfmc')).toBe(sfmcConnector);
  });

  it('enforces strict HTTPS *.marketingcloudapis.com URL validation (SSRF guard)', () => {
    expect(normalizeSfmcBaseUrl('mc563xyz.rest.marketingcloudapis.com/', 'REST Base URI')).toBe(
      'https://mc563xyz.rest.marketingcloudapis.com'
    );
    expect(normalizeSfmcBaseUrl('https://MC563XYZ.auth.marketingcloudapis.com', 'Auth Base URI')).toBe(
      'https://mc563xyz.auth.marketingcloudapis.com'
    );

    expect(() => normalizeSfmcBaseUrl('http://mc563.auth.marketingcloudapis.com', 'Auth Base URI')).toThrow(/HTTPS/i);
    expect(() => normalizeSfmcBaseUrl('https://evil.example.com', 'Auth Base URI')).toThrow(/not allowed/i);
    expect(() => normalizeSfmcBaseUrl('https://169.254.169.254', 'Auth Base URI')).toThrow(/not allowed/i);
    expect(() => normalizeSfmcBaseUrl('https://user:pass@mc563.auth.marketingcloudapis.com', 'Auth Base URI')).toThrow(
      /credentials/i
    );
    expect(() => normalizeSfmcBaseUrl('https://mc563.auth.marketingcloudapis.com:8443', 'Auth Base URI')).toThrow(
      /port/i
    );
    expect(() => normalizeSfmcBaseUrl('https://mc563.auth.marketingcloudapis.com?foo=bar', 'Auth Base URI')).toThrow(
      /query/i
    );
  });

  it('caches S2S tokens, forwards account_id MID, and redacts secrets on failure', async () => {
    let tokenCalls = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/v2/token')) {
        tokenCalls += 1;
        const parsed = JSON.parse(String(init?.body || '{}'));
        expect(parsed.grant_type).toBe('client_credentials');
        expect(parsed.account_id).toBe('514001234');
        return new Response(
          JSON.stringify({
            access_token: 'tok_sfmc_123456',
            expires_in: 1080,
            token_type: 'Bearer',
            rest_instance_url: 'mc12345.rest.marketingcloudapis.com/',
            soap_instance_url: 'https://mc12345.soap.marketingcloudapis.com/',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/platform/v1/tokenContext')) {
        return new Response(
          JSON.stringify({
            enterpriseId: 514000000,
            organization: { id: 514001234, name: 'Keck Medicine Marketing' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const conn = makeConnection();
    const first = await sfmcConnector.discoverAccounts!({ connection: conn, config: testConfig });
    const second = await sfmcConnector.discoverAccounts!({ connection: conn, config: testConfig });
    expect(tokenCalls).toBe(1);
    expect(first).toEqual([{ id: '514001234', name: 'Keck Medicine Marketing', extra: 'Enterprise 514000000' }]);
    expect(second).toEqual(first);

    // Verify secret redaction on auth error
    clearSfmcTokenCacheForTests();
    globalThis.fetch = vi.fn(async () => {
      return new Response('invalid_client for secret sfmc_secret_should_never_leak', { status: 401 });
    }) as typeof fetch;

    await expect(sfmcConnector.discoverAccounts!({ connection: conn, config: testConfig })).rejects.toThrow(
      /\[redacted\]/
    );
  });

  it('paginates SOAP Email Send rollups and strips all non-allowlisted PII columns from SMS DE rows', async () => {
    const soapRequests: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/v2/token')) {
        return new Response(
          JSON.stringify({
            access_token: 'tok_live_abc&def',
            expires_in: 1080,
            rest_instance_url: 'https://mc12345.rest.marketingcloudapis.com',
            soap_instance_url: 'https://mc12345.soap.marketingcloudapis.com',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/Service.asmx')) {
        const body = String(init?.body || '');
        soapRequests.push(body);
        expect(body).toContain('tok_live_abc&amp;def');
        if (soapRequests.length === 1) {
          return new Response(
            `<?xml version="1.0" encoding="utf-8"?>
            <soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
              <soap:Body>
                <RetrieveResponseMsg xmlns="http://exacttarget.com/wsdl/partnerAPI">
                  <OverallStatus>MoreDataAvailable</OverallStatus>
                  <RequestID>req-page-2</RequestID>
                  <Results>
                    <ID>1001</ID>
                    <EmailName>Neuro Awareness &amp; Care</EmailName>
                    <Subject>Meet Our Specialists</Subject>
                    <SentDate>2026-12-10T09:15:00</SentDate>
                    <Status>Complete</Status>
                    <NumberSent>5000</NumberSent>
                    <NumberDelivered>4880</NumberDelivered>
                    <UniqueOpens>1920</UniqueOpens>
                    <UniqueClicks>310</UniqueClicks>
                    <HardBounces>45</HardBounces>
                    <SoftBounces>75</SoftBounces>
                    <OtherBounces>0</OtherBounces>
                    <Unsubscribes>12</Unsubscribes>
                    <Duplicates>20</Duplicates>
                    <InvalidAddresses>5</InvalidAddresses>
                    <ForwardedEmails>18</ForwardedEmails>
                  </Results>
                  <Results>
                    <ID>999</ID>
                    <EmailName>Out of Range Send</EmailName>
                    <SentDate>2026-11-01T08:00:00</SentDate>
                    <NumberSent>900</NumberSent>
                    <UniqueOpens>300</UniqueOpens>
                    <UniqueClicks>40</UniqueClicks>
                  </Results>
                </RetrieveResponseMsg>
              </soap:Body>
            </soap:Envelope>`,
            { status: 200, headers: { 'Content-Type': 'text/xml' } }
          );
        }
        expect(body).toContain('<ContinueRequest>req-page-2</ContinueRequest>');
        return new Response(
          `<?xml version="1.0" encoding="utf-8"?>
          <soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
            <soap:Body>
              <RetrieveResponseMsg xmlns="http://exacttarget.com/wsdl/partnerAPI">
                <OverallStatus>OK</OverallStatus>
                <Results>
                  <ID>1002</ID>
                  <EmailName>Oncology Newsletter</EmailName>
                  <Subject>December Highlights</Subject>
                  <SentDate>2026-12-12T10:00:00</SentDate>
                  <Status>Complete</Status>
                  <NumberSent>2400</NumberSent>
                  <NumberDelivered>2360</NumberDelivered>
                  <UniqueOpens>980</UniqueOpens>
                  <UniqueClicks>145</UniqueClicks>
                  <HardBounces>15</HardBounces>
                  <SoftBounces>25</SoftBounces>
                  <Unsubscribes>4</Unsubscribes>
                </Results>
              </RetrieveResponseMsg>
            </soap:Body>
          </soap:Envelope>`,
          { status: 200, headers: { 'Content-Type': 'text/xml' } }
        );
      }
      if (url.includes('/data/v1/customobjectdata/key/UNO_SMS_Daily_Aggregate/rowset')) {
        return new Response(
          JSON.stringify({
            count: 2,
            page: 1,
            pageSize: 200,
            items: [
              {
                keys: { report_date: '2026-12-11', campaign_id: 'sms_neuro_1' },
                values: {
                  campaign_name: 'Neuro Clinic Reminder SMS',
                  messages_sent: '1200',
                  delivered: '1175',
                  unique_clicks: '96',
                  opt_outs: '8',
                  failed: '25',
                  // Sensitive columns that MUST be dropped completely
                  mobile_number: '+13105550199',
                  email_address: 'patient@example.com',
                  subscriber_key: 'SUB_999888',
                  contact_name: 'Jane Doe',
                },
              },
              {
                keys: { report_date: '2026-12-11', campaign_id: 'sms_neuro_1' },
                values: {
                  campaign_name: 'Neuro Clinic Reminder SMS',
                  messages_sent: '300',
                  delivered: '295',
                  unique_clicks: '24',
                  opt_outs: '2',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Unexpected URL', { status: 500 });
    }) as typeof fetch;

    const conn = makeConnection({
      credentials: {
        authBaseUrl: 'https://mc12345.auth.marketingcloudapis.com',
        clientId: 'sfmc_client_id_abc',
        clientSecret: 'sfmc_secret_should_never_leak',
        businessUnitMid: '514001234',
        smsDataExtensionKey: 'UNO_SMS_Daily_Aggregate',
      },
    });

    const result = await sfmcConnector.fetchMetrics({
      connection: conn,
      config: testConfig,
      dateFrom: '2026-12-01',
      dateTo: '2026-12-30',
    });

    expect(soapRequests).toHaveLength(2);
    expect(result.rows).toHaveLength(3);

    const email1 = result.rows.find((r) => r.campaignId === '1001')!;
    expect(email1.channel).toBe('Email Marketing');
    expect(email1.campaign).toBe('Neuro Awareness & Care');
    expect(email1.sends).toBe(5000);
    expect(email1.opens).toBe(1920);
    expect(email1.clicks).toBe(310);
    expect(email1.engagements).toBe(2230);
    expect(email1.raw?.numberDelivered).toBe(4880);
    expect(email1.raw?.hardBounces).toBe(45);

    const email2 = result.rows.find((r) => r.campaignId === '1002')!;
    expect(email2.sends).toBe(2400);

    const sms = result.rows.find((r) => r.channel === 'SMS Marketing')!;
    expect(sms.campaign).toBe('Neuro Clinic Reminder SMS');
    expect(sms.sends).toBe(1500);
    expect(sms.clicks).toBe(120);
    expect(sms.raw?.numberDelivered).toBe(1470);
    expect(sms.raw?.unsubscribes).toBe(10);
    expect(sms.raw?.bounces).toBe(25);

    // Guarantee zero prohibited/unexpected PII fields survived anywhere in serialized output
    const serialized = JSON.stringify(result.rows);
    expect(serialized).not.toContain('3105550199');
    expect(serialized).not.toContain('patient@example.com');
    expect(serialized).not.toContain('SUB_999888');
    expect(serialized).not.toContain('Jane Doe');
  });

  it('survives partial channel permission failure when SMS DE key is configured', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/v2/token')) {
        return new Response(
          JSON.stringify({
            access_token: 'tok_partial',
            expires_in: 1080,
            rest_instance_url: 'https://mc12345.rest.marketingcloudapis.com',
            soap_instance_url: 'https://mc12345.soap.marketingcloudapis.com',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/Service.asmx')) {
        return new Response('<soap:Fault><faultstring>Permission Denied</faultstring></soap:Fault>', { status: 200 });
      }
      if (url.includes('/rowset')) {
        return new Response(
          JSON.stringify({
            count: 1,
            page: 1,
            pageSize: 200,
            items: [{ keys: { date: '2026-12-15', name: 'Flu Shot SMS' }, values: { sends: 800, clicks: 64 } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('nope', { status: 404 });
    }) as typeof fetch;

    const conn = makeConnection({
      credentials: {
        authBaseUrl: 'https://mc12345.auth.marketingcloudapis.com',
        clientId: 'cid',
        clientSecret: 'csecret',
        smsDataExtensionKey: 'UNO_SMS_Only',
      },
    });
    const res = await sfmcConnector.fetchMetrics({
      connection: conn,
      config: testConfig,
      dateFrom: '2026-12-01',
      dateTo: '2026-12-30',
    });
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].channel).toBe('SMS Marketing');
    expect(res.rows[0].sends).toBe(800);
  });

  it('syncs sandbox demo Email + SMS rows into PostgreSQL and queries them via QueryService', async () => {
    const created = await repo.createConnection({
      connectorId: 'sfmc',
      name: 'SFMC Sandbox Demo',
      authMode: 'demo',
      accountId: '514009912',
      accountName: 'SFMC Demo BU',
      currency: 'USD',
      lookbackDays: 7,
      credentials: { demo: true },
    });

    const fullConn = await repo.getConnectionWithSecrets(created.id);
    const demoResult = await sfmcConnector.fetchMetrics({
      connection: fullConn!,
      config: testConfig,
      dateFrom: '2026-12-20',
      dateTo: '2026-12-26',
    });

    expect(demoResult.rows.some((r) => r.channel === 'Email Marketing' && (r.opens || 0) > 0)).toBe(true);
    expect(demoResult.rows.some((r) => r.channel === 'SMS Marketing' && r.opens === 0 && (r.sends || 0) > 0)).toBe(true);

    const inserted = await repo.upsertMetrics(demoResult.rows);
    expect(inserted).toBe(demoResult.rows.length);

    const queryService = new QueryService(repo);
    const queried = await queryService.queryMetrics({
      workspaceId: 'ws_default',
      sources: ['sfmc'],
      dateFrom: '2026-12-20',
      dateTo: '2026-12-26',
      fields: ['date', 'source', 'channel', 'sends', 'opens', 'clicks'],
    });
    expect(queried.rows.length).toBeGreaterThan(0);
    expect(queried.rows.every((r) => r.source === 'sfmc')).toBe(true);
  });
});
