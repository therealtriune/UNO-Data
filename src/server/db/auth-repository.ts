import crypto from 'node:crypto';
import type {
  SessionSummary,
  SuperAdminOverviewData,
  UserPreferences,
  UserSummary,
  WaitlistEntry,
  WaitlistStatus,
  WorkspaceInvitationSummary,
  WorkspaceMemberSummary,
  WorkspaceRole,
  WorkspaceSecurityPolicy,
  WorkspaceSummary,
} from '../../shared/types.js';
import { createId, hashApiKey, hashPasscode, verifyPasscode } from '../crypto.js';
import type { Database } from './index.js';

export const DEFAULT_WORKSPACE_ID = 'ws_default';

export function parseSecurityPolicy(raw: unknown): WorkspaceSecurityPolicy {
  let obj: Record<string, unknown> = {};
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      obj = {};
    }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  }
  const policy: WorkspaceSecurityPolicy = {};
  if (typeof obj.requireMfaForAdmins === 'boolean') policy.requireMfaForAdmins = obj.requireMfaForAdmins;
  if (typeof obj.allowExternalAi === 'boolean') policy.allowExternalAi = obj.allowExternalAi;
  if (typeof obj.allowMcpAccess === 'boolean') policy.allowMcpAccess = obj.allowMcpAccess;
  if (typeof obj.allowQueryApiKey === 'boolean') policy.allowQueryApiKey = obj.allowQueryApiKey;
  if (Array.isArray(obj.allowedEmailDomains)) {
    policy.allowedEmailDomains = obj.allowedEmailDomains
      .map((d) => String(d || '').trim().toLowerCase().replace(/^@/, ''))
      .filter((d) => Boolean(d) && d.includes('.'));
  }
  return policy;
}

function toIso(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

function slugifyWorkspace(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  const suffix = crypto.randomBytes(3).toString('hex');
  return `${base || 'workspace'}-${suffix}`;
}

export interface StoredUserRecord extends UserSummary {
  passwordHash: string | null;
  googleSub: string | null;
}

export interface UserMfaState {
  mfaEnabled: boolean;
  mfaSecretEnc: string | null;
  mfaRecoveryHashes: string[];
  mfaEnrolledAt: string | null;
}

export interface SessionRecord {
  id: string;
  userId: string;
  activeWorkspaceId: string | null;
  expiresAt: string;
  lastSeenAt?: string;
}

export interface InvitationPreview {
  id: string;
  workspaceId: string;
  workspaceName: string;
  email: string;
  role: WorkspaceRole;
  clientScope: string | null;
  invitedByName: string | null;
  expiresAt: string;
  expired: boolean;
  accepted: boolean;
}

export class AuthRepository {
  constructor(private readonly db: Database) {}

  private mapUser(r: Record<string, unknown>): StoredUserRecord {
    let preferences: UserPreferences = {};
    if (typeof r.preferences_json === 'string' && r.preferences_json.trim()) {
      try {
        const parsed = JSON.parse(r.preferences_json) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          preferences = parsed as UserPreferences;
        }
      } catch {
        preferences = {};
      }
    } else if (r.preferences_json && typeof r.preferences_json === 'object' && !Array.isArray(r.preferences_json)) {
      preferences = r.preferences_json as UserPreferences;
    }
    return {
      id: String(r.id),
      email: String(r.email),
      name: String(r.name || ''),
      avatarUrl: r.avatar_url ? String(r.avatar_url) : null,
      emailVerified: Boolean(r.email_verified),
      isSuperAdmin: Boolean(r.is_super_admin),
      hasPassword: Boolean(r.password_hash),
      hasGoogle: Boolean(r.google_sub),
      mfaEnabled: Boolean(r.mfa_enabled),
      preferences,
      createdAt: toIso(r.created_at) || new Date().toISOString(),
      lastLoginAt: toIso(r.last_login_at),
      passwordHash: r.password_hash ? String(r.password_hash) : null,
      googleSub: r.google_sub ? String(r.google_sub) : null,
    };
  }

  toPublicUser(u: StoredUserRecord): UserSummary {
    const { passwordHash: _pw, googleSub: _gs, ...summary } = u;
    return summary;
  }

  private mapWorkspace(r: Record<string, unknown>, fallbackRole: WorkspaceRole = 'member'): WorkspaceSummary {
    const rawRole = String(r.role || fallbackRole);
    const role: WorkspaceRole =
      rawRole === 'owner' || rawRole === 'admin' || rawRole === 'member' || rawRole === 'viewer' || rawRole === 'client'
        ? rawRole
        : fallbackRole;
    return {
      id: String(r.id),
      name: String(r.name),
      slug: String(r.slug),
      ownerUserId: r.owner_user_id ? String(r.owner_user_id) : null,
      brandColor: r.brand_color ? String(r.brand_color) : null,
      logoUrl: r.logo_url ? String(r.logo_url) : null,
      themePreset:
        r.theme_preset === 'keck_usc'
          ? 'keck_usc'
          : r.theme_preset === 'adstronaut'
          ? 'adstronaut'
          : 'default',
      securityPolicy: parseSecurityPolicy(r.security_policy),
      alertWebhookConfigured: Boolean(r.encrypted_alert_webhook_url),
      alertWebhookHint: r.alert_webhook_hint ? String(r.alert_webhook_hint) : null,
      role,
      clientScope: r.client_scope ? String(r.client_scope) : null,
      memberCount: r.member_count !== undefined ? Number(r.member_count || 0) : undefined,
      connectionCount: r.connection_count !== undefined ? Number(r.connection_count || 0) : undefined,
      dashboardCount: r.dashboard_count !== undefined ? Number(r.dashboard_count || 0) : undefined,
      createdAt: toIso(r.created_at) || new Date().toISOString(),
      updatedAt: toIso(r.updated_at) || new Date().toISOString(),
    };
  }

  // ---------------------------------------------------------------------------
  // Users
  // ---------------------------------------------------------------------------

  async countUsers(): Promise<number> {
    const res = await this.db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM users');
    return Number(res.rows[0]?.count || 0);
  }

  async findUserByEmail(email: string): Promise<StoredUserRecord | null> {
    const clean = email.trim().toLowerCase();
    if (!clean) return null;
    const res = await this.db.query<Record<string, unknown>>(
      'SELECT * FROM users WHERE LOWER(email) = $1 LIMIT 1',
      [clean]
    );
    return res.rows[0] ? this.mapUser(res.rows[0]) : null;
  }

  async findUserById(id: string): Promise<StoredUserRecord | null> {
    const res = await this.db.query<Record<string, unknown>>('SELECT * FROM users WHERE id = $1 LIMIT 1', [id]);
    return res.rows[0] ? this.mapUser(res.rows[0]) : null;
  }

  async findUserByGoogleSub(googleSub: string): Promise<StoredUserRecord | null> {
    const res = await this.db.query<Record<string, unknown>>(
      'SELECT * FROM users WHERE google_sub = $1 LIMIT 1',
      [googleSub]
    );
    return res.rows[0] ? this.mapUser(res.rows[0]) : null;
  }

  async createUser(input: {
    email: string;
    name: string;
    password?: string | null;
    googleSub?: string | null;
    avatarUrl?: string | null;
    emailVerified?: boolean;
    isSuperAdmin?: boolean;
  }): Promise<StoredUserRecord> {
    const id = createId('usr');
    const cleanEmail = input.email.trim().toLowerCase();
    const passwordHash = input.password ? hashPasscode(input.password) : null;
    await this.db.query(
      `INSERT INTO users (id, email, name, avatar_url, password_hash, google_sub, email_verified, is_super_admin, last_login_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())`,
      [
        id,
        cleanEmail,
        input.name.trim() || cleanEmail.split('@')[0],
        input.avatarUrl || null,
        passwordHash,
        input.googleSub || null,
        Boolean(input.emailVerified),
        Boolean(input.isSuperAdmin),
      ]
    );
    const created = await this.findUserById(id);
    if (!created) throw new Error('Failed to load newly created user');
    return created;
  }

  verifyUserPassword(user: StoredUserRecord, rawPassword: string): boolean {
    if (!user.passwordHash) return false;
    return verifyPasscode(rawPassword, user.passwordHash);
  }

  async recordUserLogin(userId: string): Promise<void> {
    await this.db.query('UPDATE users SET last_login_at = NOW(), updated_at = NOW() WHERE id = $1', [userId]);
  }

  async updateUserProfile(userId: string, patch: { name?: string; avatarUrl?: string | null }): Promise<StoredUserRecord | null> {
    const sets: string[] = ['updated_at = NOW()'];
    const params: unknown[] = [userId];
    if (patch.name !== undefined) {
      params.push(patch.name.trim());
      sets.push(`name = $${params.length}`);
    }
    if (patch.avatarUrl !== undefined) {
      params.push(patch.avatarUrl);
      sets.push(`avatar_url = $${params.length}`);
    }
    await this.db.query(`UPDATE users SET ${sets.join(', ')} WHERE id = $1`, params);
    return this.findUserById(userId);
  }

  async updateUserPreferences(
    userId: string,
    patch: { overviewKpiCards?: UserPreferences['overviewKpiCards'] | null }
  ): Promise<StoredUserRecord | null> {
    const existing = await this.findUserById(userId);
    if (!existing) return null;
    const next: UserPreferences = { ...(existing.preferences || {}) };
    if (patch.overviewKpiCards === null) {
      delete next.overviewKpiCards;
    } else if (patch.overviewKpiCards !== undefined) {
      next.overviewKpiCards = patch.overviewKpiCards;
    }
    await this.db.query(
      'UPDATE users SET preferences_json = $2, updated_at = NOW() WHERE id = $1',
      [userId, JSON.stringify(next)]
    );
    return this.findUserById(userId);
  }

  async updateUserPassword(userId: string, newPassword: string): Promise<void> {
    const hash = hashPasscode(newPassword);
    await this.db.query('UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1', [userId, hash]);
  }

  async linkGoogleAccount(
    userId: string,
    googleSub: string,
    options?: { avatarUrl?: string | null; verifyEmail?: boolean }
  ): Promise<StoredUserRecord | null> {
    await this.db.query(
      `UPDATE users
       SET google_sub = $2,
           avatar_url = COALESCE(avatar_url, $3),
           email_verified = CASE WHEN $4 THEN TRUE ELSE email_verified END,
           last_login_at = NOW(),
           updated_at = NOW()
       WHERE id = $1`,
      [userId, googleSub, options?.avatarUrl || null, options?.verifyEmail !== false]
    );
    return this.findUserById(userId);
  }

  async markEmailVerified(userId: string): Promise<void> {
    await this.db.query('UPDATE users SET email_verified = TRUE, updated_at = NOW() WHERE id = $1', [userId]);
  }

  async setUserSuperAdmin(userId: string, isSuperAdmin: boolean): Promise<StoredUserRecord | null> {
    await this.db.query('UPDATE users SET is_super_admin = $2, updated_at = NOW() WHERE id = $1', [userId, isSuperAdmin]);
    return this.findUserById(userId);
  }

  async getUserMfaState(userId: string): Promise<UserMfaState | null> {
    const res = await this.db.query<Record<string, unknown>>(
      'SELECT mfa_enabled, mfa_secret_enc, mfa_recovery_hashes, mfa_enrolled_at FROM users WHERE id = $1 LIMIT 1',
      [userId]
    );
    const r = res.rows[0];
    if (!r) return null;
    const rawHashes = r.mfa_recovery_hashes;
    let recoveryHashes: string[] = [];
    if (Array.isArray(rawHashes)) {
      recoveryHashes = rawHashes.map((v) => String(v));
    } else if (typeof rawHashes === 'string' && rawHashes.trim()) {
      try {
        const parsed = JSON.parse(rawHashes) as unknown;
        if (Array.isArray(parsed)) recoveryHashes = parsed.map((v) => String(v));
      } catch {
        recoveryHashes = [];
      }
    }
    return {
      mfaEnabled: Boolean(r.mfa_enabled),
      mfaSecretEnc: r.mfa_secret_enc ? String(r.mfa_secret_enc) : null,
      mfaRecoveryHashes: recoveryHashes,
      mfaEnrolledAt: toIso(r.mfa_enrolled_at),
    };
  }

  async setPendingMfaSecret(userId: string, encryptedSecret: string): Promise<void> {
    await this.db.query(
      'UPDATE users SET mfa_secret_enc = $2, mfa_enabled = FALSE, updated_at = NOW() WHERE id = $1',
      [userId, encryptedSecret]
    );
  }

  async enableMfa(userId: string, encryptedSecret: string, recoveryHashes: string[]): Promise<void> {
    await this.db.query(
      `UPDATE users
       SET mfa_enabled = TRUE,
           mfa_secret_enc = $2,
           mfa_recovery_hashes = $3::jsonb,
           mfa_enrolled_at = NOW(),
           updated_at = NOW()
       WHERE id = $1`,
      [userId, encryptedSecret, JSON.stringify(recoveryHashes)]
    );
  }

  async updateMfaRecoveryHashes(userId: string, recoveryHashes: string[]): Promise<void> {
    await this.db.query(
      'UPDATE users SET mfa_recovery_hashes = $2::jsonb, updated_at = NOW() WHERE id = $1',
      [userId, JSON.stringify(recoveryHashes)]
    );
  }

  async disableMfa(userId: string): Promise<void> {
    await this.db.query(
      `UPDATE users
       SET mfa_enabled = FALSE,
           mfa_secret_enc = NULL,
           mfa_recovery_hashes = '[]'::jsonb,
           mfa_enrolled_at = NULL,
           updated_at = NOW()
       WHERE id = $1`,
      [userId]
    );
  }

  // ---------------------------------------------------------------------------
  // Workspaces & Memberships
  // ---------------------------------------------------------------------------

  async getWorkspaceById(id: string, roleOverride: WorkspaceRole = 'owner', clientScope: string | null = null): Promise<WorkspaceSummary | null> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT w.*,
              (SELECT COUNT(*)::int FROM workspace_members m WHERE m.workspace_id = w.id) AS member_count,
              (SELECT COUNT(*)::int FROM connections c WHERE c.workspace_id = w.id) AS connection_count,
              (SELECT COUNT(*)::int FROM dashboards d WHERE d.workspace_id = w.id) AS dashboard_count
       FROM workspaces w WHERE w.id = $1 LIMIT 1`,
      [id]
    );
    if (!res.rows[0]) return null;
    return this.mapWorkspace({ ...res.rows[0], role: roleOverride, client_scope: clientScope }, roleOverride);
  }

  async defaultWorkspaceHasOwner(): Promise<boolean> {
    const res = await this.db.query<{ owner_user_id: string | null }>(
      'SELECT owner_user_id FROM workspaces WHERE id = $1',
      [DEFAULT_WORKSPACE_ID]
    );
    if (res.rows[0]?.owner_user_id) return true;
    const mem = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM workspace_members WHERE workspace_id = $1 AND role = 'owner'`,
      [DEFAULT_WORKSPACE_ID]
    );
    return Number(mem.rows[0]?.count || 0) > 0;
  }

  async claimDefaultWorkspaceForUser(userId: string, workspaceName?: string): Promise<WorkspaceSummary> {
    await this.db.query(
      `INSERT INTO workspaces (id, name, slug, owner_user_id)
       VALUES ($1, $2, 'uno-workspace', $3)
       ON CONFLICT (id) DO UPDATE SET
         owner_user_id = COALESCE(workspaces.owner_user_id, EXCLUDED.owner_user_id),
         name = CASE WHEN $4 <> '' THEN $4 ELSE workspaces.name END,
         updated_at = NOW()`,
      [DEFAULT_WORKSPACE_ID, workspaceName?.trim() || 'UNO Workspace', userId, workspaceName?.trim() || '']
    );
    await this.upsertMember({
      workspaceId: DEFAULT_WORKSPACE_ID,
      userId,
      role: 'owner',
      clientScope: null,
    });
    const ws = await this.getWorkspaceById(DEFAULT_WORKSPACE_ID, 'owner');
    if (!ws) throw new Error('Failed to load default workspace');
    return ws;
  }

  async createWorkspace(input: {
    name: string;
    ownerUserId: string;
    brandColor?: string | null;
    logoUrl?: string | null;
    themePreset?: string | null;
  }): Promise<WorkspaceSummary> {
    const id = createId('ws');
    const cleanName = input.name.trim() || 'My Workspace';
    const slug = slugifyWorkspace(cleanName);
    await this.db.query(
      `INSERT INTO workspaces (id, name, slug, owner_user_id, brand_color, logo_url, theme_preset)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        id,
        cleanName,
        slug,
        input.ownerUserId,
        input.brandColor || null,
        input.logoUrl || null,
        input.themePreset || null,
      ]
    );
    await this.upsertMember({
      workspaceId: id,
      userId: input.ownerUserId,
      role: 'owner',
      clientScope: null,
    });
    const ws = await this.getWorkspaceById(id, 'owner');
    if (!ws) throw new Error('Failed to load newly created workspace');
    return ws;
  }

  async getWorkspaceSecurityPolicy(workspaceId: string): Promise<WorkspaceSecurityPolicy> {
    if (!workspaceId) return {};
    const res = await this.db.query<{ security_policy: unknown }>(
      'SELECT security_policy FROM workspaces WHERE id = $1 LIMIT 1',
      [workspaceId]
    );
    return res.rows[0] ? parseSecurityPolicy(res.rows[0].security_policy) : {};
  }

  async updateWorkspace(
    workspaceId: string,
    patch: {
      name?: string;
      brandColor?: string | null;
      logoUrl?: string | null;
      themePreset?: string | null;
      securityPolicy?: WorkspaceSecurityPolicy;
    }
  ): Promise<WorkspaceSummary | null> {
    const sets: string[] = ['updated_at = NOW()'];
    const params: unknown[] = [workspaceId];
    if (patch.name !== undefined && patch.name.trim()) {
      params.push(patch.name.trim());
      sets.push(`name = $${params.length}`);
    }
    if (patch.brandColor !== undefined) {
      params.push(patch.brandColor || null);
      sets.push(`brand_color = $${params.length}`);
    }
    if (patch.logoUrl !== undefined) {
      params.push(patch.logoUrl || null);
      sets.push(`logo_url = $${params.length}`);
    }
    if (patch.themePreset !== undefined) {
      params.push(patch.themePreset || null);
      sets.push(`theme_preset = $${params.length}`);
    }
    if (patch.securityPolicy !== undefined) {
      const current = await this.getWorkspaceSecurityPolicy(workspaceId);
      const merged = parseSecurityPolicy({ ...current, ...patch.securityPolicy });
      params.push(JSON.stringify(merged));
      sets.push(`security_policy = $${params.length}::jsonb`);
    }
    const res = await this.db.query(`UPDATE workspaces SET ${sets.join(', ')} WHERE id = $1`, params);
    if (res.rowCount === 0) return null;
    return this.getWorkspaceById(workspaceId, 'owner');
  }

  async deleteWorkspace(workspaceId: string): Promise<boolean> {
    if (workspaceId === DEFAULT_WORKSPACE_ID) {
      throw new Error('The primary UNO Workspace cannot be deleted.');
    }
    const check = await this.db.query<{ id: string }>('SELECT id FROM workspaces WHERE id = $1 LIMIT 1', [workspaceId]);
    if (!check.rows[0]) return false;

    // Delete all tenant-scoped resources cleanly (connections & dashboards cascade metrics, orders, shares, OTPs)
    await this.db.query('DELETE FROM connections WHERE workspace_id = $1', [workspaceId]);
    await this.db.query('DELETE FROM destinations WHERE workspace_id = $1', [workspaceId]);
    await this.db.query('DELETE FROM schedules WHERE workspace_id = $1', [workspaceId]);
    await this.db.query('DELETE FROM sync_runs WHERE workspace_id = $1', [workspaceId]);
    await this.db.query('DELETE FROM api_keys WHERE workspace_id = $1', [workspaceId]);
    await this.db.query('DELETE FROM oauth_states WHERE workspace_id = $1', [workspaceId]);
    await this.db.query('DELETE FROM dashboards WHERE workspace_id = $1', [workspaceId]);
    await this.db.query('DELETE FROM llm_providers WHERE workspace_id = $1', [workspaceId]);
    await this.db.query('DELETE FROM survey_responses WHERE workspace_id = $1', [workspaceId]);
    await this.db.query('UPDATE user_sessions SET active_workspace_id = NULL WHERE active_workspace_id = $1', [workspaceId]);

    const res = await this.db.query('DELETE FROM workspaces WHERE id = $1', [workspaceId]);
    return res.rowCount > 0;
  }

  async listUserWorkspaces(userId: string): Promise<WorkspaceSummary[]> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT w.*, wm.role, wm.client_scope,
              (SELECT COUNT(*)::int FROM workspace_members m WHERE m.workspace_id = w.id) AS member_count,
              (SELECT COUNT(*)::int FROM connections c WHERE c.workspace_id = w.id) AS connection_count,
              (SELECT COUNT(*)::int FROM dashboards d WHERE d.workspace_id = w.id) AS dashboard_count
       FROM workspace_members wm
       INNER JOIN workspaces w ON w.id = wm.workspace_id
       WHERE wm.user_id = $1
       ORDER BY wm.created_at ASC`,
      [userId]
    );
    return res.rows.map((r) => this.mapWorkspace(r));
  }

  async getMembership(workspaceId: string, userId: string): Promise<{ role: WorkspaceRole; clientScope: string | null } | null> {
    const res = await this.db.query<{ role: string; client_scope: string | null }>(
      'SELECT role, client_scope FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 LIMIT 1',
      [workspaceId, userId]
    );
    if (!res.rows[0]) return null;
    const rawRole = String(res.rows[0].role);
    const role: WorkspaceRole =
      rawRole === 'owner' || rawRole === 'admin' || rawRole === 'member' || rawRole === 'viewer' || rawRole === 'client'
        ? rawRole
        : 'member';
    return { role, clientScope: res.rows[0].client_scope ? String(res.rows[0].client_scope) : null };
  }

  async upsertMember(input: {
    workspaceId: string;
    userId: string;
    role: WorkspaceRole;
    clientScope?: string | null;
  }): Promise<void> {
    const id = createId('mem');
    const cleanScope = input.role === 'client' ? (input.clientScope?.trim() || null) : null;
    await this.db.query(
      `INSERT INTO workspace_members (id, workspace_id, user_id, role, client_scope)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (workspace_id, user_id) DO UPDATE SET
         role = EXCLUDED.role,
         client_scope = EXCLUDED.client_scope`,
      [id, input.workspaceId, input.userId, input.role, cleanScope]
    );
  }

  async listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMemberSummary[]> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT wm.id, wm.workspace_id, wm.user_id, wm.role, wm.client_scope, wm.created_at,
              u.email, u.name, u.avatar_url, u.email_verified, u.last_login_at
       FROM workspace_members wm
       INNER JOIN users u ON u.id = wm.user_id
       WHERE wm.workspace_id = $1
       ORDER BY
         CASE wm.role
           WHEN 'owner' THEN 0
           WHEN 'admin' THEN 1
           WHEN 'member' THEN 2
           WHEN 'viewer' THEN 3
           ELSE 4
         END,
         wm.created_at ASC`,
      [workspaceId]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      userId: String(r.user_id),
      email: String(r.email),
      name: String(r.name || ''),
      avatarUrl: r.avatar_url ? String(r.avatar_url) : null,
      role: String(r.role) as WorkspaceRole,
      clientScope: r.client_scope ? String(r.client_scope) : null,
      emailVerified: Boolean(r.email_verified),
      createdAt: toIso(r.created_at) || new Date().toISOString(),
      lastLoginAt: toIso(r.last_login_at),
    }));
  }

  async countWorkspaceOwners(workspaceId: string): Promise<number> {
    const res = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM workspace_members WHERE workspace_id = $1 AND role = 'owner'`,
      [workspaceId]
    );
    return Number(res.rows[0]?.count || 0);
  }

  async updateMemberRole(
    workspaceId: string,
    userId: string,
    role: WorkspaceRole,
    clientScope?: string | null
  ): Promise<boolean> {
    const cleanScope = role === 'client' ? (clientScope?.trim() || null) : null;
    const res = await this.db.query(
      'UPDATE workspace_members SET role = $3, client_scope = $4 WHERE workspace_id = $1 AND user_id = $2',
      [workspaceId, userId, role, cleanScope]
    );
    return res.rowCount > 0;
  }

  async removeMember(workspaceId: string, userId: string): Promise<boolean> {
    const res = await this.db.query(
      'DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
      [workspaceId, userId]
    );
    return res.rowCount > 0;
  }

  // ---------------------------------------------------------------------------
  // Invitations
  // ---------------------------------------------------------------------------

  async createInvitation(input: {
    workspaceId: string;
    email: string;
    role: WorkspaceRole;
    clientScope?: string | null;
    invitedByUserId?: string | null;
    ttlDays?: number;
  }): Promise<{ invitation: WorkspaceInvitationSummary; rawToken: string }> {
    const id = createId('inv');
    const cleanEmail = input.email.trim().toLowerCase();
    const rawToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = hashApiKey(rawToken);
    const expiresAt = new Date(Date.now() + (input.ttlDays || 7) * 86_400_000);
    const cleanScope = input.role === 'client' ? (input.clientScope?.trim() || null) : null;

    // Replace any existing pending invite for same email + workspace
    await this.db.query(
      `DELETE FROM workspace_invitations WHERE workspace_id = $1 AND LOWER(email) = $2 AND accepted_at IS NULL`,
      [input.workspaceId, cleanEmail]
    );

    await this.db.query(
      `INSERT INTO workspace_invitations (id, workspace_id, email, role, client_scope, token_hash, invited_by_user_id, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, input.workspaceId, cleanEmail, input.role, cleanScope, tokenHash, input.invitedByUserId || null, expiresAt]
    );

    const res = await this.db.query<Record<string, unknown>>(
      `SELECT i.*, u.name AS invited_by_name
       FROM workspace_invitations i
       LEFT JOIN users u ON u.id = i.invited_by_user_id
       WHERE i.id = $1`,
      [id]
    );
    const r = res.rows[0];
    return {
      rawToken,
      invitation: {
        id: String(r.id),
        workspaceId: String(r.workspace_id),
        email: String(r.email),
        role: String(r.role) as WorkspaceRole,
        clientScope: r.client_scope ? String(r.client_scope) : null,
        invitedByName: r.invited_by_name ? String(r.invited_by_name) : null,
        expiresAt: toIso(r.expires_at) || expiresAt.toISOString(),
        createdAt: toIso(r.created_at) || new Date().toISOString(),
      },
    };
  }

  async listWorkspaceInvitations(workspaceId: string): Promise<WorkspaceInvitationSummary[]> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT i.*, u.name AS invited_by_name
       FROM workspace_invitations i
       LEFT JOIN users u ON u.id = i.invited_by_user_id
       WHERE i.workspace_id = $1 AND i.accepted_at IS NULL AND i.expires_at > NOW()
       ORDER BY i.created_at DESC`,
      [workspaceId]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      email: String(r.email),
      role: String(r.role) as WorkspaceRole,
      clientScope: r.client_scope ? String(r.client_scope) : null,
      invitedByName: r.invited_by_name ? String(r.invited_by_name) : null,
      expiresAt: toIso(r.expires_at) || new Date().toISOString(),
      createdAt: toIso(r.created_at) || new Date().toISOString(),
    }));
  }

  async getInvitationByToken(rawToken: string): Promise<InvitationPreview | null> {
    if (!rawToken || rawToken.length < 10) return null;
    const tokenHash = hashApiKey(rawToken.trim());
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT i.*, w.name AS workspace_name, u.name AS invited_by_name
       FROM workspace_invitations i
       INNER JOIN workspaces w ON w.id = i.workspace_id
       LEFT JOIN users u ON u.id = i.invited_by_user_id
       WHERE i.token_hash = $1 LIMIT 1`,
      [tokenHash]
    );
    const r = res.rows[0];
    if (!r) return null;
    const expiresAt = toIso(r.expires_at) || new Date(0).toISOString();
    return {
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      workspaceName: String(r.workspace_name),
      email: String(r.email),
      role: String(r.role) as WorkspaceRole,
      clientScope: r.client_scope ? String(r.client_scope) : null,
      invitedByName: r.invited_by_name ? String(r.invited_by_name) : null,
      expiresAt,
      expired: new Date(expiresAt).getTime() <= Date.now(),
      accepted: Boolean(r.accepted_at),
    };
  }

  async acceptInvitation(rawToken: string, userId: string): Promise<{ workspaceId: string; role: WorkspaceRole; clientScope: string | null } | null> {
    const invite = await this.getInvitationByToken(rawToken);
    if (!invite || invite.expired || invite.accepted) return null;

    const user = await this.findUserById(userId);
    if (!user) return null;

    // Require the accepting account email to match the invited email address.
    if (user.email.trim().toLowerCase() !== invite.email.trim().toLowerCase()) {
      return null;
    }

    // Enforce workspace allowed email domains policy when configured.
    const policy = await this.getWorkspaceSecurityPolicy(invite.workspaceId);
    if (Array.isArray(policy.allowedEmailDomains) && policy.allowedEmailDomains.length > 0) {
      const domain = user.email.trim().toLowerCase().split('@')[1] || '';
      const allowed = policy.allowedEmailDomains.map((d) => String(d).trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
      if (allowed.length > 0 && !allowed.includes(domain)) {
        return null;
      }
    }

    // Atomically consume the invitation so concurrent requests cannot replay it.
    const consumed = await this.db.query<{ id: string }>(
      `UPDATE workspace_invitations
       SET accepted_at = NOW()
       WHERE id = $1 AND accepted_at IS NULL AND expires_at > NOW()
       RETURNING id`,
      [invite.id]
    );
    if (consumed.rowCount === 0) return null;

    await this.upsertMember({
      workspaceId: invite.workspaceId,
      userId,
      role: invite.role,
      clientScope: invite.clientScope,
    });
    return {
      workspaceId: invite.workspaceId,
      role: invite.role,
      clientScope: invite.clientScope,
    };
  }

  async revokeInvitation(workspaceId: string, invitationId: string): Promise<boolean> {
    const res = await this.db.query(
      'DELETE FROM workspace_invitations WHERE workspace_id = $1 AND id = $2',
      [workspaceId, invitationId]
    );
    return res.rowCount > 0;
  }

  // ---------------------------------------------------------------------------
  // Sessions
  // ---------------------------------------------------------------------------

  async createSession(input: {
    userId: string;
    activeWorkspaceId: string;
    userAgent?: string;
    ipAddress?: string;
    ttlDays?: number;
  }): Promise<{ session: SessionRecord; rawToken: string }> {
    const id = createId('sess');
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashApiKey(rawToken);
    const expiresAt = new Date(Date.now() + (input.ttlDays || 7) * 86_400_000);
    const nowIso = new Date().toISOString();
    await this.db.query(
      `INSERT INTO user_sessions (id, user_id, active_workspace_id, token_hash, user_agent, ip_address, expires_at, last_seen_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())`,
      [
        id,
        input.userId,
        input.activeWorkspaceId,
        tokenHash,
        input.userAgent?.slice(0, 240) || null,
        input.ipAddress?.slice(0, 80) || null,
        expiresAt,
      ]
    );
    return {
      rawToken,
      session: {
        id,
        userId: input.userId,
        activeWorkspaceId: input.activeWorkspaceId,
        expiresAt: expiresAt.toISOString(),
        lastSeenAt: nowIso,
      },
    };
  }

  async getSessionByRawToken(rawToken: string | undefined, idleHours = 24): Promise<SessionRecord | null> {
    if (!rawToken || rawToken.length < 16) return null;
    const tokenHash = hashApiKey(rawToken);
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT id, user_id, active_workspace_id, expires_at, last_seen_at
       FROM user_sessions
       WHERE token_hash = $1 AND expires_at > NOW()
       LIMIT 1`,
      [tokenHash]
    );
    const r = res.rows[0];
    if (!r) return null;
    const lastSeenIso = toIso(r.last_seen_at);
    const lastSeenMs = lastSeenIso ? new Date(lastSeenIso).getTime() : Date.now();
    if (idleHours > 0 && Number.isFinite(lastSeenMs) && Date.now() - lastSeenMs > idleHours * 3_600_000) {
      await this.db.query('DELETE FROM user_sessions WHERE id = $1', [String(r.id)]).catch(() => {});
      return null;
    }
    // Throttle last_seen_at updates to at most once every 5 minutes to avoid write churn.
    if (!lastSeenIso || Date.now() - lastSeenMs > 5 * 60_000) {
      void this.db.query('UPDATE user_sessions SET last_seen_at = NOW() WHERE id = $1', [String(r.id)]).catch(() => {});
    }
    return {
      id: String(r.id),
      userId: String(r.user_id),
      activeWorkspaceId: r.active_workspace_id ? String(r.active_workspace_id) : null,
      expiresAt: toIso(r.expires_at) || new Date().toISOString(),
      lastSeenAt: lastSeenIso || new Date().toISOString(),
    };
  }

  async listUserSessions(userId: string, currentSessionId?: string | null): Promise<SessionSummary[]> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT id, active_workspace_id, user_agent, ip_address, created_at, last_seen_at, expires_at
       FROM user_sessions
       WHERE user_id = $1 AND expires_at > NOW()
       ORDER BY last_seen_at DESC, created_at DESC
       LIMIT 50`,
      [userId]
    );
    return res.rows.map((r) => {
      const id = String(r.id);
      return {
        id,
        activeWorkspaceId: r.active_workspace_id ? String(r.active_workspace_id) : null,
        userAgent: r.user_agent ? String(r.user_agent) : null,
        ipAddress: r.ip_address ? String(r.ip_address) : null,
        createdAt: toIso(r.created_at) || new Date().toISOString(),
        lastSeenAt: toIso(r.last_seen_at) || toIso(r.created_at) || new Date().toISOString(),
        expiresAt: toIso(r.expires_at) || new Date().toISOString(),
        current: Boolean(currentSessionId && id === currentSessionId),
      };
    });
  }

  async revokeSessionById(userId: string, sessionId: string): Promise<boolean> {
    const res = await this.db.query('DELETE FROM user_sessions WHERE user_id = $1 AND id = $2', [userId, sessionId]);
    return res.rowCount > 0;
  }

  async revokeOtherSessions(userId: string, currentSessionId: string): Promise<number> {
    const res = await this.db.query('DELETE FROM user_sessions WHERE user_id = $1 AND id <> $2', [
      userId,
      currentSessionId,
    ]);
    return res.rowCount;
  }

  async updateSessionWorkspace(sessionId: string, workspaceId: string): Promise<void> {
    await this.db.query('UPDATE user_sessions SET active_workspace_id = $2, last_seen_at = NOW() WHERE id = $1', [
      sessionId,
      workspaceId,
    ]);
  }

  async deleteSessionByRawToken(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    const tokenHash = hashApiKey(rawToken);
    await this.db.query('DELETE FROM user_sessions WHERE token_hash = $1', [tokenHash]);
  }

  async deleteUserSessions(userId: string): Promise<void> {
    await this.db.query('DELETE FROM user_sessions WHERE user_id = $1', [userId]);
  }

  // ---------------------------------------------------------------------------
  // Email Verification & Password Reset Tokens
  // ---------------------------------------------------------------------------

  async createAuthToken(
    userId: string,
    purpose: 'email_verify' | 'password_reset',
    ttlMinutes: number
  ): Promise<string> {
    const id = createId('tok');
    const rawToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = hashApiKey(rawToken);
    const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);
    await this.db.query(
      'UPDATE auth_tokens SET used_at = NOW() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL',
      [userId, purpose]
    );
    await this.db.query(
      'INSERT INTO auth_tokens (id, user_id, purpose, token_hash, expires_at) VALUES ($1,$2,$3,$4,$5)',
      [id, userId, purpose, tokenHash, expiresAt]
    );
    return rawToken;
  }

  async consumeAuthToken(rawToken: string, purpose: 'email_verify' | 'password_reset'): Promise<string | null> {
    if (!rawToken || rawToken.length < 16) return null;
    const tokenHash = hashApiKey(rawToken.trim());
    const res = await this.db.query<{ user_id: string }>(
      `UPDATE auth_tokens
       SET used_at = NOW()
       WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > NOW()
       RETURNING user_id`,
      [tokenHash, purpose]
    );
    return res.rows[0]?.user_id ? String(res.rows[0].user_id) : null;
  }

  /**
   * Verifies an email verification token without exposing any account PII.
   *
   * - Missing/short/unknown tokens always return `invalid`.
   * - Valid active tokens are atomically consumed (single-use) and mark the user verified,
   *   returning `already_verified` if the user was verified beforehand (e.g. via Google OAuth
   *   or Super Admin) and `verified` otherwise.
   * - Already-used or expired tokens return `already_verified` when the owning user is now
   *   verified (handles duplicate clicks, concurrent tabs, and superseded links gracefully),
   *   or `superseded` / `used` / `expired` when the user is still unverified.
   */
  async verifyEmailToken(
    rawToken: string
  ): Promise<{
    status: 'verified' | 'already_verified' | 'expired' | 'superseded' | 'used' | 'invalid';
    verified: boolean;
    alreadyVerified: boolean;
    message?: string;
    error?: string;
  }> {
    const trimmed = typeof rawToken === 'string' ? rawToken.trim() : '';
    if (!trimmed || trimmed.length < 16) {
      return {
        status: 'invalid',
        verified: false,
        alreadyVerified: false,
        error: 'This verification link is invalid. Sign in and request a new verification email.',
      };
    }

    const tokenHash = hashApiKey(trimmed);

    // Attempt atomic single-use consumption first while capturing prior verification state.
    const consumedRes = await this.db.query<{ user_id: string; was_verified: boolean }>(
      `UPDATE auth_tokens t
       SET used_at = NOW()
       FROM users u
       WHERE t.user_id = u.id
         AND t.token_hash = $1
         AND t.purpose = 'email_verify'
         AND t.used_at IS NULL
         AND t.expires_at > NOW()
       RETURNING t.user_id, u.email_verified AS was_verified`,
      [tokenHash]
    );

    const consumed = consumedRes.rows[0];
    if (consumed) {
      const userId = String(consumed.user_id);
      const wasVerified = Boolean(consumed.was_verified);
      if (!wasVerified) {
        await this.markEmailVerified(userId);
        return {
          status: 'verified',
          verified: true,
          alreadyVerified: false,
          message: 'Your email address has been verified.',
        };
      }
      return {
        status: 'already_verified',
        verified: true,
        alreadyVerified: true,
        message: 'Your email address is already verified. No further action is needed.',
      };
    }

    // Read-only classification for non-consumable tokens (never leaks email, name, or user ID).
    const inspectRes = await this.db.query<{
      used_at: Date | string | null;
      is_expired: boolean;
      email_verified: boolean;
      has_newer: boolean;
    }>(
      `SELECT
         t.used_at,
         (t.expires_at <= NOW()) AS is_expired,
         u.email_verified,
         EXISTS (
           SELECT 1 FROM auth_tokens t2
           WHERE t2.user_id = t.user_id
             AND t2.purpose = 'email_verify'
             AND t2.id <> t.id
             AND t2.created_at > t.created_at
         ) AS has_newer
       FROM auth_tokens t
       INNER JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = $1 AND t.purpose = 'email_verify'
       LIMIT 1`,
      [tokenHash]
    );

    const row = inspectRes.rows[0];
    if (!row) {
      return {
        status: 'invalid',
        verified: false,
        alreadyVerified: false,
        error: 'This verification link is invalid. Sign in and request a new verification email.',
      };
    }

    if (row.email_verified) {
      return {
        status: 'already_verified',
        verified: true,
        alreadyVerified: true,
        message: row.is_expired
          ? 'This verification link has expired, but your email address is already verified. No further action is needed.'
          : 'This verification link was already used, and your email address is already verified. No further action is needed.',
      };
    }

    if (row.used_at !== null) {
      if (row.has_newer) {
        return {
          status: 'superseded',
          verified: false,
          alreadyVerified: false,
          error: 'This verification link has been replaced by a newer verification email. Please open your most recent email or request a new link.',
        };
      }
      return {
        status: 'used',
        verified: false,
        alreadyVerified: false,
        error: 'This verification link has already been used. If your account is still unverified, sign in and request a new verification email.',
      };
    }

    return {
      status: 'expired',
      verified: false,
      alreadyVerified: false,
      error: 'This verification link has expired. Sign in and click Resend Verification to get a new link.',
    };
  }

  // ---------------------------------------------------------------------------
  // Super Admin Platform Overview
  // ---------------------------------------------------------------------------

  async getSuperAdminOverview(): Promise<SuperAdminOverviewData> {
    const [totalsRes, wsRes, usersRes] = await Promise.all([
      this.db.query<{
        users: string;
        workspaces: string;
        connections: string;
        dashboards: string;
        active_sessions: string;
        waitlist_pending: string;
      }>(`
        SELECT
          (SELECT COUNT(*)::text FROM users) AS users,
          (SELECT COUNT(*)::text FROM workspaces) AS workspaces,
          (SELECT COUNT(*)::text FROM connections) AS connections,
          (SELECT COUNT(*)::text FROM dashboards) AS dashboards,
          (SELECT COUNT(*)::text FROM user_sessions WHERE expires_at > NOW()) AS active_sessions,
          (SELECT COUNT(*)::text FROM waitlist_entries WHERE status = 'pending') AS waitlist_pending
      `),
      this.db.query<Record<string, unknown>>(`
        SELECT
          w.id, w.name, w.slug, w.created_at,
          u.email AS owner_email, u.name AS owner_name,
          (SELECT COUNT(*)::int FROM workspace_members m WHERE m.workspace_id = w.id) AS member_count,
          (SELECT COUNT(*)::int FROM connections c WHERE c.workspace_id = w.id) AS connection_count,
          (SELECT COUNT(*)::int FROM dashboards d WHERE d.workspace_id = w.id) AS dashboard_count
        FROM workspaces w
        LEFT JOIN users u ON u.id = w.owner_user_id
        ORDER BY w.created_at ASC
      `),
      this.db.query<Record<string, unknown>>(`
        SELECT
          u.id, u.email, u.name, u.email_verified, u.is_super_admin,
          (u.google_sub IS NOT NULL) AS has_google,
          (u.password_hash IS NOT NULL) AS has_password,
          u.created_at, u.last_login_at,
          (SELECT COUNT(*)::int FROM workspace_members wm WHERE wm.user_id = u.id) AS workspace_count
        FROM users u
        ORDER BY u.created_at DESC
        LIMIT 200
      `),
    ]);

    const t = totalsRes.rows[0];
    return {
      totals: {
        users: Number(t?.users || 0),
        workspaces: Number(t?.workspaces || 0),
        connections: Number(t?.connections || 0),
        dashboards: Number(t?.dashboards || 0),
        activeSessions: Number(t?.active_sessions || 0),
        waitlistPending: Number(t?.waitlist_pending || 0),
      },
      workspaces: wsRes.rows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        slug: String(r.slug),
        ownerEmail: r.owner_email ? String(r.owner_email) : null,
        ownerName: r.owner_name ? String(r.owner_name) : null,
        memberCount: Number(r.member_count || 0),
        connectionCount: Number(r.connection_count || 0),
        dashboardCount: Number(r.dashboard_count || 0),
        createdAt: toIso(r.created_at) || new Date().toISOString(),
      })),
      users: usersRes.rows.map((r) => ({
        id: String(r.id),
        email: String(r.email),
        name: String(r.name || ''),
        emailVerified: Boolean(r.email_verified),
        isSuperAdmin: Boolean(r.is_super_admin),
        hasGoogle: Boolean(r.has_google),
        hasPassword: Boolean(r.has_password),
        workspaceCount: Number(r.workspace_count || 0),
        createdAt: toIso(r.created_at) || new Date().toISOString(),
        lastLoginAt: toIso(r.last_login_at),
      })),
    };
  }

  // ---------------------------------------------------------------------------
  // Waitlist
  // ---------------------------------------------------------------------------

  private mapWaitlistRow(r: Record<string, unknown>): WaitlistEntry {
    const rawStatus = String(r.status || 'pending');
    const status: WaitlistStatus =
      rawStatus === 'invited' || rawStatus === 'declined' ? rawStatus : 'pending';
    return {
      id: String(r.id),
      email: String(r.email),
      name: String(r.name || ''),
      company: String(r.company || ''),
      useCase: String(r.use_case || ''),
      source: String(r.source || 'web'),
      notes: String(r.notes || ''),
      status,
      invitedWorkspaceId: r.invited_workspace_id ? String(r.invited_workspace_id) : null,
      invitedWorkspaceName: r.invited_workspace_name ? String(r.invited_workspace_name) : null,
      invitedAt: toIso(r.invited_at),
      createdAt: toIso(r.created_at) || new Date().toISOString(),
      updatedAt: toIso(r.updated_at) || new Date().toISOString(),
    };
  }

  async submitWaitlistEntry(input: {
    email: string;
    name?: string;
    company?: string;
    useCase?: string;
    source?: string;
    notes?: string;
  }): Promise<{ entry: WaitlistEntry; alreadyRegistered: boolean }> {
    const cleanEmail = input.email.trim().toLowerCase();
    const cleanName = (input.name || '').trim().slice(0, 120);
    const cleanCompany = (input.company || '').trim().slice(0, 160);
    const cleanUseCase = (input.useCase || '').trim().slice(0, 120);
    const cleanSource = (input.source || 'web').trim().slice(0, 64) || 'web';
    const cleanNotes = (input.notes || '').trim().slice(0, 1000);

    const existing = await this.db.query<Record<string, unknown>>(
      `SELECT we.*, w.name AS invited_workspace_name
       FROM waitlist_entries we
       LEFT JOIN workspaces w ON w.id = we.invited_workspace_id
       WHERE LOWER(we.email) = $1
       LIMIT 1`,
      [cleanEmail]
    );

    if (existing.rows[0]) {
      const row = existing.rows[0];
      await this.db.query(
        `UPDATE waitlist_entries
         SET name = CASE WHEN name = '' AND $2 <> '' THEN $2 ELSE name END,
             company = CASE WHEN company = '' AND $3 <> '' THEN $3 ELSE company END,
             use_case = CASE WHEN use_case = '' AND $4 <> '' THEN $4 ELSE use_case END,
             notes = CASE WHEN notes = '' AND $5 <> '' THEN $5 ELSE notes END,
             updated_at = NOW()
         WHERE id = $1`,
        [String(row.id), cleanName, cleanCompany, cleanUseCase, cleanNotes]
      );
      const refreshed = await this.getWaitlistEntryById(String(row.id));
      return { entry: refreshed!, alreadyRegistered: true };
    }

    const id = createId('wl');
    await this.db.query(
      `INSERT INTO waitlist_entries (id, email, name, company, use_case, source, notes, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'pending')`,
      [id, cleanEmail, cleanName, cleanCompany, cleanUseCase, cleanSource, cleanNotes]
    );
    const created = await this.getWaitlistEntryById(id);
    return { entry: created!, alreadyRegistered: false };
  }

  async getWaitlistEntryById(id: string): Promise<WaitlistEntry | null> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT we.*, w.name AS invited_workspace_name
       FROM waitlist_entries we
       LEFT JOIN workspaces w ON w.id = we.invited_workspace_id
       WHERE we.id = $1
       LIMIT 1`,
      [id]
    );
    return res.rows[0] ? this.mapWaitlistRow(res.rows[0]) : null;
  }

  async listWaitlistEntries(): Promise<WaitlistEntry[]> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT we.*, w.name AS invited_workspace_name
       FROM waitlist_entries we
       LEFT JOIN workspaces w ON w.id = we.invited_workspace_id
       ORDER BY
         CASE we.status WHEN 'pending' THEN 0 WHEN 'invited' THEN 1 ELSE 2 END,
         we.created_at DESC
       LIMIT 500`
    );
    return res.rows.map((r) => this.mapWaitlistRow(r));
  }

  async updateWaitlistEntry(
    id: string,
    patch: { status?: WaitlistStatus; invitedWorkspaceId?: string | null; invitedAt?: Date | null }
  ): Promise<WaitlistEntry | null> {
    const existing = await this.getWaitlistEntryById(id);
    if (!existing) return null;

    const nextStatus = patch.status ?? existing.status;
    const nextWsId =
      patch.invitedWorkspaceId !== undefined ? patch.invitedWorkspaceId : existing.invitedWorkspaceId;
    const nextInvitedAt =
      patch.invitedAt !== undefined
        ? patch.invitedAt
        : existing.invitedAt
          ? new Date(existing.invitedAt)
          : null;

    await this.db.query(
      `UPDATE waitlist_entries
       SET status = $2,
           invited_workspace_id = $3,
           invited_at = $4,
           updated_at = NOW()
       WHERE id = $1`,
      [id, nextStatus, nextWsId, nextInvitedAt]
    );
    return this.getWaitlistEntryById(id);
  }

  async deleteWaitlistEntry(id: string): Promise<boolean> {
    const res = await this.db.query(`DELETE FROM waitlist_entries WHERE id = $1`, [id]);
    return (res.rowCount || 0) > 0;
  }
}
