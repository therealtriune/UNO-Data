import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import type {
  DashboardLayoutMode,
  DashboardPage,
  DashboardTheme,
  DashboardWidget,
  WidgetQueryResult,
} from '../../shared/dashboards';
import { DashboardWidgetCard } from './DashboardWidgetCard';

interface Props {
  title: string;
  subtitle?: string;
  dateLabel: string;
  clientScope?: string | null;
  theme: DashboardTheme;
  layoutMode: DashboardLayoutMode;
  pages: DashboardPage[];
  activePageId: string;
  results: Record<string, WidgetQueryResult>;
  loading?: boolean;
  editable?: boolean;
  onEditWidget?: (widget: DashboardWidget) => void;
  onDuplicateWidget?: (widget: DashboardWidget) => void;
  onDeleteWidget?: (widgetId: string) => void;
  onResizeWidget?: (widgetId: string, colSpan: DashboardWidget['colSpan']) => void;
  onReorderWidget?: (fromId: string, toId: string) => void;
  onAddWidget?: () => void;
}

export function fontStackFor(family: DashboardTheme['fontFamily']): string {
  switch (family) {
    case 'editorial':
      return "Georgia, 'Times New Roman', serif";
    case 'geometric':
      return "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    case 'mono':
      return "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace";
    default:
      return "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
  }
}

export function triggerVectorPdfExport(mode: DashboardLayoutMode, filenameTitle: string) {
  // Inject a dynamic @page rule matching the user's chosen PDF format (16:9 Landscape Slide Deck vs Portrait Letter)
  const styleId = 'uno-studio-dynamic-print-page';
  let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = styleId;
    document.head.appendChild(styleEl);
  }
  styleEl.textContent =
    mode === 'landscape_16_9'
      ? `@media print { @page { size: 13.333in 7.5in landscape; margin: 0; } }`
      : `@media print { @page { size: letter portrait; margin: 0.3in; } }`;

  const prevTitle = document.title;
  document.title = `${filenameTitle || 'UNO Data Report'} (${mode === 'landscape_16_9' ? 'Deck' : 'Report'})`;
  document.body.dataset.printMode = mode;

  setTimeout(() => {
    window.print();
    setTimeout(() => {
      document.title = prevTitle;
      delete document.body.dataset.printMode;
    }, 300);
  }, 60);
}

export const DashboardCanvas: React.FC<Props> = ({
  title,
  subtitle,
  dateLabel,
  clientScope,
  theme,
  layoutMode,
  pages,
  activePageId,
  results,
  loading,
  editable,
  onEditWidget,
  onDuplicateWidget,
  onDeleteWidget,
  onResizeWidget,
  onReorderWidget,
  onAddWidget,
}) => {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const fontStack = fontStackFor(theme.fontFamily);
  const activePage = pages.find((p) => p.id === activePageId) || pages[0];

  const renderPageSheet = (page: DashboardPage, pageIndex: number, isPrintAll: boolean) => (
    <section
      key={`${page.id}-${isPrintAll ? 'print' : 'screen'}`}
      className={`studio-canvas-sheet ${layoutMode === 'portrait_letter' ? 'mode-portrait' : 'mode-landscape'} ${
        isPrintAll ? 'studio-print-sheet' : 'studio-screen-sheet'
      }`}
      style={{
        background: theme.pageBg,
        color: theme.textPrimary,
        fontFamily: fontStack,
        borderColor: theme.borderColor,
      }}
    >
      {theme.showHeader !== false && (
        <header
          className="studio-sheet-header"
          style={{ borderBottom: `1px solid ${theme.borderColor}` }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0 }}>
            {theme.logoUrl && (
              <img
                src={theme.logoUrl}
                alt={theme.brandName || title}
                style={{ maxHeight: 38, maxWidth: 140, objectFit: 'contain', borderRadius: 6 }}
              />
            )}
            <div style={{ minWidth: 0 }}>
              {(theme.brandName?.trim() || clientScope) && (
                <div
                  style={{
                    fontSize: 10.5,
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    letterSpacing: '0.1em',
                    color: theme.accentPrimary,
                  }}
                >
                  {[theme.brandName?.trim(), clientScope].filter(Boolean).join(' · ')}
                </div>
              )}
              <h1 style={{ margin: '2px 0 0', fontSize: 22, fontWeight: 700, letterSpacing: '-0.02em', color: theme.textPrimary, display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
                <span>{title}</span>
                {pages.length > 1 && page.title.trim() && (
                  <>
                    <span style={{ color: theme.borderColor, fontWeight: 400 }} aria-hidden="true">|</span>
                    <span style={{ fontWeight: 500, color: theme.textMuted, fontSize: 18 }}>{page.title}</span>
                  </>
                )}
              </h1>
              {(page.subtitle || subtitle) && (
                <p style={{ margin: '2px 0 0', fontSize: 12.5, color: theme.textMuted }}>
                  {page.subtitle || subtitle}
                </p>
              )}
            </div>
          </div>

          <div style={{ textAlign: 'right', flexShrink: 0 }}>
            <div
              className="mono"
              style={{
                fontSize: 11.5,
                fontWeight: 600,
                padding: '5px 10px',
                borderRadius: 999,
                background: theme.cardBg,
                border: `1px solid ${theme.borderColor}`,
                color: theme.textPrimary,
              }}
            >
              {dateLabel}
            </div>
            {pages.length > 1 && (
              <div style={{ fontSize: 11, color: theme.textMuted, marginTop: 4 }}>
                Page {pageIndex + 1} of {pages.length}
              </div>
            )}
          </div>
        </header>
      )}

      {page.widgets.length > 0 ? (
        <div className="studio-grid-12">
          {page.widgets.map((widget) => (
            <DashboardWidgetCard
              key={widget.id}
              widget={widget}
              result={results[widget.id]}
              loading={loading}
              theme={theme}
              editable={editable && !isPrintAll}
              onEdit={onEditWidget}
              onDuplicate={onDuplicateWidget}
              onDelete={onDeleteWidget}
              onResizeWidth={onResizeWidget}
              onDragStart={(id) => setDraggingId(id)}
              onDragOver={(e, id) => {
                e.preventDefault();
                if (draggingId && draggingId !== id) setDragOverId(id);
              }}
              onDrop={(targetId) => {
                if (draggingId && draggingId !== targetId) {
                  onReorderWidget?.(draggingId, targetId);
                }
                setDraggingId(null);
                setDragOverId(null);
              }}
              isDragTarget={!isPrintAll && dragOverId === widget.id}
            />
          ))}
        </div>
      ) : (
        <div
          style={{
            border: `2px dashed ${theme.borderColor}`,
            borderRadius: theme.borderRadius,
            padding: '54px 24px',
            textAlign: 'center',
            color: theme.textMuted,
          }}
        >
          <div style={{ fontSize: 15, fontWeight: 600, color: theme.textPrimary, marginBottom: 6 }}>
            This page canvas is empty
          </div>
          <p style={{ margin: '0 0 14px', fontSize: 13 }}>
            Add KPI scorecards, trend lines, bar charts, donut shares, data tables, or executive commentary.
          </p>
          {editable && onAddWidget && (
            <button type="button" className="btn btn-primary btn-sm" onClick={onAddWidget}>
              <Plus size={14} /> Add First Widget
            </button>
          )}
        </div>
      )}

      {theme.showFooter !== false && (theme.footerText?.trim() || pages.length > 1) && (
        <footer
          className="studio-sheet-footer"
          style={{ borderTop: `1px solid ${theme.borderColor}`, color: theme.textMuted }}
        >
          <span>{theme.footerText?.trim() || ''}</span>
          <span className="mono">
            {page.title} · {pageIndex + 1}/{pages.length}
          </span>
        </footer>
      )}
    </section>
  );

  return (
    <div className="studio-canvas-root">
      {/* Screen View: Active Page */}
      {activePage && renderPageSheet(activePage, Math.max(0, pages.findIndex((p) => p.id === activePage.id)), false)}

      {/* Print-Only Multi-Page Stack: Renders ALL dashboard pages cleanly for vector PDF export */}
      <div className="studio-print-all-container" aria-hidden="true">
        {pages.map((page, idx) => renderPageSheet(page, idx, true))}
      </div>
    </div>
  );
};
