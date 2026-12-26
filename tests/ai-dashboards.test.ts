import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createDatabase, type Database } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/schema.js';
import { Repository } from '../src/server/db/repository.js';
import { createApp } from '../src/server/app.js';
import type { AppConfig } from '../src/server/config.js';
import {
  applyHtmlPatches,
  extractHtmlFromLlmResponse,
  extractPatchBlocks,
  findInlineScriptSyntaxError,
  isHtmlReplyIncomplete,
  restoreInlineDataImages,
  stitchContinuationText,
  stripInlineDataImages,
  validateLlmBaseUrl,
} from '../src/server/services/llm-client.js';

describe('AI Dashboards, Server-Encrypted LLM Providers & Scoped SDK Queries', () => {
  let db: Database;
  let repo: Repository;
  let app: Express;

  const testConfig: AppConfig = {
    port: 0,
    appUrl: 'http://localhost:3001',
    databaseUrl: null,
    pgliteDir: 'memory://',
    encryptionKey: 'a'.repeat(64),
    adminPassword: null,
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

    // Seed demo marketing data for live SDK queries
    const suiteRes = await request(app).post('/api/connections/demo-suite');
    expect(suiteRes.status).toBe(200);
  });

  afterAll(async () => {
    await db.close();
  });

  it('encrypts LLM API keys server-side and NEVER returns raw keys to the client', async () => {
    const secretKey = 'sk-ant-api03-super-secret-test-key-9876';
    const createRes = await request(app).post('/api/ai/providers').send({
      provider: 'anthropic',
      label: 'Agency Claude Sonnet',
      model: 'claude-sonnet-5-5',
      apiKey: secretKey,
      isDefault: true,
    });
    expect(createRes.status).toBe(201);
    const created = createRes.body.provider;
    expect(created.id).toMatch(/^llm_/);
    expect(created.keyHint).toBe('sk-a…9876');
    expect(JSON.stringify(createRes.body)).not.toContain(secretKey);

    // List endpoint must also omit raw key
    const listRes = await request(app).get('/api/ai/providers');
    expect(listRes.status).toBe(200);
    expect(listRes.body.storageSecurity).toBe('aes-256-gcm-server');
    expect(listRes.body.providers.length).toBe(1);
    expect(JSON.stringify(listRes.body)).not.toContain(secretKey);

    // Server-side decryption round-trip works
    const stored = await repo.getLlmProviderWithSecret(created.id);
    expect(stored?.apiKey).toBe(secretKey);

    // Raw DB column is encrypted ciphertext (v1:...)
    const rawDb = await db.query<{ encrypted_api_key: string }>(
      'SELECT encrypted_api_key FROM llm_providers WHERE id = $1',
      [created.id]
    );
    expect(rawDb.rows[0].encrypted_api_key).toMatch(/^v1:/);
    expect(rawDb.rows[0].encrypted_api_key).not.toContain(secretKey);

    // Delete cleans up
    const delRes = await request(app).delete(`/api/ai/providers/${created.id}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.ok).toBe(true);
  });

  it('blocks private/SSRF URLs on custom LLM provider endpoints', () => {
    expect(() => validateLlmBaseUrl('http://api.openai.com/v1')).toThrow(/HTTPS/i);
    expect(() => validateLlmBaseUrl('https://localhost:11434/v1')).toThrow(/not allowed/i);
    expect(() => validateLlmBaseUrl('https://169.254.169.254/latest')).toThrow(/not allowed/i);
    expect(() => validateLlmBaseUrl('https://127.0.0.1/v1')).toThrow(/not allowed/i);
    expect(() => validateLlmBaseUrl('https://10.0.0.5/v1')).toThrow(/not allowed/i);
    expect(validateLlmBaseUrl('https://api.groq.com/openai/v1/')).toBe('https://api.groq.com/openai/v1');
  });

  it('extracts clean standalone HTML and summaries from LLM responses', () => {
    const fenced = `Here is your editorial dark dashboard.\n\n\`\`\`html\n<!DOCTYPE html><html><head></head><body><h1>Live</h1></body></html>\n\`\`\``;
    const out = extractHtmlFromLlmResponse(fenced);
    expect(out.htmlCode).toContain('<!DOCTYPE html>');
    expect(out.htmlCode).toContain('<h1>Live</h1>');
    expect(out.summary).toContain('editorial dark dashboard');

    expect(() => extractHtmlFromLlmResponse('Sure! Let me know what metrics you want.')).toThrow(
      /text instead of HTML/i
    );

    // Reject truncated HTML where output hit per-message limit before closing </html> / ```
    const truncated = `Here is your deck.\n\n\`\`\`html\n<!DOCTYPE html><html><head><style>.k{}</style></head><body><div>01 Headline</div>`;
    expect(() => extractHtmlFromLlmResponse(truncated, { truncated: true })).toThrow(/response length limit/i);
    expect(() => extractHtmlFromLlmResponse(truncated)).toThrow(/response length limit/i);
  });

  it('separates legacy studio_widgets and ai_html dashboards and serves scoped live SDK queries', async () => {
    // Create one legacy dashboard and one AI HTML dashboard
    const legacyRes = await request(app).post('/api/dashboards').send({
      title: 'Legacy Widget Board',
      templateId: 'executive_overview',
    });
    expect(legacyRes.status).toBe(201);
    expect(legacyRes.body.dashboard.renderMode).toBe('studio_widgets');

    const aiRes = await request(app).post('/api/dashboards').send({
      title: 'AI Executive Canvas',
      renderMode: 'ai_html',
      htmlCode: '<!DOCTYPE html><html><body><div id="app">OK</div></body></html>',
      layoutMode: 'landscape_16_9',
    });
    expect(aiRes.status).toBe(201);
    const aiDash = aiRes.body.dashboard;
    expect(aiDash.renderMode).toBe('ai_html');

    // Filtered listing separates them cleanly
    const legacyList = await request(app).get('/api/dashboards?renderMode=studio_widgets');
    expect(legacyList.body.dashboards.every((d: { renderMode: string }) => d.renderMode === 'studio_widgets')).toBe(true);

    const aiList = await request(app).get('/api/dashboards?renderMode=ai_html');
    expect(aiList.body.dashboards.length).toBe(1);
    expect(aiList.body.dashboards[0].id).toBe(aiDash.id);

    // Copyable external prompt pack includes UNO SDK docs + metadata, never raw credentials
    const packRes = await request(app).post('/api/ai/prompt-pack').send({
      dashboardId: aiDash.id,
      prompt: 'Make a luxury dark agency deck',
    });
    expect(packRes.status).toBe(200);
    expect(packRes.body.prompt).toContain('window.UNO');
    expect(packRes.body.prompt).toContain('UNO.reportData');
    expect(packRes.body.prompt).toContain('UNO.summary');
    expect(packRes.body.prompt).toContain('Make a luxury dark agency deck');

    // Admin SDK queries: meta, summary, query, reportData
    const metaRes = await request(app).post(`/api/dashboards/${aiDash.id}/sdk-query`).send({ action: 'meta' });
    expect(metaRes.status).toBe(200);
    expect(metaRes.body.data.title).toBe('AI Executive Canvas');
    expect(metaRes.body.data.availableSources.length).toBeGreaterThan(0);

    const summaryRes = await request(app)
      .post(`/api/dashboards/${aiDash.id}/sdk-query`)
      .send({ action: 'summary', datePreset: 'last_30d' });
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.data.kpis.spend).toBeGreaterThan(0);
    expect(summaryRes.body.data.bySource.length).toBe(6);

    const reportRes = await request(app)
      .post(`/api/dashboards/${aiDash.id}/sdk-query`)
      .send({ action: 'reportData', datePreset: 'last_30d', compareMode: 'weekdays_matched' });
    expect(reportRes.status).toBe(200);
    const rData = reportRes.body.data;
    expect(rData.meta.compareMode).toBe('weekdays_matched');
    expect(rData.meta.dataThrough).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(rData.meta.availableCampaigns.length).toBeGreaterThan(0);
    expect(rData.kpis.spend).toBeGreaterThan(0);
    expect(rData.previousKpis).toHaveProperty('spend');
    expect(rData.byDate.length).toBeGreaterThan(0);
    expect(Array.isArray(rData.previousByDate)).toBe(true);
    expect(rData.bySource.length).toBe(6);
    expect(rData.bySource[0]).toHaveProperty('spendSharePct');
    expect(rData.byCampaign.length).toBeGreaterThan(0);
    expect(rData.byCampaign[0]).toHaveProperty('spendSharePct');
    expect(rData.byCampaign[0]).toHaveProperty('spendDeltaPct');
    expect(rData.pacing.daysElapsed).toBeGreaterThan(0);
    expect(rData.pacing.daysInMonth).toBeGreaterThanOrEqual(28);
    expect(typeof rData.pacing.projectedSpend).toBe('number');
    expect(rData.diagnostics.length).toBe(5);
    expect(rData.diagnostics.map((d: { id: string }) => d.id)).toEqual([
      'zero_conv_spend',
      'high_cpa',
      'declining_conversions',
      'low_ctr',
      'top_performers',
    ]);

    // Campaign cross-filter narrows KPIs while keeping full byCampaign & availableCampaigns populated
    const targetCampaign = rData.byCampaign[0].campaign as string;
    const filteredReportRes = await request(app)
      .post(`/api/dashboards/${aiDash.id}/sdk-query`)
      .send({ action: 'reportData', datePreset: 'last_30d', campaign: targetCampaign, compareMode: 'none' });
    expect(filteredReportRes.status).toBe(200);
    const fData = filteredReportRes.body.data;
    expect(fData.meta.campaign).toBe(targetCampaign);
    expect(fData.meta.compareMode).toBe('none');
    expect(fData.previousByDate).toEqual([]);
    expect(fData.kpis.spend).toBeLessThanOrEqual(rData.kpis.spend);
    expect(fData.byCampaign.length).toBe(rData.byCampaign.length);
    expect(fData.meta.availableCampaigns.length).toBe(rData.meta.availableCampaigns.length);

    const queryRes = await request(app)
      .post(`/api/dashboards/${aiDash.id}/sdk-query`)
      .send({
        action: 'query',
        datePreset: 'last_30d',
        metrics: ['spend', 'revenue', 'roas'],
        groupBy: ['source'],
        sortBy: 'spend',
        sortDir: 'desc',
        limit: 10,
      });
    expect(queryRes.status).toBe(200);
    expect(queryRes.body.data.rows.length).toBe(6);
    expect(queryRes.body.data.rows[0]).toHaveProperty('roas');

    // Enable public link and verify public viewer + public sdk-query
    await request(app).patch(`/api/dashboards/${aiDash.id}`).send({ isPublicLink: true });

    const pubGet = await request(app).get(`/api/public/dashboards/${aiDash.slug}`);
    expect(pubGet.status).toBe(200);
    expect(pubGet.body.authorized).toBe(true);
    expect(pubGet.body.dashboard.renderMode).toBe('ai_html');
    expect(pubGet.body.dashboard.chatHistory).toEqual([]);
    expect(pubGet.body.dashboard.versions).toEqual([]);

    const pubSdk = await request(app)
      .post(`/api/public/dashboards/${aiDash.slug}/sdk-query`)
      .send({ action: 'reportData', datePreset: 'last_14d', compareMode: 'previous_period' });
    expect(pubSdk.status).toBe(200);
    expect(pubSdk.body.data.kpis.spend).toBeGreaterThan(0);
    expect(pubSdk.body.data.meta.datePreset).toBe('last_14d');
    expect(pubSdk.body.data.diagnostics.length).toBe(5);

    // Forgiving SDK query validation: AI models frequently pass null for unused filters or alias values
    const forgivingSdk = await request(app)
      .post(`/api/dashboards/${aiDash.id}/sdk-query`)
      .send({
        action: 'reportData',
        datePreset: 'last_30d',
        dateFrom: null,
        dateTo: null,
        campaign: null,
        compareMode: 'prior_period',
        sources: null,
        source: 'meta_ads',
        accounts: null,
        sortBy: null,
        sortDir: null,
        limit: '50',
      });
    expect(forgivingSdk.status).toBe(200);
    expect(forgivingSdk.body.data.kpis.spend).toBeGreaterThan(0);
  });

  it('strips & restores inline base64 images and stitches truncated HTML continuations cleanly', async () => {
    const fakePng = `data:image/png;base64,${'A'.repeat(240)}`;
    const fakeJpg = `data:image/jpeg;base64,${'B'.repeat(220)}`;
    const htmlWithImgs = `<header><img class="brand-logo" src="${fakePng}" /><img src="${fakeJpg}" /></header>`;

    const stripped = stripInlineDataImages(htmlWithImgs, fakePng);
    expect(stripped.html).toContain('__UNO_BRAND_LOGO__');
    expect(stripped.html).toContain('__UNO_INLINE_IMG_1__');
    expect(stripped.html).not.toContain('AAAA');
    expect(stripped.html).not.toContain('BBBB');

    const restored = restoreInlineDataImages(stripped.html, stripped.replacements);
    expect(restored).toBe(htmlWithImgs);

    // Simulate a reply truncated mid-<script>
    const part1 =
      'Updated the filter bar and post cards.\n```html\n<!DOCTYPE html><html><body><div id="app"></div><script>\nasync function loadReport() {\n  const data = await UNO.reportData();\n  renderPosts(data.byContent);';
    expect(isHtmlReplyIncomplete(part1)).toBe(true);

    // Continuation accidentally opens a fresh ```html fence and repeats the last line
    const part2 =
      '```html\n  renderPosts(data.byContent);\n}\nloadReport();\n</script></body></html>\n```';
    const stitched = stitchContinuationText(part1, part2);
    expect(isHtmlReplyIncomplete(stitched)).toBe(false);

    const extracted = extractHtmlFromLlmResponse(stitched, { truncated: false });
    expect(extracted.htmlCode).toContain('loadReport();');
    expect(extracted.htmlCode).toContain('</html>');
    expect((extracted.htmlCode.match(/renderPosts\(data\.byContent\);/g) || []).length).toBe(1);

    // Syntax validation passes on valid scripts and catches broken inline JS
    expect(findInlineScriptSyntaxError(extracted.htmlCode)).toBeNull();
    expect(
      findInlineScriptSyntaxError('<html><body><script>function broken( { return 1; }</script></body></html>')
    ).toBeTruthy();

    // Verify injected UNO bootstrap script in AiDashboardFrame parses cleanly with zero SyntaxErrors
    const { compileSandboxedHtml } = await import('../src/web/components/AiDashboardFrame');
    const compiled = compileSandboxedHtml(
      '<!DOCTYPE html><html><head><title>Test</title></head><body><!-- Chart.js comment --><script>UNO.reportData();</script></body></html>',
      'test_token_123'
    );
    expect(findInlineScriptSyntaxError(compiled)).toBeNull();
    expect(compiled).toContain('window.UNO =');
    expect(compiled).toContain('chart.js@4.4.7');

    // Verify surgical SEARCH / REPLACE patch engine applies multi-block edits cleanly (including minor indent drift)
    const sampleDoc = [
      '<!DOCTYPE html><html><head><style>',
      '  .logo-box { background: #fff; padding: 8px; }',
      '  .bar { background: #c00; }',
      '</style></head><body>',
      '  <header><div class="logo-box"><img src="logo.png" /></div></header>',
      '  <script>UNO.reportData();</script>',
      '</body></html>',
    ].join('\n');

    const llmPatchReply = [
      'Removed the white box around the logo and neutralized the toolbar.',
      '<<<<<<< SEARCH',
      '.logo-box { background: #fff; padding: 8px; }',
      '.bar { background: #c00; }',
      '=======',
      '  .logo-box { background: transparent; padding: 0; }',
      '  .bar { background: #ffffff; border-bottom: 1px solid #e5e7eb; }',
      '>>>>>>> REPLACE',
    ].join('\n');

    const parsed = extractPatchBlocks(llmPatchReply);
    expect(parsed).not.toBeNull();
    expect(parsed!.patches.length).toBe(1);
    expect(parsed!.summary).toContain('Removed the white box');

    const patched = applyHtmlPatches(sampleDoc, parsed!.patches);
    expect(patched.applied).toBe(1);
    expect(patched.failed).toBe(0);
    expect(patched.html).toContain('background: transparent; padding: 0;');
    expect(patched.html).toContain('UNO.reportData();');
    expect(findInlineScriptSyntaxError(patched.html)).toBeNull();

    // Verify all 4 instant 0-second starter templates parse cleanly with zero JS syntax errors
    const { INSTANT_AI_TEMPLATES, buildInstantAiReportHtml, applyBrandThemeInstant } = await import(
      '../src/shared/ai-starter-templates.js'
    );
    for (const tpl of INSTANT_AI_TEMPLATES) {
      const html = buildInstantAiReportHtml({
        templateId: tpl.id,
        title: `Test ${tpl.name}`,
        brand: {
          accentPrimary: '#DC2626',
          headerBg: '#0B0C10',
          logoUrl: 'https://example.com/logo.png',
        },
      });
      expect(html).toContain('UNO.reportData');
      expect(html).toContain('https://example.com/logo.png');
      expect(findInlineScriptSyntaxError(html)).toBeNull();
      const compiledInstant = compileSandboxedHtml(html, 'tok_instant');
      expect(findInlineScriptSyntaxError(compiledInstant)).toBeNull();
    }

    const rebranded = applyBrandThemeInstant(
      buildInstantAiReportHtml({ templateId: 'social_video', title: 'WT' }),
      { accentPrimary: '#E11D48', headerBg: '#050505', logoUrl: 'https://example.com/wt.png' },
      'Worst Take'
    );
    expect(rebranded).toContain('--accent: #E11D48;');
    expect(rebranded).toContain('https://example.com/wt.png');
    expect(findInlineScriptSyntaxError(rebranded)).toBeNull();
  });

  it('starts Sign in with ChatGPT & OpenRouter OAuth PKCE flows and encrypts OAuth tokens at rest', async () => {
    const { parseChatGptCallbackUrl } = await import('../src/server/services/llm-oauth.js');

    // 1. Start ChatGPT OAuth twice and verify stable persisted ext_agent_host_id & official SIWC parameters
    const start1 = await request(app).post('/api/ai/oauth/chatgpt/start').send({});
    expect(start1.status).toBe(200);
    const url1 = new URL(start1.body.authorizeUrl);
    expect(url1.origin).toBe('https://auth.openai.com');
    expect(url1.pathname).toBe('/api/accounts/authorize');
    expect(url1.searchParams.get('client_id')).toBe('dynamic_agent_client');
    expect(url1.searchParams.get('agent_name_hint')).toBe('UNO Data');
    expect(url1.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:1455/auth/callback');
    expect(url1.searchParams.get('resource')).toBe('https://api.openai.com/v1');
    expect(url1.searchParams.get('scope')).toContain('chatgpt.tokens.use.direct');
    expect(url1.searchParams.get('code_challenge_method')).toBe('S256');
    const hostId1 = url1.searchParams.get('ext_agent_host_id');
    expect(hostId1).toMatch(/^urn:uuid:/);

    const start2 = await request(app).post('/api/ai/oauth/chatgpt/start').send({});
    expect(start2.status).toBe(200);
    const url2 = new URL(start2.body.authorizeUrl);
    expect(url2.searchParams.get('ext_agent_host_id')).toBe(hostId1);
    expect(url2.searchParams.get('state')).not.toBe(url1.searchParams.get('state'));

    // 2. Callback URL parsing handles full URLs, bare query strings, and rejects invalid text
    const parsedFull = parseChatGptCallbackUrl(
      'http://127.0.0.1:1455/auth/callback?code=abc123&state=st_1&client_id=oaiapp_xyz'
    );
    expect(parsedFull.code).toBe('abc123');
    expect(parsedFull.state).toBe('st_1');
    expect(parsedFull.clientId).toBe('oaiapp_xyz');
    expect(() => parseChatGptCallbackUrl('not a callback')).toThrow(/callback URL/i);

    // 3. Encrypted OAuth credentials NEVER leak to GET /api/ai/providers
    const secretAccess = 'eyJhbGciOiJSUzI1NiJ9.secret-access-token-payload.sig';
    const secretRefresh = 'rt_super_secret_refresh_token_9999';
    const oauthProvider = await repo.createLlmProvider({
      provider: 'openai',
      authMode: 'oauth_chatgpt',
      label: 'ChatGPT Plan (test@uno.agency)',
      model: 'gpt-6.2-sol',
      accountEmail: 'test@uno.agency',
      keyHint: 'test@uno.agency',
      oauth: {
        accessToken: secretAccess,
        refreshToken: secretRefresh,
        clientId: 'oaiapp_test123',
        extAgentHostId: hostId1!,
        scopes: ['openid', 'profile', 'email', 'offline_access', 'resource.invoke', 'chatgpt.tokens.use.direct'],
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        subject: 'sub_123',
        email: 'test@uno.agency',
      },
      markVerified: true,
    });

    const listRes = await request(app).get('/api/ai/providers');
    expect(listRes.status).toBe(200);
    const rawListJson = JSON.stringify(listRes.body);
    expect(rawListJson).not.toContain(secretAccess);
    expect(rawListJson).not.toContain(secretRefresh);
    expect(rawListJson).not.toContain('oaiapp_test123');
    const summary = listRes.body.providers.find((p: { id: string }) => p.id === oauthProvider.id);
    expect(summary.authMode).toBe('oauth_chatgpt');
    expect(summary.accountEmail).toBe('test@uno.agency');

    // Reconnect reuses issued client_id and omits agent_name_hint per OpenAI spec
    const reconnect = await request(app)
      .post('/api/ai/oauth/chatgpt/start')
      .send({ reconnectProviderId: oauthProvider.id });
    expect(reconnect.status).toBe(200);
    const reconnectUrl = new URL(reconnect.body.authorizeUrl);
    expect(reconnectUrl.searchParams.get('client_id')).toBe('oaiapp_test123');
    expect(reconnectUrl.searchParams.get('agent_name_hint')).toBeNull();
    expect(reconnectUrl.searchParams.get('login_hint')).toBe('test@uno.agency');

    // Clean up test OAuth provider
    const delRes = await request(app).delete(`/api/ai/providers/${oauthProvider.id}`);
    expect(delRes.status).toBe(200);

    // 4. OpenRouter 1-click OAuth PKCE start
    const orStart = await request(app).post('/api/ai/oauth/openrouter/start').send({});
    expect(orStart.status).toBe(200);
    const orUrl = new URL(orStart.body.authorizeUrl);
    expect(orUrl.origin).toBe('https://openrouter.ai');
    expect(orUrl.pathname).toBe('/auth');
    expect(orUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(orUrl.searchParams.get('callback_url')).toContain('/api/ai/oauth/openrouter/callback?state=');
  });

  it('validates image attachments on POST /api/ai/dashboards/:id/generate', async () => {
    const createRes = await request(app).post('/api/dashboards').send({
      title: 'Image Upload Test Report',
      renderMode: 'ai_html',
    });
    expect(createRes.status).toBe(201);
    const dashId = createRes.body.dashboard.id as string;

    // Empty prompt and no images -> 400 validation error
    const emptyRes = await request(app).post(`/api/ai/dashboards/${dashId}/generate`).send({
      prompt: '   ',
    });
    expect(emptyRes.status).toBe(400);
    expect(emptyRes.body.error).toMatch(/Invalid generate request/i);

    // Invalid image data URL / unsupported mime -> 400 validation error
    const badImgRes = await request(app).post(`/api/ai/dashboards/${dashId}/generate`).send({
      prompt: 'Match this mockup',
      images: [{ dataUrl: 'https://example.com/not-a-data-url.png', mimeType: 'image/png' }],
    });
    expect(badImgRes.status).toBe(400);
    expect(badImgRes.body.error).toMatch(/Invalid generate request/i);

    // Valid PNG data URL with empty prompt passes schema validation (hits provider check next)
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const okSchemaRes = await request(app).post(`/api/ai/dashboards/${dashId}/generate`).send({
      prompt: '',
      images: [{ dataUrl: tinyPng, mimeType: 'image/png', name: 'mockup.png' }],
    });
    expect(okSchemaRes.status).toBe(400);
    expect(okSchemaRes.body.error).toMatch(/No AI model connected/i);
  });

  it('validates live UNO scripts across optional chaining & aliasing and survives inner backticks in HTML extraction', async () => {
    const { extractHtmlFromLlmResponse, validateDashboardHtml } = await import('../src/server/services/llm-client.js');

    // Inner backticks in JS template literal must not prematurely truncate ```html extraction
    const replyWithInnerBackticks = [
      'Here is your bespoke report.',
      '```html',
      '<!DOCTYPE html><html><body><div id="app"></div><script>',
      'const sample = "```note```";',
      'async function run() { const data = await window.UNO?.reportData(); document.getElementById("app").textContent = data?.meta?.title || sample; }',
      'run();',
      '</script></body></html>',
      '```',
    ].join('\n');

    const extracted = extractHtmlFromLlmResponse(replyWithInnerBackticks);
    expect(extracted.htmlCode).toContain('</html>');
    expect(validateDashboardHtml(extracted.htmlCode)).toBeNull();

    // Destructured / aliased window.UNO must also pass validation
    const aliasedHtml =
      '<!DOCTYPE html><html><body><script>const uno = window.UNO; uno.reportData().then(console.log);</script></body></html>';
    expect(validateDashboardHtml(aliasedHtml)).toBeNull();

    // Static HTML with no UNO call or unclosed script must be caught before saving
    const staticOnly = '<!DOCTYPE html><html><body><h1>Static Mock</h1><script>console.log("hi");</script></body></html>';
    expect(validateDashboardHtml(staticOnly)).toMatch(/window\.UNO/i);

    const cutOff = '<!DOCTYPE html><html><body><script>async function load(){ await UNO.reportData();';
    expect(validateDashboardHtml(cutOff)).toMatch(/cut off/i);
  });

  it('normalizes SDK query date aliases, ISO timestamps, malformed dates, case-insensitive scopes, and All sentinels', async () => {
    const createRes = await request(app).post('/api/dashboards').send({
      title: 'SDK Resilience Test',
      renderMode: 'ai_html',
    });
    expect(createRes.status).toBe(201);
    const dashId = createRes.body.dashboard.id as string;

    const aliasRes = await request(app).post(`/api/dashboards/${dashId}/sdk-query`).send({
      action: 'reportData',
      datePreset: 'mtd',
      dateFrom: 'not-a-valid-date',
      dateTo: '2026-12-26T15:00:00.000Z',
      campaign: 'All Campaigns',
    });
    expect(aliasRes.status).toBe(200);
    expect(aliasRes.body.data?.meta?.dateRange?.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(aliasRes.body.data?.meta?.dateRange?.to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
