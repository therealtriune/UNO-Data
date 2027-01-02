import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Fingerprint,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { browserSupportsWebAuthn, startAuthentication } from '@simplewebauthn/browser';
import type { AuthStatusResponse } from '../../shared/types';
import { api, type InvitationPreview } from '../api';

export type AuthViewMode = 'login' | 'signup' | 'forgot' | 'reset' | 'verify' | 'invite';

interface AuthViewsProps {
  mode: AuthViewMode;
  googleAuthEnabled: boolean;
  legacyAdminEnabled: boolean;
  inviteToken?: string | null;
  actionToken?: string | null;
  initialError?: string | null;
  onAuthenticated: (status: AuthStatusResponse) => void;
  onSwitchMode: (nextMode: AuthViewMode, path: string) => void;
}

const ROLE_LABELS: Record<string, string> = {
  owner: 'Workspace Owner',
  admin: 'Workspace Admin',
  member: 'Team Member',
  viewer: 'Read-Only Viewer',
  client: 'Client Portal',
};

const GoogleIcon: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.54-5.17 3.54-8.87Z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.08 7.94-2.91l-3.88-3c-1.08.72-2.45 1.16-4.06 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.09A12 12 0 0 0 12 24Z"
    />
    <path
      fill="#FBBC05"
      d="M5.28 14.29A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.29V6.62H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.38l3.99-3.09Z"
    />
    <path
      fill="#EA4335"
      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.62l3.99 3.09c.95-2.85 3.6-4.96 6.72-4.96Z"
    />
  </svg>
);

export const AuthViews: React.FC<AuthViewsProps> = ({
  mode,
  googleAuthEnabled,
  legacyAdminEnabled,
  inviteToken,
  actionToken,
  initialError,
  onAuthenticated,
  onSwitchMode,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [name, setName] = useState('');
  const [useLegacyAdmin, setUseLegacyAdmin] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialError || null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [mfaTicket, setMfaTicket] = useState<string | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('mfa_ticket') || (params.get('mfa') === '1' ? '__cookie__' : null);
    } catch {
      return null;
    }
  });
  const [mfaCode, setMfaCode] = useState('');

  // Invite landing state
  const [inviteInfo, setInviteInfo] = useState<InvitationPreview | null>(null);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteSubMode, setInviteSubMode] = useState<'signup' | 'login'>('signup');

  // Email verification state (never consume token on passive page load or link preview)
  const [verifyState, setVerifyState] = useState<
    'confirm' | 'verifying' | 'verified' | 'already_verified' | 'expired' | 'superseded' | 'used' | 'invalid'
  >(actionToken ? 'confirm' : 'invalid');
  const [verifyInFlight, setVerifyInFlight] = useState(false);

  useEffect(() => {
    setError(initialError || null);
    setSuccessMsg(null);
  }, [mode, initialError]);

  // Load invite metadata whenever inviteToken is present
  useEffect(() => {
    if (!inviteToken) {
      setInviteInfo(null);
      return;
    }
    let cancelled = false;
    setInviteLoading(true);
    setError(null);
    api
      .getInvitationPreview(inviteToken)
      .then((res) => {
        if (cancelled) return;
        setInviteInfo(res.invitation);
        if (res.invitation.email) {
          setEmail(res.invitation.email);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to load invitation details.');
      })
      .finally(() => {
        if (!cancelled) setInviteLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [inviteToken]);

  // Prepare confirmation state when visiting /verify-email?token=... without consuming the token
  useEffect(() => {
    if (mode !== 'verify') return;
    if (!actionToken) {
      setVerifyState('invalid');
      setError('Verification token is missing from the link.');
      setSuccessMsg(null);
      return;
    }
    setVerifyState('confirm');
    setError(null);
    setSuccessMsg(null);
  }, [mode, actionToken]);

  const handleConfirmVerifyEmail = async () => {
    if (!actionToken || verifyInFlight) return;
    setVerifyInFlight(true);
    setVerifyState('verifying');
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await api.verifyEmail(actionToken);
      if (window.location.search.includes('token=')) {
        window.history.replaceState({}, '', '/verify-email');
      }
      if (res.verified) {
        setVerifyState(res.status === 'already_verified' ? 'already_verified' : 'verified');
        setSuccessMsg(
          res.message ||
            (res.alreadyVerified
              ? 'Your email address is already verified. No further action is needed.'
              : 'Your email address has been verified. You can now sign in to UNO Data.')
        );
      } else {
        setVerifyState(res.status);
        setError(res.error || 'This verification link is invalid or has expired.');
      }
    } catch (err) {
      setVerifyState('invalid');
      setError(err instanceof Error ? err.message : 'Unable to verify email right now. Please try again.');
    } finally {
      setVerifyInFlight(false);
    }
  };

  const startGoogleAuth = () => {
    const params = new URLSearchParams();
    if (inviteToken) params.set('invite', inviteToken);
    const qs = params.toString();
    window.location.href = `/api/auth/google/start${qs ? `?${qs}` : ''}`;
  };

  const handlePasskeyLogin = async () => {
    if (!browserSupportsWebAuthn()) {
      setError('Passkeys are not supported in this browser. Use email/password or Google Sign-In instead.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const start = await api.startPasskeyLogin(email.trim() || undefined);
      const assertion = await startAuthentication({
        optionsJSON: start.options as never,
      });
      const res = await api.verifyPasskeyLogin({
        challengeId: start.challengeId,
        response: assertion,
        ...(inviteToken ? { inviteToken } : {}),
      });
      onAuthenticated(res);
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      const msg = err instanceof Error ? err.message : 'Passkey sign-in failed.';
      if (name === 'NotAllowedError' || /cancel/i.test(msg)) {
        // User dismissed the browser passkey prompt; keep UI quiet.
        return;
      }
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = useLegacyAdmin
        ? await api.login({ password })
        : await api.login({
            email: email.trim(),
            password,
            ...(inviteToken ? { inviteToken } : {}),
          });
      if (res.mfaRequired && res.mfaTicket) {
        setMfaTicket(res.mfaTicket);
        setMfaCode('');
        return;
      }
      onAuthenticated(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleMfaVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaTicket || !mfaCode.trim()) return;
    setError(null);
    setBusy(true);
    try {
      const ticketArg = mfaTicket === '__cookie__' ? '' : mfaTicket;
      const res = await api.verifyMfaLogin(ticketArg, mfaCode.trim());
      if (window.location.search.includes('mfa_ticket=') || window.location.search.includes('mfa=')) {
        window.history.replaceState({}, '', '/login');
      }
      setMfaTicket(null);
      setMfaCode('');
      if (res.returnTo && res.returnTo.startsWith('/oauth/authorize') && !res.returnTo.startsWith('//')) {
        window.location.href = res.returnTo;
        return;
      }
      onAuthenticated(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid verification code.');
    } finally {
      setBusy(false);
    }
  };

  const handleSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.signup({
        name: name.trim(),
        email: email.trim(),
        password,
        ...(inviteToken ? { inviteToken } : {}),
      });
      onAuthenticated(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create account.');
    } finally {
      setBusy(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setBusy(true);
    try {
      const res = await api.forgotPassword(email.trim());
      setSuccessMsg(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send password reset email.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!actionToken) {
      setError('Missing password reset token. Please request a new reset link.');
      return;
    }
    if (password.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.resetPassword(actionToken, password);
      onAuthenticated(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password.');
    } finally {
      setBusy(false);
    }
  };

  const isInvitePage = mode === 'invite';
  const effectiveFormMode: AuthViewMode = isInvitePage ? inviteSubMode : mode;

  const leftHeading = isInvitePage && inviteInfo
    ? `Join ${inviteInfo.workspaceName}.`
    : mode === 'signup'
      ? 'UNO Data is invite-only.'
      : mode === 'forgot' || mode === 'reset'
        ? 'Recover workspace access.'
        : mode === 'verify'
          ? 'Verify your email address.'
          : 'Sign in to UNO Data.';

  const leftCopy = isInvitePage && inviteInfo
    ? `${inviteInfo.invitedByName || 'A workspace administrator'} invited you as ${ROLE_LABELS[inviteInfo.role] || inviteInfo.role}${inviteInfo.clientScope ? ` for ${inviteInfo.clientScope}` : ''}.`
    : mode === 'signup'
      ? 'Access to UNO Data is currently available by invitation only. Ask your workspace administrator for a personal invitation link.'
      : 'Manage 25 connected marketing, commerce, and CRM sources, reconcile real revenue, and publish live brand-matched client dashboards.';

  return (
    <main className="ps-login-shell">
      <div className="ps-login-left">
        <div className="ps-login-left-inner">
          <img
            src="/uno-data-logo-dark.png"
            alt="UNO Data | All Your Data, Safely In One Place"
            className="ps-footer-logo"
          />
          <div>
            <div className="ps-kicker light">
              <i />
              <span>{isInvitePage ? 'WORKSPACE INVITATION' : 'INVITE-ONLY PORTAL'}</span>
            </div>
            <h1>{leftHeading}</h1>
            <p>{leftCopy}</p>
          </div>
          <ul className="ps-login-list">
            <li>
              <Check size={14} color="#4FD8B8" /> Invite-only workspaces with role-based team &amp; client access
            </li>
            <li>
              <Check size={14} color="#4FD8B8" /> Dedicated client isolation &amp; protected credential storage
            </li>
            <li>
              <Check size={14} color="#4FD8B8" /> Live AI dashboards &amp; first-party revenue attribution
            </li>
          </ul>
        </div>
      </div>

      <div className="ps-login-right">
        <div className="ps-login-form auth-card-wrap">
          {isInvitePage && (
            <div className="auth-invite-banner">
              {inviteLoading ? (
                <div className="muted" style={{ fontSize: 13 }}>Loading invitation details...</div>
              ) : inviteInfo ? (
                <>
                  <div className="auth-invite-badge">
                    <Building2 size={14} />
                    <span>{inviteInfo.workspaceName}</span>
                    <span className="auth-role-chip">{ROLE_LABELS[inviteInfo.role] || inviteInfo.role}</span>
                  </div>
                  {inviteInfo.clientScope && (
                    <div className="auth-invite-scope">
                      Client Portal Scope: <strong>{inviteInfo.clientScope}</strong>
                    </div>
                  )}
                  {(inviteInfo.expired || inviteInfo.accepted) && (
                    <div className="badge badge-err" style={{ marginTop: 8 }}>
                      {inviteInfo.accepted
                        ? 'This invitation has already been accepted. Sign in below to open your workspace.'
                        : 'This invitation has expired. Ask your workspace admin to send a fresh invite link.'}
                    </div>
                  )}
                </>
              ) : null}
            </div>
          )}

          {/* VERIFY EMAIL VIEW */}
          {mode === 'verify' && (
            <div className="auth-stack">
              <div>
                <div className="ps-kicker dark"><i /><span>EMAIL VERIFICATION</span></div>
                <h2>
                  {verifyState === 'confirm'
                    ? 'Confirm your email address'
                    : verifyState === 'verifying'
                      ? 'Verifying your email...'
                      : verifyState === 'verified'
                        ? 'Email Verified'
                        : verifyState === 'already_verified'
                          ? 'Already Verified'
                          : verifyState === 'expired'
                            ? 'Verification Link Expired'
                            : verifyState === 'superseded'
                              ? 'Newer Verification Link Issued'
                              : verifyState === 'used'
                                ? 'Verification Link Already Used'
                                : 'Invalid Verification Link'}
                </h2>
                {verifyState === 'confirm' && (
                  <p>
                    Click the button below to confirm your email address. Opening this link alone does not use it, so email security scanners cannot consume it.
                  </p>
                )}
              </div>

              {(verifyState === 'verified' || verifyState === 'already_verified') && successMsg && (
                <div className="auth-alert auth-alert-success">
                  <CheckCircle2 size={16} />
                  <span>{successMsg}</span>
                </div>
              )}
              {error && (
                <div className="auth-alert auth-alert-error">
                  <AlertCircle size={16} />
                  <span>{error}</span>
                </div>
              )}

              {(verifyState === 'confirm' || verifyState === 'verifying') && (
                <button
                  type="button"
                  className="ps-btn-ink"
                  disabled={verifyInFlight || !actionToken}
                  style={{ width: '100%', justifyContent: 'center', padding: '13px 20px' }}
                  onClick={() => void handleConfirmVerifyEmail()}
                >
                  <CheckCircle2 size={14} />
                  {verifyInFlight ? 'Confirming...' : 'Confirm Email Verification'}
                </button>
              )}

              <button
                type="button"
                className={verifyState === 'confirm' || verifyState === 'verifying' ? 'auth-subtle-btn' : 'ps-btn-ink'}
                style={{ width: '100%', justifyContent: 'center', padding: verifyState === 'confirm' || verifyState === 'verifying' ? '8px 12px' : '13px 20px' }}
                onClick={() => onSwitchMode('login', '/login')}
              >
                Continue to Sign In <ArrowRight size={14} />
              </button>
            </div>
          )}

          {/* FORGOT PASSWORD VIEW */}
          {mode === 'forgot' && (
            <form className="auth-stack" onSubmit={handleForgotSubmit}>
              <div>
                <div className="ps-kicker dark"><i /><span>PASSWORD RECOVERY</span></div>
                <h2>Reset your password</h2>
                <p>Enter your account email and we will send you a secure reset link.</p>
              </div>

              {error && (
                <div className="auth-alert auth-alert-error">
                  <AlertCircle size={16} />
                  <span>{error}</span>
                </div>
              )}
              {successMsg && (
                <div className="auth-alert auth-alert-success">
                  <CheckCircle2 size={16} />
                  <span>{successMsg}</span>
                </div>
              )}

              <div className="field-group">
                <label className="field-label" htmlFor="auth-forgot-email">Work Email</label>
                <input
                  id="auth-forgot-email"
                  type="email"
                  className="input"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  autoFocus
                  required
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="ps-btn-ink"
                style={{ width: '100%', justifyContent: 'center', padding: '13px 20px' }}
              >
                <Mail size={14} /> {busy ? 'Sending...' : 'Send Reset Link'}
              </button>

              <div className="auth-switch-row">
                Remembered your password?{' '}
                <button type="button" className="auth-link-btn" onClick={() => onSwitchMode('login', '/login')}>
                  Back to Sign In
                </button>
              </div>
            </form>
          )}

          {/* RESET PASSWORD VIEW */}
          {mode === 'reset' && (
            <form className="auth-stack" onSubmit={handleResetSubmit}>
              <div>
                <div className="ps-kicker dark"><i /><span>SET NEW PASSWORD</span></div>
                <h2>Create a new password</h2>
                <p>Choose a strong password of at least 8 characters.</p>
              </div>

              {error && (
                <div className="auth-alert auth-alert-error">
                  <AlertCircle size={16} />
                  <span>{error}</span>
                </div>
              )}

              <div className="field-group">
                <label className="field-label" htmlFor="auth-reset-pw">New Password</label>
                <input
                  id="auth-reset-pw"
                  type="password"
                  className="input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  minLength={8}
                  autoFocus
                  required
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="auth-reset-pw2">Confirm New Password</label>
                <input
                  id="auth-reset-pw2"
                  type="password"
                  className="input"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter your new password"
                  minLength={8}
                  required
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="ps-btn-ink"
                style={{ width: '100%', justifyContent: 'center', padding: '13px 20px' }}
              >
                <KeyRound size={14} /> {busy ? 'Updating...' : 'Update Password & Sign In'}
              </button>
            </form>
          )}

          {/* DIRECT /signup ROUTE: INVITE-ONLY GATE */}
          {mode === 'signup' && !isInvitePage && (
            <div className="auth-stack">
              <div>
                <div className="ps-kicker dark"><i /><span>INVITE-ONLY ACCESS</span></div>
                <h2>Accounts are by invitation only</h2>
                <p>
                  UNO Data is currently invite-only. To create an account, open the personal invitation link sent by your workspace administrator.
                </p>
              </div>

              <div className="auth-invite-banner" style={{ marginBottom: 0 }}>
                <div className="auth-invite-badge">
                  <Lock size={14} />
                  <span>Already have an account or invitation?</span>
                </div>
                <div className="auth-invite-scope">
                  Sign in with your existing email, password, or linked Google account below.
                </div>
              </div>

              <button
                type="button"
                className="ps-btn-ink"
                style={{ width: '100%', justifyContent: 'center', padding: '13px 20px' }}
                onClick={() => onSwitchMode('login', '/login')}
              >
                Go to Workspace Sign In <ArrowRight size={14} />
              </button>
              <a
                href="/waitlist"
                className="ps-btn-secondary"
                style={{
                  width: '100%',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  padding: '12px 20px',
                  borderRadius: 10,
                  border: '1px solid #E2D5C8',
                  background: '#FFFCF8',
                  color: '#1C1613',
                  fontWeight: 600,
                  fontSize: 14,
                  textDecoration: 'none',
                }}
              >
                Join the Waitlist
              </a>
            </div>
          )}

          {/* MFA CHALLENGE VIEW */}
          {mfaTicket && mode !== 'verify' && mode !== 'forgot' && mode !== 'reset' && (
            <form className="auth-stack" onSubmit={handleMfaVerifySubmit}>
              <div>
                <div className="ps-kicker dark"><i /><span>TWO-FACTOR VERIFICATION</span></div>
                <h2>Enter verification code</h2>
                <p>Enter the 6-digit code from your authenticator app, or use a single-use recovery code.</p>
              </div>

              {error && (
                <div className="auth-alert auth-alert-error">
                  <AlertCircle size={16} />
                  <span>{error}</span>
                </div>
              )}

              <div className="field-group">
                <label className="field-label" htmlFor="auth-mfa-code">Authenticator or Recovery Code</label>
                <input
                  id="auth-mfa-code"
                  type="text"
                  className="input"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder="123456 or ABCDE-12345"
                  autoComplete="one-time-code"
                  autoFocus
                  required
                />
              </div>

              <button
                type="submit"
                disabled={busy || !mfaCode.trim()}
                className="ps-btn-ink"
                style={{ width: '100%', justifyContent: 'center', padding: '13px 20px' }}
              >
                <ShieldCheck size={14} /> {busy ? 'Verifying...' : 'Verify & Sign In'}
              </button>

              <button
                type="button"
                className="auth-subtle-btn"
                style={{ width: '100%', justifyContent: 'center' }}
                onClick={() => {
                  setMfaTicket(null);
                  setMfaCode('');
                  setError(null);
                  if (window.location.search.includes('mfa_ticket=') || window.location.search.includes('mfa=')) {
                    window.history.replaceState({}, '', '/login');
                  }
                }}
              >
                Back to Sign In
              </button>
            </form>
          )}

          {/* SIGN IN VIEW (or Login Tab inside Invite Landing) */}
          {!mfaTicket && effectiveFormMode === 'login' && mode !== 'verify' && mode !== 'forgot' && mode !== 'reset' && mode !== 'signup' && (
            <form className="auth-stack" onSubmit={handleLoginSubmit}>
              <div>
                <div className="ps-kicker dark"><i /><span>INVITE-ONLY ACCESS</span></div>
                <h2>{isInvitePage ? 'Sign in to accept invite' : 'Workspace Sign In'}</h2>
                <p>
                  {useLegacyAdmin
                    ? 'Enter your legacy server admin password to claim or open the primary workspace.'
                    : 'UNO Data is currently invite-only. Sign in with your invited account below.'}
                </p>
              </div>

              {error && (
                <div className="auth-alert auth-alert-error">
                  <AlertCircle size={16} />
                  <span>{error}</span>
                </div>
              )}

              {!useLegacyAdmin && (
                <>
                  {googleAuthEnabled && (
                    <button type="button" className="auth-google-btn" onClick={startGoogleAuth} disabled={busy}>
                      <GoogleIcon />
                      <span>Continue with Google</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="auth-google-btn"
                    onClick={handlePasskeyLogin}
                    disabled={busy}
                  >
                    <Fingerprint size={17} />
                    <span>Sign in with a passkey</span>
                  </button>
                  <div className="auth-divider">
                    <span>or continue with email</span>
                  </div>
                </>
              )}

              {!useLegacyAdmin && (
                <div className="field-group">
                  <label className="field-label" htmlFor="auth-login-email">Work Email</label>
                  <input
                    id="auth-login-email"
                    type="email"
                    className="input"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    autoFocus={!useLegacyAdmin}
                    required
                  />
                </div>
              )}

              <div className="field-group">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label className="field-label" htmlFor="auth-login-password">
                    {useLegacyAdmin ? 'Admin Password' : 'Password'}
                  </label>
                  {!useLegacyAdmin && (
                    <button
                      type="button"
                      className="auth-link-btn"
                      style={{ fontSize: 12 }}
                      onClick={() => onSwitchMode('forgot', '/forgot-password')}
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <input
                  id="auth-login-password"
                  type="password"
                  className="input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={useLegacyAdmin ? 'Enter server admin password' : 'Enter your password'}
                  autoFocus={useLegacyAdmin}
                  required
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="ps-btn-ink"
                style={{ width: '100%', justifyContent: 'center', padding: '13px 20px' }}
              >
                <Lock size={14} /> {busy ? 'Signing in...' : isInvitePage ? 'Sign In & Accept Invite' : 'Sign In to Workspace'}
              </button>

              {isInvitePage ? (
                <div className="auth-switch-row">
                  New to UNO Data?{' '}
                  <button type="button" className="auth-link-btn" onClick={() => setInviteSubMode('signup')}>
                    Create your account to accept
                  </button>
                </div>
              ) : (
                <div className="auth-switch-row">
                  UNO Data is invite-only. Need access? Ask your workspace administrator for an invitation link.
                </div>
              )}

              {!isInvitePage && legacyAdminEnabled && (
                <div className="auth-legacy-toggle">
                  <button
                    type="button"
                    className="auth-subtle-btn"
                    onClick={() => {
                      setUseLegacyAdmin((v) => !v);
                      setError(null);
                    }}
                  >
                    <ShieldCheck size={13} />
                    {useLegacyAdmin ? 'Sign in with Email & Password instead' : 'Owner access with legacy admin password'}
                  </button>
                </div>
              )}
            </form>
          )}

          {/* SIGN UP VIEW (ONLY INSIDE INVITE LANDING /invite/:token) */}
          {isInvitePage && effectiveFormMode === 'signup' && (
            <form className="auth-stack" onSubmit={handleSignupSubmit}>
              <div>
                <div className="ps-kicker dark"><i /><span>ACCEPT INVITATION</span></div>
                <h2>Create your account</h2>
                <p>Set your name and password to join this workspace immediately.</p>
              </div>

              {error && (
                <div className="auth-alert auth-alert-error">
                  <AlertCircle size={16} />
                  <span>{error}</span>
                </div>
              )}

              {googleAuthEnabled && (
                <>
                  <button type="button" className="auth-google-btn" onClick={startGoogleAuth}>
                    <GoogleIcon />
                    <span>Continue with Google</span>
                  </button>
                  <div className="auth-divider">
                    <span>or set up with email</span>
                  </div>
                </>
              )}

              <div className="field-group">
                <label className="field-label" htmlFor="auth-signup-name">Full Name</label>
                <input
                  id="auth-signup-name"
                  type="text"
                  className="input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                  autoFocus
                  required
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="auth-signup-email">Work Email</label>
                <input
                  id="auth-signup-email"
                  type="email"
                  className="input"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="alex@company.com"
                  required
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="auth-signup-pw">Password</label>
                <input
                  id="auth-signup-pw"
                  type="password"
                  className="input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  minLength={8}
                  required
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="ps-btn-ink"
                style={{ width: '100%', justifyContent: 'center', padding: '13px 20px' }}
              >
                <UserPlus size={14} />
                {busy ? 'Creating account...' : 'Create Account & Join Workspace'}
              </button>

              <div className="auth-switch-row">
                Already have an UNO Data account?{' '}
                <button type="button" className="auth-link-btn" onClick={() => setInviteSubMode('login')}>
                  Sign in to accept
                </button>
              </div>
            </form>
          )}

          <div className="ps-login-legal">
            <a href="/privacy">Privacy Policy</a> &middot; <a href="/terms">Terms of Service</a>
          </div>
        </div>
      </div>
    </main>
  );
};
