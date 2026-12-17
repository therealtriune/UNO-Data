import { Router, type Request, type Response, type NextFunction } from 'express';
import type { AppConfig } from '../config.js';
import { signSessionToken, timingSafeStringEqual, verifySessionToken } from '../crypto.js';

const COOKIE_NAME = 'uno_data_session';

function parseCookies(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    out[key] = val;
  }
  return out;
}

export function isAdminAuthenticated(req: Request, config: AppConfig): boolean {
  if (!config.adminPassword) return true;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token && timingSafeStringEqual(token, config.adminPassword)) return true;
  }
  const cookies = parseCookies(req.headers.cookie);
  return verifySessionToken(cookies[COOKIE_NAME], config.adminPassword);
}

export function requireAdmin(config: AppConfig) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (isAdminAuthenticated(req, config)) {
      return next();
    }
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
  };
}

export function createAuthRouter(config: AppConfig): Router {
  const router = Router();

  router.get('/status', (req, res) => {
    res.json({
      passwordProtected: Boolean(config.adminPassword),
      authenticated: isAdminAuthenticated(req, config),
    });
  });

  router.post('/login', (req, res) => {
    if (!config.adminPassword) {
      return res.json({ ok: true, authenticated: true });
    }
    const password = String(req.body?.password || '');
    if (!password || !timingSafeStringEqual(password, config.adminPassword)) {
      return res.status(401).json({ error: 'Invalid admin password.' });
    }

    const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
    const token = signSessionToken(config.adminPassword, expiresAt);
    const isProd = process.env.NODE_ENV === 'production';
    res.setHeader(
      'Set-Cookie',
      `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 86400}${isProd ? '; Secure' : ''}`
    );
    return res.json({ ok: true, authenticated: true });
  });

  router.post('/logout', (_req, res) => {
    res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    res.json({ ok: true });
  });

  return router;
}
