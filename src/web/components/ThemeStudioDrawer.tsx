import React, { useRef, useState } from 'react';
import { FileText, Globe, Monitor, Palette, RotateCcw, Sparkles, Upload, X } from 'lucide-react';
import {
  DASHBOARD_THEME_PRESETS,
  type DashboardCardStyle,
  type DashboardFontFamily,
  type DashboardLayoutMode,
  type DashboardTheme,
} from '../../shared/dashboards';
import { api } from '../api';
import { useModalA11y } from '../utils/useModalA11y';

interface Props {
  theme: DashboardTheme;
  layoutMode: DashboardLayoutMode;
  onChangeTheme: (next: DashboardTheme) => void;
  onChangeLayoutMode: (next: DashboardLayoutMode) => void;
  onClose: () => void;
}

export const ThemeStudioDrawer: React.FC<Props> = ({
  theme,
  layoutMode,
  onChangeTheme,
  onChangeLayoutMode,
  onClose,
}) => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const brandImgRef = useRef<HTMLInputElement | null>(null);
  const [siteUrl, setSiteUrl] = useState('');
  const [scraping, setScraping] = useState(false);
  const [scrapeError, setScrapeError] = useState<string | null>(null);
  const [previousTheme, setPreviousTheme] = useState<DashboardTheme | null>(null);
  const [scrapedMeta, setScrapedMeta] = useState<{
    url: string;
    brandName: string;
    mode: 'light' | 'dark';
    detectedColors: string[];
    fontFamily: DashboardFontFamily;
    headingFont?: string | null;
    bodyFont?: string | null;
    headerBg?: string | null;
    logoUrl: string | null;
  } | null>(null);

  const update = (patch: Partial<DashboardTheme>) => {
    onChangeTheme({ ...theme, ...patch });
  };

  const applyExtractedResult = (res: Awaited<ReturnType<typeof api.extractDashboardTheme>>) => {
    setPreviousTheme(theme);
    setScrapedMeta(res.meta);
    onChangeTheme({
      ...res.theme,
      logoUrl: res.theme.logoUrl || res.meta.logoUrl || theme.logoUrl,
      brandName: theme.brandName || '',
      footerText: theme.footerText || '',
      headerSubtitle: theme.headerSubtitle,
      headerEyebrow: theme.headerEyebrow,
    });
  };

  const handleScrapeTheme = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!siteUrl.trim() || scraping) return;
    setScraping(true);
    setScrapeError(null);
    try {
      const res = await api.extractDashboardTheme(siteUrl.trim());
      applyExtractedResult(res);
    } catch (err) {
      setScrapeError(err instanceof Error ? err.message : 'Could not extract theme from that URL.');
    } finally {
      setScraping(false);
    }
  };

  const handleScrapeFromImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 500_000) {
      setScrapeError('Please choose a logo or profile picture under 500 KB (PNG, JPG, or SVG).');
      return;
    }
    setScraping(true);
    setScrapeError(null);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        if (typeof reader.result !== 'string') return;
        const label = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
        const res = await api.extractDashboardThemeFromImage(reader.result, label);
        applyExtractedResult(res);
      } catch (err) {
        setScrapeError(err instanceof Error ? err.message : 'Could not extract colors from that image.');
      } finally {
        setScraping(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleLogoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 400_000) {
      setScrapeError('Please choose a logo image under 400 KB (PNG, SVG, or WebP recommended).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        update({ logoUrl: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  const drawerRef = useModalA11y<HTMLElement>(true, onClose, { busy: scraping });

  return (
    <div className="modal-backdrop" onClick={() => { if (!scraping) onClose(); }} style={{ justifyContent: 'flex-end', padding: 0 }}>
      <aside
        ref={drawerRef}
        className="studio-drawer"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Theme & Layout Studio"
      >
        <div className="modal-header">
          <div className="flex-row" style={{ gap: 8 }}>
            <Palette size={17} style={{ color: 'var(--coral)' }} />
            <h2>Theme &amp; Report Studio</h2>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 18 }}>
          {/* PDF / Canvas Layout Mode */}
          <div className="field-group">
            <label className="field-label">Canvas &amp; PDF Page Format</label>
            <div className="grid-form-2" style={{ gap: 8 }}>
              <button
                type="button"
                className={`studio-type-btn ${layoutMode === 'landscape_16_9' ? 'active' : ''}`}
                onClick={() => onChangeLayoutMode('landscape_16_9')}
              >
                <Monitor size={15} />
                <span>16:9 Slide Deck</span>
              </button>
              <button
                type="button"
                className={`studio-type-btn ${layoutMode === 'portrait_letter' ? 'active' : ''}`}
                onClick={() => onChangeLayoutMode('portrait_letter')}
              >
                <FileText size={15} />
                <span>Portrait Report</span>
              </button>
            </div>
            <span className="field-help">
              Both modes are supported. Switch anytime or choose the orientation when exporting PDF.
            </span>
          </div>

          {/* Match Website Brand Theme from URL or Uploaded Logo/Profile Pic */}
          <div
            className="field-group"
            style={{
              padding: 12,
              borderRadius: 11,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-subtle)',
              gap: 8,
            }}
          >
            <div className="flex-between" style={{ gap: 6 }}>
              <div className="flex-row" style={{ gap: 6 }}>
                <Globe size={14} style={{ color: 'var(--coral)' }} />
                <label className="field-label" style={{ margin: 0 }}>
                  Match Brand Theme &amp; Logo
                </label>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ padding: '2px 7px', fontSize: 11.5 }}
                disabled={scraping}
                onClick={() => brandImgRef.current?.click()}
                title="Upload a logo or profile picture to extract its brand colors and apply it to the report"
              >
                <Upload size={11} /> From Logo / Pic
              </button>
              <input
                ref={brandImgRef}
                type="file"
                accept="image/png,image/jpeg,image/svg+xml"
                style={{ display: 'none' }}
                onChange={(e) => void handleScrapeFromImage(e)}
              />
            </div>
            <form onSubmit={(e) => void handleScrapeTheme(e)} style={{ display: 'flex', gap: 6 }}>
              <input
                className="input"
                style={{ flex: 1, fontSize: 12.5, padding: '7px 10px' }}
                placeholder="Website or YouTube channel URL…"
                value={siteUrl}
                onChange={(e) => setSiteUrl(e.target.value)}
                disabled={scraping}
              />
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={scraping || !siteUrl.trim()}
                style={{ whiteSpace: 'nowrap' }}
              >
                <Sparkles size={13} />
                {scraping ? 'Scanning…' : 'Match Brand'}
              </button>
            </form>
            <span className="field-help" style={{ margin: 0 }}>
              Pulls the logo or channel profile pic, brand colors, header banner, and typography from any website, YouTube channel, or uploaded logo image.
            </span>

            {scrapeError && (
              <div
                style={{
                  fontSize: 12,
                  color: '#b91c1c',
                  background: '#DC262614',
                  border: '1px solid #DC262638',
                  borderRadius: 8,
                  padding: '6px 9px',
                }}
              >
                {scrapeError}
              </div>
            )}

            {scrapedMeta && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  padding: '9px 10px',
                  borderRadius: 8,
                  background: 'var(--warm-white)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div className="flex-between" style={{ gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    {scrapedMeta.logoUrl && (
                      <div
                        style={{
                          padding: '3px 6px',
                          borderRadius: 6,
                          background: '#ffffff',
                          border: '1px solid var(--border-subtle)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          flexShrink: 0,
                        }}
                      >
                        <img
                          src={scrapedMeta.logoUrl}
                          alt={scrapedMeta.brandName}
                          style={{ maxHeight: 20, maxWidth: 68, objectFit: 'contain', display: 'block' }}
                        />
                      </div>
                    )}
                    <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      Matched {scrapedMeta.brandName} ({scrapedMeta.mode === 'dark' ? 'Dark' : 'Light'}
                      {scrapedMeta.headingFont ? ` · ${scrapedMeta.headingFont}` : ` · ${scrapedMeta.fontFamily}`})
                    </div>
                  </div>
                  {previousTheme && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ padding: '2px 7px', fontSize: 11.5, flexShrink: 0 }}
                      onClick={() => {
                        onChangeTheme(previousTheme);
                        setPreviousTheme(null);
                        setScrapedMeta(null);
                      }}
                    >
                      <RotateCcw size={11} /> Revert
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                  {scrapedMeta.headerBg && (
                    <span
                      title={`Header Banner: ${scrapedMeta.headerBg}`}
                      style={{
                        width: 24,
                        height: 14,
                        borderRadius: 4,
                        background: scrapedMeta.headerBg,
                        border: '1px solid #80808059',
                      }}
                    />
                  )}
                  {scrapedMeta.detectedColors.map((hex, i) => (
                    <span
                      key={`${hex}-${i}`}
                      title={hex}
                      style={{
                        width: 20,
                        height: 14,
                        borderRadius: 4,
                        background: hex,
                        border: '1px solid #80808047',
                      }}
                    />
                  ))}
                  {scrapedMeta.logoUrl && (
                    <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--teal)', fontWeight: 600 }}>
                      Logo applied
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Curated Theme Presets */}
          <div className="field-group">
            <label className="field-label">Theme Presets</label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
              {DASHBOARD_THEME_PRESETS.map((preset) => {
                const active = theme.presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      onChangeTheme({
                        ...preset.theme,
                        logoUrl: theme.logoUrl,
                        brandName: theme.brandName || '',
                        footerText: theme.footerText || '',
                        headerSubtitle: theme.headerSubtitle,
                      })
                    }
                    style={{
                      textAlign: 'left',
                      padding: '10px 10px',
                      borderRadius: 10,
                      cursor: 'pointer',
                      border: active ? '2px solid var(--coral)' : '1px solid var(--border-subtle)',
                      background: preset.theme.pageBg,
                      color: preset.theme.textPrimary,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div style={{ fontSize: 12, fontWeight: 700 }}>{preset.name}</div>
                    <div style={{ display: 'flex', gap: 4 }}>
                      {[preset.theme.cardBg, preset.theme.accentPrimary, preset.theme.accentSecondary, preset.theme.palette[2]].map(
                        (c, i) => (
                          <span
                            key={i}
                            style={{
                              width: 16,
                              height: 10,
                              borderRadius: 3,
                              background: c,
                              border: '1px solid #80808040',
                            }}
                          />
                        )
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Colors */}
          <div className="field-group">
            <label className="field-label">Custom Brand Colors</label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
              {(
                [
                  ['pageBg', 'Page Background'],
                  ['cardBg', 'Card Surface'],
                  ['textPrimary', 'Primary Text'],
                  ['borderColor', 'Card Border'],
                  ['accentPrimary', 'Primary Accent'],
                  ['accentSecondary', 'Secondary Accent'],
                ] as Array<[keyof DashboardTheme, string]>
              ).map(([key, label]) => (
                <label key={key} className="studio-color-row">
                  <input
                    type="color"
                    value={String(theme[key] || '#000000')}
                    onChange={(e) => update({ [key]: e.target.value, presetId: 'custom' })}
                  />
                  <span>{label}</span>
                </label>
              ))}
              <label className="studio-color-row" style={{ gridColumn: '1 / -1', justifyContent: 'space-between' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="color"
                    value={theme.headerBg || theme.accentPrimary}
                    onChange={(e) =>
                      update({
                        headerBg: e.target.value,
                        headerText: theme.headerText || '#FFFFFF',
                        presetId: 'custom',
                      })
                    }
                  />
                  <span>Header Banner {theme.headerBg ? '' : '(Off)'}</span>
                </span>
                {theme.headerBg && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ padding: '2px 7px', fontSize: 11 }}
                    onClick={(e) => {
                      e.preventDefault();
                      update({ headerBg: undefined, headerText: undefined, presetId: 'custom' });
                    }}
                  >
                    Clear
                  </button>
                )}
              </label>
            </div>
          </div>

          {/* Chart Series Palette */}
          <div className="field-group">
            <label className="field-label">Chart Series Palette (6 Colors)</label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {(theme.palette || []).slice(0, 6).map((hex, idx) => (
                <input
                  key={idx}
                  type="color"
                  value={hex}
                  title={`Series color ${idx + 1}`}
                  style={{ width: 34, height: 30, padding: 2, borderRadius: 6, border: '1px solid var(--border-subtle)', cursor: 'pointer' }}
                  onChange={(e) => {
                    const next = [...(theme.palette || [])];
                    next[idx] = e.target.value;
                    update({ palette: next, presetId: 'custom' });
                  }}
                />
              ))}
            </div>
          </div>

          {/* Typography & Card Style */}
          <div className="grid-form-2">
            <div className="field-group">
              <label className="field-label" htmlFor="themestudiodrawer-field-1">Font Style</label>
              <select id="themestudiodrawer-field-1"
                className="select"
                value={theme.fontFamily}
                onChange={(e) => update({ fontFamily: e.target.value as DashboardFontFamily })}
              >
                <option value="sans">Modern Sans (Clean)</option>
                <option value="geometric">Geometric Studio</option>
                <option value="editorial">Editorial Serif</option>
                <option value="mono">Technical Mono</option>
              </select>
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="themestudiodrawer-field-2">Card Elevation</label>
              <select id="themestudiodrawer-field-2"
                className="select"
                value={theme.cardStyle}
                onChange={(e) => update({ cardStyle: e.target.value as DashboardCardStyle })}
              >
                <option value="subtle">Subtle Border</option>
                <option value="elevated">Soft Shadow</option>
                <option value="minimal">Borderless Minimal</option>
              </select>
            </div>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="themestudiodrawer-field-3">Card Corner Radius: {theme.borderRadius}px</label>
            <input id="themestudiodrawer-field-3"
              type="range"
              min={4}
              max={22}
              step={2}
              value={theme.borderRadius}
              onChange={(e) => update({ borderRadius: Number(e.target.value) })}
            />
          </div>

          {/* White-Label Logo & Header/Footer (Never Autopopulated) */}
          <div className="field-group">
            <label className="field-label">White-Label Client / Agency Logo</label>
            <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => void handleLogoFile(e)} />
            <div className="flex-row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()}>
                <Upload size={13} /> Upload Logo
              </button>
              {theme.logoUrl && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => update({ logoUrl: '' })}>
                  Remove Logo
                </button>
              )}
            </div>
            <input
              className="input"
              placeholder="Or paste HTTPS logo URL"
              value={theme.logoUrl && !theme.logoUrl.startsWith('data:') ? theme.logoUrl : ''}
              onChange={(e) => update({ logoUrl: e.target.value })}
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="themestudiodrawer-field-4">Header Brand Name (Optional)</label>
            <input id="themestudiodrawer-field-4"
              className="input"
              placeholder="Leave blank or enter a brand name"
              value={theme.brandName || ''}
              onChange={(e) => update({ brandName: e.target.value })}
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="themestudiodrawer-field-5">PDF &amp; Report Footer Text (Optional)</label>
            <input id="themestudiodrawer-field-5"
              className="input"
              placeholder="Leave blank or enter custom footer text"
              value={theme.footerText || ''}
              onChange={(e) => update({ footerText: e.target.value })}
            />
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done Styling
          </button>
        </div>
      </aside>
    </div>
  );
};
