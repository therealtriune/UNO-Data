import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import express, { type Express } from 'express';
import cors from 'cors';
import type { AppConfig } from './config.js';
import type { Repository } from './db/repository.js';
import { createRateLimiter } from './middleware/rate-limit.js';
import { SyncEngine } from './services/sync-engine.js';
import { SyncScheduler } from './services/scheduler.js';
import { createAuthRouter, requireAuth, requireNonClient } from './routes/auth.js';
import { createWorkspacesRouter, createInvitationsRouter } from './routes/workspaces.js';
import { createSuperAdminRouter } from './routes/super-admin.js';
import { createWindsorApiRouter } from './routes/windsor-api.js';
import { createConnectionsRouter } from './routes/connections.js';
import { createDestinationsRouter } from './routes/destinations.js';
import { createSchedulesRouter } from './routes/schedules.js';
import { createApiKeysRouter } from './routes/api-keys.js';
import { createOverviewRouter } from './routes/overview.js';
import { createDashboardsAdminRouter, createDashboardsPublicRouter } from './routes/dashboards.js';
import { createAiRouter } from './routes/ai.js';
import { createMcpRouter } from './routes/mcp.js';
import {
  createMcpOAuthAdminRouter,
  createMcpOAuthRouter,
  createMcpOAuthWellKnownRouter,
} from './routes/mcp-oauth.js';
import { createAttributionRouter } from './routes/attribution.js';

export interface AppContext {
  app: Express;
  syncEngine: SyncEngine;
  scheduler: SyncScheduler;
}

function resolveAllowedOrigins(config: AppConfig): Set<string> {
  const origins = new Set<string>();
  try {
    origins.add(new URL(config.appUrl).origin);
  } catch {
    // ignore malformed URL
  }
  if (process.env.NODE_ENV !== 'production') {
    origins.add('http://localhost:5173');
    origins.add('http://localhost:3001');
    origins.add('http://127.0.0.1:5173');
    origins.add('http://127.0.0.1:3001');
  }
  return origins;
}

export function createApp(repo: Repository, config: AppConfig): AppContext {
  const app = express();
  const syncEngine = new SyncEngine(repo, config);
  const scheduler = new SyncScheduler(repo, syncEngine);

  // Trust single reverse proxy hop (e.g. Railway / Cloudflare) so rate limiters see real client IPs
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Baseline security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Restrict management & session routes to the app's own origin; keep /api/v1 and /mcp open for external BI/MCP clients
  const allowedOrigins = resolveAllowedOrigins(config);
  const restrictedCors = cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.has(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
  });
  const publicApiCors = cors();

  app.use((req, res, next) => {
    if (
      req.path.startsWith('/api/v1') ||
      req.path === '/mcp' ||
      req.path.startsWith('/mcp/') ||
      req.path === '/api/mcp' ||
      req.path.startsWith('/api/mcp/') ||
      req.path.startsWith('/.well-known/') ||
      req.path === '/oauth/register' ||
      req.path === '/oauth/token' ||
      req.path === '/oauth/revoke'
    ) {
      return publicApiCors(req, res, next);
    }
    return restrictedCors(req, res, next);
  });

  app.use(express.json({ limit: '15mb' }));

  // Tiered rate limiters
  const authLoginLimiter = createRateLimiter({
    keyPrefix: 'auth_login',
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Too many sign-in attempts. Please wait 15 minutes and try again.',
  });
  const authSignupLimiter = createRateLimiter({
    keyPrefix: 'auth_signup',
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Too many registration attempts. Please wait 15 minutes and try again.',
  });
  const authForgotLimiter = createRateLimiter({
    keyPrefix: 'auth_forgot',
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Too many password reset requests. Please wait 15 minutes and try again.',
  });
  const otpRequestLimiter = createRateLimiter({
    keyPrefix: 'dash_otp_req',
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Too many sign-in code requests. Please wait a few minutes and try again.',
  });
  const otpVerifyLimiter = createRateLimiter({
    keyPrefix: 'dash_otp_verify',
    windowMs: 15 * 60 * 1000,
    max: 15,
    message: 'Too many verification attempts. Please wait 15 minutes and try again.',
  });
  const publicDashboardLimiter = createRateLimiter({
    keyPrefix: 'dash_public',
    windowMs: 60 * 1000,
    max: 120,
  });
  const windsorApiLimiter = createRateLimiter({
    keyPrefix: 'windsor_v1',
    windowMs: 60 * 1000,
    max: 300,
    keyGenerator: (req) => {
      const auth = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
      const credential =
        (auth.startsWith('Bearer ') ? auth.slice(7).trim() : '') ||
        (typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '') ||
        (typeof req.query.api_key === 'string' ? req.query.api_key.trim() : '');
      if (credential) {
        return `cred:${crypto.createHash('sha256').update(credential).digest('hex').slice(0, 32)}`;
      }
      return req.ip || req.socket?.remoteAddress || 'unknown';
    },
  });
  const mcpLimiter = createRateLimiter({
    keyPrefix: 'mcp',
    windowMs: 60 * 1000,
    max: 120,
  });
  const aiGenerateLimiter = createRateLimiter({
    keyPrefix: 'ai_generate',
    windowMs: 15 * 60 * 1000,
    max: 30,
    message: 'AI dashboard generation rate limit reached. Please wait a few minutes before retrying.',
  });

  app.get('/health', async (_req, res) => {
    try {
      await repo.db.query('SELECT 1');
      res.json({
        ok: true,
        driver: repo.db.driver,
        activeCronJobs: scheduler.activeCount(),
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/privacy', (_req, res) => {
    res.type('html').send(`<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Privacy Policy — UNO Data</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;max-width:760px;margin:48px auto;padding:0 20px 64px;line-height:1.65;color:#2A211D;background:#FBF1E7}h1{font-size:28px;margin-bottom:4px}h2{font-size:18px;margin-top:26px;color:#1C1613}p,li{font-size:15px}ul{padding-left:20px}.meta{color:#6E625B;font-size:13px;margin-bottom:24px}.box{background:#FFFCF8;border:1px solid #E8DCD0;border-radius:10px;padding:16px 20px;margin-top:16px}</style>
</head>
<body>
<h1>Privacy Policy — UNO Data</h1>
<p class="meta">Effective Date: December 2026 · Operated by UNO Marketing Creative (<a href="https://www.unomarketing.net">unomarketing.net</a>) · Contact: <a href="mailto:orlando@unomarketing.net">orlando@unomarketing.net</a></p>
<p>UNO Data (<a href="https://data.unomarketing.net">https://data.unomarketing.net</a>) is a marketing analytics and reporting platform operated by UNO Marketing Creative for our agency team and authorized clients.</p>

<h2>1. Data Accessed</h2>
<p>UNO Data accesses only the marketing, analytics, commerce, and CRM reporting data that an authorized user explicitly connects via OAuth 2.0 or API credentials. Specifically, for Google APIs:</p>
<ul>
  <li><strong>Google Analytics 4 (<code>https://www.googleapis.com/auth/analytics.readonly</code>):</strong> Read-only access to GA4 account/property lists and aggregated website performance metrics (date, channel grouping, source/medium, sessions, users, pageviews, conversions, and ecommerce revenue).</li>
  <li><strong>Google Ads (<code>https://www.googleapis.com/auth/adwords</code>):</strong> Read-only reporting queries for accessible Google Ads customer accounts and aggregated campaign/ad group metrics (date, campaign, impressions, clicks, spend/cost, conversions, and conversion value). UNO Data does not create, edit, pause, or delete Google Ads campaigns or settings.</li>
  <li><strong>Google Search Console (<code>https://www.googleapis.com/auth/webmasters.readonly</code>):</strong> Read-only organic search clicks, impressions, CTR, average position, and query/page breakdowns.</li>
  <li><strong>YouTube Analytics (<code>https://www.googleapis.com/auth/yt-analytics.readonly</code> &amp; <code>youtube.readonly</code>):</strong> Read-only channel and video performance metrics (views, watch time, engagements, subscriber changes, and audience demographics).</li>
  <li><strong>Google Business Profile &amp; Google Sheets (optional user-configured destinations):</strong> Read-only business location performance insights and user-initiated export of normalized reports to spreadsheets owned by the authorized user.</li>
  <li><strong>Looker Studio Connector (<code>https://www.googleapis.com/auth/script.external_request</code>):</strong> Used solely by the UNO Data Apps Script community connector to send HTTPS requests exclusively to <code>https://data.unomarketing.net/</code> (enforced by <code>urlFetchWhitelist</code>) to authenticate the user via OAuth 2.0, load available platforms/accounts, and fetch marketing metrics into the user's Looker Studio reports.</li>
</ul>
<p>UNO Data does not access Gmail, Google Photos, Contacts, Calendar, or personally identifiable end-user website visitor records.</p>

<h2>2. How We Use Google User Data</h2>
<p>Raw and aggregated Google user data is used exclusively to provide user-facing marketing reporting features inside UNO Data: normalizing cross-channel performance metrics, displaying charts and tables in the authenticated workspace, and syncing user-authorized reports to the user's own dashboards, spreadsheets, or databases. Google user data is never used for targeted advertising, ad retargeting, creditworthiness/lending, or any purpose unrelated to providing the user-facing analytics service.</p>

<h2>3. Data Sharing &amp; User-Initiated Exports</h2>
<p>UNO Data does <strong>not</strong> sell, rent, trade, or transfer raw or aggregated Google user data to third parties, data brokers, or advertising networks. Data is stored on UNO Data managed cloud PostgreSQL infrastructure strictly to operate the application, and is exported only to destinations or tools explicitly configured and authorized by the workspace administrator (such as their own BI reports, spreadsheets, warehouses, or scoped MCP clients).</p>

<h2>4. Google API Limited Use &amp; AI/MCP Disclosure</h2>
<div class="box">
  <p style="margin:0 0 10px 0"><strong>Google API Limited Use Compliance:</strong> UNO Data's use and transfer to any other app of information received from Google APIs will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>
  <p style="margin:0 0 10px 0"><strong>No Generalized AI/ML Model Training:</strong> UNO Data never uses raw, aggregated, or anonymized Google user data to develop, improve, or train generalized artificial intelligence (AI) or machine learning (ML) models.</p>
  <p style="margin:0 0 10px 0"><strong>Built-In AI Dashboard Studio:</strong> When an administrator uses UNO Data's optional AI Dashboard Studio to generate report templates, UNO Data sends only workspace layout instructions and non-numeric schema metadata (available metric/dimension names and account labels) to the administrator's chosen LLM provider. Live performance numbers are fetched directly from UNO Data in the viewer's browser at render time via the sandboxed <code>window.UNO</code> SDK and are not sent to the LLM during template generation.</p>
  <p style="margin:0"><strong>User-Initiated MCP Integrations (<code>/mcp</code>):</strong> Only when a workspace administrator explicitly creates a scoped API key and connects an external Model Context Protocol (MCP) assistant (such as Claude, ChatGPT, or Gemini) does UNO Data return user-requested analytics metrics to that user-selected assistant for real-time analysis under the user's own provider terms. Administrators can restrict API keys by scope and client to exclude specific accounts or disable write actions.</p>
</div>

<h2>5. Data Protection &amp; Security</h2>
<ul>
  <li>All OAuth access tokens and refresh tokens are encrypted at rest using <strong>AES-256-GCM</strong> authenticated encryption inside our private PostgreSQL database.</li>
  <li>All data in transit between Google APIs, UNO Data, and connected reporting tools is encrypted over <strong>HTTPS / TLS</strong>.</li>
  <li>Workspace access is protected by HMAC-signed HttpOnly session cookies, rate limiting, and scoped API keys stored strictly as one-way <strong>SHA-256</strong> hashes.</li>
  <li>Sandboxed AI dashboards execute inside opaque-origin iframes with strict Content Security Policy (<code>connect-src 'none'</code>) to prevent unauthorized outbound network exfiltration.</li>
</ul>

<h2>6. Data Retention &amp; Deletion</h2>
<p>OAuth tokens and synced reporting metrics are retained only while the corresponding data source connection remains active in UNO Data. Users can revoke access or delete their data at any time:</p>
<ul>
  <li><strong>In-App Deletion:</strong> Deleting a connection in UNO Data (<em>Data Sources → Remove</em>) immediately and permanently deletes its encrypted OAuth tokens and all synced reporting rows (<code>ON DELETE CASCADE</code>) from PostgreSQL.</li>
  <li><strong>Google Account Revocation:</strong> Users may revoke UNO Data's OAuth access at any time from <a href="https://myaccount.google.com/permissions">Google Account Security Permissions</a>, which immediately stops all future API access.</li>
  <li><strong>Deletion Requests:</strong> Email <a href="mailto:orlando@unomarketing.net">orlando@unomarketing.net</a> to request immediate manual deletion of any stored account data; requests are fulfilled within 7 business days.</li>
</ul>
</body></html>`);
  });

  app.get('/terms', (_req, res) => {
    res.type('html').send(`<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Terms of Service - UNO Data</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;max-width:720px;margin:48px auto;padding:0 20px;line-height:1.6;color:#1A1917;background:#FBF1E7}h1{font-size:26px}</style>
</head>
<body>
<h1>Terms of Service - UNO Data</h1>
<p>UNO Data is an internal, invite-only marketing analytics platform operated by UNO Marketing Creative for authorized team members and connected client accounts. Use is restricted to authorized personnel.</p>
</body></html>`);
  });

  app.get('/looker-studio', (_req, res) => {
    const deploymentId = (process.env.LOOKER_CONNECTOR_DEPLOYMENT_ID || '').trim();
    const valid = /^[A-Za-z0-9_-]{10,200}$/.test(deploymentId);
    const connectUrl = valid
      ? `https://lookerstudio.google.com/datasources/create?connectorId=${encodeURIComponent(deploymentId)}`
      : null;
    res.type('html').send(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>UNO Data for Looker Studio</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,600&family=IBM+Plex+Mono:wght@400;500&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />
<style>
  *{box-sizing:border-box}
  body{margin:0;font-family:'Plus Jakarta Sans',system-ui,-apple-system,sans-serif;background:#FBF1E7;color:#241C1A;line-height:1.6;-webkit-font-smoothing:antialiased}
  header{position:sticky;top:0;height:68px;background:#FFFFFFE8;backdrop-filter:blur(12px);border-bottom:1px solid #241C1A17;display:flex;align-items:center;justify-content:space-between;padding:0 28px;z-index:10}
  .brand{display:flex;align-items:center;gap:10px;text-decoration:none;color:#1C1613;font-weight:700;font-size:16px}
  .brand img{width:28px;height:28px;border-radius:7px}
  nav{display:flex;align-items:center;gap:18px}
  nav a{font-size:14px;color:#594C46;text-decoration:none;font-weight:500}
  nav a:hover{color:#1C1613}
  .btn{display:inline-flex;align-items:center;justify-content:center;padding:10px 18px;border-radius:100px;font-size:14px;font-weight:600;text-decoration:none;transition:background .15s}
  .btn-primary{background:#FA6F61;color:#FFFFFF}
  .btn-primary:hover{background:#E85A4C}
  .btn-secondary{background:#FFFCF8;color:#1C1613;border:1px solid #241C1A24}
  .btn-secondary:hover{background:#F4E7DA}
  main{max-width:880px;margin:0 auto;padding:56px 24px 72px}
  .eyebrow{font-family:'IBM Plex Mono',monospace;font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#1F6B5C;font-weight:500;margin-bottom:12px}
  h1{font-family:'Fraunces',Georgia,serif;font-size:40px;line-height:1.15;margin:0 0 16px;color:#1C1613;letter-spacing:-.02em}
  h2{font-family:'Fraunces',Georgia,serif;font-size:24px;margin:0 0 12px;color:#1C1613}
  .lead{font-size:17px;color:#594C46;max-width:680px;margin:0 0 28px}
  .cta-row{display:flex;flex-wrap:wrap;gap:12px;margin-bottom:44px}
  .card{background:#FFFCF8;border:1px solid #241C1A17;border-radius:16px;padding:28px;margin-bottom:20px;box-shadow:0 12px 28px #241C1A0D}
  .steps{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px;margin-top:16px}
  .step{background:#FBF1E7;border:1px solid #241C1A14;border-radius:12px;padding:18px}
  .step-num{width:26px;height:26px;border-radius:999px;background:#FA6F61;color:#FFFFFF;font-weight:700;font-size:13px;display:inline-flex;align-items:center;justify-content:center;margin-bottom:10px}
  .step h3{font-size:15px;margin:0 0 6px;color:#1C1613}
  .step p{font-size:13.5px;color:#594C46;margin:0}
  .chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
  .chip{font-size:12.5px;font-weight:500;background:#F4E7DA;color:#2A211D;padding:6px 12px;border-radius:100px;border:1px solid #241C1A12}
  .note{background:#1F6B5C14;border:1px solid #1F6B5C2E;border-radius:12px;padding:16px 18px;font-size:14px;color:#1C1613;margin-top:16px}
  footer{border-top:1px solid #241C1A17;padding:24px;text-align:center;font-size:13px;color:#6E625B}
  footer a{color:#1F6B5C;text-decoration:none;margin:0 10px}
  footer a:hover{text-decoration:underline}
  code{font-family:'IBM Plex Mono',monospace;font-size:12.5px;background:#F4E7DA;padding:2px 6px;border-radius:5px}
</style>
</head>
<body>
<header>
  <a class="brand" href="/">
    <img src="/uno-data-logo.png" alt="UNO Data" />
    <span>UNO Data</span>
  </a>
  <nav>
    <a href="#setup">Setup</a>
    <a href="#platforms">Platforms</a>
    <a href="#support">Support</a>
    <a class="btn btn-primary" href="/">Sign In</a>
  </nav>
</header>
<main>
  <div class="eyebrow">Looker Studio Community Connector</div>
  <h1>All your marketing data in one Looker Studio source.</h1>
  <p class="lead">Connect Meta Ads, Google Ads, Google Analytics 4, Search Console, LinkedIn, TikTok, YouTube Analytics, and more into Looker Studio. Sign in once, choose one or multiple channels from dropdowns, and build reports with calculated rates that aggregate accurately at every grain.</p>
  <div class="cta-row">
    ${connectUrl ? `<a class="btn btn-primary" href="${connectUrl}" target="_blank" rel="noopener noreferrer">Open in Looker Studio</a>` : ''}
    <a class="btn ${connectUrl ? 'btn-secondary' : 'btn-primary'}" href="/">Open UNO Data</a>
    <a class="btn btn-secondary" href="#support">Get Support</a>
  </div>

  <section class="card" id="setup">
    <h2>How to connect</h2>
    <p style="margin:0;color:#594C46;font-size:14.5px">No query strings, copy-pasted tokens, or spreadsheet exports required.</p>
    <div class="steps">
      <div class="step">
        <span class="step-num">1</span>
        <h3>Authorize with UNO Data</h3>
        <p>Open the connector in Looker Studio, click <strong>Authorize</strong>, sign in with your invited UNO Data account, and approve workspace access.</p>
      </div>
      <div class="step">
        <span class="step-num">2</span>
        <h3>Pick platforms &amp; accounts</h3>
        <p>Select one platform, multiple platforms, or <strong>All paid ad platforms</strong> to blend paid channels in a single source, then optionally filter by client or account.</p>
      </div>
      <div class="step">
        <span class="step-num">3</span>
        <h3>Build your report</h3>
        <p>Click <strong>Connect</strong>. Date pickers, friendly field names, and calculated metrics (CTR, CPC, CPM, ROAS, CPL, CPA) work out of the box.</p>
      </div>
    </div>
    <div class="note">
      <strong>Account access (invite-only):</strong> UNO Data is currently invite-only for authorized agency teams and clients. Already invited? Sign in at <a href="/">data.unomarketing.net</a>. Need access? Contact your account manager or email <a href="mailto:orlando@unomarketing.net">orlando@unomarketing.net</a> to request an invitation.
    </div>
  </section>

  <section class="card" id="platforms">
    <h2>Supported platforms</h2>
    <p style="margin:0;color:#594C46;font-size:14.5px">Combine any subset of connected platforms inside a single Looker Studio data source, with over 130 normalized dimensions and metrics.</p>
    <div class="chips">
      <span class="chip">Meta Ads</span>
      <span class="chip">Meta Organic (FB &amp; IG)</span>
      <span class="chip">Google Ads</span>
      <span class="chip">Google Analytics 4</span>
      <span class="chip">Google Search Console</span>
      <span class="chip">Google Business Profile</span>
      <span class="chip">YouTube Analytics</span>
      <span class="chip">LinkedIn Ads</span>
      <span class="chip">LinkedIn Organic</span>
      <span class="chip">Microsoft Ads</span>
      <span class="chip">TikTok Ads</span>
      <span class="chip">Pinterest Ads</span>
      <span class="chip">Reddit Ads</span>
      <span class="chip">Snapchat Ads</span>
      <span class="chip">Amazon Ads</span>
      <span class="chip">Apple Search Ads</span>
      <span class="chip">AdRoll</span>
      <span class="chip">StackAdapt</span>
      <span class="chip">CallRail</span>
      <span class="chip">Shopify</span>
      <span class="chip">WooCommerce</span>
      <span class="chip">Stripe</span>
      <span class="chip">HubSpot</span>
      <span class="chip">Salesforce</span>
      <span class="chip">Klaviyo</span>
      <span class="chip">Mailchimp</span>
    </div>
  </section>

  <section class="card" id="support">
    <h2>Support &amp; Troubleshooting</h2>
    <p style="margin:0 0 12px;color:#594C46;font-size:14.5px">Need help connecting a report, refreshing fields, or requesting workspace access?</p>
    <ul style="margin:0 0 14px;padding-left:20px;font-size:14.5px;color:#2A211D">
      <li><strong>No data in a chart:</strong> Confirm the selected date range overlaps synced dates in UNO Data and that the selected platform/account has connected rows.</li>
      <li><strong>Expired sign-in:</strong> Open the data source in Looker Studio, click <strong>Reconnect</strong>, and approve UNO Data access again.</li>
      <li><strong>Missing newly added metrics:</strong> Click <strong>Refresh fields</strong> in Looker Studio's data source field editor to pull the latest catalog.</li>
      <li><strong>Direct assistance:</strong> Email <a href="mailto:orlando@unomarketing.net">orlando@unomarketing.net</a> with your workspace name and a brief description of the issue. We respond within one business day.</li>
    </ul>
    <p style="margin:0;font-size:13.5px;color:#594C46">Review our <a href="/privacy">Privacy Policy</a> and <a href="/terms">Terms of Service</a> for details on data handling, security, and access revocation.</p>
  </section>
</main>
<footer>
  <span>UNO Data</span>
  <a href="/privacy">Privacy Policy</a>
  <a href="/terms">Terms of Service</a>
  <a href="#support">Support</a>
</footer>
</body>
</html>`);
  });

  // Auth routes (public, with brute-force rate limits on login, signup, and password reset)
  app.use('/api/auth/login', authLoginLimiter);
  app.use('/api/auth/signup', authSignupLimiter);
  app.use('/api/auth/forgot-password', authForgotLimiter);
  app.use('/api/auth', createAuthRouter(repo, config));

  // Workspace invitation preview (public) & acceptance (authenticated)
  app.use('/api/invitations', createInvitationsRouter(repo, config));

  // Public / Client Viewer shared dashboards API (rate-limited + self-guarded via session cookie, viewer cookie, or public link)
  app.use('/api/public/dashboards/:slug/request-code', otpRequestLimiter);
  app.use('/api/public/dashboards/:slug/verify-code', otpVerifyLimiter);
  app.use('/api/public/dashboards/:slug/verify-passcode', otpVerifyLimiter);
  app.use('/api/public/dashboards', publicDashboardLimiter, createDashboardsPublicRouter(repo, config));

  // Unified REST API (authenticated via scoped API key or workspace session)
  app.use('/api/v1', windsorApiLimiter, createWindsorApiRouter(repo, config));

  // MCP OAuth 2.1 Discovery Metadata (RFC 9728 & RFC 8414) + Authorization Server (/oauth/*)
  app.use('/.well-known', createMcpOAuthWellKnownRouter(config));
  app.use('/oauth/authorize/login', authLoginLimiter);
  app.use('/oauth/register', authSignupLimiter);
  app.use('/oauth', createMcpOAuthRouter(repo, config));

  // Streamable HTTP MCP Server (authenticated via MCP OAuth 2.1 Bearer token or scoped UNO Data API key)
  const mcpRouter = createMcpRouter(repo, syncEngine, config);
  app.use('/mcp', mcpLimiter, mcpRouter);
  app.use('/api/mcp', mcpLimiter, mcpRouter);

  // Authenticated workspace management API
  const authGuard = requireAuth(repo, config);
  const nonClientGuard = requireNonClient();

  app.use('/api/workspaces', authGuard, createWorkspacesRouter(repo, config));
  app.use('/api/super-admin', authGuard, createSuperAdminRouter(repo, config));
  app.use('/api/mcp-oauth', authGuard, createMcpOAuthAdminRouter(repo));

  app.use('/api/connections', (req, res, next) => {
    // Allow OAuth callbacks from third-party redirects without failing cross-site cookie edge cases
    if (req.path.startsWith('/oauth/') && req.path.endsWith('/callback')) {
      return next();
    }
    return authGuard(req, res, next);
  }, createConnectionsRouter(repo, syncEngine, config));

  app.use('/api/dashboards', authGuard, createDashboardsAdminRouter(repo, config));
  app.use('/api/ai/dashboards/:id/generate', aiGenerateLimiter);
  app.use('/api/ai', (req, res, next) => {
    if (req.path === '/oauth/openrouter/callback') {
      return next();
    }
    return authGuard(req, res, (err?: unknown) => {
      if (err) return next(err);
      return nonClientGuard(req, res, next);
    });
  }, createAiRouter(repo, config));
  app.use('/api/destinations', authGuard, createDestinationsRouter(repo, syncEngine));
  app.use('/api/schedules', authGuard, createSchedulesRouter(repo, scheduler));
  app.use('/api/api-keys', authGuard, createApiKeysRouter(repo));
  app.use('/api/attribution', authGuard, createAttributionRouter(repo, config));
  app.use('/api', authGuard, createOverviewRouter(repo, config, scheduler));

  // Serve built React SPA in production
  const webDist = path.resolve(process.cwd(), 'dist/web');
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get('*', (req, res, next) => {
      if (
        req.path.startsWith('/api/') ||
        req.path.startsWith('/.well-known/') ||
        req.path.startsWith('/oauth/') ||
        req.path === '/health' ||
        req.path === '/mcp'
      ) {
        return next();
      }
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  return { app, syncEngine, scheduler };
}
