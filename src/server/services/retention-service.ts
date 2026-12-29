import type { AppConfig } from '../config.js';
import type { Database } from '../db/index.js';

export interface RetentionCleanupResult {
  expiredSessionsDeleted: number;
  expiredAuthTokensDeleted: number;
  expiredChallengesDeleted: number;
  expiredRateBucketsDeleted: number;
  staleWaitlistDeleted: number;
  expiredInvitationsDeleted: number;
}

/**
 * Purges expired transient authentication records, rate-limit buckets, and stale unconverted
 * waitlist entries according to configured retention TTLs.
 *
 * NOTE: `audit_logs` is intentionally NOT mutated or deleted because it is enforced as an
 * append-only compliance record via PostgreSQL trigger (GDPR Art. 17(3)(b)/(e) exemption).
 */
export async function runRetentionCleanup(
  db: Database,
  config?: AppConfig
): Promise<RetentionCleanupResult> {
  const expiredAuthDays = Math.min(Math.max(Number(config?.retention?.expiredAuthDays ?? 30), 1), 365);
  const waitlistDays = Math.min(Math.max(Number(config?.retention?.waitlistDays ?? 365), 30), 1825);

  const authCutoff = new Date(Date.now() - expiredAuthDays * 86_400_000).toISOString();
  const waitlistCutoff = new Date(Date.now() - waitlistDays * 86_400_000).toISOString();
  const nowIso = new Date().toISOString();

  const sessionsRes = await db.query(
    `DELETE FROM user_sessions WHERE expires_at < $1`,
    [authCutoff]
  );

  const tokensRes = await db.query(
    `DELETE FROM auth_tokens WHERE (used_at IS NOT NULL AND used_at < $1) OR expires_at < $1`,
    [authCutoff]
  );

  const challengesRes = await db.query(
    `DELETE FROM webauthn_challenges WHERE (used_at IS NOT NULL AND used_at < $1) OR expires_at < $1`,
    [authCutoff]
  );

  const rateRes = await db.query(
    `DELETE FROM rate_limit_buckets WHERE reset_at < $1`,
    [nowIso]
  );

  const invitationsRes = await db.query(
    `DELETE FROM workspace_invitations WHERE accepted_at IS NULL AND expires_at < $1`,
    [authCutoff]
  );

  // Only prune declined or still-unconverted waitlist rows older than waitlistDays.
  const waitlistRes = await db.query(
    `DELETE FROM waitlist_entries
     WHERE status IN ('pending', 'declined') AND created_at < $1`,
    [waitlistCutoff]
  );

  return {
    expiredSessionsDeleted: sessionsRes.rowCount || 0,
    expiredAuthTokensDeleted: tokensRes.rowCount || 0,
    expiredChallengesDeleted: challengesRes.rowCount || 0,
    expiredRateBucketsDeleted: rateRes.rowCount || 0,
    expiredInvitationsDeleted: invitationsRes.rowCount || 0,
    staleWaitlistDeleted: waitlistRes.rowCount || 0,
  };
}
