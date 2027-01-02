import crypto from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type { AuthStatusResponse, WorkspaceRole, WorkspaceSummary } from '../../shared/types.js';
import type { AppConfig } from '../config.js';
import {
  decryptJson,
  encryptJson,
  signSessionToken,
  timingSafeStringEqual,
  verifySessionToken,
} from '../crypto.js';
import { DEFAULT_WORKSPACE_ID } from '../db/auth-repository.js';
import type { Repository } from '../db/repository.js';
import { auditFromRequest, recordAuditEvent } from '../services/audit-service.js';
import { sendPasswordResetEmail, sendVerificationEmail } from '../services/email-service.js';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import {
  consumePasskeyChallenge,
  countUserPasskeys,
  createPasskeyChallenge,
  deletePasskey,
  findPasskeyByCredentialId,
  insertPasskey,
  isValidPasskeyCounterUpdate,
  listUserPasskeys,
  renamePasskey,
  resolveWebAuthnConfig,
  toPasskeySummary,
  updatePasskeyCounterAndLastUsed,
} from '../services/passkey-service.js';
import {
  buildOtpAuthUri,
  consumeRecoveryCode,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCodes,
  verifyTotpCode,
} from '../services/totp.js';

const LEGACY_COOKIE_NAME = 'uno_data_session';
const USER_COOKIE_NAME = 'uno_user_session';
export const MFA_TICKET_COOKIE_NAME = 'uno_mfa_ticket';
const EPHEMERAL_MFA_SECRET = crypto.randomBytes(32).toString('hex');

function mfaTicketSigningSecret(config: AppConfig): Buffer {
  const rootSecret = config.encryptionKey || config.adminPassword || EPHEMERAL_MFA_SECRET;
  return crypto.createHash('sha256').update(`uno-mfa-ticket-v1:${rootSecret}`).digest();
}

export function signMfaTicket(
  payload: { userId: string; activeWorkspaceId: string; exp: number; returnTo?: string; jti?: string },
  config: AppConfig
): string {
  const enriched = {
    userId: payload.userId,
    activeWorkspaceId: payload.activeWorkspaceId,
    exp: payload.exp,
    jti: payload.jti || crypto.randomBytes(12).toString('base64url'),
    ...(payload.returnTo ? { returnTo: payload.returnTo } : {}),
  };
  const body = Buffer.from(JSON.stringify(enriched), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', mfaTicketSigningSecret(config)).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyMfaTicket(
  ticket: string,
  config: AppConfig
): { userId: string; activeWorkspaceId: string; jti: string; returnTo?: string } | null {
  const parts = String(ticket || '').split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', mfaTicketSigningSecret(config)).update(body).digest('base64url');
  if (!timingSafeStringEqual(sig, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
      userId?: string;
      activeWorkspaceId?: string;
      exp?: number;
      jti?: string;
      returnTo?: string;
    };
    if (!parsed.userId || !parsed.activeWorkspaceId || !parsed.exp || Date.now() > parsed.exp) {
      return null;
    }
    const jti =
      typeof parsed.jti === 'string' && parsed.jti
        ? parsed.jti
        : crypto.createHash('sha256').update(ticket).digest('base64url').slice(0, 24);
    return {
      userId: parsed.userId,
      activeWorkspaceId: parsed.activeWorkspaceId,
      jti,
      ...(typeof parsed.returnTo === 'string' ? { returnTo: parsed.returnTo } : {}),
    };
  } catch {
    return null;
  }
}

export function setMfaTicketCookie(res: Response, ticket: string, maxAgeSeconds = 300) {
  const isProd = process.env.NODE_ENV === 'production';
  res.append(
    'Set-Cookie',
    `${MFA_TICKET_COOKIE_NAME}=${encodeURIComponent(ticket)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${isProd ? '; Secure' : ''}`
  );
}

export function clearMfaTicketCookie(res: Response) {
  const isProd = process.env.NODE_ENV === 'production';
  res.append(
    'Set-Cookie',
    `${MFA_TICKET_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isProd ? '; Secure' : ''}`
  );
}

export function isLegacyAdminEnabled(config: AppConfig): boolean {
  return Boolean(config.adminPassword && config.allowLegacyAdmin !== false);
}

export interface RequestAuthContext {
  mode: 'user_session' | 'legacy_admin' | 'dev_open';
  userId: string | null;
  email: string | null;
  name: string | null;
  workspaceId: string;
  role: WorkspaceRole;
  clientScope: string | null;
  isSuperAdmin: boolean;
  sessionId?: string | null;
  mfaEnabled?: boolean;
}

declare global {
  namespace Express {
    interface Request {
      auth?: RequestAuthContext;
    }
  }
}

export function parseCookies(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

export function getSessionTtlDays(config: AppConfig): number {
  return Math.min(Math.max(Number(config.sessionTtlDays || 7), 1), 30);
}

function getSessionIdleHours(config: AppConfig): number {
  return Math.min(Math.max(Number(config.sessionIdleHours || 24), 1), 720);
}

export function setUserSessionCookie(res: Response, rawToken: string, ttlDays = 7) {
  const isProd = process.env.NODE_ENV === 'production';
  const maxAgeSeconds = ttlDays * 86400;
  res.setHeader(
    'Set-Cookie',
    `${USER_COOKIE_NAME}=${encodeURIComponent(rawToken)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${isProd ? '; Secure' : ''}`
  );
}

function clearAuthCookies(res: Response) {
  const isProd = process.env.NODE_ENV === 'production';
  const secureFlag = isProd ? '; Secure' : '';
  res.setHeader('Set-Cookie', [
    `${USER_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`,
    `${LEGACY_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`,
    `${MFA_TICKET_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`,
  ]);
}

function isLegacyAdminRequest(req: Request, config: AppConfig): boolean {
  if (!isLegacyAdminEnabled(config) || !config.adminPassword) return false;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token && timingSafeStringEqual(token, config.adminPassword)) return true;
  }
  const cookies = parseCookies(req.headers.cookie);
  return verifySessionToken(cookies[LEGACY_COOKIE_NAME], config.adminPassword);
}

/**
 * Legacy synchronous check retained for backwards-compatible helper signatures.
 * Prefer `resolveRequestAuth` or `isRequestAuthenticated` for full multi-tenant user sessions.
 */
export function isAdminAuthenticated(req: Request, config: AppConfig): boolean {
  if (!isLegacyAdminEnabled(config)) return !config.adminPassword;
  return isLegacyAdminRequest(req, config);
}

export async function resolveRequestAuth(
  req: Request,
  repo: Repository,
  config: AppConfig
): Promise<RequestAuthContext | null> {
  // 1. Real multi-tenant user session cookie
  const cookies = parseCookies(req.headers.cookie);
  const userSessionToken = cookies[USER_COOKIE_NAME];
  if (userSessionToken) {
    const session = await repo.auth.getSessionByRawToken(userSessionToken, getSessionIdleHours(config));
    if (session) {
      const user = await repo.auth.findUserById(session.userId);
      if (user) {
        const workspaces = await repo.auth.listUserWorkspaces(user.id);
        let workspaceId = session.activeWorkspaceId || workspaces[0]?.id || DEFAULT_WORKSPACE_ID;
        let role: WorkspaceRole = 'member';
        let clientScope: string | null = null;

        const membership = await repo.auth.getMembership(workspaceId, user.id);
        if (membership) {
          role = membership.role;
          clientScope = membership.clientScope;
        } else if (user.isSuperAdmin) {
          const targetWs = await repo.auth.getWorkspaceById(workspaceId, 'owner');
          if (targetWs) {
            role = 'owner';
            clientScope = null;
          } else if (workspaces[0]) {
            workspaceId = workspaces[0].id;
            role = workspaces[0].role;
            clientScope = workspaces[0].clientScope;
          }
        } else if (workspaces[0]) {
          workspaceId = workspaces[0].id;
          role = workspaces[0].role;
          clientScope = workspaces[0].clientScope;
        } else {
          // User has no workspace membership left; provision a clean personal workspace
          const ws = await repo.auth.createWorkspace({
            name: `${user.name || user.email.split('@')[0]}'s Workspace`,
            ownerUserId: user.id,
          });
          workspaceId = ws.id;
          role = 'owner';
          clientScope = null;
        }

        return {
          mode: 'user_session',
          userId: user.id,
          email: user.email,
          name: user.name,
          workspaceId,
          role,
          clientScope,
          isSuperAdmin: user.isSuperAdmin,
          sessionId: session.id,
          mfaEnabled: Boolean(user.mfaEnabled),
        };
      }
    }
  }

  // 2. Legacy ADMIN_PASSWORD bearer/cookie (only when allowLegacyAdmin !== false)
  if (isLegacyAdminRequest(req, config)) {
    return {
      mode: 'legacy_admin',
      userId: null,
      email: config.superAdminEmail || null,
      name: 'Workspace Admin',
      workspaceId: DEFAULT_WORKSPACE_ID,
      role: 'owner',
      clientScope: null,
      isSuperAdmin: true,
      sessionId: null,
      mfaEnabled: false,
    };
  }

  // 3. Open local dev / existing integration tests (ONLY in non-production when no ADMIN_PASSWORD and zero user accounts exist)
  if (!config.adminPassword && process.env.NODE_ENV !== 'production') {
    const userCount = await repo.auth.countUsers();
    if (userCount === 0) {
      return {
        mode: 'dev_open',
        userId: null,
        email: null,
        name: 'Local Dev',
        workspaceId: DEFAULT_WORKSPACE_ID,
        role: 'owner',
        clientScope: null,
        isSuperAdmin: true,
        sessionId: null,
        mfaEnabled: false,
      };
    }
  }

  return null;
}

export async function isRequestAuthenticated(
  req: Request,
  repo: Repository,
  config: AppConfig
): Promise<RequestAuthContext | null> {
  if (req.auth) return req.auth;
  const resolved = await resolveRequestAuth(req, repo, config);
  if (resolved) req.auth = resolved;
  return resolved;
}

export function requireAuth(repo: Repository, config: AppConfig) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await resolveRequestAuth(req, repo, config);
      if (!auth) {
        return res.status(401).json({ error: 'Authentication required. Please sign in.' });
      }
      req.auth = auth;
      return next();
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Authentication check failed' });
    }
  };
}

/** Backwards-compatible alias for requireAuth */
export function requireAdmin(config: AppConfig, repo?: Repository) {
  if (repo) {
    return requireAuth(repo, config);
  }
  return (req: Request, res: Response, next: NextFunction) => {
    if (isAdminAuthenticated(req, config)) {
      req.auth = {
        mode: config.adminPassword ? 'legacy_admin' : 'dev_open',
        userId: null,
        email: null,
        name: 'Admin',
        workspaceId: DEFAULT_WORKSPACE_ID,
        role: 'owner',
        clientScope: null,
        isSuperAdmin: true,
      };
      return next();
    }
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
  };
}

export function requireNonClient() {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) return res.status(401).json({ error: 'Authentication required.' });
    if (req.auth.role === 'client' && !req.auth.isSuperAdmin) {
      return res.status(403).json({ error: 'This area is restricted to workspace team members.' });
    }
    return next();
  };
}

export function requireWriteAccess() {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) return res.status(401).json({ error: 'Authentication required.' });
    if (req.auth.isSuperAdmin) return next();
    if (req.auth.role === 'viewer' || req.auth.role === 'client') {
      return res.status(403).json({ error: 'Read-only access. Ask a workspace admin for write permissions.' });
    }
    return next();
  };
}

export function requireAdminOrOwner() {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) return res.status(401).json({ error: 'Authentication required.' });
    if (req.auth.isSuperAdmin || req.auth.role === 'owner' || req.auth.role === 'admin') {
      return next();
    }
    return res.status(403).json({ error: 'Workspace Owner or Admin permissions are required.' });
  };
}

export function requireSuperAdmin() {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) return res.status(401).json({ error: 'Authentication required.' });
    if (!req.auth.isSuperAdmin) {
      return res.status(403).json({ error: 'Super Admin access required.' });
    }
    return next();
  };
}

export async function buildAuthStatus(
  req: Request,
  repo: Repository,
  config: AppConfig
): Promise<AuthStatusResponse> {
  const googleAuthEnabled = Boolean(
    (config.oauth.googleAuth?.clientId || config.oauth.google.clientId) &&
      (config.oauth.googleAuth?.clientSecret || config.oauth.google.clientSecret)
  );
  const legacyAdminEnabled = isLegacyAdminEnabled(config);
  const emailDeliveryConfigured = Boolean(config.email.resendApiKey);

  const auth = await resolveRequestAuth(req, repo, config);
  const userCount = await repo.auth.countUsers();

  if (!auth) {
    return {
      passwordProtected: legacyAdminEnabled || userCount > 0 || process.env.NODE_ENV === 'production',
      authenticated: false,
      authMode: 'unauthenticated',
      user: null,
      activeWorkspace: null,
      workspaces: [],
      role: null,
      clientScope: null,
      isSuperAdmin: false,
      googleAuthEnabled,
      legacyAdminEnabled,
      needsOwnerClaim: false,
      emailDeliveryConfigured,
      mfaEnrollmentRequired: false,
    };
  }

  if (auth.mode === 'user_session' && auth.userId) {
    const user = await repo.auth.findUserById(auth.userId);
    const passkeyCount = await countUserPasskeys(repo.db, auth.userId);
    const workspaces = await repo.auth.listUserWorkspaces(auth.userId);
    let activeWorkspace: WorkspaceSummary | null =
      workspaces.find((w) => w.id === auth.workspaceId) || null;
    if (!activeWorkspace) {
      activeWorkspace = await repo.auth.getWorkspaceById(auth.workspaceId, auth.role, auth.clientScope);
    }
    const isPrivileged = auth.role === 'owner' || auth.role === 'admin' || auth.isSuperAdmin;
    const hasStrongAuth = Boolean(user?.mfaEnabled) || passkeyCount > 0;
    const mfaEnrollmentRequired = Boolean(
      activeWorkspace?.securityPolicy?.requireMfaForAdmins && isPrivileged && !hasStrongAuth
    );
    return {
      passwordProtected: true,
      authenticated: true,
      authMode: 'user_session',
      user: user ? { ...repo.auth.toPublicUser(user), passkeyCount } : null,
      activeWorkspace,
      workspaces,
      role: auth.role,
      clientScope: auth.clientScope,
      isSuperAdmin: auth.isSuperAdmin,
      googleAuthEnabled,
      legacyAdminEnabled,
      needsOwnerClaim: false,
      emailDeliveryConfigured,
      mfaEnrollmentRequired,
    };
  }

  const defaultWs = await repo.auth.getWorkspaceById(DEFAULT_WORKSPACE_ID, 'owner');
  const hasOwner = await repo.auth.defaultWorkspaceHasOwner();

  return {
    passwordProtected: legacyAdminEnabled || userCount > 0 || process.env.NODE_ENV === 'production',
    authenticated: true,
    authMode: auth.mode,
    user: null,
    activeWorkspace: defaultWs,
    workspaces: defaultWs ? [defaultWs] : [],
    role: 'owner',
    clientScope: null,
    isSuperAdmin: true,
    googleAuthEnabled,
    legacyAdminEnabled,
    needsOwnerClaim: auth.mode === 'legacy_admin' && !hasOwner,
    emailDeliveryConfigured,
    mfaEnrollmentRequired: false,
  };
}

const signupSchema = z.object({
  name: z.string().trim().min(1, 'Please enter your name').max(120),
  email: z.string().trim().email('Please enter a valid email address').max(200),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
  workspaceName: z.string().trim().max(120).optional(),
  inviteToken: z.string().trim().max(200).optional(),
});

const claimOwnerSchema = z.object({
  name: z.string().trim().min(1, 'Please enter your name').max(120),
  email: z.string().trim().email('Please enter a valid email address').max(200),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
  workspaceName: z.string().trim().max(120).optional(),
  adminPassword: z.string().optional(),
});

const profileUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120),
});

const OVERVIEW_KPI_METRIC_IDS = [
  'spend',
  'revenue',
  'roas',
  'impressions',
  'reach',
  'clicks',
  'conversions',
  'ctr',
  'cpc',
  'cpa',
  'cpm',
  'cpl',
  'cvr',
  'sessions',
  'users',
  'pageviews',
  'pages_per_session',
  'leads',
  'engagements',
  'reactions',
  'comments',
  'shares',
  'reactions_shares',
  'follows',
  'engagement_rate',
  'stored_rows',
] as const;

const preferencesUpdateSchema = z.object({
  overviewKpiCards: z.array(z.enum(OVERVIEW_KPI_METRIC_IDS)).min(1).max(12).nullable().optional(),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().optional(),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(200),
});

export function createAuthRouter(repo: Repository, config: AppConfig): Router {
  const router = Router();

  router.get('/status', async (req, res) => {
    try {
      const status = await buildAuthStatus(req, repo, config);
      res.json(status);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load auth status' });
    }
  });

  router.post('/signup', async (req, res) => {
    try {
      const parsed = signupSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid sign-up details' });
      }

      const email = parsed.data.email.toLowerCase();
      const existing = await repo.auth.findUserByEmail(email);
      if (existing) {
        return res.status(409).json({ error: 'An account with this email already exists. Please sign in instead.' });
      }

      const existingUserCount = await repo.auth.countUsers();
      const isConfiguredSuperAdmin = Boolean(config.superAdminEmail && email === config.superAdminEmail.toLowerCase());
      const isFreshBootstrapOwner = existingUserCount === 0 && !config.adminPassword && !parsed.data.inviteToken;
      const shouldBeSuperAdmin = isConfiguredSuperAdmin || isFreshBootstrapOwner;

      // Invite-only gate: public self-signup requires a valid, unaccepted, non-expired invitation link
      const inviteToken = parsed.data.inviteToken?.trim() || '';
      if (!shouldBeSuperAdmin) {
        if (!inviteToken) {
          return res.status(403).json({
            error: 'UNO Data is currently invite-only. Please use an invitation link from a workspace administrator to create an account.',
          });
        }
        const invitePreview = await repo.auth.getInvitationByToken(inviteToken);
        if (!invitePreview || invitePreview.expired || invitePreview.accepted) {
          return res.status(403).json({
            error: 'This invitation link is invalid, expired, or has already been used. Ask your workspace administrator for a new invite.',
          });
        }
        const policy = await repo.auth.getWorkspaceSecurityPolicy(invitePreview.workspaceId);
        const allowedDomains = policy.allowedEmailDomains || [];
        if (allowedDomains.length > 0) {
          const emailDomain = email.split('@')[1] || '';
          if (!allowedDomains.includes(emailDomain)) {
            await recordAuditEvent(
              repo.db,
              auditFromRequest(req, 'auth.signup_domain_blocked', {
                workspaceId: invitePreview.workspaceId,
                actorEmail: email,
                outcome: 'denied',
                metadata: { emailDomain },
              })
            );
            return res.status(403).json({
              error: `This workspace restricts accounts to allowed domains (${allowedDomains.join(', ')}).`,
            });
          }
        }
      }

      const user = await repo.auth.createUser({
        email,
        name: parsed.data.name,
        password: parsed.data.password,
        emailVerified: false,
        isSuperAdmin: shouldBeSuperAdmin,
      });

      let activeWorkspaceId = DEFAULT_WORKSPACE_ID;

      if (inviteToken) {
        const accepted = await repo.auth.acceptInvitation(inviteToken, user.id);
        if (accepted) {
          activeWorkspaceId = accepted.workspaceId;
        } else {
          const ws = await repo.auth.createWorkspace({
            name: parsed.data.workspaceName || `${parsed.data.name}'s Workspace`,
            ownerUserId: user.id,
          });
          activeWorkspaceId = ws.id;
        }
      } else if (shouldBeSuperAdmin && !(await repo.auth.defaultWorkspaceHasOwner())) {
        const claimed = await repo.auth.claimDefaultWorkspaceForUser(user.id, parsed.data.workspaceName);
        activeWorkspaceId = claimed.id;
      } else {
        const ws = await repo.auth.createWorkspace({
          name: parsed.data.workspaceName || `${parsed.data.name}'s Workspace`,
          ownerUserId: user.id,
        });
        activeWorkspaceId = ws.id;
      }

      const ttlDays = getSessionTtlDays(config);
      const { rawToken } = await repo.auth.createSession({
        userId: user.id,
        activeWorkspaceId,
        userAgent: req.headers['user-agent'],
        ipAddress: req.ip,
        ttlDays,
      });
      setUserSessionCookie(res, rawToken, ttlDays);

      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, 'auth.signup', {
          workspaceId: activeWorkspaceId,
          actorUserId: user.id,
          actorEmail: user.email,
          actorMode: 'user_session',
        })
      );

      // Send email verification link
      const verifyToken = await repo.auth.createAuthToken(user.id, 'email_verify', 24 * 60);
      const verifyUrl = `${config.appUrl}/verify-email?token=${encodeURIComponent(verifyToken)}`;
      let verificationEmailSent = false;
      try {
        const mail = await sendVerificationEmail(config, { to: user.email, name: user.name, verifyUrl });
        verificationEmailSent = mail.sent;
      } catch (err) {
        console.warn('[auth] Verification email failed:', err instanceof Error ? err.message : String(err));
      }

      // Attach cookie context so buildAuthStatus reflects the brand-new session
      req.headers.cookie = `${USER_COOKIE_NAME}=${encodeURIComponent(rawToken)}`;
      const status = await buildAuthStatus(req, repo, config);

      return res.status(201).json({
        ok: true,
        ...status,
        verificationEmailSent,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Sign-up failed' });
    }
  });

  router.post('/login', async (req, res) => {
    try {
      const emailRaw = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = String(req.body?.password || '');
      const inviteToken = typeof req.body?.inviteToken === 'string' ? req.body.inviteToken.trim() : '';

      // Email + Password sign-in
      if (emailRaw) {
        const user = await repo.auth.findUserByEmail(emailRaw);
        if (!user || !user.passwordHash || !repo.auth.verifyUserPassword(user, password)) {
          await recordAuditEvent(
            repo.db,
            auditFromRequest(req, 'auth.login_failed', {
              actorEmail: emailRaw,
              outcome: 'failure',
              metadata: { reason: 'invalid_credentials' },
            })
          );
          return res.status(401).json({ error: 'Invalid email or password.' });
        }

        let activeWorkspaceId = DEFAULT_WORKSPACE_ID;

        if (inviteToken) {
          const accepted = await repo.auth.acceptInvitation(inviteToken, user.id);
          if (accepted) {
            activeWorkspaceId = accepted.workspaceId;
          }
        }

        if (activeWorkspaceId === DEFAULT_WORKSPACE_ID) {
          const workspaces = await repo.auth.listUserWorkspaces(user.id);
          if (workspaces.length > 0) {
            activeWorkspaceId = workspaces[0].id;
          } else if (user.isSuperAdmin) {
            activeWorkspaceId = DEFAULT_WORKSPACE_ID;
          } else {
            const ws = await repo.auth.createWorkspace({
              name: `${user.name || user.email.split('@')[0]}'s Workspace`,
              ownerUserId: user.id,
            });
            activeWorkspaceId = ws.id;
          }
        }

        // Enforce TOTP MFA challenge before creating a session cookie.
        if (user.mfaEnabled) {
          const mfaTicket = signMfaTicket(
            { userId: user.id, activeWorkspaceId, exp: Date.now() + 5 * 60_000 },
            config
          );
          await recordAuditEvent(
            repo.db,
            auditFromRequest(req, 'auth.mfa_challenge_issued', {
              workspaceId: activeWorkspaceId,
              actorUserId: user.id,
              actorEmail: user.email,
              actorMode: 'user_session',
            })
          );
          return res.json({
            ok: true,
            authenticated: false,
            mfaRequired: true,
            mfaTicket,
          });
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
        await recordAuditEvent(
          repo.db,
          auditFromRequest(req, 'auth.login', {
            workspaceId: activeWorkspaceId,
            actorUserId: user.id,
            actorEmail: user.email,
            actorMode: 'user_session',
          })
        );
        req.headers.cookie = `${USER_COOKIE_NAME}=${encodeURIComponent(rawToken)}`;
        const status = await buildAuthStatus(req, repo, config);
        return res.json({ ok: true, ...status });
      }

      // Legacy ADMIN_PASSWORD fallback (retired in production unless ALLOW_LEGACY_ADMIN=true)
      if (!isLegacyAdminEnabled(config) || !config.adminPassword) {
        if (!config.adminPassword && process.env.NODE_ENV !== 'production') {
          const userCount = await repo.auth.countUsers();
          if (userCount === 0) {
            return res.json({ ok: true, authenticated: true });
          }
        }
        return res.status(400).json({ error: 'Please enter your email address and password.' });
      }

      if (!password || !timingSafeStringEqual(password, config.adminPassword)) {
        await recordAuditEvent(
          repo.db,
          auditFromRequest(req, 'auth.legacy_login_failed', {
            outcome: 'failure',
          })
        );
        return res.status(401).json({ error: 'Invalid admin password.' });
      }

      const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
      const token = signSessionToken(config.adminPassword, expiresAt);
      const isProd = process.env.NODE_ENV === 'production';
      res.setHeader(
        'Set-Cookie',
        `${LEGACY_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 86400}${isProd ? '; Secure' : ''}`
      );
      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, 'auth.legacy_login', {
          workspaceId: DEFAULT_WORKSPACE_ID,
          actorMode: 'legacy_admin',
        })
      );
      req.headers.cookie = `${LEGACY_COOKIE_NAME}=${encodeURIComponent(token)}`;
      const status = await buildAuthStatus(req, repo, config);
      return res.json({ ok: true, ...status });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Sign-in failed' });
    }
  });

  // Converts the legacy ADMIN_PASSWORD founder session into a permanent Super Admin Owner account for ws_default (zero data loss)
  router.post('/claim-owner', async (req, res) => {
    try {
      const parsed = claimOwnerSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid account details' });
      }

      const currentAuth = await resolveRequestAuth(req, repo, config);
      const suppliedLegacyMatch =
        isLegacyAdminEnabled(config) &&
        config.adminPassword &&
        parsed.data.adminPassword &&
        timingSafeStringEqual(parsed.data.adminPassword, config.adminPassword);

      if (
        !suppliedLegacyMatch &&
        (!currentAuth || (currentAuth.mode !== 'legacy_admin' && currentAuth.mode !== 'dev_open'))
      ) {
        return res.status(403).json({ error: 'Admin authorization is required to claim the primary workspace.' });
      }

      const hasOwner = await repo.auth.defaultWorkspaceHasOwner();
      if (hasOwner) {
        return res.status(409).json({ error: 'The primary workspace has already been claimed by an owner.' });
      }

      const email = parsed.data.email.toLowerCase();
      let user = await repo.auth.findUserByEmail(email);
      if (!user) {
        user = await repo.auth.createUser({
          email,
          name: parsed.data.name,
          password: parsed.data.password,
          emailVerified: true,
          isSuperAdmin: true,
        });
      } else {
        // Require the existing account's password to prove ownership before promoting to Super Admin.
        if (user.passwordHash && (!parsed.data.password || !repo.auth.verifyUserPassword(user, parsed.data.password))) {
          return res.status(403).json({
            error: 'An account with this email already exists. Enter its current password to claim ownership.',
          });
        }
        await repo.auth.setUserSuperAdmin(user.id, true);
        await repo.auth.markEmailVerified(user.id);
      }

      await repo.auth.claimDefaultWorkspaceForUser(user.id, parsed.data.workspaceName);

      const ttlDays = getSessionTtlDays(config);
      const { rawToken } = await repo.auth.createSession({
        userId: user.id,
        activeWorkspaceId: DEFAULT_WORKSPACE_ID,
        userAgent: req.headers['user-agent'],
        ipAddress: req.ip,
        ttlDays,
      });

      const isProd = process.env.NODE_ENV === 'production';
      const secureFlag = isProd ? '; Secure' : '';
      res.setHeader('Set-Cookie', [
        `${USER_COOKIE_NAME}=${encodeURIComponent(rawToken)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ttlDays * 86400}${secureFlag}`,
        `${LEGACY_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`,
      ]);
      req.headers.cookie = `${USER_COOKIE_NAME}=${encodeURIComponent(rawToken)}`;
      const status = await buildAuthStatus(req, repo, config);
      return res.status(201).json({ ok: true, ...status });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to claim workspace' });
    }
  });

  router.post('/logout', async (req, res) => {
    try {
      const cookies = parseCookies(req.headers.cookie);
      const auth = await resolveRequestAuth(req, repo, config);
      await repo.auth.deleteSessionByRawToken(cookies[USER_COOKIE_NAME]);
      if (auth) {
        await recordAuditEvent(
          repo.db,
          auditFromRequest(req, 'auth.logout', {
            workspaceId: auth.workspaceId,
            actorUserId: auth.userId,
            actorEmail: auth.email,
            actorMode: auth.mode,
          })
        );
      }
    } catch {
      // ignore cleanup error
    }
    clearAuthCookies(res);
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // TOTP Multi-Factor Authentication (MFA) & Active Session Management
  // ---------------------------------------------------------------------------

  router.post('/mfa/verify-login', async (req, res) => {
    try {
      const cookies = parseCookies(req.headers.cookie);
      const bodyTicket = typeof req.body?.mfaTicket === 'string' ? req.body.mfaTicket.trim() : '';
      const mfaTicket = bodyTicket || cookies[MFA_TICKET_COOKIE_NAME] || '';
      const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
      if (!mfaTicket || !code) {
        return res.status(400).json({ error: 'Verification code is required.' });
      }
      const ticketPayload = verifyMfaTicket(mfaTicket, config);
      if (!ticketPayload) {
        clearMfaTicketCookie(res);
        return res.status(401).json({ error: 'Your sign-in challenge expired. Please sign in again.' });
      }

      // Reject already-used or brute-force locked MFA tickets (shared DB table works across replicas).
      const usedKey = `mfa_ticket_used:${ticketPayload.jti}`;
      const failKey = `mfa_ticket_fail:${ticketPayload.jti}`;
      const usedCheck = await repo.db.query<{ count: number }>(
        `SELECT count FROM rate_limit_buckets WHERE key = $1 AND reset_at > NOW() LIMIT 1`,
        [usedKey]
      );
      if (usedCheck.rows[0] && Number(usedCheck.rows[0].count) >= 1) {
        clearMfaTicketCookie(res);
        return res.status(401).json({ error: 'Your sign-in challenge has already been used. Please sign in again.' });
      }
      const failCheck = await repo.db.query<{ count: number }>(
        `SELECT count FROM rate_limit_buckets WHERE key = $1 AND reset_at > NOW() LIMIT 1`,
        [failKey]
      );
      if (failCheck.rows[0] && Number(failCheck.rows[0].count) >= 5) {
        clearMfaTicketCookie(res);
        return res.status(429).json({ error: 'Too many invalid verification attempts. Please sign in again.' });
      }

      const user = await repo.auth.findUserById(ticketPayload.userId);
      const mfaState = await repo.auth.getUserMfaState(ticketPayload.userId);
      if (!user || !mfaState || !mfaState.mfaEnabled || !mfaState.mfaSecretEnc) {
        clearMfaTicketCookie(res);
        return res.status(401).json({ error: 'MFA is not configured for this account.' });
      }
      const decrypted = decryptJson<{ secret: string }>(mfaState.mfaSecretEnc, config.encryptionKey);
      let verified = false;
      let usedRecovery = false;

      if (/^\d{6}$/.test(code.replace(/\s+/g, ''))) {
        verified = verifyTotpCode(decrypted.secret, code);
      }
      if (!verified) {
        const remaining = consumeRecoveryCode(code, mfaState.mfaRecoveryHashes);
        if (remaining) {
          await repo.auth.updateMfaRecoveryHashes(user.id, remaining);
          verified = true;
          usedRecovery = true;
        }
      }
      if (!verified) {
        const resetAt = new Date(Date.now() + 10 * 60_000).toISOString();
        await repo.db.query(
          `INSERT INTO rate_limit_buckets (key, count, reset_at)
           VALUES ($1, 1, $2::timestamptz)
           ON CONFLICT (key) DO UPDATE SET
             count = CASE WHEN rate_limit_buckets.reset_at <= NOW() THEN 1 ELSE rate_limit_buckets.count + 1 END,
             reset_at = CASE WHEN rate_limit_buckets.reset_at <= NOW() THEN $2::timestamptz ELSE rate_limit_buckets.reset_at END`,
          [failKey, resetAt]
        );
        await recordAuditEvent(
          repo.db,
          auditFromRequest(req, 'auth.mfa_verify_failed', {
            workspaceId: ticketPayload.activeWorkspaceId,
            actorUserId: user.id,
            actorEmail: user.email,
            actorMode: 'user_session',
            outcome: 'failure',
          })
        );
        return res.status(401).json({ error: 'Invalid authenticator or recovery code.' });
      }

      // Atomically mark this MFA ticket used so it cannot be replayed.
      const usedResetAt = new Date(Date.now() + 10 * 60_000).toISOString();
      const markUsed = await repo.db.query<{ count: number }>(
        `INSERT INTO rate_limit_buckets (key, count, reset_at)
         VALUES ($1, 1, $2::timestamptz)
         ON CONFLICT (key) DO UPDATE SET
           count = CASE WHEN rate_limit_buckets.reset_at <= NOW() THEN 1 ELSE rate_limit_buckets.count + 1 END,
           reset_at = CASE WHEN rate_limit_buckets.reset_at <= NOW() THEN $2::timestamptz ELSE rate_limit_buckets.reset_at END
         RETURNING count`,
        [usedKey, usedResetAt]
      );
      if (Number(markUsed.rows[0]?.count || 1) > 1) {
        clearMfaTicketCookie(res);
        return res.status(401).json({ error: 'Your sign-in challenge has already been used. Please sign in again.' });
      }

      await repo.auth.recordUserLogin(user.id);
      const ttlDays = getSessionTtlDays(config);
      const { rawToken } = await repo.auth.createSession({
        userId: user.id,
        activeWorkspaceId: ticketPayload.activeWorkspaceId,
        userAgent: req.headers['user-agent'],
        ipAddress: req.ip,
        ttlDays,
      });
      setUserSessionCookie(res, rawToken, ttlDays);
      clearMfaTicketCookie(res);
      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, usedRecovery ? 'auth.mfa_recovery_login' : 'auth.mfa_login', {
          workspaceId: ticketPayload.activeWorkspaceId,
          actorUserId: user.id,
          actorEmail: user.email,
          actorMode: 'user_session',
        })
      );
      req.headers.cookie = `${USER_COOKIE_NAME}=${encodeURIComponent(rawToken)}`;
      const status = await buildAuthStatus(req, repo, config);
      const safeReturnTo =
        ticketPayload.returnTo &&
        ticketPayload.returnTo.startsWith('/oauth/authorize') &&
        !ticketPayload.returnTo.startsWith('//')
          ? ticketPayload.returnTo
          : undefined;
      return res.json({
        ok: true,
        usedRecoveryCode: usedRecovery,
        ...(safeReturnTo ? { returnTo: safeReturnTo } : {}),
        ...status,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'MFA verification failed' });
    }
  });

  router.post('/mfa/enroll', requireAuth(repo, config), async (req, res) => {
    try {
      if (!req.auth?.userId || !req.auth.email) {
        return res.status(400).json({ error: 'MFA enrollment requires a signed-in user account.' });
      }
      const existing = await repo.auth.getUserMfaState(req.auth.userId);
      if (existing?.mfaEnabled) {
        return res.status(409).json({ error: 'Two-factor authentication is already enabled on this account.' });
      }
      const secret = generateTotpSecret();
      const enc = encryptJson({ secret }, config.encryptionKey);
      await repo.auth.setPendingMfaSecret(req.auth.userId, enc);
      const otpauthUri = buildOtpAuthUri({ secret, accountEmail: req.auth.email });
      await recordAuditEvent(repo.db, auditFromRequest(req, 'auth.mfa_enroll_started'));
      return res.json({ ok: true, secret, otpauthUri });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to start MFA enrollment' });
    }
  });

  router.post('/mfa/verify-enroll', requireAuth(repo, config), async (req, res) => {
    try {
      if (!req.auth?.userId) {
        return res.status(400).json({ error: 'MFA enrollment requires a signed-in user account.' });
      }
      const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
      const mfaState = await repo.auth.getUserMfaState(req.auth.userId);
      if (!mfaState?.mfaSecretEnc) {
        return res.status(400).json({ error: 'Start MFA setup first before verifying a code.' });
      }
      const decrypted = decryptJson<{ secret: string }>(mfaState.mfaSecretEnc, config.encryptionKey);
      if (!verifyTotpCode(decrypted.secret, code)) {
        return res.status(400).json({ error: 'Invalid 6-digit authenticator code. Check your device clock and try again.' });
      }
      const recoveryCodes = generateRecoveryCodes(10);
      const recoveryHashes = hashRecoveryCodes(recoveryCodes);
      await repo.auth.enableMfa(req.auth.userId, mfaState.mfaSecretEnc, recoveryHashes);
      await recordAuditEvent(repo.db, auditFromRequest(req, 'auth.mfa_enabled'));
      return res.json({ ok: true, mfaEnabled: true, recoveryCodes });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to enable MFA' });
    }
  });

  router.post('/mfa/disable', requireAuth(repo, config), async (req, res) => {
    try {
      if (!req.auth?.userId) {
        return res.status(400).json({ error: 'MFA requires a signed-in user account.' });
      }
      const user = await repo.auth.findUserById(req.auth.userId);
      const mfaState = await repo.auth.getUserMfaState(req.auth.userId);
      if (!user || !mfaState?.mfaEnabled || !mfaState.mfaSecretEnc) {
        return res.status(400).json({ error: 'Two-factor authentication is not currently enabled.' });
      }
      const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (user.passwordHash && (!password || !repo.auth.verifyUserPassword(user, password))) {
        return res.status(401).json({ error: 'Current password is required to disable MFA.' });
      }
      const decrypted = decryptJson<{ secret: string }>(mfaState.mfaSecretEnc, config.encryptionKey);
      const codeValid =
        verifyTotpCode(decrypted.secret, code) || Boolean(consumeRecoveryCode(code, mfaState.mfaRecoveryHashes));
      if (!codeValid) {
        return res.status(401).json({ error: 'Provide a valid 6-digit authenticator or recovery code to disable MFA.' });
      }
      await repo.auth.disableMfa(user.id);
      await recordAuditEvent(repo.db, auditFromRequest(req, 'auth.mfa_disabled'));
      return res.json({ ok: true, mfaEnabled: false });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to disable MFA' });
    }
  });

  // ---------------------------------------------------------------------------
  // WebAuthn / FIDO2 Passkeys (passwordless + phishing-resistant MFA)
  // ---------------------------------------------------------------------------

  router.get('/passkey', requireAuth(repo, config), async (req, res) => {
    try {
      if (!req.auth?.userId) {
        return res.json({ passkeys: [] });
      }
      const list = await listUserPasskeys(repo.db, req.auth.userId);
      return res.json({ passkeys: list.map(toPasskeySummary) });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load passkeys' });
    }
  });

  router.post('/passkey/register/options', requireAuth(repo, config), async (req, res) => {
    try {
      if (!req.auth?.userId || !req.auth.email) {
        return res.status(400).json({ error: 'Passkey registration requires a signed-in user account.' });
      }
      const user = await repo.auth.findUserById(req.auth.userId);
      if (!user) {
        return res.status(404).json({ error: 'User account not found.' });
      }
      const webauthn = resolveWebAuthnConfig(config);
      const existing = await listUserPasskeys(repo.db, user.id);

      const options = await generateRegistrationOptions({
        rpName: webauthn.rpName,
        rpID: webauthn.rpId,
        userID: Buffer.from(user.id, 'utf8'),
        userName: user.email,
        userDisplayName: user.name || user.email,
        attestationType: 'none',
        excludeCredentials: existing.map((p) => ({
          id: p.credentialId,
          transports: p.transports as never,
        })),
        authenticatorSelection: {
          residentKey: 'preferred',
          userVerification: 'required',
        },
      });

      const challenge = await createPasskeyChallenge(repo.db, {
        userId: user.id,
        purpose: 'register',
        challenge: options.challenge,
      });

      await recordAuditEvent(repo.db, auditFromRequest(req, 'auth.passkey_register_started'));
      return res.json({ ok: true, challengeId: challenge.id, options });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to start passkey registration' });
    }
  });

  router.post('/passkey/register/verify', requireAuth(repo, config), async (req, res) => {
    try {
      if (!req.auth?.userId) {
        return res.status(400).json({ error: 'Passkey registration requires a signed-in user account.' });
      }
      const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId.trim() : '';
      const label = typeof req.body?.label === 'string' ? req.body.label.trim().slice(0, 80) : '';
      const response = req.body?.response as RegistrationResponseJSON | undefined;
      if (!challengeId || !response || typeof response !== 'object') {
        return res.status(400).json({ error: 'Missing passkey registration challenge or response.' });
      }

      const consumed = await consumePasskeyChallenge(repo.db, {
        challengeId,
        purpose: 'register',
        userId: req.auth.userId,
      });
      if (!consumed) {
        return res.status(400).json({ error: 'Passkey registration challenge expired or was already used.' });
      }

      const webauthn = resolveWebAuthnConfig(config);
      let verification;
      try {
        verification = await verifyRegistrationResponse({
          response,
          expectedChallenge: consumed.challenge,
          expectedOrigin: webauthn.origin,
          expectedRPID: webauthn.rpId,
          requireUserVerification: true,
        });
      } catch (err) {
        await recordAuditEvent(
          repo.db,
          auditFromRequest(req, 'auth.passkey_register_failed', {
            outcome: 'failure',
            metadata: { reason: err instanceof Error ? err.message : 'verification_error' },
          })
        );
        return res.status(400).json({ error: err instanceof Error ? err.message : 'Passkey verification failed.' });
      }

      if (!verification.verified || !verification.registrationInfo) {
        return res.status(400).json({ error: 'Passkey verification failed.' });
      }

      const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
      const existing = await findPasskeyByCredentialId(repo.db, credential.id);
      if (existing) {
        return res.status(409).json({ error: 'This passkey is already registered.' });
      }

      const stored = await insertPasskey(repo.db, {
        userId: req.auth.userId,
        credentialId: credential.id,
        publicKey: credential.publicKey,
        counter: credential.counter,
        deviceType: credentialDeviceType === 'multiDevice' ? 'multiDevice' : 'singleDevice',
        backedUp: credentialBackedUp,
        transports: credential.transports || response.response?.transports || [],
        label: label || (credentialDeviceType === 'multiDevice' ? 'Synced Passkey' : 'Security Key / Device'),
      });

      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, 'auth.passkey_added', {
          targetType: 'passkey',
          targetId: stored.id,
          metadata: { label: stored.label, deviceType: stored.deviceType, backedUp: stored.backedUp },
        })
      );

      const passkeyCount = await countUserPasskeys(repo.db, req.auth.userId);
      return res.status(201).json({ ok: true, passkey: toPasskeySummary(stored), passkeyCount });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to verify passkey' });
    }
  });

  router.patch('/passkey/:id', requireAuth(repo, config), async (req, res) => {
    try {
      if (!req.auth?.userId) {
        return res.status(400).json({ error: 'Requires a signed-in user account.' });
      }
      const label = typeof req.body?.label === 'string' ? req.body.label.trim().slice(0, 80) : '';
      if (!label) {
        return res.status(400).json({ error: 'Label is required.' });
      }
      const updated = await renamePasskey(repo.db, req.auth.userId, req.params.id, label);
      if (!updated) {
        return res.status(404).json({ error: 'Passkey not found.' });
      }
      return res.json({ ok: true, passkey: toPasskeySummary(updated) });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to rename passkey' });
    }
  });

  router.delete('/passkey/:id', requireAuth(repo, config), async (req, res) => {
    try {
      if (!req.auth?.userId) {
        return res.status(400).json({ error: 'Requires a signed-in user account.' });
      }
      const user = await repo.auth.findUserById(req.auth.userId);
      if (!user) {
        return res.status(404).json({ error: 'User account not found.' });
      }
      const existing = await listUserPasskeys(repo.db, user.id);
      const target = existing.find((p) => p.id === req.params.id);
      if (!target) {
        return res.status(404).json({ error: 'Passkey not found.' });
      }
      if (!user.hasPassword && !user.hasGoogle && existing.length <= 1) {
        return res.status(400).json({
          error: 'Cannot remove your only sign-in method. Add another passkey, set a password, or link Google first.',
        });
      }
      await deletePasskey(repo.db, user.id, target.id);
      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, 'auth.passkey_removed', {
          targetType: 'passkey',
          targetId: target.id,
          metadata: { label: target.label },
        })
      );
      return res.json({ ok: true, passkeyCount: Math.max(0, existing.length - 1) });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to remove passkey' });
    }
  });

  router.post('/passkey/login/options', async (req, res) => {
    try {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const webauthn = resolveWebAuthnConfig(config);

      let allowCredentials: Array<{ id: string; transports?: never }> | undefined;
      let userId: string | null = null;
      if (email) {
        const user = await repo.auth.findUserByEmail(email);
        if (user) {
          userId = user.id;
          const userPasskeys = await listUserPasskeys(repo.db, user.id);
          if (userPasskeys.length > 0) {
            allowCredentials = userPasskeys.map((p) => ({
              id: p.credentialId,
              transports: p.transports as never,
            }));
          }
        }
      }

      const options = await generateAuthenticationOptions({
        rpID: webauthn.rpId,
        userVerification: 'required',
        ...(allowCredentials ? { allowCredentials } : {}),
      });

      const challenge = await createPasskeyChallenge(repo.db, {
        userId,
        purpose: 'authenticate',
        challenge: options.challenge,
      });

      return res.json({ ok: true, challengeId: challenge.id, options });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to start passkey sign-in' });
    }
  });

  router.post('/passkey/login/verify', async (req, res) => {
    try {
      const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId.trim() : '';
      const inviteToken = typeof req.body?.inviteToken === 'string' ? req.body.inviteToken.trim() : '';
      const response = req.body?.response as AuthenticationResponseJSON | undefined;
      if (!challengeId || !response || typeof response !== 'object' || typeof response.id !== 'string') {
        return res.status(400).json({ error: 'Missing passkey sign-in challenge or credential response.' });
      }

      const consumed = await consumePasskeyChallenge(repo.db, {
        challengeId,
        purpose: 'authenticate',
      });
      if (!consumed) {
        return res.status(401).json({ error: 'Your passkey sign-in challenge expired. Please try again.' });
      }

      const passkey = await findPasskeyByCredentialId(repo.db, response.id);
      if (!passkey) {
        await recordAuditEvent(
          repo.db,
          auditFromRequest(req, 'auth.passkey_login_failed', {
            outcome: 'failure',
            metadata: { reason: 'unknown_credential' },
          })
        );
        return res.status(401).json({ error: 'Passkey not recognized for this account.' });
      }
      if (consumed.userId && consumed.userId !== passkey.userId) {
        return res.status(401).json({ error: 'Passkey does not match the requested account.' });
      }

      const webauthn = resolveWebAuthnConfig(config);
      let verification;
      try {
        verification = await verifyAuthenticationResponse({
          response,
          expectedChallenge: consumed.challenge,
          expectedOrigin: webauthn.origin,
          expectedRPID: webauthn.rpId,
          credential: {
            id: passkey.credentialId,
            publicKey: passkey.publicKey,
            counter: passkey.counter,
            transports: passkey.transports as never,
          },
          requireUserVerification: true,
        });
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'verification_error';
        const isReplay = /counter/i.test(reason);
        await recordAuditEvent(
          repo.db,
          auditFromRequest(req, isReplay ? 'auth.passkey_replay_detected' : 'auth.passkey_login_failed', {
            actorUserId: passkey.userId,
            outcome: 'failure',
            metadata: { reason },
          })
        );
        return res.status(401).json({
          error: isReplay
            ? 'Passkey security check failed (stale signature counter).'
            : 'Passkey verification failed. Please try again.',
        });
      }

      if (!verification.verified || !verification.authenticationInfo) {
        return res.status(401).json({ error: 'Passkey verification failed.' });
      }

      const newCounter = verification.authenticationInfo.newCounter;
      if (!isValidPasskeyCounterUpdate(passkey.counter, newCounter)) {
        await recordAuditEvent(
          repo.db,
          auditFromRequest(req, 'auth.passkey_replay_detected', {
            actorUserId: passkey.userId,
            outcome: 'failure',
            metadata: { storedCounter: passkey.counter, newCounter },
          })
        );
        return res.status(401).json({ error: 'Passkey security check failed (stale signature counter).' });
      }

      const user = await repo.auth.findUserById(passkey.userId);
      if (!user) {
        return res.status(401).json({ error: 'Account not found.' });
      }

      const counterUpdated = await updatePasskeyCounterAndLastUsed(repo.db, passkey.id, newCounter, passkey.counter);
      if (!counterUpdated) {
        return res.status(401).json({ error: 'Passkey verification failed due to a concurrent sign-in. Please try again.' });
      }

      let activeWorkspaceId = DEFAULT_WORKSPACE_ID;
      if (inviteToken) {
        const accepted = await repo.auth.acceptInvitation(inviteToken, user.id);
        if (accepted) {
          activeWorkspaceId = accepted.workspaceId;
        }
      }
      if (activeWorkspaceId === DEFAULT_WORKSPACE_ID) {
        const workspaces = await repo.auth.listUserWorkspaces(user.id);
        if (workspaces.length > 0) {
          activeWorkspaceId = workspaces[0].id;
        } else if (user.isSuperAdmin) {
          activeWorkspaceId = DEFAULT_WORKSPACE_ID;
        } else {
          const ws = await repo.auth.createWorkspace({
            name: `${user.name || user.email.split('@')[0]}'s Workspace`,
            ownerUserId: user.id,
          });
          activeWorkspaceId = ws.id;
        }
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
      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, 'auth.passkey_login', {
          workspaceId: activeWorkspaceId,
          actorUserId: user.id,
          actorEmail: user.email,
          actorMode: 'user_session',
          metadata: { passkeyId: passkey.id, label: passkey.label },
        })
      );

      req.headers.cookie = `${USER_COOKIE_NAME}=${encodeURIComponent(rawToken)}`;
      const status = await buildAuthStatus(req, repo, config);
      return res.json({ ok: true, ...status });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Passkey sign-in failed' });
    }
  });

  router.get('/sessions', requireAuth(repo, config), async (req, res) => {
    try {
      if (!req.auth?.userId) {
        return res.json({ sessions: [] });
      }
      const sessions = await repo.auth.listUserSessions(req.auth.userId, req.auth.sessionId);
      return res.json({ sessions });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list sessions' });
    }
  });

  router.delete('/sessions/:id', requireAuth(repo, config), async (req, res) => {
    try {
      if (!req.auth?.userId) {
        return res.status(400).json({ error: 'Session management requires a signed-in user account.' });
      }
      const deleted = await repo.auth.revokeSessionById(req.auth.userId, req.params.id);
      if (!deleted) return res.status(404).json({ error: 'Session not found.' });
      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, 'auth.session_revoked', { targetType: 'session', targetId: req.params.id })
      );
      if (req.auth.sessionId === req.params.id) {
        clearAuthCookies(res);
      }
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to revoke session' });
    }
  });

  router.post('/sessions/revoke-others', requireAuth(repo, config), async (req, res) => {
    try {
      if (!req.auth?.userId || !req.auth.sessionId) {
        return res.status(400).json({ error: 'Session management requires a signed-in user account.' });
      }
      const revokedCount = await repo.auth.revokeOtherSessions(req.auth.userId, req.auth.sessionId);
      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, 'auth.sessions_revoked_others', { metadata: { revokedCount } })
      );
      return res.json({ ok: true, revokedCount });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to revoke other sessions' });
    }
  });

  // Self-serve data export (CCPA/CPRA & GDPR Art. 15/20)
  router.get('/export', requireAuth(repo, config), async (req, res) => {
    try {
      if (!req.auth?.userId) {
        return res.status(400).json({ error: 'Data export requires a signed-in user account.' });
      }
      const user = await repo.auth.findUserById(req.auth.userId);
      if (!user) return res.status(404).json({ error: 'User not found.' });

      const workspaces = await repo.auth.listUserWorkspaces(user.id);
      const passkeys = (await listUserPasskeys(repo.db, user.id)).map(toPasskeySummary);
      const sessions = await repo.auth.listUserSessions(user.id, req.auth.sessionId || '');
      const auditRes = await repo.db.query<Record<string, unknown>>(
        `SELECT action, target_type, target_id, outcome, workspace_id, created_at
         FROM audit_logs
         WHERE actor_user_id = $1
         ORDER BY created_at DESC
         LIMIT 500`,
        [user.id]
      );

      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, 'auth.data_exported', {
          metadata: { workspaceCount: workspaces.length, passkeyCount: passkeys.length },
        })
      );

      const exportPayload = {
        exportedAt: new Date().toISOString(),
        schemaVersion: '1.0',
        user: repo.auth.toPublicUser(user),
        workspaces: workspaces.map((w) => ({
          id: w.id,
          name: w.name,
          role: w.role,
          clientScope: w.clientScope,
          createdAt: w.createdAt,
        })),
        passkeys,
        sessions: sessions.map((s) => ({
          id: s.id,
          activeWorkspaceId: s.activeWorkspaceId,
          userAgent: s.userAgent,
          ipAddress: s.ipAddress,
          createdAt: s.createdAt,
          lastSeenAt: s.lastSeenAt,
          expiresAt: s.expiresAt,
        })),
        recentAuditEvents: auditRes.rows.map((r) => ({
          action: String(r.action),
          targetType: r.target_type ? String(r.target_type) : null,
          targetId: r.target_id ? String(r.target_id) : null,
          outcome: String(r.outcome || 'success'),
          workspaceId: r.workspace_id ? String(r.workspace_id) : null,
          createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        })),
      };

      res.setHeader('Content-Disposition', 'attachment; filename="uno-data-account-export.json"');
      res.setHeader('Cache-Control', 'no-store');
      return res.json(exportPayload);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to export account data' });
    }
  });

  // Self-serve account deletion (CCPA/CPRA & GDPR Art. 17)
  router.delete('/account', requireAuth(repo, config), async (req, res) => {
    try {
      if (!req.auth?.userId) {
        return res.status(400).json({ error: 'Account deletion requires a signed-in user account.' });
      }
      const user = await repo.auth.findUserById(req.auth.userId);
      if (!user) return res.status(404).json({ error: 'User not found.' });

      const confirmEmail = typeof req.body?.confirmEmail === 'string' ? req.body.confirmEmail.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!confirmEmail || confirmEmail !== user.email.toLowerCase()) {
        return res.status(400).json({ error: 'Enter your exact account email address to confirm permanent deletion.' });
      }
      if (user.passwordHash && (!password || !repo.auth.verifyUserPassword(user, password))) {
        return res.status(401).json({ error: 'Current password is required to delete your account.' });
      }
      if (!user.passwordHash && user.mfaEnabled) {
        const mfaCode = typeof req.body?.mfaCode === 'string' ? req.body.mfaCode.trim() : '';
        const mfaState = await repo.auth.getUserMfaState(user.id);
        let mfaOk = false;
        if (mfaCode && mfaState?.mfaSecretEnc) {
          const decrypted = decryptJson<{ secret: string }>(mfaState.mfaSecretEnc, config.encryptionKey);
          if (/^\d{6}$/.test(mfaCode.replace(/\s+/g, ''))) {
            mfaOk = verifyTotpCode(decrypted.secret, mfaCode);
          }
          if (!mfaOk) {
            const remaining = consumeRecoveryCode(mfaCode, mfaState.mfaRecoveryHashes);
            if (remaining) {
              await repo.auth.updateMfaRecoveryHashes(user.id, remaining);
              mfaOk = true;
            }
          }
        }
        if (!mfaOk) {
          return res.status(401).json({ error: 'A valid authenticator or recovery code is required to delete your account.' });
        }
      }

      // Block deletion if user is the sole owner of any shared workspace with other members.
      const soleOwnerRes = await repo.db.query<{ id: string; name: string }>(
        `SELECT w.id, w.name
         FROM workspaces w
         INNER JOIN workspace_members self_m
           ON self_m.workspace_id = w.id AND self_m.user_id = $1 AND self_m.role = 'owner'
         WHERE (SELECT COUNT(*)::int FROM workspace_members m WHERE m.workspace_id = w.id AND m.user_id <> $1) > 0
           AND (SELECT COUNT(*)::int FROM workspace_members m WHERE m.workspace_id = w.id AND m.role = 'owner' AND m.user_id <> $1) = 0`,
        [user.id]
      );
      if (soleOwnerRes.rows.length > 0) {
        const names = soleOwnerRes.rows.map((r) => r.name).join(', ');
        return res.status(409).json({
          error: `Transfer ownership of shared workspace(s) before deleting your account: ${names}.`,
        });
      }

      // Record deletion in the append-only audit log without storing deleted user's email/IP/UA.
      await recordAuditEvent(repo.db, {
        workspaceId: req.auth.workspaceId,
        actorUserId: user.id,
        actorEmail: '[deleted]',
        actorMode: 'user_session',
        action: 'auth.account_deleted',
        targetType: 'user',
        targetId: user.id,
        outcome: 'success',
        ipAddress: null,
        userAgent: null,
      });

      // Deleting from users cascades user_sessions, auth_tokens, user_passkeys, webauthn_challenges, and workspace_members.
      // workspaces.owner_user_id and workspace_invitations.invited_by_user_id are ON DELETE SET NULL.
      await repo.db.query('DELETE FROM users WHERE id = $1', [user.id]);

      clearAuthCookies(res);
      return res.json({ ok: true, deleted: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to delete account' });
    }
  });

  router.patch('/profile', requireAuth(repo, config), async (req, res) => {
    if (!req.auth?.userId) {
      return res.status(400).json({ error: 'Profile editing requires a user account.' });
    }
    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile name' });
    }
    const updated = await repo.auth.updateUserProfile(req.auth.userId, { name: parsed.data.name });
    if (!updated) return res.status(404).json({ error: 'User not found' });
    return res.json({ ok: true, user: repo.auth.toPublicUser(updated) });
  });

  router.patch('/preferences', requireAuth(repo, config), async (req, res) => {
    if (!req.auth?.userId) {
      return res.status(400).json({ error: 'Saving preferences requires a user account.' });
    }
    const parsed = preferencesUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid preferences payload' });
    }
    const updated = await repo.auth.updateUserPreferences(req.auth.userId, parsed.data);
    if (!updated) return res.status(404).json({ error: 'User not found' });
    return res.json({ ok: true, user: repo.auth.toPublicUser(updated) });
  });

  router.post('/change-password', requireAuth(repo, config), async (req, res) => {
    if (!req.auth?.userId) {
      return res.status(400).json({ error: 'Password changes require a user account.' });
    }
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password' });
    }
    const user = await repo.auth.findUserById(req.auth.userId);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.passwordHash) {
      if (!parsed.data.currentPassword || !repo.auth.verifyUserPassword(user, parsed.data.currentPassword)) {
        return res.status(400).json({ error: 'Current password is incorrect.' });
      }
    }
    await repo.auth.updateUserPassword(user.id, parsed.data.newPassword);
    // Revoke all other active sessions after a password change.
    if (req.auth.sessionId) {
      await repo.db.query('DELETE FROM user_sessions WHERE user_id = $1 AND id <> $2', [
        user.id,
        req.auth.sessionId,
      ]);
    } else {
      await repo.auth.deleteUserSessions(user.id);
    }
    await recordAuditEvent(repo.db, auditFromRequest(req, 'auth.password_changed'));
    return res.json({ ok: true });
  });

  router.post('/verify-email', async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!token) {
      return res.status(400).json({
        ok: false,
        verified: false,
        alreadyVerified: false,
        status: 'invalid',
        error: 'Verification token is required.',
      });
    }
    const result = await repo.auth.verifyEmailToken(token);
    if (!result.verified) {
      return res.status(400).json({
        ok: false,
        verified: false,
        alreadyVerified: false,
        status: result.status,
        error: result.error || 'This verification link is invalid or has expired.',
      });
    }
    return res.json({
      ok: true,
      verified: true,
      alreadyVerified: result.alreadyVerified,
      status: result.status,
      message: result.message,
    });
  });

  router.post('/resend-verification', requireAuth(repo, config), async (req, res) => {
    if (!req.auth?.userId) {
      return res.status(400).json({ error: 'No user account associated with this session.' });
    }
    const user = await repo.auth.findUserById(req.auth.userId);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.emailVerified) {
      return res.json({ ok: true, alreadyVerified: true, sent: false });
    }
    const verifyToken = await repo.auth.createAuthToken(user.id, 'email_verify', 24 * 60);
    const verifyUrl = `${config.appUrl}/verify-email?token=${encodeURIComponent(verifyToken)}`;
    try {
      const result = await sendVerificationEmail(config, { to: user.email, name: user.name, verifyUrl });
      return res.json({ ok: true, sent: result.sent, warning: result.warning });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to send email' });
    }
  });

  router.post('/forgot-password', async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    const user = await repo.auth.findUserByEmail(email);
    if (user) {
      const resetToken = await repo.auth.createAuthToken(user.id, 'password_reset', 60);
      const resetUrl = `${config.appUrl}/reset-password?token=${encodeURIComponent(resetToken)}`;
      try {
        await sendPasswordResetEmail(config, { to: user.email, name: user.name, resetUrl });
      } catch (err) {
        console.warn('[auth] Password reset email failed:', err instanceof Error ? err.message : String(err));
      }
    }
    // Always respond with an identical body to prevent account enumeration
    return res.json({
      ok: true,
      message: 'If an account exists for that email, a password reset link has been sent.',
    });
  });

  router.post('/reset-password', async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!token) return res.status(400).json({ error: 'Reset token is required.' });
    if (password.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    }
    const userId = await repo.auth.consumeAuthToken(token, 'password_reset');
    if (!userId) {
      return res.status(400).json({ error: 'This password reset link is invalid or has expired.' });
    }
    await repo.auth.updateUserPassword(userId, password);
    await repo.auth.markEmailVerified(userId);
    await repo.auth.deleteUserSessions(userId);

    const user = await repo.auth.findUserById(userId);
    const workspaces = await repo.auth.listUserWorkspaces(userId);
    const activeWorkspaceId = workspaces[0]?.id || DEFAULT_WORKSPACE_ID;

    // Never bypass TOTP MFA via email password reset.
    if (user?.mfaEnabled) {
      const mfaTicket = signMfaTicket(
        { userId, activeWorkspaceId, exp: Date.now() + 5 * 60_000 },
        config
      );
      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, 'auth.mfa_challenge_issued', {
          workspaceId: activeWorkspaceId,
          actorUserId: userId,
          actorEmail: user.email,
          actorMode: 'user_session',
          metadata: { source: 'password_reset' },
        })
      );
      return res.json({
        ok: true,
        authenticated: false,
        mfaRequired: true,
        mfaTicket,
        message: 'Password updated. Complete two-factor verification to sign in.',
      });
    }

    const ttlDays = getSessionTtlDays(config);
    const { rawToken } = await repo.auth.createSession({
      userId,
      activeWorkspaceId,
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
      ttlDays,
    });
    setUserSessionCookie(res, rawToken, ttlDays);
    req.headers.cookie = `${USER_COOKIE_NAME}=${encodeURIComponent(rawToken)}`;
    const status = await buildAuthStatus(req, repo, config);
    return res.json({ ok: true, ...status });
  });

  // ---------------------------------------------------------------------------
  // Google Sign-In (OpenID Connect)
  // ---------------------------------------------------------------------------

  router.get('/google/start', async (req, res) => {
    const clientId = config.oauth.googleAuth?.clientId || config.oauth.google.clientId;
    const clientSecret = config.oauth.googleAuth?.clientSecret || config.oauth.google.clientSecret;
    if (!clientId || !clientSecret) {
      return res.redirect('/login?auth_error=Google+Sign-In+is+not+configured+on+this+server');
    }

    const inviteToken = typeof req.query.invite === 'string' ? req.query.invite.trim() : '';
    const workspaceName = typeof req.query.workspace === 'string' ? req.query.workspace.trim() : '';
    const rawReturnTo = typeof req.query.return_to === 'string' ? req.query.return_to.trim() : '';
    const returnTo = rawReturnTo.startsWith('/oauth/authorize') && !rawReturnTo.startsWith('//') ? rawReturnTo : '';
    const state = await repo.createAuthOAuthState({ inviteToken, workspaceName, returnTo });
    const redirectUri = `${config.appUrl}/api/auth/google/callback`;

    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', 'openid email profile');
    url.searchParams.set('prompt', 'select_account');
    url.searchParams.set('state', state);

    if (req.query.mode === 'json') {
      return res.json({ url: url.toString(), redirectUri });
    }
    return res.redirect(url.toString());
  });

  router.get('/google/callback', async (req, res) => {
    try {
      const clientId = config.oauth.googleAuth?.clientId || config.oauth.google.clientId;
      const clientSecret = config.oauth.googleAuth?.clientSecret || config.oauth.google.clientSecret;
      if (!clientId || !clientSecret) {
        return res.redirect('/login?auth_error=Google+Sign-In+is+not+configured');
      }

      if (req.query.error) {
        return res.redirect(`/login?auth_error=${encodeURIComponent(String(req.query.error))}`);
      }

      const code = typeof req.query.code === 'string' ? req.query.code : '';
      const state = typeof req.query.state === 'string' ? req.query.state : '';
      if (!code || !state) {
        return res.redirect('/login?auth_error=Missing+Google+sign-in+code');
      }

      const meta = await repo.consumeAuthOAuthState(state);
      if (!meta) {
        return res.redirect('/login?auth_error=Google+sign-in+session+expired.+Please+try+again.');
      }

      const redirectUri = `${config.appUrl}/api/auth/google/callback`;
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        }),
      });
      const tokenJson = (await tokenRes.json()) as { access_token?: string; error?: string; error_description?: string };
      if (!tokenRes.ok || !tokenJson.access_token) {
        const msg = tokenJson.error_description || tokenJson.error || 'Google token exchange failed';
        return res.redirect(`/login?auth_error=${encodeURIComponent(msg)}`);
      }

      const profileRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      });
      const profile = (await profileRes.json()) as {
        sub?: string;
        email?: string;
        email_verified?: boolean;
        name?: string;
        picture?: string;
      };
      if (!profileRes.ok || !profile.sub || !profile.email) {
        return res.redirect('/login?auth_error=Unable+to+read+Google+profile');
      }

      const email = profile.email.trim().toLowerCase();
      const inviteToken = typeof meta.inviteToken === 'string' ? meta.inviteToken.trim() : '';
      const requestedWorkspaceName = typeof meta.workspaceName === 'string' ? meta.workspaceName.trim() : '';

      let user = await repo.auth.findUserByGoogleSub(profile.sub);
      if (!user) {
        const byEmail = await repo.auth.findUserByEmail(email);
        if (byEmail) {
          if (profile.email_verified !== true) {
            return res.redirect(
              '/login?auth_error=' +
                encodeURIComponent(
                  'Your Google email address must be verified before it can be linked to an existing account.'
                )
            );
          }
          user = await repo.auth.linkGoogleAccount(byEmail.id, profile.sub, {
            avatarUrl: profile.picture || null,
            verifyEmail: true,
          });
        } else {
          const existingCount = await repo.auth.countUsers();
          const isConfiguredSuperAdmin = Boolean(config.superAdminEmail && email === config.superAdminEmail.toLowerCase());
          const isFreshBootstrapOwner = existingCount === 0 && !config.adminPassword && !inviteToken;
          const shouldBeSuperAdmin = isConfiguredSuperAdmin || isFreshBootstrapOwner;

          if (!shouldBeSuperAdmin) {
            if (!inviteToken) {
              return res.redirect(
                '/login?auth_error=' +
                  encodeURIComponent(
                    'UNO Data is currently invite-only. Please use an invitation link from a workspace administrator to create an account.'
                  )
              );
            }
            const invitePreview = await repo.auth.getInvitationByToken(inviteToken);
            if (!invitePreview || invitePreview.expired || invitePreview.accepted) {
              return res.redirect(
                '/login?auth_error=' +
                  encodeURIComponent(
                    'This invitation link is invalid, expired, or has already been used. Ask your workspace administrator for a new invite.'
                  )
              );
            }
            const policy = await repo.auth.getWorkspaceSecurityPolicy(invitePreview.workspaceId);
            if (Array.isArray(policy.allowedEmailDomains) && policy.allowedEmailDomains.length > 0) {
              const domain = email.split('@')[1] || '';
              const allowed = policy.allowedEmailDomains
                .map((d) => String(d).trim().toLowerCase().replace(/^@/, ''))
                .filter(Boolean);
              if (allowed.length > 0 && !allowed.includes(domain)) {
                return res.redirect(
                  '/login?auth_error=' +
                    encodeURIComponent(
                      'This email domain is not allowed by the workspace security policy.'
                    )
                );
              }
            }
          }

          user = await repo.auth.createUser({
            email,
            name: profile.name || email.split('@')[0],
            googleSub: profile.sub,
            avatarUrl: profile.picture || null,
            emailVerified: Boolean(profile.email_verified),
            isSuperAdmin: shouldBeSuperAdmin,
          });
        }
      } else {
        await repo.auth.recordUserLogin(user.id);
      }

      if (!user) {
        return res.redirect('/login?auth_error=Account+creation+failed');
      }

      let activeWorkspaceId = DEFAULT_WORKSPACE_ID;

      if (inviteToken) {
        const accepted = await repo.auth.acceptInvitation(inviteToken, user.id);
        if (accepted) {
          activeWorkspaceId = accepted.workspaceId;
        }
      }

      if (activeWorkspaceId === DEFAULT_WORKSPACE_ID) {
        const workspaces = await repo.auth.listUserWorkspaces(user.id);
        if (workspaces.length > 0) {
          activeWorkspaceId = workspaces[0].id;
        } else if (user.isSuperAdmin && !(await repo.auth.defaultWorkspaceHasOwner())) {
          const claimed = await repo.auth.claimDefaultWorkspaceForUser(user.id, requestedWorkspaceName);
          activeWorkspaceId = claimed.id;
        } else {
          const ws = await repo.auth.createWorkspace({
            name: requestedWorkspaceName || `${user.name || email.split('@')[0]}'s Workspace`,
            ownerUserId: user.id,
          });
          activeWorkspaceId = ws.id;
        }
      }

      const safeReturnTo =
        typeof meta.returnTo === 'string' &&
        meta.returnTo.startsWith('/oauth/authorize') &&
        !meta.returnTo.startsWith('//')
          ? meta.returnTo
          : undefined;

      if (user.mfaEnabled) {
        const mfaTicket = signMfaTicket(
          { userId: user.id, activeWorkspaceId, exp: Date.now() + 5 * 60_000, returnTo: safeReturnTo },
          config
        );
        setMfaTicketCookie(res, mfaTicket, 300);
        await recordAuditEvent(
          repo.db,
          auditFromRequest(req, 'auth.mfa_challenge_issued', {
            workspaceId: activeWorkspaceId,
            actorUserId: user.id,
            actorEmail: user.email,
            actorMode: 'user_session',
            metadata: { provider: 'google' },
          })
        );
        return res.redirect('/login?mfa=1');
      }

      const ttlDays = getSessionTtlDays(config);
      const { rawToken } = await repo.auth.createSession({
        userId: user.id,
        activeWorkspaceId,
        userAgent: req.headers['user-agent'],
        ipAddress: req.ip,
        ttlDays,
      });
      setUserSessionCookie(res, rawToken, ttlDays);
      await recordAuditEvent(
        repo.db,
        auditFromRequest(req, 'auth.google_login', {
          workspaceId: activeWorkspaceId,
          actorUserId: user.id,
          actorEmail: user.email,
          actorMode: 'user_session',
        })
      );
      return res.redirect(safeReturnTo || '/');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed';
      return res.redirect(`/login?auth_error=${encodeURIComponent(msg)}`);
    }
  });

  return router;
}
