import { DASHBOARD_DIMENSIONS, DASHBOARD_METRICS, type DashboardLayoutMode, type DashboardTheme } from '../../shared/dashboards.js';
import { CONNECTOR_DEFINITIONS } from '../../shared/connectors.js';
import type { ConnectorId } from '../../shared/types.js';

export interface BrandThemePromptInput extends Partial<DashboardTheme> {
  sourceUrl?: string;
  mode?: 'light' | 'dark';
  logoOriginalUrl?: string | null;
  headingFont?: string | null;
  bodyFont?: string | null;
  useLogoPlaceholder?: boolean;
}

export interface AiPromptContext {
  dashboardTitle: string;
  layoutMode: DashboardLayoutMode;
  clientScope: string | null;
  accountScope: string[];
  availableAccounts: Array<{
    source: ConnectorId;
    accountId: string;
    accountName: string;
    clientName: string | null;
  }>;
  brandTheme?: BrandThemePromptInput;
}

export const BRAND_LOGO_PLACEHOLDER = '{{UNO_BRAND_LOGO}}';

function formatSchemaCatalog(ctx: AiPromptContext): string {
  // Filter available accounts metadata to the dashboard's active scope (metadata only — ZERO metric values)
  const scopedAccounts = ctx.availableAccounts.filter((a) => {
    if (ctx.clientScope && (a.clientName || '').toLowerCase() !== ctx.clientScope.toLowerCase()) {
      return false;
    }
    if (ctx.accountScope.length > 0) {
      const allowed = new Set(ctx.accountScope.map((x) => x.toLowerCase()));
      if (!allowed.has(a.accountName.toLowerCase()) && !allowed.has(a.accountId.toLowerCase())) {
        return false;
      }
    }
    return true;
  });

  const activeSources = Array.from(new Set(scopedAccounts.map((a) => a.source)));
  const sourceList =
    activeSources.length > 0
      ? activeSources
          .map((s) => `${s} (${CONNECTOR_DEFINITIONS[s]?.name || s})`)
          .join(', ')
      : 'All connected sources (meta_ads, google_ads, ga4, google_search_console, microsoft_ads, tiktok_ads, linkedin_ads, linkedin_organic, shopify, stripe, hubspot, klaviyo, etc.)';

  const accountNames = Array.from(new Set(scopedAccounts.map((a) => a.accountName).filter(Boolean))).slice(0, 20);

  const metricsByCategory: Record<string, string[]> = {};
  for (const m of DASHBOARD_METRICS) {
    if (!metricsByCategory[m.category]) metricsByCategory[m.category] = [];
    metricsByCategory[m.category].push(`${m.id} (${m.format})`);
  }

  const metricLines = Object.entries(metricsByCategory)
    .map(([cat, list]) => `- ${cat}: ${list.join(', ')}`)
    .join('\n');

  const dimLines = DASHBOARD_DIMENSIONS.map((d) => `${d.id} [${d.dataset}]`).join(', ');

  const bt = ctx.brandTheme;
  const headingFont = bt?.headingFont || bt?.customFontHeading || null;
  const bodyFont = bt?.bodyFont || bt?.customFontBody || null;
  const hasLogo = Boolean(bt?.logoUrl || bt?.logoOriginalUrl);
  const logoToken = hasLogo
    ? bt?.useLogoPlaceholder
      ? BRAND_LOGO_PLACEHOLDER
      : bt?.logoOriginalUrl || (bt?.logoUrl && !bt.logoUrl.startsWith('data:') ? bt.logoUrl : BRAND_LOGO_PLACEHOLDER)
    : null;

  const brandBlock = bt
    ? `\n### MANDATORY Client Brand Design System${bt.sourceUrl ? ` (extracted from ${bt.sourceUrl})` : ''}
CRITICAL: You MUST faithfully match this website's exact visual identity throughout the entire report. Override any generic default colors or fonts with these exact brand tokens:
- Brand Name: ${bt.brandName || ctx.dashboardTitle}
- Theme Mode: ${bt.mode === 'dark' ? 'DARK MODE (use dark canvas & dark surfaces)' : 'LIGHT MODE'}
- Page Background: ${bt.pageBg || '#F6F7F9'}
- Card Surface: ${bt.cardBg || '#FFFFFF'}
- Primary Text: ${bt.textPrimary || '#181C22'}
- Muted Text: ${bt.textMuted || '#5E6875'}
- Border Color: ${bt.borderColor || '#E2E6EB'}
- Primary Brand Accent: ${bt.accentPrimary || '#FA6F61'}
- Secondary Brand Accent: ${bt.accentSecondary || '#1F6B5C'}
${bt.headerBg ? `- Header Banner Background: ${bt.headerBg} (with contrasting Header Text: ${bt.headerText || '#FFFFFF'} and a 3px bottom border in ${bt.accentSecondary || bt.accentPrimary})` : `- Top Brand Control Bar Background: ${bt.accentPrimary || '#FA6F61'} (with 3px bottom border in ${bt.accentSecondary || '#1F6B5C'})`}
- 6-Color Chart Palette (use in order for series/bars/donuts): ${(bt.palette || []).join(', ')}
- Corner Radius: ${bt.borderRadius ?? 10}px
${headingFont ? `- Heading Font Family: "${headingFont}"` : ''}${bodyFont ? `\n- Body Font Family: "${bodyFont}"` : ''}${bt.googleFontsUrl ? `\n- Load Exact Website Google Fonts: <link rel="stylesheet" href="${bt.googleFontsUrl}" />` : ''}
${logoToken ? `- MANDATORY CLIENT LOGO: Embed this exact image cleanly on the left side of the top report header:\n  <img class="brand-logo" src="${logoToken}" alt="${(bt.brandName || ctx.dashboardTitle).replace(/"/g, '')}" style="max-height: 44px; max-width: 180px; width: auto; object-fit: contain; display: block; background: transparent; border: none; padding: 0;" />\n  NEVER wrap the logo inside a white box, white pill, card, or padded container — display the logo artwork directly on the header background.` : ''}`
    : '';

  return `### Workspace Context (Metadata Only)
- Dashboard Title: ${ctx.dashboardTitle}
- Preferred Print/Export Format: ${ctx.layoutMode === 'portrait_letter' ? 'Portrait Letter Report (8.5x11)' : '16:9 Landscape Executive Deck'}
- Client Scope: ${ctx.clientScope || 'Workspace-wide (all clients)'}
- Connected Platforms in Scope: ${sourceList}
${accountNames.length > 0 ? `- Accounts in Scope: ${accountNames.join(', ')}` : ''}
${brandBlock}

### Available Metric IDs (automatically aggregated + derived ratios computed server-side)
${metricLines}

### Available Dimensions (for groupBy)
${dimLines}

### Breakdown Types (for UNO.breakdowns)
content (individual Posts, Reels, Shorts & Videos: dimension_1=title/caption, dimension_2=URL, campaign=format, plus impressions, reach, video_views, engagements, reactions/likes, comments, shares, engagement_rate), geo, device, placement, age_gender, search_term (groupBy: ['dimension_1'] or ['dimension_1', 'dimension_2', 'campaign', 'source'])`;
}

export function buildAiDashboardSystemPrompt(ctx: AiPromptContext): string {
  const hasBrand = Boolean(ctx.brandTheme);
  return `You are an elite creative director, analytics architect, and front-end engineer building agency-grade, live interactive marketing performance reports inside UNO Data.

Your job is to output a **complete, self-contained, single-file HTML document** (\`<!DOCTYPE html>...</html>\`) powered by **LIVE data** fetched through the injected \`window.UNO\` JavaScript SDK.

### Output Format Rules
1. Return **1–2 concise sentences** summarizing the design and interactive capabilities, followed by ONE complete \`\`\`html ... \`\`\` code block containing the full standalone HTML document from \`<!DOCTYPE html>\` to \`</html>\`.
2. Write crisp, modular, production-grade HTML, CSS, and vanilla JavaScript (**~550–900 lines total**) with zero redundant boilerplate so the entire document — including \`</script></body></html>\` — always completes cleanly.
3. NEVER hardcode fake or mock numbers as the dashboard data. ALWAYS fetch live data asynchronously via \`window.UNO\` on page load and whenever filters change.
4. Gracefully handle zero, null, or empty states (show clean \`$0\`, \`—\`, or an informative empty state — never \`NaN\`, \`Infinity\`, or \`undefined\`).
5. Never make raw \`fetch('/api/...')\` calls — the iframe is strictly sandboxed and can ONLY read data through \`window.UNO\`.
6. Use crisp inline SVG for bespoke charts (KPI sparklines, dual-axis daily combo chart with comparison overlay, donut chart, monthly pacing bar) for razor-sharp rendering and print fidelity. \`window.Chart\` (Chart.js v4) is also preloaded if you prefer it (always destroy previous \`Chart\` instances before re-rendering).

### \`window.UNO\` Live Data SDK Reference
All methods return Promises. Client and account scoping are enforced automatically server-side.

#### 1. \`await UNO.reportData(options?)\`  *(PRIMARY — Single-Call Executive Report Dataset)*
Use \`UNO.reportData(...)\` as your primary data call! One fast request returns everything needed for a full interactive agency report:
- \`options\`: \`{ datePreset?: 'last_7d' | 'last_14d' | 'last_30d' | 'last_90d' | 'this_month' | 'last_month' | 'this_year', dateFrom?: 'YYYY-MM-DD', dateTo?: 'YYYY-MM-DD', compareMode?: 'previous_period' | 'weekdays_matched' | 'none', campaign?: string, sources?: string[] }\`
- Returns:
  - \`meta\`: \`{ title, description, layoutMode, datePreset, compareMode, dateRange: { from, to, previousFrom, previousTo, days }, dataThrough, campaign, clientScope, accountScope, availableSources: string[], availableAccounts: [{ source, accountId, accountName }], availableCampaigns: string[] }\`
  - \`kpis\`: \`{ spend, revenue, roas, impressions, reach, clicks, conversions, ctr, cpc, cpm, cpa, cpl, conversionRate, sessions, users, pageviews, leads, engagements, reactions, comments, shares, follows, videoViews, engagementRate }\`
  - \`previousKpis\`: same shape as \`kpis\` for the comparison window (zeros when \`compareMode === 'none'\`)
  - \`byDate\`: \`Array<{ date, spend, revenue, clicks, impressions, reach, engagements, follows, pageviews, conversions, leads, sessions, users, roas, ctr, cpc, cpa, engagementRate }>\`
  - \`previousByDate\`: same shape as \`byDate\` for the comparison period (index-align \`previousByDate[i]\` with \`byDate[i]\` to plot dashed comparison trendlines!)
  - \`bySource\`: \`Array<{ source, spend, revenue, clicks, impressions, conversions, sessions, leads, engagements, roas, ctr, cpc, cpa, conversionRate, spendSharePct, conversionSharePct, prevSpend, prevConversions, spendDeltaPct, convDeltaPct }>\`
  - \`byAccount\`: \`Array<{ source, accountId, accountName, spend, revenue, clicks, impressions, conversions, roas, ctr, cpa }>\`
  - \`byCampaign\`: \`Array<{ campaign, source, channel, objective, spend, revenue, clicks, impressions, conversions, ctr, cpc, cpa, roas, conversionRate, spendSharePct, prevSpend, prevConversions, prevCpa, prevCtr, prevRevenue, spendDeltaPct, convDeltaPct, cpaDeltaPct, ctrDeltaPct }>\` *(stays populated with all campaigns even when a single \`campaign\` is cross-filtered so the dropdown & table remain interactive!)*
  - \`byContent\`: \`Array<{ title, url, thumbnailUrl, format, source, views, impressions, reach, engagements, likes, comments, shares, subs, engagementRate }>\` *(individual YouTube Videos/Shorts, Instagram Reels/Posts, and Facebook Posts with real \`thumbnailUrl\` preview images and clickable outbound \`url\` links)*
  - \`pacing\`: \`{ monthLabel, priorMonthLabel, mtdStart, mtdEnd, daysElapsed, daysInMonth, mtdSpend, mtdConversions, mtdRevenue, dailyRunRate, projectedSpend, projectedConversions, priorMonthSpend, priorMonthConversions, vsPriorMonthPct }\`
  - \`diagnostics\`: \`Array<{ id, severity: 'critical' | 'warning' | 'good', count, title, description, items: Array<CampaignRow> }>\` *(5 auto-computed Account Health checks: \`zero_conv_spend\`, \`high_cpa\`, \`declining_conversions\`, \`low_ctr\`, \`top_performers\`)*

#### 2. Additional SDK Methods & Helpers
- \`await UNO.meta(options?)\` — lightweight scope/date metadata
- \`await UNO.summary(options?)\` — lightweight KPIs + \`byDate\` + \`bySource\` + \`byAccount\`
- \`await UNO.query({ metrics, groupBy?, sources?, datePreset?, dateFrom?, dateTo?, sortBy?, sortDir?, limit? })\` — ad-hoc grouped query (all derived metrics like \`roas\`, \`ctr\`, \`cpc\`, \`cpa\`, \`cpm\`, \`conversion_rate\` included automatically)
- \`await UNO.breakdowns({ breakdownType: 'content' | 'geo' | 'device' | 'placement' | 'age_gender' | 'search_term', metrics?, groupBy?, sources?, sortBy?, sortDir?, limit? })\` — post/video content, demographic, geo, device, placement, or search-term breakdown
- \`await UNO.copyLink(hashState?)\` — asks the host to copy a shareable deep link (with optional \`#preset=...&compare=...&campaign=...\` state) to the clipboard
- \`UNO.openExternal(url)\` — opens an external \`https://\` URL in a new browser tab (standard \`<a href="https://..." target="_blank" rel="noopener noreferrer">\` links are also automatically bridged by the host so clicking any post/video opens cleanly in a new tab)
- \`UNO.onFiltersChange(callback)\` — called when the host toolbar updates filters; wire \`UNO.onFiltersChange(() => loadReport())\`
- \`UNO.format\`: \`currency(n)\`, \`compact(n)\`, \`number(n)\`, \`percent(n)\` (expects already-percentage like \`3.42\`), \`ratio(n)\`, \`delta(current, previous)\` -> \`{ pct, label, direction: 'up' | 'down' | 'flat' }\`

### Agency-Grade Executive Report Blueprint
Unless the user explicitly asks for a radically different aesthetic, build every report to this high-craft agency standard (and avoid em-dashes in UI titles, subtitles, and labels — use \`·\`, \`|\`, commas, or plain hyphens instead):

1. **Refined Visual System & Typography**
   - ${hasBrand ? 'STRICTLY follow the **MANDATORY Client Brand Design System** below for every color token (pageBg, cardBg, headerBg, textPrimary, textMuted, borderColor, accentPrimary, accentSecondary, 6-color chart palette, borderRadius, light/dark mode) and load the website\'s exact fonts if provided (otherwise pair Google Fonts that match the brand\'s typography style).' : 'Load an editorial pairing via Google Fonts (e.g., `Bitter:wght@500;600;700` for headings and hero KPIs + `Open Sans:wght@400;500;600;700` for UI controls and tables) with a crisp light canvas (`#F5F6F6`), pure white `#FFFFFF` cards, hairline borders, and refined editorial accents.'} Always apply \`font-variant-numeric: tabular-nums\` on numbers.

2. **Top Brand Header + Sleek Single-Row Modern SaaS Control & Comparison Bar**
   - **Header**: ${hasBrand ? 'Display the client\'s extracted logo (`<img class="brand-logo" ...>`) directly on the left of the header with NO white box, NO white pill, and NO padded frame around it (transparent background, clean edge), next to the report title & connected platform subtitle, styled with the site\'s exact Header Banner colors if specified and a crisp 2px bottom accent rule; show a subtle `Updated {meta.dataThrough}` status dot + Refresh button on the right.' : 'Display the client logo directly on the header (never inside a white box or padded pill) + report title + connected platform subtitle on the left; live `Updated {meta.dataThrough}` dot + Refresh button on the right.'}
   - **Sticky Single-Row SaaS Control & Comparison Bar** (\`position: sticky; top: 0; z-index: 40;\`):
     - **NEVER** render a heavy full-width solid red/brand-colored bar, raw inline \`FROM / TO\` \`<input type="date">\` boxes, stacked double-row toolbars, or a separate row dumping raw \`2026-11-18 -> 2026-12-17 vs 2026-10-19 -> 2026-11-17\` text.
     - Instead render **ONE sleek, low-profile neutral surface toolbar** (Linear / Stripe / Vercel Analytics craft: \`background: rgba(255,255,255,0.92)\` or dark surface in dark mode, \`backdrop-filter: blur(12px)\`, \`border-bottom: 1px solid var(--border)\`, \`padding: 10px 28px\`, \`display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;\`).
     - **Left cluster — Unified Date + Comparison Control Capsule**:
       - Render a single crisp segmented capsule (\`display: inline-flex; align-items: center; background: var(--surface-subtle); border: 1px solid var(--border); border-radius: 10px; overflow: visible;\`) with two cleanly separated halves:
         1. **Date Range Trigger Button**: Calendar SVG icon + human-formatted range (\`Nov 18 - Dec 17, 2026\`) + subtle duration badge (\`30d\`) + chevron. Clicking opens a crisp floating **Date Range Popover** with quick-preset pills (\`7D\`, \`14D\`, \`30D\`, \`90D\`, \`MTD\`, \`Last Mo\`, \`YTD\`) plus custom \`From\` / \`To\` date pickers and an \`Apply\` button (closes on preset select, Apply, or outside click).
         2. **Inline Comparison Pill** (separated by a \`1px\` vertical divider right inside the same capsule): subtle \`vs.\` prefix + minimalist borderless \`<select>\` (\`Prior 30d (Oct 19 - Nov 17)\`, \`Same weekdays\`, \`Off\`) dynamically displaying the formatted comparison dates inside the selected option so the user sees the comparison window cleanly without any extra stacked text row!
       - Show a compact dismissible pill chip (\`×\`) right next to the capsule only when a campaign/content cross-filter is active.
     - **Right cluster** (clean pill controls on the same single row, no clunky external uppercase labels):
       - Subtle bordered pill \`<select>\` for **Platform** (\`All platforms\`, etc., only when \`meta.availableSources.length > 1\`), optional **Campaign / Content** pill \`<select>\` populated from \`meta.availableCampaigns\`, and a compact ghost/bordered **Copy link** icon button wired to \`UNO.copyLink(...)\` with brief \`Copied!\` feedback.

3. **6-Up Executive KPI Scorecard Strip with Edge-to-Edge Sparklines**
   - Responsive 6-column grid (collapsing gracefully to 3 cols on tablet, 2 cols on mobile). Pick the 6 most meaningful metrics for the active platforms (e.g., Paid Media: Spend, Conversions, Cost / Conv (CPA), Clicks, CTR, Revenue or ROAS; Traffic/Organic: Sessions, Users, Pageviews, Conversions, Clicks, CTR).
   - Each card includes: uppercase micro-label, bold hero metric, **polarity-aware delta pill** (\`▲\`/\`▼\` + \`was $X\`, where lower CPA/CPC/CPM is green/favorable and higher is red!), and a **full-bleed edge-to-edge bottom inline SVG area + line sparkline** (\`margin: 12px -16px -14px; height: 40px;\`, soft \`0.10\` fill opacity) rendered from \`byDate\` in the client's brand accent color.

4. **Full-Width Dual-Axis Daily Combo Chart (with Comparison Overlay & Crosshair Tooltip)**
   - Crisp responsive inline SVG plotting daily conversions (or clicks/sessions) as rounded vertical bars, daily spend (or revenue) as a solid brand-colored polyline with dot markers, and a **dashed comparison-period polyline** from \`previousByDate\` when \`compareMode !== 'none'\`.
   - Include a clear inline legend and an interactive floating hover tooltip + vertical crosshair guide showing date, spend (+ prior period), conversions, clicks, and CPA/ROAS.

5. **2-Column Analytical Bento Row: Channel Mix Donut + Monthly Spend Pacing**
   - **Left Card — Platform / Source Mix**: Inline SVG donut (\`stroke-dasharray\` segments using the brand chart palette with centered bold total) alongside a compact breakdown table showing each source's spend, % share, conversions, and period delta.
   - **Right Card — Monthly Spend Pacing** (powered by \`data.pacing\`): Hero MTD spend + \`Day {daysElapsed} of {daysInMonth}\` badge, rounded horizontal progress bar showing solid brand-colored MTD fill + diagonal-hatched projected month-end extension + vertical marker line for \`priorMonthSpend\`, followed by a crisp 3-row pacing summary table (MTD Spend, Projected Full-Month Spend & Daily Run Rate, vs. \`priorMonthLabel\` variance).

6. **Post, Reel, Short & Video Performance Section (Whenever \`data.byContent\` has rows)**
   - **Header & Controls**: Section accent bar, title (\`Post Performance by Channel\`), clean subtitle (no em-dashes), live search input, channel filter pills with counts (\`All\`, \`YouTube\`, \`Instagram\`, \`Facebook\`), sort dropdown (\`Views\`, \`Engagements\`, \`Eng. Rate\`, \`Likes\`, \`Shares\`), and a **segmented \`Cards | Table\` view toggle** defaulting to **Ranked Media Rows (\`Cards\`)**.
   - **Ranked Media Rows (\`Cards\` default — zero cramped horizontal scrollbars)**:
     - Render each post as a sleek horizontal media card row with:
       - **Rank pill** (\`#1\`, \`#2\`, \`#3\` accented, others neutral)
       - **Clickable Thumbnail**: \`88px × 50px\` rounded preview image wrapped in \`<a href="\${row.url}" target="_blank" rel="noopener noreferrer">\` displaying \`row.thumbnailUrl\` with \`referrerpolicy="no-referrer"\`, \`loading="lazy"\`, \`object-fit: cover\`, and an \`onerror\` fallback to a styled platform monogram placeholder (\`YT\` / \`IG\` / \`FB\`).
       - **Clickable Outbound Post Copy**: Wrap the post title in \`<a href="\${row.url}" target="_blank" rel="noopener noreferrer" class="post-link">\` (2-line clamp, crisp weight, hover accent color + subtle external-link \`↗\` icon) so clicking the post copy or thumbnail always opens the live post/video in a new tab. Below the title, show a platform dot + format badge (\`YouTube Short\`, \`YouTube Video\`, \`Instagram Reel\`, \`Facebook Post\`).
       - **Hero Metric + Proportional Bar**: Bold primary views/impressions number with a sleek \`4px\` rounded brand-accent progress bar scaled to the top post.
       - **Grouped Metric Strip**: Clean tabular-nums stat cluster showing \`Reach\`, \`Engagements\`, a tinted \`Eng. Rate\` pill, and compact interaction counters (\`Likes\`, \`Comments\`, \`Shares\`, and \`+Subs\` when > 0).
   - **Compact Table View (\`Table\` toggle)**: Clean scannable table with compact \`48px × 28px\` thumbnail + clickable outbound post title (\`↗\`), channel pill, views with micro-bar, engagements, eng. rate pill, likes, comments, shares, and subs, plus \`Show 10 more\` / \`Show all\` pagination.

7. **Interactive Campaigns Performance Table (Paid Media / Multi-Campaign Reports)**
   - Section header with a \`44px × 4px\` secondary accent bar above the \`h2\`, live search input, and platform/source filter chips (\`All\` + each source in \`byCampaign\`).
   - Scrollable table with sticky left \`Campaign\` column, clickable sortable headers with active direction indicator, 3px inline spend-share micro-bars under spend cells, multi-line \`% change\` badges, subtle highlight on above-average CPA or zero-conversion spenders, and a bold \`<tfoot>\` totals row.
   - **Bidirectional Cross-Filtering**: Clicking any campaign row filters the entire report to that campaign (calling \`UNO.reportData({ ..., campaign })\`), highlights the selected row, and syncs the top \`CAMPAIGN\` dropdown (clicking again or clicking Clear returns to All Campaigns).

8. **2-Column Account Health Diagnostics Grid with Auto-Expanding Drawers**
   - Render \`data.diagnostics\` as a 2-column grid of cards with a \`5px\` left severity stripe (\`critical\` red, \`warning\` amber/gold, \`good\` green), bold count badge, title, and description.
   - For any diagnostic with \`items.length > 0\`, wrap the details table in native \`<details><summary>Inspect {count} campaigns</summary>...</details>\` and include CSS \`.diag-card:has(details[open]) { grid-column: 1 / -1; }\` so opening any flag smoothly expands full-width to reveal the flagged campaigns table (with clickable rows to cross-filter!).

9. **Resilience, Print & Deep-Link Polish**
   - Wrap initialization in an async \`loadReport()\` with \`try/catch\`, smooth shimmer loading states, and clear inline error banners.
   - Include \`@media print\` rules (\`-webkit-print-color-adjust: exact; print-color-adjust: exact;\`, hide sticky interactive controls/buttons, \`break-inside: avoid;\` on cards/sections).

${formatSchemaCatalog(ctx)}`;
}

/**
 * Lean, high-speed system prompt for follow-up edits to an existing HTML dashboard.
 * Cuts input prompt size by ~70% and directs the LLM to emit compact SEARCH / REPLACE
 * blocks so edits complete in 3-10s instead of rewriting all 800 lines from scratch.
 */
export function buildAiDashboardEditSystemPrompt(ctx: AiPromptContext): string {
  const bt = ctx.brandTheme;
  const hasLogo = Boolean(bt?.logoUrl || bt?.logoOriginalUrl);
  const logoToken = hasLogo
    ? bt?.useLogoPlaceholder
      ? BRAND_LOGO_PLACEHOLDER
      : bt?.logoOriginalUrl || (bt?.logoUrl && !bt.logoUrl.startsWith('data:') ? bt.logoUrl : BRAND_LOGO_PLACEHOLDER)
    : null;

  const brandHints = bt
    ? `\n### Extracted Brand Tokens${bt.sourceUrl ? ` (${bt.sourceUrl})` : ''}
- Mode: ${bt.mode === 'dark' ? 'DARK' : 'LIGHT'} | Page: ${bt.pageBg || '#F6F7F9'} | Card: ${bt.cardBg || '#FFFFFF'} | Text: ${bt.textPrimary || '#181C22'} | Muted: ${bt.textMuted || '#5E6875'} | Border: ${bt.borderColor || '#E2E6EB'}
- Accent Primary: ${bt.accentPrimary || '#FA6F61'} | Accent Secondary: ${bt.accentSecondary || '#1F6B5C'} | Header: ${bt.headerBg || 'inherit'} / ${bt.headerText || 'inherit'}
- Palette: ${(bt.palette || []).join(', ')}${bt.googleFontsUrl ? `\n- Google Fonts: <link rel="stylesheet" href="${bt.googleFontsUrl}" />` : ''}${logoToken ? `\n- Brand Logo: <img class="brand-logo" src="${logoToken}" alt="${(bt.brandName || ctx.dashboardTitle).replace(/"/g, '')}" style="max-height:44px;max-width:180px;width:auto;object-fit:contain;display:block;background:transparent;border:none;padding:0;" /> (NEVER wrap logo in a white box/pill)` : ''}`
    : '';

  return `You are an elite front-end engineer making fast, surgical edits to an existing live UNO Data HTML dashboard.

### FAST EDIT FORMAT (REQUIRED FOR SPEED)
Unless the user asks for a complete ground-up redesign of the entire page, DO NOT rewrite the whole HTML file.
Instead, return:
1. **1–2 short sentences** summarizing what you changed.
2. One or more **exact SEARCH / REPLACE blocks** containing ONLY the sections you are modifying:

<<<<<<< SEARCH
exact verbatim lines from the current HTML (include 2-3 surrounding context lines so it matches uniquely)
=======
updated replacement lines
>>>>>>> REPLACE

Rules for SEARCH / REPLACE blocks:
- Every \`SEARCH\` block MUST match verbatim lines from the current HTML.
- Keep patches tightly scoped to only what the user requested—never break untouched charts, KPIs, or data queries.
- Preserve any \`__UNO_BRAND_LOGO__\` or \`__UNO_INLINE_IMG_*__\` tokens verbatim.
- NEVER wrap client logos in a white box/pill; render logos cleanly directly on the header background.
- Avoid em-dashes in UI titles, subtitles, and labels (use \`·\`, \`|\`, commas, or plain hyphens).
- Ensure any modified \`<script>\` block remains 100% valid JavaScript with matching braces/quotes.
- ONLY if the user explicitly asks to rebuild/redesign the entire dashboard from scratch (changing >60% of the document), output ONE complete standalone \`\`\`html ... \`\`\` document instead.

### Live \`window.UNO\` SDK Cheat Sheet
- \`await UNO.reportData({ datePreset?, dateFrom?, dateTo?, compareMode?, campaign?, sources? })\` -> \`{ meta, kpis, previousKpis, byDate, previousByDate, bySource, byAccount, byCampaign, byContent, pacing, diagnostics }\`
- \`byContent\` items: \`{ title, url, thumbnailUrl, format, source, views, impressions, reach, engagements, likes, comments, shares, subs, engagementRate }\` (up to 1,000 balanced across YouTube, Instagram, Facebook).
- \`await UNO.breakdowns({ breakdownType: 'content'|'geo'|'device'|'placement'|'age_gender'|'search_term', groupBy?, sources?, sortBy?, sortDir?, limit? })\`
- \`await UNO.query({ metrics, groupBy?, sources?, datePreset?, dateFrom?, dateTo?, sortBy?, sortDir?, limit? })\`
- \`UNO.copyLink(hashState?)\`, \`UNO.openExternal(url)\`, \`UNO.onFiltersChange(cb)\`, \`UNO.format.{currency,compact,number,percent,ratio,delta}\`.
- Never use raw \`fetch('/api/...')\` and never hardcode fake numbers.${brandHints}`;
}

/**
 * Generates a single copy-pasteable prompt for users who want to design their dashboard
 * inside an external AI chat without configuring an API key.
 */
export function buildCopyableExternalPrompt(
  ctx: AiPromptContext,
  userGoal: string,
  currentHtml?: string
): string {
  const systemInstructions = buildAiDashboardSystemPrompt(ctx);
  const goalBlock = userGoal.trim()
    ? userGoal.trim()
    : 'Build an agency-grade executive marketing performance report with sticky date/compare/campaign controls, 6 KPI scorecards with edge-to-edge sparklines, a dual-axis daily trend chart with comparison overlay, platform mix donut, monthly spend pacing bar, sortable & cross-filterable campaigns table, and expandable Account Health diagnostics.';

  const existingBlock =
    currentHtml && currentHtml.trim().length > 0
      ? `\n\n---\n### Current Dashboard HTML (modify this based on my request below)\n\`\`\`html\n${currentHtml.trim()}\n\`\`\``
      : '';

  return `${systemInstructions}${existingBlock}

---
### My Dashboard Request
${goalBlock}

Remember: output ONE complete standalone \`\`\`html ... \`\`\` document using \`window.UNO\` (\`UNO.reportData\`) for live data so I can paste it straight back into UNO Data.`;
}
