# UNO Data — PII Compliance & Data Protection Reference

*Last updated: December 29, 2026*

This document summarizes UNO Data's personal data inventory, technical safeguards, retention schedule, Data Subject Request (DSR) workflows, subprocessor boundaries, and incident response checklist.

> **Important Healthcare / HIPAA Boundary:** UNO Data is engineered for **non-PHI aggregate marketing and analytics reporting**. Do **not** ingest Protected Health Information (PHI — patient names, MRNs, caller phone numbers, call recordings, clinical details, or form submissions) unless written Business Associate Agreements (BAAs) are executed with Railway, Resend, and every connected vendor.

---

## 1. Personal Data Inventory

| Table / Source | Fields Stored | Protection |
| --- | --- | --- |
| `users` | `email`, `name`, `avatar_url`, `google_sub`, `last_login_at` | `scrypt` password hashes; MFA secrets encrypted with AES-256-GCM; never exposed via public APIs |
| `user_passkeys` | `credential_id`, `public_key`, `label`, `device_type`, `last_used_at` | WebAuthn public keys only (no biometric material leaves user device); `userVerification: required` |
| `user_sessions` | `token_hash`, `ip_address`, `user_agent`, `expires_at` | One-way SHA-256 token hashes; HttpOnly `SameSite=Lax` cookies; auto-pruned after retention TTL |
| `workspace_invitations` | `email`, `role`, `token_hash`, `expires_at` | One-way SHA-256 token hashes; unaccepted expired invites auto-pruned |
| `waitlist_entries` | `email`, `name`, `status`, `created_at` | Declined/unconverted entries auto-pruned after `RETENTION_WAITLIST_DAYS` |
| `audit_logs` | `actor_user_id`, `actor_email`, `action`, `ip_address`, `user_agent`, `metadata_json` | Append-only PostgreSQL trigger (`prevent_audit_log_mutation`); secrets automatically redacted |
| `commerce_orders` (Stripe / Shopify / WooCommerce) | `customer_hash` (24-char hex) | Keyed **HMAC-SHA256** pseudonym (`PII_HASH_KEY` or domain-separated `ENCRYPTION_KEY`); no raw emails or names |
| `metrics_daily` (CallRail) | `tracking_phone_number` (marketing line), call counts, durations | Never requests caller phone numbers, caller names, recordings, or transcripts |

CI guard test [`tests/pii-compliance.test.ts`](../tests/pii-compliance.test.ts) fails the build if any connector requests banned direct PII fields (`customer_phone_number`, `caller_name`, `caller_number`, `recording_url`, `patient_name`, `date_of_birth`, `billing_address`, `shipping_address`, `first_name`, `last_name`, `ssn`).

---

## 2. Subprocessors (External Action Required)

| Subprocessor | Purpose | Action Required |
| --- | --- | --- |
| **Railway** | Cloud hosting & private PostgreSQL | Execute DPA; verify automated encrypted backups & restore drills |
| **Resend** | Transactional email (invites, verification, resets, alerts) | Execute DPA; verify SPF/DKIM/DMARC |
| **User-Configured AI Providers** | Optional AI Dashboard Studio template generation | Execute DPA per provider used; live numeric metrics stay client-side in sandboxed `connect-src 'none'` iframes |

---

## 3. Automated Retention Schedule

Executed daily at **04:15 UTC** under a PostgreSQL advisory lock (`SyncScheduler.runMaintenance()` → `runRetentionCleanup()`):

| Artifact | Default TTL | Env Override |
| --- | --- | --- |
| Expired `user_sessions` | 30 days past expiry | `RETENTION_EXPIRED_AUTH_DAYS` |
| Expired / used `auth_tokens` | 30 days past use/expiry | `RETENTION_EXPIRED_AUTH_DAYS` |
| Expired / used `webauthn_challenges` | 30 days past use/expiry | `RETENTION_EXPIRED_AUTH_DAYS` |
| Unaccepted expired `workspace_invitations` | 30 days past expiry | `RETENTION_EXPIRED_AUTH_DAYS` |
| Expired `rate_limit_buckets` | Immediately after `reset_at` | *(automatic)* |
| Pending / declined `waitlist_entries` | 365 days | `RETENTION_WAITLIST_DAYS` |
| `audit_logs` | Retained (append-only trigger) | Exempted per GDPR Art. 17(3)(b)/(e) |
| Connected source metrics & tokens | While connection is active | `ON DELETE CASCADE` on connection removal |

---

## 4. Data Subject Request (DSR) Workflows

- **Self-Serve Data Export (Access / Portability):** `GET /api/auth/export` (or *Team & Access → Privacy & Data Rights → Export My Data*). Downloads a JSON archive of the user's profile, workspace memberships, passkey metadata, active sessions, and up to 500 recent audit events. Records `auth.data_exported`.
- **Self-Serve Account Deletion (Erasure):** `DELETE /api/auth/account` (or *Team & Access → Privacy & Data Rights → Delete Account*). Requires exact email confirmation (plus current password if password-enabled). Blocks deletion if the user is the sole owner of a shared workspace with other members. Records an anonymized `auth.account_deleted` event and cascades removal of `users`, `user_sessions`, `auth_tokens`, `user_passkeys`, `webauthn_challenges`, and `workspace_members`.
- **Manual Requests:** `support@unomarketing.net` — fulfill within **7 business days**.

---

## 5. Incident Response & Breach Notification Checklist

1. **Contain:** Revoke affected API keys / OAuth grants / sessions (`Team & Access → Active Sessions` or Railway env rotation); rotate `ENCRYPTION_KEY` / `PII_HASH_KEY` if compromised.
2. **Preserve Evidence:** Export relevant entries from immutable `audit_logs` (do not alter database triggers).
3. **Assess Scope:** Identify affected workspaces, whether any personal data (emails, names, IPs) or tokens were exposed, and confirm whether any non-aggregate data was involved.
4. **Notify:** Engage legal counsel to evaluate notification timelines (e.g., **72 hours** for GDPR supervisory authorities; applicable US state breach notification laws; affected client contracts).
5. **Remediate & Document:** Patch root cause, add regression tests, verify restore integrity, and record post-incident actions.

---

## 6. Recommended Production Environment Variables

- `ENCRYPTION_KEY` — 64-hex-char AES-256-GCM master key *(required in production)*
- `PII_HASH_KEY` — dedicated 32+ byte secret for HMAC-SHA256 customer deduplication *(optional; defaults to domain-separated HMAC of `ENCRYPTION_KEY`)*
- `RETENTION_EXPIRED_AUTH_DAYS` — defaults to `30`
- `RETENTION_WAITLIST_DAYS` — defaults to `365`
- `ALLOW_LEGACY_ADMIN=false` and `ALLOW_QUERY_API_KEY=false`
