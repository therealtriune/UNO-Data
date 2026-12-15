import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Copy,
  ExternalLink,
  FileDown,
  FileText,
  LayoutDashboard,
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
import { DATE_PRESETS } from '../../shared/fields';
import type { ConnectionSummary, DatePreset } from '../../shared/types';
import { api, formatRelativeTime } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';
import { DashboardCanvas, triggerVectorPdfExport } from '../components/DashboardCanvas';
import { ShareDashboardModal } from '../components/ShareDashboardModal';
import { ThemeStudioDrawer } from '../components/ThemeStudioDrawer';
import { WidgetEditorModal } from '../components/WidgetEditorModal';

interface Props {
  connections: ConnectionSummary[];
  onToast: (message: string, kind?: 'success' | 'error') => void;
}

export const DashboardsPage: React.FC<Props> = ({ connections, onToast }) => {
  const [dashboards, setDashboards] = useState<DashboardSummary[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);

  // Create modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newTemplateId, setNewTemplateId] = useState('executive_overview');
  const [newClientScope, setNewClientScope] = useState('');
  const [newLayoutMode, setNewLayoutMode] = useState<DashboardLayoutMode>('landscape_16_9');
  const [creating, setCreating] = useState(false);

  // Clone modal state
  const [cloningDash, setCloningDash] = useState<DashboardSummary | null>(null);
  const [cloneTitle, setCloneTitle] = useState('');
  const [cloneClient, setCloneClient] = useState('');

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

  const availableClients = useMemo(
    () =>
      Array.from(new Set(connections.map((c) => c.clientName?.trim()).filter((v): v is string => Boolean(v)))).sort(
        (a, b) => a.localeCompare(b)
      ),
    [connections]
  );

  const loadDashboards = async () => {
    setLoadingList(true);
    try {
      const res = await api.listDashboards();
      setDashboards(res.dashboards);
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

  const openDashboard = (dash: DashboardSummary) => {
    setActiveId(dash.id);
    setDraft(JSON.parse(JSON.stringify(dash)));
    setActivePageId(dash.pages[0]?.id || '');
    setDatePreset(dash.defaultDatePreset || 'last_30d');
    setDirty(false);
  };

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
      });
      setResults(res.results);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load widget data', 'error');
    } finally {
      setQuerying(false);
    }
  };

  useEffect(() => {
    if (draft) {
      void runQueries(draft, datePreset, customFrom, customTo);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, datePreset, customFrom, customTo, draft?.clientScope, draft?.pages]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const template = DASHBOARD_TEMPLATES.find((t) => t.id === newTemplateId) || DASHBOARD_TEMPLATES[0];
      const title =
        newTitle.trim() || (newClientScope ? `${newClientScope} — ${template.name}` : template.name);
      const res = await api.createDashboard({
        title,
        templateId: newTemplateId,
        clientScope: newClientScope || null,
        layoutMode: newLayoutMode,
      });
      setShowCreateModal(false);
      setNewTitle('');
      setNewClientScope('');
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
      });
      setCloningDash(null);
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
        setActiveId(null);
        setDraft(null);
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

  // ===========================================================================
  // STUDIO EDITOR VIEW
  // ===========================================================================
  if (draft) {
    return (
      <div className="studio-editor-wrap">
        {/* Top Studio Toolbar (Hidden on Print) */}
        <section className="panel no-print">
          <div className="panel-body" style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="flex-between" style={{ flexWrap: 'wrap', gap: 10 }}>
              <div className="flex-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setActiveId(null);
                    setDraft(null);
                  }}
                >
                  <ArrowLeft size={14} /> All Dashboards
                </button>
                <input
                  className="input"
                  style={{ fontWeight: 700, fontSize: 14, width: 260, padding: '6px 10px' }}
                  value={draft.title}
                  onChange={(e) => updateDraft((p) => ({ ...p, title: e.target.value }))}
                  aria-label="Dashboard title"
                />
                {availableClients.length > 0 && (
                  <select
                    className="select select-inline"
                    value={draft.clientScope || ''}
                    onChange={(e) => updateDraft((p) => ({ ...p, clientScope: e.target.value || null }))}
                    title="Lock dashboard to a specific Client Tag"
                  >
                    <option value="">All Clients (Blended)</option>
                    {availableClients.map((cl) => (
                      <option key={cl} value={cl}>
                        Client: {cl}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="flex-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setEditingWidget('new')}
                >
                  <Plus size={14} /> Add Widget
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setShowThemeDrawer(true)}
                >
                  <Palette size={14} /> Theme &amp; Layout
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setShowShareModal(true)}
                >
                  <Share2 size={14} /> Share {draft.shareCount > 0 ? `(${draft.shareCount})` : ''}
                </button>

                {/* Dual-Mode PDF Export Dropdown */}
                <div style={{ position: 'relative' }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setShowPdfMenu((v) => !v)}
                  >
                    <FileDown size={14} /> Export PDF
                  </button>
                  {showPdfMenu && (
                    <div className="studio-dropdown" onMouseLeave={() => setShowPdfMenu(false)}>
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
                  className="btn btn-primary btn-sm"
                  disabled={saving}
                  onClick={() => void handleSaveDraft()}
                >
                  <Save size={14} />
                  {saving ? 'Saving…' : dirty ? 'Save Changes *' : 'Saved'}
                </button>
              </div>
            </div>

            {/* Second Row: Page Tabs + Date Range Picker */}
            <div className="flex-between" style={{ flexWrap: 'wrap', gap: 10, paddingTop: 6, borderTop: '1px solid var(--border-subtle)' }}>
              <div className="flex-row" style={{ gap: 6, flexWrap: 'wrap' }}>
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
                            width: Math.max(70, page.title.length * 8),
                            outline: 'none',
                          }}
                          onClick={(e) => e.stopPropagation()}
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
                <button type="button" className="btn btn-ghost btn-sm" onClick={handleAddPage}>
                  <Plus size={12} /> Add Page
                </button>
              </div>

              <div className="flex-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <select
                  className="select select-inline"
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
                {datePreset === 'custom' && (
                  <div className="date-range-inputs">
                    <Calendar size={13} style={{ color: 'var(--ink-muted)' }} />
                    <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
                    <span>→</span>
                    <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
                  </div>
                )}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={querying}
                  onClick={() => void runQueries()}
                  title="Refresh live widget data"
                >
                  <RefreshCw size={13} className={querying ? 'spin' : ''} />
                </button>
                <a
                  href={`/d/${draft.slug}`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-ghost btn-sm"
                  title="Open white-label client viewer in a new tab"
                >
                  <ExternalLink size={13} /> Preview Client View
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* Live Themeable Canvas + Multi-Page Print Layout */}
        <DashboardCanvas
          title={draft.title}
          subtitle={draft.description}
          dateLabel={dateLabel}
          clientScope={draft.clientScope}
          theme={draft.theme}
          layoutMode={draft.layoutMode}
          pages={draft.pages}
          activePageId={activePageId}
          results={results}
          loading={querying}
          editable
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
            <h2 className="panel-title">UNO Studio — Custom Client Dashboards ({dashboards.length})</h2>
            <p className="panel-desc">
              Build custom Looker-style reports with drag-and-drop widgets, custom themes &amp; client logos, email sharing,
              and 16:9 Slide Deck or Portrait PDF exports.
            </p>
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
                      title="Clone as a template for another client"
                      onClick={() => {
                        setCloningDash(d);
                        setCloneTitle(`${d.title} (Copy)`);
                        setCloneClient('');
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
                <label className="field-label">Dashboard Title *</label>
                <input
                  className="input"
                  placeholder="e.g. Keck Medicine USC — Monthly Performance"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  required
                />
              </div>

              <div className="field-group">
                <label className="field-label">Starter Template</label>
                <select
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

              <div className="grid-form-2">
                <div className="field-group">
                  <label className="field-label">Client Scope (Optional)</label>
                  <select className="select" value={newClientScope} onChange={(e) => setNewClientScope(e.target.value)}>
                    <option value="">All Connected Data</option>
                    {availableClients.map((cl) => (
                      <option key={cl} value={cl}>
                        Lock to: {cl}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label className="field-label">Default PDF / Canvas Format</label>
                  <select
                    className="select"
                    value={newLayoutMode}
                    onChange={(e) => setNewLayoutMode(e.target.value as DashboardLayoutMode)}
                  >
                    <option value="landscape_16_9">16:9 Slide Deck (Landscape)</option>
                    <option value="portrait_letter">Portrait Report (Letter)</option>
                  </select>
                </div>
              </div>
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

      {/* Clone for Client Modal */}
      {cloningDash && (
        <div className="modal-backdrop" onClick={() => setCloningDash(null)}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="modal-header">
              <h2>Clone Dashboard for Another Client</h2>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCloningDash(null)}>
                ×
              </button>
            </div>
            <form id="clone-dash-form" onSubmit={handleCloneSubmit} className="modal-body" style={{ gap: 12 }}>
              <div className="field-group">
                <label className="field-label">New Dashboard Title</label>
                <input className="input" value={cloneTitle} onChange={(e) => setCloneTitle(e.target.value)} required />
              </div>
              <div className="field-group">
                <label className="field-label">Lock Clone to Client Tag (Optional)</label>
                <select
                  className="select"
                  value={cloneClient}
                  onChange={(e) => {
                    const cl = e.target.value;
                    setCloneClient(cl);
                    if (cl) setCloneTitle(`${cl} — ${cloningDash.title}`);
                  }}
                >
                  <option value="">All Connected Data</option>
                  {availableClients.map((cl) => (
                    <option key={cl} value={cl}>
                      {cl}
                    </option>
                  ))}
                </select>
              </div>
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
