import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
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
  validateDashboardHtml,
} from '../src/server/services/llm-client.js';
import { extractInlineScripts, usesLiveUnoSdk } from '../src/shared/ai-dashboards.js';

const config: AppConfig = {
  port: 0,
  appUrl: 'http://localhost:3001',
  databaseUrl: null,
  pgliteDir: 'memory://',
  encryptionKey: 'a'.repeat(64),
  adminPassword: null,
  enableEmbeddedWorker: false,
  syncAlertWebhookUrl: null,
  email: { resendApiKey: null, fromEmail: 'UNO Data Reports <reports@example.com>' },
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

const REPORT = `<!DOCTYPE html>
<html>
<head><title>R</title></head>
<body>
<header>Old header</header>
<main id="m"></main>
<footer>Old footer</footer>
<script>
UNO.reportData().then((d) => { document.getElementById('m').textContent = d.kpis.spend; });
</script>
</body>
</html>`;

const patch = (search: string, replace: string) => `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE\n`;
const headerPatch = patch('<header>Old header</header>', '<header>New header</header>');
const footerPatch = patch('<footer>Old footer</footer>', '<footer>New footer</footer>');
const unmatched = patch(
  '<section class="nope">',
  '<section><script>window.UNO.reportData().then((d) => { document.title = d.kpis.spend; });</script></section>'
);

interface Reply {
  text: string;
  /** False when the stream ends without response.completed. */
  completed?: boolean;
}

function streamed({ text, completed = true }: Reply): Response {
  const events = [
    { type: 'response.output_text.delta', delta: text },
    ...(completed ? [{ type: 'response.completed', response: {} }] : []),
  ];
  return new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), { status: 200 });
}

describe('ChatGPT edits never damage a saved report', () => {
  let db: Database;
  let repo: Repository;
  let app: Express;

  beforeAll(async () => {
    db = await createDatabase({ pgliteDir: 'memory://' });
    await runMigrations(db);
    repo = new Repository(db, config.encryptionKey);
    app = createApp(repo, config).app;
    await repo.createLlmProvider({
      provider: 'openai',
      authMode: 'oauth_chatgpt',
      label: 'ChatGPT',
      model: 'gpt-test',
      isDefault: true,
      oauth: {
        accessToken: 'test-access',
        refreshToken: 'test-refresh',
        clientId: 'test-client',
        scopes: [],
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
    });
  }, 60_000);

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await db.close();
  });

  async function generate(replies: Reply[], html = REPORT) {
    const created = await request(app).post('/api/dashboards').send({ title: 'T', renderMode: 'ai_html' });
    const id = created.body.dashboard.id as string;
    await request(app).patch(`/api/dashboards/${id}`).send({ htmlCode: html });

    const sent: Array<{ instructions: string; input: unknown }> = [];
    vi.stubGlobal('fetch', async (_url: unknown, init: { body: string }) => {
      sent.push(JSON.parse(init.body));
      const reply = replies[sent.length - 1];
      if (!reply) throw new Error('Unexpected extra ChatGPT call');
      return streamed(reply);
    });
    const res = await request(app).post(`/api/ai/dashboards/${id}/generate`).send({ prompt: 'Change the header and footer' });
    const saved = await repo.getDashboardById(id);
    return { res, sent, saved: saved!.htmlCode, versions: saved!.versions || [] };
  }

  it('applies a complete edit in one call', async () => {
    const { res, sent, saved } = await generate([{ text: `Done.\n${headerPatch}${footerPatch}` }]);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ mode: 'patch', patchCount: 2 });
    expect(sent).toHaveLength(1);
    expect(saved).toContain('New header');
    expect(saved).toContain('New footer');
  });

  it('keeps the report when SEARCH blocks fail to match twice', async () => {
    const { res, sent, saved, versions } = await generate([{ text: unmatched }, { text: unmatched }]);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.body.error).toMatch(/previous report was kept intact/);
    expect(sent).toHaveLength(2);
    expect(saved).toBe(REPORT);
    expect(versions).toHaveLength(0);
  });

  it('retries an edit that was cut mid-patch and applies every change', async () => {
    const { res, sent, saved } = await generate([
      { text: `${headerPatch}<<<<<<< SEARCH\n<footer>Old footer</footer>\n=======\n<foo`, completed: false },
      { text: headerPatch + footerPatch },
    ]);
    expect(res.status).toBe(200);
    expect(JSON.stringify(sent[1].input)).toContain('cut off');
    expect(saved).toContain('New header');
    expect(saved).toContain('New footer');
  });

  it('does not trust a cut-off reply even when its last block looks finished', async () => {
    const { res, saved } = await generate([
      { text: headerPatch, completed: false },
      { text: headerPatch, completed: false },
    ]);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(saved).toBe(REPORT);
  });

  it('completes a full document that was cut off', async () => {
    const cutAt = REPORT.indexOf('document.getElementById');
    const { res, sent, saved } = await generate(
      [{ text: `\`\`\`html\n${REPORT.slice(0, cutAt)}`, completed: false }, { text: `${REPORT.slice(cutAt)}\n\`\`\`` }],
      ''
    );
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(2);
    expect(saved).toBe(REPORT);
  });

  it('does not ask for more when the document finished before the stream dropped', async () => {
    const { res, sent } = await generate([{ text: `\`\`\`html\n${REPORT}\n\`\`\``, completed: false }], '');
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
  });

  it('keeps the report when a full rebuild never finishes', async () => {
    const half = { text: `\`\`\`html\n${REPORT.slice(0, 120)}`, completed: false };
    const { res, saved } = await generate([half, { text: '<p>', completed: false }, { text: '<p>', completed: false }]);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(saved).toBe(REPORT);
  });

  it('does not let an HTML snippet replace the whole report', async () => {
    const snippet = '```html\n<section><script>UNO.reportData()</script></section>\n```';
    const { res, saved } = await generate([{ text: snippet }]);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(saved).toBe(REPORT);
  });

  it('repairs a script that an edit broke', async () => {
    const line = "UNO.reportData().then((d) => { document.getElementById('m').textContent = d.kpis.spend; });";
    const broken = patch(line, 'UNO.reportData().then((d) => {');
    const { res, saved } = await generate([{ text: broken }, { text: patch(line, 'UNO.reportData().then(console.log);') }]);
    expect(res.status).toBe(200);
    expect(saved).toContain('then(console.log)');
  });

  it('keeps the report when a broken script and its repair both fail', async () => {
    const line = "UNO.reportData().then((d) => { document.getElementById('m').textContent = d.kpis.spend; });";
    const broken = patch(line, 'UNO.reportData().then((d) => {');
    const { res, saved } = await generate([{ text: broken }, { text: broken }, { text: unmatched }]);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(saved).toBe(REPORT);
  });

  it.each([
    'window.UNO?.reportData?.()',
    '(({ reportData }) => reportData())(window.UNO)',
    '(() => { const sdk = window.UNO; return sdk.reportData(); })()',
  ])('edits in place when the report calls %s', async (call) => {
    const html = REPORT.replace('UNO.reportData()', () => call);
    const { res, sent, saved } = await generate([{ text: headerPatch }], html);
    expect(res.body.mode).toBe('patch');
    expect(JSON.stringify(sent[0].input)).toContain('Old header');
    expect(saved).toBe(html.replace('Old header', 'New header'));
  });

  it('rebuilds a report already saved as patch text instead of editing it', async () => {
    const { res, sent, saved } = await generate(
      [{ text: `\`\`\`html\n${REPORT}\n\`\`\`` }],
      `<html><body>${unmatched}</body></html>`
    );
    expect(res.status).toBe(200);
    expect(JSON.stringify(sent[0].input)).not.toContain('nope');
    expect(saved).toBe(REPORT);
  });
});

describe('patch parsing', () => {
  it('applies a deletion written with an empty REPLACE side', () => {
    const reply = `<<<<<<< SEARCH\n<footer>Old footer</footer>\n=======\n>>>>>>> REPLACE\n${headerPatch}`;
    const parsed = extractPatchBlocks(reply)!;
    expect(parsed).toMatchObject({ incomplete: false });
    expect(parsed.patches).toHaveLength(2);
    const { html, failed } = applyHtmlPatches(REPORT, parsed.patches);
    expect(failed).toBe(0);
    expect(html).not.toContain('footer');
    expect(html).toContain('New header');
    expect(html).not.toMatch(/SEARCH|REPLACE/);
  });

  it('flags unfinished and malformed blocks', () => {
    expect(extractPatchBlocks('<<<<<<< SEARCH\n<p>')?.incomplete).toBe(true);
    expect(extractPatchBlocks(`<<<<<<< SEARCH\n<p>a</p>\n${headerPatch}`)?.incomplete).toBe(true);
    expect(extractPatchBlocks('<<<<<<< SEARCH\n\n=======\n<p>x</p>\n>>>>>>> REPLACE')?.incomplete).toBe(true);
    expect(extractPatchBlocks('No edits here.')).toBeNull();
  });

  it('keeps the summary and drops the code fences around blocks', () => {
    expect(extractPatchBlocks(`Updated the header.\n\`\`\`\n${headerPatch}\`\`\``)?.summary).toBe('Updated the header.');
  });

  it('never treats patch text as a report', () => {
    expect(() => extractHtmlFromLlmResponse(unmatched)).toThrow(/edit instructions/);
    expect(validateDashboardHtml(REPORT.replace('<main id="m"></main>', unmatched))).toMatch(/SEARCH\/REPLACE/);
    expect(validateDashboardHtml(REPORT)).toBeNull();
  });
});

describe('usesLiveUnoSdk', () => {
  it('looks only at inline scripts', () => {
    expect(usesLiveUnoSdk('<script>const { reportData } = window.UNO;</script>')).toBe(true);
    expect(usesLiveUnoSdk("<script>window['UNO'].meta()</script>")).toBe(true);
    expect(usesLiveUnoSdk('<h1>UNO</h1><script>let a = 1;</script>')).toBe(false);
    expect(usesLiveUnoSdk('<script src="/UNO.js"></script>')).toBe(false);
  });

  it('reads every inline script, whatever the tag case or spacing', () => {
    const html = '<SCRIPT type="module">let a = 1;</SCRIPT ><script src="x.js"></script><script>UNO.meta()</script>';
    expect(extractInlineScripts(html)).toEqual(['let a = 1;', 'UNO.meta()']);
    expect(extractInlineScripts('<script>UNO.meta()')).toEqual([]);
  });

  it('stays fast on malformed documents', () => {
    const started = Date.now();
    extractInlineScripts('<script></script'.repeat(50_000));
    extractInlineScripts('<script>'.repeat(50_000));
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
