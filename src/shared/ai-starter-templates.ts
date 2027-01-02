import type { DashboardTheme } from './dashboards.js';

export type InstantAiTemplateId = 'executive_paid' | 'social_video' | 'dark_command' | 'traffic_seo';

export interface InstantAiTemplateMeta {
  id: InstantAiTemplateId;
  name: string;
  badge: string;
  description: string;
  swatches: [string, string, string];
  mode: 'light' | 'dark';
}

export const INSTANT_AI_TEMPLATES: InstantAiTemplateMeta[] = [
  {
    id: 'executive_paid',
    name: 'Executive Performance',
    badge: 'Paid Media & Blended',
    description: 'KPI sparklines, dual-axis combo chart, platform mix, monthly pacing, campaigns & diagnostics.',
    swatches: ['#111827', '#FA6F61', '#1F6B5C'],
    mode: 'light',
  },
  {
    id: 'social_video',
    name: 'Social & Video Channels',
    badge: 'YouTube · IG · FB',
    description: 'Views, reach, engagement momentum, channel scorecard & Post Performance cards with thumbnails.',
    swatches: ['#0D0E12', '#DC2626', '#2563EB'],
    mode: 'light',
  },
  {
    id: 'dark_command',
    name: 'Obsidian Command Center',
    badge: 'Dark Executive',
    description: 'High-contrast dark canvas with emerald/amber accents, comparison trendlines & live diagnostics.',
    swatches: ['#0B0F17', '#10B981', '#F59E0B'],
    mode: 'dark',
  },
  {
    id: 'traffic_seo',
    name: 'Traffic & Search Growth',
    badge: 'GA4 · GSC · Local',
    description: 'Sessions, users, pageviews, conversions, top search queries, geo regions & device split.',
    swatches: ['#0F172A', '#2563EB', '#0D9488'],
    mode: 'light',
  },
];

export interface InstantBrandInput extends Partial<DashboardTheme> {
  mode?: 'light' | 'dark';
  headingFont?: string | null;
  bodyFont?: string | null;
}

function escHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function resolveTemplateTokens(templateId: InstantAiTemplateId, brand?: InstantBrandInput) {
  const isDark = brand?.mode ? brand.mode === 'dark' : templateId === 'dark_command';
  const defaults =
    templateId === 'dark_command'
      ? {
          bg: '#0B0F17',
          surface: '#111827',
          surfaceSubtle: '#172033',
          ink: '#F8FAFC',
          inkMuted: '#94A3B8',
          border: '#1F2937',
          accent: '#10B981',
          accent2: '#F59E0B',
          headerBg: '#090D16',
          headerInk: '#F8FAFC',
          palette: ['#10B981', '#3B82F6', '#F59E0B', '#EC4899', '#8B5CF6', '#06B6D4'],
        }
      : templateId === 'social_video'
      ? {
          bg: '#F4F5F7',
          surface: '#FFFFFF',
          surfaceSubtle: '#F8F9FB',
          ink: '#111827',
          inkMuted: '#64748B',
          border: '#E5E7EB',
          accent: '#DC2626',
          accent2: '#2563EB',
          headerBg: '#0B0C10',
          headerInk: '#FFFFFF',
          palette: ['#DC2626', '#E1306C', '#1877F2', '#0A66C2', '#0F766E', '#7C3AED'],
        }
      : templateId === 'traffic_seo'
      ? {
          bg: '#F5F7FA',
          surface: '#FFFFFF',
          surfaceSubtle: '#F8FAFC',
          ink: '#0F172A',
          inkMuted: '#64748B',
          border: '#E2E8F0',
          accent: '#2563EB',
          accent2: '#0D9488',
          headerBg: '#0F172A',
          headerInk: '#F8FAFC',
          palette: ['#2563EB', '#0D9488', '#7C3AED', '#F59E0B', '#EC4899', '#10B981'],
        }
      : {
          bg: '#F5F6F8',
          surface: '#FFFFFF',
          surfaceSubtle: '#F8FAFC',
          ink: '#111827',
          inkMuted: '#64748B',
          border: '#E5E7EB',
          accent: '#FA6F61',
          accent2: '#1F6B5C',
          headerBg: '#111827',
          headerInk: '#FFFFFF',
          palette: ['#FA6F61', '#1F6B5C', '#3B82F6', '#F59E0B', '#8B5CF6', '#10B981'],
        };

  return {
    isDark,
    bg: brand?.pageBg || defaults.bg,
    surface: brand?.cardBg || defaults.surface,
    surfaceSubtle: isDark ? '#172033' : '#F8FAFC',
    ink: brand?.textPrimary || defaults.ink,
    inkMuted: brand?.textMuted || defaults.inkMuted,
    border: brand?.borderColor || defaults.border,
    accent: brand?.accentPrimary || defaults.accent,
    accent2: brand?.accentSecondary || defaults.accent2,
    headerBg: brand?.headerBg || defaults.headerBg,
    headerInk: brand?.headerText || defaults.headerInk,
    radius: Number.isFinite(brand?.borderRadius) ? Number(brand?.borderRadius) : 12,
    palette: brand?.palette && brand.palette.length >= 4 ? brand.palette : defaults.palette,
    logoUrl: brand?.logoUrl || null,
    headingFont: brand?.headingFont || brand?.customFontHeading || 'Plus Jakarta Sans',
    bodyFont: brand?.bodyFont || brand?.customFontBody || 'Inter',
    googleFontsUrl:
      brand?.googleFontsUrl ||
      'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap',
  };
}

/**
 * Generates a complete, zero-wait, agency-grade live HTML report wired to window.UNO.
 * Renders in < 1 second with bare logo integration, sleek single-row SaaS Date + Comparison capsule,
 * KPI sparklines, dual-axis daily combo chart, channel mix, pacing/posts, and diagnostics.
 */
export function buildInstantAiReportHtml(options: {
  templateId: InstantAiTemplateId;
  title: string;
  subtitle?: string;
  brand?: InstantBrandInput;
}): string {
  const t = resolveTemplateTokens(options.templateId, options.brand);
  const safeTitle = escHtml(options.title.trim() || 'Performance Report');
  const safeSub = escHtml(
    options.subtitle?.trim() ||
      (options.templateId === 'social_video'
        ? 'Organic Social & Video Analytics'
        : options.templateId === 'traffic_seo'
        ? 'Website Traffic, Search & Audience Growth'
        : 'Executive Performance Report')
  );
  const modeTag = options.templateId;
  const logoHtml = t.logoUrl
    ? `<img class="brand-logo" src="${t.logoUrl}" alt="${safeTitle}" />`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${safeTitle}</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link rel="stylesheet" href="${t.googleFontsUrl}" />
<style id="uno-brand-tokens">
/* UNO_BRAND_TOKENS_START */
:root {
  --bg: ${t.bg};
  --surface: ${t.surface};
  --surface-subtle: ${t.surfaceSubtle};
  --ink: ${t.ink};
  --ink-muted: ${t.inkMuted};
  --border: ${t.border};
  --accent: ${t.accent};
  --accent-2: ${t.accent2};
  --header-bg: ${t.headerBg};
  --header-ink: ${t.headerInk};
  --radius: ${t.radius}px;
  --font-head: "${t.headingFont}", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-body: "${t.bodyFont}", -apple-system, BlinkMacSystemFont, sans-serif;
  --good: #10B981;
  --good-bg: ${t.isDark ? '#10B98124' : '#10B9811F'};
  --bad: #EF4444;
  --bad-bg: ${t.isDark ? '#EF444429' : '#EF44441A'};
  --warn: #F59E0B;
}
/* UNO_BRAND_TOKENS_END */
</style>
<style>
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: var(--bg); color: var(--ink); font-family: var(--font-body); -webkit-font-smoothing: antialiased; }
.tabular { font-variant-numeric: tabular-nums; }
a { color: inherit; text-decoration: none; }

/* Header */
.report-header {
  background: var(--header-bg);
  color: var(--header-ink);
  border-bottom: 2px solid var(--accent);
  padding: 18px 28px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
.header-left { display: flex; align-items: center; gap: 16px; min-width: 0; }
.brand-logo {
  max-height: 44px;
  max-width: 170px;
  width: auto;
  object-fit: contain;
  display: block;
  background: transparent;
  border: none;
  padding: 0;
  border-radius: 6px;
}
.header-divider { width: 1px; height: 34px; background: #FFFFFF2E; flex-shrink: 0; }
.report-title { margin: 0; font-family: var(--font-head); font-size: 21px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.15; }
.report-sub { margin: 3px 0 0; font-size: 12.5px; opacity: 0.72; }
.header-right { display: flex; align-items: center; gap: 12px; font-size: 12px; }
.live-stamp { display: inline-flex; align-items: center; gap: 7px; opacity: 0.8; }
.live-dot { width: 7px; height: 7px; border-radius: 99px; background: #10B981; }
.hdr-btn {
  display: inline-flex; align-items: center; gap: 6px;
  background: #FFFFFF14; color: var(--header-ink);
  border: 1px solid #FFFFFF2E; border-radius: 8px;
  padding: 6px 12px; font-size: 12px; font-weight: 600; cursor: pointer;
  transition: background 0.15s;
}
.hdr-btn:hover { background: #FFFFFF29; }

/* Sleek Single-Row SaaS Control & Comparison Bar */
.control-bar {
  position: sticky; top: 0; z-index: 40;
  background: color-mix(in srgb, var(--surface) 92%, transparent);
  backdrop-filter: blur(12px);
  border-bottom: 1px solid var(--border);
  padding: 10px 28px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.control-left, .control-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

.date-capsule {
  position: relative;
  display: inline-flex;
  align-items: center;
  background: var(--surface-subtle);
  border: 1px solid var(--border);
  border-radius: 10px;
  height: 36px;
}
.date-trigger {
  display: inline-flex; align-items: center; gap: 8px;
  height: 100%; padding: 0 12px;
  background: transparent; border: none; color: var(--ink);
  font-size: 12.5px; font-weight: 600; cursor: pointer;
  border-radius: 10px 0 0 10px;
}
.date-trigger:hover { background: color-mix(in srgb, var(--ink) 4%, transparent); }
.days-pill {
  font-size: 11px; font-weight: 700; padding: 2px 6px; border-radius: 6px;
  background: color-mix(in srgb, var(--accent) 14%, transparent); color: var(--accent);
}
.capsule-sep { width: 1px; height: 20px; background: var(--border); }
.compare-wrap {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 0 10px; height: 100%; font-size: 12px; color: var(--ink-muted);
}
.compare-select {
  appearance: none; -webkit-appearance: none;
  background: transparent; border: none; color: var(--ink);
  font-size: 12px; font-weight: 600; cursor: pointer; padding-right: 14px;
  outline: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%2364748B' stroke-width='2.5'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
  background-repeat: no-repeat; background-position: right 0 center;
}

.date-popover {
  display: none;
  position: absolute; top: calc(100% + 8px); left: 0; z-index: 60;
  width: 340px; padding: 14px;
  background: var(--surface); border: 1px solid var(--border);
  border-radius: 12px; box-shadow: 0 16px 40px #00000029;
}
.date-popover.open { display: block; }
.preset-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-bottom: 12px; }
.preset-btn {
  padding: 6px 8px; border-radius: 7px; border: 1px solid var(--border);
  background: var(--surface-subtle); color: var(--ink);
  font-size: 11.5px; font-weight: 600; cursor: pointer; text-align: center;
}
.preset-btn.active { background: var(--accent); border-color: var(--accent); color: #fff; }
.custom-range-row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; padding-top: 10px; border-top: 1px solid var(--border); }
.custom-range-row label { display: flex; flex-direction: column; gap: 4px; font-size: 11px; font-weight: 600; color: var(--ink-muted); }
.custom-range-row input {
  padding: 6px 8px; border-radius: 7px; border: 1px solid var(--border);
  background: var(--surface-subtle); color: var(--ink); font-size: 12px; font-family: inherit;
}
.popover-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px; }

.ctrl-select, .ctrl-btn {
  height: 34px; padding: 0 11px; border-radius: 9px;
  border: 1px solid var(--border); background: var(--surface-subtle); color: var(--ink);
  font-size: 12px; font-weight: 600; cursor: pointer; font-family: inherit;
}
.ctrl-select { padding-right: 26px; }
.ctrl-btn { display: inline-flex; align-items: center; gap: 6px; }
.ctrl-btn:hover { border-color: var(--accent); }
.filter-chip {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 4px 10px; border-radius: 99px; font-size: 11.5px; font-weight: 600;
  background: color-mix(in srgb, var(--accent) 14%, transparent); color: var(--accent);
}
.filter-chip button { border: none; background: transparent; color: inherit; cursor: pointer; font-weight: 800; padding: 0; }

/* Main Container */
.container { max-width: 1440px; margin: 0 auto; padding: 22px 28px 48px; display: flex; flex-direction: column; gap: 18px; }
.error-box {
  display: none; padding: 12px 16px; border-radius: 10px;
  background: var(--bad-bg); border: 1px solid var(--bad); color: var(--bad); font-size: 13px; font-weight: 600;
}

/* KPI Grid */
.kpi-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 12px; }
@media (max-width: 1180px) { .kpi-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 640px) { .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.kpi-card {
  background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius);
  padding: 14px 16px 0; overflow: hidden; display: flex; flex-direction: column;
}
.kpi-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--ink-muted); }
.kpi-val { font-family: var(--font-head); font-size: 25px; font-weight: 800; letter-spacing: -0.02em; margin-top: 6px; }
.kpi-delta-row { display: flex; align-items: center; gap: 6px; margin-top: 6px; font-size: 11.5px; }
.delta-pill { display: inline-flex; align-items: center; gap: 3px; padding: 2px 7px; border-radius: 99px; font-weight: 700; font-size: 11px; }
.delta-pill.good { background: var(--good-bg); color: var(--good); }
.delta-pill.bad { background: var(--bad-bg); color: var(--bad); }
.delta-pill.flat { background: var(--surface-subtle); color: var(--ink-muted); }
.kpi-prev { color: var(--ink-muted); font-size: 11px; }
.kpi-spark { margin: 12px -16px 0; height: 38px; display: block; width: calc(100% + 32px); }

/* Cards & Sections */
.card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 18px 20px; }
.card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
.accent-rule { width: 32px; height: 3px; border-radius: 99px; background: var(--accent); margin-bottom: 8px; }
.card-title { margin: 0; font-family: var(--font-head); font-size: 16px; font-weight: 800; letter-spacing: -0.01em; }
.card-sub { margin: 3px 0 0; font-size: 12.5px; color: var(--ink-muted); }
.grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
@media (max-width: 960px) { .grid-2 { grid-template-columns: 1fr; } }

/* Chart */
.chart-wrap { position: relative; width: 100%; height: 270px; }
.chart-legend { display: flex; align-items: center; gap: 14px; font-size: 11.5px; color: var(--ink-muted); flex-wrap: wrap; }
.leg-item { display: inline-flex; align-items: center; gap: 6px; }
.leg-swatch { width: 10px; height: 10px; border-radius: 3px; display: inline-block; }
.leg-dash { width: 16px; height: 0; border-top: 2px dashed var(--ink-muted); display: inline-block; }
.chart-tooltip {
  position: absolute; pointer-events: none; display: none; z-index: 20;
  background: var(--header-bg); color: var(--header-ink);
  padding: 9px 12px; border-radius: 9px; font-size: 11.5px; line-height: 1.5;
  box-shadow: 0 10px 26px #0000003D; min-width: 170px;
}

/* Donut + Mix */
.mix-layout { display: grid; grid-template-columns: 168px 1fr; gap: 18px; align-items: center; }
@media (max-width: 600px) { .mix-layout { grid-template-columns: 1fr; } }
.mix-list { display: flex; flex-direction: column; gap: 10px; }
.mix-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 12.5px; }
.mix-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
.mix-dot { width: 9px; height: 9px; border-radius: 99px; flex-shrink: 0; }
.mix-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mix-right { display: flex; align-items: center; gap: 10px; flex-shrink: 0; }

/* Pacing */
.pacing-hero { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; margin-bottom: 12px; }
.pacing-big { font-family: var(--font-head); font-size: 28px; font-weight: 800; }
.pacing-track { position: relative; height: 14px; border-radius: 99px; background: var(--surface-subtle); border: 1px solid var(--border); overflow: hidden; margin-bottom: 14px; }
.pacing-mtd { position: absolute; left: 0; top: 0; bottom: 0; background: var(--accent); border-radius: 99px; }
.pacing-proj { position: absolute; top: 0; bottom: 0; background: repeating-linear-gradient(-45deg, color-mix(in srgb, var(--accent) 32%, transparent), color-mix(in srgb, var(--accent) 32%, transparent) 5px, transparent 5px, transparent 10px); }
.pacing-marker { position: absolute; top: -2px; bottom: -2px; width: 2px; background: var(--ink); }
.pacing-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.pacing-table td { padding: 7px 0; border-top: 1px solid var(--border); }
.pacing-table td:last-child { text-align: right; font-weight: 700; }

/* Tables */
.table-scroll { overflow-x: auto; }
table.data-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
table.data-table th {
  text-align: left; padding: 9px 10px; font-size: 11px; font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.05em; color: var(--ink-muted); border-bottom: 1px solid var(--border); cursor: pointer; white-space: nowrap;
}
table.data-table th.num, table.data-table td.num { text-align: right; }
table.data-table td { padding: 10px; border-bottom: 1px solid var(--border); vertical-align: middle; }
table.data-table tbody tr { transition: background 0.12s; }
table.data-table tbody tr:hover { background: var(--surface-subtle); }
table.data-table tbody tr.selected { background: color-mix(in srgb, var(--accent) 10%, transparent); }
.micro-bar { height: 3px; border-radius: 99px; background: var(--surface-subtle); margin-top: 4px; overflow: hidden; }
.micro-bar > span { display: block; height: 100%; background: var(--accent); border-radius: 99px; }

/* Post Performance Cards */
.post-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 14px; }
.pill-tabs { display: inline-flex; gap: 6px; flex-wrap: wrap; }
.pill-tab {
  padding: 5px 11px; border-radius: 99px; border: 1px solid var(--border);
  background: var(--surface-subtle); color: var(--ink-muted); font-size: 12px; font-weight: 600; cursor: pointer;
}
.pill-tab.active { background: var(--ink); border-color: var(--ink); color: var(--surface); }
.search-in {
  height: 34px; padding: 0 11px; border-radius: 9px; border: 1px solid var(--border);
  background: var(--surface-subtle); color: var(--ink); font-size: 12.5px; width: 220px; font-family: inherit;
}
.post-list { display: flex; flex-direction: column; gap: 10px; }
.post-card {
  display: grid; grid-template-columns: 32px 92px 1fr 130px auto; gap: 14px; align-items: center;
  padding: 10px 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface-subtle);
}
@media (max-width: 900px) { .post-card { grid-template-columns: 28px 72px 1fr; } }
.rank-badge {
  width: 28px; height: 28px; border-radius: 8px; display: inline-flex; align-items: center; justify-content: center;
  font-size: 11.5px; font-weight: 800; background: var(--surface); border: 1px solid var(--border); color: var(--ink-muted);
}
.rank-badge.top { background: color-mix(in srgb, var(--accent) 16%, transparent); border-color: var(--accent); color: var(--accent); }
.post-thumb {
  width: 92px; height: 52px; border-radius: 7px; overflow: hidden; background: var(--header-bg);
  display: flex; align-items: center; justify-content: center; color: #fff; font-weight: 800; font-size: 12px;
}
.post-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.post-title-link {
  font-size: 13px; font-weight: 700; line-height: 1.3;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.post-title-link:hover { color: var(--accent); }
.post-meta { margin-top: 4px; font-size: 11px; color: var(--ink-muted); display: flex; align-items: center; gap: 6px; }
.post-metrics { display: flex; align-items: center; gap: 14px; font-size: 12px; }
.pm-col { text-align: right; }
.pm-val { font-weight: 700; display: block; }
.pm-lbl { font-size: 10px; color: var(--ink-muted); text-transform: uppercase; }

/* Diagnostics */
.diag-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
@media (max-width: 860px) { .diag-grid { grid-template-columns: 1fr; } }
.diag-card {
  background: var(--surface); border: 1px solid var(--border); border-left-width: 4px;
  border-radius: var(--radius); padding: 14px 16px;
}
.diag-card.critical { border-left-color: var(--bad); }
.diag-card.warning { border-left-color: var(--warn); }
.diag-card.good { border-left-color: var(--good); }
.diag-card:has(details[open]) { grid-column: 1 / -1; }
.diag-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.diag-title { font-weight: 700; font-size: 13.5px; }
.diag-count { font-size: 11px; font-weight: 800; padding: 2px 8px; border-radius: 99px; background: var(--surface-subtle); }
.diag-desc { margin: 6px 0 0; font-size: 12px; color: var(--ink-muted); }
.diag-card details { margin-top: 10px; }
.diag-card summary { cursor: pointer; font-size: 12px; font-weight: 700; color: var(--accent); }

@media print {
  .control-bar, .hdr-btn, .ctrl-btn { display: none !important; }
  .card, .kpi-card, .diag-card { break-inside: avoid; }
}
</style>
</head>
<body>
<header class="report-header">
  <div class="header-left">
    ${logoHtml}
    ${logoHtml ? '<div class="header-divider"></div>' : ''}
    <div>
      <h1 class="report-title" id="hdr-title">${safeTitle}</h1>
      <p class="report-sub" id="hdr-sub">${safeSub}</p>
    </div>
  </div>
  <div class="header-right">
    <span class="live-stamp"><span class="live-dot"></span><span id="data-through">Loading live data…</span></span>
    <button type="button" class="hdr-btn" id="btn-refresh">↻ Refresh</button>
  </div>
</header>

<div class="control-bar">
  <div class="control-left">
    <div class="date-capsule" id="date-capsule">
      <button type="button" class="date-trigger" id="date-trigger">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
        <span id="date-label" class="tabular">Last 30 days</span>
        <span id="days-badge" class="days-pill tabular">30d</span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m6 9 6 6 6-6"/></svg>
      </button>
      <div class="capsule-sep"></div>
      <div class="compare-wrap">
        <span>vs.</span>
        <select id="compare-select" class="compare-select" aria-label="Comparison period">
          <option value="previous_period">Prior period</option>
          <option value="weekdays_matched">Same weekdays</option>
          <option value="none">No comparison</option>
        </select>
      </div>
      <div class="date-popover" id="date-popover">
        <div class="preset-grid" id="preset-grid">
          <button type="button" class="preset-btn" data-preset="last_7d">7D</button>
          <button type="button" class="preset-btn" data-preset="last_14d">14D</button>
          <button type="button" class="preset-btn active" data-preset="last_30d">30D</button>
          <button type="button" class="preset-btn" data-preset="last_90d">90D</button>
          <button type="button" class="preset-btn" data-preset="this_month">MTD</button>
          <button type="button" class="preset-btn" data-preset="last_month">Last Mo</button>
          <button type="button" class="preset-btn" data-preset="this_year">YTD</button>
        </div>
        <div class="custom-range-row">
          <label>Start date<input type="date" id="custom-from" /></label>
          <label>End date<input type="date" id="custom-to" /></label>
        </div>
        <div class="popover-actions">
          <button type="button" class="ctrl-btn" id="btn-close-pop">Close</button>
          <button type="button" class="ctrl-btn" id="btn-apply-custom" style="background:var(--accent);border-color:var(--accent);color:#fff;">Apply</button>
        </div>
      </div>
    </div>
    <span id="active-filter-chip" class="filter-chip" style="display:none;"></span>
  </div>

  <div class="control-right">
    <select id="platform-select" class="ctrl-select" style="display:none;" aria-label="Platform filter"></select>
    <select id="campaign-select" class="ctrl-select" style="display:none;" aria-label="Campaign filter"></select>
    <button type="button" class="ctrl-btn" id="btn-copy-link">Copy link</button>
  </div>
</div>

<main class="container">
  <div id="error-box" class="error-box"></div>
  <section id="kpi-grid" class="kpi-grid"></section>

  <section class="card">
    <div class="card-head">
      <div>
        <div class="accent-rule"></div>
        <h2 class="card-title" id="trend-title">Daily Performance</h2>
        <p class="card-sub" id="trend-sub">Primary volume & efficiency trend with comparison period overlay</p>
      </div>
      <div class="chart-legend" id="trend-legend"></div>
    </div>
    <div class="chart-wrap" id="trend-chart-wrap">
      <div id="chart-tooltip" class="chart-tooltip"></div>
    </div>
  </section>

  <div class="grid-2" id="bento-row">
    <section class="card">
      <div class="accent-rule"></div>
      <h2 class="card-title">Channel Mix</h2>
      <p class="card-sub" id="mix-sub">Share across connected platforms</p>
      <div class="mix-layout" style="margin-top:14px;" id="mix-content"></div>
    </section>
    <section class="card" id="right-bento-card">
      <div class="accent-rule"></div>
      <h2 class="card-title" id="right-bento-title">Monthly Pacing</h2>
      <p class="card-sub" id="right-bento-sub">Month-to-date run rate vs. prior month</p>
      <div id="right-bento-content" style="margin-top:14px;"></div>
    </section>
  </div>

  <section class="card" id="posts-section" style="display:none;">
    <div class="card-head">
      <div>
        <div class="accent-rule"></div>
        <h2 class="card-title">Post Performance by Channel</h2>
        <p class="card-sub">Individual videos, Shorts, Reels & posts ranked by performance</p>
      </div>
      <div class="pill-tabs" id="post-view-toggle">
        <button type="button" class="pill-tab active" data-view="cards">Cards</button>
        <button type="button" class="pill-tab" data-view="table">Table</button>
      </div>
    </div>
    <div class="post-toolbar">
      <div class="pill-tabs" id="post-channel-tabs"></div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <input type="search" id="post-search" class="search-in" placeholder="Search posts…" />
        <select id="post-sort" class="ctrl-select">
          <option value="views">Sort: Views</option>
          <option value="engagements">Sort: Engagements</option>
          <option value="engagementRate">Sort: Eng. Rate</option>
          <option value="likes">Sort: Likes</option>
          <option value="shares">Sort: Shares</option>
        </select>
      </div>
    </div>
    <div id="posts-container"></div>
    <div id="posts-more-wrap" style="margin-top:12px;text-align:center;"></div>
  </section>

  <section class="card" id="campaigns-section" style="display:none;">
    <div class="card-head">
      <div>
        <div class="accent-rule"></div>
        <h2 class="card-title" id="camp-title">Campaign Performance</h2>
        <p class="card-sub">Click any row to cross-filter the report</p>
      </div>
      <input type="search" id="camp-search" class="search-in" placeholder="Filter campaigns…" />
    </div>
    <div class="table-scroll" id="camp-table-wrap"></div>
  </section>

  <section id="diag-section" style="display:none;">
    <div style="margin-bottom:10px;">
      <div class="accent-rule"></div>
      <h2 class="card-title">Account Health Diagnostics</h2>
    </div>
    <div class="diag-grid" id="diag-grid"></div>
  </section>
</main>

<script>
(function () {
  var TEMPLATE_MODE = ${JSON.stringify(modeTag)};
  var PALETTE = ${JSON.stringify(t.palette)};
  var SOURCE_LABELS = {
    meta_ads: 'Meta Ads', google_ads: 'Google Ads', microsoft_ads: 'Microsoft Ads',
    tiktok_ads: 'TikTok Ads', linkedin_ads: 'LinkedIn Ads', ga4: 'GA4',
    google_search_console: 'Search Console', youtube_analytics: 'YouTube',
    meta_organic: 'Instagram & FB', linkedin_organic: 'LinkedIn Organic',
    shopify: 'Shopify', woocommerce: 'WooCommerce', stripe: 'Stripe',
    hubspot: 'HubSpot', klaviyo: 'Klaviyo', mailchimp: 'Mailchimp',
    callrail: 'CallRail', google_business_profile: 'Google Business',
    pinterest_ads: 'Pinterest Ads', snapchat_ads: 'Snapchat Ads',
    reddit_ads: 'Reddit Ads', amazon_ads: 'Amazon Ads', amazon_dsp: 'Amazon DSP',
    apple_ads: 'Apple Ads', adroll: 'AdRoll', stackadapt: 'StackAdapt',
    chatgpt_ads: 'ChatGPT Ads', sfmc: 'SFMC', siteimprove: 'Siteimprove',
    google_sheets_source: 'Sheets / Offline', dv360: 'Google DV360',
    the_trade_desk: 'The Trade Desk', tiktok_organic: 'TikTok Organic',
    invoca: 'Invoca', calltrackingmetrics: 'CallTrackingMetrics'
  };

  var state = {
    datePreset: 'last_30d',
    dateFrom: null,
    dateTo: null,
    compareMode: 'previous_period',
    source: '',
    campaign: '',
    postChannel: 'all',
    postView: 'cards',
    postSearch: '',
    postSort: 'views',
    postLimit: 12,
    campSearch: '',
    campSort: 'spend',
    campDir: 'desc',
    data: null,
    geoRows: []
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function fmtDateShort(iso) {
    if (!iso) return '';
    var d = new Date(iso + 'T00:00:00Z');
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  }
  function fmtDateRange(from, to) {
    if (!from || !to) return 'Last 30 days';
    var f = new Date(from + 'T00:00:00Z');
    var t = new Date(to + 'T00:00:00Z');
    if (isNaN(f.getTime()) || isNaN(t.getTime())) return from + ' - ' + to;
    return fmtDateShort(from) + ' - ' + fmtDateShort(to) + ', ' + t.getUTCFullYear();
  }
  function channelOfPost(p) {
    var src = String(p.source || '');
    var fmt = String(p.format || '');
    if (src === 'youtube_analytics' || /youtube/i.test(fmt)) return 'YouTube';
    if (/facebook/i.test(fmt)) return 'Facebook';
    if (/instagram/i.test(fmt)) return 'Instagram';
    return SOURCE_LABELS[src] || src || 'Social';
  }
  function isOrganicReport(d) {
    if (TEMPLATE_MODE === 'social_video') return true;
    var srcs = (d.meta && d.meta.availableSources) || [];
    return d.kpis.spend === 0 && (d.byContent && d.byContent.length > 0 || srcs.indexOf('youtube_analytics') >= 0 || srcs.indexOf('meta_organic') >= 0);
  }
  function isTrafficReport(d) {
    if (TEMPLATE_MODE === 'traffic_seo') return true;
    return d.kpis.spend === 0 && d.kpis.sessions > 0 && !(d.byContent && d.byContent.length > 0);
  }

  function renderSparkline(values, color) {
    if (!values || values.length < 2) return '<svg class="kpi-spark" viewBox="0 0 120 38"></svg>';
    var max = Math.max.apply(null, values);
    var min = Math.min.apply(null, values);
    var span = (max - min) || 1;
    var pts = values.map(function (v, i) {
      var x = (i / (values.length - 1)) * 120;
      var y = 34 - ((v - min) / span) * 28;
      return x.toFixed(1) + ',' + y.toFixed(1);
    });
    var area = '0,38 ' + pts.join(' ') + ' 120,38';
    return '<svg class="kpi-spark" viewBox="0 0 120 38" preserveAspectRatio="none">' +
      '<polygon points="' + area + '" fill="' + color + '" fill-opacity="0.12"></polygon>' +
      '<polyline points="' + pts.join(' ') + '" fill="none" stroke="' + color + '" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"></polyline>' +
      '</svg>';
  }

  function renderKpis(d) {
    var k = d.kpis || {};
    var p = d.previousKpis || {};
    var series = d.byDate || [];
    var org = isOrganicReport(d);
    var traf = isTrafficReport(d);
    var accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#FA6F61';

    var defs = org
      ? [
          { label: 'Views / Impr.', cur: k.impressions || k.videoViews, prev: p.impressions || p.videoViews, fmt: UNO.format.compact, key: 'impressions' },
          { label: 'Reach', cur: k.reach, prev: p.reach, fmt: UNO.format.compact, key: 'reach' },
          { label: 'Engagements', cur: k.engagements || k.clicks, prev: p.engagements || p.clicks, fmt: UNO.format.compact, key: 'engagements' },
          { label: 'Eng. Rate', cur: k.engagementRate, prev: p.engagementRate, fmt: function (v) { return UNO.format.percent(v, 2); }, key: 'engagementRate' },
          { label: 'Video Views', cur: k.videoViews || k.impressions, prev: p.videoViews || p.impressions, fmt: UNO.format.compact, key: 'impressions' },
          { label: 'New Followers', cur: k.follows || k.conversions, prev: p.follows || p.conversions, fmt: UNO.format.compact, key: 'follows' }
        ]
      : traf
      ? [
          { label: 'Sessions', cur: k.sessions, prev: p.sessions, fmt: UNO.format.compact, key: 'sessions' },
          { label: 'Users', cur: k.users, prev: p.users, fmt: UNO.format.compact, key: 'users' },
          { label: 'Pageviews', cur: k.pageviews, prev: p.pageviews, fmt: UNO.format.compact, key: 'pageviews' },
          { label: 'Clicks', cur: k.clicks, prev: p.clicks, fmt: UNO.format.compact, key: 'clicks' },
          { label: 'CTR', cur: k.ctr, prev: p.ctr, fmt: function (v) { return UNO.format.percent(v, 2); }, key: 'ctr' },
          { label: 'Conversions', cur: k.conversions, prev: p.conversions, fmt: UNO.format.compact, key: 'conversions' }
        ]
      : [
          { label: 'Total Spend', cur: k.spend, prev: p.spend, fmt: UNO.format.currency, key: 'spend' },
          { label: 'Conversions', cur: k.conversions, prev: p.conversions, fmt: UNO.format.compact, key: 'conversions' },
          { label: 'Cost / Conv', cur: k.cpa, prev: p.cpa, fmt: UNO.format.currency, key: 'cpa', invert: true },
          { label: 'Clicks', cur: k.clicks, prev: p.clicks, fmt: UNO.format.compact, key: 'clicks' },
          { label: 'CTR', cur: k.ctr, prev: p.ctr, fmt: function (v) { return UNO.format.percent(v, 2); }, key: 'ctr' },
          { label: k.revenue > 0 ? 'ROAS' : 'Impressions', cur: k.revenue > 0 ? k.roas : k.impressions, prev: k.revenue > 0 ? p.roas : p.impressions, fmt: k.revenue > 0 ? UNO.format.ratio : UNO.format.compact, key: k.revenue > 0 ? 'roas' : 'impressions' }
        ];

    $('kpi-grid').innerHTML = defs.map(function (m) {
      var dl = UNO.format.delta(m.cur, m.prev);
      var cls = 'flat';
      if (state.compareMode !== 'none' && dl.direction !== 'flat') {
        var isGood = m.invert ? dl.direction === 'down' : dl.direction === 'up';
        cls = isGood ? 'good' : 'bad';
      }
      var arrow = dl.direction === 'up' ? '▲' : dl.direction === 'down' ? '▼' : '•';
      var sparkVals = series.map(function (r) { return Number(r[m.key] || 0); });
      return '<div class="kpi-card">' +
        '<div class="kpi-label">' + esc(m.label) + '</div>' +
        '<div class="kpi-val tabular">' + esc(m.fmt(m.cur)) + '</div>' +
        '<div class="kpi-delta-row">' +
          (state.compareMode === 'none'
            ? '<span class="kpi-prev">Selected period</span>'
            : '<span class="delta-pill ' + cls + ' tabular">' + arrow + ' ' + esc(dl.label) + '</span><span class="kpi-prev tabular">was ' + esc(m.fmt(m.prev)) + '</span>') +
        '</div>' +
        renderSparkline(sparkVals, accent) +
      '</div>';
    }).join('');
  }

  function renderComboChart(d) {
    var rows = d.byDate || [];
    var prevRows = d.previousByDate || [];
    var wrap = $('trend-chart-wrap');
    var org = isOrganicReport(d);
    var traf = isTrafficReport(d);
    var barKey = org ? 'engagements' : traf ? 'conversions' : 'conversions';
    var barLabel = org ? 'Engagements' : 'Conversions';
    var lineKey = org ? 'impressions' : traf ? 'sessions' : 'spend';
    var lineLabel = org ? 'Views / Impr.' : traf ? 'Sessions' : 'Spend';
    var lineFmt = org || traf ? UNO.format.compact : UNO.format.currency;

    $('trend-title').textContent = org ? 'Daily Reach & Engagement Momentum' : traf ? 'Daily Sessions & Conversions' : 'Daily Spend & Conversions';
    $('trend-sub').textContent = barLabel + ' (bars) & ' + lineLabel + ' (line) with prior-period overlay';
    $('trend-legend').innerHTML =
      '<span class="leg-item"><span class="leg-swatch" style="background:var(--accent-2);opacity:0.75"></span>' + esc(barLabel) + '</span>' +
      '<span class="leg-item"><span class="leg-swatch" style="background:var(--accent)"></span>' + esc(lineLabel) + '</span>' +
      (state.compareMode !== 'none' ? '<span class="leg-item"><span class="leg-dash"></span>Prior period</span>' : '');

    if (rows.length === 0) {
      wrap.innerHTML = '<div style="padding:80px 0;text-align:center;color:var(--ink-muted);font-size:13px;">No daily trend data in this date range.</div>';
      return;
    }

    var W = 960, H = 260, padL = 56, padR = 56, padT = 16, padB = 30;
    var plotW = W - padL - padR, plotH = H - padT - padB;
    var maxBar = Math.max(1, Math.max.apply(null, rows.map(function (r) { return Number(r[barKey] || 0); })));
    var maxLineCur = Math.max.apply(null, rows.map(function (r) { return Number(r[lineKey] || 0); }));
    var maxLinePrev = state.compareMode !== 'none' && prevRows.length ? Math.max.apply(null, prevRows.map(function (r) { return Number(r[lineKey] || 0); })) : 0;
    var maxLine = Math.max(1, maxLineCur, maxLinePrev);
    var step = plotW / Math.max(1, rows.length);
    var barW = Math.max(4, Math.min(22, step * 0.56));

    var gridHtml = '';
    for (var g = 0; g <= 4; g++) {
      var gy = padT + (plotH * g) / 4;
      var lVal = maxBar * (1 - g / 4);
      var rVal = maxLine * (1 - g / 4);
      gridHtml += '<line x1="' + padL + '" y1="' + gy.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + gy.toFixed(1) + '" stroke="var(--border)" stroke-dasharray="3,3" />' +
        '<text x="' + (padL - 8) + '" y="' + (gy + 4).toFixed(1) + '" text-anchor="end" font-size="10.5" fill="var(--ink-muted)">' + esc(UNO.format.compact(lVal)) + '</text>' +
        '<text x="' + (W - padR + 8) + '" y="' + (gy + 4).toFixed(1) + '" text-anchor="start" font-size="10.5" fill="var(--ink-muted)">' + esc(lineFmt(rVal)) + '</text>';
    }

    var barsHtml = '', linePts = [], prevPts = [], dotsHtml = '', labelsHtml = '', hitHtml = '';
    var labelEvery = Math.max(1, Math.ceil(rows.length / 8));
    rows.forEach(function (r, i) {
      var cx = padL + step * i + step / 2;
      var bv = Number(r[barKey] || 0);
      var bh = (bv / maxBar) * plotH;
      barsHtml += '<rect x="' + (cx - barW / 2).toFixed(1) + '" y="' + (padT + plotH - bh).toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + Math.max(0, bh).toFixed(1) + '" rx="3" fill="var(--accent-2)" fill-opacity="0.32" />';

      var lv = Number(r[lineKey] || 0);
      var ly = padT + plotH - (lv / maxLine) * plotH;
      linePts.push(cx.toFixed(1) + ',' + ly.toFixed(1));
      dotsHtml += '<circle cx="' + cx.toFixed(1) + '" cy="' + ly.toFixed(1) + '" r="3" fill="var(--accent)" />';

      if (state.compareMode !== 'none' && prevRows[i]) {
        var pv = Number(prevRows[i][lineKey] || 0);
        var py = padT + plotH - (pv / maxLine) * plotH;
        prevPts.push(cx.toFixed(1) + ',' + py.toFixed(1));
      }
      if (i % labelEvery === 0 || i === rows.length - 1) {
        labelsHtml += '<text x="' + cx.toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="10.5" fill="var(--ink-muted)">' + esc(fmtDateShort(r.date)) + '</text>';
      }
      hitHtml += '<rect data-idx="' + i + '" x="' + (padL + step * i).toFixed(1) + '" y="' + padT + '" width="' + step.toFixed(1) + '" height="' + plotH + '" fill="transparent" style="cursor:crosshair" />';
    });

    wrap.innerHTML =
      '<div id="chart-tooltip" class="chart-tooltip"></div>' +
      '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:100%;display:block;" preserveAspectRatio="none">' +
        gridHtml +
        barsHtml +
        (prevPts.length > 1 ? '<polyline points="' + prevPts.join(' ') + '" fill="none" stroke="var(--ink-muted)" stroke-width="1.6" stroke-dasharray="4,4" stroke-opacity="0.7" />' : '') +
        (linePts.length > 1 ? '<polyline points="' + linePts.join(' ') + '" fill="none" stroke="var(--accent)" stroke-width="2.4" stroke-linejoin="round" />' : '') +
        dotsHtml + labelsHtml + hitHtml +
      '</svg>';

    var tt = $('chart-tooltip');
    wrap.querySelectorAll('rect[data-idx]').forEach(function (el) {
      el.addEventListener('mousemove', function (e) {
        var i = Number(el.getAttribute('data-idx'));
        var r = rows[i];
        var pr = prevRows[i];
        var rect = wrap.getBoundingClientRect();
        tt.innerHTML =
          '<div style="font-weight:700;margin-bottom:4px;">' + esc(fmtDateShort(r.date)) + '</div>' +
          '<div>' + esc(lineLabel) + ': <strong>' + esc(lineFmt(r[lineKey] || 0)) + '</strong></div>' +
          (state.compareMode !== 'none' && pr ? '<div style="opacity:0.75">Prior: ' + esc(lineFmt(pr[lineKey] || 0)) + '</div>' : '') +
          '<div>' + esc(barLabel) + ': <strong>' + esc(UNO.format.compact(r[barKey] || 0)) + '</strong></div>';
        tt.style.display = 'block';
        var x = e.clientX - rect.left + 14;
        if (x + 190 > rect.width) x = e.clientX - rect.left - 190;
        tt.style.left = Math.max(8, x) + 'px';
        tt.style.top = Math.max(8, e.clientY - rect.top - 24) + 'px';
      });
      el.addEventListener('mouseleave', function () { tt.style.display = 'none'; });
    });
  }

  function renderBento(d) {
    var sources = d.bySource || [];
    var org = isOrganicReport(d);
    var metricKey = org ? 'impressions' : (d.kpis.spend > 0 ? 'spend' : 'sessions');
    var metricFmt = metricKey === 'spend' ? UNO.format.currency : UNO.format.compact;
    var total = sources.reduce(function (s, x) { return s + Number(x[metricKey] || 0); }, 0);
    var r = 56, circ = 2 * Math.PI * r, offset = 0;

    var segs = sources.map(function (s, idx) {
      var val = Number(s[metricKey] || 0);
      var pct = total > 0 ? val / total : 0;
      var len = pct * circ;
      var col = PALETTE[idx % PALETTE.length];
      var seg = '<circle cx="76" cy="76" r="' + r + '" fill="none" stroke="' + col + '" stroke-width="20" stroke-dasharray="' + len.toFixed(1) + ' ' + circ.toFixed(1) + '" stroke-dashoffset="' + (-offset).toFixed(1) + '" transform="rotate(-90 76 76)" />';
      offset += len;
      return seg;
    }).join('');

    var listHtml = sources.length === 0
      ? '<div style="color:var(--ink-muted);font-size:12.5px;">No platform breakdown yet.</div>'
      : sources.map(function (s, idx) {
          var val = Number(s[metricKey] || 0);
          var pct = total > 0 ? (val / total) * 100 : 0;
          var col = PALETTE[idx % PALETTE.length];
          return '<div class="mix-row">' +
            '<div class="mix-left"><span class="mix-dot" style="background:' + col + '"></span><span class="mix-name">' + esc(SOURCE_LABELS[s.source] || s.source) + '</span></div>' +
            '<div class="mix-right tabular"><strong>' + esc(metricFmt(val)) + '</strong><span style="color:var(--ink-muted);min-width:40px;text-align:right;">' + pct.toFixed(0) + '%</span></div>' +
          '</div>';
        }).join('');

    $('mix-content').innerHTML =
      '<svg width="152" height="152" viewBox="0 0 152 152" style="margin:0 auto;display:block;">' +
        '<circle cx="76" cy="76" r="' + r + '" fill="none" stroke="var(--surface-subtle)" stroke-width="20" />' +
        segs +
        '<text x="76" y="72" text-anchor="middle" font-size="16" font-weight="800" fill="var(--ink)">' + esc(metricFmt(total)) + '</text>' +
        '<text x="76" y="90" text-anchor="middle" font-size="10.5" fill="var(--ink-muted)">Total</text>' +
      '</svg>' +
      '<div class="mix-list">' + listHtml + '</div>';

    var rightTitle = $('right-bento-title');
    var rightSub = $('right-bento-sub');
    var rightBody = $('right-bento-content');

    if (d.pacing && d.pacing.mtdSpend > 0) {
      var pc = d.pacing;
      rightTitle.textContent = 'Monthly Spend Pacing';
      rightSub.textContent = pc.monthLabel + ' · Day ' + pc.daysElapsed + ' of ' + pc.daysInMonth;
      var maxScale = Math.max(1, pc.projectedSpend, pc.priorMonthSpend, pc.mtdSpend) * 1.08;
      var mtdW = Math.min(100, (pc.mtdSpend / maxScale) * 100);
      var projW = Math.min(100 - mtdW, ((pc.projectedSpend - pc.mtdSpend) / maxScale) * 100);
      var markL = Math.min(98, (pc.priorMonthSpend / maxScale) * 100);
      rightBody.innerHTML =
        '<div class="pacing-hero"><span class="pacing-big tabular">' + esc(UNO.format.currency(pc.mtdSpend)) + '</span><span style="font-size:12px;color:var(--ink-muted)">Proj. ' + esc(UNO.format.currency(pc.projectedSpend)) + '</span></div>' +
        '<div class="pacing-track"><div class="pacing-mtd" style="width:' + mtdW.toFixed(1) + '%"></div><div class="pacing-proj" style="left:' + mtdW.toFixed(1) + '%;width:' + Math.max(0, projW).toFixed(1) + '%"></div>' +
        (pc.priorMonthSpend > 0 ? '<div class="pacing-marker" style="left:' + markL.toFixed(1) + '%" title="Prior Month"></div>' : '') + '</div>' +
        '<table class="pacing-table tabular">' +
          '<tr><td>Daily Run Rate</td><td>' + esc(UNO.format.currency(pc.dailyRunRate)) + '/day</td></tr>' +
          '<tr><td>Projected ' + esc(pc.monthLabel) + '</td><td>' + esc(UNO.format.currency(pc.projectedSpend)) + '</td></tr>' +
          '<tr><td>Prior Month (' + esc(pc.priorMonthLabel) + ')</td><td>' + esc(UNO.format.currency(pc.priorMonthSpend)) + '</td></tr>' +
        '</table>';
    } else if (state.geoRows.length > 0) {
      rightTitle.textContent = 'Top Audience Regions';
      rightSub.textContent = 'Leading countries by views & reach';
      var maxG = Math.max(1, Number(state.geoRows[0].impressions || state.geoRows[0].users || 1));
      rightBody.innerHTML = '<div class="mix-list">' + state.geoRows.slice(0, 7).map(function (g) {
        var val = Number(g.impressions || g.users || 0);
        var w = Math.max(4, (val / maxG) * 100);
        return '<div><div class="mix-row"><span class="mix-name">' + esc(g.dimension_1 || 'Unknown') + '</span><strong class="tabular">' + esc(UNO.format.compact(val)) + '</strong></div>' +
          '<div class="micro-bar"><span style="width:' + w.toFixed(1) + '%"></span></div></div>';
      }).join('') + '</div>';
    } else {
      rightTitle.textContent = 'Account Scorecard';
      rightSub.textContent = 'Connected account summary';
      rightBody.innerHTML = '<div class="mix-list">' + (d.byAccount || []).slice(0, 6).map(function (a) {
        return '<div class="mix-row"><span class="mix-name">' + esc(a.accountName || a.accountId) + '</span><strong class="tabular">' + esc(metricFmt(a[metricKey] || a.impressions || 0)) + '</strong></div>';
      }).join('') + '</div>';
    }
  }

  function renderPosts(d) {
    var all = d.byContent || [];
    var sec = $('posts-section');
    if (all.length === 0) { sec.style.display = 'none'; return; }
    sec.style.display = 'block';

    var counts = { all: all.length };
    all.forEach(function (p) {
      var ch = channelOfPost(p);
      counts[ch] = (counts[ch] || 0) + 1;
    });
    var channels = ['all'].concat(Object.keys(counts).filter(function (k) { return k !== 'all'; }));
    $('post-channel-tabs').innerHTML = channels.map(function (ch) {
      var label = ch === 'all' ? 'All' : ch;
      return '<button type="button" class="pill-tab ' + (state.postChannel === ch ? 'active' : '') + '" data-ch="' + esc(ch) + '">' + esc(label) + ' ' + counts[ch] + '</button>';
    }).join('');

    var q = state.postSearch.trim().toLowerCase();
    var filtered = all.filter(function (p) {
      if (state.postChannel !== 'all' && channelOfPost(p) !== state.postChannel) return false;
      if (q && String(p.title || '').toLowerCase().indexOf(q) === -1 && String(p.format || '').toLowerCase().indexOf(q) === -1) return false;
      return true;
    }).sort(function (a, b) { return Number(b[state.postSort] || 0) - Number(a[state.postSort] || 0); });

    var visible = filtered.slice(0, state.postLimit);
    var topViews = Math.max(1, visible.length ? Number(visible[0].views || visible[0].impressions || 1) : 1);

    if (state.postView === 'cards') {
      $('posts-container').innerHTML = '<div class="post-list">' + visible.map(function (p, i) {
        var ch = channelOfPost(p);
        var mono = ch === 'YouTube' ? 'YT' : ch === 'Instagram' ? 'IG' : ch === 'Facebook' ? 'FB' : ch.slice(0, 2).toUpperCase();
        var views = Number(p.views || p.impressions || 0);
        var barW = Math.max(3, (views / topViews) * 100);
        var thumbInner = p.thumbnailUrl
          ? '<img src="' + esc(p.thumbnailUrl) + '" alt="" data-mono="' + esc(mono) + '" referrerpolicy="no-referrer" loading="lazy" onerror="this.parentElement.textContent=this.dataset.mono" />'
          : mono;
        var titleEl = p.url
          ? '<a class="post-title-link" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">' + esc(p.title || 'Untitled post') + ' ↗</a>'
          : '<div class="post-title-link">' + esc(p.title || 'Untitled post') + '</div>';
        return '<div class="post-card">' +
          '<span class="rank-badge ' + (i < 3 ? 'top' : '') + '">#' + (i + 1) + '</span>' +
          (p.url ? '<a class="post-thumb" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">' + thumbInner + '</a>' : '<div class="post-thumb">' + thumbInner + '</div>') +
          '<div style="min-width:0;">' + titleEl + '<div class="post-meta"><span>' + esc(ch) + '</span><span>·</span><span>' + esc(p.format || ch) + '</span></div></div>' +
          '<div><div class="tabular" style="font-weight:800;font-size:14px;">' + esc(UNO.format.compact(views)) + ' <span style="font-size:10.5px;font-weight:600;color:var(--ink-muted);">views</span></div><div class="micro-bar"><span style="width:' + barW.toFixed(1) + '%"></span></div></div>' +
          '<div class="post-metrics tabular">' +
            '<div class="pm-col"><span class="pm-val">' + esc(UNO.format.compact(p.engagements || 0)) + '</span><span class="pm-lbl">Eng.</span></div>' +
            '<div class="pm-col"><span class="pm-val">' + esc(UNO.format.percent(p.engagementRate || 0, 1)) + '</span><span class="pm-lbl">Rate</span></div>' +
            '<div class="pm-col"><span class="pm-val">' + esc(UNO.format.compact(p.likes || 0)) + '</span><span class="pm-lbl">Likes</span></div>' +
            '<div class="pm-col"><span class="pm-val">' + esc(UNO.format.compact(p.shares || 0)) + '</span><span class="pm-lbl">Shares</span></div>' +
          '</div>' +
        '</div>';
      }).join('') + '</div>';
    } else {
      $('posts-container').innerHTML = '<div class="table-scroll"><table class="data-table tabular">' +
        '<thead><tr><th>Post</th><th>Channel</th><th class="num">Views</th><th class="num">Engagements</th><th class="num">Eng. Rate</th><th class="num">Likes</th><th class="num">Comments</th><th class="num">Shares</th></tr></thead><tbody>' +
        visible.map(function (p) {
          var ch = channelOfPost(p);
          return '<tr><td>' + (p.url ? '<a class="post-title-link" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">' + esc(p.title) + ' ↗</a>' : esc(p.title)) + '</td>' +
            '<td>' + esc(p.format || ch) + '</td><td class="num"><strong>' + esc(UNO.format.compact(p.views || p.impressions || 0)) + '</strong></td>' +
            '<td class="num">' + esc(UNO.format.compact(p.engagements || 0)) + '</td><td class="num">' + esc(UNO.format.percent(p.engagementRate || 0, 2)) + '</td>' +
            '<td class="num">' + esc(UNO.format.compact(p.likes || 0)) + '</td><td class="num">' + esc(UNO.format.compact(p.comments || 0)) + '</td><td class="num">' + esc(UNO.format.compact(p.shares || 0)) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }

    $('posts-more-wrap').innerHTML = filtered.length > visible.length
      ? '<button type="button" class="ctrl-btn" id="btn-more-posts">Show more (' + visible.length + ' of ' + filtered.length + ')</button>'
      : '';
    var moreBtn = $('btn-more-posts');
    if (moreBtn) moreBtn.onclick = function () { state.postLimit += 20; renderPosts(d); };
  }

  function renderCampaigns(d) {
    var camps = d.byCampaign || [];
    var sec = $('campaigns-section');
    if (camps.length === 0) { sec.style.display = 'none'; return; }
    sec.style.display = 'block';
    var org = isOrganicReport(d);
    $('camp-title').textContent = org ? 'Content & Channel Breakdown' : 'Campaign Performance';

    var q = state.campSearch.trim().toLowerCase();
    var rows = camps.filter(function (c) {
      return !q || String(c.campaign || '').toLowerCase().indexOf(q) !== -1;
    }).sort(function (a, b) {
      var av = Number(a[state.campSort] || 0), bv = Number(b[state.campSort] || 0);
      return state.campDir === 'asc' ? av - bv : bv - av;
    }).slice(0, 40);

    $('camp-table-wrap').innerHTML = '<table class="data-table tabular">' +
      '<thead><tr>' +
        '<th>Campaign / Channel</th><th>Platform</th>' +
        (org
          ? '<th class="num" data-sort="impressions">Views / Impr.</th><th class="num" data-sort="reach">Reach</th><th class="num" data-sort="engagements">Engagements</th><th class="num" data-sort="engagementRate">Eng. Rate</th>'
          : '<th class="num" data-sort="spend">Spend</th><th class="num" data-sort="impressions">Impr.</th><th class="num" data-sort="clicks">Clicks</th><th class="num" data-sort="ctr">CTR</th><th class="num" data-sort="conversions">Conv.</th><th class="num" data-sort="cpa">CPA</th>') +
      '</tr></thead><tbody>' +
      rows.map(function (c) {
        var sel = state.campaign && state.campaign === c.campaign ? 'selected' : '';
        return '<tr class="' + sel + '" data-camp="' + esc(c.campaign) + '" style="cursor:pointer;">' +
          '<td style="font-weight:600;max-width:300px;">' + esc(c.campaign) + '</td>' +
          '<td>' + esc(SOURCE_LABELS[c.source] || c.source) + '</td>' +
          (org
            ? '<td class="num"><strong>' + esc(UNO.format.compact(c.impressions)) + '</strong></td><td class="num">' + esc(UNO.format.compact(c.reach)) + '</td><td class="num">' + esc(UNO.format.compact(c.engagements)) + '</td><td class="num">' + esc(UNO.format.percent(c.engagementRate, 2)) + '</td>'
            : '<td class="num"><strong>' + esc(UNO.format.currency(c.spend)) + '</strong><div class="micro-bar"><span style="width:' + Math.min(100, c.spendSharePct || 0).toFixed(1) + '%"></span></div></td><td class="num">' + esc(UNO.format.compact(c.impressions)) + '</td><td class="num">' + esc(UNO.format.compact(c.clicks)) + '</td><td class="num">' + esc(UNO.format.percent(c.ctr, 2)) + '</td><td class="num">' + esc(UNO.format.compact(c.conversions)) + '</td><td class="num">' + esc(UNO.format.currency(c.cpa)) + '</td>') +
        '</tr>';
      }).join('') + '</tbody></table>';

    $('camp-table-wrap').querySelectorAll('tbody tr').forEach(function (tr) {
      tr.addEventListener('click', function () {
        var cName = tr.getAttribute('data-camp') || '';
        state.campaign = state.campaign === cName ? '' : cName;
        loadReport();
      });
    });
  }

  function renderDiagnostics(d) {
    var diags = d.diagnostics || [];
    var sec = $('diag-section');
    if (d.kpis.spend <= 0 || diags.length === 0) { sec.style.display = 'none'; return; }
    sec.style.display = 'block';
    $('diag-grid').innerHTML = diags.map(function (dg) {
      var details = dg.items && dg.items.length
        ? '<details><summary>Inspect ' + dg.items.length + ' campaign' + (dg.items.length === 1 ? '' : 's') + '</summary>' +
            '<div class="table-scroll" style="margin-top:8px;"><table class="data-table tabular"><thead><tr><th>Campaign</th><th class="num">Spend</th><th class="num">Conv.</th><th class="num">CPA</th></tr></thead><tbody>' +
            dg.items.slice(0, 10).map(function (it) {
              return '<tr><td>' + esc(it.campaign) + '</td><td class="num">' + esc(UNO.format.currency(it.spend)) + '</td><td class="num">' + esc(UNO.format.compact(it.conversions)) + '</td><td class="num">' + esc(UNO.format.currency(it.cpa)) + '</td></tr>';
            }).join('') + '</tbody></table></div></details>'
        : '';
      return '<div class="diag-card ' + esc(dg.severity) + '">' +
        '<div class="diag-head"><span class="diag-title">' + esc(dg.title) + '</span><span class="diag-count tabular">' + dg.count + '</span></div>' +
        '<p class="diag-desc">' + esc(dg.description) + '</p>' + details + '</div>';
    }).join('');
  }

  function syncToolbar(d) {
    var dr = (d.meta && d.meta.dateRange) || {};
    $('data-through').textContent = 'Updated ' + (d.meta && d.meta.dataThrough ? d.meta.dataThrough : dr.to || '');
    $('date-label').textContent = fmtDateRange(dr.from, dr.to);
    $('days-badge').textContent = (dr.days || 30) + 'd';
    if (dr.from) $('custom-from').value = dr.from;
    if (dr.to) $('custom-to').value = dr.to;

    var cmpSel = $('compare-select');
    var prevLabel = dr.previousFrom && dr.previousTo ? ' (' + fmtDateShort(dr.previousFrom) + ' - ' + fmtDateShort(dr.previousTo) + ')' : '';
    cmpSel.options[0].textContent = 'Prior ' + (dr.days || 30) + 'd' + prevLabel;
    cmpSel.value = state.compareMode;

    var srcs = (d.meta && d.meta.availableSources) || [];
    var pSel = $('platform-select');
    if (srcs.length > 1) {
      pSel.style.display = 'inline-block';
      pSel.innerHTML = '<option value="">All platforms</option>' + srcs.map(function (s) {
        return '<option value="' + esc(s) + '"' + (state.source === s ? ' selected' : '') + '>' + esc(SOURCE_LABELS[s] || s) + '</option>';
      }).join('');
    } else {
      pSel.style.display = 'none';
    }

    var camps = (d.meta && d.meta.availableCampaigns) || [];
    var cSel = $('campaign-select');
    if (camps.length > 1) {
      cSel.style.display = 'inline-block';
      cSel.innerHTML = '<option value="">All campaigns</option>' + camps.slice(0, 60).map(function (c) {
        return '<option value="' + esc(c) + '"' + (state.campaign === c ? ' selected' : '') + '>' + esc(c.slice(0, 40)) + '</option>';
      }).join('');
    } else {
      cSel.style.display = 'none';
    }

    var chip = $('active-filter-chip');
    if (state.campaign) {
      chip.style.display = 'inline-flex';
      chip.innerHTML = '<span>' + esc(state.campaign.slice(0, 28)) + '</span><button type="button" id="clear-camp">×</button>';
      $('clear-camp').onclick = function () { state.campaign = ''; loadReport(); };
    } else {
      chip.style.display = 'none';
    }
  }

  async function loadReport() {
    var errBox = $('error-box');
    errBox.style.display = 'none';
    try {
      var opts = { compareMode: state.compareMode };
      if (state.dateFrom && state.dateTo) {
        opts.dateFrom = state.dateFrom;
        opts.dateTo = state.dateTo;
      } else {
        opts.datePreset = state.datePreset;
      }
      if (state.source) opts.sources = [state.source];
      if (state.campaign) opts.campaign = state.campaign;

      var results = await Promise.all([
        UNO.reportData(opts),
        UNO.breakdowns({ breakdownType: 'geo', groupBy: ['dimension_1'], limit: 10, datePreset: opts.datePreset, dateFrom: opts.dateFrom, dateTo: opts.dateTo }).catch(function () { return { rows: [] }; })
      ]);
      state.data = results[0];
      state.geoRows = (results[1] && results[1].rows) || [];

      syncToolbar(state.data);
      renderKpis(state.data);
      renderComboChart(state.data);
      renderBento(state.data);
      renderPosts(state.data);
      renderCampaigns(state.data);
      renderDiagnostics(state.data);
    } catch (err) {
      errBox.textContent = 'Unable to load report data: ' + (err && err.message ? err.message : String(err));
      errBox.style.display = 'block';
    }
  }

  // Controls wiring
  var pop = $('date-popover');
  $('date-trigger').addEventListener('click', function (e) { e.stopPropagation(); pop.classList.toggle('open'); });
  $('btn-close-pop').addEventListener('click', function () { pop.classList.remove('open'); });
  document.addEventListener('click', function (e) { if (!$('date-capsule').contains(e.target)) pop.classList.remove('open'); });

  $('preset-grid').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-preset]');
    if (!btn) return;
    state.datePreset = btn.getAttribute('data-preset');
    state.dateFrom = null;
    state.dateTo = null;
    $('preset-grid').querySelectorAll('.preset-btn').forEach(function (b) { b.classList.toggle('active', b === btn); });
    pop.classList.remove('open');
    loadReport();
  });

  $('btn-apply-custom').addEventListener('click', function () {
    var f = $('custom-from').value, t = $('custom-to').value;
    if (f && t && f <= t) {
      state.dateFrom = f; state.dateTo = t;
      $('preset-grid').querySelectorAll('.preset-btn').forEach(function (b) { b.classList.remove('active'); });
      pop.classList.remove('open');
      loadReport();
    }
  });

  $('compare-select').addEventListener('change', function (e) { state.compareMode = e.target.value; loadReport(); });
  $('platform-select').addEventListener('change', function (e) { state.source = e.target.value; loadReport(); });
  $('campaign-select').addEventListener('change', function (e) { state.campaign = e.target.value; loadReport(); });
  $('btn-refresh').addEventListener('click', function () { loadReport(); });
  $('btn-copy-link').addEventListener('click', function () {
    UNO.copyLink('preset=' + state.datePreset + '&compare=' + state.compareMode);
    var b = $('btn-copy-link'); b.textContent = 'Copied!'; setTimeout(function () { b.textContent = 'Copy link'; }, 1600);
  });

  $('post-channel-tabs').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-ch]');
    if (!btn || !state.data) return;
    state.postChannel = btn.getAttribute('data-ch');
    state.postLimit = 12;
    renderPosts(state.data);
  });
  $('post-view-toggle').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-view]');
    if (!btn || !state.data) return;
    state.postView = btn.getAttribute('data-view');
    $('post-view-toggle').querySelectorAll('.pill-tab').forEach(function (b) { b.classList.toggle('active', b === btn); });
    renderPosts(state.data);
  });
  $('post-search').addEventListener('input', function (e) { state.postSearch = e.target.value; if (state.data) renderPosts(state.data); });
  $('post-sort').addEventListener('change', function (e) { state.postSort = e.target.value; if (state.data) renderPosts(state.data); });
  $('camp-search').addEventListener('input', function (e) { state.campSearch = e.target.value; if (state.data) renderCampaigns(state.data); });

  UNO.onFiltersChange(function () { loadReport(); });
  loadReport();
})();
</script>
</body>
</html>`;
}

/**
 * Applies extracted brand colors, typography, and bare logo directly into an existing
 * AI dashboard HTML document in 0 seconds (zero LLM tokens).
 */
export function applyBrandThemeInstant(html: string, brand: InstantBrandInput, fallbackTitle = 'Brand Logo'): string {
  if (!html.trim()) return html;
  let out = html;
  const isDark = brand.mode === 'dark';

  const tokenCss = `/* UNO_BRAND_TOKENS_START */
:root {
  ${brand.pageBg ? `--bg: ${brand.pageBg};` : ''}
  ${brand.cardBg ? `--surface: ${brand.cardBg};` : ''}
  --surface-subtle: ${isDark ? '#172033' : '#F8FAFC'};
  ${brand.textPrimary ? `--ink: ${brand.textPrimary};` : ''}
  ${brand.textMuted ? `--ink-muted: ${brand.textMuted};` : ''}
  ${brand.borderColor ? `--border: ${brand.borderColor};` : ''}
  ${brand.accentPrimary ? `--accent: ${brand.accentPrimary};` : ''}
  ${brand.accentSecondary ? `--accent-2: ${brand.accentSecondary};` : ''}
  ${brand.headerBg ? `--header-bg: ${brand.headerBg};` : ''}
  ${brand.headerText ? `--header-ink: ${brand.headerText};` : ''}
  ${Number.isFinite(brand.borderRadius) ? `--radius: ${brand.borderRadius}px;` : ''}
  ${brand.headingFont ? `--font-head: "${brand.headingFont}", -apple-system, BlinkMacSystemFont, sans-serif;` : ''}
  ${brand.bodyFont ? `--font-body: "${brand.bodyFont}", -apple-system, BlinkMacSystemFont, sans-serif;` : ''}
}
/* UNO_BRAND_TOKENS_END */`;

  if (/\/\* UNO_BRAND_TOKENS_START \*\/[\s\S]*?\/\* UNO_BRAND_TOKENS_END \*\//.test(out)) {
    out = out.replace(/\/\* UNO_BRAND_TOKENS_START \*\/[\s\S]*?\/\* UNO_BRAND_TOKENS_END \*\//, tokenCss);
  } else {
    const overrideStyle = `<style id="uno-brand-instant-override">
${tokenCss}
${brand.pageBg ? `html, body { background: ${brand.pageBg} !important; }` : ''}
${brand.headerBg ? `header, .report-header, .topbar { background: ${brand.headerBg} !important; ${brand.headerText ? `color: ${brand.headerText} !important;` : ''} ${brand.accentPrimary ? `border-bottom-color: ${brand.accentPrimary} !important;` : ''} }` : ''}
.uno-injected-logo, .logo-box, .brand-logo-wrap { background: transparent !important; padding: 0 !important; box-shadow: none !important; border: none !important; }
</style>`;
    if (/<style id="uno-brand-instant-override">[\s\S]*?<\/style>/i.test(out)) {
      out = out.replace(/<style id="uno-brand-instant-override">[\s\S]*?<\/style>/i, overrideStyle);
    } else if (/<\/head>/i.test(out)) {
      out = out.replace(/<\/head>/i, `${overrideStyle}\n</head>`);
    }
  }

  if (brand.googleFontsUrl && !out.includes(brand.googleFontsUrl) && /<\/head>/i.test(out)) {
    out = out.replace(/<\/head>/i, `<link rel="stylesheet" href="${brand.googleFontsUrl}" />\n</head>`);
  }

  if (brand.logoUrl) {
    const safeAlt = escHtml(brand.brandName || fallbackTitle);
    const bareLogo = `<img class="brand-logo" src="${brand.logoUrl}" alt="${safeAlt}" style="max-height:44px;max-width:170px;width:auto;object-fit:contain;display:block;background:transparent;border:none;padding:0;border-radius:6px;" />`;
    if (/<img\b[^>]*class=["'][^"']*brand-logo[^"']*["'][^>]*\/?>/i.test(out)) {
      out = out.replace(/<img\b[^>]*class=["'][^"']*brand-logo[^"']*["'][^>]*\/?>/i, bareLogo);
    } else if (/<header\b[^>]*>/i.test(out)) {
      out = out.replace(/(<header\b[^>]*>)/i, `$1\n  ${bareLogo}`);
    }
  }

  return out;
}
