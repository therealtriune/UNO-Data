import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const SAFE_REQ_ID_RE = /^[A-Za-z0-9._-]{6,100}$/;

/** Assigns or validates a correlation ID on every request and exposes it via X-Request-Id. */
export function requestCorrelationMiddleware(req: Request, res: Response, next: NextFunction) {
  const incoming = typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'].trim() : '';
  const id = SAFE_REQ_ID_RE.test(incoming) ? incoming : crypto.randomUUID();
  (req as Request & { requestId?: string }).requestId = id;
  res.setHeader('X-Request-Id', id);
  next();
}

/** Strict Content-Security-Policy for the main Vite React SPA (AI dashboards execute in the isolated /api/ai-sandbox-host frame). */
export function buildMainCspHeader(options?: { extraFormAction?: string[] }): string {
  const formActionSources = new Set([
    "'self'",
    'https://accounts.google.com',
    'https://login.salesforce.com',
    'https://script.google.com',
  ]);
  for (const src of options?.extraFormAction || []) {
    if (src && !/[;\s'"]/.test(src)) formActionSources.add(src);
  }
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    "connect-src 'self'",
    "frame-src 'self' blob: data:",
    "frame-ancestors 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    `form-action ${Array.from(formActionSources).join(' ')}`,
  ].join('; ');
}

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function isCookieAuthRoute(path: string): boolean {
  if (
    path.startsWith('/api/v1') ||
    path === '/mcp' ||
    path.startsWith('/mcp/') ||
    path === '/api/mcp' ||
    path.startsWith('/api/mcp/') ||
    path.startsWith('/oauth/') ||
    path === '/api/public/waitlist' ||
    path.startsWith('/api/public/dashboards')
  ) {
    return false;
  }
  return path.startsWith('/api/');
}

/**
 * Defense-in-depth CSRF check on cookie-authenticated state-changing management routes.
 * Complements SameSite=Lax cookies and restricted CORS.
 * Requests with Bearer Authorization headers or no browser Origin/Sec-Fetch-Site headers are allowed.
 */
export function createCsrfOriginGuard(allowedOrigins: Set<string>) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) return next();
    if (!isCookieAuthRoute(req.path)) return next();

    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    if (authHeader.toLowerCase().startsWith('bearer ')) return next();

    const fetchSite = typeof req.headers['sec-fetch-site'] === 'string' ? req.headers['sec-fetch-site'].toLowerCase() : '';
    if (fetchSite === 'cross-site') {
      return res.status(403).json({ error: 'Cross-site request blocked.' });
    }

    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    if (origin) {
      if (!allowedOrigins.has(origin)) {
        return res.status(403).json({ error: 'Request origin is not allowed.' });
      }
      return next();
    }

    return next();
  };
}

/** Returns a safe error string for clients on 500s without leaking SQL, stacks, or upstream secrets. */
export function safeClientErrorMessage(err: unknown, fallback = 'An unexpected server error occurred.'): string {
  if (process.env.NODE_ENV !== 'production') {
    return err instanceof Error ? err.message : fallback;
  }
  return fallback;
}

/** Express final error handler preventing stack traces or raw driver errors from reaching clients. */
export function finalErrorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  const requestId = (req as Request & { requestId?: string }).requestId || 'unknown';
  const statusRaw = (err as { status?: number; statusCode?: number })?.status ?? (err as { statusCode?: number })?.statusCode;
  const status = typeof statusRaw === 'number' && statusRaw >= 400 && statusRaw < 600 ? statusRaw : 500;

  if (status >= 500) {
    console.error(`[http:${requestId}]`, err instanceof Error ? err.message : String(err));
  }

  if (res.headersSent) return;
  if (status === 413) {
    return res.status(413).json({ error: 'Request payload is too large.', requestId });
  }
  if (status < 500) {
    const msg = err instanceof Error ? err.message : 'Invalid request.';
    return res.status(status).json({ error: msg, requestId });
  }
  return res.status(500).json({
    error: `An internal error occurred. Reference ID: ${requestId}`,
    requestId,
  });
}

/** Response interceptor in production that strips accidental raw 5xx error text from JSON responses. */
export function productionErrorSanitizer(req: Request, res: Response, next: NextFunction) {
  if (process.env.NODE_ENV !== 'production') return next();
  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (res.statusCode >= 500 && body && typeof body === 'object' && 'error' in body) {
      const requestId = (req as Request & { requestId?: string }).requestId || 'unknown';
      return originalJson({
        error: `An internal error occurred. Reference ID: ${requestId}`,
        requestId,
      });
    }
    return originalJson(body);
  }) as Response['json'];
  next();
}
