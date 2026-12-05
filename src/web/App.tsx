import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Clock,
  Code2,
  Database,
  Layers,
  Lock,
  LogOut,
  Send,
  Settings,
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
import { SourcesPage } from './pages/SourcesPage';
import { ApiExplorerPage } from './pages/ApiExplorerPage';
import { DestinationsPage } from './pages/DestinationsPage';
import { SchedulesPage } from './pages/SchedulesPage';
import { SettingsPage } from './pages/SettingsPage';

type TabId = 'overview' | 'sources' | 'api' | 'destinations' | 'schedules' | 'settings';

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
  sources: {
    title: 'Data Sources',
    subtitle: 'Connect Meta Ads, Google Ads, GA4, TikTok, LinkedIn, Shopify, Stripe, HubSpot & Salesforce',
  },
  api: {
    title: 'Windsor API & Explorer',
    subtitle: 'Drop-in /api/v1/all REST, CSV, and Google Sheets IMPORTDATA query builder',
  },
  destinations: {
    title: 'Destinations',
    subtitle: 'Push blended datasets to Google Sheets, PostgreSQL, BigQuery, and Looker Studio',
  },
  schedules: {
    title: 'Schedules & Sync Runs',
    subtitle: 'Automated cron jobs and execution audit logs',
  },
  settings: {
    title: 'API Keys & Settings',
    subtitle: 'Manage Windsor API keys, OAuth developer callbacks, and Railway security status',
  },
};

export const App: React.FC = () => {
  const [authState, setAuthState] = useState<{ checked: boolean; passwordProtected: boolean; authenticated: boolean }>({
    checked: false,
    passwordProtected: false,
    authenticated: true,
  });
  const [passwordInput, setPasswordInput] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<TabId>(() => {
    const p = new URLSearchParams(window.location.search).get('tab');
    if (p && p in PAGE_META) return p as TabId;
    return 'overview';
  });

  const [datePreset, setDatePreset] = useState('last_30d');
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
    async (preset = datePreset) => {
      try {
        const [ov, conns, dests, scheds, runRes, keyRes, sys] = await Promise.all([
          api.getOverview(preset),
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
    [datePreset]
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthErr = params.get('oauth_error');
    const oauthOk = params.get('oauth_connected');
    if (oauthErr) {
      pushToast(`OAuth error: ${oauthErr}`, 'error');
      window.history.replaceState({}, '', '/');
    } else if (oauthOk) {
      pushToast(`Connected ${oauthOk} via OAuth! Initial sync started.`, 'success');
      window.history.replaceState({}, '', '/');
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

  const handleDatePresetChange = (nextPreset: string) => {
    setDatePreset(nextPreset);
    void api.getOverview(nextPreset).then(setOverview);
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
      const res = await api.syncAllConnections();
      pushToast(`Synced ${res.synced} source(s) (${res.totalRows.toLocaleString()} rows).`, 'success');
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
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--bg-canvas)' }}>
        <header
          style={{
            borderBottom: '1px solid var(--border-subtle)',
            background: 'var(--bg-surface)',
            padding: '14px 32px',
          }}
        >
          <div className="flex-between" style={{ maxWidth: 1080, margin: '0 auto', width: '100%' }}>
            <div className="flex-row">
              <img src="/uno-data-logo.png" alt="UNO Data logo" className="brand-logo" />
              <div>
                <div className="brand-title">UNO Data</div>
                <div className="brand-sub">by UNO Marketing Creative</div>
              </div>
            </div>
            <div className="flex-row" style={{ gap: 18, fontSize: 13 }}>
              <a href="/privacy">Privacy Policy</a>
              <a href="/terms">Terms of Service</a>
            </div>
          </div>
        </header>

        <main
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '40px 24px',
          }}
        >
          <div
            style={{
              maxWidth: 1020,
              width: '100%',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))',
              gap: 36,
              alignItems: 'center',
            }}
          >
            <section style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <h1 style={{ margin: 0, fontSize: 32, lineHeight: 1.15, letterSpacing: '-0.03em' }}>
                Unified Marketing &amp; Analytics ETL for UNO Marketing Creative
              </h1>
              <p style={{ margin: 0, color: 'var(--ink-secondary)', fontSize: 15, lineHeight: 1.6 }}>
                UNO Data securely connects authorized read-only reporting accounts from{' '}
                <strong>Google Analytics 4</strong>, <strong>Google Ads</strong>, <strong>Meta Ads</strong>,{' '}
                <strong>TikTok Ads</strong>, <strong>LinkedIn Ads</strong>, <strong>Shopify</strong>,{' '}
                <strong>Stripe</strong>, <strong>HubSpot</strong>, and <strong>Salesforce</strong> into one normalized
                reporting hub.
              </p>
              <div className="panel" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontWeight: 700, fontSize: 13 }}>How UNO Data Uses Authorized Data</div>
                <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--ink-secondary)', fontSize: 13, lineHeight: 1.6 }}>
                  <li>Reads campaign spend, impressions, clicks, sessions, conversions, and attributed revenue.</li>
                  <li>Syncs blended reports to Looker Studio, Google Sheets, PostgreSQL, and BigQuery.</li>
                  <li>Encrypts all OAuth tokens at rest using AES-256-GCM; never sells or shares data with third parties.</li>
                </ul>
              </div>
            </section>

            <form className="login-card" style={{ maxWidth: '100%' }} onSubmit={handleLogin}>
              <div>
                <h2 style={{ margin: '0 0 4px', fontSize: 18 }}>Workspace Sign In</h2>
                <p style={{ margin: 0, color: 'var(--ink-muted)', fontSize: 13 }}>
                  Authorized UNO Marketing Creative team access.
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
              <div style={{ fontSize: 12, color: 'var(--ink-muted)', textAlign: 'center' }}>
                <a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms of Service</a>
              </div>
            </form>
          </div>
        </main>

        <footer
          style={{
            borderTop: '1px solid var(--border-subtle)',
            padding: '16px 32px',
            fontSize: 12.5,
            color: 'var(--ink-muted)',
            textAlign: 'center',
          }}
        >
          © {new Date().getFullYear()} UNO Marketing Creative ·{' '}
          <a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms of Service</a>
        </footer>
      </div>
    );
  }

  const meta = PAGE_META[activeTab];

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Primary navigation">
        <div className="sidebar-brand">
          <img src="/uno-data-logo.png" alt="UNO Data logo" className="brand-logo" />
          <div>
            <div className="brand-title">UNO Data</div>
            <div className="brand-sub">Windsor.ai Replacement</div>
          </div>
        </div>

        <div className="nav-section-label">Workspace</div>
        <nav className="nav-list">
          <button
            type="button"
            id="nav-overview"
            className={`nav-item ${activeTab === 'overview' ? 'active' : ''}`}
            onClick={() => setActiveTab('overview')}
          >
            <Activity size={16} />
            Overview
          </button>
          <button
            type="button"
            id="nav-sources"
            className={`nav-item ${activeTab === 'sources' ? 'active' : ''}`}
            onClick={() => setActiveTab('sources')}
          >
            <Layers size={16} />
            Sources
            <span className="nav-count">{connections.length}</span>
          </button>
          <button
            type="button"
            id="nav-api"
            className={`nav-item ${activeTab === 'api' ? 'active' : ''}`}
            onClick={() => setActiveTab('api')}
          >
            <Code2 size={16} />
            API &amp; Explorer
          </button>
          <button
            type="button"
            id="nav-destinations"
            className={`nav-item ${activeTab === 'destinations' ? 'active' : ''}`}
            onClick={() => setActiveTab('destinations')}
          >
            <Send size={16} />
            Destinations
            <span className="nav-count">{destinations.length}</span>
          </button>
          <button
            type="button"
            id="nav-schedules"
            className={`nav-item ${activeTab === 'schedules' ? 'active' : ''}`}
            onClick={() => setActiveTab('schedules')}
          >
            <Clock size={16} />
            Schedules
            <span className="nav-count">{schedules.filter((s) => s.enabled).length}</span>
          </button>
          <button
            type="button"
            id="nav-settings"
            className={`nav-item ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveTab('settings')}
          >
            <Settings size={16} />
            API Keys &amp; Settings
          </button>
        </nav>

        <div className="sidebar-footer">
          <div className="driver-pill">
            <span>
              <span className="status-dot" />
              {systemStatus?.databaseDriver === 'postgres' ? 'PostgreSQL' : 'PGlite (Local)'}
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
            <span className="badge badge-ok">Self-Hosted · $0/mo</span>
          </div>
        </header>

        <main className="page-content">
          {activeTab === 'overview' && (
            <OverviewPage
              overview={overview}
              datePreset={datePreset}
              onDatePresetChange={handleDatePresetChange}
              onLoadDemoSuite={handleLoadDemoSuite}
              onSyncAll={handleSyncAll}
              onNavigate={(tab) => setActiveTab(tab as TabId)}
              busy={busy}
            />
          )}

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
