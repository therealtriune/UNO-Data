import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import express, { type Express } from 'express';
import cors from 'cors';
import { z } from 'zod';
import { AI_SANDBOX_CSP_POLICY } from '../shared/ai-dashboards.js';
import type { AppConfig } from './config.js';
import type { Repository } from './db/repository.js';
import { createRateLimiter } from './middleware/rate-limit.js';
import {
  buildMainCspHeader,
  createCsrfOriginGuard,
  finalErrorHandler,
  productionErrorSanitizer,
  requestCorrelationMiddleware,
} from './middleware/security.js';
import {
  sendWaitlistAdminNotificationEmail,
  sendWaitlistConfirmationEmail,
} from './services/email-service.js';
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
import { createBudgetsRouter } from './routes/budgets.js';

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
  const scheduler = new SyncScheduler(repo, syncEngine, config);

  // Trust single reverse proxy hop (e.g. Railway / Cloudflare) so rate limiters see real client IPs
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(requestCorrelationMiddleware);
  app.use(productionErrorSanitizer);

  // Baseline security headers including Content-Security-Policy
  const mainCsp = buildMainCspHeader();
  const sandboxCsp = `${AI_SANDBOX_CSP_POLICY} frame-ancestors 'self';`;
  app.use((req, res, next) => {
    const normalizedPath = req.path.replace(/\/+$/, '').toLowerCase();
    if (normalizedPath === '/api/ai-sandbox-host') {
      res.setHeader('Content-Security-Policy', sandboxCsp);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
    } else {
      res.setHeader('Content-Security-Policy', mainCsp);
      if (normalizedPath === '/verify-email') {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Referrer-Policy', 'no-referrer');
      } else {
        res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
      }
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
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

  // Defense-in-depth CSRF origin guard on cookie-authenticated state-changing routes
  app.use(createCsrfOriginGuard(allowedOrigins));

  // Tight default JSON limit (1mb); larger 15mb limit scoped only to AI dashboard/image payload routes
  const largeJsonParser = express.json({ limit: '15mb' });
  const defaultJsonParser = express.json({ limit: '1mb' });
  app.use((req, res, next) => {
    if (
      req.path.startsWith('/api/ai/dashboards') ||
      req.path === '/api/dashboards/extract-theme-from-image'
    ) {
      return largeJsonParser(req, res, next);
    }
    return defaultJsonParser(req, res, next);
  });

  // Tiered rate limiters backed by shared PostgreSQL rate_limit_buckets table
  const authLoginLimiter = createRateLimiter({
    db: repo.db,
    keyPrefix: 'auth_login',
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Too many sign-in attempts. Please wait 15 minutes and try again.',
  });
  const authSignupLimiter = createRateLimiter({
    db: repo.db,
    keyPrefix: 'auth_signup',
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Too many registration attempts. Please wait 15 minutes and try again.',
  });
  const authForgotLimiter = createRateLimiter({
    db: repo.db,
    keyPrefix: 'auth_forgot',
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Too many password reset requests. Please wait 15 minutes and try again.',
  });
  const authVerifyLimiter = createRateLimiter({
    db: repo.db,
    keyPrefix: 'auth_verify',
    windowMs: 15 * 60 * 1000,
    max: 30,
    message: 'Too many email verification attempts. Please wait 15 minutes and try again.',
  });
  const authMfaLimiter = createRateLimiter({
    db: repo.db,
    keyPrefix: 'auth_mfa',
    windowMs: 15 * 60 * 1000,
    max: 15,
    message: 'Too many two-factor verification attempts. Please wait 15 minutes and try again.',
  });
  const authResetLimiter = createRateLimiter({
    db: repo.db,
    keyPrefix: 'auth_reset',
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Too many account recovery attempts. Please wait 15 minutes and try again.',
  });
  const otpRequestLimiter = createRateLimiter({
    db: repo.db,
    keyPrefix: 'dash_otp_req',
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Too many sign-in code requests. Please wait a few minutes and try again.',
  });
  const otpVerifyLimiter = createRateLimiter({
    db: repo.db,
    keyPrefix: 'dash_otp_verify',
    windowMs: 15 * 60 * 1000,
    max: 15,
    message: 'Too many verification attempts. Please wait 15 minutes and try again.',
  });
  const publicDashboardLimiter = createRateLimiter({
    db: repo.db,
    keyPrefix: 'dash_public',
    windowMs: 60 * 1000,
    max: 600,
  });
  const windsorApiLimiter = createRateLimiter({
    db: repo.db,
    keyPrefix: 'windsor_v1',
    windowMs: 60 * 1000,
    max: 300,
    keyGenerator: (req) => {
      const auth = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
      const queryKey =
        config.allowQueryApiKey && typeof req.query.api_key === 'string' ? req.query.api_key.trim() : '';
      const credential =
        (auth.startsWith('Bearer ') ? auth.slice(7).trim() : '') ||
        (typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '') ||
        queryKey;
      // Only bucket by credential hash for valid key prefixes so random junk cannot bloat rate_limit_buckets.
      if (credential && (credential.startsWith('uno_live_') || credential.startsWith('uno_oat_')) && credential.length >= 20) {
        return `cred:${crypto.createHash('sha256').update(credential).digest('hex').slice(0, 32)}`;
      }
      return req.ip || req.socket?.remoteAddress || 'unknown';
    },
  });
  const mcpLimiter = createRateLimiter({
    db: repo.db,
    keyPrefix: 'mcp',
    windowMs: 60 * 1000,
    max: 120,
  });
  const aiGenerateLimiter = createRateLimiter({
    db: repo.db,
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

  function renderLegalPage(opts: { title: string; active: 'privacy' | 'terms'; bodyHtml: string }): string {
    const navLink = (href: string, label: string, isCurrent = false) =>
      `<a href="${href}"${isCurrent ? ' aria-current="page" class="active"' : ''}>${label}</a>`;
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${opts.title} — UNO Data</title>
<link rel="icon" type="image/png" href="/uno-data-logo.png" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,600&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />
<style>
  *{box-sizing:border-box}
  body{margin:0;font-family:'Plus Jakarta Sans',system-ui,-apple-system,sans-serif;line-height:1.65;color:#241C1A;background:#FBF1E7;-webkit-font-smoothing:antialiased}
  a{color:#1F6B5C;text-decoration:none;font-weight:500}
  a:hover{text-decoration:underline}
  a:focus-visible{outline:2px solid #1F6B5C;outline-offset:2px;border-radius:4px}
  .site-header{border-bottom:1px solid #241C1A17;background:#FFFCF8}
  .header-inner{max-width:860px;margin:0 auto;padding:14px 20px;display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
  .brand{display:inline-flex;align-items:center;gap:10px;color:#1C1613;font-weight:700;font-size:15px}
  .brand img{height:30px;width:auto;display:block}
  nav{display:flex;align-items:center;gap:16px;flex-wrap:wrap;font-size:13.5px}
  nav a{color:#594C46}
  nav a.active{color:#1F6B5C;font-weight:700}
  nav a.cta{background:#FA6F61;color:#1C1613;padding:7px 14px;border-radius:999px;font-weight:600}
  nav a.cta:hover{background:#E85A4C;text-decoration:none}
  main{max-width:780px;margin:36px auto 48px;padding:0 20px}
  h1{font-family:'Fraunces',Georgia,serif;font-size:32px;line-height:1.18;margin:0 0 8px;color:#1C1613}
  h2{font-family:'Fraunces',Georgia,serif;font-size:20px;margin:30px 0 8px;color:#1C1613}
  p,li{font-size:15px;color:#2A211D}
  ul{padding-left:20px}
  li{margin-bottom:6px}
  .meta{color:#6B5E56;font-size:13px;margin:0 0 24px}
  .box{background:#FFFCF8;border:1px solid #E8DCD0;border-radius:12px;padding:18px 22px;margin:16px 0}
  footer{border-top:1px solid #241C1A17;background:#FFFCF8;padding:24px 20px;font-size:13px;color:#6B5E56}
  .footer-inner{max-width:860px;margin:0 auto;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
  .footer-links{display:flex;gap:16px;flex-wrap:wrap}
  @media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
</style>
</head>
<body>
<header class="site-header">
  <div class="header-inner">
    <a class="brand" href="/" aria-label="UNO Data Home">
      <img src="/uno-data-logo-light.png" alt="UNO Data" />
    </a>
    <nav aria-label="Legal navigation">
      ${navLink('/', 'Home')}
      ${navLink('/security', 'Security')}
      ${navLink('/privacy', 'Privacy Policy', opts.active === 'privacy')}
      ${navLink('/terms', 'Terms of Service', opts.active === 'terms')}
      <a class="cta" href="/waitlist">Join Waitlist</a>
    </nav>
  </div>
</header>
<main>${opts.bodyHtml}</main>
<footer>
  <div class="footer-inner">
    <span>&copy; 2027 UNO Marketing Creative</span>
    <div class="footer-links">
      <a href="/">Home</a>
      <a href="/security">Security</a>
      <a href="/privacy">Privacy Policy</a>
      <a href="/terms">Terms of Service</a>
      <a href="mailto:support@unomarketing.net">support@unomarketing.net</a>
    </div>
  </div>
</footer>
</body></html>`;
  }

  app.get('/privacy', (_req, res) => {
    res.type('html').send(
      renderLegalPage({
        title: 'Privacy Policy',
        active: 'privacy',
        bodyHtml: `
<h1>Privacy Policy — UNO Data</h1>
<p class="meta">Effective Date: January 2027 · Last Updated: January 2, 2027 · Operated by UNO Marketing Creative (<a href="https://www.unomarketing.net">unomarketing.net</a>) · Contact: <a href="mailto:support@unomarketing.net">support@unomarketing.net</a></p>
<p>UNO Data (<a href="https://data.unomarketing.net">https://data.unomarketing.net</a>) is a marketing analytics and reporting platform operated by UNO Marketing Creative for our agency team and authorized clients.</p>

<h2>1. Data Accessed</h2>
<p>UNO Data accesses only the marketing, analytics, commerce, and CRM reporting data that an authorized user explicitly connects via OAuth 2.0 or API credentials. Specifically, for Google APIs:</p>
<ul>
  <li><strong>Google Analytics 4 (<code>https://www.googleapis.com/auth/analytics.readonly</code>):</strong> Read-only access to GA4 account/property lists and aggregated website performance metrics (date, channel grouping, source/medium, sessions, users, pageviews, conversions, and ecommerce revenue).</li>
  <li><strong>Google Ads (<code>https://www.googleapis.com/auth/adwords</code>):</strong> Google's OAuth consent for this scope describes broad account access ("see, edit, create, and delete your Google Ads accounts and data"). UNO Data currently uses this scope strictly for reporting queries (accessible accounts and aggregated campaign/ad group metrics: date, campaign, impressions, clicks, spend/cost, conversions, and conversion value) and does not create, edit, pause, or delete Google Ads campaigns or settings.</li>
  <li><strong>Google Search Console (<code>https://www.googleapis.com/auth/webmasters.readonly</code>):</strong> Read-only organic search clicks, impressions, CTR, average position, and query/page breakdowns.</li>
  <li><strong>YouTube Analytics (<code>https://www.googleapis.com/auth/yt-analytics.readonly</code> &amp; <code>youtube.readonly</code>):</strong> Read-only channel and video performance metrics (views, watch time, engagements, subscriber changes, and audience demographics).</li>
  <li><strong>Google Display &amp; Video 360 (<code>https://www.googleapis.com/auth/display-video</code> &amp; <code>https://www.googleapis.com/auth/doubleclickbidmanager</code>):</strong> Google does not offer read-only scopes for the DV360 or Bid Manager APIs. UNO Data uses <code>display-video</code> strictly to list accessible partners and advertisers (<code>GET /v4/partners</code>, <code>GET /v4/advertisers</code>) and <code>doubleclickbidmanager</code> strictly to run and download aggregated campaign performance reports (date, campaign, impressions, clicks, spend, conversions, and revenue). UNO Data never creates, edits, pauses, or deletes DV360 campaigns, insertion orders, line items, or account settings.</li>
  <li><strong>Google Business Profile &amp; Google Sheets (<code>https://www.googleapis.com/auth/spreadsheets.readonly</code>):</strong> Read-only business location performance insights, read-only ingestion of user-specified marketing spreadsheets (offline media spend and custom KPIs), and optional user-configured report exports.</li>
  <li><strong>Looker Studio Connector (<code>https://www.googleapis.com/auth/script.external_request</code>):</strong> Used solely by the UNO Data Apps Script community connector to send HTTPS requests exclusively to <code>https://data.unomarketing.net/</code> (enforced by <code>urlFetchWhitelist</code>) to authenticate the user via OAuth 2.0, load available platforms/accounts, and fetch marketing metrics into the user's Looker Studio reports.</li>
</ul>
<p>Other connected platforms (optional):</p>
<ul>
  <li><strong>TikTok Ads &amp; TikTok Organic:</strong> Read-only advertiser/account lists and aggregated campaign, video, and organic engagement metrics (views, likes, comments, shares, impressions, clicks, spend, and conversions). UNO Data never publishes videos or edits campaigns on TikTok.</li>
  <li><strong>Siteimprove &amp; Other Paid/Analytics Connectors:</strong> Aggregated Digital Certainty Index (DCI), accessibility/QA/SEO scores, confirmed issue counts, and campaign/commerce metrics. Commerce connectors (Stripe, Shopify, WooCommerce) convert customer identifiers to keyed HMAC-SHA256 pseudonyms rather than storing raw customer emails, and CallRail requests only tracking line numbers and call statistics (never caller numbers, names, or recordings).</li>
</ul>
<p>UNO Data does not access Gmail, Google Photos, Contacts, Calendar, or personally identifiable end-user website visitor records.</p>

<h2>2. How We Use Google User Data</h2>
<p>Raw and aggregated Google user data is used exclusively to provide user-facing marketing reporting features inside UNO Data: normalizing cross-channel performance metrics, displaying charts and tables in the authenticated workspace, and syncing user-authorized reports to the user's own dashboards, spreadsheets, or databases. Google user data is never used for targeted advertising, ad retargeting, creditworthiness/lending, or any purpose unrelated to providing the user-facing analytics service.</p>

<h2>3. Data Sharing, Subprocessors &amp; User-Initiated Exports</h2>
<p>UNO Data does <strong>not</strong> sell, rent, trade, or transfer raw or aggregated Google user data or personal information to third parties, data brokers, or advertising networks. Core infrastructure subprocessors used strictly to operate the platform include:</p>
<ul>
  <li><strong>Railway:</strong> Managed application hosting and private PostgreSQL database infrastructure.</li>
  <li><strong>Resend:</strong> Transactional email delivery (invitations, verification, password resets, and workspace alerts).</li>
  <li><strong>Optional User-Configured AI/LLM Providers:</strong> Only invoked when an administrator explicitly enables AI features in a workspace.</li>
</ul>
<p>Data is exported only to destinations or tools explicitly configured and authorized by the workspace administrator (such as their own BI reports, spreadsheets, warehouses, or scoped MCP clients).</p>

<h2>4. Google API Limited Use &amp; AI/MCP Disclosure</h2>
<div class="box">
  <p style="margin:0 0 10px 0"><strong>Google API Limited Use Compliance:</strong> UNO Data's use and transfer to any other app of information received from Google APIs will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>
  <p style="margin:0 0 10px 0"><strong>No Generalized AI/ML Model Training:</strong> UNO Data never uses raw, aggregated, or anonymized Google user data to develop, improve, or train generalized artificial intelligence (AI) or machine learning (ML) models.</p>
  <p style="margin:0 0 10px 0"><strong>Built-In AI Dashboard Studio:</strong> When an administrator uses UNO Data's optional AI Dashboard Studio to generate report templates, UNO Data sends only workspace layout instructions and non-numeric schema metadata (available metric/dimension names and account labels) to the administrator's chosen LLM provider. Live performance numbers are fetched directly from UNO Data in the viewer's browser at render time via the sandboxed <code>window.UNO</code> SDK and are not sent to the LLM during template generation.</p>
  <p style="margin:0"><strong>User-Initiated MCP Integrations (<code>/mcp</code>):</strong> Only when a workspace administrator explicitly creates a scoped API key or authorizes OAuth 2.1 to connect an external Model Context Protocol (MCP) assistant (such as Claude, ChatGPT, Gemini, or Copilot Studio) does UNO Data return user-requested analytics metrics to that user-selected assistant for real-time analysis under the user's own provider terms. Administrators can restrict API keys by scope and client to exclude specific accounts or disable write actions.</p>
</div>

<h2>5. Data Protection &amp; Security</h2>
<ul>
  <li>All OAuth access tokens, refresh tokens, webhook URLs, and TOTP MFA secrets are encrypted at rest using <strong>AES-256-GCM</strong> authenticated encryption inside our private PostgreSQL database.</li>
  <li>All data in transit between connected APIs, PostgreSQL, UNO Data, and reporting tools is encrypted over <strong>HTTPS / TLS</strong> with certificate verification enabled by default (<code>rejectUnauthorized: true</code>).</li>
  <li>Workspace access supports <strong>WebAuthn / FIDO2 Passkeys</strong> (biometric or hardware security keys with replay protection), <strong>TOTP Multi-Factor Authentication (MFA)</strong> with single-use recovery codes, idle and absolute session timeouts, active session revocation, and HttpOnly SameSite=Lax cookies with strict Origin/CSRF checks and Content-Security-Policy (CSP) headers.</li>
  <li>API keys are accepted via <code>Authorization: Bearer</code> or <code>x-api-key</code> headers only (query-string <code>?api_key=</code> is deprecated and disabled by default) and stored strictly as one-way <strong>SHA-256</strong> hashes. Customer deduplication identifiers use keyed <strong>HMAC-SHA256</strong> pseudonyms. Security events are recorded in an append-only audit log with secret redaction, and database-backed rate limiting protects public and auth endpoints.</li>
  <li>Workspace administrators can configure per-workspace security policies, including mandatory admin MFA (satisfied by TOTP or Passkey), allowed email domains, and toggles to enable or disable external AI and MCP access.</li>
  <li>Sandboxed AI dashboards execute inside opaque-origin iframes with strict Content Security Policy (<code>connect-src 'none'</code>) to block unauthorized fetch/XHR/WebSocket exfiltration from generated scripts.</li>
</ul>

<h2>6. Data Retention, Deletion &amp; Privacy Rights (CCPA / GDPR)</h2>
<p>OAuth tokens and synced reporting metrics are retained only while the corresponding data source connection remains active in UNO Data. Automated daily maintenance purges expired sessions, authentication tokens, WebAuthn challenges, expired invitations, and rate-limit buckets after <strong>30 days</strong> (configurable via <code>RETENTION_EXPIRED_AUTH_DAYS</code>) and unconverted or declined waitlist entries after <strong>12 months</strong> (configurable via <code>RETENTION_WAITLIST_DAYS</code>). Security audit logs are append-only and retained for compliance integrity.</p>
<ul>
  <li><strong>Self-Serve Data Export (Right to Access / Portability):</strong> Signed-in users can download a JSON copy of their account profile, memberships, passkey metadata, active sessions, and recent audit activity from <em>Team &amp; Access → Privacy &amp; Data Rights</em> (<code>GET /api/auth/export</code>).</li>
  <li><strong>Self-Serve Account Deletion (Right to Erasure):</strong> Signed-in users can permanently delete their account and cascade-remove their sessions, passkeys, tokens, and memberships from <em>Team &amp; Access → Privacy &amp; Data Rights</em> (<code>DELETE /api/auth/account</code>). Sole owners of shared workspaces must transfer ownership first.</li>
  <li><strong>Connection Deletion:</strong> Deleting a connection in UNO Data (<em>Data Sources → Remove</em>) immediately and permanently deletes its encrypted OAuth tokens and all synced reporting rows (<code>ON DELETE CASCADE</code>) from PostgreSQL.</li>
  <li><strong>Google Account Revocation:</strong> Users may revoke UNO Data's OAuth access at any time from <a href="https://myaccount.google.com/permissions">Google Account Security Permissions</a>, which immediately stops all future API access.</li>
  <li><strong>California (CCPA/CPRA) &amp; EEA/UK (GDPR) Requests:</strong> We do not sell or share personal information for cross-context behavioral advertising. For correction, restriction, objection, or manual deletion requests, email <a href="mailto:support@unomarketing.net">support@unomarketing.net</a> (fulfilled within 7 business days).</li>
</ul>
<p><strong>Hospital / Healthcare Notice:</strong> UNO Data is designed for non-PHI marketing and analytics reporting. Do not connect or ingest Protected Health Information (PHI) unless a separate written HIPAA Business Associate Agreement (BAA) is executed across all applicable hosting and messaging providers.</p>
<p style="margin-top:28px;font-size:13.5px;color:#6B5E56">See also our <a href="/terms">Terms of Service</a> and <a href="/security">Security Overview</a>.</p>`,
      })
    );
  });

  app.get('/terms', (_req, res) => {
    res.type('html').send(
      renderLegalPage({
        title: 'Terms of Service',
        active: 'terms',
        bodyHtml: `
<h1>Terms of Service — UNO Data</h1>
<p class="meta">Effective Date: January 2027 · Last Updated: January 2, 2027 · Operated by UNO Marketing Creative (<a href="https://www.unomarketing.net">unomarketing.net</a>) · Contact: <a href="mailto:support@unomarketing.net">support@unomarketing.net</a></p>

<p>These Terms of Service ("Terms") govern your access to and use of UNO Data (<a href="https://data.unomarketing.net">https://data.unomarketing.net</a>), including its web application, reporting dashboards, connectors, APIs, Looker Studio integration, Model Context Protocol (MCP) endpoints, and related documentation (collectively, the "Service"), operated by UNO Marketing Creative ("UNO Marketing," "we," "us," or "our").</p>

<p>By creating an account, accepting an invitation, connecting a third-party data source, or otherwise accessing or using the Service, you agree to be bound by these Terms and our <a href="/privacy">Privacy Policy</a>. If you are accessing or using the Service on behalf of an organization, client, or business entity, you represent and warrant that you have the legal authority to bind that entity to these Terms, in which case "you" and "your" refer to that entity. If you do not agree to these Terms, you must not access or use the Service.</p>

<h2>1. Eligibility &amp; Invite-Only Access</h2>
<ul>
  <li><strong>Authorized Users:</strong> UNO Data is an invite-only marketing analytics platform operated by UNO Marketing Creative for authorized agency teams, clients, and approved waitlist members. Prospective teams may request access at <a href="/waitlist">data.unomarketing.net/waitlist</a>.</li>
  <li><strong>Age &amp; Capacity:</strong> You must be at least 18 years old (or the age of legal majority in your jurisdiction) and legally capable of entering into a binding contract to use the Service. The Service is intended solely for business and professional marketing analytics use and is not directed to consumers or children.</li>
  <li><strong>Right to Refuse Access:</strong> We reserve the right to approve, decline, or revoke invitations and waitlist requests at our discretion.</li>
</ul>

<h2>2. Accounts, Workspace Roles &amp; Security</h2>
<ul>
  <li><strong>Account Credentials:</strong> You are responsible for maintaining the confidentiality of your login credentials, passkeys, multi-factor authentication (MFA) factors, recovery codes, and workspace API keys, and for all activity occurring under your account or workspace.</li>
  <li><strong>Workspace Administration:</strong> Workspace owners and administrators control user invitations, role assignments, connected data sources, export destinations, security policies (including mandatory MFA and allowed email domains), and optional AI/MCP toggles. You agree to promptly notify us at <a href="mailto:support@unomarketing.net">support@unomarketing.net</a> if you suspect unauthorized access or a security incident.</li>
  <li><strong>Accurate Information:</strong> You agree to provide accurate, current, and complete account information and to keep it updated.</li>
</ul>

<h2>3. Description of Service &amp; Third-Party Platform Integrations</h2>
<p>UNO Data enables authorized users to connect marketing, advertising, social media, analytics, commerce, and CRM accounts via OAuth 2.0 or API credentials in order to normalize metrics, view unified dashboards, and export reports to user-selected destinations.</p>
<ul>
  <li><strong>Authorization to Connect:</strong> You represent and warrant that you own or have all necessary rights, permissions, and account authorizations to connect each third-party platform account (including, without limitation, TikTok, Google, Meta, LinkedIn, Microsoft, Shopify, Salesforce Marketing Cloud, and other supported platforms) to UNO Data and to grant UNO Data permission to retrieve and process the associated reporting data on your behalf.</li>
  <li><strong>Third-Party Platform Terms:</strong> Your use of any connected third-party platform remains governed by that platform's own terms of service, developer policies, and privacy policies (including the TikTok Terms of Service and Developer Terms, and the Google API Services User Data Policy). UNO Marketing is not responsible for the availability, accuracy, rate limits, schema changes, or policies of third-party platforms.</li>
  <li><strong>Revoking Platform Access:</strong> You may disconnect any data source at any time within UNO Data (<em>Data Sources → Remove</em>) or revoke UNO Data's OAuth authorization directly through the third-party platform's account security or app permissions settings.</li>
</ul>

<h2>4. Acceptable Use Policy</h2>
<p>You agree to use the Service only for lawful business analytics purposes and in compliance with all applicable laws, regulations, and third-party platform rules. You will not, and will not permit any third party to:</p>
<ul>
  <li>Connect any third-party account, workspace, or data source without explicit authorization from the account owner;</li>
  <li>Reverse engineer, decompile, disassemble, copy, scrape, or attempt to derive source code, underlying algorithms, or non-public APIs of the Service, except to the extent expressly permitted by applicable law;</li>
  <li>Bypass, probe, or circumvent authentication controls, rate limits, tenant/workspace isolation boundaries, iframe sandboxes, or other security mechanisms;</li>
  <li>Upload, transmit, or ingest malicious code, viruses, or unlawful, defamatory, infringing, or deceptive material;</li>
  <li>Use the Service to build a competing data aggregation product, or resell, sublicense, rent, lease, or share workspace access or API keys with unauthorized third parties without our prior written consent;</li>
  <li>Use data obtained through connected platforms for unauthorized surveillance, discriminatory profiling, resale to data brokers, or any purpose prohibited by the source platform's developer policies; or</li>
  <li><strong>Protected Health Information (PHI):</strong> Connect, upload, or ingest Protected Health Information subject to HIPAA or similar health privacy laws unless a separate written Business Associate Agreement (BAA) has been executed with UNO Marketing Creative and all applicable infrastructure providers.</li>
</ul>

<h2>5. Customer Data, Privacy &amp; Data Protection</h2>
<ul>
  <li><strong>Ownership of Customer Data:</strong> As between you and UNO Marketing Creative, you (or your organization/client) retain all right, title, and interest in and to the marketing metrics, account metadata, report configurations, and other data you connect to or upload into the Service ("Customer Data").</li>
  <li><strong>License to Operate the Service:</strong> You grant UNO Marketing Creative a limited, non-exclusive, worldwide, revocable license to host, access, normalize, store, display, and export Customer Data solely as necessary to provide, maintain, secure, and support the Service in accordance with your workspace configuration and our <a href="/privacy">Privacy Policy</a>.</li>
  <li><strong>No Sale &amp; No Generalized AI Training:</strong> We do not sell Customer Data, and we do not use Customer Data retrieved from connected APIs to train generalized AI or machine learning models.</li>
  <li><strong>Privacy &amp; Data Rights:</strong> Our collection, encryption, retention, export, and deletion practices are described in detail in our <a href="/privacy">Privacy Policy</a>, including self-serve account export and deletion tools.</li>
</ul>

<h2>6. Intellectual Property Rights</h2>
<ul>
  <li><strong>UNO Data Platform:</strong> UNO Marketing Creative and its licensors own and retain all right, title, and interest in and to the Service, including all software, code, connectors, database schemas, user interfaces, designs, documentation, logos, and trademarks ("UNO IP"). Except for the limited, revocable, non-transferable, non-exclusive right to access and use the Service during your authorized subscription or agency engagement in accordance with these Terms, no license or other right to UNO IP is granted to you.</li>
  <li><strong>Feedback:</strong> If you provide suggestions, enhancement requests, or other feedback regarding the Service, you grant UNO Marketing Creative a perpetual, irrevocable, royalty-free, worldwide license to use and incorporate such feedback without restriction or attribution.</li>
</ul>

<h2>7. Optional AI Features, MCP Integrations &amp; Beta Functionality</h2>
<p>Workspace administrators may optionally enable AI-assisted reporting features (such as AI Dashboard Studio) or external Model Context Protocol (MCP) integrations. When enabled, any outputs generated by third-party AI or LLM providers are governed by those providers' respective terms and may contain inaccuracies; you are solely responsible for reviewing and validating AI-generated reports or insights before relying on them for business or financial decisions. Beta or preview connectors and features are provided for evaluation purposes and may be modified or discontinued at any time.</p>

<h2>8. Fees, Agency Engagements &amp; Service Changes</h2>
<p>Access to UNO Data may be provided as part of an active UNO Marketing Creative client engagement, separate written order form, Master Services Agreement ("MSA"), or complimentary evaluation/waitlist access. Where a separate signed MSA or order form with UNO Marketing Creative conflicts with these Terms regarding fees, billing, service levels, or confidentiality, the signed agreement controls to the extent of the conflict. We may modify, update, or discontinue features or integrations from time to time, including as required to comply with third-party API changes or security updates.</p>

<h2>9. Term, Suspension &amp; Termination</h2>
<ul>
  <li><strong>Termination by You:</strong> You may stop using the Service at any time by disconnecting your data sources, revoking third-party OAuth permissions, and deleting your account via <em>Team &amp; Access → Privacy &amp; Data Rights</em> (or by emailing <a href="mailto:support@unomarketing.net">support@unomarketing.net</a>).</li>
  <li><strong>Suspension or Termination by Us:</strong> We may suspend or terminate your access to the Service (in whole or in part) immediately upon notice if: (a) you materially breach these Terms or our Acceptable Use Policy; (b) your use poses a security, legal, or operational risk to the Service, third-party platforms, or other users; (c) a third-party platform revokes or restricts API access; or (d) we discontinue the Service or your underlying client engagement ends.</li>
  <li><strong>Effect of Termination:</strong> Upon termination, your right to access the Service immediately ceases. Deleting a connection or account permanently removes associated OAuth tokens and synced reporting records as described in our <a href="/privacy">Privacy Policy</a>, subject to legal retention obligations and append-only security audit logs. Sections 5, 6, 9, 10, 11, 12, 14, and 15 survive termination.</li>
</ul>

<h2>10. Disclaimers of Warranties</h2>
<div class="box">
  <p style="margin:0">THE SERVICE, ALL CONNECTORS, REPORTS, EXPORTS, AND ANY OPTIONAL AI OR BETA FEATURES ARE PROVIDED ON AN <strong>"AS IS"</strong> AND <strong>"AS AVAILABLE"</strong> BASIS WITHOUT WARRANTIES OF ANY KIND, WHETHER EXPRESS, IMPLIED, STATUTORY, OR OTHERWISE. TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, UNO MARKETING CREATIVE EXPRESSLY DISCLAIMS ALL IMPLIED WARRANTIES, INCLUDING WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, NON-INFRINGEMENT, QUIET ENJOYMENT, AND ACCURACY OR COMPLETENESS OF THIRD-PARTY PLATFORM DATA. WE DO NOT WARRANT THAT THE SERVICE WILL BE UNINTERRUPTED, ERROR-FREE, OR IMMUNE FROM THIRD-PARTY API OUTAGES, RATE LIMITS, OR REPORTING DISCREPANCIES.</p>
</div>

<h2>11. Limitation of Liability</h2>
<div class="box">
  <p style="margin:0 0 10px 0">TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, IN NO EVENT WILL UNO MARKETING CREATIVE OR ITS OFFICERS, DIRECTORS, EMPLOYEES, CONTRACTORS, OR AFFILIATES BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, EXEMPLARY, OR PUNITIVE DAMAGES, OR ANY LOSS OF PROFITS, REVENUE, GOODWILL, ADVERTISING SPEND, OR DATA, ARISING OUT OF OR RELATED TO THESE TERMS OR THE SERVICE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGES AND REGARDLESS OF THE LEGAL THEORY (CONTRACT, TORT, NEGLIGENCE, STRICT LIABILITY, OR OTHERWISE).</p>
  <p style="margin:0">TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, UNO MARKETING CREATIVE'S AGGREGATE CUMULATIVE LIABILITY FOR ALL CLAIMS ARISING OUT OF OR RELATING TO THESE TERMS OR THE SERVICE WILL NOT EXCEED THE GREATER OF: (A) THE FEES ACTUALLY PAID BY YOU TO UNO MARKETING CREATIVE SPECIFICALLY FOR ACCESS TO THE UNO DATA SERVICE DURING THE TWELVE (12) MONTHS IMMEDIATELY PRECEDING THE EVENT GIVING RISE TO LIABILITY, OR (B) ONE HUNDRED U.S. DOLLARS ($100 USD).</p>
</div>

<h2>12. Indemnification</h2>
<p>You agree to defend, indemnify, and hold harmless UNO Marketing Creative and its officers, directors, employees, and agents from and against any third-party claims, damages, liabilities, losses, and reasonable attorneys' fees arising out of or relating to: (a) your Customer Data or your connection of any third-party account without proper authority; (b) your breach of these Terms or violation of applicable law or third-party platform policies; or (c) your use of exported data or AI-generated outputs outside the Service.</p>

<h2>13. Changes to These Terms</h2>
<p>We may update these Terms from time to time to reflect changes in the Service, legal requirements, or third-party platform policies. When we make material changes, we will update the "Last Updated" date at the top of this page and, where appropriate, notify workspace administrators via email or an in-app notice. Your continued use of the Service after updated Terms take effect constitutes your acceptance of the revised Terms.</p>

<h2>14. Governing Law &amp; Dispute Resolution</h2>
<p>These Terms and any dispute arising out of or relating to these Terms or the Service are governed by the laws of the State of California, United States, without regard to its conflict-of-laws rules. Before initiating formal legal proceedings, both parties agree to attempt in good faith to resolve any dispute informally by contacting <a href="mailto:support@unomarketing.net">support@unomarketing.net</a> for at least thirty (30) days. Subject to applicable law, any unresolved dispute shall be brought exclusively in the state or federal courts located in Los Angeles County, California, and each party consents to personal jurisdiction and venue in those courts.</p>

<h2>15. General Provisions &amp; Contact</h2>
<ul>
  <li><strong>Entire Agreement:</strong> Together with our <a href="/privacy">Privacy Policy</a> and any separately executed written MSA or order form with UNO Marketing Creative, these Terms constitute the entire agreement regarding the Service.</li>
  <li><strong>Severability &amp; Waiver:</strong> If any provision of these Terms is held unenforceable, that provision will be enforced to the maximum extent permissible and the remaining provisions will remain in full force and effect. Failure to enforce any right or provision does not constitute a waiver.</li>
  <li><strong>Assignment:</strong> You may not assign or transfer these Terms without our prior written consent. We may assign these Terms in connection with a merger, acquisition, corporate reorganization, or sale of substantially all assets.</li>
  <li><strong>Force Majeure:</strong> Neither party is liable for delays or failures caused by events beyond its reasonable control, including third-party cloud, DNS, or social/ad platform API outages.</li>
  <li><strong>Contact:</strong> Questions about these Terms may be directed to UNO Marketing Creative at <a href="mailto:support@unomarketing.net">support@unomarketing.net</a>.</li>
</ul>`,
      })
    );
  });

  const waitlistLimiter = createRateLimiter({
    db: repo.db,
    keyPrefix: 'waitlist_public',
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Too many waitlist submissions. Please wait 15 minutes and try again.',
  });

  const waitlistSubmitSchema = z.object({
    email: z.string().trim().email('Please enter a valid work email address.').max(200),
    name: z.string().trim().max(120).optional(),
    company: z.string().trim().max(160).optional(),
    useCase: z.string().trim().max(120).optional(),
    source: z.string().trim().max(64).optional(),
    notes: z.string().trim().max(1000).optional(),
  });

  app.post('/api/public/waitlist', waitlistLimiter, async (req, res) => {
    try {
      const parsed = waitlistSubmitSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Please enter a valid email address.' });
      }
      const { entry, alreadyRegistered } = await repo.auth.submitWaitlistEntry(parsed.data);

      // Fire-and-forget confirmation and admin alert when email delivery is configured.
      if (!alreadyRegistered && config.email.resendApiKey) {
        void sendWaitlistConfirmationEmail(config, {
          to: entry.email,
          name: entry.name,
          company: entry.company,
        }).catch(() => {});
        void sendWaitlistAdminNotificationEmail(config, {
          to: 'support@unomarketing.net',
          applicantEmail: entry.email,
          name: entry.name,
          company: entry.company,
          useCase: entry.useCase,
          source: entry.source,
          notes: entry.notes,
        }).catch(() => {});
      }

      return res.status(alreadyRegistered ? 200 : 201).json({
        ok: true,
        alreadyRegistered,
        message: alreadyRegistered
          ? 'You are already on the waitlist. We will email you when your invitation is ready.'
          : 'You are on the waitlist! Our team reviews requests individually and will email you when your invite is ready.',
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to join the waitlist right now.' });
    }
  });

  function resolveLookerConnectUrl(): string | null {
    const deploymentId = (process.env.LOOKER_CONNECTOR_DEPLOYMENT_ID || '').trim();
    if (!/^[A-Za-z0-9_-]{10,200}$/.test(deploymentId)) return null;
    return `https://lookerstudio.google.com/datasources/create?connectorId=${encodeURIComponent(deploymentId)}`;
  }

  // Stateless opaque-origin sandbox host for AI dashboards.
  // Served as its own HTTP document with AI_SANDBOX_CSP_POLICY so parent script-src 'self'
  // never blocks the dashboard's window.UNO bootstrap, inline scripts, or Chart.js CDN,
  // while sandbox="allow-scripts allow-modals" (no allow-same-origin) keeps it completely isolated.
  const aiSandboxHostHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>UNO Data Sandbox</title>
</head>
<body>
<script>
(function () {
  var params = new URLSearchParams(window.location.search);
  var token = params.get('t') || '';
  if (!/^[a-f0-9]{16,64}$/i.test(token)) return;
  var mounted = false;
  var readyTimer = null;

  function notifyReady() {
    if (mounted) return;
    try {
      window.parent.postMessage({ type: 'uno:sandbox-ready', token: token }, '*');
    } catch (_e) {}
  }

  window.addEventListener('message', function (e) {
    if (mounted) return;
    if (e.source !== window.parent) return;
    var msg = e.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type !== 'uno:sandbox-mount' || msg.token !== token) return;
    if (typeof msg.html !== 'string' || !msg.html) return;
    mounted = true;
    if (readyTimer) clearInterval(readyTimer);
    document.open();
    document.write(msg.html);
    document.close();
  });

  notifyReady();
  readyTimer = setInterval(function () {
    if (mounted) { clearInterval(readyTimer); return; }
    notifyReady();
  }, 150);
  setTimeout(function () {
    if (readyTimer) clearInterval(readyTimer);
  }, 8000);
})();
</script>
</body>
</html>`;

  app.get('/api/ai-sandbox-host', (_req, res) => {
    return res.type('html').send(aiSandboxHostHtml);
  });

  app.get('/api/public/looker-studio', (_req, res) => {
    const connectUrl = resolveLookerConnectUrl();
    return res.json({ configured: Boolean(connectUrl), connectUrl });
  });

  // Serve the React SPA (PublicSite Looker Studio view) so browsers get the exact site design,
  // with a semantic <noscript> block so non-JS reviewers still see all required links and details.
  app.get('/looker-studio', (_req, res) => {
    const connectUrl = resolveLookerConnectUrl();
    const fallbackHtml = `<main id="looker-studio-info"><h1>UNO Data for Looker Studio</h1><p>Connect Meta Ads, Google Ads, Google Analytics 4, Search Console, LinkedIn, TikTok, YouTube Analytics, and more into Looker Studio. Sign in once, choose one or multiple platforms (including All paid ad platforms) and accounts from dropdowns, and report on over 130 normalized fields.</p>${connectUrl ? `<p><a href="${connectUrl}">Open in Looker Studio</a></p>` : ''}<p><strong>Account access (invite-only):</strong> An active UNO Data account is required to use this connector. New to UNO Data? <a href="/waitlist?source=looker-studio">Sign up for the waitlist</a> to request access. Already invited? Sign in at <a href="/login">data.unomarketing.net/login</a>.</p><section id="support"><h2>Support</h2><p>Email <a href="mailto:support@unomarketing.net">support@unomarketing.net</a> for assistance (1 business day response). Review our <a href="/privacy">Privacy Policy</a> and <a href="/terms">Terms of Service</a>.</p></section></main>`;
    const indexHtmlPath = path.resolve(process.cwd(), 'dist/web/index.html');
    if (fs.existsSync(indexHtmlPath)) {
      let html = fs.readFileSync(indexHtmlPath, 'utf8');
      html = html.replace(/<title>[^<]*<\/title>/i, '<title>UNO Data for Looker Studio</title>');
      html = html.replace(/<\/body>/i, `<noscript>${fallbackHtml}</noscript></body>`);
      return res.type('html').send(html);
    }
    return res.type('html').send(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><title>UNO Data for Looker Studio</title></head><body>${fallbackHtml}</body></html>`);
  });

  app.get(['/waitlist', '/request-access'], (_req, res) => {
    const waitlistFallback = `<main id="waitlist-info"><h1>Join the UNO Data Waitlist</h1><p>UNO Data is currently invite-only for marketing teams, agencies, and client reporting workspaces. Submit your work email on this page to request an invitation, or email <a href="mailto:support@unomarketing.net">support@unomarketing.net</a> for active client access.</p><p>Already have an account? <a href="/login">Sign in to UNO Data</a>. Using Looker Studio? <a href="/looker-studio">View the Looker Studio connector overview</a>.</p><p><a href="/privacy">Privacy Policy</a> &middot; <a href="/terms">Terms of Service</a></p></main>`;
    return sendSpaWithFallback(res, {
      title: 'Join the Waitlist - UNO Data',
      fallbackHtml: waitlistFallback,
    });
  });

  function sendSpaWithFallback(
    res: express.Response,
    opts: { title: string; fallbackHtml: string; noindex?: boolean }
  ) {
    const indexHtmlPath = path.resolve(process.cwd(), 'dist/web/index.html');
    if (fs.existsSync(indexHtmlPath)) {
      let html = fs.readFileSync(indexHtmlPath, 'utf8');
      html = html.replace(/<title>[^<]*<\/title>/i, `<title>${opts.title}</title>`);
      if (opts.noindex) {
        html = html.replace(
          /<\/head>/i,
          `<meta name="robots" content="noindex,nofollow" /></head>`
        );
      }
      html = html.replace(/<\/body>/i, `<noscript>${opts.fallbackHtml}</noscript></body>`);
      return res.type('html').send(html);
    }
    const robotsMeta = opts.noindex ? '<meta name="robots" content="noindex,nofollow" />' : '';
    return res
      .type('html')
      .send(
        `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" />${robotsMeta}<title>${opts.title}</title></head><body>${opts.fallbackHtml}</body></html>`
      );
  }

  app.get(['/docs/mcp', '/mcp-docs'], (_req, res) => {
    const baseUrl = config.appUrl.replace(/\/+$/, '');
    const mcpFallback = `<main id="mcp-developer-docs"><h1>UNO Data Remote MCP Server &amp; API Reference</h1><p>Connect AI assistants, workflow orchestrators, and internal tools to UNO Data via Streamable HTTP MCP or REST API v1.</p><h2>Endpoints</h2><ul><li>Primary MCP URL: <code>${baseUrl}/mcp</code> (no redirects)</li><li>OAuth Authorization Server Metadata (RFC 8414): <code>${baseUrl}/.well-known/oauth-authorization-server</code></li><li>Protected Resource Metadata (RFC 9728): <code>${baseUrl}/.well-known/oauth-protected-resource</code></li><li>Dynamic Client Registration (RFC 7591): <code>${baseUrl}/oauth/register</code></li><li>Authorization / Token / Revoke: <code>${baseUrl}/oauth/authorize</code>, <code>${baseUrl}/oauth/token</code>, <code>${baseUrl}/oauth/revoke</code></li></ul><h2>Authentication</h2><p>Supports OAuth 2.1 (Authorization Code + PKCE S256 + RFC 7591 DCR) and scoped API keys via <code>Authorization: Bearer YOUR_KEY</code> or <code>x-api-key</code>.</p><h2>MCP Tools (13)</h2><ul><li>list_accounts</li><li>get_overview</li><li>query_metrics</li><li>query_breakdowns</li><li>list_supported_connectors</li><li>get_attribution_summary</li><li>get_creative_fatigue</li><li>get_anomalies_and_pacing</li><li>export_mmm_dataset</li><li>list_dashboards</li><li>get_dashboard_summary</li><li>upsert_ai_dashboard</li><li>trigger_sync</li></ul><h2>MCP Resources (2)</h2><ul><li>uno://accounts</li><li>uno://schema</li></ul><h2>REST API v1</h2><ul><li>GET /api/v1/all</li><li>GET /api/v1/:connector</li><li>GET /api/v1/breakdowns</li><li>GET /api/v1/attribution</li><li>GET /api/v1/creative-fatigue</li><li>GET /api/v1/anomalies</li><li>GET /api/v1/mmm-export</li><li>POST /api/v1/surveys/ingest</li></ul><p>Access is invite-only. Technical contact: <a href="mailto:support@unomarketing.net">support@unomarketing.net</a>.</p></main>`;
    return sendSpaWithFallback(res, {
      title: 'UNO Data MCP & API Reference',
      fallbackHtml: mcpFallback,
      noindex: true,
    });
  });

  // Auth routes (public, with brute-force rate limits on login, MFA, signup, password reset, claim-owner, and email verify)
  app.use('/api/auth/login', authLoginLimiter);
  app.use('/api/auth/passkey/login', authLoginLimiter);
  app.use('/api/auth/mfa/verify-login', authMfaLimiter);
  app.use('/api/auth/mfa/disable', authMfaLimiter);
  app.use('/api/auth/reset-password', authResetLimiter);
  app.use('/api/auth/claim-owner', authResetLimiter);
  app.use('/api/auth/signup', authSignupLimiter);
  app.use('/api/auth/forgot-password', authForgotLimiter);
  app.use('/api/auth/verify-email', authVerifyLimiter);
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
  app.use('/api/budgets', authGuard, createBudgetsRouter(repo, config));
  app.use('/api', authGuard, createOverviewRouter(repo, config, scheduler));

  // Serve built React SPA in production
  const webDist = path.resolve(process.cwd(), 'dist/web');
  if (fs.existsSync(webDist)) {
    const assetsDir = path.join(webDist, 'assets');
    if (fs.existsSync(assetsDir)) {
      app.use(
        '/assets',
        express.static(assetsDir, {
          immutable: true,
          maxAge: '365d',
        })
      );
    }
    app.use(express.static(webDist, { maxAge: '1h' }));
    const KNOWN_EXACT_SPA_PATHS = new Set([
      '/',
      '/platform',
      '/connectors',
      '/reporting',
      '/reports',
      '/attribution-overview',
      '/security',
      '/looker-studio',
      '/waitlist',
      '/request-access',
      '/docs/mcp',
      '/mcp-docs',
      '/login',
      '/signin',
      '/signup',
      '/register',
      '/forgot-password',
      '/reset-password',
      '/verify-email',
      '/attribution',
      '/ai-dashboards',
      '/ai',
      '/dashboards',
      '/sources',
      '/apiandexplore',
      '/api-explorer',
      '/api',
      '/destinations',
      '/schedules',
      '/team',
      '/account',
      '/help',
      '/guides',
      '/settings',
      '/super-admin',
      '/privacy',
      '/terms',
    ]);
    const KNOWN_SPA_PREFIXES = ['/invite/', '/d/', '/help/', '/attribution/', '/ai-dashboards/', '/ai/', '/dashboards/'];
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
      const normalized = req.path.replace(/\/+$/, '').toLowerCase() || '/';
      const isKnown =
        KNOWN_EXACT_SPA_PATHS.has(normalized) ||
        KNOWN_SPA_PREFIXES.some((prefix) => normalized.startsWith(prefix));
      if (!isKnown) {
        return res.status(404).sendFile(path.join(webDist, 'index.html'));
      }
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  app.use(finalErrorHandler);

  return { app, syncEngine, scheduler };
}
