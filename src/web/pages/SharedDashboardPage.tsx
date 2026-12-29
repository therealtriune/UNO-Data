import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, FileDown, FileText, Lock, Mail, Maximize2, Minimize2, Monitor, RefreshCw } from 'lucide-react';
import type { AiSdkQueryRequest } from '../../shared/ai-dashboards';
import type { DashboardSummary, DashboardTheme, WidgetQueryResult } from '../../shared/dashboards';
import { DATE_PRESETS } from '../../shared/fields';
import { api } from '../api';
import { AiDashboardFrame, type AiDashboardFrameHandle } from '../components/AiDashboardFrame';
import { DashboardCanvas, fontStackFor, triggerVectorPdfExport } from '../components/DashboardCanvas';
import { useFullscreen } from '../utils/useFullscreen';

interface Props {
  slug: string;
}

export const SharedDashboardPage: React.FC<Props> = ({ slug }) => {
  const { isFullscreen, toggle: toggleFullscreen, exit: exitFullscreen } = useFullscreen();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [authorized, setAuthorized] = useState(false);
  const [viewerEmail, setViewerEmail] = useState<string | null>(null);
  const [enforcedClientScope, setEnforcedClientScope] = useState<string | null>(null);
  const [dashboard, setDashboard] = useState<DashboardSummary | null>(null);
  const [gatePreview, setGatePreview] = useState<{
    title: string;
    description: string;
    requiresEmail?: boolean;
    requiresPasscode?: boolean;
    theme: DashboardTheme;
  } | null>(null);

  // Auth gate state
  const [emailInput, setEmailInput] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [codeMessage, setCodeMessage] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const [passcodeInput, setPasscodeInput] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Viewer controls
  const [activePageId, setActivePageId] = useState('');
  const [datePreset, setDatePreset] = useState('last_30d');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [results, setResults] = useState<Record<string, WidgetQueryResult>>({});
  const [querying, setQuerying] = useState(false);
  const [showPdfMenu, setShowPdfMenu] = useState(false);
  const [toolbarCollapsed, setToolbarCollapsed] = useState(false);
  const [aiFilterVersion, setAiFilterVersion] = useState(0);
  const [aiError, setAiError] = useState<string | null>(null);
  const aiFrameRef = useRef<AiDashboardFrameHandle | null>(null);

  const loadDashboard = async () => {
    setLoading(true);
    setError(null);
    try {
      // Check for 1-click magic link token in query string
      const params = new URLSearchParams(window.location.search);
      const magic = params.get('magic');
      if (magic) {
        try {
          await api.verifyPublicDashboardCode(slug, { magicToken: magic });
          window.history.replaceState({}, '', window.location.pathname);
        } catch {
          // Fall through to standard gate check
        }
      }

      const res = await api.getPublicDashboard(slug);
      if (res.authorized && res.dashboard) {
        setAuthorized(true);
        setDashboard(res.dashboard);
        setViewerEmail(res.viewerEmail || null);
        setEnforcedClientScope(res.enforcedClientScope || res.dashboard.clientScope || null);
        setActivePageId(res.dashboard.pages[0]?.id || '');
        setDatePreset(res.dashboard.defaultDatePreset || 'last_30d');
      } else if (res.preview) {
        setAuthorized(false);
        setGatePreview({
          title: res.preview.title,
          description: res.preview.description,
          requiresEmail: res.requiresEmail,
          requiresPasscode: res.requiresPasscode,
          theme: res.preview.theme,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDashboard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const loadWidgetData = async () => {
    if (!authorized || !dashboard) return;
    if (dashboard.renderMode === 'ai_html') {
      setAiFilterVersion((v) => v + 1);
      return;
    }
    if (datePreset === 'custom' && (!customFrom || !customTo || customFrom > customTo)) return;
    setQuerying(true);
    try {
      const res = await api.queryPublicDashboard(slug, {
        datePreset: datePreset === 'custom' ? 'last_30d' : datePreset,
        dateFrom: datePreset === 'custom' ? customFrom : undefined,
        dateTo: datePreset === 'custom' ? customTo : undefined,
      });
      setResults(res.results);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch live metrics');
    } finally {
      setQuerying(false);
    }
  };

  const handlePublicSdkQuery = useCallback(
    async (req: AiSdkQueryRequest) => {
      const hasInReportDates = Boolean(req.dateFrom || req.dateTo || req.datePreset);
      const res = await api.sdkQueryPublicDashboard(slug, {
        ...req,
        datePreset: hasInReportDates
          ? req.datePreset
          : datePreset === 'custom'
          ? 'last_30d'
          : datePreset,
        dateFrom: hasInReportDates
          ? req.dateFrom
          : datePreset === 'custom' && customFrom
          ? customFrom
          : undefined,
        dateTo: hasInReportDates
          ? req.dateTo
          : datePreset === 'custom' && customTo
          ? customTo
          : undefined,
      });
      return res.data;
    },
    [slug, datePreset, customFrom, customTo]
  );

  useEffect(() => {
    void loadWidgetData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authorized, dashboard?.id, dashboard?.renderMode, datePreset, customFrom, customTo]);

  const handleRequestCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await api.requestPublicDashboardCode(slug, emailInput.trim());
      setCodeSent(true);
      setCodeMessage(
        res.message ||
          (res.devCode
            ? `Dev mode code: ${res.devCode}`
            : res.warning || 'Check your inbox for your 6-digit code.')
      );
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not verify email.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      await api.verifyPublicDashboardCode(slug, { email: emailInput.trim(), code: codeInput.trim() });
      await loadDashboard();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Invalid code.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleVerifyPasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      await api.verifyPublicDashboardPasscode(slug, passcodeInput.trim());
      await loadDashboard();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Incorrect passcode.');
    } finally {
      setAuthBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="login-screen">
        <div className="login-card" style={{ textAlign: 'center' }}>
          <p style={{ margin: 0, color: 'var(--ink-secondary)' }}>Loading live dashboard…</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="login-screen">
        <div className="login-card" style={{ textAlign: 'center' }}>
          <h2 style={{ margin: '0 0 8px' }}>Dashboard Unavailable</h2>
          <p style={{ margin: 0, color: 'var(--ink-secondary)' }}>{error}</p>
        </div>
      </div>
    );
  }

  // Branded Client Access Gate (Email 6-Digit Code or Passcode)
  if (!authorized && gatePreview) {
    const t = gatePreview.theme;
    return (
      <div
        className="login-screen"
        style={{ background: t.pageBg, color: t.textPrimary, fontFamily: fontStackFor(t.fontFamily) }}
      >
        <div
          className="login-card"
          style={{
            background: t.cardBg,
            border: `1px solid ${t.borderColor}`,
            borderRadius: t.borderRadius,
            color: t.textPrimary,
          }}
        >
          {t.logoUrl && (
            <img
              src={t.logoUrl}
              alt={t.brandName || gatePreview.title}
              style={{ maxHeight: 42, maxWidth: 160, objectFit: 'contain', marginBottom: 14 }}
            />
          )}
          {t.brandName?.trim() && (
            <div
              style={{
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: '0.1em',
                textTransform: 'uppercase',
                color: t.accentPrimary,
                marginBottom: 4,
              }}
            >
              {t.brandName.trim()}
            </div>
          )}
          <h1 style={{ margin: '0 0 6px', fontSize: 22 }}>{gatePreview.title}</h1>
          <p style={{ margin: '0 0 18px', fontSize: 13.5, color: t.textMuted }}>
            {gatePreview.requiresPasscode
              ? 'Enter the report passcode to view this live performance dashboard.'
              : 'Enter your invited email address to receive a passwordless 6-digit sign-in code.'}
          </p>

          {authError && (
            <div className="badge badge-err" style={{ borderRadius: 8, padding: '8px 10px', marginBottom: 12, whiteSpace: 'normal' }}>
              {authError}
            </div>
          )}

          {gatePreview.requiresPasscode ? (
            <form onSubmit={handleVerifyPasscode} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <input
                type="password"
                className="input"
                placeholder="Enter dashboard passcode"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                required
                autoFocus
              />
              <button type="submit" className="btn btn-primary" disabled={authBusy} style={{ background: t.accentPrimary }}>
                <Lock size={14} /> {authBusy ? 'Unlocking…' : 'Unlock Dashboard'}
              </button>
            </form>
          ) : !codeSent ? (
            <form onSubmit={handleRequestCode} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <input
                type="email"
                className="input"
                placeholder="you@company.com"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                required
                autoFocus
              />
              <button type="submit" className="btn btn-primary" disabled={authBusy} style={{ background: t.accentPrimary }}>
                <Mail size={14} /> {authBusy ? 'Sending code…' : 'Send 6-Digit Sign-In Code'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyCode} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {codeMessage && (
                <div className="badge badge-ok" style={{ borderRadius: 8, padding: '8px 10px', whiteSpace: 'normal' }}>
                  {codeMessage}
                </div>
              )}
              <input
                className="input mono"
                style={{ fontSize: 18, letterSpacing: '0.2em', textAlign: 'center' }}
                placeholder="123456"
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value)}
                required
                autoFocus
              />
              <button type="submit" className="btn btn-primary" disabled={authBusy} style={{ background: t.accentSecondary }}>
                {authBusy ? 'Verifying…' : 'Verify & Open Dashboard'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setCodeSent(false);
                  setCodeInput('');
                }}
              >
                Use a different email
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  if (!dashboard) return null;

  if (dashboard.renderMode === 'ai_html') {
    return (
      <div
        className={`shared-viewer-shell${isFullscreen ? ' is-fullscreen' : ''}`}
        style={{
          position: 'relative',
          width: '100%',
          height: '100vh',
          minHeight: '100vh',
          margin: 0,
          padding: 0,
          overflow: 'hidden',
          background: '#FFFFFF',
        }}
      >
        {aiError && (
          <div
            style={{
              position: 'absolute',
              top: 12,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 40,
              maxWidth: 'min(640px, calc(100vw - 32px))',
              background: '#FEF2F2',
              border: '1px solid #FECACA',
              color: '#991B1B',
              borderRadius: 10,
              padding: '8px 14px',
              fontSize: 12.5,
              boxShadow: '0 8px 24px #0000001F',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <span style={{ wordBreak: 'break-word' }}>{aiError}</span>
            <button
              type="button"
              onClick={() => setAiError(null)}
              style={{
                border: 'none',
                background: 'transparent',
                color: '#991B1B',
                cursor: 'pointer',
                fontWeight: 700,
                padding: '0 4px',
              }}
              aria-label="Dismiss error"
            >
              ×
            </button>
          </div>
        )}
        <AiDashboardFrame
          ref={aiFrameRef}
          htmlCode={dashboard.htmlCode}
          filterVersion={aiFilterVersion}
          title={dashboard.title}
          minHeight={680}
          onSdkQuery={handlePublicSdkQuery}
          onRuntimeError={setAiError}
          onLoadingChange={setQuerying}
        />

        {/* Collapsible floating export & viewer pill (hidden on print, collapsible for clean screenshots) */}
        {toolbarCollapsed ? (
          <button
            type="button"
            className="shared-viewer-toolbar-collapsed no-print"
            onClick={() => setToolbarCollapsed(false)}
            aria-label="Show viewer toolbar"
            title="Show Full Screen & PDF toolbar"
          >
            <ChevronLeft size={14} />
          </button>
        ) : (
          <div
            className="shared-viewer-toolbar no-print"
            style={{
              position: 'fixed',
              right: 16,
              bottom: 16,
              zIndex: 60,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: '5px 8px',
              borderRadius: 999,
              background: '#14161AE0',
              backdropFilter: 'blur(10px)',
              boxShadow: '0 8px 24px #00000038',
              border: '1px solid #FFFFFF24',
            }}
          >
            {viewerEmail && viewerEmail !== 'admin' && (
              <span
                style={{
                  fontSize: 11,
                  color: '#FFFFFFD1',
                  padding: '0 6px',
                  maxWidth: 180,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
                title={`Signed in as ${viewerEmail}`}
              >
                {viewerEmail}
              </span>
            )}

            <button
              type="button"
              className="btn btn-sm"
              style={{
                background: isFullscreen ? '#FFFFFF38' : '#FFFFFF1F',
                color: '#FFFFFF',
                border: '1px solid #FFFFFF2E',
                borderRadius: 999,
                padding: '5px 11px',
                fontSize: 12,
                fontWeight: 600,
              }}
              onClick={toggleFullscreen}
              title={isFullscreen ? 'Exit full screen (Esc)' : 'View full screen'}
            >
              {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              {isFullscreen ? 'Exit' : 'Full Screen'}
            </button>

            <div style={{ position: 'relative' }}>
              <button
                type="button"
                className="btn btn-sm"
                style={{
                  background: '#FFFFFF24',
                  color: '#FFFFFF',
                  border: '1px solid #FFFFFF2E',
                  borderRadius: 999,
                  padding: '5px 11px',
                  fontSize: 12,
                  fontWeight: 600,
                }}
                onClick={() => setShowPdfMenu((v) => !v)}
              >
                <FileDown size={13} /> PDF
              </button>
              {showPdfMenu && (
                <div
                  className="studio-dropdown"
                  style={{ top: 'auto', bottom: 'calc(100% + 8px)', right: 0 }}
                  onMouseLeave={() => setShowPdfMenu(false)}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setShowPdfMenu(false);
                      aiFrameRef.current?.triggerPrint('landscape_16_9');
                    }}
                  >
                    <Monitor size={13} />
                    <div>
                      <div style={{ fontWeight: 600 }}>16:9 Slide Deck (Landscape)</div>
                      <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>Presentation format</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowPdfMenu(false);
                      aiFrameRef.current?.triggerPrint('portrait_letter');
                    }}
                  >
                    <FileText size={13} />
                    <div>
                      <div style={{ fontWeight: 600 }}>Portrait Report (Letter)</div>
                      <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>Document format</div>
                    </div>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              className="shared-viewer-toolbar-toggle"
              onClick={() => {
                setShowPdfMenu(false);
                setToolbarCollapsed(true);
              }}
              aria-label="Hide viewer toolbar"
              title="Collapse toolbar for screenshots"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        )}
      </div>
    );
  }

  const dateLabel =
    datePreset === 'custom' && customFrom && customTo
      ? `${customFrom} → ${customTo}`
      : DATE_PRESETS.find((p) => p.id === datePreset)?.label || datePreset;

  return (
    <div
      className={`shared-viewer-shell${isFullscreen ? ' is-fullscreen' : ''}`}
      style={{ background: dashboard.theme.pageBg, minHeight: '100vh', padding: isFullscreen ? '24px 28px 68px' : '18px 20px 36px' }}
    >
      {/* Clean Client Top Bar (Hidden on Print & Full Screen) */}
      {!isFullscreen && (
      <div
        className="no-print"
        style={{
          maxWidth: dashboard.layoutMode === 'portrait_letter' ? 900 : 1280,
          margin: '0 auto 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap',
        }}
      >
        <div className="flex-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {dashboard.pages.length > 1 &&
            dashboard.pages.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`studio-page-tab ${p.id === activePageId ? 'active' : ''}`}
                onClick={() => setActivePageId(p.id)}
              >
                {p.title}
              </button>
            ))}
          {viewerEmail && viewerEmail !== 'admin' && (
            <span className="badge badge-neutral" style={{ fontSize: 11 }}>
              Signed in as {viewerEmail}
            </span>
          )}
        </div>

        <div className="flex-row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <select
            className="select select-inline"
            value={datePreset}
            onChange={(e) => setDatePreset(e.target.value)}
            aria-label="Date range"
          >
            {DATE_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
            <option value="custom">Custom range…</option>
          </select>

          {datePreset === 'custom' && (
            <div className="date-range-inputs">
              <Calendar size={13} style={{ color: 'var(--ink-muted)' }} />
              <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
              <span>→</span>
              <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
            </div>
          )}

          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadWidgetData()} disabled={querying}>
            <RefreshCw size={13} className={querying ? 'spin' : ''} />
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={toggleFullscreen}
            title="View full screen"
          >
            <Maximize2 size={13} /> Full Screen
          </button>

          <div style={{ position: 'relative' }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ background: dashboard.theme.accentPrimary }}
              onClick={() => setShowPdfMenu((v) => !v)}
            >
              <FileDown size={14} /> Download PDF
            </button>
            {showPdfMenu && (
              <div className="studio-dropdown" onMouseLeave={() => setShowPdfMenu(false)}>
                <button
                  type="button"
                  onClick={() => {
                    setShowPdfMenu(false);
                    triggerVectorPdfExport('landscape_16_9', dashboard.title);
                  }}
                >
                  <Monitor size={13} />
                  <div>
                    <div style={{ fontWeight: 600 }}>16:9 Slide Deck (Landscape)</div>
                    <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>Presentation format</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowPdfMenu(false);
                    triggerVectorPdfExport('portrait_letter', dashboard.title);
                  }}
                >
                  <FileText size={13} />
                  <div>
                    <div style={{ fontWeight: 600 }}>Portrait Report (Letter)</div>
                    <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>Document format</div>
                  </div>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      )}

      <DashboardCanvas
        title={dashboard.title}
        subtitle={dashboard.description}
        dateLabel={dateLabel}
        clientScope={
          enforcedClientScope ||
          (dashboard.accountScope?.length ? dashboard.accountScope.join(', ') : null)
        }
        theme={dashboard.theme}
        layoutMode={dashboard.layoutMode}
        pages={dashboard.pages}
        activePageId={activePageId}
        results={results}
        loading={querying}
        editable={false}
      />

      {isFullscreen && (
        <button
          type="button"
          className="fs-exit-fab no-print"
          onClick={() => void exitFullscreen()}
          title="Exit full screen (Esc)"
        >
          <Minimize2 size={13} /> Exit Full Screen
        </button>
      )}
    </div>
  );
};
