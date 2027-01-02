import crypto from 'node:crypto';
import express, { Router, type Request, type Response } from 'express';
import type { AppConfig } from '../config.js';
import { signSessionToken, timingSafeStringEqual } from '../crypto.js';
import { DEFAULT_WORKSPACE_ID } from '../db/auth-repository.js';
import { isBuiltInLookerClient, verifyPkceS256 } from '../db/mcp-oauth-repository.js';
import type { Repository } from '../db/repository.js';
import { buildMainCspHeader } from '../middleware/security.js';
import {
  getSessionTtlDays,
  isLegacyAdminEnabled,
  parseCookies,
  requireAdminOrOwner,
  resolveRequestAuth,
  setMfaTicketCookie,
  setUserSessionCookie,
  signMfaTicket,
} from './auth.js';

const LEGACY_COOKIE_NAME = 'uno_data_session';
const OAUTH_CSRF_COOKIE_NAME = 'uno_oauth_csrf';
const ALLOWED_CUSTOM_REDIRECT_SCHEMES = new Set([
  'cursor:',
  'vscode:',
  'vscode-insiders:',
  'claude:',
  'chatgpt:',
  'windsurf:',
  'zed:',
  'raycast:',
]);

const SUPPORTED_MCP_SCOPES = [
  'mcp:read',
  'mcp:write',
  'metrics:read',
  'dashboards:read',
  'dashboards:write',
  'sync:write',
];

function escapeHtml(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getBaseUrl(config: AppConfig): string {
  return config.appUrl.replace(/\/+$/, '');
}

function isAllowedRedirectUri(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    const proto = parsed.protocol.toLowerCase();
    if (proto === 'https:') {
      return Boolean(parsed.hostname);
    }
    if (proto === 'http:') {
      const host = parsed.hostname.toLowerCase();
      return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
    }
    return ALLOWED_CUSTOM_REDIRECT_SCHEMES.has(proto);
  } catch {
    return false;
  }
}

function issueOAuthCsrfToken(res: Response): string {
  const token = crypto.randomBytes(24).toString('base64url');
  const isProd = process.env.NODE_ENV === 'production';
  res.append(
    'Set-Cookie',
    `${OAUTH_CSRF_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/oauth; HttpOnly; SameSite=Lax; Max-Age=900${isProd ? '; Secure' : ''}`
  );
  return token;
}

function verifyOAuthCsrf(req: Request, bodyToken: unknown): boolean {
  const fetchSite = typeof req.headers['sec-fetch-site'] === 'string' ? req.headers['sec-fetch-site'].toLowerCase() : '';
  if (fetchSite === 'cross-site') return false;
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[OAUTH_CSRF_COOKIE_NAME] || '';
  const formToken = typeof bodyToken === 'string' ? bodyToken.trim() : '';
  // Require token match whenever a CSRF cookie is present (browsers always receive it on GET /oauth/authorize).
  if (cookieToken) {
    return Boolean(formToken) && timingSafeStringEqual(formToken, cookieToken);
  }
  return true;
}

function parseClientAuth(req: Request): { clientId: string; clientSecret: string | null } {
  const authHeader = req.headers.authorization || '';
  if (authHeader.toLowerCase().startsWith('basic ')) {
    try {
      const decoded = Buffer.from(authHeader.slice(6).trim(), 'base64').toString('utf8');
      const idx = decoded.indexOf(':');
      if (idx >= 0) {
        return {
          clientId: decodeURIComponent(decoded.slice(0, idx)),
          clientSecret: decodeURIComponent(decoded.slice(idx + 1)),
        };
      }
    } catch {
      // fall through to body params
    }
  }
  const body = (req.body || {}) as Record<string, unknown>;
  return {
    clientId: typeof body.client_id === 'string' ? body.client_id.trim() : '',
    clientSecret: typeof body.client_secret === 'string' ? body.client_secret : null,
  };
}

function buildRedirectWithParams(baseUri: string, params: Record<string, string | undefined>): string {
  const url = new URL(baseUri);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      url.searchParams.set(k, v);
    }
  }
  return url.toString();
}

function renderOAuthPage(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)} | UNO Data</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,600&family=IBM+Plex+Mono:wght@500;600&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px 16px;
      background: #FBF1E7;
      color: #241C1A;
      font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .card {
      width: 100%;
      max-width: 460px;
      background: #FFFCF8;
      border: 1px solid #241C1A1A;
      border-radius: 18px;
      padding: 28px 28px 24px;
      box-shadow: 0 20px 44px -10px #1C161324;
    }
    .brand {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 18px;
    }
    .brand img { height: 34px; width: auto; display: block; }
    .pill {
      font-family: 'IBM Plex Mono', monospace;
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      padding: 4px 9px;
      border-radius: 999px;
      background: #1F6B5C1F;
      color: #1F6B5C;
    }
    h1 {
      margin: 0 0 6px;
      font-family: 'Fraunces', Georgia, serif;
      font-size: 24px;
      font-weight: 600;
      line-height: 1.2;
      color: #1C1613;
    }
    p.sub {
      margin: 0 0 18px;
      font-size: 13.5px;
      line-height: 1.5;
      color: #594C46;
    }
    .client-box {
      background: #F6EFE7;
      border: 1px solid #241C1A14;
      border-radius: 12px;
      padding: 12px 14px;
      margin-bottom: 16px;
      font-size: 13px;
    }
    .client-box strong { display: block; color: #1C1613; font-size: 14px; }
    .client-box span { color: #6E6058; font-size: 12px; font-family: 'IBM Plex Mono', monospace; }
    .field { margin-bottom: 14px; }
    label {
      display: block;
      font-size: 12.5px;
      font-weight: 600;
      color: #3D332E;
      margin-bottom: 6px;
    }
    input[type="email"], input[type="password"], select {
      width: 100%;
      padding: 10px 12px;
      border: 1px solid #241C1A33;
      border-radius: 10px;
      background: #FFFFFF;
      color: #241C1A;
      font: inherit;
      font-size: 14px;
    }
    input:focus, select:focus {
      outline: none;
      border-color: #1F6B5C;
      box-shadow: 0 0 0 3px #1F6B5C24;
    }
    .alert-err {
      background: #FA6F6124;
      border: 1px solid #C43B2E40;
      color: #B42E22;
      padding: 10px 12px;
      border-radius: 10px;
      font-size: 13px;
      margin-bottom: 14px;
    }
    .btn {
      width: 100%;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 12px 16px;
      border-radius: 10px;
      border: none;
      font: inherit;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      text-decoration: none;
    }
    .btn-primary { background: #1C1613; color: #FFFCF8; }
    .btn-primary:hover { background: #2D2420; }
    .btn-secondary {
      background: #FFFFFF;
      color: #241C1A;
      border: 1px solid #241C1A33;
    }
    .btn-secondary:hover { background: #FAF5EF; }
    .btn-row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 16px; }
    .divider {
      display: flex;
      align-items: center;
      gap: 10px;
      color: #8A7B72;
      font-size: 12px;
      margin: 14px 0;
    }
    .divider::before, .divider::after {
      content: '';
      flex: 1;
      height: 1px;
      background: #241C1A1A;
    }
    .meta-note {
      margin-top: 14px;
      padding-top: 12px;
      border-top: 1px solid #241C1A14;
      font-size: 12px;
      color: #7A6B63;
      line-height: 1.5;
    }
    .scope-list {
      margin: 0 0 14px;
      padding: 0 0 0 18px;
      font-size: 13px;
      color: #4D403A;
      line-height: 1.6;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">
      <img src="/uno-data-logo-light.png" alt="UNO Data" />
      <span class="pill">MCP OAuth 2.1</span>
    </div>
    ${bodyHtml}
  </div>
</body>
</html>`;
}

/**
 * RFC 9728 Protected Resource Metadata + RFC 8414 Authorization Server Metadata.
 * Mounted at `/.well-known` with open CORS so Claude, ChatGPT, Grok, Cursor, and VS Code can auto-discover OAuth.
 */
export function createMcpOAuthWellKnownRouter(config: AppConfig): Router {
  const router = Router();
  const baseUrl = getBaseUrl(config);

  const sendProtectedResource = (resourcePath: string) => (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json({
      resource: `${baseUrl}${resourcePath}`,
      authorization_servers: [baseUrl],
      bearer_methods_supported: ['header'],
      scopes_supported: SUPPORTED_MCP_SCOPES,
    });
  };

  router.get('/oauth-protected-resource', sendProtectedResource('/mcp'));
  router.get('/oauth-protected-resource/mcp', sendProtectedResource('/mcp'));
  router.get('/oauth-protected-resource/api/mcp', sendProtectedResource('/api/mcp'));

  router.get('/oauth-authorization-server', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json({
      issuer: baseUrl,
      authorization_endpoint: `${baseUrl}/oauth/authorize`,
      token_endpoint: `${baseUrl}/oauth/token`,
      registration_endpoint: `${baseUrl}/oauth/register`,
      revocation_endpoint: `${baseUrl}/oauth/revoke`,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      scopes_supported: SUPPORTED_MCP_SCOPES,
      service_documentation: `${baseUrl}/security`,
    });
  });

  return router;
}

/**
 * OAuth 2.1 Authorization Server endpoints mounted at `/oauth`.
 */
export function createMcpOAuthRouter(repo: Repository, config: AppConfig): Router {
  const router = Router();
  router.use(express.urlencoded({ extended: false }));

  // ---------------------------------------------------------------------------
  // RFC 7591 Dynamic Client Registration: POST /oauth/register
  // ---------------------------------------------------------------------------
  router.post('/register', async (req, res) => {
    try {
      const countRes = await repo.db.query<{ cnt: string }>(
        'SELECT COUNT(*)::text AS cnt FROM mcp_oauth_clients'
      );
      if (Number(countRes.rows[0]?.cnt || 0) >= 500) {
        return res.status(429).json({
          error: 'too_many_clients',
          error_description: 'Maximum registered OAuth clients reached. Contact your administrator.',
        });
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const rawRedirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
      const redirectUris = rawRedirectUris
        .map((u) => (typeof u === 'string' ? u.trim() : ''))
        .filter(Boolean);

      if (redirectUris.length === 0) {
        return res.status(400).json({
          error: 'invalid_client_metadata',
          error_description: 'At least one redirect_uri is required.',
        });
      }
      if (redirectUris.length > 10) {
        return res.status(400).json({
          error: 'invalid_client_metadata',
          error_description: 'At most 10 redirect_uris are permitted.',
        });
      }
      for (const uri of redirectUris) {
        if (!isAllowedRedirectUri(uri)) {
          return res.status(400).json({
            error: 'invalid_redirect_uri',
            error_description: `Unsupported or insecure redirect_uri: ${uri}`,
          });
        }
      }

      const clientName =
        typeof body.client_name === 'string' && body.client_name.trim()
          ? body.client_name.trim().slice(0, 120)
          : 'MCP Assistant';
      const grantTypes = Array.isArray(body.grant_types)
        ? body.grant_types.map(String).filter((g) => g === 'authorization_code' || g === 'refresh_token')
        : ['authorization_code', 'refresh_token'];
      const responseTypes = Array.isArray(body.response_types)
        ? body.response_types.map(String).filter((r) => r === 'code')
        : ['code'];
      const tokenEndpointAuthMethod =
        typeof body.token_endpoint_auth_method === 'string'
          ? body.token_endpoint_auth_method.trim()
          : 'none';

      const { client, clientSecret } = await repo.mcpOAuth.registerClient({
        clientName,
        redirectUris,
        grantTypes: grantTypes.length > 0 ? grantTypes : ['authorization_code', 'refresh_token'],
        responseTypes: responseTypes.length > 0 ? responseTypes : ['code'],
        tokenEndpointAuthMethod,
      });

      return res.status(201).json({
        client_id: client.clientId,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        ...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
        client_name: client.clientName,
        redirect_uris: client.redirectUris,
        grant_types: client.grantTypes,
        response_types: client.responseTypes,
        token_endpoint_auth_method: client.tokenEndpointAuthMethod,
      });
    } catch (err) {
      return res.status(500).json({
        error: 'server_error',
        error_description: err instanceof Error ? err.message : 'Client registration failed',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // GET /oauth/authorize — Interactive Sign-In + Workspace Consent Screen
  // ---------------------------------------------------------------------------
  router.get('/authorize', async (req, res) => {
    try {
      const clientId = typeof req.query.client_id === 'string' ? req.query.client_id.trim() : '';
      const redirectUri = typeof req.query.redirect_uri === 'string' ? req.query.redirect_uri.trim() : '';
      const responseType = typeof req.query.response_type === 'string' ? req.query.response_type.trim() : '';
      const codeChallenge = typeof req.query.code_challenge === 'string' ? req.query.code_challenge.trim() : '';
      const codeChallengeMethod =
        typeof req.query.code_challenge_method === 'string' && req.query.code_challenge_method.trim()
          ? req.query.code_challenge_method.trim()
          : 'S256';
      const state = typeof req.query.state === 'string' ? req.query.state : '';
      const scope = typeof req.query.scope === 'string' && req.query.scope.trim() ? req.query.scope.trim() : 'mcp:read';
      const resource = typeof req.query.resource === 'string' ? req.query.resource.trim() : '';
      const loginError = typeof req.query.login_error === 'string' ? req.query.login_error : '';

      if (!clientId || !redirectUri) {
        return res.status(400).type('html').send(
          renderOAuthPage(
            'Invalid Authorization Request',
            '<h1>Invalid request</h1><p class="sub">Missing required <code>client_id</code> or <code>redirect_uri</code> parameters.</p>'
          )
        );
      }

      const client = await repo.mcpOAuth.getClient(clientId);
      if (!client || !repo.mcpOAuth.isRedirectUriAllowed(client, redirectUri)) {
        return res.status(400).type('html').send(
          renderOAuthPage(
            'Unregistered Client',
            '<h1>Client verification failed</h1><p class="sub">This MCP client or redirect URI is not registered with UNO Data.</p>'
          )
        );
      }

      if (responseType !== 'code') {
        return res.redirect(
          buildRedirectWithParams(redirectUri, {
            error: 'unsupported_response_type',
            error_description: 'Only response_type=code is supported.',
            state,
          })
        );
      }

      if (!codeChallenge || codeChallengeMethod !== 'S256') {
        return res.redirect(
          buildRedirectWithParams(redirectUri, {
            error: 'invalid_request',
            error_description: 'PKCE code_challenge with code_challenge_method=S256 is required.',
            state,
          })
        );
      }

      const redirectHost = (() => {
        try {
          const u = new URL(redirectUri);
          return u.host || u.protocol;
        } catch {
          return redirectUri;
        }
      })();

      const auth = await resolveRequestAuth(req, repo, config);
      const returnUrl = new URL(req.originalUrl, 'http://localhost');
      returnUrl.searchParams.delete('login_error');
      const returnPath = `${returnUrl.pathname}${returnUrl.search}`;
      const csrfToken = issueOAuthCsrfToken(res);

      // Step A: User is not signed in -> render UNO Data sign-in form right inside the OAuth window
      if (!auth) {
        const googleEnabled = Boolean(
          (config.oauth.googleAuth?.clientId || config.oauth.google.clientId) &&
            (config.oauth.googleAuth?.clientSecret || config.oauth.google.clientSecret)
        );
        const googleUrl = `/api/auth/google/start?return_to=${encodeURIComponent(returnPath)}`;

        return res.status(200).type('html').send(
          renderOAuthPage(
            `Sign in to connect ${client.clientName}`,
            `
              <h1>Sign in to UNO Data</h1>
              <p class="sub">Sign in with your invited UNO Data account to authorize <strong>${escapeHtml(client.clientName)}</strong>.</p>
              <div class="client-box">
                <strong>${escapeHtml(client.clientName)}</strong>
                <span>${escapeHtml(redirectHost)}</span>
              </div>
              ${loginError ? `<div class="alert-err">${escapeHtml(loginError)}</div>` : ''}
              ${
                googleEnabled
                  ? `<a class="btn btn-secondary" href="${escapeHtml(googleUrl)}">Continue with Google</a>
                     <div class="divider"><span>or sign in with email</span></div>`
                  : ''
              }
              <form method="POST" action="/oauth/authorize/login">
                <input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}" />
                <input type="hidden" name="return_to" value="${escapeHtml(returnPath)}" />
                <div class="field">
                  <label for="uno-oauth-email">Work Email</label>
                  <input id="uno-oauth-email" name="email" type="email" placeholder="you@company.com" required autofocus />
                </div>
                <div class="field">
                  <label for="uno-oauth-pw">Password</label>
                  <input id="uno-oauth-pw" name="password" type="password" placeholder="Enter your password" required />
                </div>
                <button type="submit" class="btn btn-primary">Sign In &amp; Continue</button>
              </form>
              <div class="meta-note">
                UNO Data is invite-only. You will choose which workspace and permissions to grant on the next step.
              </div>
            `
          )
        );
      }

      // Step B: Signed in -> show workspace & scope consent screen
      const workspaces = auth.userId
        ? await repo.auth.listUserWorkspaces(auth.userId)
        : (await repo.auth.getWorkspaceById(auth.workspaceId, auth.role))
          ? [(await repo.auth.getWorkspaceById(auth.workspaceId, auth.role))!]
          : [];

      const activeWs =
        workspaces.find((w) => w.id === auth.workspaceId) ||
        workspaces[0] || {
          id: auth.workspaceId,
          name: 'UNO Workspace',
          role: auth.role,
          clientScope: auth.clientScope,
        };

      const isLooker = isBuiltInLookerClient(client.clientId);
      const requestedWrite = !isLooker && /\b(mcp:write|dashboards:write|sync:write|admin|\*)\b/i.test(scope);
      const canGrantWrite =
        auth.isSuperAdmin ||
        (activeWs.role !== 'viewer' && activeWs.role !== 'client');

      const wsOptionsHtml = workspaces
        .map((w) => {
          const selected = w.id === activeWs.id ? ' selected' : '';
          const roleNote = w.clientScope ? `${w.role} - ${w.clientScope}` : w.role;
          return `<option value="${escapeHtml(w.id)}"${selected}>${escapeHtml(w.name)} (${escapeHtml(roleNote)})</option>`;
        })
        .join('');

      // Allow Chrome/Safari/Firefox form-action redirect to the validated OAuth callback origin or native scheme
      try {
        const parsedCb = new URL(redirectUri);
        const target =
          parsedCb.protocol === 'https:' || parsedCb.protocol === 'http:'
            ? parsedCb.origin
            : parsedCb.protocol;
        res.setHeader('Content-Security-Policy', buildMainCspHeader({ extraFormAction: [target] }));
      } catch {
        // Default CSP already includes https://script.google.com
      }

      return res.status(200).type('html').send(
        renderOAuthPage(
          `Authorize ${client.clientName}`,
          `
            <h1>Authorize access</h1>
            <p class="sub">${
              isLooker
                ? 'Looker Studio is asking to read your marketing data so your reports can refresh automatically.'
                : `<strong>${escapeHtml(client.clientName)}</strong> is requesting access to your UNO Data MCP server.`
            }</p>
            <div class="client-box">
              <strong>${escapeHtml(client.clientName)}</strong>
              <span>Redirect: ${escapeHtml(redirectHost)}</span>
            </div>
            <form method="POST" action="/oauth/authorize">
              <input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}" />
              <input type="hidden" name="client_id" value="${escapeHtml(clientId)}" />
              <input type="hidden" name="redirect_uri" value="${escapeHtml(redirectUri)}" />
              <input type="hidden" name="code_challenge" value="${escapeHtml(codeChallenge)}" />
              <input type="hidden" name="code_challenge_method" value="${escapeHtml(codeChallengeMethod)}" />
              <input type="hidden" name="state" value="${escapeHtml(state)}" />
              <input type="hidden" name="resource" value="${escapeHtml(resource)}" />

              <div class="field">
                <label for="uno-oauth-ws">Workspace to Connect</label>
                <select id="uno-oauth-ws" name="workspace_id">
                  ${wsOptionsHtml}
                </select>
              </div>

              ${
                isLooker
                  ? '<input type="hidden" name="scope" value="mcp:read" />'
                  : `<div class="field">
                <label for="uno-oauth-scope">Permission Level</label>
                <select id="uno-oauth-scope" name="scope">
                  <option value="mcp:read"${!requestedWrite || !canGrantWrite ? ' selected' : ''}>Read-Only (Query metrics, breakdowns, attribution &amp; dashboards)</option>
                  ${
                    canGrantWrite
                      ? `<option value="mcp:read mcp:write"${requestedWrite ? ' selected' : ''}>Read &amp; Write (Also create/edit AI dashboards &amp; trigger syncs)</option>`
                      : ''
                  }
                </select>
              </div>`
              }

              <ul class="scope-list">
                ${isLooker ? '<li>Read-only: Looker Studio can view metrics but can never change your data or settings.</li>' : ''}
                <li>Strict workspace isolation: only data inside the selected workspace is accessible.</li>
                <li>Revoke this connection anytime inside UNO Data &rarr; API Keys &amp; Settings.</li>
              </ul>

              <div class="btn-row">
                <button type="submit" name="decision" value="deny" class="btn btn-secondary">Deny</button>
                <button type="submit" name="decision" value="approve" class="btn btn-primary">Approve Access</button>
              </div>
            </form>
            <div class="meta-note">
              Signed in as <strong>${escapeHtml(auth.email || auth.name || 'Workspace Admin')}</strong>.
            </div>
          `
        )
      );
    } catch (err) {
      return res.status(500).type('html').send(
        renderOAuthPage(
          'Authorization Error',
          `<h1>Unable to authorize</h1><p class="sub">${escapeHtml(err instanceof Error ? err.message : 'Unexpected server error')}</p>`
        )
      );
    }
  });

  // ---------------------------------------------------------------------------
  // POST /oauth/authorize/login — Inline sign-in handler for OAuth consent flow
  // ---------------------------------------------------------------------------
  router.post('/authorize/login', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawReturnTo = typeof body.return_to === 'string' ? body.return_to.trim() : '/oauth/authorize';
    const returnTo = rawReturnTo.startsWith('/oauth/authorize') && !rawReturnTo.startsWith('//')
      ? rawReturnTo
      : '/oauth/authorize';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!verifyOAuthCsrf(req, body.csrf_token)) {
      return res.status(403).type('html').send(
        renderOAuthPage('Request Blocked', '<h1>Invalid request</h1><p class="sub">CSRF verification failed. Please reload the authorization page and try again.</p>')
      );
    }

    const fail = (msg: string) => {
      const sep = returnTo.includes('?') ? '&' : '?';
      return res.redirect(303, `${returnTo}${sep}login_error=${encodeURIComponent(msg)}`);
    };

    try {
      if (email) {
        const user = await repo.auth.findUserByEmail(email);
        if (!user || !user.passwordHash || !repo.auth.verifyUserPassword(user, password)) {
          return fail('Invalid email or password.');
        }
        const workspaces = await repo.auth.listUserWorkspaces(user.id);
        const activeWorkspaceId = workspaces[0]?.id || DEFAULT_WORKSPACE_ID;

        // Never bypass TOTP MFA via the OAuth authorize login endpoint.
        if (user.mfaEnabled) {
          const mfaTicket = signMfaTicket(
            { userId: user.id, activeWorkspaceId, exp: Date.now() + 5 * 60_000, returnTo },
            config
          );
          setMfaTicketCookie(res, mfaTicket, 300);
          return res.redirect(303, '/login?mfa=1');
        }

        await repo.auth.recordUserLogin(user.id);
        const ttlDays = getSessionTtlDays(config);
        const { rawToken } = await repo.auth.createSession({
          userId: user.id,
          activeWorkspaceId,
          userAgent: req.headers['user-agent'],
          ipAddress: req.ip,
          ttlDays,
        });
        setUserSessionCookie(res, rawToken, ttlDays);
        return res.redirect(303, returnTo);
      }

      if (isLegacyAdminEnabled(config) && config.adminPassword && password && timingSafeStringEqual(password, config.adminPassword)) {
        const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
        const token = signSessionToken(config.adminPassword, expiresAt);
        const isProd = process.env.NODE_ENV === 'production';
        res.setHeader(
          'Set-Cookie',
          `${LEGACY_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 86400}${isProd ? '; Secure' : ''}`
        );
        return res.redirect(303, returnTo);
      }

      return fail('Please enter your email address and password.');
    } catch (err) {
      return fail(err instanceof Error ? err.message : 'Sign-in failed.');
    }
  });

  // ---------------------------------------------------------------------------
  // POST /oauth/authorize — Approve or Deny consent and redirect with code
  // ---------------------------------------------------------------------------
  router.post('/authorize', async (req, res) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      if (!verifyOAuthCsrf(req, body.csrf_token)) {
        return res.status(403).type('html').send(
          renderOAuthPage('Request Blocked', '<h1>Invalid request</h1><p class="sub">CSRF verification failed. Please reload the authorization page and try again.</p>')
        );
      }
      const clientId = typeof body.client_id === 'string' ? body.client_id.trim() : '';
      const redirectUri = typeof body.redirect_uri === 'string' ? body.redirect_uri.trim() : '';
      const codeChallenge = typeof body.code_challenge === 'string' ? body.code_challenge.trim() : '';
      const codeChallengeMethod =
        typeof body.code_challenge_method === 'string' && body.code_challenge_method.trim()
          ? body.code_challenge_method.trim()
          : 'S256';
      const state = typeof body.state === 'string' ? body.state : '';
      const resource = typeof body.resource === 'string' ? body.resource.trim() : '';
      const decision = typeof body.decision === 'string' ? body.decision : 'deny';
      const selectedWorkspaceId = typeof body.workspace_id === 'string' ? body.workspace_id.trim() : '';
      const requestedScope = typeof body.scope === 'string' && body.scope.trim() ? body.scope.trim() : 'mcp:read';

      const client = await repo.mcpOAuth.getClient(clientId);
      if (!client || !repo.mcpOAuth.isRedirectUriAllowed(client, redirectUri)) {
        return res.status(400).type('html').send(
          renderOAuthPage(
            'Invalid Client',
            '<h1>Client verification failed</h1><p class="sub">This MCP client or redirect URI is invalid.</p>'
          )
        );
      }

      if (decision !== 'approve') {
        return res.redirect(
          302,
          buildRedirectWithParams(redirectUri, {
            error: 'access_denied',
            error_description: 'The user denied the authorization request.',
            state,
          })
        );
      }

      const auth = await resolveRequestAuth(req, repo, config);
      if (!auth) {
        return res.redirect(
          302,
          buildRedirectWithParams(redirectUri, {
            error: 'access_denied',
            error_description: 'Session expired. Please sign in and try again.',
            state,
          })
        );
      }

      // Verify user has access to the chosen workspace and cap permissions to their role
      let workspaceId = selectedWorkspaceId || auth.workspaceId;
      let effectiveRole = auth.role;
      let effectiveClientScope = auth.clientScope;

      if (auth.userId) {
        const membership = await repo.auth.getMembership(workspaceId, auth.userId);
        if (membership) {
          effectiveRole = membership.role;
          effectiveClientScope = membership.clientScope;
        } else if (!auth.isSuperAdmin) {
          workspaceId = auth.workspaceId;
        }
      }

      const policy = await repo.auth.getWorkspaceSecurityPolicy(workspaceId);
      if (
        policy.requireMfaForAdmins &&
        (effectiveRole === 'owner' || effectiveRole === 'admin' || auth.isSuperAdmin) &&
        auth.mode === 'user_session' &&
        !auth.mfaEnabled
      ) {
        return res.redirect(
          302,
          buildRedirectWithParams(redirectUri, {
            error: 'access_denied',
            error_description: 'This workspace requires MFA (TOTP or passkey) for administrators before authorizing OAuth access.',
            state,
          })
        );
      }

      if (!isBuiltInLookerClient(client.clientId)) {
        if (policy.allowMcpAccess === false) {
          return res.redirect(
            302,
            buildRedirectWithParams(redirectUri, {
              error: 'access_denied',
              error_description: 'MCP access is disabled by this workspace security policy.',
              state,
            })
          );
        }
      }

      const allowWrite =
        auth.isSuperAdmin || (effectiveRole !== 'viewer' && effectiveRole !== 'client');
      const wantsWrite = !isBuiltInLookerClient(client.clientId) && /\bmcp:write\b/i.test(requestedScope);
      const grantedScope = allowWrite && wantsWrite ? 'mcp:read mcp:write' : 'mcp:read';
      const allowedClients =
        effectiveRole === 'client' && !auth.isSuperAdmin && effectiveClientScope
          ? [effectiveClientScope]
          : [];

      const code = await repo.mcpOAuth.createAuthorizationCode({
        clientId: client.clientId,
        userId: auth.userId,
        workspaceId,
        redirectUri,
        codeChallenge,
        codeChallengeMethod,
        scope: grantedScope,
        allowedClients,
        resource: resource || null,
      });

      return res.redirect(
        302,
        buildRedirectWithParams(redirectUri, {
          code,
          state,
        })
      );
    } catch (err) {
      return res.status(500).type('html').send(
        renderOAuthPage(
          'Authorization Error',
          `<h1>Unable to complete authorization</h1><p class="sub">${escapeHtml(err instanceof Error ? err.message : 'Unexpected server error')}</p>`
        )
      );
    }
  });

  // ---------------------------------------------------------------------------
  // POST /oauth/token — Exchange authorization code (PKCE) or refresh token
  // ---------------------------------------------------------------------------
  router.post('/token', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const grantType = typeof body.grant_type === 'string' ? body.grant_type.trim() : '';
      const { clientId, clientSecret } = parseClientAuth(req);

      if (!clientId) {
        return res.status(400).json({
          error: 'invalid_client',
          error_description: 'Missing client_id.',
        });
      }

      const client = await repo.mcpOAuth.getClient(clientId);
      if (!client || !repo.mcpOAuth.verifyClientSecret(client, clientSecret)) {
        return res.status(401).json({
          error: 'invalid_client',
          error_description: 'Invalid client credentials.',
        });
      }

      if (grantType === 'authorization_code') {
        const code = typeof body.code === 'string' ? body.code.trim() : '';
        const redirectUri = typeof body.redirect_uri === 'string' ? body.redirect_uri.trim() : '';
        const codeVerifier = typeof body.code_verifier === 'string' ? body.code_verifier.trim() : '';

        if (!code || !redirectUri || !codeVerifier) {
          return res.status(400).json({
            error: 'invalid_request',
            error_description: 'code, redirect_uri, and code_verifier are required.',
          });
        }

        const storedCode = await repo.mcpOAuth.consumeAuthorizationCode(code);
        if (!storedCode) {
          return res.status(400).json({
            error: 'invalid_grant',
            error_description: 'Authorization code is invalid, expired, or already used.',
          });
        }
        if (storedCode.clientId !== client.clientId || storedCode.redirectUri !== redirectUri) {
          return res.status(400).json({
            error: 'invalid_grant',
            error_description: 'Authorization code does not match client_id or redirect_uri.',
          });
        }
        if (!verifyPkceS256(codeVerifier, storedCode.codeChallenge)) {
          return res.status(400).json({
            error: 'invalid_grant',
            error_description: 'PKCE code_verifier verification failed.',
          });
        }

        const issued = await repo.mcpOAuth.issueTokens({
          clientId: client.clientId,
          clientName: client.clientName,
          userId: storedCode.userId,
          workspaceId: storedCode.workspaceId,
          scope: storedCode.scope,
          allowedClients: storedCode.allowedClients,
        });

        return res.status(200).json({
          access_token: issued.accessToken,
          token_type: 'Bearer',
          expires_in: issued.expiresIn,
          refresh_token: issued.refreshToken,
          scope: issued.scope,
        });
      }

      if (grantType === 'refresh_token') {
        const refreshToken = typeof body.refresh_token === 'string' ? body.refresh_token.trim() : '';
        if (!refreshToken) {
          return res.status(400).json({
            error: 'invalid_request',
            error_description: 'refresh_token is required.',
          });
        }

        const rotated = await repo.mcpOAuth.rotateRefreshToken(refreshToken, client.clientId);
        if (!rotated) {
          return res.status(400).json({
            error: 'invalid_grant',
            error_description: 'Refresh token is invalid, expired, or revoked.',
          });
        }

        return res.status(200).json({
          access_token: rotated.accessToken,
          token_type: 'Bearer',
          expires_in: rotated.expiresIn,
          refresh_token: rotated.refreshToken,
          scope: rotated.scope,
        });
      }

      return res.status(400).json({
        error: 'unsupported_grant_type',
        error_description: 'Only authorization_code and refresh_token grant types are supported.',
      });
    } catch (err) {
      return res.status(500).json({
        error: 'server_error',
        error_description: err instanceof Error ? err.message : 'Token issuance failed',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // POST /oauth/revoke — RFC 7009 Token Revocation
  // ---------------------------------------------------------------------------
  router.post('/revoke', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    if (token) {
      await repo.mcpOAuth.revokeByRawToken(token).catch(() => {});
    }
    return res.status(200).json({ ok: true });
  });

  return router;
}

/**
 * Authenticated workspace API mounted at `/api/mcp-oauth` to list & revoke OAuth-connected MCP clients.
 */
export function createMcpOAuthAdminRouter(repo: Repository): Router {
  const router = Router();
  router.use(requireAdminOrOwner());

  router.get('/connections', async (req, res) => {
    try {
      const connections = await repo.mcpOAuth.listActiveConnections(req.auth!.workspaceId);
      return res.json({ connections });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list MCP OAuth apps' });
    }
  });

  router.delete('/connections/:id', async (req, res) => {
    try {
      const revoked = await repo.mcpOAuth.revokeConnectionById(req.params.id, req.auth!.workspaceId);
      if (!revoked) return res.status(404).json({ error: 'Connected MCP app not found.' });
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to revoke MCP OAuth app' });
    }
  });

  return router;
}
