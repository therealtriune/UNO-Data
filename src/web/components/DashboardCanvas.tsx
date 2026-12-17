import React, { useEffect, useRef, useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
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
  onUpdateTitle?: (nextTitle: string) => void;
  onUpdateEyebrow?: (nextEyebrow: string) => void;
  onUpdatePageHeader?: (pageId: string, patch: { title?: string; subtitle?: string }) => void;
  onEditWidget?: (widget: DashboardWidget) => void;
  onDuplicateWidget?: (widget: DashboardWidget) => void;
  onDeleteWidget?: (widgetId: string) => void;
  onResizeWidget?: (widgetId: string, colSpan: DashboardWidget['colSpan']) => void;
  onReorderWidget?: (fromId: string, toId: string) => void;
  onAddWidget?: () => void;
}

interface InlineEditProps {
  value: string;
  placeholder: string;
  editable: boolean;
  onCommit: (next: string) => void;
  style?: React.CSSProperties;
  inputMinWidth?: number;
  allowEmpty?: boolean;
  ariaLabel: string;
}

const InlineEditableText: React.FC<InlineEditProps> = ({
  value,
  placeholder,
  editable,
  onCommit,
  style,
  inputMinWidth = 140,
  allowEmpty = true,
  ariaLabel,
}) => {
  const [editing, setEditing] = useState(false);
  const [localVal, setLocalVal] = useState(value);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!editing) setLocalVal(value);
  }, [value, editing]);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  const commit = () => {
    const trimmed = localVal.trim();
    if (!allowEmpty && !trimmed) {
      setLocalVal(value);
      setEditing(false);
      return;
    }
    if (trimmed !== value) {
      onCommit(trimmed);
    }
    setEditing(false);
  };

  if (!editable) {
    if (!value) return null;
    return <span style={style}>{value}</span>;
  }

  if (editing) {
    const charWidth = Math.max(localVal.length, placeholder.length, 10);
    return (
      <input
        ref={inputRef}
        type="text"
        className="studio-inline-edit-input"
        value={localVal}
        placeholder={placeholder}
        aria-label={ariaLabel}
        style={{
          ...style,
          minWidth: inputMinWidth,
          width: `min(100%, ${charWidth + 3}ch)`,
        }}
        onChange={(e) => setLocalVal(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            setLocalVal(value);
            setEditing(false);
          }
        }}
      />
    );
  }

  const isEmpty = !value.trim();

  return (
    <button
      type="button"
      className={`studio-inline-edit${isEmpty ? ' studio-inline-placeholder' : ''}`}
      style={style}
      onClick={() => {
        setLocalVal(value);
        setEditing(true);
      }}
      title={`Click to edit ${ariaLabel.toLowerCase()}`}
      aria-label={`Edit ${ariaLabel}`}
    >
      <span>{isEmpty ? placeholder : value}</span>
      <Pencil size={11} className="studio-inline-edit-icon" aria-hidden="true" />
    </button>
  );
};

export function fontStackFor(family: DashboardTheme['fontFamily'], customFont?: string): string {
  const prefix = customFont ? `'${customFont.replace(/'/g, '')}', ` : '';
  switch (family) {
    case 'editorial':
      return `${prefix}Georgia, 'Times New Roman', serif`;
    case 'geometric':
      return `${prefix}'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`;
    case 'mono':
      return `${prefix}'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace`;
    default:
      return `${prefix}'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`;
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
  onUpdateTitle,
  onUpdateEyebrow,
  onUpdatePageHeader,
  onEditWidget,
  onDuplicateWidget,
  onDeleteWidget,
  onResizeWidget,
  onReorderWidget,
  onAddWidget,
}) => {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    setLogoFailed(false);
  }, [theme.logoUrl]);

  // Dynamically load extracted Google Fonts when a website brand theme provides one
  useEffect(() => {
    const gfUrl = theme.googleFontsUrl?.trim();
    if (!gfUrl || !gfUrl.startsWith('https://fonts.googleapis.com/')) return;
    const linkId = 'uno-studio-brand-gfonts';
    let linkEl = document.getElementById(linkId) as HTMLLinkElement | null;
    if (!linkEl) {
      linkEl = document.createElement('link');
      linkEl.id = linkId;
      linkEl.rel = 'stylesheet';
      document.head.appendChild(linkEl);
    }
    if (linkEl.href !== gfUrl) {
      linkEl.href = gfUrl;
    }
  }, [theme.googleFontsUrl]);

  const fontStack = fontStackFor(theme.fontFamily, theme.customFontBody);
  const headingFontStack = fontStackFor(theme.fontFamily, theme.customFontHeading || theme.customFontBody);
  const activePage = pages.find((p) => p.id === activePageId) || pages[0];

  const defaultEyebrow = [theme.brandName?.trim(), clientScope].filter(Boolean).join(' · ');
  const resolvedEyebrow = theme.headerEyebrow !== undefined ? theme.headerEyebrow.trim() : defaultEyebrow;

  const hasBrandBanner = Boolean(theme.headerBg);
  const hdrPrimaryColor = hasBrandBanner ? theme.headerText || '#FFFFFF' : theme.textPrimary;
  const hdrMutedColor = hasBrandBanner
    ? theme.headerText === '#111827'
      ? 'rgba(17, 24, 39, 0.72)'
      : 'rgba(255, 255, 255, 0.78)'
    : theme.textMuted;
  const hdrEyebrowColor = hasBrandBanner
    ? theme.headerText === '#111827'
      ? theme.accentPrimary
      : theme.accentSecondary
    : theme.accentPrimary;

  const renderPageSheet = (page: DashboardPage, pageIndex: number, isPrintAll: boolean) => {
    const canEditInline = Boolean(editable && !isPrintAll);
    const resolvedSubtitle =
      page.subtitle !== undefined ? page.subtitle : subtitle || '';

    return (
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
            className={`studio-sheet-header${hasBrandBanner ? ' has-brand-banner' : ''}`}
            style={
              hasBrandBanner
                ? {
                    background: theme.headerBg,
                    color: hdrPrimaryColor,
                    borderBottom: `3px solid ${theme.accentSecondary}`,
                  }
                : { borderBottom: `1px solid ${theme.borderColor}` }
            }
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0, flex: 1 }}>
              {theme.logoUrl && !logoFailed && (
                <div
                  className="studio-sheet-logo-wrap"
                  style={
                    hasBrandBanner
                      ? {
                          background: 'rgba(255, 255, 255, 0.94)',
                          padding: '5px 10px',
                          borderRadius: Math.min(theme.borderRadius, 10),
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }
                      : { display: 'inline-flex', alignItems: 'center', flexShrink: 0 }
                  }
                >
                  <img
                    src={theme.logoUrl}
                    alt={theme.brandName || title}
                    onError={() => setLogoFailed(true)}
                    style={{ maxHeight: 38, maxWidth: 160, width: 'auto', objectFit: 'contain', display: 'block' }}
                  />
                </div>
              )}
              <div style={{ minWidth: 0, flex: 1 }}>
                {(resolvedEyebrow || (canEditInline && onUpdateEyebrow)) && (
                  <div style={{ display: 'flex', alignItems: 'center' }}>
                    <InlineEditableText
                      value={resolvedEyebrow}
                      placeholder="+ Add header label"
                      editable={Boolean(canEditInline && onUpdateEyebrow)}
                      onCommit={(next) => onUpdateEyebrow?.(next)}
                      ariaLabel="Header Eyebrow"
                      inputMinWidth={160}
                      style={{
                        fontSize: 10.5,
                        fontWeight: 700,
                        textTransform: 'uppercase',
                        letterSpacing: '0.1em',
                        color: hdrEyebrowColor,
                      }}
                    />
                  </div>
                )}
                <h1
                  style={{
                    margin: '2px 0 0',
                    fontSize: 22,
                    fontWeight: 700,
                    letterSpacing: '-0.02em',
                    fontFamily: headingFontStack,
                    color: hdrPrimaryColor,
                    display: 'flex',
                    alignItems: 'baseline',
                    flexWrap: 'wrap',
                    gap: 8,
                  }}
                >
                  <InlineEditableText
                    value={title}
                    placeholder="Report Title"
                    editable={Boolean(canEditInline && onUpdateTitle)}
                    allowEmpty={false}
                    onCommit={(next) => onUpdateTitle?.(next)}
                    ariaLabel="Report Title"
                    inputMinWidth={140}
                    style={{
                      fontSize: 22,
                      fontWeight: 700,
                      letterSpacing: '-0.02em',
                      fontFamily: headingFontStack,
                      color: hdrPrimaryColor,
                    }}
                  />
                  {(pages.length > 1 || page.title.trim()) && (page.title.trim() || (canEditInline && onUpdatePageHeader)) && (
                    <>
                      <span
                        style={{ color: hasBrandBanner ? hdrMutedColor : theme.borderColor, fontWeight: 400 }}
                        aria-hidden="true"
                      >
                        |
                      </span>
                      <InlineEditableText
                        value={page.title}
                        placeholder="+ Add section title"
                        editable={Boolean(canEditInline && onUpdatePageHeader)}
                        onCommit={(next) => onUpdatePageHeader?.(page.id, { title: next })}
                        ariaLabel="Page Title"
                        inputMinWidth={150}
                        style={{
                          fontWeight: 500,
                          fontFamily: headingFontStack,
                          color: hdrMutedColor,
                          fontSize: 18,
                        }}
                      />
                    </>
                  )}
                </h1>
                {(resolvedSubtitle.trim() || (canEditInline && onUpdatePageHeader)) && (
                  <div style={{ marginTop: 2, display: 'flex', alignItems: 'center' }}>
                    <InlineEditableText
                      value={resolvedSubtitle}
                      placeholder="+ Add subtitle"
                      editable={Boolean(canEditInline && onUpdatePageHeader)}
                      onCommit={(next) => onUpdatePageHeader?.(page.id, { subtitle: next })}
                      ariaLabel="Subtitle"
                      inputMinWidth={240}
                      style={{
                        fontSize: 12.5,
                        color: hdrMutedColor,
                      }}
                    />
                  </div>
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
                  background: hasBrandBanner ? 'rgba(255, 255, 255, 0.16)' : theme.cardBg,
                  border: hasBrandBanner ? '1px solid rgba(255, 255, 255, 0.28)' : `1px solid ${theme.borderColor}`,
                  color: hdrPrimaryColor,
                }}
              >
                {dateLabel}
              </div>
              {pages.length > 1 && (
                <div style={{ fontSize: 11, color: hdrMutedColor, marginTop: 4 }}>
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
  };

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
