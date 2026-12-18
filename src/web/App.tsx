import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Clock,
  Code2,
  Database,
  Layers,
  LayoutDashboard,
  Lock,
  LogOut,
  Send,
  Settings,
  Sparkles,
  Target,
} from 'lucide-react';
import type {
  ApiKeySummary,
  ConnectionSummary,
  DestinationSummary,
  OverviewData,
  ScheduleRecord,
  SyncRunRecord,
} from '../shared/types';
import { api, type SystemStatus } from './api';
import { OverviewPage } from './pages/OverviewPage';
import { AttributionPage } from './pages/AttributionPage';
import { DashboardsPage } from './pages/DashboardsPage';
import { AiDashboardsPage } from './pages/AiDashboardsPage';
import { SharedDashboardPage } from './pages/SharedDashboardPage';
import { SourcesPage } from './pages/SourcesPage';
import { ApiExplorerPage } from './pages/ApiExplorerPage';
import { DestinationsPage } from './pages/DestinationsPage';
import { SchedulesPage } from './pages/SchedulesPage';
import { SettingsPage } from './pages/SettingsPage';

type TabId = 'overview' | 'attribution' | 'ai_dashboards' | 'dashboards' | 'sources' | 'api' | 'destinations' | 'schedules' | 'settings';

interface ToastItem {
  id: number;
  message: string;
  kind: 'success' | 'error';
}

const PAGE_META: Record<TabId, { title: string; subtitle: string }> = {
  overview: {
    title: 'Overview',
    subtitle: 'Blended cross-channel marketing, analytics, commerce, and CRM telemetry',
  },
  attribution: {
    title: 'Attribution & Creative Radar',
    subtitle: 'First-party MER, aMER, nCAC, Platform vs. Verified Commerce Revenue reconciliation, and Creative Fatigue diagnostics',
  },
  ai_dashboards: {
    title: 'AI Dashboards',
    subtitle: 'Design unlimited bespoke live UNO Data reports powered by your connected data and AI model',
  },
  dashboards: {
    title: 'UNO Data Studio',
    subtitle: 'Build custom white-label reports, share securely to any email, and export 16:9 or Portrait PDFs',
  },
  sources: {
    title: 'Data Sources',
    subtitle: 'Connect 27 paid media, programmatic DSP, organic social, SEO, video, call tracking, email, ecommerce, and CRM platforms',
  },
  api: {
    title: 'API & Query Explorer',
    subtitle: 'Unified UNO Data /api/v1/all REST, CSV, and spreadsheet query builder',
  },
  destinations: {
    title: 'Destinations',
    subtitle: 'Push blended UNO Data datasets to spreadsheets, SQL databases, cloud warehouses, and BI views',
  },
  schedules: {
    title: 'Schedules & Sync Runs',
    subtitle: 'Automated UNO Data cron jobs and execution audit logs',
  },
  settings: {
    title: 'API Keys & Settings',
    subtitle: 'Manage UNO Data API keys, MCP access, OAuth callbacks, and workspace health',
  },
};

const TAB_PATHS: Record<TabId, string> = {
  overview: '/',
  attribution: '/attribution',
  ai_dashboards: '/ai-dashboards',
  dashboards: '/dashboards',
  sources: '/sources',
  api: '/apiandexplore',
  destinations: '/destinations',
  schedules: '/schedules',
  settings: '/settings',
};

function resolveSharedSlug(): string | null {
  const m = window.location.pathname.match(/^\/d\/([^/]+)\/?$/i);
  return m ? decodeURIComponent(m[1]) : null;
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
  if (path === '/settings') return 'settings';
  const q = new URLSearchParams(window.location.search).get('tab');
  if (q && q in PAGE_META) return q as TabId;
  return 'overview';
}

export const App: React.FC = () => {
  const sharedSlug = resolveSharedSlug();
  if (sharedSlug) {
    return <SharedDashboardPage slug={sharedSlug} />;
  }

  return <AdminApp />;
};

const AdminApp: React.FC = () => {
  const [authState, setAuthState] = useState<{ checked: boolean; passwordProtected: boolean; authenticated: boolean }>({
    checked: false,
    passwordProtected: false,
    authenticated: true,
  });
  const [passwordInput, setPasswordInput] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<TabId>(() => resolveTabFromLocation());

  const navigateToTab = useCallback((tab: TabId) => {
    setActiveTab(tab);
    const targetPath = TAB_PATHS[tab] || '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setActiveTab(resolveTabFromLocation());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const [datePreset, setDatePreset] = useState('last_30d');
  const [customDateFrom, setCustomDateFrom] = useState('');
  const [customDateTo, setCustomDateTo] = useState('');
  const [overviewClient, setOverviewClient] = useState('all');
  const [overviewSource, setOverviewSource] = useState('all');
  const [overviewAccount, setOverviewAccount] = useState('all');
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

  const pushToast = useCallback((message: string, kind: 'success' | 'error' = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, kind }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const loadAll = useCallback(
    async (
      preset = datePreset,
      source = overviewSource,
      account = overviewAccount,
      client = overviewClient,
      from = customDateFrom,
      to = customDateTo
    ) => {
      try {
        const [ov, conns, dests, scheds, runRes, keyRes, sys] = await Promise.all([
          api.getOverview(preset === 'custom' ? 'last_30d' : preset, {
            source,
            account,
            client,
            dateFrom: preset === 'custom' && from && to ? from : undefined,
            dateTo: preset === 'custom' && from && to ? to : undefined,
          }),
          api.listConnections(),
          api.listDestinations(),
          api.listSchedules(),
          api.listSyncRuns(50),
          api.listApiKeys(),
          api.getSystemStatus(),
        ]);
        setOverview(ov);
        setConnections(conns.connections);
        setDestinations(dests.destinations);
        setSchedules(scheds.schedules);
        setRuns(runRes.runs);
        setApiKeys(keyRes.keys);
        setSystemStatus(sys);
      } catch (err) {
        if (err instanceof Error && err.message.toLowerCase().includes('authentication')) {
          setAuthState({ checked: true, passwordProtected: true, authenticated: false });
        }
      }
    },
    [datePreset, overviewSource, overviewAccount, overviewClient, customDateFrom, customDateTo]
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthErr = params.get('oauth_error');
    const oauthOk = params.get('oauth_connected');
    if (oauthErr) {
      pushToast(`OAuth error: ${oauthErr}`, 'error');
      setActiveTab('sources');
      window.history.replaceState({}, '', '/sources');
    } else if (oauthOk) {
      pushToast(`Connected ${oauthOk} via OAuth! Initial sync started.`, 'success');
      setActiveTab('sources');
      window.history.replaceState({}, '', '/sources');
    }

    void api
      .authStatus()
      .then((res) => {
        setAuthState({ checked: true, ...res });
        if (res.authenticated) {
          void loadAll();
        }
      })
      .catch(() => {
        setAuthState({ checked: true, passwordProtected: false, authenticated: true });
        void loadAll();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-refresh every 3 seconds while any connection is actively syncing in the background
  useEffect(() => {
    const hasSyncing = connections.some((c) => c.status === 'syncing');
    if (!hasSyncing) return;
    const timer = setInterval(() => {
      void loadAll();
    }, 3000);
    return () => clearInterval(timer);
  }, [connections, loadAll]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    try {
      await api.login(passwordInput);
      setAuthState({ checked: true, passwordProtected: true, authenticated: true });
      setPasswordInput('');
      await loadAll();
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Login failed');
    }
  };

  const handleLogout = async () => {
    await api.logout();
    setAuthState((prev) => ({ ...prev, authenticated: false }));
  };

  const fetchOverviewWith = (next: {
    preset?: string;
    source?: string;
    account?: string;
    client?: string;
    from?: string;
    to?: string;
  }) => {
    const p = next.preset ?? datePreset;
    const s = next.source ?? overviewSource;
    const a = next.account ?? overviewAccount;
    const c = next.client ?? overviewClient;
    const f = next.from ?? customDateFrom;
    const t = next.to ?? customDateTo;
    if (p === 'custom' && (!f || !t || f > t)) return;
    void api
      .getOverview(p === 'custom' ? 'last_30d' : p, {
        source: s,
        account: a,
        client: c,
        dateFrom: p === 'custom' ? f : undefined,
        dateTo: p === 'custom' ? t : undefined,
      })
      .then(setOverview);
  };

  const handleDatePresetChange = (nextPreset: string) => {
    setDatePreset(nextPreset);
    if (nextPreset === 'custom') {
      const defaultFrom = customDateFrom || overview?.dateRange?.from || new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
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
    setOverviewClient(nextClient);
    let nextAccount = overviewAccount;
    if (nextClient !== 'all' && nextAccount !== 'all') {
      const stillMatches = (overview?.availableFilters?.accounts || []).some(
        (a) => a.clientName === nextClient && (a.accountName === nextAccount || a.accountId === nextAccount)
      );
      if (!stillMatches) {
        nextAccount = 'all';
        setOverviewAccount('all');
      }
    }
    fetchOverviewWith({ client: nextClient, account: nextAccount });
  };

  const handleOverviewSourceChange = (nextSource: string) => {
    setOverviewSource(nextSource);
    let nextAccount = overviewAccount;
    if (nextSource !== 'all' && nextAccount !== 'all') {
      const stillMatches = (overview?.availableFilters?.accounts || []).some(
        (a) => a.source === nextSource && (a.accountName === nextAccount || a.accountId === nextAccount)
      );
      if (!stillMatches) {
        nextAccount = 'all';
        setOverviewAccount('all');
      }
    }
    fetchOverviewWith({ source: nextSource, account: nextAccount });
  };

  const handleOverviewAccountChange = (nextAccount: string) => {
    setOverviewAccount(nextAccount);
    fetchOverviewWith({ account: nextAccount });
  };

  const handleResetOverviewFilters = () => {
    setOverviewClient('all');
    setOverviewSource('all');
    setOverviewAccount('all');
    fetchOverviewWith({ client: 'all', source: 'all', account: 'all' });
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
    return null;
  }

  if (authState.passwordProtected && !authState.authenticated) {
    return (
      <div className="landing-page">
        <header className="landing-header">
          <div className="flex-between" style={{ maxWidth: 1080, margin: '0 auto', width: '100%' }}>
            <a href="/" className="flex-row brand-home-link" aria-label="UNO Data Home">
              <img src="/uno-data-logo.png" alt="UNO Data logo" className="brand-logo" />
              <div>
                <div className="brand-title">UNO Data</div>
                <div className="brand-sub">All Your Data In One Place</div>
              </div>
            </a>
            <div className="flex-row" style={{ gap: 20, fontSize: 13.5 }}>
              <a href="https://unomarketing.net" target="_blank" rel="noreferrer" style={{ color: 'var(--ink)' }}>
                UNO Marketing
              </a>
              <a href="/privacy" style={{ color: 'var(--ink)' }}>
                Privacy Policy
              </a>
              <a href="/terms" style={{ color: 'var(--ink)' }}>
                Terms
              </a>
            </div>
          </div>
        </header>

        <main className="landing-hero">
          <div className="landing-grid">
            <section>
              <div className="eyebrow">UNO MARKETING CREATIVE</div>
              <h1>
                All Your Data <em>In One Place.</em>
              </h1>
              <p className="landing-lead">
                UNO Data securely connects authorized read-only reporting accounts from{' '}
                <strong>Google Analytics 4</strong>, <strong>Google Ads</strong>, <strong>Meta Ads</strong>,{' '}
                <strong>TikTok Ads</strong>, <strong>LinkedIn Ads</strong>, <strong>Shopify</strong>,{' '}
                <strong>Stripe</strong>, <strong>HubSpot</strong>, and <strong>Salesforce</strong> into one unified
                reporting hub.
              </p>
              <div className="landing-glass">
                <div className="mono" style={{ fontSize: 11.5, color: 'var(--teal-light)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                  How UNO Data Uses Authorized Data
                </div>
                <ul>
                  <li>Reads campaign spend, impressions, clicks, sessions, conversions, and attributed revenue.</li>
                  <li>Syncs blended reports to UNO Data dashboards, spreadsheets, SQL databases, and cloud warehouses.</li>
                  <li>Encrypts all OAuth tokens at rest with AES-256-GCM; never sells or shares data with third parties.</li>
                </ul>
              </div>
            </section>

            <form className="login-card" onSubmit={handleLogin}>
              <div>
                <h2>Workspace Sign In</h2>
                <p style={{ margin: 0, color: 'var(--taupe)', fontSize: 13 }}>
                  Authorized UNO Marketing team access.
                </p>
              </div>
              {loginError && <div className="badge badge-err">{loginError}</div>}
              <div className="field-group">
                <label className="field-label">Admin Password</label>
                <input
                  type="password"
                  className="input"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  autoFocus
                  required
                />
              </div>
              <button type="submit" className="btn btn-primary">
                <Lock size={14} /> Sign In to Dashboard
              </button>
              <div style={{ fontSize: 12, color: 'var(--taupe)', textAlign: 'center' }}>
                <a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms of Service</a>
              </div>
            </form>
          </div>
        </main>

        <footer className="landing-footer">
          © {new Date().getFullYear()} UNO Marketing Creative · All Your Data In One Place ·{' '}
          <a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms of Service</a>
        </footer>
      </div>
    );
  }

  const meta = PAGE_META[activeTab];

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Primary navigation">
        <a
          href="/"
          className="sidebar-brand"
          title="Go to Overview"
          aria-label="UNO Data Home"
          onClick={(e) => {
            if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
              e.preventDefault();
              navigateToTab('overview');
            }
          }}
        >
          <img src="/uno-data-logo.png" alt="UNO Data logo" className="brand-logo" />
          <div>
            <div className="brand-title">UNO Data</div>
            <div className="brand-sub">All Your Data In One Place</div>
          </div>
        </a>

        <div className="nav-section-label">Workspace</div>
        <nav className="nav-list">
          <button
            type="button"
            id="nav-overview"
            className={`nav-item ${activeTab === 'overview' ? 'active' : ''}`}
            onClick={() => navigateToTab('overview')}
          >
            <Activity size={16} />
            Overview
          </button>
          <button
            type="button"
            id="nav-attribution"
            className={`nav-item ${activeTab === 'attribution' ? 'active' : ''}`}
            onClick={() => navigateToTab('attribution')}
          >
            <Target size={16} />
            Attribution &amp; Radar
          </button>
          <button
            type="button"
            id="nav-ai-dashboards"
            className={`nav-item ${activeTab === 'ai_dashboards' ? 'active' : ''}`}
            onClick={() => navigateToTab('ai_dashboards')}
          >
            <Sparkles size={16} />
            AI Dashboards
            <span className="nav-count" style={{ background: 'rgba(250, 111, 97, 0.24)', color: '#FFB8AF' }}>
              NEW
            </span>
          </button>
          <button
            type="button"
            id="nav-dashboards"
            className={`nav-item ${activeTab === 'dashboards' ? 'active' : ''}`}
            onClick={() => navigateToTab('dashboards')}
          >
            <LayoutDashboard size={16} />
            Dashboards
          </button>
          <button
            type="button"
            id="nav-sources"
            className={`nav-item ${activeTab === 'sources' ? 'active' : ''}`}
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
            onClick={() => navigateToTab('api')}
          >
            <Code2 size={16} />
            API &amp; Explorer
          </button>
          <button
            type="button"
            id="nav-destinations"
            className={`nav-item ${activeTab === 'destinations' ? 'active' : ''}`}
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
            onClick={() => navigateToTab('schedules')}
          >
            <Clock size={16} />
            Schedules
            <span className="nav-count">{schedules.filter((s) => s.enabled).length}</span>
          </button>
          <button
            type="button"
            id="nav-settings"
            className={`nav-item ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => navigateToTab('settings')}
          >
            <Settings size={16} />
            API Keys &amp; Settings
          </button>
        </nav>

        <div className="sidebar-footer">
          <div className="driver-pill">
            <span>
              <span className="status-dot" />
              {systemStatus?.databaseDriver === 'postgres' ? 'UNO Data Cloud' : 'UNO Data Local'}
            </span>
            <Database size={13} />
          </div>
          {authState.passwordProtected && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleLogout}>
              <LogOut size={13} /> Sign Out
            </button>
          )}
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-title-wrap">
            <h1>{meta.title}</h1>
            <p className="topbar-subtitle">{meta.subtitle}</p>
          </div>
          <div className="topbar-actions">
            <span className="eyebrow">All Your Data In One Place</span>
          </div>
        </header>

        <main
          className={`page-content${
            activeTab === 'ai_dashboards' || activeTab === 'dashboards' ? ' page-content-wide' : ''
          }`}
        >
          {activeTab === 'overview' && (
            <OverviewPage
              overview={overview}
              datePreset={datePreset}
              customDateFrom={customDateFrom}
              customDateTo={customDateTo}
              selectedClient={overviewClient}
              selectedSource={overviewSource}
              selectedAccount={overviewAccount}
              onDatePresetChange={handleDatePresetChange}
              onCustomDateChange={handleCustomDateChange}
              onClientChange={handleOverviewClientChange}
              onSourceChange={handleOverviewSourceChange}
              onAccountChange={handleOverviewAccountChange}
              onResetFilters={handleResetOverviewFilters}
              onLoadDemoSuite={handleLoadDemoSuite}
              onSyncAll={handleSyncAll}
              onNavigate={(tab) => navigateToTab(tab as TabId)}
              busy={busy}
            />
          )}

          {activeTab === 'attribution' && (
            <AttributionPage onToast={pushToast} onNavigate={(tab) => navigateToTab(tab as TabId)} />
          )}

          {activeTab === 'ai_dashboards' && <AiDashboardsPage connections={connections} onToast={pushToast} />}

          {activeTab === 'dashboards' && <DashboardsPage connections={connections} onToast={pushToast} />}

          {activeTab === 'sources' && (
            <SourcesPage
              connections={connections}
              systemStatus={systemStatus}
              onRefresh={() => loadAll()}
              onToast={pushToast}
            />
          )}

          {activeTab === 'api' && (
            <ApiExplorerPage
              apiKeys={apiKeys}
              connections={connections}
              latestRawKey={latestRawKey}
              appUrl={systemStatus?.appUrl || window.location.origin}
              onToast={pushToast}
            />
          )}

          {activeTab === 'destinations' && (
            <DestinationsPage destinations={destinations} onRefresh={() => loadAll()} onToast={pushToast} />
          )}

          {activeTab === 'schedules' && (
            <SchedulesPage
              schedules={schedules}
              runs={runs}
              connections={connections}
              destinations={destinations}
              onRefresh={() => loadAll()}
              onToast={pushToast}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsPage
              apiKeys={apiKeys}
              systemStatus={systemStatus}
              latestRawKey={latestRawKey}
              onNewRawKey={setLatestRawKey}
              onRefresh={() => loadAll()}
              onToast={pushToast}
            />
          )}
        </main>
      </div>

      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.message}
          </div>
        ))}
      </div>
    </div>
  );
};
