import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Building2,
  Check,
  ChevronDown,
  Clock,
  Code2,
  Crown,
  Database,
  Layers,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Mail,
  Plus,
  Send,
  Settings,
  Shield,
  Sparkles,
  Target,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type {
  ApiKeySummary,
  AuthStatusResponse,
  ConnectionSummary,
  DestinationSummary,
  OverviewData,
  OverviewKpiMetricId,
  ScheduleRecord,
  SyncRunRecord,
  WorkspaceThemePreset,
} from '../shared/types';
import { CONNECTOR_LIST } from '../shared/connectors';
import { api, type InvitationPreview, type SystemStatus } from './api';
import { WORKSPACE_THEME_LIST, WORKSPACE_THEMES, resolveWorkspaceTheme } from './content/workspaceThemes';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useModalA11y } from './utils/useModalA11y';

const OverviewPage = lazy(() => import('./pages/OverviewPage').then((m) => ({ default: m.OverviewPage })));
const AttributionPage = lazy(() => import('./pages/AttributionPage').then((m) => ({ default: m.AttributionPage })));
const DashboardsPage = lazy(() => import('./pages/DashboardsPage').then((m) => ({ default: m.DashboardsPage })));
const AiDashboardsPage = lazy(() => import('./pages/AiDashboardsPage').then((m) => ({ default: m.AiDashboardsPage })));
const SharedDashboardPage = lazy(() =>
  import('./pages/SharedDashboardPage').then((m) => ({ default: m.SharedDashboardPage }))
);
const PublicSite = lazy(() => import('./pages/PublicSite').then((m) => ({ default: m.PublicSite })));
const SourcesPage = lazy(() => import('./pages/SourcesPage').then((m) => ({ default: m.SourcesPage })));
const ApiExplorerPage = lazy(() => import('./pages/ApiExplorerPage').then((m) => ({ default: m.ApiExplorerPage })));
const DestinationsPage = lazy(() => import('./pages/DestinationsPage').then((m) => ({ default: m.DestinationsPage })));
const SchedulesPage = lazy(() => import('./pages/SchedulesPage').then((m) => ({ default: m.SchedulesPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const TeamPage = lazy(() => import('./pages/TeamPage').then((m) => ({ default: m.TeamPage })));
const SuperAdminPage = lazy(() => import('./pages/SuperAdminPage').then((m) => ({ default: m.SuperAdminPage })));
const HelpGuidesPage = lazy(() => import('./pages/HelpCenter').then((m) => ({ default: m.HelpGuidesPage })));

const PageLoadingFallback: React.FC<{ fullScreen?: boolean; label?: string }> = ({
  fullScreen = false,
  label = 'Loading...',
}) => (
  <div
    role="status"
    aria-live="polite"
    style={{
      minHeight: fullScreen ? '100vh' : '240px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      flexDirection: 'column',
      gap: 12,
      padding: 24,
      background: fullScreen ? 'var(--bg-canvas)' : 'transparent',
      color: 'var(--ink-muted)',
      fontSize: 13.5,
    }}
  >
    <div
      aria-hidden="true"
      style={{
        width: 22,
        height: 22,
        borderRadius: '50%',
        border: '2.5px solid var(--border-subtle, #e4d8cc)',
        borderTopColor: 'var(--coral-text, #b83b2e)',
      }}
      className="uno-spinner"
    />
    <span>{label}</span>
  </div>
);

type TabId =
  | 'overview'
  | 'attribution'
  | 'ai_dashboards'
  | 'dashboards'
  | 'sources'
  | 'api'
  | 'destinations'
  | 'schedules'
  | 'team'
  | 'help'
  | 'settings'
  | 'super_admin';

interface ToastItem {
  id: number;
  message: string;
  kind: 'success' | 'error';
}

const DEFAULT_AUTH_STATE: AuthStatusResponse & { checked: boolean } = {
  checked: false,
  passwordProtected: false,
  authenticated: false,
  authMode: 'unauthenticated',
  user: null,
  activeWorkspace: null,
  workspaces: [],
  role: null,
  clientScope: null,
  isSuperAdmin: false,
  googleAuthEnabled: false,
  legacyAdminEnabled: false,
  needsOwnerClaim: false,
  emailDeliveryConfigured: false,
};

const PAGE_META: Record<TabId, { title: string }> = {
  overview: { title: 'Overview' },
  attribution: { title: 'Attribution & Creative Radar' },
  ai_dashboards: { title: 'AI Dashboards' },
  dashboards: { title: 'UNO Data Studio' },
  sources: { title: 'Data Sources' },
  api: { title: 'API & Query Explorer' },
  destinations: { title: 'Destinations' },
  schedules: { title: 'Schedules & Sync Runs' },
  team: { title: 'Team & Access' },
  help: { title: 'Help & Guides' },
  settings: { title: 'API Keys & Settings' },
  super_admin: { title: 'Super Admin' },
};

const TAB_PATHS: Record<TabId, string> = {
  overview: '/',
  attribution: '/attribution',
  ai_dashboards: '/ai-dashboards',
  dashboards: '/dashboards',
  sources: '/sources',
  api: '/api-explorer',
  destinations: '/destinations',
  schedules: '/schedules',
  team: '/team',
  help: '/help',
  settings: '/settings',
  super_admin: '/super-admin',
};

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
  viewer: 'Viewer',
  client: 'Client Portal',
};

const PUBLIC_ONLY_PATHS = new Set([
  '/login',
  '/signin',
  '/signup',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/verify-email',
  '/platform',
  '/connectors',
  '/reporting',
  '/reports',
  '/attribution-overview',
  '/security',
]);

function safeDecodeSegment(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function resolveSharedSlug(): string | null {
  const m = window.location.pathname.match(/^\/d\/([^/]+)\/?$/i);
  return m ? safeDecodeSegment(m[1]) : null;
}

function resolveInviteTokenFromLocation(): string | null {
  const m = window.location.pathname.match(/^\/invite\/([^/]+)\/?$/i);
  return m ? safeDecodeSegment(m[1]) : null;
}

function resolveHelpSlugFromLocation(): string | null {
  const m = window.location.pathname.match(/^\/help\/([^/]+)\/?$/i);
  const decoded = m ? safeDecodeSegment(m[1]) : null;
  return decoded ? decoded.toLowerCase() : null;
}

function resolveTabFromLocation(): TabId {
  const path = window.location.pathname.replace(/\/+$/, '').toLowerCase() || '/';
  if (path === '/attribution' || path.startsWith('/attribution/')) return 'attribution';
  if (path === '/ai-dashboards' || path.startsWith('/ai-dashboards/') || path === '/ai' || path.startsWith('/ai/')) {
    return 'ai_dashboards';
  }
  if (path === '/dashboards' || path.startsWith('/dashboards/')) return 'dashboards';
  if (path === '/sources') return 'sources';
  if (path === '/apiandexplore' || path === '/api-explorer' || path === '/api') return 'api';
  if (path === '/destinations') return 'destinations';
  if (path === '/schedules') return 'schedules';
  if (path === '/team' || path === '/account') return 'team';
  if (path === '/help' || path === '/guides' || path.startsWith('/help/')) return 'help';
  if (path === '/settings') return 'settings';
  if (path === '/super-admin') return 'super_admin';
  const q = new URLSearchParams(window.location.search).get('tab');
  if (q && q in PAGE_META) return q as TabId;
  return 'overview';
}

function isAuthenticatedAppPath(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, '').toLowerCase() || '/';
  return (
    path === '/attribution' ||
    path.startsWith('/attribution/') ||
    path === '/ai-dashboards' ||
    path.startsWith('/ai-dashboards/') ||
    path === '/ai' ||
    path.startsWith('/ai/') ||
    path === '/dashboards' ||
    path.startsWith('/dashboards/') ||
    path === '/sources' ||
    path === '/apiandexplore' ||
    path === '/api-explorer' ||
    path === '/api' ||
    path === '/destinations' ||
    path === '/schedules' ||
    path === '/team' ||
    path === '/account' ||
    path === '/help' ||
    path.startsWith('/help/') ||
    path === '/guides' ||
    path === '/settings' ||
    path === '/super-admin'
  );
}

export const App: React.FC = () => {
  const sharedSlug = resolveSharedSlug();
  if (sharedSlug) {
    return (
      <ErrorBoundary fallbackTitle="Unable to display dashboard">
        <Suspense fallback={<PageLoadingFallback fullScreen label="Loading dashboard..." />}>
          <SharedDashboardPage slug={sharedSlug} />
        </Suspense>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary fallbackTitle="Unable to load UNO Data">
      <WorkspaceApp />
    </ErrorBoundary>
  );
};

const WorkspaceApp: React.FC = () => {
  const [authState, setAuthState] = useState<AuthStatusResponse & { checked: boolean }>(DEFAULT_AUTH_STATE);
  const [authCheckFailed, setAuthCheckFailed] = useState(false);
  const [initialAuthError, setInitialAuthError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>(() => resolveTabFromLocation());
  const [helpSlug, setHelpSlug] = useState<string | null>(() => resolveHelpSlugFromLocation());

  // Workspace switcher & modals
  const [wsMenuOpen, setWsMenuOpen] = useState(false);
  const wsMenuRef = useRef<HTMLDivElement | null>(null);
  const [newWsModalOpen, setNewWsModalOpen] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [newWsTheme, setNewWsTheme] = useState<WorkspaceThemePreset>('default');
  const [creatingWs, setCreatingWs] = useState(false);

  // Legacy Owner Claim modal
  const [claimModalOpen, setClaimModalOpen] = useState(false);
  const [claimName, setClaimName] = useState('');
  const [claimEmail, setClaimEmail] = useState('');
  const [claimPassword, setClaimPassword] = useState('');
  const [claimWorkspaceName, setClaimWorkspaceName] = useState('UNO Workspace');
  const [claimingOwner, setClaimingOwner] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);

  // Pending invitation acceptance for already-signed-in user
  const [pendingInvite, setPendingInvite] = useState<{ token: string; preview: InvitationPreview } | null>(null);
  const [acceptingInvite, setAcceptingInvite] = useState(false);

  // Pending email verification confirmation for already-signed-in user (never auto-consumed on load)
  const [pendingVerify, setPendingVerify] = useState<{
    token: string | null;
    status: 'confirm' | 'already_verified_session' | 'verifying' | 'verified' | 'already_verified' | 'other_account' | 'expired' | 'superseded' | 'used' | 'invalid';
    message?: string;
  } | null>(null);
  const [verifyingEmail, setVerifyingEmail] = useState(false);

  // Workspace data
  const [datePreset, setDatePreset] = useState('last_30d');
  const [customDateFrom, setCustomDateFrom] = useState('');
  const [customDateTo, setCustomDateTo] = useState('');
  const [overviewClient, setOverviewClient] = useState('all');
  const [overviewSources, setOverviewSources] = useState<string[]>([]);
  const [overviewAccounts, setOverviewAccounts] = useState<string[]>([]);
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [connections, setConnections] = useState<ConnectionSummary[]>([]);
  const [destinations, setDestinations] = useState<DestinationSummary[]>([]);
  const [schedules, setSchedules] = useState<ScheduleRecord[]>([]);
  const [runs, setRuns] = useState<SyncRunRecord[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeySummary[]>([]);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [latestRawKey, setLatestRawKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastTimersRef = useRef<number[]>([]);
  const [loadErrors, setLoadErrors] = useState<string[]>([]);

  const newWsModalRef = useModalA11y<HTMLDivElement>(
    newWsModalOpen,
    () => setNewWsModalOpen(false),
    { busy: creatingWs }
  );
  const claimModalRef = useModalA11y<HTMLDivElement>(
    claimModalOpen,
    () => setClaimModalOpen(false),
    { busy: claimingOwner }
  );
  const pendingInviteModalRef = useModalA11y<HTMLDivElement>(
    Boolean(pendingInvite),
    () => {
      setPendingInvite(null);
      window.history.replaceState({}, '', '/');
    },
    { busy: acceptingInvite }
  );
  const pendingVerifyModalRef = useModalA11y<HTMLDivElement>(
    Boolean(pendingVerify),
    () => {
      setPendingVerify(null);
      window.history.replaceState({}, '', '/');
      setActiveTab('overview');
    },
    { busy: verifyingEmail }
  );

  const isClientPortal = authState.role === 'client' && !authState.isSuperAdmin;
  const isAdminOrOwner = authState.role === 'owner' || authState.role === 'admin' || authState.isSuperAdmin;

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((message: string, kind: 'success' | 'error' = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, kind }]);
    const timer = window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
      toastTimersRef.current = toastTimersRef.current.filter((t) => t !== timer);
    }, kind === 'error' ? 7000 : 4200);
    toastTimersRef.current.push(timer);
  }, []);

  useEffect(() => {
    return () => {
      for (const timer of toastTimersRef.current) {
        window.clearTimeout(timer);
      }
      toastTimersRef.current = [];
    };
  }, []);

  const navigateToTab = useCallback((tab: TabId) => {
    setActiveTab(tab);
    if (tab === 'help') {
      setHelpSlug(null);
    }
    const targetPath = TAB_PATHS[tab] || '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
  }, []);

  const selectHelpSlug = useCallback((nextSlug: string | null) => {
    setActiveTab('help');
    setHelpSlug(nextSlug);
    const targetPath = nextSlug ? `/help/${encodeURIComponent(nextSlug)}` : '/help';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setActiveTab(resolveTabFromLocation());
      setHelpSlug(resolveHelpSlugFromLocation());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Close workspace dropdown on outside click or Escape key
  useEffect(() => {
    if (!wsMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (wsMenuRef.current && !wsMenuRef.current.contains(e.target as Node)) {
        setWsMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setWsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [wsMenuOpen]);

  const loadAll = useCallback(
    async (
      statusOverride?: AuthStatusResponse,
      preset = datePreset,
      sources = overviewSources,
      accounts = overviewAccounts,
      client = overviewClient,
      from = customDateFrom,
      to = customDateTo
    ) => {
      const effectiveAuth = statusOverride || authState;
      const clientPortalMode = effectiveAuth.role === 'client' && !effectiveAuth.isSuperAdmin;
      const canReadApiKeys =
        effectiveAuth.role === 'owner' || effectiveAuth.role === 'admin' || effectiveAuth.isSuperAdmin;

      try {
        const overviewPromise = api.getOverview(preset === 'custom' ? 'last_30d' : preset, {
          sources,
          accounts,
          client: clientPortalMode && effectiveAuth.clientScope ? effectiveAuth.clientScope : client,
          dateFrom: preset === 'custom' && from && to ? from : undefined,
          dateTo: preset === 'custom' && from && to ? to : undefined,
        });

        if (clientPortalMode) {
          const ov = await overviewPromise;
          setOverview(ov);
          setConnections([]);
          setDestinations([]);
          setSchedules([]);
          setRuns([]);
          setApiKeys([]);
          setSystemStatus(null);
          setLoadErrors([]);
          return;
        }

        const failedSections: string[] = [];
        const track = <T,>(label: string, promise: Promise<T>): Promise<T | null> =>
          promise.catch(() => {
            failedSections.push(label);
            return null;
          });

        const [ov, conns, dests, scheds, runRes, keyRes, sys] = await Promise.all([
          overviewPromise,
          track('data sources', api.listConnections()),
          track('destinations', api.listDestinations()),
          track('schedules', api.listSchedules()),
          track('sync runs', api.listSyncRuns(50)),
          canReadApiKeys ? track('API keys', api.listApiKeys()) : Promise.resolve({ keys: [] as ApiKeySummary[] }),
          api.getSystemStatus().catch(() => null),
        ]);
        setOverview(ov);
        if (conns) setConnections(conns.connections);
        if (dests) setDestinations(dests.destinations);
        if (scheds) setSchedules(scheds.schedules);
        if (runRes) setRuns(runRes.runs);
        if (keyRes) setApiKeys(keyRes.keys);
        setSystemStatus(sys);
        setLoadErrors(failedSections);
      } catch (err) {
        if (err instanceof Error && err.message.toLowerCase().includes('authentication')) {
          setAuthState((prev) => ({ ...prev, checked: true, authenticated: false, authMode: 'unauthenticated' }));
        } else {
          setLoadErrors(['workspace overview']);
        }
      }
    },
    [authState, datePreset, overviewSources, overviewAccounts, overviewClient, customDateFrom, customDateTo]
  );

  const refreshAuthStatus = useCallback(async () => {
    try {
      const res = await api.authStatus();
      setAuthState({ checked: true, ...res });
      if (res.authenticated) {
        await loadAll(res);
      }
    } catch {
      // ignore transient network errors
    }
  }, [loadAll]);

  // Initial auth bootstrap + URL query handling
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthErr = params.get('oauth_error');
    const oauthOk = params.get('oauth_connected');
    const oauthReconnected = params.get('oauth_reconnected');
    const healedCount = Number(params.get('healed') || 0);
    const reconnectTarget = params.get('reconnect');
    const authErr = params.get('auth_error');
    const pathLower = window.location.pathname.replace(/\/+$/, '').toLowerCase() || '/';

    if (authErr) {
      setInitialAuthError(authErr);
    }

    if (oauthErr) {
      pushToast(`OAuth error: ${oauthErr}`, 'error');
      setActiveTab('sources');
      window.history.replaceState({}, '', '/sources');
    } else if (oauthReconnected) {
      const siblingNote = healedCount > 0 ? ` (+${healedCount} sibling account${healedCount === 1 ? '' : 's'} healed)` : '';
      pushToast(`Reconnected ${oauthReconnected}${siblingNote}! Sync started.`, 'success');
      setActiveTab('sources');
      window.history.replaceState({}, '', '/sources');
    } else if (oauthOk) {
      pushToast(`Connected ${oauthOk} via OAuth! Initial sync started.`, 'success');
      setActiveTab('sources');
      window.history.replaceState({}, '', '/sources');
    } else if (reconnectTarget) {
      setActiveTab('sources');
    }

    void api
      .authStatus()
      .then(async (res) => {
        setAuthState({ checked: true, ...res });
        if (res.authenticated) {
          // Handle email verification while already logged in (require explicit confirmation click)
          if (pathLower === '/verify-email') {
            const token = params.get('token')?.trim() || null;
            if (!token) {
              setPendingVerify({
                token: null,
                status: 'invalid',
                message: 'Verification token is missing from the link.',
              });
            } else if (res.user?.emailVerified) {
              setPendingVerify({
                token,
                status: 'already_verified_session',
                message: 'Your currently signed-in account is already verified. No further action is needed.',
              });
            } else {
              setPendingVerify({
                token,
                status: 'confirm',
              });
            }
          }

          // Handle workspace invitation link while already logged in
          const inviteToken = resolveInviteTokenFromLocation();
          if (inviteToken) {
            try {
              const previewRes = await api.getInvitationPreview(inviteToken);
              setPendingInvite({ token: inviteToken, preview: previewRes.invitation });
            } catch (err) {
              pushToast(err instanceof Error ? err.message : 'Invitation link is invalid or expired.', 'error');
              window.history.replaceState({}, '', '/');
            }
          }

          // Redirect off public auth paths after Google OAuth / existing session
          if (PUBLIC_ONLY_PATHS.has(pathLower)) {
            window.history.replaceState({}, '', '/');
            setActiveTab('overview');
          }

          if (res.activeWorkspace?.name) {
            setClaimWorkspaceName(res.activeWorkspace.name);
          }

          void loadAll(res);
        }
      })
      .catch(() => {
        setAuthCheckFailed(true);
        setAuthState({
          ...DEFAULT_AUTH_STATE,
          checked: true,
          authenticated: false,
          authMode: 'unauthenticated',
          role: null,
          isSuperAdmin: false,
        });
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ensure Client Portal / non-super-admin users never land on restricted tabs
  useEffect(() => {
    if (!authState.authenticated) return;
    if (isClientPortal && !['overview', 'ai_dashboards', 'dashboards', 'team'].includes(activeTab)) {
      navigateToTab('overview');
    } else if (activeTab === 'super_admin' && !authState.isSuperAdmin) {
      navigateToTab('overview');
    } else if (activeTab === 'settings' && !isAdminOrOwner) {
      navigateToTab('overview');
    }
  }, [authState.authenticated, authState.isSuperAdmin, isClientPortal, isAdminOrOwner, activeTab, navigateToTab]);

  // Auto-refresh every 3 seconds while any connection is actively syncing in the background
  useEffect(() => {
    const hasSyncing = connections.some((c) => c.status === 'syncing');
    if (!hasSyncing) return;
    const timer = setInterval(() => {
      void loadAll();
    }, 3000);
    return () => clearInterval(timer);
  }, [connections, loadAll]);

  const handleAuthenticated = useCallback(
    async (status: AuthStatusResponse) => {
      setAuthState({ checked: true, ...status });
      setInitialAuthError(null);
      setOverviewClient('all');
      setOverviewSources([]);
      setOverviewAccounts([]);
      if (status.activeWorkspace?.name) {
        setClaimWorkspaceName(status.activeWorkspace.name);
      }
      const currentPath = window.location.pathname.replace(/\/+$/, '').toLowerCase();
      if (PUBLIC_ONLY_PATHS.has(currentPath) || currentPath.startsWith('/invite/')) {
        window.history.replaceState({}, '', '/');
        setActiveTab('overview');
      }
      await loadAll(status, datePreset, [], [], 'all');
    },
    [loadAll, datePreset]
  );

  const handleLogout = async () => {
    await api.logout();
    window.history.replaceState({}, '', '/');
    const nextStatus = await api.authStatus().catch(() => ({ ...DEFAULT_AUTH_STATE, authenticated: false }));
    setAuthState({ checked: true, ...nextStatus, authenticated: false });
    setOverview(null);
    setConnections([]);
    setDestinations([]);
    setSchedules([]);
    setRuns([]);
    setApiKeys([]);
  };

  const handleSwitchWorkspace = async (workspaceId: string) => {
    setWsMenuOpen(false);
    try {
      const res = await api.switchWorkspace(workspaceId);
      setAuthState({ checked: true, ...res.auth });
      setOverviewClient('all');
      setOverviewSources([]);
      setOverviewAccounts([]);
      setLatestRawKey(null);
      await loadAll(res.auth, datePreset, [], [], 'all');
      pushToast(`Switched to ${res.auth.activeWorkspace?.name || 'workspace'}.`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to switch workspace', 'error');
    }
  };

  const handleSuperAdminWorkspaceSwitch = async (nextAuth: AuthStatusResponse) => {
    setAuthState({ checked: true, ...nextAuth });
    setOverviewClient('all');
    setOverviewSources([]);
    setOverviewAccounts([]);
    setLatestRawKey(null);
    navigateToTab('overview');
    await loadAll(nextAuth, datePreset, [], [], 'all');
  };

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWsName.trim()) return;
    setCreatingWs(true);
    try {
      const themeDef = WORKSPACE_THEMES[newWsTheme];
      const res = await api.createWorkspace(newWsName.trim(), themeDef.brandColor, {
        themePreset: newWsTheme,
        logoUrl: themeDef.logoUrl,
      });
      setAuthState({ checked: true, ...res.auth });
      setNewWsName('');
      setNewWsTheme('default');
      setNewWsModalOpen(false);
      setOverviewClient('all');
      setOverviewSources([]);
      setOverviewAccounts([]);
      navigateToTab('overview');
      await loadAll(res.auth, datePreset, [], [], 'all');
      pushToast(`Created workspace "${res.workspace.name}".`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to create workspace', 'error');
    } finally {
      setCreatingWs(false);
    }
  };

  const handleClaimOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    setClaimError(null);
    if (claimPassword.length < 8) {
      setClaimError('Password must be at least 8 characters.');
      return;
    }
    setClaimingOwner(true);
    try {
      const res = await api.claimOwner({
        name: claimName.trim(),
        email: claimEmail.trim(),
        password: claimPassword,
        workspaceName: claimWorkspaceName.trim() || undefined,
      });
      setAuthState({ checked: true, ...res });
      setClaimModalOpen(false);
      setClaimPassword('');
      pushToast('Workspace claimed! Your Super Admin Owner account is now active with all live data intact.', 'success');
      await loadAll(res);
    } catch (err) {
      setClaimError(err instanceof Error ? err.message : 'Unable to claim workspace');
    } finally {
      setClaimingOwner(false);
    }
  };

  const handleAcceptPendingInvite = async () => {
    if (!pendingInvite) return;
    setAcceptingInvite(true);
    try {
      const res = await api.acceptInvitation(pendingInvite.token);
      setAuthState({ checked: true, ...res.auth });
      setPendingInvite(null);
      window.history.replaceState({}, '', '/');
      navigateToTab('overview');
      await loadAll(res.auth);
      pushToast(`Joined ${res.auth.activeWorkspace?.name || 'workspace'}!`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to accept invitation', 'error');
    } finally {
      setAcceptingInvite(false);
    }
  };

  const handleResendVerificationStrip = async () => {
    try {
      const res = await api.resendVerification();
      if (res.alreadyVerified) {
        pushToast('Your email is already verified.', 'success');
        await refreshAuthStatus();
      } else if (res.sent) {
        pushToast('Verification email sent. Check your inbox.', 'success');
      } else {
        pushToast(res.warning || 'Email delivery is not configured on this server.', 'error');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to send verification email', 'error');
    }
  };

  const handleConfirmSignedInVerify = async () => {
    if (!pendingVerify?.token || verifyingEmail) return;
    const token = pendingVerify.token;
    setVerifyingEmail(true);
    setPendingVerify({ token, status: 'verifying' });
    try {
      const res = await api.verifyEmail(token);
      if (window.location.search.includes('token=')) {
        window.history.replaceState({}, '', '/');
      }
      const refreshed = await api.authStatus();
      setAuthState({ checked: true, ...refreshed });
      if (res.verified) {
        if (refreshed.user?.emailVerified) {
          setPendingVerify({
            token: null,
            status: res.status === 'already_verified' ? 'already_verified' : 'verified',
            message:
              res.message ||
              (res.alreadyVerified
                ? 'Your email address is already verified. No further action is needed.'
                : 'Your email address has been verified.'),
          });
          pushToast(
            res.alreadyVerified ? 'Your email address is already verified.' : 'Your email address has been verified.',
            'success'
          );
        } else {
          setPendingVerify({
            token: null,
            status: 'other_account',
            message:
              'Verification succeeded for a different account than the one currently signed in here. Your signed-in account was not changed.',
          });
        }
      } else {
        setPendingVerify({
          token: null,
          status: res.status,
          message: res.error || 'This verification link is invalid or has expired.',
        });
      }
    } catch (err) {
      setPendingVerify({
        token: null,
        status: 'invalid',
        message: err instanceof Error ? err.message : 'Unable to verify email right now. Please try again.',
      });
    } finally {
      setVerifyingEmail(false);
    }
  };

  const fetchOverviewWith = (next: {
    preset?: string;
    sources?: string[];
    accounts?: string[];
    client?: string;
    from?: string;
    to?: string;
  }) => {
    const p = next.preset ?? datePreset;
    const s = next.sources ?? overviewSources;
    const a = next.accounts ?? overviewAccounts;
    const c = isClientPortal && authState.clientScope ? authState.clientScope : next.client ?? overviewClient;
    const f = next.from ?? customDateFrom;
    const t = next.to ?? customDateTo;
    if (p === 'custom' && (!f || !t || f > t)) return;
    void api
      .getOverview(p === 'custom' ? 'last_30d' : p, {
        sources: s,
        accounts: a,
        client: c,
        dateFrom: p === 'custom' ? f : undefined,
        dateTo: p === 'custom' ? t : undefined,
      })
      .then(setOverview)
      .catch((err) => {
        pushToast(err instanceof Error ? err.message : 'Unable to refresh overview metrics.', 'error');
      });
  };

  const handleDatePresetChange = (nextPreset: string) => {
    setDatePreset(nextPreset);
    if (nextPreset === 'custom') {
      const defaultFrom =
        customDateFrom || overview?.dateRange?.from || new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
      const defaultTo = customDateTo || overview?.dateRange?.to || new Date().toISOString().slice(0, 10);
      setCustomDateFrom(defaultFrom);
      setCustomDateTo(defaultTo);
      fetchOverviewWith({ preset: 'custom', from: defaultFrom, to: defaultTo });
    } else {
      fetchOverviewWith({ preset: nextPreset });
    }
  };

  const handleCustomDateChange = (from: string, to: string) => {
    setCustomDateFrom(from);
    setCustomDateTo(to);
    if (from && to && from <= to) {
      fetchOverviewWith({ preset: 'custom', from, to });
    }
  };

  const handleOverviewClientChange = (nextClient: string) => {
    if (isClientPortal) return;
    setOverviewClient(nextClient);
    let nextAccounts = overviewAccounts;
    if (nextClient !== 'all' && nextAccounts.length > 0) {
      const available = overview?.availableFilters?.accounts || [];
      nextAccounts = nextAccounts.filter((sel) =>
        available.some(
          (a) => a.clientName === nextClient && (a.accountName === sel || a.accountId === sel)
        )
      );
      if (nextAccounts.length !== overviewAccounts.length) {
        setOverviewAccounts(nextAccounts);
      }
    }
    fetchOverviewWith({ client: nextClient, accounts: nextAccounts });
  };

  const handleOverviewSourcesChange = (nextSources: string[]) => {
    setOverviewSources(nextSources);
    let nextAccounts = overviewAccounts;
    if (nextSources.length > 0 && nextAccounts.length > 0) {
      const sourceSet = new Set(nextSources);
      const available = overview?.availableFilters?.accounts || [];
      nextAccounts = nextAccounts.filter((sel) =>
        available.some(
          (a) => sourceSet.has(a.source) && (a.accountName === sel || a.accountId === sel)
        )
      );
      if (nextAccounts.length !== overviewAccounts.length) {
        setOverviewAccounts(nextAccounts);
      }
    }
    fetchOverviewWith({ sources: nextSources, accounts: nextAccounts });
  };

  const handleOverviewAccountsChange = (nextAccounts: string[]) => {
    setOverviewAccounts(nextAccounts);
    fetchOverviewWith({ accounts: nextAccounts });
  };

  const handleResetOverviewFilters = () => {
    setOverviewClient('all');
    setOverviewSources([]);
    setOverviewAccounts([]);
    fetchOverviewWith({ client: 'all', sources: [], accounts: [] });
  };

  const handleLoadDemoSuite = async () => {
    setBusy(true);
    try {
      const res = await api.loadDemoSuite();
      pushToast(`Loaded ${res.createdCount} sandbox connectors with ${res.totalRows.toLocaleString()} rows!`, 'success');
      await loadAll();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to load sandbox stack', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSyncAll = async () => {
    setBusy(true);
    try {
      const res = await api.syncAllConnections(true);
      if (res.queued) {
        const count = res.count ?? 0;
        pushToast(
          count > 0
            ? `Syncing ${count} source${count === 1 ? '' : 's'} in the background. Status updates automatically.`
            : 'No sources to sync.',
          'success'
        );
      } else {
        pushToast(
          `Synced ${res.synced ?? 0} source(s) (${(res.totalRows ?? 0).toLocaleString()} rows).`,
          'success'
        );
      }
      await loadAll();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Sync failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!authState.checked) {
    return <PageLoadingFallback fullScreen label="Loading UNO Data..." />;
  }

  if (authCheckFailed) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          background: 'var(--bg-canvas)',
        }}
      >
        <div
          className="card"
          style={{
            maxWidth: 440,
            width: '100%',
            padding: 28,
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <h1 style={{ fontFamily: 'var(--font-serif)', fontSize: 22, margin: 0 }}>
            Unable to verify session
          </h1>
          <p className="muted" style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
            We could not reach the UNO Data authentication service. Please check your connection and try again.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            style={{ alignSelf: 'center' }}
            onClick={() => window.location.reload()}
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const currentCleanPath = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  const isSharedPublicRoute =
    currentCleanPath === '/looker-studio' ||
    currentCleanPath === '/docs/mcp' ||
    currentCleanPath === '/mcp-docs';
  if (!authState.authenticated || isSharedPublicRoute) {
    return (
      <ErrorBoundary fallbackTitle="Unable to display page">
        <Suspense fallback={<PageLoadingFallback fullScreen label="Loading page..." />}>
          <PublicSite
            googleAuthEnabled={authState.googleAuthEnabled}
            legacyAdminEnabled={authState.legacyAdminEnabled}
            initialAuthError={initialAuthError}
            defaultToLogin={isAuthenticatedAppPath}
            onAuthenticated={(status) => void handleAuthenticated(status)}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  const meta =
    activeTab === 'team' && isClientPortal
      ? { title: 'My Account' }
      : PAGE_META[activeTab];

  const isInspectingOtherWorkspace =
    authState.isSuperAdmin &&
    Boolean(authState.activeWorkspace) &&
    !authState.workspaces.some((w) => w.id === authState.activeWorkspace?.id);

  const activeTheme = resolveWorkspaceTheme(authState.activeWorkspace);
  const isCoBranded = activeTheme.id !== 'default';
  const customLogoUrl = authState.activeWorkspace?.logoUrl || activeTheme.logoUrl;

  return (
    <div className="app-shell" data-ws-theme={activeTheme.id}>
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      <aside className="sidebar" aria-label="Primary navigation">
        <a
          href="/"
          className={`sidebar-brand${isCoBranded && customLogoUrl ? ' sidebar-brand-cobranded' : ''}`}
          title="Go to Overview"
          aria-label={isCoBranded ? `${authState.activeWorkspace?.name || 'Workspace'} Home` : 'UNO Data Home'}
          onClick={(e) => {
            if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
              e.preventDefault();
              navigateToTab('overview');
            }
          }}
        >
          {isCoBranded && customLogoUrl ? (
            <div className="sidebar-cobrand-wrap">
              <div className="sidebar-cobrand-plate">
                <img
                  src={customLogoUrl}
                  alt={authState.activeWorkspace?.name || 'Workspace Logo'}
                  className="sidebar-cobrand-logo"
                />
              </div>
              <div className="sidebar-cobrand-sub">
                <span className="sidebar-cobrand-dot" />
                <span>Powered by</span>
                <strong>UNO Data</strong>
              </div>
            </div>
          ) : (
            <img
              src="/uno-data-logo-dark.png"
              alt="UNO Data | All Your Data, Safely In One Place"
              className="sidebar-brand-lockup"
            />
          )}
        </a>

        {/* WORKSPACE SWITCHER */}
        {authState.activeWorkspace && (
          <div className="ws-switcher-wrap" ref={wsMenuRef}>
            <button
              type="button"
              className="ws-switcher-btn"
              onClick={() => setWsMenuOpen((v) => !v)}
              aria-expanded={wsMenuOpen}
            >
              <span
                className="ws-dot"
                style={{ background: authState.activeWorkspace.brandColor || '#1F6B5C' }}
              />
              <span className="ws-switcher-text">
                <span className="ws-switcher-name">{authState.activeWorkspace.name}</span>
                <span className="ws-switcher-role">
                  {ROLE_LABELS[authState.role || 'member'] || authState.role}
                  {authState.clientScope ? ` · ${authState.clientScope}` : ''}
                </span>
              </span>
              <ChevronDown size={14} className="ws-switcher-caret" />
            </button>

            {wsMenuOpen && (
              <div className="ws-dropdown">
                <div className="ws-dropdown-label">Workspaces</div>
                {authState.workspaces.map((ws) => {
                  const isCurrent = ws.id === authState.activeWorkspace?.id;
                  return (
                    <button
                      key={ws.id}
                      type="button"
                      className={`ws-dropdown-item ${isCurrent ? 'active' : ''}`}
                      onClick={() => (isCurrent ? setWsMenuOpen(false) : void handleSwitchWorkspace(ws.id))}
                    >
                      <span className="ws-dot" style={{ background: ws.brandColor || '#1F6B5C' }} />
                      <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                        <span className="ws-dropdown-name">{ws.name}</span>
                        <span className="ws-dropdown-sub">
                          {ROLE_LABELS[ws.role] || ws.role}
                          {ws.clientScope ? ` · ${ws.clientScope}` : ''}
                        </span>
                      </span>
                      {isCurrent && <Check size={14} />}
                    </button>
                  );
                })}
                {!isClientPortal && authState.user && (
                  <button
                    type="button"
                    className="ws-dropdown-item ws-dropdown-create"
                    onClick={() => {
                      setWsMenuOpen(false);
                      setNewWsModalOpen(true);
                    }}
                  >
                    <Plus size={14} />
                    <span>New Workspace</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        <div className="nav-section-label">{isClientPortal ? 'Client Portal' : 'Workspace'}</div>
        <nav className="nav-list">
          <button
            type="button"
            id="nav-overview"
            className={`nav-item ${activeTab === 'overview' ? 'active' : ''}`}
            aria-current={activeTab === 'overview' ? 'page' : undefined}
            onClick={() => navigateToTab('overview')}
          >
            <Activity size={16} />
            Overview
          </button>

          {!isClientPortal && (
            <button
              type="button"
              id="nav-attribution"
              className={`nav-item ${activeTab === 'attribution' ? 'active' : ''}`}
            aria-current={activeTab === 'attribution' ? 'page' : undefined}
              onClick={() => navigateToTab('attribution')}
            >
              <Target size={16} />
              Attribution &amp; Radar
            </button>
          )}

          <button
            type="button"
            id="nav-ai-dashboards"
            className={`nav-item ${activeTab === 'ai_dashboards' ? 'active' : ''}`}
            aria-current={activeTab === 'ai_dashboards' ? 'page' : undefined}
            onClick={() => navigateToTab('ai_dashboards')}
          >
            <Sparkles size={16} />
            AI Dashboards
            {!isClientPortal && (
              <span className="nav-count" style={{ background: '#FA6F613D', color: '#FFB8AF' }}>
                NEW
              </span>
            )}
          </button>

          <button
            type="button"
            id="nav-dashboards"
            className={`nav-item ${activeTab === 'dashboards' ? 'active' : ''}`}
            aria-current={activeTab === 'dashboards' ? 'page' : undefined}
            onClick={() => navigateToTab('dashboards')}
          >
            <LayoutDashboard size={16} />
            Dashboards
          </button>

          {!isClientPortal && (
            <>
              <button
                type="button"
                id="nav-sources"
                className={`nav-item ${activeTab === 'sources' ? 'active' : ''}`}
            aria-current={activeTab === 'sources' ? 'page' : undefined}
                onClick={() => navigateToTab('sources')}
              >
                <Layers size={16} />
                Sources
                <span className="nav-count">{connections.length}</span>
              </button>
              <button
                type="button"
                id="nav-api"
                className={`nav-item ${activeTab === 'api' ? 'active' : ''}`}
            aria-current={activeTab === 'api' ? 'page' : undefined}
                onClick={() => navigateToTab('api')}
              >
                <Code2 size={16} />
                API &amp; Explorer
              </button>
              <button
                type="button"
                id="nav-destinations"
                className={`nav-item ${activeTab === 'destinations' ? 'active' : ''}`}
            aria-current={activeTab === 'destinations' ? 'page' : undefined}
                onClick={() => navigateToTab('destinations')}
              >
                <Send size={16} />
                Destinations
                <span className="nav-count">{destinations.length}</span>
              </button>
              <button
                type="button"
                id="nav-schedules"
                className={`nav-item ${activeTab === 'schedules' ? 'active' : ''}`}
            aria-current={activeTab === 'schedules' ? 'page' : undefined}
                onClick={() => navigateToTab('schedules')}
              >
                <Clock size={16} />
                Schedules
                <span className="nav-count">{schedules.filter((s) => s.enabled).length}</span>
              </button>
            </>
          )}

          <button
            type="button"
            id="nav-team"
            className={`nav-item ${activeTab === 'team' ? 'active' : ''}`}
            aria-current={activeTab === 'team' ? 'page' : undefined}
            onClick={() => navigateToTab('team')}
          >
            {isClientPortal ? <UserCheck size={16} /> : <Users size={16} />}
            {isClientPortal ? 'My Account' : 'Team & Access'}
          </button>

          {!isClientPortal && isAdminOrOwner && (
            <button
              type="button"
              id="nav-settings"
              className={`nav-item ${activeTab === 'settings' ? 'active' : ''}`}
            aria-current={activeTab === 'settings' ? 'page' : undefined}
              onClick={() => navigateToTab('settings')}
            >
              <Settings size={16} />
              API Keys &amp; Settings
            </button>
          )}

          <button
            type="button"
            id="nav-help"
            className={`nav-item ${activeTab === 'help' ? 'active' : ''}`}
            aria-current={activeTab === 'help' ? 'page' : undefined}
            onClick={() => navigateToTab('help')}
          >
            <LifeBuoy size={16} />
            Help &amp; Guides
          </button>

          {authState.isSuperAdmin && (
            <button
              type="button"
              id="nav-super-admin"
              className={`nav-item ${activeTab === 'super_admin' ? 'active' : ''}`}
            aria-current={activeTab === 'super_admin' ? 'page' : undefined}
              onClick={() => navigateToTab('super_admin')}
            >
              <Crown size={16} />
              Super Admin
            </button>
          )}
        </nav>

        <div className="sidebar-footer">
          {authState.user && (
            <div className="sidebar-user-chip">
              <div className="sidebar-user-avatar">
                {(authState.user.name || authState.user.email).slice(0, 1).toUpperCase()}
              </div>
              <div className="sidebar-user-meta">
                <div className="sidebar-user-name">{authState.user.name}</div>
                <div className="sidebar-user-email">{authState.user.email}</div>
              </div>
            </div>
          )}
          {isCoBranded ? (
            <div className="sidebar-powered-card">
              <img
                src="/uno-data-logo-dark.png"
                alt="UNO Data"
                className="sidebar-powered-logo"
              />
              <div className="sidebar-powered-meta">
                <span className="status-dot" />
                <span>{systemStatus?.databaseDriver === 'postgres' ? 'Live Cloud Engine' : 'Live Analytics'}</span>
              </div>
            </div>
          ) : (
            <div className="driver-pill">
              <span>
                <span className="status-dot" />
                {systemStatus?.databaseDriver === 'postgres' ? 'UNO Data Cloud' : 'UNO Data Workspace'}
              </span>
              <Database size={13} />
            </div>
          )}
          {(authState.passwordProtected || authState.user) && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleLogout}>
              <LogOut size={13} /> Sign Out
            </button>
          )}
        </div>
      </aside>

      <div className="main-area">
        {/* TOP CONTEXTUAL BANNERS */}
        {authState.needsOwnerClaim && (
          <div className="app-banner app-banner-claim">
            <div className="app-banner-text">
              <Crown size={15} />
              <span>
                <strong>Claim your primary UNO Workspace:</strong> Set up your permanent Super Admin email &amp; password so you can invite teammates, create client portals, and manage all workspaces. 100% of your existing data stays intact.
              </span>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setClaimModalOpen(true)}>
              Claim Super Admin Account <ArrowRight size={13} />
            </button>
          </div>
        )}

        {isInspectingOtherWorkspace && (
          <div className="app-banner app-banner-inspect">
            <div className="app-banner-text">
              <Shield size={15} />
              <span>
                Super Admin Inspection Mode: viewing <strong>{authState.activeWorkspace?.name}</strong>.
              </span>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void handleSwitchWorkspace('ws_default')}
            >
              Return to UNO Workspace
            </button>
          </div>
        )}

        {authState.user && !authState.user.emailVerified && !authState.needsOwnerClaim && (
          <div className="app-banner app-banner-verify">
            <div className="app-banner-text">
              <Mail size={14} />
              <span>
                Please verify your email address (<strong>{authState.user.email}</strong>) to secure your account.
              </span>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleResendVerificationStrip()}>
              Resend Verification Email
            </button>
          </div>
        )}

        <header className="topbar">
          <div className="topbar-title-wrap">
            <h1>{meta.title}</h1>
          </div>
          <div className="topbar-actions">
            {isClientPortal && authState.clientScope ? (
              <span className="badge badge-warn">Client Portal · {authState.clientScope}</span>
            ) : isCoBranded ? (
              <span className="ws-powered-pill">
                <span className="ws-powered-pill-dot" />
                Powered by <strong>UNO Data</strong>
              </span>
            ) : (
              <span className="eyebrow">All Your Data, Safely In One Place</span>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm topbar-mobile-signout"
              onClick={handleLogout}
              aria-label="Sign out"
            >
              <LogOut size={14} /> Sign Out
            </button>
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className={`page-content${
            activeTab === 'ai_dashboards' || activeTab === 'dashboards' ? ' page-content-wide' : ''
          }`}
        >
          {loadErrors.length > 0 && (
            <div
              role="alert"
              className="card"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
                padding: '12px 16px',
                marginBottom: 16,
                borderColor: 'var(--status-err)',
                background: 'var(--bg-subtle)',
              }}
            >
              <span style={{ fontSize: 13.5, color: 'var(--status-err)', fontWeight: 500 }}>
                Could not load {loadErrors.join(', ')}. Showing last available data.
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void loadAll()}
              >
                Retry
              </button>
            </div>
          )}

          {/* ONBOARDING QUICKSTART FOR EMPTY WORKSPACES */}
          {activeTab === 'overview' && !isClientPortal && connections.length === 0 && !busy && loadErrors.length === 0 && (
            <section className="onboarding-card">
              <div className="onboarding-head">
                <div>
                  <span className="badge badge-ok" style={{ marginBottom: 8 }}>Quickstart</span>
                  <h2>Welcome to {authState.activeWorkspace?.name || 'UNO Data'}</h2>
                  <p className="muted" style={{ fontSize: 14, marginTop: 4 }}>
                    Follow three quick steps to connect your channels, launch live dashboards, and invite teammates or clients.
                  </p>
                </div>
              </div>
              <div className="onboarding-steps">
                <button type="button" className="onboarding-step" onClick={() => navigateToTab('sources')}>
                  <span className="onboarding-num">01</span>
                  <strong>Connect your first data source</strong>
                  <span>Link Google Ads, Meta, GA4, Shopify, or any of {CONNECTOR_LIST.length} live marketing and revenue platforms.</span>
                </button>
                <button type="button" className="onboarding-step" onClick={() => navigateToTab('ai_dashboards')}>
                  <span className="onboarding-num">02</span>
                  <strong>Generate an AI Dashboard</strong>
                  <span>Build a brand-matched, live-data executive report in seconds.</span>
                </button>
                <button type="button" className="onboarding-step" onClick={() => navigateToTab('team')}>
                  <span className="onboarding-num">03</span>
                  <strong>Invite teammates or clients</strong>
                  <span>Grant team roles or spin up a scoped Client Portal for external stakeholders.</span>
                </button>
              </div>
            </section>
          )}

          <ErrorBoundary key={activeTab} fallbackTitle="Unable to render this view" onReset={() => void loadAll()}>
            <Suspense fallback={<PageLoadingFallback label="Loading view..." />}>
              {activeTab === 'overview' && (
                <OverviewPage
                  overview={overview}
                  datePreset={datePreset}
                  customDateFrom={customDateFrom}
                  customDateTo={customDateTo}
                  selectedClient={isClientPortal && authState.clientScope ? authState.clientScope : overviewClient}
                  selectedSources={overviewSources}
                  selectedAccounts={overviewAccounts}
                  savedKpiCards={authState.user?.preferences?.overviewKpiCards}
                  onSaveKpiCards={async (cards) => {
                    if (!authState.user) {
                      pushToast('Sign in with a user account to save card preferences.', 'error');
                      return;
                    }
                    const prevPrefs = authState.user.preferences;
                    setAuthState((curr) =>
                      curr.user
                        ? {
                            ...curr,
                            user: {
                              ...curr.user,
                              preferences: {
                                ...(curr.user.preferences || {}),
                                overviewKpiCards: cards ?? undefined,
                              },
                            },
                          }
                        : curr
                    );
                    try {
                      const res = await api.updatePreferences({ overviewKpiCards: cards });
                      setAuthState((curr) => (curr.user ? { ...curr, user: res.user } : curr));
                    } catch (err) {
                      setAuthState((curr) =>
                        curr.user ? { ...curr, user: { ...curr.user, preferences: prevPrefs } } : curr
                      );
                      pushToast(
                        err instanceof Error ? err.message : 'Unable to save KPI card preference',
                        'error'
                      );
                    }
                  }}
                  onDatePresetChange={handleDatePresetChange}
                  onCustomDateChange={handleCustomDateChange}
                  onClientChange={handleOverviewClientChange}
                  onSourcesChange={handleOverviewSourcesChange}
                  onAccountsChange={handleOverviewAccountsChange}
                  onResetFilters={handleResetOverviewFilters}
                  onLoadDemoSuite={handleLoadDemoSuite}
                  onSyncAll={handleSyncAll}
                  onNavigate={(tab) => navigateToTab(tab as TabId)}
                  busy={busy}
                />
              )}

              {activeTab === 'attribution' && !isClientPortal && (
                <AttributionPage onToast={pushToast} onNavigate={(tab) => navigateToTab(tab as TabId)} />
              )}

              {activeTab === 'ai_dashboards' && <AiDashboardsPage connections={connections} onToast={pushToast} />}

              {activeTab === 'dashboards' && <DashboardsPage connections={connections} onToast={pushToast} />}

              {activeTab === 'sources' && !isClientPortal && (
                <SourcesPage
                  connections={connections}
                  systemStatus={systemStatus}
                  isSuperAdmin={authState.isSuperAdmin}
                  onRefresh={() => loadAll()}
                  onToast={pushToast}
                />
              )}

              {activeTab === 'api' && !isClientPortal && (
                <ApiExplorerPage
                  apiKeys={apiKeys}
                  connections={connections}
                  latestRawKey={latestRawKey}
                  appUrl={systemStatus?.appUrl || window.location.origin}
                  onToast={pushToast}
                />
              )}

              {activeTab === 'destinations' && !isClientPortal && (
                <DestinationsPage destinations={destinations} onRefresh={() => loadAll()} onToast={pushToast} />
              )}

              {activeTab === 'schedules' && !isClientPortal && (
                <SchedulesPage
                  schedules={schedules}
                  runs={runs}
                  connections={connections}
                  destinations={destinations}
                  onRefresh={() => loadAll()}
                  onToast={pushToast}
                />
              )}

              {activeTab === 'team' && (
                <TeamPage
                  auth={authState}
                  onAuthRefresh={refreshAuthStatus}
                  onWorkspaceSwitched={handleSuperAdminWorkspaceSwitch}
                  onToast={pushToast}
                />
              )}

              {activeTab === 'help' && (
                <HelpGuidesPage
                  slug={helpSlug}
                  onSelectSlug={selectHelpSlug}
                  onOpenTab={(tab) => navigateToTab(tab as TabId)}
                />
              )}

              {activeTab === 'settings' && !isClientPortal && isAdminOrOwner && (
                <SettingsPage
                  apiKeys={apiKeys}
                  systemStatus={systemStatus}
                  latestRawKey={latestRawKey}
                  onNewRawKey={setLatestRawKey}
                  onRefresh={() => loadAll()}
                  onToast={pushToast}
                />
              )}

              {activeTab === 'super_admin' && authState.isSuperAdmin && (
                <SuperAdminPage
                  auth={authState}
                  onWorkspaceSwitched={handleSuperAdminWorkspaceSwitch}
                  onAuthUpdated={(nextAuth) => {
                    setAuthState({ checked: true, ...nextAuth });
                    void loadAll(nextAuth);
                  }}
                  onToast={pushToast}
                />
              )}
            </Suspense>
          </ErrorBoundary>
          {isCoBranded && (
            <footer className="ws-cobrand-footer">
              <span className="ws-cobrand-footer-accent" />
              <span>
                <strong>{authState.activeWorkspace?.name}</strong> {activeTheme.footerCredit}
              </span>
              <span className="ws-cobrand-footer-sep">&middot;</span>
              <span>
                Analytics engine &amp; connectors powered by <strong>UNO Data</strong>
              </span>
            </footer>
          )}
        </main>
      </div>

      {/* CREATE NEW WORKSPACE MODAL */}
      {newWsModalOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Create Workspace">
          <div className="modal-card" style={{ maxWidth: 460 }} ref={newWsModalRef}>
            <div className="modal-head">
              <h3><Building2 size={16} /> Create New Workspace</h3>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNewWsModalOpen(false)} aria-label="Close">
                <X size={15} />
              </button>
            </div>
            <form onSubmit={handleCreateWorkspace} style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 12 }}>
              <p className="muted" style={{ fontSize: 13, margin: 0 }}>
                Each workspace keeps its own isolated data sources, API keys, dashboards, and team permissions.
              </p>
              <div className="field-group">
                <label className="field-label" htmlFor="new-ws-name">Workspace Name</label>
                <input
                  id="new-ws-name"
                  type="text"
                  className="input"
                  value={newWsName}
                  onChange={(e) => setNewWsName(e.target.value)}
                  placeholder="e.g. Keck Medicine of USC"
                  autoFocus
                  required
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="new-ws-theme">Environment Theme</label>
                <select
                  id="new-ws-theme"
                  className="select"
                  value={newWsTheme}
                  onChange={(e) => setNewWsTheme(e.target.value as WorkspaceThemePreset)}
                >
                  {WORKSPACE_THEME_LIST.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <span className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                  {WORKSPACE_THEMES[newWsTheme].description}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn btn-ghost" onClick={() => setNewWsModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={creatingWs}>
                  {creatingWs ? 'Creating...' : 'Create Workspace'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CLAIM SUPER ADMIN OWNER ACCOUNT MODAL */}
      {claimModalOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Claim Primary Workspace">
          <div className="modal-card" style={{ maxWidth: 480 }} ref={claimModalRef}>
            <div className="modal-head">
              <h3><Crown size={16} /> Claim Primary UNO Workspace</h3>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setClaimModalOpen(false)} aria-label="Close">
                <X size={15} />
              </button>
            </div>
            <form onSubmit={handleClaimOwner} style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
              <p className="muted" style={{ fontSize: 13, margin: 0 }}>
                Upgrade your admin session to a permanent Super Admin Owner account. Every existing connection, synced metric, dashboard, and API key stays right here in your primary workspace.
              </p>
              {claimError && <div className="badge badge-err">{claimError}</div>}
              <div className="field-group">
                <label className="field-label" htmlFor="claim-name">Your Full Name</label>
                <input
                  id="claim-name"
                  type="text"
                  className="input"
                  value={claimName}
                  onChange={(e) => setClaimName(e.target.value)}
                  placeholder="Orlando"
                  autoFocus
                  required
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="claim-email">Super Admin Email</label>
                <input
                  id="claim-email"
                  type="email"
                  className="input"
                  value={claimEmail}
                  onChange={(e) => setClaimEmail(e.target.value)}
                  placeholder="orlando@unomarketing.net"
                  required
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="claim-password">New Account Password</label>
                <input
                  id="claim-password"
                  type="password"
                  className="input"
                  value={claimPassword}
                  onChange={(e) => setClaimPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  minLength={8}
                  required
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="claim-ws-name">Primary Workspace Name</label>
                <input
                  id="claim-ws-name"
                  type="text"
                  className="input"
                  value={claimWorkspaceName}
                  onChange={(e) => setClaimWorkspaceName(e.target.value)}
                  placeholder="UNO Workspace"
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                <button type="button" className="btn btn-ghost" onClick={() => setClaimModalOpen(false)}>
                  Later
                </button>
                <button type="submit" className="btn btn-primary" disabled={claimingOwner}>
                  {claimingOwner ? 'Claiming...' : 'Claim Super Admin Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PENDING INVITATION ACCEPTANCE MODAL FOR ALREADY-LOGGED-IN USER */}
      {pendingInvite && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Workspace Invitation">
          <div className="modal-card" style={{ maxWidth: 460 }} ref={pendingInviteModalRef}>
            <div className="modal-head">
              <h3><Mail size={16} /> Workspace Invitation</h3>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setPendingInvite(null);
                  window.history.replaceState({}, '', '/');
                }}
              aria-label="Close"
              >
                <X size={15} />
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
              <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
                <strong>{pendingInvite.preview.invitedByName || 'A workspace admin'}</strong> invited you to join{' '}
                <strong>{pendingInvite.preview.workspaceName}</strong> as{' '}
                <strong>{ROLE_LABELS[pendingInvite.preview.role] || pendingInvite.preview.role}</strong>
                {pendingInvite.preview.clientScope ? ` (Client Scope: ${pendingInvite.preview.clientScope})` : ''}.
              </p>
              {pendingInvite.preview.expired || pendingInvite.preview.accepted ? (
                <div className="badge badge-err">
                  {pendingInvite.preview.accepted
                    ? 'This invitation has already been accepted.'
                    : 'This invitation has expired.'}
                </div>
              ) : (
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => {
                      setPendingInvite(null);
                      window.history.replaceState({}, '', '/');
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={acceptingInvite}
                    onClick={() => void handleAcceptPendingInvite()}
                  >
                    {acceptingInvite ? 'Joining...' : 'Accept & Open Workspace'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* EXPLICIT EMAIL VERIFICATION MODAL FOR ALREADY-LOGGED-IN USER */}
      {pendingVerify && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Email Verification">
          <div className="modal-card" style={{ maxWidth: 460 }} ref={pendingVerifyModalRef}>
            <div className="modal-head">
              <h3>
                <Mail size={16} />{' '}
                {pendingVerify.status === 'confirm'
                  ? 'Confirm Email Verification'
                  : pendingVerify.status === 'already_verified_session'
                    ? 'Email Already Verified'
                    : pendingVerify.status === 'verifying'
                      ? 'Verifying Email...'
                      : pendingVerify.status === 'verified'
                        ? 'Email Verified'
                        : pendingVerify.status === 'already_verified'
                          ? 'Already Verified'
                          : pendingVerify.status === 'other_account'
                            ? 'Verified Another Account'
                            : pendingVerify.status === 'expired'
                              ? 'Verification Link Expired'
                              : pendingVerify.status === 'superseded'
                                ? 'Newer Link Issued'
                                : pendingVerify.status === 'used'
                                  ? 'Link Already Used'
                                  : 'Invalid Verification Link'}
              </h3>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setPendingVerify(null);
                  window.history.replaceState({}, '', '/');
                  setActiveTab('overview');
                }}
              aria-label="Close"
              >
                <X size={15} />
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
              {pendingVerify.status === 'confirm' && (
                <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
                  Click the button below to confirm your email address. Opening this link alone does not use it, so email security scanners cannot consume it.
                </p>
              )}
              {pendingVerify.status === 'already_verified_session' && (
                <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
                  {pendingVerify.message} If you opened this link for a different account, you can verify it without changing your current session.
                </p>
              )}
              {(pendingVerify.status === 'verified' ||
                pendingVerify.status === 'already_verified' ||
                pendingVerify.status === 'other_account') && (
                <div className="badge badge-ok" style={{ whiteSpace: 'normal', lineHeight: 1.5, padding: '10px 12px' }}>
                  {pendingVerify.message}
                </div>
              )}
              {(pendingVerify.status === 'expired' ||
                pendingVerify.status === 'superseded' ||
                pendingVerify.status === 'used' ||
                pendingVerify.status === 'invalid') && (
                <div className="badge badge-err" style={{ whiteSpace: 'normal', lineHeight: 1.5, padding: '10px 12px' }}>
                  {pendingVerify.message}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
                {pendingVerify.status === 'confirm' && (
                  <>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => {
                        setPendingVerify(null);
                        window.history.replaceState({}, '', '/');
                        setActiveTab('overview');
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={verifyingEmail}
                      onClick={() => void handleConfirmSignedInVerify()}
                    >
                      {verifyingEmail ? 'Confirming...' : 'Confirm Email Verification'}
                    </button>
                  </>
                )}
                {pendingVerify.status === 'already_verified_session' && (
                  <>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={verifyingEmail}
                      onClick={() => void handleConfirmSignedInVerify()}
                    >
                      Verify Link Anyway
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => {
                        setPendingVerify(null);
                        window.history.replaceState({}, '', '/');
                        setActiveTab('overview');
                      }}
                    >
                      Go to Overview
                    </button>
                  </>
                )}
                {(pendingVerify.status === 'expired' ||
                  pendingVerify.status === 'superseded' ||
                  pendingVerify.status === 'used' ||
                  pendingVerify.status === 'invalid') &&
                  authState.user &&
                  !authState.user.emailVerified && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => void handleResendVerificationStrip()}
                    >
                      Resend Verification Email
                    </button>
                  )}
                {(pendingVerify.status === 'verified' ||
                  pendingVerify.status === 'already_verified' ||
                  pendingVerify.status === 'other_account' ||
                  pendingVerify.status === 'expired' ||
                  pendingVerify.status === 'superseded' ||
                  pendingVerify.status === 'used' ||
                  pendingVerify.status === 'invalid') && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      setPendingVerify(null);
                      window.history.replaceState({}, '', '/');
                      setActiveTab('overview');
                    }}
                  >
                    Go to Overview
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`toast ${t.kind}`}
            role={t.kind === 'error' ? 'alert' : 'status'}
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}
          >
            <span>{t.message}</span>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              aria-label="Dismiss notification"
              style={{
                background: 'transparent',
                border: 'none',
                color: 'inherit',
                cursor: 'pointer',
                padding: 2,
                display: 'inline-flex',
                opacity: 0.8,
              }}
            >
              <X size={13} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};
