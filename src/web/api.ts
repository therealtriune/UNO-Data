import type {
  AnomalyAndPacingData,
  ApiKeySummary,
  AttributionSummaryData,
  AuditLogEntry,
  AuthStatusResponse,
  ConnectionSummary,
  CreativeFatigueData,
  DestinationSummary,
  OverviewData,
  PasskeySummary,
  ScheduleRecord,
  SessionSummary,
  SuperAdminOverviewData,
  SyncRunRecord,
  UserSummary,
  WaitlistEntry,
  WaitlistStatus,
  WorkspaceInvitationSummary,
  WorkspaceMemberSummary,
  WorkspaceRole,
  WorkspaceSecurityPolicy,
  WorkspaceSummary,
} from '../shared/types';

export interface InvitationPreview {
  id: string;
  email: string;
  role: WorkspaceRole;
  clientScope: string | null;
  workspaceId: string;
  workspaceName: string;
  invitedByName: string | null;
  expiresAt: string;
  accepted: boolean;
  expired: boolean;
}

export interface SystemStatus {
  appUrl: string;
  databaseDriver: 'postgres' | 'pglite';
  encryptionKeyConfigured: boolean;
  adminPasswordConfigured: boolean;
  embeddedWorkerEnabled: boolean;
  syncAlertConfigured?: boolean;
  activeCronJobs: number;
  googleSheetsServiceAccountEmail?: string | null;
  oauthProviders: Array<{
    connectorId: string;
    name: string;
    supportsOAuth: boolean;
    configured: boolean;
    requiredEnvVars: string[];
    missingEnvVars?: string[];
    callbackUrl: string | null;
  }>;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });

  const text = await res.text();
  let data: unknown = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }

  if (!res.ok) {
    const errMsg =
      typeof data === 'object' && data !== null && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Request failed (HTTP ${res.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

export const api = {
  authStatus: () => request<AuthStatusResponse>('/api/auth/status'),
  signup: (body: {
    name: string;
    email: string;
    password: string;
    workspaceName?: string;
    inviteToken?: string;
  }) =>
    request<AuthStatusResponse & { ok: boolean; verificationEmailSent?: boolean }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  login: (payload: string | { email?: string; password: string; inviteToken?: string }) =>
    request<AuthStatusResponse & { ok: boolean; mfaRequired?: boolean; mfaTicket?: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(typeof payload === 'string' ? { password: payload } : payload),
    }),
  verifyMfaLogin: (mfaTicket: string, code: string) =>
    request<AuthStatusResponse & { ok: boolean; usedRecoveryCode?: boolean; returnTo?: string }>('/api/auth/mfa/verify-login', {
      method: 'POST',
      body: JSON.stringify(mfaTicket ? { mfaTicket, code } : { code }),
    }),
  enrollMfa: () =>
    request<{ ok: boolean; secret: string; otpauthUri: string }>('/api/auth/mfa/enroll', {
      method: 'POST',
    }),
  verifyMfaEnroll: (code: string) =>
    request<{ ok: boolean; mfaEnabled: boolean; recoveryCodes: string[] }>('/api/auth/mfa/verify-enroll', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  disableMfa: (code: string, password?: string) =>
    request<{ ok: boolean; mfaEnabled: boolean }>('/api/auth/mfa/disable', {
      method: 'POST',
      body: JSON.stringify({ code, ...(password ? { password } : {}) }),
    }),
  listPasskeys: () => request<{ passkeys: PasskeySummary[] }>('/api/auth/passkey'),
  startPasskeyRegistration: () =>
    request<{ ok: boolean; challengeId: string; options: Record<string, unknown> }>(
      '/api/auth/passkey/register/options',
      { method: 'POST' }
    ),
  verifyPasskeyRegistration: (body: { challengeId: string; response: unknown; label?: string }) =>
    request<{ ok: boolean; passkey: PasskeySummary; passkeyCount: number }>(
      '/api/auth/passkey/register/verify',
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),
  renamePasskey: (id: string, label: string) =>
    request<{ ok: boolean; passkey: PasskeySummary }>(`/api/auth/passkey/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ label }),
    }),
  deletePasskey: (id: string) =>
    request<{ ok: boolean; passkeyCount: number }>(`/api/auth/passkey/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  startPasskeyLogin: (email?: string) =>
    request<{ ok: boolean; challengeId: string; options: Record<string, unknown> }>(
      '/api/auth/passkey/login/options',
      {
        method: 'POST',
        body: JSON.stringify(email ? { email } : {}),
      }
    ),
  verifyPasskeyLogin: (body: { challengeId: string; response: unknown; inviteToken?: string }) =>
    request<AuthStatusResponse & { ok: boolean }>('/api/auth/passkey/login/verify', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  listSessions: () => request<{ sessions: SessionSummary[] }>('/api/auth/sessions'),
  revokeSession: (id: string) =>
    request<{ ok: boolean }>(`/api/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  revokeOtherSessions: () =>
    request<{ ok: boolean; revokedCount: number }>('/api/auth/sessions/revoke-others', { method: 'POST' }),
  exportAccountData: () => request<Record<string, unknown>>('/api/auth/export'),
  deleteAccount: (body: { confirmEmail: string; password?: string }) =>
    request<{ ok: boolean; deleted: boolean }>('/api/auth/account', {
      method: 'DELETE',
      body: JSON.stringify(body),
    }),
  claimOwner: (body: {
    name: string;
    email: string;
    password: string;
    workspaceName?: string;
    adminPassword?: string;
  }) =>
    request<AuthStatusResponse & { ok: boolean }>('/api/auth/claim-owner', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  updateProfile: (name: string) =>
    request<{ ok: boolean; user: UserSummary }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }),
  updatePreferences: (preferences: {
    overviewKpiCards?: import('../shared/types').OverviewKpiMetricId[] | null;
  }) =>
    request<{ ok: boolean; user: UserSummary }>('/api/auth/preferences', {
      method: 'PATCH',
      body: JSON.stringify(preferences),
    }),
  changePassword: (currentPassword: string | undefined, newPassword: string) =>
    request<{ ok: boolean }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
  verifyEmail: async (
    token: string
  ): Promise<{
    ok: boolean;
    verified: boolean;
    alreadyVerified: boolean;
    status: 'verified' | 'already_verified' | 'expired' | 'superseded' | 'used' | 'invalid';
    message?: string;
    error?: string;
  }> => {
    const res = await fetch('/api/auth/verify-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    const text = await res.text();
    let data: Record<string, unknown> = {};
    if (text) {
      try {
        data = JSON.parse(text) as Record<string, unknown>;
      } catch {
        data = {};
      }
    }
    const rawStatus = String(data.status || '');
    const status =
      rawStatus === 'verified' ||
      rawStatus === 'already_verified' ||
      rawStatus === 'expired' ||
      rawStatus === 'superseded' ||
      rawStatus === 'used' ||
      rawStatus === 'invalid'
        ? rawStatus
        : res.ok
          ? 'verified'
          : 'invalid';
    return {
      ok: res.ok && Boolean(data.ok),
      verified: Boolean(data.verified),
      alreadyVerified: Boolean(data.alreadyVerified),
      status,
      message: typeof data.message === 'string' ? data.message : undefined,
      error:
        typeof data.error === 'string'
          ? data.error
          : !res.ok
            ? `Verification failed (HTTP ${res.status}).`
            : undefined,
    };
  },
  resendVerification: () =>
    request<{ ok: boolean; sent?: boolean; alreadyVerified?: boolean; warning?: string }>(
      '/api/auth/resend-verification',
      { method: 'POST' }
    ),
  forgotPassword: (email: string) =>
    request<{ ok: boolean; emailSent: boolean; message: string }>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  resetPassword: (token: string, password: string) =>
    request<AuthStatusResponse & { ok: boolean }>('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token, password }),
    }),

  // Workspaces, Members & Invitations
  listWorkspaces: () =>
    request<{ workspaces: WorkspaceSummary[]; activeWorkspaceId: string }>('/api/workspaces'),
  createWorkspace: (
    name: string,
    brandColor?: string | null,
    options?: { logoUrl?: string | null; themePreset?: 'default' | 'keck_usc' | 'adstronaut' | null }
  ) =>
    request<{ workspace: WorkspaceSummary; auth: AuthStatusResponse }>('/api/workspaces', {
      method: 'POST',
      body: JSON.stringify({
        name,
        brandColor,
        ...(options?.logoUrl !== undefined ? { logoUrl: options.logoUrl } : {}),
        ...(options?.themePreset !== undefined ? { themePreset: options.themePreset } : {}),
      }),
    }),
  updateCurrentWorkspace: (patch: {
    name?: string;
    brandColor?: string | null;
    logoUrl?: string | null;
    themePreset?: 'default' | 'keck_usc' | 'adstronaut' | null;
    securityPolicy?: WorkspaceSecurityPolicy;
  }) =>
    request<{ workspace: WorkspaceSummary }>('/api/workspaces/current', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  listWorkspaceAuditLogs: (limit = 100) =>
    request<{ logs: AuditLogEntry[] }>(`/api/workspaces/current/audit-logs?limit=${encodeURIComponent(String(limit))}`),
  deleteCurrentWorkspace: () =>
    request<{ ok: boolean; deletedWorkspaceId: string; auth: AuthStatusResponse }>('/api/workspaces/current', {
      method: 'DELETE',
    }),
  switchWorkspace: (workspaceId: string) =>
    request<{ ok: boolean; auth: AuthStatusResponse }>('/api/workspaces/switch', {
      method: 'POST',
      body: JSON.stringify({ workspaceId }),
    }),
  listWorkspaceMembers: () =>
    request<{
      members: WorkspaceMemberSummary[];
      invitations: WorkspaceInvitationSummary[];
      availableClients: string[];
    }>('/api/workspaces/current/members'),
  createWorkspaceInvitation: (body: {
    email: string;
    role: Exclude<WorkspaceRole, 'owner'>;
    clientScope?: string | null;
    sendEmail?: boolean;
  }) =>
    request<{
      invitation: WorkspaceInvitationSummary;
      inviteUrl: string;
      emailSent: boolean;
      warning?: string;
    }>('/api/workspaces/current/invitations', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  revokeWorkspaceInvitation: (id: string) =>
    request<{ ok: boolean }>(`/api/workspaces/current/invitations/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  updateWorkspaceMember: (
    userId: string,
    body: { role: WorkspaceRole; clientScope?: string | null }
  ) =>
    request<{ ok: boolean }>(`/api/workspaces/current/members/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  removeWorkspaceMember: (userId: string) =>
    request<{ ok: boolean }>(`/api/workspaces/current/members/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    }),
  getInvitationPreview: (token: string) =>
    request<{ invitation: InvitationPreview }>(`/api/invitations/${encodeURIComponent(token)}`),
  acceptInvitation: (token: string) =>
    request<{ ok: boolean; workspaceId: string; role: WorkspaceRole; auth: AuthStatusResponse }>(
      `/api/invitations/${encodeURIComponent(token)}/accept`,
      { method: 'POST' }
    ),

  // Super Admin
  getSuperAdminOverview: () => request<SuperAdminOverviewData>('/api/super-admin/overview'),
  superAdminSwitchWorkspace: (workspaceId: string) =>
    request<{ ok: boolean; auth: AuthStatusResponse }>(
      `/api/super-admin/workspaces/${encodeURIComponent(workspaceId)}/switch`,
      { method: 'POST' }
    ),
  superAdminRenameWorkspace: (workspaceId: string, name: string) =>
    request<{ ok: boolean; workspace: { id: string; name: string }; auth: AuthStatusResponse }>(
      `/api/super-admin/workspaces/${encodeURIComponent(workspaceId)}`,
      { method: 'PATCH', body: JSON.stringify({ name }) }
    ),
  superAdminDeleteWorkspace: (workspaceId: string) =>
    request<{ ok: boolean; deletedWorkspaceId: string; auth: AuthStatusResponse }>(
      `/api/super-admin/workspaces/${encodeURIComponent(workspaceId)}`,
      { method: 'DELETE' }
    ),
  superAdminUpdateUser: (userId: string, patch: { isSuperAdmin?: boolean; emailVerified?: boolean }) =>
    request<{ ok: boolean; user: UserSummary }>(`/api/super-admin/users/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  // Waitlist
  submitWaitlist: (payload: {
    email: string;
    name?: string;
    company?: string;
    useCase?: string;
    source?: string;
    notes?: string;
  }) =>
    request<{ ok: boolean; alreadyRegistered: boolean; message: string }>('/api/public/waitlist', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getSuperAdminWaitlist: () => request<{ entries: WaitlistEntry[] }>('/api/super-admin/waitlist'),
  superAdminUpdateWaitlist: (id: string, status: WaitlistStatus) =>
    request<{ ok: boolean; entry: WaitlistEntry }>(`/api/super-admin/waitlist/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  superAdminInviteWaitlist: (
    id: string,
    payload: { workspaceId: string; role?: 'admin' | 'member' | 'viewer'; sendEmail?: boolean }
  ) =>
    request<{
      ok: boolean;
      entry: WaitlistEntry;
      invitation: WorkspaceInvitationSummary;
      inviteUrl: string;
      emailSent: boolean;
      warning?: string;
    }>(`/api/super-admin/waitlist/${encodeURIComponent(id)}/invite`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  superAdminDeleteWaitlist: (id: string) =>
    request<{ ok: boolean; deletedId: string }>(`/api/super-admin/waitlist/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // MCP OAuth 2.1 Connected Assistants
  listMcpOAuthConnections: () =>
    request<{
      connections: Array<{
        id: string;
        clientId: string;
        clientName: string;
        workspaceId: string;
        userId: string | null;
        userName: string | null;
        userEmail: string | null;
        scopes: string[];
        allowedClients: string[];
        lastUsedAt: string | null;
        createdAt: string;
        accessExpiresAt: string;
        refreshExpiresAt: string | null;
      }>;
    }>('/api/mcp-oauth/connections'),
  revokeMcpOAuthConnection: (id: string) =>
    request<{ ok: boolean }>(`/api/mcp-oauth/connections/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getOverview: (
    datePreset: string,
    filters?: {
      source?: string;
      sources?: string[];
      account?: string;
      accounts?: string[];
      client?: string;
      dateFrom?: string;
      dateTo?: string;
    }
  ) => {
    const params = new URLSearchParams({ date_preset: datePreset });
    if (filters?.sources && filters.sources.length > 0) {
      for (const s of filters.sources) {
        if (s && s !== 'all') params.append('source', s);
      }
    } else if (filters?.source && filters.source !== 'all') {
      params.set('source', filters.source);
    }
    if (filters?.accounts && filters.accounts.length > 0) {
      params.set('accounts_exact', '1');
      for (const a of filters.accounts) {
        if (a && a !== 'all') params.append('account', a);
      }
    } else if (filters?.account && filters.account !== 'all') {
      params.set('account', filters.account);
    }
    if (filters?.client && filters.client !== 'all') params.set('client', filters.client);
    if (filters?.dateFrom && filters?.dateTo) {
      params.set('date_from', filters.dateFrom);
      params.set('date_to', filters.dateTo);
    }
    return request<OverviewData>(`/api/overview?${params.toString()}`);
  },
  getAttributionSummary: (
    datePreset: string,
    filters?: { source?: string; account?: string; client?: string; dateFrom?: string; dateTo?: string; reportingCurrency?: string }
  ) => {
    const params = new URLSearchParams({ date_preset: datePreset });
    if (filters?.source && filters.source !== 'all') params.set('source', filters.source);
    if (filters?.account && filters.account !== 'all') params.set('account', filters.account);
    if (filters?.client && filters.client !== 'all') params.set('client', filters.client);
    if (filters?.reportingCurrency) params.set('reporting_currency', filters.reportingCurrency);
    if (filters?.dateFrom && filters?.dateTo) {
      params.set('date_from', filters.dateFrom);
      params.set('date_to', filters.dateTo);
    }
    return request<AttributionSummaryData>(`/api/attribution/summary?${params.toString()}`);
  },
  getCreativeFatigue: (
    datePreset: string,
    filters?: { source?: string; account?: string; client?: string; dateFrom?: string; dateTo?: string; reportingCurrency?: string; minSpend?: number }
  ) => {
    const params = new URLSearchParams({ date_preset: datePreset });
    if (filters?.source && filters.source !== 'all') params.set('source', filters.source);
    if (filters?.account && filters.account !== 'all') params.set('account', filters.account);
    if (filters?.client && filters.client !== 'all') params.set('client', filters.client);
    if (filters?.reportingCurrency) params.set('reporting_currency', filters.reportingCurrency);
    if (filters?.minSpend !== undefined) params.set('min_spend', String(filters.minSpend));
    if (filters?.dateFrom && filters?.dateTo) {
      params.set('date_from', filters.dateFrom);
      params.set('date_to', filters.dateTo);
    }
    return request<CreativeFatigueData>(`/api/attribution/creative-fatigue?${params.toString()}`);
  },
  getAnomaliesAndPacing: (filters?: { client?: string; reportingCurrency?: string; asOfDate?: string }) => {
    const params = new URLSearchParams();
    if (filters?.client && filters.client !== 'all') params.set('client', filters.client);
    if (filters?.reportingCurrency) params.set('reporting_currency', filters.reportingCurrency);
    if (filters?.asOfDate) params.set('as_of_date', filters.asOfDate);
    const qs = params.toString();
    return request<AnomalyAndPacingData>(`/api/attribution/anomalies${qs ? `?${qs}` : ''}`);
  },
  sendAnomalyDigest: (body?: { force?: boolean; clients?: string[] }) =>
    request<{ sent: boolean; reason?: string; anomalyCount: number; message: string }>(
      '/api/attribution/anomalies/send-digest',
      { method: 'POST', body: JSON.stringify(body || { force: true }) }
    ),
  ingestSurveyResponse: (body: {
    clientName?: string;
    answer: string;
    orderId?: string;
    orderRevenue?: number;
    sourcePlatform?: string;
  }) =>
    request<{ ingested: number; enrichedFromOrders: number; channels: string[] }>(
      '/api/attribution/surveys/ingest',
      { method: 'POST', body: JSON.stringify(body) }
    ),
  getSystemStatus: () => request<SystemStatus>('/api/system/status'),

  listConnections: () => request<{ connections: ConnectionSummary[] }>('/api/connections'),
  createConnection: (body: Record<string, unknown>) =>
    request<{ connection: ConnectionSummary; syncResult?: { rowsProcessed: number } | null; syncWarning?: string | null }>(
      '/api/connections',
      { method: 'POST', body: JSON.stringify(body) }
    ),
  loadDemoSuite: () =>
    request<{ createdCount: number; totalRows: number; connections: ConnectionSummary[] }>(
      '/api/connections/demo-suite',
      { method: 'POST' }
    ),
  syncConnection: (
    id: string,
    lookbackDays?: number,
    background = true,
    range?: { dateFrom?: string; dateTo?: string }
  ) =>
    request<{ runId?: string; rowsProcessed?: number; queued?: boolean }>(`/api/connections/${id}/sync`, {
      method: 'POST',
      body: JSON.stringify({ lookbackDays, background, dateFrom: range?.dateFrom, dateTo: range?.dateTo }),
    }),
  syncAllConnections: (background = true) =>
    request<{
      queued?: boolean;
      count?: number;
      synced?: number;
      failed?: number;
      totalRows?: number;
    }>('/api/connections/sync-all', {
      method: 'POST',
      body: JSON.stringify({ background }),
    }),
  deleteConnection: (id: string) => request<{ ok: boolean }>(`/api/connections/${id}`, { method: 'DELETE' }),
  discoverConnectionAccounts: (id: string) =>
    request<{
      accounts: Array<{ id: string; name: string; currency?: string; extra?: string; loginCustomerId?: string }>;
      supported: boolean;
      error?: string;
    }>(`/api/connections/${id}/accounts`),
  updateConnection: (id: string, body: Record<string, unknown>) =>
    request<{
      connection: ConnectionSummary;
      queued?: boolean;
      syncResult?: { rowsProcessed: number } | null;
      syncWarning?: string | null;
    }>(`/api/connections/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  cloneConnectionAccount: (
    id: string,
    body: { accountId: string; accountName?: string; name?: string; loginCustomerId?: string; background?: boolean }
  ) =>
    request<{
      connection: ConnectionSummary;
      queued?: boolean;
      syncResult?: { rowsProcessed: number } | null;
      syncWarning?: string | null;
    }>(`/api/connections/${id}/clone-account`, { method: 'POST', body: JSON.stringify(body) }),
  cloneConnectionAccountsBulk: (
    id: string,
    accounts: Array<{ accountId: string; accountName?: string; name?: string; loginCustomerId?: string }>
  ) =>
    request<{ addedCount: number; queued: boolean }>(`/api/connections/${id}/clone-bulk`, {
      method: 'POST',
      body: JSON.stringify({ accounts }),
    }),
  reorderConnections: (ids: string[]) =>
    request<{ ok: boolean; connections: ConnectionSummary[] }>('/api/connections/reorder', {
      method: 'PUT',
      body: JSON.stringify({ ids }),
    }),
  listOAuthGrants: () =>
    request<{ grants: import('../shared/types').OAuthGrantSummary[] }>('/api/connections/grants'),
  deleteOAuthGrant: (grantId: string, force = false) =>
    request<{ ok: boolean }>(`/api/connections/grants/${encodeURIComponent(grantId)}${force ? '?force=true' : ''}`, {
      method: 'DELETE',
    }),
  getOAuthStartUrl: (
    connectorId: string,
    options?:
      | string
      | {
          shopDomain?: string;
          spreadsheetId?: string;
          sheetRange?: string;
          reconnectConnectionId?: string;
          reconnectGrantId?: string;
          propagateSiblings?: boolean;
        }
  ) => {
    const qs = new URLSearchParams({ mode: 'json' });
    if (typeof options === 'string') {
      if (options) qs.set('shopDomain', options);
    } else if (options) {
      if (options.shopDomain) qs.set('shopDomain', options.shopDomain);
      if (options.spreadsheetId) qs.set('spreadsheetId', options.spreadsheetId);
      if (options.sheetRange) qs.set('sheetRange', options.sheetRange);
      if (options.reconnectConnectionId) qs.set('reconnectConnectionId', options.reconnectConnectionId);
      if (options.reconnectGrantId) qs.set('reconnectGrantId', options.reconnectGrantId);
      if (options.propagateSiblings === false) qs.set('propagateSiblings', 'false');
    }
    return request<{ url: string; redirectUri: string }>(
      `/api/connections/oauth/${connectorId}/start?${qs.toString()}`
    );
  },

  listDestinations: () => request<{ destinations: DestinationSummary[] }>('/api/destinations'),
  createDestination: (body: Record<string, unknown>) =>
    request<{ destination: DestinationSummary }>('/api/destinations', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  testDestination: (id: string) =>
    request<{ ok: boolean; message: string }>(`/api/destinations/${id}/test`, { method: 'POST' }),
  syncDestination: (id: string) =>
    request<{ runId: string; rowsProcessed: number }>(`/api/destinations/${id}/sync`, { method: 'POST' }),
  deleteDestination: (id: string) => request<{ ok: boolean }>(`/api/destinations/${id}`, { method: 'DELETE' }),
  getLookerBundle: () => request<{ codeGs: string; manifestJson: string }>('/api/destinations/looker-studio/bundle'),
  getLookerReader: () =>
    request<{ enabled: boolean; user: string; views: string[]; reason?: string; pickableViews?: string[] }>(
      '/api/destinations/looker-studio/reader'
    ),
  getLookerConnector: () =>
    request<{ configured: boolean; deploymentId: string | null; connectUrl: string | null }>(
      '/api/destinations/looker-studio/connector'
    ),

  listSchedules: () => request<{ schedules: ScheduleRecord[]; activeCronCount: number }>('/api/schedules'),
  listSyncRuns: (limit = 50) => request<{ runs: SyncRunRecord[] }>(`/api/schedules/runs?limit=${limit}`),
  createSchedule: (body: Record<string, unknown>) =>
    request<{ schedule: ScheduleRecord }>('/api/schedules', { method: 'POST', body: JSON.stringify(body) }),
  updateSchedule: (id: string, body: Record<string, unknown>) =>
    request<{ schedule: ScheduleRecord }>(`/api/schedules/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  runScheduleNow: (id: string) => request<{ ok: boolean }>(`/api/schedules/${id}/run`, { method: 'POST' }),
  deleteSchedule: (id: string) => request<{ ok: boolean }>(`/api/schedules/${id}`, { method: 'DELETE' }),

  listApiKeys: () => request<{ keys: ApiKeySummary[] }>('/api/api-keys'),
  createApiKey: (
    name: string,
    options?: { scopes?: string[]; allowedClients?: string[]; allowedAccounts?: string[] }
  ) =>
    request<{ key: ApiKeySummary; rawKey: string }>('/api/api-keys', {
      method: 'POST',
      body: JSON.stringify({
        name,
        scopes: options?.scopes && options.scopes.length > 0 ? options.scopes : ['read'],
        allowedClients: options?.allowedClients || [],
        allowedAccounts: options?.allowedAccounts || [],
      }),
    }),
  updateApiKey: (
    id: string,
    payload: { name?: string; scopes?: string[]; allowedClients?: string[]; allowedAccounts?: string[] }
  ) =>
    request<{ key: ApiKeySummary }>(`/api/api-keys/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  rotateApiKey: (id: string) =>
    request<{ key: ApiKeySummary; rawKey: string }>(`/api/api-keys/${id}/rotate`, {
      method: 'POST',
    }),
  revokeApiKey: (id: string, permanent = false) =>
    request<{ ok: boolean }>(`/api/api-keys/${id}${permanent ? '?permanent=1' : ''}`, { method: 'DELETE' }),

  // UNO Studio Dashboards (Admin)
  listDashboards: (renderMode?: import('../shared/ai-dashboards').DashboardRenderMode) => {
    const qs = renderMode ? `?renderMode=${encodeURIComponent(renderMode)}` : '';
    return request<{
      dashboards: import('../shared/dashboards').DashboardSummary[];
      availableAccounts: Array<{
        source: import('../shared/types').ConnectorId;
        accountId: string;
        accountName: string;
        clientName: string | null;
      }>;
      emailConfigured: boolean;
      fromEmail: string;
    }>(`/api/dashboards${qs}`);
  },
  createDashboard: (body: Record<string, unknown>) =>
    request<{ dashboard: import('../shared/dashboards').DashboardSummary }>('/api/dashboards', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  extractDashboardTheme: (url: string) =>
    request<{
      theme: import('../shared/dashboards').DashboardTheme;
      meta: {
        url: string;
        brandName: string;
        mode: 'light' | 'dark';
        detectedColors: string[];
        fontFamily: import('../shared/dashboards').DashboardFontFamily;
        headingFont: string | null;
        bodyFont: string | null;
        googleFontsUrl: string | null;
        headerBg: string | null;
        headerText: string | null;
        logoUrl: string | null;
        logoOriginalUrl: string | null;
        stylesheetsScanned: number;
      };
    }>('/api/dashboards/extract-theme', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  extractDashboardThemeFromImage: (imageDataUri: string, brandName?: string) =>
    request<{
      theme: import('../shared/dashboards').DashboardTheme;
      meta: {
        url: string;
        brandName: string;
        mode: 'light' | 'dark';
        detectedColors: string[];
        fontFamily: import('../shared/dashboards').DashboardFontFamily;
        headingFont: string | null;
        bodyFont: string | null;
        googleFontsUrl: string | null;
        headerBg: string | null;
        headerText: string | null;
        logoUrl: string | null;
        logoOriginalUrl: string | null;
        stylesheetsScanned: number;
      };
    }>('/api/dashboards/extract-theme-from-image', {
      method: 'POST',
      body: JSON.stringify({ imageDataUri, brandName }),
    }),
  getDashboard: (id: string) =>
    request<{
      dashboard: import('../shared/dashboards').DashboardSummary;
      shares: import('../shared/dashboards').DashboardShareRecord[];
      emailConfigured: boolean;
      fromEmail: string;
    }>(`/api/dashboards/${id}`),
  updateDashboard: (id: string, body: Record<string, unknown>) =>
    request<{ dashboard: import('../shared/dashboards').DashboardSummary }>(`/api/dashboards/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  cloneDashboard: (id: string, body: { title?: string; clientScope?: string | null; accountScope?: string[] }) =>
    request<{ dashboard: import('../shared/dashboards').DashboardSummary }>(`/api/dashboards/${id}/clone`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  deleteDashboard: (id: string) => request<{ ok: boolean }>(`/api/dashboards/${id}`, { method: 'DELETE' }),
  queryDashboardWidgets: (
    id: string,
    body: {
      pageId?: string;
      pages?: import('../shared/dashboards').DashboardPage[];
      datePreset?: string;
      dateFrom?: string;
      dateTo?: string;
      clientFilter?: string | null;
      accountFilter?: string[];
      sourceFilter?: string | null;
    }
  ) =>
    request<{ results: Record<string, import('../shared/dashboards').WidgetQueryResult> }>(
      `/api/dashboards/${id}/query`,
      { method: 'POST', body: JSON.stringify(body) }
    ),
  listDashboardShares: (id: string) =>
    request<{
      shares: import('../shared/dashboards').DashboardShareRecord[];
      emailConfigured: boolean;
      fromEmail: string;
    }>(`/api/dashboards/${id}/shares`),
  addDashboardShare: (
    id: string,
    body: {
      email: string;
      role?: 'viewer' | 'editor';
      clientScopeOverride?: string | null;
      sendEmail?: boolean;
      note?: string;
    }
  ) =>
    request<{
      share: import('../shared/dashboards').DashboardShareRecord;
      shareUrl: string;
      emailStatus: { sent: boolean; warning?: string };
    }>(`/api/dashboards/${id}/shares`, { method: 'POST', body: JSON.stringify(body) }),
  deleteDashboardShare: (id: string, shareId: string) =>
    request<{ ok: boolean }>(`/api/dashboards/${id}/shares/${shareId}`, { method: 'DELETE' }),

  // UNO Studio Public / Shared Client Viewer
  getPublicDashboard: (slug: string) =>
    request<{
      authorized: boolean;
      accessMode?: 'admin' | 'public_link' | 'email_share';
      viewerEmail?: string | null;
      role?: 'viewer' | 'editor';
      enforcedClientScope?: string | null;
      requiresEmail?: boolean;
      requiresPasscode?: boolean;
      emailConfigured?: boolean;
      dashboard?: import('../shared/dashboards').DashboardSummary;
      preview?: {
        id: string;
        slug: string;
        title: string;
        description: string;
        layoutMode: import('../shared/dashboards').DashboardLayoutMode;
        isPublicLink: boolean;
        hasPasscode: boolean;
        theme: import('../shared/dashboards').DashboardTheme;
      };
    }>(`/api/public/dashboards/${encodeURIComponent(slug)}`),
  requestPublicDashboardCode: (slug: string, email: string) =>
    request<{ ok: boolean; sent: boolean; message?: string; warning?: string; devCode?: string }>(
      `/api/public/dashboards/${encodeURIComponent(slug)}/request-code`,
      { method: 'POST', body: JSON.stringify({ email }) }
    ),
  verifyPublicDashboardCode: (slug: string, body: { email?: string; code?: string; magicToken?: string }) =>
    request<{
      ok: boolean;
      viewerEmail: string;
      role: 'viewer' | 'editor';
      dashboard: import('../shared/dashboards').DashboardSummary;
    }>(`/api/public/dashboards/${encodeURIComponent(slug)}/verify-code`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  verifyPublicDashboardPasscode: (slug: string, passcode: string) =>
    request<{ ok: boolean; dashboard: import('../shared/dashboards').DashboardSummary }>(
      `/api/public/dashboards/${encodeURIComponent(slug)}/verify-passcode`,
      { method: 'POST', body: JSON.stringify({ passcode }) }
    ),
  queryPublicDashboard: (
    slug: string,
    body: {
      pageId?: string;
      datePreset?: string;
      dateFrom?: string;
      dateTo?: string;
      sourceFilter?: string | null;
    }
  ) =>
    request<{ results: Record<string, import('../shared/dashboards').WidgetQueryResult> }>(
      `/api/public/dashboards/${encodeURIComponent(slug)}/query`,
      { method: 'POST', body: JSON.stringify(body) }
    ),

  sdkQueryDashboard: (
    id: string,
    body: import('../shared/ai-dashboards').AiSdkQueryRequest & {
      accountFilter?: string[];
      clientFilter?: string | null;
    }
  ) =>
    request<{ data: Record<string, unknown> }>(`/api/dashboards/${encodeURIComponent(id)}/sdk-query`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  sdkQueryPublicDashboard: (
    slug: string,
    body: import('../shared/ai-dashboards').AiSdkQueryRequest
  ) =>
    request<{ data: Record<string, unknown> }>(
      `/api/public/dashboards/${encodeURIComponent(slug)}/sdk-query`,
      { method: 'POST', body: JSON.stringify(body) }
    ),

  // AI Dashboards & Server-Encrypted LLM Providers
  listLlmProviders: () =>
    request<{
      providers: import('../shared/ai-dashboards').LlmProviderConfigSummary[];
      presets: import('../shared/ai-dashboards').LlmProviderPreset[];
      storageSecurity: string;
    }>('/api/ai/providers'),
  createLlmProvider: (body: {
    provider: import('../shared/ai-dashboards').LlmProviderId;
    label: string;
    model: string;
    baseUrl?: string | null;
    apiKey: string;
    isDefault?: boolean;
  }) =>
    request<{ provider: import('../shared/ai-dashboards').LlmProviderConfigSummary }>('/api/ai/providers', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateLlmProvider: (
    id: string,
    body: {
      provider?: import('../shared/ai-dashboards').LlmProviderId;
      label?: string;
      model?: string;
      baseUrl?: string | null;
      apiKey?: string;
      isDefault?: boolean;
    }
  ) =>
    request<{ provider: import('../shared/ai-dashboards').LlmProviderConfigSummary }>(
      `/api/ai/providers/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(body) }
    ),
  deleteLlmProvider: (id: string) =>
    request<{ ok: boolean }>(`/api/ai/providers/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  testLlmProvider: (id: string) =>
    request<{
      ok: boolean;
      model?: string;
      reply?: string;
      error?: string;
      provider?: import('../shared/ai-dashboards').LlmProviderConfigSummary;
    }>(`/api/ai/providers/${encodeURIComponent(id)}/test`, { method: 'POST' }),
  discoverLlmModels: (body: {
    provider: import('../shared/ai-dashboards').LlmProviderId;
    apiKey?: string;
    baseUrl?: string | null;
  }) =>
    request<{ models: import('../shared/ai-dashboards').DiscoveredLlmModel[] }>('/api/ai/providers/discover-models', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  listSavedProviderModels: (id: string) =>
    request<{ models: import('../shared/ai-dashboards').DiscoveredLlmModel[] }>(
      `/api/ai/providers/${encodeURIComponent(id)}/models`
    ),
  startChatGptOAuth: (body?: { reconnectProviderId?: string; label?: string; isDefault?: boolean }) =>
    request<{ authorizeUrl: string; state: string; redirectUri: string }>('/api/ai/oauth/chatgpt/start', {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),
  completeChatGptOAuth: (body: { callbackUrl: string; label?: string; model?: string; isDefault?: boolean }) =>
    request<{
      provider: import('../shared/ai-dashboards').LlmProviderConfigSummary;
      models: import('../shared/ai-dashboards').DiscoveredLlmModel[];
    }>('/api/ai/oauth/chatgpt/complete', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  startOpenRouterOAuth: (body?: { label?: string; model?: string; isDefault?: boolean }) =>
    request<{ authorizeUrl: string; state: string }>('/api/ai/oauth/openrouter/start', {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),
  getAiPromptPack: (body: {
    dashboardId: string;
    prompt?: string;
    includeCurrentHtml?: boolean;
    brandTheme?: Record<string, unknown>;
  }) =>
    request<{ prompt: string }>('/api/ai/prompt-pack', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  generateAiDashboard: (
    dashboardId: string,
    body: {
      prompt: string;
      providerId?: string;
      currentHtml?: string;
      brandTheme?: Record<string, unknown>;
      runtimeError?: string;
      images?: import('../shared/ai-dashboards').AiChatImageAttachment[];
      async?: boolean;
    }
  ) =>
    request<{
      jobId?: string;
      status?: 'running' | 'done' | 'error';
      stage?: string;
      mode?: 'patch' | 'full';
      patchCount?: number;
      durationMs?: number;
      dashboard?: import('../shared/dashboards').DashboardSummary;
      version?: import('../shared/ai-dashboards').AiDashboardVersion;
      usage?: { inputTokens?: number; outputTokens?: number };
    }>(`/api/ai/dashboards/${encodeURIComponent(dashboardId)}/generate`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getAiGenerationJob: (jobId: string) =>
    request<{
      jobId: string;
      status: 'running' | 'done' | 'error';
      stage: string;
      chars?: number;
      mode?: 'patch' | 'full';
      patchCount?: number;
      durationMs?: number;
      dashboard?: import('../shared/dashboards').DashboardSummary;
      version?: import('../shared/ai-dashboards').AiDashboardVersion;
      usage?: { inputTokens?: number; outputTokens?: number };
      error?: string;
    }>(`/api/ai/jobs/${encodeURIComponent(jobId)}`),
  cancelAiGenerationJob: (jobId: string) =>
    request<{ ok: boolean }>(`/api/ai/jobs/${encodeURIComponent(jobId)}`, {
      method: 'DELETE',
    }),

  previewWindsorQuery: async (queryPath: string) => {
    const res = await fetch(queryPath);
    const contentType = res.headers.get('content-type') || '';
    const text = await res.text();
    if (!res.ok) {
      throw new Error(text.slice(0, 200));
    }
    return { text, contentType };
  },
};

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: value >= 1000 ? 0 : 2,
  }).format(value || 0);
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(value || 0);
}

export function formatDecimal(value: number, digits = 2): string {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value || 0);
}

export function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'Never';
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}
