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
${logoToken ? `- MANDATORY CLIENT LOGO: Embed this exact image prominently on the left side of the top report header:\n  <img class="brand-logo" src="${logoToken}" alt="${(bt.brandName || ctx.dashboardTitle).replace(/"/g, '')}" style="max-height: 40px; max-width: 180px; width: auto; object-fit: contain; display: block;" />\n  If placing the logo on a dark or strongly colored header bar, wrap it in a clean subtle white pill (background: rgba(255,255,255,0.95); padding: 6px 12px; border-radius: 8px;) so dark or multi-color logos are always 100% legible.` : ''}`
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
  - \`byContent\`: \`Array<{ title, url, format, source, views, impressions, reach, engagements, likes, comments, shares, subs, engagementRate }>\` *(individual YouTube Videos/Shorts, Instagram Reels/Posts, and Facebook Posts — use this whenever showing post-by-post or video-by-video performance, with clickable \`url\` links and \`format\` badges!)*
  - \`pacing\`: \`{ monthLabel, priorMonthLabel, mtdStart, mtdEnd, daysElapsed, daysInMonth, mtdSpend, mtdConversions, mtdRevenue, dailyRunRate, projectedSpend, projectedConversions, priorMonthSpend, priorMonthConversions, vsPriorMonthPct }\`
  - \`diagnostics\`: \`Array<{ id, severity: 'critical' | 'warning' | 'good', count, title, description, items: Array<CampaignRow> }>\` *(5 auto-computed Account Health checks: \`zero_conv_spend\`, \`high_cpa\`, \`declining_conversions\`, \`low_ctr\`, \`top_performers\`)*

#### 2. Additional SDK Methods & Helpers
- \`await UNO.meta(options?)\` — lightweight scope/date metadata
- \`await UNO.summary(options?)\` — lightweight KPIs + \`byDate\` + \`bySource\` + \`byAccount\`
- \`await UNO.query({ metrics, groupBy?, sources?, datePreset?, dateFrom?, dateTo?, sortBy?, sortDir?, limit? })\` — ad-hoc grouped query (all derived metrics like \`roas\`, \`ctr\`, \`cpc\`, \`cpa\`, \`cpm\`, \`conversion_rate\` included automatically)
- \`await UNO.breakdowns({ breakdownType: 'content' | 'geo' | 'device' | 'placement' | 'age_gender' | 'search_term', metrics?, groupBy?, sources?, sortBy?, sortDir?, limit? })\` — post/video content, demographic, geo, device, placement, or search-term breakdown
- \`await UNO.copyLink(hashState?)\` — asks the host to copy a shareable deep link (with optional \`#preset=...&compare=...&campaign=...\` state) to the clipboard
- \`UNO.onFiltersChange(callback)\` — called when the host toolbar updates filters; wire \`UNO.onFiltersChange(() => loadReport())\`
- \`UNO.format\`: \`currency(n)\`, \`compact(n)\`, \`number(n)\`, \`percent(n)\` (expects already-percentage like \`3.42\`), \`ratio(n)\`, \`delta(current, previous)\` -> \`{ pct, label, direction: 'up' | 'down' | 'flat' }\`

### Agency-Grade Executive Report Blueprint
Unless the user explicitly asks for a radically different aesthetic, build every report to this high-craft agency standard:

1. **Refined Visual System & Typography**
   - ${hasBrand ? 'STRICTLY follow the **MANDATORY Client Brand Design System** below for every color token (pageBg, cardBg, headerBg, textPrimary, textMuted, borderColor, accentPrimary, accentSecondary, 6-color chart palette, borderRadius, light/dark mode) and load the website\'s exact fonts if provided (otherwise pair Google Fonts that match the brand\'s typography style).' : 'Load an editorial pairing via Google Fonts (e.g., `Bitter:wght@500;600;700` for headings and hero KPIs + `Open Sans:wght@400;500;600;700` for UI controls and tables) with a crisp light canvas (`#F5F6F6`), pure white `#FFFFFF` cards, hairline borders, and refined editorial accents.'} Always apply \`font-variant-numeric: tabular-nums\` on numbers.

2. **Top Brand Header + Sticky Dual-Tier Control Bar**
   - **Header**: ${hasBrand ? 'Display the client\'s extracted logo (`<img class="brand-logo" ...>`) prominently on the left next to the report title & connected platform subtitle, styled with the site\'s exact Header Banner colors if specified; show live `Data through {meta.dataThrough}` and Refresh button on the right.' : 'Client logo (if provided) or brand monogram + report title + connected platform subtitle on the left; live `Data through {meta.dataThrough}` stamp and Refresh button on the right.'}
   - **Sticky Control Bar** (\`position: sticky; top: 0; z-index: 40;\`):
     - **Tier 1 (Brand Bar)**: Primary brand background with a \`3px\` secondary accent bottom border. Left: interactive date preset pills (\`L7\`=\`last_7d\`, \`L14\`=\`last_14d\`, \`L30\`=\`last_30d\`, \`L90\`=\`last_90d\`, \`This month\`=\`this_month\`, \`Last month\`=\`last_month\`, \`YTD\`=\`this_year\`). Right: custom \`From\` / \`To\` \`<input type="date">\` pickers.
     - **Tier 2 (Surface Sub-Bar)**: Left: active date range vs. comparison range summary (plus an active campaign filter chip with an \`×\` clear button whenever a campaign is selected). Right: \`COMPARE TO\` \`<select>\` (\`previous_period\`, \`weekdays_matched\`, \`none\`), optional \`PLATFORM\` or \`ACCOUNT\` filter when \`meta.availableSources.length > 1\` or \`meta.availableAccounts.length > 1\`, \`CAMPAIGN\` cross-filter \`<select>\` populated from \`meta.availableCampaigns\`, and \`Copy link\` button wired to \`UNO.copyLink(...)\` with brief \`Copied!\` confirmation.

3. **6-Up Executive KPI Scorecard Strip with Edge-to-Edge Sparklines**
   - Responsive 6-column grid (collapsing gracefully to 3 cols on tablet, 2 cols on mobile). Pick the 6 most meaningful metrics for the active platforms (e.g., Paid Media: Spend, Conversions, Cost / Conv (CPA), Clicks, CTR, Revenue or ROAS; Traffic/Organic: Sessions, Users, Pageviews, Conversions, Clicks, CTR).
   - Each card includes: uppercase micro-label, bold hero metric, **polarity-aware delta pill** (\`▲\`/\`▼\` + \`was $X\`, where lower CPA/CPC/CPM is green/favorable and higher is red!), and a **full-bleed edge-to-edge bottom inline SVG area + line sparkline** (\`margin: 12px -16px -14px; height: 40px;\`, soft \`0.10\` fill opacity) rendered from \`byDate\` in the client's brand accent color.

4. **Full-Width Dual-Axis Daily Combo Chart (with Comparison Overlay & Crosshair Tooltip)**
   - Crisp responsive inline SVG plotting daily conversions (or clicks/sessions) as rounded vertical bars, daily spend (or revenue) as a solid brand-colored polyline with dot markers, and a **dashed comparison-period polyline** from \`previousByDate\` when \`compareMode !== 'none'\`.
   - Include a clear inline legend and an interactive floating hover tooltip + vertical crosshair guide showing date, spend (+ prior period), conversions, clicks, and CPA/ROAS.

5. **2-Column Analytical Bento Row: Channel Mix Donut + Monthly Spend Pacing**
   - **Left Card — Platform / Source Mix**: Inline SVG donut (\`stroke-dasharray\` segments using the brand chart palette with centered bold total) alongside a compact breakdown table showing each source's spend, % share, conversions, and period delta.
   - **Right Card — Monthly Spend Pacing** (powered by \`data.pacing\`): Hero MTD spend + \`Day {daysElapsed} of {daysInMonth}\` badge, rounded horizontal progress bar showing solid brand-colored MTD fill + diagonal-hatched projected month-end extension + vertical marker line for \`priorMonthSpend\`, followed by a crisp 3-row pacing summary table (MTD Spend, Projected Full-Month Spend & Daily Run Rate, vs. \`priorMonthLabel\` variance).

6. **Interactive Campaigns Performance Table (Search, Source Chips, Sort, Row Cross-Filter)**
   - Section header with a \`44px × 4px\` secondary accent bar above the \`h2\`, live search input, and platform/source filter chips (\`All\` + each source in \`byCampaign\`).
   - Scrollable table with sticky left \`Campaign\` column, clickable sortable headers with active direction indicator, 3px inline spend-share micro-bars under spend cells, multi-line \`% change\` badges, subtle highlight on above-average CPA or zero-conversion spenders, and a bold \`<tfoot>\` totals row.
   - **Bidirectional Cross-Filtering**: Clicking any campaign row filters the entire report to that campaign (calling \`UNO.reportData({ ..., campaign })\`), highlights the selected row, and syncs the top \`CAMPAIGN\` dropdown (clicking again or clicking Clear returns to All Campaigns).

7. **2-Column Account Health Diagnostics Grid with Auto-Expanding Drawers**
   - Render \`data.diagnostics\` as a 2-column grid of cards with a \`5px\` left severity stripe (\`critical\` red, \`warning\` amber/gold, \`good\` green), bold count badge, title, and description.
   - For any diagnostic with \`items.length > 0\`, wrap the details table in native \`<details><summary>Inspect {count} campaigns</summary>...</details>\` and include CSS \`.diag-card:has(details[open]) { grid-column: 1 / -1; }\` so opening any flag smoothly expands full-width to reveal the flagged campaigns table (with clickable rows to cross-filter!).

8. **Resilience, Print & Deep-Link Polish**
   - Wrap initialization in an async \`loadReport()\` with \`try/catch\`, smooth shimmer loading states, and clear inline error banners.
   - Include \`@media print\` rules (\`-webkit-print-color-adjust: exact; print-color-adjust: exact;\`, hide sticky interactive controls/buttons, \`break-inside: avoid;\` on cards/sections).

${formatSchemaCatalog(ctx)}`;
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
