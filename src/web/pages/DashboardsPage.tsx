import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  FileDown,
  FileText,
  Filter,
  LayoutDashboard,
  Maximize2,
  Minimize2,
  Monitor,
  Palette,
  Plus,
  RefreshCw,
  Save,
  Share2,
  Trash2,
} from 'lucide-react';
import {
  DASHBOARD_TEMPLATES,
  type DashboardLayoutMode,
  type DashboardPage,
  type DashboardSummary,
  type DashboardTheme,
  type DashboardWidget,
  type WidgetQueryResult,
} from '../../shared/dashboards';
import { CONNECTOR_DEFINITIONS } from '../../shared/connectors';
import { DATE_PRESETS } from '../../shared/fields';
import type { ConnectionSummary, DatePreset } from '../../shared/types';
import { api, formatRelativeTime } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';
import { DashboardCanvas, triggerVectorPdfExport } from '../components/DashboardCanvas';
import { useFullscreen } from '../utils/useFullscreen';
import { ShareDashboardModal } from '../components/ShareDashboardModal';
import { ThemeStudioDrawer } from '../components/ThemeStudioDrawer';
import { WidgetEditorModal } from '../components/WidgetEditorModal';

interface Props {
  connections: ConnectionSummary[];
  onToast: (message: string, kind?: 'success' | 'error') => void;
}

function toggleInList(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

function formatScopeLabel(clientScope: string | null, accountScope: string[] | undefined): string | null {
  const accounts = accountScope || [];
  if (clientScope && accounts.length > 0) {
    return `${clientScope} · ${accounts.length === 1 ? accounts[0] : `${accounts.length} accounts`}`;
  }
  if (accounts.length > 0) {
    return accounts.length <= 2 ? accounts.join(', ') : `${accounts.slice(0, 2).join(', ')} +${accounts.length - 2} more`;
  }
  return clientScope;
}

function resolveStudioDashboardIdFromUrl(): string | null {
  const m = window.location.pathname.match(/^\/dashboards\/([^/]+)\/?$/i);
  return m ? decodeURIComponent(m[1]) : null;
}

export const DashboardsPage: React.FC<Props> = ({ connections, onToast }) => {
  const { isFullscreen, toggle: toggleFullscreen, exit: exitFullscreen } = useFullscreen();
  const [dashboards, setDashboards] = useState<DashboardSummary[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(() => resolveStudioDashboardIdFromUrl());
  const [loadingActive, setLoadingActive] = useState<boolean>(() => Boolean(resolveStudioDashboardIdFromUrl()));

  // Create modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newTemplateId, setNewTemplateId] = useState('executive_overview');
  const [newClientScope, setNewClientScope] = useState('');
  const [newAccountScope, setNewAccountScope] = useState<string[]>([]);
  const [newLayoutMode, setNewLayoutMode] = useState<DashboardLayoutMode>('landscape_16_9');
  const [creating, setCreating] = useState(false);

  // Clone modal state
  const [cloningDash, setCloningDash] = useState<DashboardSummary | null>(null);
  const [cloneTitle, setCloneTitle] = useState('');
  const [cloneClient, setCloneClient] = useState('');
  const [cloneAccounts, setCloneAccounts] = useState<string[]>([]);

  // Delete modal state
  const [deletingDash, setDeletingDash] = useState<DashboardSummary | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  // Studio Editor state
  const [draft, setDraft] = useState<DashboardSummary | null>(null);
  const [activePageId, setActivePageId] = useState<string>('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [datePreset, setDatePreset] = useState<string>('last_30d');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [results, setResults] = useState<Record<string, WidgetQueryResult>>({});
  const [querying, setQuerying] = useState(false);

  const [editingWidget, setEditingWidget] = useState<DashboardWidget | null | 'new'>(null);
  const [showThemeDrawer, setShowThemeDrawer] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showPdfMenu, setShowPdfMenu] = useState(false);
  const [showAccountPicker, setShowAccountPicker] = useState(false);
  const [accountSearch, setAccountSearch] = useState('');
  const accountPickerRef = useRef<HTMLDivElement | null>(null);
  const pdfMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showAccountPicker && !showPdfMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (showAccountPicker && accountPickerRef.current && target && !accountPickerRef.current.contains(target)) {
        setShowAccountPicker(false);
      }
      if (showPdfMenu && pdfMenuRef.current && target && !pdfMenuRef.current.contains(target)) {
        setShowPdfMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowAccountPicker(false);
        setShowPdfMenu(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showAccountPicker, showPdfMenu]);

  const [syncedAccounts, setSyncedAccounts] = useState<
    Array<{ source: import('../../shared/types').ConnectorId; accountId: string; accountName: string; clientName: string | null }>
  >([]);

  const availableClients = useMemo(
    () =>
      Array.from(
        new Set([
          ...connections.map((c) => c.clientName?.trim()),
          ...syncedAccounts.map((a) => a.clientName?.trim()),
        ].filter((v): v is string => Boolean(v)))
      ).sort((a, b) => a.localeCompare(b)),
    [connections, syncedAccounts]
  );

  const availableAccounts = useMemo(() => {
    const seen = new Map<
      string,
      {
        value: string;
        label: string;
        connectorId: import('../../shared/types').ConnectorId;
        platform: string;
        color: string;
        clientName: string | null;
      }
    >();
    // 1. Synced accounts from metrics_daily (exact match for SQL account_name / account_id)
    for (const a of syncedAccounts) {
      const value = (a.accountName || a.accountId || '').trim();
      if (!value || seen.has(value)) continue;
      const def = CONNECTOR_DEFINITIONS[a.source];
      seen.set(value, {
        value,
        label: value,
        connectorId: a.source,
        platform: def?.shortName || a.source,
        color: def?.color || '#666',
        clientName: a.clientName || null,
      });
    }
    // 2. Also include any newly connected accounts that haven't synced yet
    for (const c of connections) {
      const value = (c.accountName || c.accountId || '').trim();
      if (!value || seen.has(value)) continue;
      const def = CONNECTOR_DEFINITIONS[c.connectorId];
      seen.set(value, {
        value,
        label: value,
        connectorId: c.connectorId,
        platform: def?.shortName || c.connectorId,
        color: def?.color || '#666',
        clientName: c.clientName || null,
      });
    }
    return Array.from(seen.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [connections, syncedAccounts]);

  const loadDashboards = async () => {
    setLoadingList(true);
    try {
      const res = await api.listDashboards('studio_widgets');
      setDashboards(res.dashboards);
      setSyncedAccounts(res.availableAccounts || []);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load dashboards', 'error');
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    void loadDashboards();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openDashboard = (dash: DashboardSummary, updateUrl = true) => {
    const cloned: DashboardSummary = JSON.parse(JSON.stringify(dash));
    if (!Array.isArray(cloned.accountScope)) cloned.accountScope = [];
    setActiveId(dash.id);
    setDraft(cloned);
    setActivePageId(dash.pages[0]?.id || '');
    setDatePreset(dash.defaultDatePreset || 'last_30d');
    setShowAccountPicker(false);
    setAccountSearch('');
    setDirty(false);
    setLoadingActive(false);
    if (updateUrl) {
      const targetPath = `/dashboards/${encodeURIComponent(dash.id)}`;
      if (window.location.pathname !== targetPath) {
        window.history.pushState({}, '', targetPath);
      }
    }
  };

  const closeDashboard = (updateUrl = true) => {
    setActiveId(null);
    setDraft(null);
    setLoadingActive(false);
    if (updateUrl && window.location.pathname !== '/dashboards') {
      window.history.pushState({}, '', '/dashboards');
    }
  };

  // Hydrate dashboard directly if the page was refreshed on /dashboards/:id
  useEffect(() => {
    if (!activeId) {
      setLoadingActive(false);
      return;
    }
    if (draft && draft.id === activeId) {
      setLoadingActive(false);
      return;
    }
    let cancelled = false;
    setLoadingActive(true);
    void api
      .getDashboard(activeId)
      .then((res) => {
        if (cancelled) return;
        openDashboard(res.dashboard, false);
      })
      .catch(() => {
        if (cancelled) return;
        setActiveId(null);
        setDraft(null);
        setLoadingActive(false);
        if (window.location.pathname !== '/dashboards') {
          window.history.replaceState({}, '', '/dashboards');
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  useEffect(() => {
    const onPopState = () => {
      const urlId = resolveStudioDashboardIdFromUrl();
      if (!urlId) {
        setActiveId(null);
        setDraft(null);
        setLoadingActive(false);
      } else if (urlId !== activeId) {
        setActiveId(urlId);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [activeId]);

  const runQueries = async (targetDraft = draft, targetPreset = datePreset, from = customFrom, to = customTo) => {
    if (!targetDraft) return;
    if (targetPreset === 'custom' && (!from || !to || from > to)) return;
    setQuerying(true);
    try {
      const res = await api.queryDashboardWidgets(targetDraft.id, {
        pages: targetDraft.pages,
        datePreset: targetPreset === 'custom' ? 'last_30d' : targetPreset,
        dateFrom: targetPreset === 'custom' ? from : undefined,
        dateTo: targetPreset === 'custom' ? to : undefined,
        clientFilter: targetDraft.clientScope,
        accountFilter: targetDraft.accountScope || [],
      });
      setResults(res.results);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load widget data', 'error');
    } finally {
      setQuerying(false);
    }
  };

  const draftAccountKey = (draft?.accountScope || []).join('\u0000');

  useEffect(() => {
    if (draft) {
      void runQueries(draft, datePreset, customFrom, customTo);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, datePreset, customFrom, customTo, draft?.clientScope, draftAccountKey, draft?.pages]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const template = DASHBOARD_TEMPLATES.find((t) => t.id === newTemplateId) || DASHBOARD_TEMPLATES[0];
      const title =
        newTitle.trim() ||
        (newAccountScope.length === 1
          ? `${newAccountScope[0]}: ${template.name}`
          : newClientScope
          ? `${newClientScope}: ${template.name}`
          : template.name);
      const res = await api.createDashboard({
        title,
        templateId: newTemplateId,
        clientScope: newClientScope || null,
        accountScope: newAccountScope,
        layoutMode: newLayoutMode,
      });
      setShowCreateModal(false);
      setNewTitle('');
      setNewClientScope('');
      setNewAccountScope([]);
      await loadDashboards();
      openDashboard(res.dashboard);
      onToast(`Created "${res.dashboard.title}"`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create dashboard', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleCloneSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cloningDash) return;
    try {
      const res = await api.cloneDashboard(cloningDash.id, {
        title: cloneTitle.trim() || undefined,
        clientScope: cloneClient || null,
        accountScope: cloneAccounts,
      });
      setCloningDash(null);
      setCloneAccounts([]);
      await loadDashboards();
      openDashboard(res.dashboard);
      onToast(`Cloned "${res.dashboard.title}"`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Clone failed', 'error');
    }
  };

  const confirmDelete = async () => {
    if (!deletingDash) return;
    setDeletingBusy(true);
    try {
      await api.deleteDashboard(deletingDash.id);
      if (activeId === deletingDash.id) {
        closeDashboard(true);
      }
      setDeletingDash(null);
      await loadDashboards();
      onToast('Dashboard deleted.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setDeletingBusy(false);
    }
  };

  const handleSaveDraft = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const res = await api.updateDashboard(draft.id, {
        title: draft.title,
        description: draft.description,
        clientScope: draft.clientScope,
        accountScope: draft.accountScope || [],
        defaultDatePreset: draft.defaultDatePreset,
        layoutMode: draft.layoutMode,
        theme: draft.theme,
        pages: draft.pages,
      });
      setDraft(res.dashboard);
      setDirty(false);
      await loadDashboards();
      onToast('Dashboard saved!', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  const updateDraft = (updater: (prev: DashboardSummary) => DashboardSummary) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return updater(prev);
    });
    setDirty(true);
  };

  const updateActivePageWidgets = (fn: (widgets: DashboardWidget[]) => DashboardWidget[]) => {
    updateDraft((prev) => ({
      ...prev,
      pages: prev.pages.map((p) => (p.id === activePageId ? { ...p, widgets: fn(p.widgets) } : p)),
    }));
  };

  const handleSaveWidget = (widget: DashboardWidget) => {
    updateActivePageWidgets((widgets) => {
      const exists = widgets.some((w) => w.id === widget.id);
      return exists ? widgets.map((w) => (w.id === widget.id ? widget : w)) : [...widgets, widget];
    });
    setEditingWidget(null);
  };

  const handleDuplicateWidget = (widget: DashboardWidget) => {
    const copy: DashboardWidget = {
      ...JSON.parse(JSON.stringify(widget)),
      id: `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      title: `${widget.title} (Copy)`,
    };
    updateActivePageWidgets((widgets) => {
      const idx = widgets.findIndex((w) => w.id === widget.id);
      const next = [...widgets];
      next.splice(idx + 1, 0, copy);
      return next;
    });
  };

  const handleReorderWidget = (fromId: string, toId: string) => {
    updateActivePageWidgets((widgets) => {
      const fromIdx = widgets.findIndex((w) => w.id === fromId);
      const toIdx = widgets.findIndex((w) => w.id === toId);
      if (fromIdx === -1 || toIdx === -1) return widgets;
      const next = [...widgets];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  };

  const handleAddPage = () => {
    if (!draft) return;
    const nextNum = draft.pages.length + 1;
    const newPage: DashboardPage = {
      id: `page_${Date.now().toString(36)}`,
      title: `Page ${nextNum}`,
      subtitle: '',
      widgets: [],
    };
    updateDraft((prev) => ({ ...prev, pages: [...prev.pages, newPage] }));
    setActivePageId(newPage.id);
  };

  const handleDeletePage = (pageId: string) => {
    if (!draft || draft.pages.length <= 1) return;
    const remaining = draft.pages.filter((p) => p.id !== pageId);
    updateDraft((prev) => ({ ...prev, pages: remaining }));
    if (activePageId === pageId) {
      setActivePageId(remaining[0].id);
    }
  };

  const dateLabel =
    datePreset === 'custom' && customFrom && customTo
      ? `${customFrom} → ${customTo}`
      : DATE_PRESETS.find((p) => p.id === datePreset)?.label || datePreset;

  if (activeId && !draft && loadingActive) {
    return (
      <div className="page-stack" style={{ alignItems: 'center', justifyContent: 'center', minHeight: 360 }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, color: 'var(--ink-secondary)', fontSize: 13.5 }}>
          <RefreshCw size={18} className="spin" />
          <span>Loading dashboard…</span>
        </div>
      </div>
    );
  }

  // ===========================================================================
  // STUDIO EDITOR VIEW
  // ===========================================================================
  if (draft) {
    return (
      <div className={`studio-editor-wrap${isFullscreen ? ' is-fullscreen' : ''}`}>
        {/* Redesigned Two-Tier Studio Command Bar (Hidden on Print & Full Screen) */}
        <header
          className={`studio-command-bar no-print ${
            draft.layoutMode === 'portrait_letter' ? 'mode-portrait' : 'mode-landscape'
          }`}
          style={isFullscreen ? { display: 'none' } : undefined}
        >
          {/* Tier 1: Document Identity & Publishing Actions */}
          <div className="studio-cmd-top">
            <div className="studio-cmd-identity">
              <button
                type="button"
                className="studio-back-btn"
                onClick={() => closeDashboard(true)}
                title="Back to All Dashboards"
              >
                <ArrowLeft size={14} />
                <span>Dashboards</span>
              </button>
              <span className="studio-breadcrumb-sep" aria-hidden="true">/</span>
              <input
                className="studio-title-input"
                value={draft.title}
                onChange={(e) => updateDraft((p) => ({ ...p, title: e.target.value }))}
                aria-label="Dashboard title"
                placeholder="Untitled Dashboard"
              />
              <span className={`studio-save-pill ${dirty ? 'dirty' : 'clean'}`}>
                <span className="studio-save-dot" />
                {saving ? 'Saving…' : dirty ? 'Unsaved' : 'Saved'}
              </span>
            </div>

            <div className="studio-cmd-publish">
              <a
                href={`/d/${draft.slug}`}
                target="_blank"
                rel="noreferrer"
                className="studio-subtle-btn"
                title="Open white-label client view in a new tab"
              >
                <ExternalLink size={13} />
                <span>Preview</span>
              </a>

              <button
                type="button"
                className="studio-subtle-btn"
                onClick={toggleFullscreen}
                title="View report full screen (Esc to exit)"
              >
                <Maximize2 size={13} />
                <span>Full Screen</span>
              </button>

              <button
                type="button"
                className="studio-subtle-btn"
                onClick={() => setShowShareModal(true)}
              >
                <Share2 size={13} />
                <span>Share</span>
                {draft.shareCount > 0 && <span className="studio-mini-count">{draft.shareCount}</span>}
              </button>

              {/* Dual-Mode PDF Export Dropdown */}
              <div ref={pdfMenuRef} style={{ position: 'relative' }}>
                <button
                  type="button"
                  className="studio-subtle-btn"
                  onClick={() => setShowPdfMenu((v) => !v)}
                >
                  <FileDown size={13} />
                  <span>Export PDF</span>
                  <ChevronDown size={12} style={{ opacity: 0.65 }} />
                </button>
                {showPdfMenu && (
                  <div className="studio-dropdown">
                    <button
                      type="button"
                      onClick={() => {
                        setShowPdfMenu(false);
                        triggerVectorPdfExport('landscape_16_9', draft.title);
                      }}
                    >
                      <Monitor size={13} />
                      <div>
                        <div style={{ fontWeight: 600 }}>16:9 Slide Deck (Landscape)</div>
                        <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>One dashboard page per slide</div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowPdfMenu(false);
                        triggerVectorPdfExport('portrait_letter', draft.title);
                      }}
                    >
                      <FileText size={13} />
                      <div>
                        <div style={{ fontWeight: 600 }}>Portrait Report (Letter)</div>
                        <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>Executive document layout</div>
                      </div>
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                className={`studio-save-btn ${dirty ? 'has-changes' : 'is-saved'}`}
                disabled={saving || !dirty}
                onClick={() => void handleSaveDraft()}
              >
                {dirty ? <Save size={13} /> : <Check size={13} />}
                <span>{saving ? 'Saving…' : dirty ? 'Save Changes' : 'Saved'}</span>
              </button>
            </div>
          </div>

          {/* Tier 2: Page Tabs + Unified Data Context Strip + Builder Controls */}
          <div className="studio-cmd-bottom">
            <div className="studio-cmd-tabs">
              {draft.pages.map((page) => {
                const isActive = page.id === activePageId;
                return (
                  <div
                    key={page.id}
                    className={`studio-page-tab ${isActive ? 'active' : ''}`}
                    onClick={() => setActivePageId(page.id)}
                  >
                    {isActive ? (
                      <input
                        value={page.title}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraft((p) => ({
                            ...p,
                            pages: p.pages.map((pg) => (pg.id === page.id ? { ...pg, title: val } : pg)),
                          }));
                        }}
                        style={{
                          border: 'none',
                          background: 'transparent',
                          font: 'inherit',
                          fontWeight: 700,
                          color: 'inherit',
                          width: Math.max(64, Math.min(200, page.title.length * 7.8)),
                          outline: 'none',
                        }}
                        onClick={(e) => e.stopPropagation()}
                        title="Click to rename page"
                      />
                    ) : (
                      <span>{page.title}</span>
                    )}
                    {draft.pages.length > 1 && (
                      <button
                        type="button"
                        className="studio-tab-x"
                        title="Remove page"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeletePage(page.id);
                        }}
                      >
                        ×
                      </button>
                    )}
                  </div>
                );
              })}
              <button type="button" className="studio-add-page-btn" onClick={handleAddPage} title="Add a new report page">
                <Plus size={12} />
                <span>Page</span>
              </button>
            </div>

            <div className="studio-cmd-controls">
              {/* Unified Data Scope Strip: Accounts + Client + Date Range + Refresh */}
              <div className="studio-data-bar">
                {availableAccounts.length > 0 && (
                  <div ref={accountPickerRef} style={{ position: 'relative' }}>
                    {(() => {
                      const activeScope = draft.accountScope || [];
                      const singleAcc =
                        activeScope.length === 1
                          ? availableAccounts.find((a) => a.value === activeScope[0])
                          : null;
                      return (
                        <button
                          type="button"
                          className={`studio-data-segment ${activeScope.length > 0 ? 'has-filter' : ''}`}
                          onClick={() => setShowAccountPicker((v) => !v)}
                          title="Choose which connected account(s) power this dashboard"
                        >
                          {singleAcc ? (
                            <span className="studio-platform-dot" style={{ background: singleAcc.color }} />
                          ) : (
                            <Filter size={12} style={{ opacity: 0.65 }} />
                          )}
                          <span className="studio-data-label">
                            {activeScope.length === 0
                              ? 'All Accounts'
                              : activeScope.length === 1
                              ? activeScope[0]
                              : `${activeScope.length} Accounts`}
                          </span>
                          <ChevronDown size={12} style={{ opacity: 0.55 }} />
                        </button>
                      );
                    })()}
                    {showAccountPicker && (
                      <div className="studio-dropdown studio-account-dropdown">
                        <div className="flex-between" style={{ gap: 6 }}>
                          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink)' }}>
                            Dashboard Accounts ({(draft.accountScope || []).length || 'All'})
                          </span>
                          {(draft.accountScope || []).length > 0 && (
                            <button
                              type="button"
                              style={{
                                width: 'auto',
                                padding: '2px 7px',
                                fontSize: 11.5,
                                color: 'var(--coral)',
                                fontWeight: 600,
                              }}
                              onClick={() => updateDraft((p) => ({ ...p, accountScope: [] }))}
                            >
                              Show All
                            </button>
                          )}
                        </div>
                        {availableAccounts.length > 5 && (
                          <input
                            className="input"
                            style={{ padding: '5px 8px', fontSize: 12 }}
                            placeholder="Filter accounts…"
                            value={accountSearch}
                            onChange={(e) => setAccountSearch(e.target.value)}
                          />
                        )}
                        <div className="studio-account-list" style={{ maxHeight: 240 }}>
                          {availableAccounts
                            .filter((acc) =>
                              !accountSearch.trim()
                                ? true
                                : `${acc.label} ${acc.platform}`.toLowerCase().includes(accountSearch.trim().toLowerCase())
                            )
                            .map((acc) => {
                              const selected = (draft.accountScope || []).includes(acc.value);
                              return (
                                <label
                                  key={acc.value}
                                  className={`studio-account-option ${selected ? 'selected' : ''}`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={selected}
                                    onChange={() =>
                                      updateDraft((p) => ({
                                        ...p,
                                        accountScope: toggleInList(p.accountScope || [], acc.value),
                                      }))
                                    }
                                  />
                                  <span className="studio-platform-dot" style={{ background: acc.color }} />
                                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {acc.label}
                                  </span>
                                  <span className="studio-platform-tag">{acc.platform}</span>
                                </label>
                              );
                            })}
                        </div>
                        <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                          Changes apply live. Click Save to persist.
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {availableClients.length > 0 && (
                  <>
                    <span className="studio-data-divider" />
                    <select
                      className="studio-data-select"
                      value={draft.clientScope || ''}
                      onChange={(e) => updateDraft((p) => ({ ...p, clientScope: e.target.value || null }))}
                      title="Lock dashboard to a specific Client Tag"
                    >
                      <option value="">All Clients</option>
                      {availableClients.map((cl) => (
                        <option key={cl} value={cl}>
                          {cl}
                        </option>
                      ))}
                    </select>
                  </>
                )}

                {availableAccounts.length > 0 && <span className="studio-data-divider" />}

                <label className="studio-data-date-wrap" title="Report date range">
                  <Calendar size={12} style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />
                  <select
                    className="studio-data-select"
                    value={datePreset}
                    onChange={(e) => {
                      const v = e.target.value;
                      setDatePreset(v);
                      if (v !== 'custom') {
                        updateDraft((p) => ({ ...p, defaultDatePreset: v as DatePreset }));
                      }
                    }}
                  >
                    {DATE_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                    <option value="custom">Custom range…</option>
                  </select>
                </label>

                <span className="studio-data-divider" />

                <button
                  type="button"
                  className="studio-data-icon-btn"
                  disabled={querying}
                  onClick={() => void runQueries()}
                  title="Refresh live data"
                >
                  <RefreshCw size={12} className={querying ? 'spin' : ''} />
                </button>
              </div>

              {datePreset === 'custom' && (
                <div className="date-range-inputs" style={{ padding: '3px 8px' }}>
                  <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
                  <span>→</span>
                  <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
                </div>
              )}

              {/* Builder Tools: Theme + Add Widget */}
              <div className="studio-builder-actions">
                <button
                  type="button"
                  className="studio-subtle-btn"
                  onClick={() => setShowThemeDrawer(true)}
                  title="Customize theme, colors, fonts & page format"
                >
                  <Palette size={13} />
                  <span>Theme</span>
                </button>
                <button
                  type="button"
                  className="studio-add-widget-btn"
                  onClick={() => setEditingWidget('new')}
                >
                  <Plus size={13} />
                  <span>Add Widget</span>
                </button>
              </div>
            </div>
          </div>
        </header>

        {/* Live Themeable Canvas + Multi-Page Print Layout */}
        <DashboardCanvas
          title={draft.title}
          subtitle={draft.description}
          dateLabel={dateLabel}
          clientScope={formatScopeLabel(draft.clientScope, draft.accountScope)}
          theme={draft.theme}
          layoutMode={draft.layoutMode}
          pages={draft.pages}
          activePageId={activePageId}
          results={results}
          loading={querying}
          editable={!isFullscreen}
          onUpdateTitle={(nextTitle) => {
            setDraft((prev) => (prev ? { ...prev, title: nextTitle } : prev));
            setDirty(true);
          }}
          onUpdateEyebrow={(nextEyebrow) => {
            setDraft((prev) =>
              prev ? { ...prev, theme: { ...prev.theme, headerEyebrow: nextEyebrow } } : prev
            );
            setDirty(true);
          }}
          onUpdatePageHeader={(pageId, patch) => {
            setDraft((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                pages: prev.pages.map((p) => (p.id === pageId ? { ...p, ...patch } : p)),
              };
            });
            setDirty(true);
          }}
          onEditWidget={(w) => setEditingWidget(w)}
          onDuplicateWidget={handleDuplicateWidget}
          onDeleteWidget={(id) => updateActivePageWidgets((ws) => ws.filter((w) => w.id !== id))}
          onResizeWidget={(id, colSpan) =>
            updateActivePageWidgets((ws) => ws.map((w) => (w.id === id ? { ...w, colSpan } : w)))
          }
          onReorderWidget={handleReorderWidget}
          onAddWidget={() => setEditingWidget('new')}
        />

        {editingWidget && (
          <WidgetEditorModal
            initialWidget={editingWidget === 'new' ? null : editingWidget}
            availableClients={availableClients}
            availableAccounts={availableAccounts}
            dashboardAccountScope={draft.accountScope || []}
            connections={connections}
            onClose={() => setEditingWidget(null)}
            onSave={handleSaveWidget}
          />
        )}

        {showThemeDrawer && (
          <ThemeStudioDrawer
            theme={draft.theme}
            layoutMode={draft.layoutMode}
            onChangeTheme={(nextTheme: DashboardTheme) => updateDraft((p) => ({ ...p, theme: nextTheme }))}
            onChangeLayoutMode={(nextMode) => updateDraft((p) => ({ ...p, layoutMode: nextMode }))}
            onClose={() => setShowThemeDrawer(false)}
          />
        )}

        {showShareModal && (
          <ShareDashboardModal
            dashboard={draft}
            availableClients={availableClients}
            onDashboardUpdated={(next) => {
              setDraft((prev) =>
                prev
                  ? {
                      ...prev,
                      isPublicLink: next.isPublicLink,
                      hasPasscode: next.hasPasscode,
                      shareCount: next.shareCount,
                    }
                  : next
              );
              void loadDashboards();
            }}
            onClose={() => setShowShareModal(false)}
            onToast={onToast}
          />
        )}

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
  }

  // ===========================================================================
  // DASHBOARD GALLERY VIEW
  // ===========================================================================
  return (
    <>
      <section className="panel">
        <div className="panel-header" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 className="panel-title">UNO Data Studio: Custom Client Dashboards</h2>
          </div>
          <button type="button" id="btn-new-dashboard" className="btn btn-primary btn-sm" onClick={() => setShowCreateModal(true)}>
            <Plus size={14} /> New Dashboard
          </button>
        </div>

        <div className="panel-body">
          {loadingList ? (
            <div style={{ padding: 24, color: 'var(--ink-muted)', fontSize: 13 }}>Loading dashboards…</div>
          ) : dashboards.length > 0 ? (
            <div className="connector-grid">
              {dashboards.map((d) => (
                <article
                  key={d.id}
                  className="connector-card"
                  style={{ gap: 12, cursor: 'pointer' }}
                  onClick={() => openDashboard(d)}
                >
                  {/* Mini Theme Swatch Preview Strip */}
                  <div
                    style={{
                      height: 54,
                      borderRadius: 9,
                      background: d.theme.pageBg,
                      border: `1px solid ${d.theme.borderColor}`,
                      padding: 10,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                      <span style={{ width: 22, height: 22, borderRadius: 6, background: d.theme.accentPrimary }} />
                      <span style={{ width: 22, height: 22, borderRadius: 6, background: d.theme.accentSecondary }} />
                      <span
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: 6,
                          background: d.theme.cardBg,
                          border: `1px solid ${d.theme.borderColor}`,
                        }}
                      />
                    </div>
                    <span
                      className="mono"
                      style={{
                        fontSize: 10.5,
                        fontWeight: 700,
                        color: d.theme.textPrimary,
                        background: d.theme.cardBg,
                        padding: '3px 7px',
                        borderRadius: 6,
                        border: `1px solid ${d.theme.borderColor}`,
                      }}
                    >
                      {d.layoutMode === 'portrait_letter' ? 'Portrait' : '16:9 Deck'}
                    </span>
                  </div>

                  <div>
                    <div className="flex-between" style={{ gap: 8 }}>
                      <h3 className="connector-name" style={{ fontSize: 15 }}>
                        {d.title}
                      </h3>
                    </div>
                    <div className="flex-row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                      {d.clientScope && <span className="client-pill">{d.clientScope}</span>}
                      {(d.accountScope || []).slice(0, 2).map((acc) => (
                        <span key={acc} className="client-pill">
                          {acc}
                        </span>
                      ))}
                      {(d.accountScope || []).length > 2 && (
                        <span className="badge badge-neutral" style={{ fontSize: 11 }}>
                          +{(d.accountScope || []).length - 2} accounts
                        </span>
                      )}
                      <span className="badge badge-neutral" style={{ fontSize: 11 }}>
                        {d.pages.length} {d.pages.length === 1 ? 'page' : 'pages'} ·{' '}
                        {d.pages.reduce((s, p) => s + p.widgets.length, 0)} widgets
                      </span>
                      {d.isPublicLink ? (
                        <span className="badge badge-ok" style={{ fontSize: 11 }}>
                          Link Shared
                        </span>
                      ) : d.shareCount > 0 ? (
                        <span className="badge badge-ok" style={{ fontSize: 11 }}>
                          {d.shareCount} invited
                        </span>
                      ) : null}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 6 }}>
                      {d.totalViews > 0 ? `${d.totalViews} client views · ` : ''}
                      Updated {formatRelativeTime(d.updatedAt)}
                    </div>
                  </div>

                  <div
                    className="connector-actions"
                    style={{ gap: 6 }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button type="button" className="btn btn-primary btn-sm" style={{ flex: 1 }} onClick={() => openDashboard(d)}>
                      Open Studio
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      title="Clone as a template for another account or client"
                      onClick={() => {
                        setCloningDash(d);
                        setCloneTitle(`${d.title} (Copy)`);
                        setCloneClient(d.clientScope || '');
                        setCloneAccounts(d.accountScope || []);
                      }}
                    >
                      <Copy size={13} />
                    </button>
                    <a
                      href={`/d/${d.slug}`}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-secondary btn-sm"
                      title="Open white-label client view"
                    >
                      <ExternalLink size={13} />
                    </a>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      title="Delete dashboard"
                      onClick={() => setDeletingDash(d)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty-state" style={{ padding: '42px 20px' }}>
              <LayoutDashboard size={32} style={{ color: 'var(--coral)', marginBottom: 8 }} />
              <h3>Create your first custom client dashboard</h3>
              <p style={{ maxWidth: 480, margin: '6px auto 16px' }}>
                Start from an agency template, customize your colors &amp; client logo, share securely to any email address,
                and export crisp 16:9 slide deck or portrait PDF reports.
              </p>
              <button type="button" className="btn btn-primary" onClick={() => setShowCreateModal(true)}>
                <Plus size={15} /> Create First Dashboard
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Starter Templates Quick Strip */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Quick-Start Templates</h2>
            <p className="panel-desc">Launch a ready-made multi-page report in one click and customize anything.</p>
          </div>
        </div>
        <div className="panel-body">
          <div className="grid-4">
            {DASHBOARD_TEMPLATES.map((tpl) => (
              <article key={tpl.id} className="connector-card" style={{ gap: 8 }}>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{tpl.name}</div>
                <p className="connector-desc">{tpl.description}</p>
                <div className="connector-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ width: '100%' }}
                    onClick={() => {
                      setNewTemplateId(tpl.id);
                      setNewLayoutMode(tpl.layoutMode);
                      setNewTitle(tpl.name);
                      setShowCreateModal(true);
                    }}
                  >
                    <Plus size={13} /> Use Template
                  </button>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Create Dashboard Modal */}
      {showCreateModal && (
        <div className="modal-backdrop" onClick={() => setShowCreateModal(false)}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="modal-header">
              <h2>New Custom Dashboard</h2>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowCreateModal(false)}>
                ×
              </button>
            </div>
            <form id="create-dash-form" onSubmit={handleCreate} className="modal-body" style={{ gap: 14 }}>
              <div className="field-group">
                <label className="field-label" htmlFor="dashboardspage-field-1">Dashboard Title *</label>
                <input id="dashboardspage-field-1"
                  className="input"
                  placeholder="e.g. Keck Medicine USC: Monthly Performance"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  required
                />
              </div>

              <div className="grid-form-2">
                <div className="field-group">
                  <label className="field-label" htmlFor="dashboardspage-field-2">Starter Template</label>
                  <select id="dashboardspage-field-2"
                    className="select"
                    value={newTemplateId}
                    onChange={(e) => {
                      setNewTemplateId(e.target.value);
                      const found = DASHBOARD_TEMPLATES.find((t) => t.id === e.target.value);
                      if (found) setNewLayoutMode(found.layoutMode);
                    }}
                  >
                    {DASHBOARD_TEMPLATES.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="dashboardspage-field-3">Default PDF / Canvas Format</label>
                  <select id="dashboardspage-field-3"
                    className="select"
                    value={newLayoutMode}
                    onChange={(e) => setNewLayoutMode(e.target.value as DashboardLayoutMode)}
                  >
                    <option value="landscape_16_9">16:9 Slide Deck (Landscape)</option>
                    <option value="portrait_letter">Portrait Report (Letter)</option>
                  </select>
                </div>
              </div>

              {availableAccounts.length > 0 && (
                <div className="field-group">
                  <div className="flex-between" style={{ gap: 8 }}>
                    <label className="field-label" style={{ margin: 0 }}>
                      Accounts to Include ({newAccountScope.length === 0 ? 'All Connected Accounts' : `${newAccountScope.length} selected`})
                    </label>
                    {newAccountScope.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '2px 7px', fontSize: 11.5 }}
                        onClick={() => setNewAccountScope([])}
                      >
                        Clear (All Accounts)
                      </button>
                    )}
                  </div>
                  <div className="studio-account-list">
                    {availableAccounts.map((acc) => {
                      const checked = newAccountScope.includes(acc.value);
                      return (
                        <label key={acc.value} className={`studio-account-option ${checked ? 'selected' : ''}`}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => setNewAccountScope((prev) => toggleInList(prev, acc.value))}
                          />
                          <span className="studio-platform-dot" style={{ background: acc.color }} />
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {acc.label}
                          </span>
                          <span className="studio-platform-tag">{acc.platform}</span>
                        </label>
                      );
                    })}
                  </div>
                  <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                    Pick one or more connected accounts to isolate this dashboard, or leave unchecked to blend all accounts.
                  </span>
                </div>
              )}

              {availableClients.length > 0 && (
                <div className="field-group">
                  <label className="field-label" htmlFor="dashboardspage-field-4">Client Tag Scope (Optional)</label>
                  <select id="dashboardspage-field-4" className="select" value={newClientScope} onChange={(e) => setNewClientScope(e.target.value)}>
                    <option value="">All Client Tags</option>
                    {availableClients.map((cl) => (
                      <option key={cl} value={cl}>
                        Lock to: {cl}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </form>
            <div className="modal-footer">
              <button type="button" className="btn btn-ghost" onClick={() => setShowCreateModal(false)}>
                Cancel
              </button>
              <button type="submit" form="create-dash-form" className="btn btn-primary" disabled={creating}>
                {creating ? 'Creating…' : 'Create & Open Studio'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clone for Client / Account Modal */}
      {cloningDash && (
        <div className="modal-backdrop" onClick={() => setCloningDash(null)}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="modal-header">
              <h2>Clone Dashboard for Another Account</h2>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCloningDash(null)}>
                ×
              </button>
            </div>
            <form id="clone-dash-form" onSubmit={handleCloneSubmit} className="modal-body" style={{ gap: 12 }}>
              <div className="field-group">
                <label className="field-label" htmlFor="dashboardspage-field-5">New Dashboard Title</label>
                <input id="dashboardspage-field-5" className="input" value={cloneTitle} onChange={(e) => setCloneTitle(e.target.value)} required />
              </div>

              {availableAccounts.length > 0 && (
                <div className="field-group">
                  <div className="flex-between" style={{ gap: 8 }}>
                    <label className="field-label" style={{ margin: 0 }}>
                      Accounts to Include ({cloneAccounts.length === 0 ? 'All Connected Accounts' : `${cloneAccounts.length} selected`})
                    </label>
                    {cloneAccounts.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '2px 7px', fontSize: 11.5 }}
                        onClick={() => setCloneAccounts([])}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <div className="studio-account-list">
                    {availableAccounts.map((acc) => {
                      const checked = cloneAccounts.includes(acc.value);
                      return (
                        <label key={acc.value} className={`studio-account-option ${checked ? 'selected' : ''}`}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => setCloneAccounts((prev) => toggleInList(prev, acc.value))}
                          />
                          <span className="studio-platform-dot" style={{ background: acc.color }} />
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {acc.label}
                          </span>
                          <span className="studio-platform-tag">{acc.platform}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {availableClients.length > 0 && (
                <div className="field-group">
                  <label className="field-label" htmlFor="dashboardspage-field-6">Lock Clone to Client Tag (Optional)</label>
                  <select id="dashboardspage-field-6"
                    className="select"
                    value={cloneClient}
                    onChange={(e) => {
                      const cl = e.target.value;
                      setCloneClient(cl);
                      if (cl) setCloneTitle(`${cl}: ${cloningDash.title}`);
                    }}
                  >
                    <option value="">All Client Tags</option>
                    {availableClients.map((cl) => (
                      <option key={cl} value={cl}>
                        {cl}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </form>
            <div className="modal-footer">
              <button type="button" className="btn btn-ghost" onClick={() => setCloningDash(null)}>
                Cancel
              </button>
              <button type="submit" form="clone-dash-form" className="btn btn-primary">
                Clone Dashboard
              </button>
            </div>
          </div>
        </div>
      )}

      {deletingDash && (
        <ConfirmModal
          title="Delete Dashboard?"
          description={`Permanently delete "${deletingDash.title}" and revoke all shared client links and email invites for it?`}
          confirmLabel="Delete Dashboard"
          busy={deletingBusy}
          onConfirm={confirmDelete}
          onCancel={() => setDeletingDash(null)}
        />
      )}
    </>
  );
};
