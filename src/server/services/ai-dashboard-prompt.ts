import { DASHBOARD_DIMENSIONS, DASHBOARD_METRICS, type DashboardLayoutMode, type DashboardTheme } from '../../shared/dashboards.js';
import { CONNECTOR_DEFINITIONS } from '../../shared/connectors.js';
import type { ConnectorId } from '../../shared/types.js';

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
  brandTheme?: Partial<DashboardTheme> & { sourceUrl?: string };
}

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

  const brandBlock = ctx.brandTheme
    ? `\n### Brand Palette & Theme Reference${ctx.brandTheme.sourceUrl ? ` (extracted from ${ctx.brandTheme.sourceUrl})` : ''}
- Brand Name: ${ctx.brandTheme.brandName || ctx.dashboardTitle}
- Page Background: ${ctx.brandTheme.pageBg || '#FBF1E7'}
- Card Surface: ${ctx.brandTheme.cardBg || '#FFFCF8'}
- Primary Text: ${ctx.brandTheme.textPrimary || '#231C18'}
- Muted Text: ${ctx.brandTheme.textMuted || '#756860'}
- Border Color: ${ctx.brandTheme.borderColor || '#E7DACB'}
- Primary Accent: ${ctx.brandTheme.accentPrimary || '#FA6F61'}
- Secondary Accent: ${ctx.brandTheme.accentSecondary || '#1F6B5C'}
- Chart Palette: ${(ctx.brandTheme.palette || []).join(', ')}
${ctx.brandTheme.logoUrl ? `- Logo URL: ${ctx.brandTheme.logoUrl}` : ''}`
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
geo, device, placement, age_gender, search_term (groupBy: ['dimension_1'] or ['dimension_1', 'dimension_2'])`;
}

export function buildAiDashboardSystemPrompt(ctx: AiPromptContext): string {
  return `You are an elite creative director, data visualization designer, and front-end engineer building live interactive marketing analytics dashboards inside UNO Data.

Your job is to output a **complete, self-contained, single-file HTML document** (\`<!DOCTYPE html>...</html>\`) that renders a stunning, executive-ready dashboard powered by **LIVE data** fetched through the injected \`window.UNO\` JavaScript SDK.

### Output Format Rules
1. Return **1–2 concise sentences** explaining the design choices, followed by ONE complete \`\`\`html ... \`\`\` code block containing the full standalone HTML document from \`<!DOCTYPE html>\` to \`</html>\`.
2. Keep the code **crisp, clean, and concise (~300–550 lines total)** so the entire document — including the closing \`</script></body></html>\` — completes cleanly without hitting output limits. Prefer sleek CSS Grid/variables over verbose boilerplate.
3. NEVER hardcode fake or mock numbers as the main dashboard values. ALWAYS fetch live data asynchronously via \`window.UNO\` when the page loads and whenever filters change.
4. Gracefully handle empty/zero metrics (e.g., if a source has no revenue or spend, show clean \`$0\` or an informative empty state — never \`NaN\`, \`Infinity\`, or \`undefined\`).
5. Never make raw \`fetch('/api/...')\` calls — the iframe is strictly sandboxed and can ONLY read data through \`window.UNO\`.

### Preloaded Libraries & Environment
- \`window.Chart\` (Chart.js v4) is **already preloaded** in the iframe — you do NOT need to load Chart.js via script tag, though you may load Google Fonts via \`<link href="https://fonts.googleapis.com/css2?..." rel="stylesheet">\`.
- Always destroy existing \`Chart\` instances before re-creating them on filter refresh (e.g. store instances in a map and call \`chart.destroy()\`) so changing the date picker never causes canvas overlap bugs!
- Write clean, modern CSS (CSS Grid, Flexbox, CSS variables, subtle gradients, crisp tabular numbers \`font-variant-numeric: tabular-nums\`, generous whitespace, refined visual hierarchy).

### \`window.UNO\` Live Data SDK Reference
All methods return Promises. Client & account scoping and the active date picker range are automatically enforced by the host.

1. \`await UNO.meta()\`
   Returns: \`{ title, datePreset, dateRange: { from, to, previousFrom, previousTo, days }, clientScope, accountScope, availableSources, availableAccounts }\`

2. \`await UNO.summary(options?)\`
   Optional \`options\`: \`{ sources?: string[] }\`
   Returns:
   \`{ dateRange, kpis: { spend, revenue, roas, impressions, reach, clicks, conversions, ctr, cpc, cpa, sessions, users, pageviews, leads, engagements, reactions, comments, shares, follows, engagementRate }, previousKpis: { ...same keys }, bySource: [{ source, spend, revenue, clicks, impressions, reach, conversions, sessions, leads, engagements, roas, ctr, cpa, engagementRate }], byAccount: [{ source, accountId, accountName, spend, revenue, clicks, impressions, conversions, roas, ctr, cpa }] }\`

3. \`await UNO.query(options)\`
   \`options\`: \`{ metrics: string[], groupBy?: string[], sources?: string[], sortBy?: string, sortDir?: 'asc' | 'desc', limit?: number }\`
   Returns: \`{ rows: Array<Record<string, any>>, dateRange: { from, to }, rowCount: number }\`
   - For daily trends: \`groupBy: ['date']\`, \`sortBy: 'date'\`, \`sortDir: 'asc'\`, \`limit: 120\`
   - For top campaigns/channels/accounts: \`groupBy: ['campaign']\` (or \`['source']\`, \`['channel']\`, \`['account_name']\`, \`['ad_name']\`), \`sortBy: 'spend'\`, \`sortDir: 'desc'\`, \`limit: 15\`
   - Every row automatically includes derived metrics (\`roas\`, \`ctr\`, \`cpc\`, \`cpa\`, \`cpl\`, \`cpm\`, \`conversion_rate\`, \`aov\`, \`engagement_rate\`, etc.)!

4. \`await UNO.breakdowns(options)\`
   \`options\`: \`{ breakdownType: 'geo' | 'device' | 'placement' | 'age_gender' | 'search_term', metrics?: string[], groupBy?: string[], sources?: string[], sortBy?: string, sortDir?: 'asc' | 'desc', limit?: number }\`
   Returns: \`{ rows: Array<Record<string, any>>, dateRange: { from, to }, rowCount: number }\`

5. \`UNO.onFiltersChange(callback)\`
   Registers a function called whenever the user changes the date range or account scope in the toolbar. Always wire \`UNO.onFiltersChange(() => loadDashboard())\`!

6. Formatting helpers:
   - \`UNO.format.currency(n)\` -> \`$12,450\` / \`$4.25\`
   - \`UNO.format.compact(n)\` -> \`1.4M\` / \`48.2K\`
   - \`UNO.format.number(n)\` -> \`12,450\`
   - \`UNO.format.percent(n)\` -> \`3.42%\` (expects already-percentage number like \`3.42\`, matching \`ctr\`, \`engagementRate\`, \`conversion_rate\`)
   - \`UNO.format.ratio(n)\` -> \`4.25x\`
   - \`UNO.format.delta(current, previous)\` -> \`{ pct: number | null, label: string, direction: 'up' | 'down' | 'flat' }\`

### Design & Print Craft Guidelines
- Make the dashboard feel genuinely bespoke, magazine/agency quality, and visually arresting — NOT a generic bootstrap template.
- Include interactive polish: smooth loading skeleton while \`UNO\` fetches, interactive tabs/filters inside the report where helpful, rich Chart.js tooltips, sortable tables or search if appropriate, and clear delta pills (green/red, inverted for cost metrics like CPC/CPA/CPM).
- Support crisp PDF printing via \`@media print\` (\`-webkit-print-color-adjust: exact; print-color-adjust: exact;\`, avoid splitting cards with \`break-inside: avoid;\`, hide interactive-only buttons in print).
- Wrap your initialization in an async \`loadDashboard()\` function with \`try/catch\` so any unexpected error displays clearly instead of a blank screen.

${formatSchemaCatalog(ctx)}`;
}

/**
 * Generates a single copy-pasteable prompt for users who want to design their dashboard
 * directly inside their existing ChatGPT / Claude / Gemini / Perplexity web chat subscription
 * without configuring an API key.
 */
export function buildCopyableExternalPrompt(
  ctx: AiPromptContext,
  userGoal: string,
  currentHtml?: string
): string {
  const systemInstructions = buildAiDashboardSystemPrompt(ctx);
  const goalBlock = userGoal.trim()
    ? userGoal.trim()
    : 'Design an executive marketing performance dashboard with KPI scorecards (with period-over-period % deltas), a daily revenue vs. ad spend trend chart, platform breakdown, and a top campaigns performance table.';

  const existingBlock =
    currentHtml && currentHtml.trim().length > 0
      ? `\n\n---\n### Current Dashboard HTML (modify this based on my request below)\n\`\`\`html\n${currentHtml.trim()}\n\`\`\``
      : '';

  return `${systemInstructions}${existingBlock}

---
### My Dashboard Request
${goalBlock}

Remember: output ONE complete standalone \`\`\`html ... \`\`\` document using \`window.UNO\` for live data so I can paste it straight back into UNO Data.`;
}
