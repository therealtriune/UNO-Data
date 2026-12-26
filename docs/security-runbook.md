# UNO Data Security Runbook

This runbook documents production operator actions, compliance gates, and verification drills that cannot be automated inside the repository alone.

## 1. Data Classification & HIPAA/BAA Gate (Hospital Workspaces)

Before connecting any hospital or healthcare workspace (for example, Keck Medicine of USC) to live data:

- Confirm in writing with the hospital's InfoSec / Privacy team whether any ingested source can carry Protected Health Information (PHI) or patient-level identifiers.
- UNO Data is architected for aggregated marketing and analytics metrics (`metrics_daily`, `metrics_breakdowns`, campaign totals), **not** clinical records or patient-level PHI.
- If PHI or HIPAA-covered data is ever in scope, stop ingestion until executed Business Associate Agreements (BAAs) are in place with every infrastructure and subprocessor vendor (Railway or HIPAA-eligible cloud host, PostgreSQL provider, email provider, and any enabled LLM/MCP provider).
- Keep **Allow external AI dashboard generation** and **Allow external MCP assistant access** disabled in **Team & Access -> Security & AI/MCP Policy** for sensitive workspaces until explicitly approved by the hospital's security team.

## 2. Production Environment Variable Hardening (Railway)

Verify and update the following variables in Railway (never commit values to git):

1. **Retire legacy shared password:** Confirm your founder/admin account is claimed as a real user with MFA enabled, then remove `ADMIN_PASSWORD` from Railway. In production (`NODE_ENV=production`), legacy `ADMIN_PASSWORD` login is now disabled by default unless `ALLOW_LEGACY_ADMIN=true` is explicitly set.
2. **Isolate PostgreSQL reporting reader:** Remove `LOOKER_READER_PASSWORD` from Railway and ensure `LOOKER_READER_ALLOW_CROSS_TENANT` is **unset** (or `false`). Direct PostgreSQL reporting views span all workspaces under the owner role; use the workspace-scoped OAuth Looker Studio connector instead. On startup, the server revokes table privileges and sets `NOLOGIN` on `looker_reader` when `LOOKER_READER_ALLOW_CROSS_TENANT` is not `true`.
3. **Verify TLS certificate validation:** Leave `DATABASE_SSL_REJECT_UNAUTHORIZED` unset (defaults to `true` for all non-local PostgreSQL hosts). If your managed Postgres provider uses a private/self-signed CA certificate, set `DATABASE_SSL_CA` (PEM content) or `PGSSLROOTCERT` (path to CA bundle).
4. **Keep deprecated query-string keys disabled:** Ensure `ALLOW_QUERY_API_KEY` is unset (defaults to `false`). All REST API v1 and MCP clients must use `Authorization: Bearer <key>` or `x-api-key`.
5. **Session lifetime controls (optional):** Defaults are `SESSION_TTL_DAYS=7` and `SESSION_IDLE_HOURS=24`. Adjust only if required by customer policy.
6. **Encryption key:** Ensure `ENCRYPTION_KEY` is set to a cryptographically strong 32-byte hex secret (64 hex chars). Store a copy in your team password manager / KMS before rotating.

## 3. Account & Workspace Controls Checklist

- Enroll **Two-Factor Authentication (TOTP MFA)** for every Platform Super Admin, Workspace Owner, and Workspace Admin under **Team & Access -> Two-Factor Authentication (MFA)**.
- Save the 10 single-use recovery codes in an encrypted password manager.
- Enable **Require MFA for workspace admins and owners** on all hospital/client workspaces.
- Set **Allowed Email Domains** (for example, `med.usc.edu, unomarketing.net`) where appropriate.
- Review **Active Sessions** and **Security Audit Log** periodically; revoke unfamiliar sessions immediately.
- Note: PostgreSQL enforces immutability on `audit_logs` via the `audit_logs_immutable` trigger (`UPDATE` and `DELETE` raise exceptions).

## 4. Email Authentication (SPF, DKIM, DMARC)

Verify DNS records for `unomarketing.net` (and any sending subdomain configured with Resend):

- **SPF:** Single TXT record authorizing only approved senders (including Resend).
- **DKIM:** Resend-issued CNAME/TXT DKIM keys verified in the Resend dashboard.
- **DMARC:** `_dmarc.unomarketing.net` starting with `p=quarantine` (moving to `p=reject` after monitoring aggregate reports).

## 5. Backups & Restore Verification Drill

Run a quarterly backup/restore drill against an **isolated staging/local database** (never restore over production):

1. Confirm Railway PostgreSQL automated daily backups and point-in-time recovery (PITR) retention are active in the Railway dashboard (record retention days and RPO/RTO targets).
2. Run [`scripts/verify-backup-restore.sh`](../scripts/verify-backup-restore.sh) with a read-only dump source URL and a dedicated temporary restore database URL:
   ```bash
   SOURCE_DATABASE_URL="postgres://readonly_user:...@source-host/railway" \
   RESTORE_DATABASE_URL="postgres://postgres:...@127.0.0.1:5432/uno_restore_drill" \
   ./scripts/verify-backup-restore.sh
   ```
3. Record the drill date, dump size, restore duration, and table row counts (`users`, `workspaces`, `connections`, `metrics_daily`, `audit_logs`).
4. Confirm encrypted backup storage and drop the temporary restore database after verification.

## 6. Incident Response Quick Checklist

1. **Suspected compromised API key or OAuth token:** Revoke immediately in **Settings -> API Keys & Connected Apps**. Inspect `audit_logs` by `request_id` or `actor_email`.
2. **Suspected compromised user account:** Revoke all user sessions, force password reset, review `auth.login` / `auth.mfa_*` audit events, and check `api_keys` / `destinations` created after the suspicious login.
3. **Key rotation:** Follow a staged dual-key migration for `ENCRYPTION_KEY` (never overwrite `ENCRYPTION_KEY` in place without re-encrypting `connections.encrypted_credentials`, `destinations.encrypted_config`, `llm_providers.encrypted_api_key`, and `users.mfa_secret_enc`).
4. **Notification:** Escalate immediately to `support@unomarketing.net` and follow contractual / customer breach-notification timelines.
