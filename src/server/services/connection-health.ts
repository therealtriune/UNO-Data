export type ConnectionErrorKind = 'needs_reauth' | 'transient' | 'permanent';

export interface ClassifiedConnectionError {
  kind: ConnectionErrorKind;
  userFriendlyHint: string;
}

const AUTH_ERROR_PATTERNS: RegExp[] = [
  /\binvalid_grant\b/i,
  /\binvalid_token\b/i,
  /\bunauthenticated\b/i,
  /\bunauthorized\b/i,
  /\b(?:http|status|error)\s*\(?401\)?\b/i,
  /\b401\b.*(?:unauthorized|token|auth|expired|invalid)/i,
  /error validating access token/i,
  /session has expired/i,
  /token has been expired or revoked/i,
  /access token (?:is )?(?:invalid|expired|revoked)/i,
  /refresh token (?:is )?(?:invalid|expired|revoked|missing)/i,
  /oauth(?:exception)?.*(?:\b190\b|\b102\b|expired|invalid|revoked)/i,
  /\(code\s*(?:190|102)\)/i,
  /"code"\s*:\s*(?:190|102)\b/i,
  /authentication failed/i,
  /re-?authenticate|reconnect (?:via|in|this)/i,
];

const TRANSIENT_ERROR_PATTERNS: RegExp[] = [
  /\b429\b/i,
  /too many requests/i,
  /rate[- ]?limit/i,
  /quota(?: exceeded| limit)/i,
  /\b(?:500|502|503|504)\b/i,
  /service unavailable/i,
  /temporarily unavailable/i,
  /bad gateway/i,
  /gateway timeout/i,
  /timed? ?out/i,
  /\betimedout\b/i,
  /\beconnreset\b/i,
  /\beconnrefused\b/i,
  /\benotfound\b/i,
  /socket hang up/i,
  /fetch failed/i,
  /network(?: error| timeout)/i,
  /abort(?:ed|error)/i,
  /please reduce the amount of data/i,
];

/**
 * Classifies a connector sync error into:
 * - `needs_reauth`: OAuth token revoked/expired -> stop retrying, prompt 1-click Reconnect, alert owner immediately.
 * - `transient`: 429 / 5xx / timeout / network blip -> auto-retry with exponential backoff before alerting.
 * - `permanent`: configuration or permission error (e.g. invalid account/property ID).
 */
export function classifyConnectionError(rawMessage: string): ClassifiedConnectionError {
  const msg = String(rawMessage || '').trim();
  for (const re of AUTH_ERROR_PATTERNS) {
    if (re.test(msg)) {
      return {
        kind: 'needs_reauth',
        userFriendlyHint: 'Authorization expired or was revoked. Click Reconnect to restore syncing without losing history.',
      };
    }
  }
  for (const re of TRANSIENT_ERROR_PATTERNS) {
    if (re.test(msg)) {
      return {
        kind: 'transient',
        userFriendlyHint: 'Temporary platform API hiccup or rate limit. Automatic retry has been scheduled.',
      };
    }
  }
  return {
    kind: 'permanent',
    userFriendlyHint: 'Sync failed due to a configuration or account permission error. Check connection settings.',
  };
}

/**
 * Exponential backoff delays for transient sync failures:
 * - Attempt 1 -> 5 minutes
 * - Attempt 2 -> 20 minutes
 * - Attempt 3 -> 60 minutes
 * - Attempt >3 -> 0 (stop auto-retrying)
 */
export function computeRetryDelayMs(consecutiveFailures: number): number {
  if (consecutiveFailures <= 0) return 0;
  if (consecutiveFailures === 1) return 5 * 60 * 1000;
  if (consecutiveFailures === 2) return 20 * 60 * 1000;
  if (consecutiveFailures === 3) return 60 * 60 * 1000;
  return 0;
}
