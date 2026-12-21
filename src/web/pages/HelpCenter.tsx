import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Code2,
  Copy,
  ExternalLink,
  KeyRound,
  Layers,
  LifeBuoy,
  Lock,
  Mail,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { CONNECTOR_LIST } from '../../shared/connectors';
import {
  HELP_CATEGORIES,
  HELP_GUIDES,
  getHelpCategory,
  getHelpGuideBySlug,
  type GuideBlock,
  type HelpCategoryId,
} from '../content/helpGuides';
import type { PublicPageId } from './PublicSite';

interface HelpCenterViewProps {
  slug: string | null;
  onNavigate: (page: PublicPageId, customPath?: string) => void;
}

const CATEGORY_ICONS: Record<HelpCategoryId, React.ReactNode> = {
  'getting-started': <Sparkles size={18} />,
  sources: <Layers size={18} />,
  reporting: <BookOpen size={18} />,
  attribution: <Code2 size={18} />,
  security: <ShieldCheck size={18} />,
  troubleshooting: <LifeBuoy size={18} />,
};

function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <button type="button" className="hc-copy-btn mono" onClick={handleCopy}>
      {copied ? <Check size={12} /> : <Copy size={12} />}
      <span>{copied ? 'COPIED' : label.toUpperCase()}</span>
    </button>
  );
}

function CodeBlock({ label, code }: { label: string; code: string }) {
  return (
    <div className="hc-code-wrap">
      <div className="hc-code-head">
        <span className="mono">{label}</span>
        <CopyButton value={code} />
      </div>
      <pre className="hc-code-pre mono">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderGuideBlock(block: GuideBlock, idx: number) {
  switch (block.type) {
    case 'p':
      return (
        <p key={idx} className="hc-body-p">
          {block.text}
        </p>
      );
    case 'list':
      return (
        <ul key={idx} className="hc-body-list">
          {block.items.map((item, i) => (
            <li key={i}>{item}</li>
          ))}
        </ul>
      );
    case 'steps':
      return (
        <ol key={idx} className="hc-steps-list">
          {block.items.map((step, i) => (
            <li key={i} className="hc-step-item">
              <span className="hc-step-num mono">{String(i + 1).padStart(2, '0')}</span>
              <div>
                <strong>{step.title}</strong>
                <p>{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      );
    case 'callout':
      return (
        <div key={idx} className={`hc-callout hc-callout-${block.tone}`}>
          <div className="hc-callout-icon">
            {block.tone === 'warning' ? <AlertTriangle size={16} /> : <Sparkles size={16} />}
          </div>
          <div>
            <strong>{block.title}</strong>
            <p>{block.body}</p>
          </div>
        </div>
      );
    case 'code':
      return <CodeBlock key={idx} label={block.label} code={block.code} />;
    case 'table':
      return (
        <div key={idx} className="ps-spec-table hc-guide-table">
          <div
            className="ps-st-row head mono"
            style={{ gridTemplateColumns: `repeat(${block.headers.length}, minmax(0, 1fr))` }}
          >
            {block.headers.map((h, i) => (
              <span key={i}>{h.toUpperCase()}</span>
            ))}
          </div>
          {block.rows.map((row, rIdx) => (
            <div
              key={rIdx}
              className="ps-st-row"
              style={{ gridTemplateColumns: `repeat(${block.headers.length}, minmax(0, 1fr))` }}
            >
              {row.map((cell, cIdx) =>
                cIdx === 0 ? <strong key={cIdx}>{cell}</strong> : <span key={cIdx}>{cell}</span>
              )}
            </div>
          ))}
        </div>
      );
  }
}

export const HelpCenterView: React.FC<HelpCenterViewProps> = ({ slug, onNavigate }) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<'all' | HelpCategoryId>('all');

  const activeGuide = slug ? getHelpGuideBySlug(slug) : undefined;
  const activeGuideIdx = activeGuide
    ? HELP_GUIDES.findIndex((g) => g.slug === activeGuide.slug)
    : -1;
  const prevGuide = activeGuideIdx > 0 ? HELP_GUIDES[activeGuideIdx - 1] : null;
  const nextGuide =
    activeGuideIdx >= 0 && activeGuideIdx < HELP_GUIDES.length - 1
      ? HELP_GUIDES[activeGuideIdx + 1]
      : null;

  const filteredGuides = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return HELP_GUIDES.filter((g) => {
      const catMatch = activeCategory === 'all' || g.category === activeCategory;
      if (!catMatch) return false;
      if (!q) return true;
      const hay = [g.title, g.summary, ...g.keywords, g.category].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [searchQuery, activeCategory]);

  const popularGuides = useMemo(() => HELP_GUIDES.filter((g) => g.popular), []);

  // Article Detail View (/help/:slug)
  if (slug && activeGuide) {
    const category = getHelpCategory(activeGuide.category);
    return (
      <main>
        <section className="ps-subhero hc-subhero-compact">
          <div className="ps-container">
            <button
              type="button"
              className="hc-back-link mono"
              onClick={() => onNavigate('help', '/help')}
            >
              <ArrowLeft size={13} />
              HELP CENTER / {category ? category.kicker : 'GUIDES'}
            </button>
            <h1 className="ps-h1-sub hc-article-title">{activeGuide.title}</h1>
            <p className="ps-hero-sub">{activeGuide.summary}</p>
            <div className="ps-subhero-stats mono">
              <span>{category?.title.toUpperCase()}</span>
              <i />
              <span>{activeGuide.readTime.toUpperCase()}</span>
              <i />
              <span>UPDATED {activeGuide.updatedAt.toUpperCase()}</span>
            </div>
          </div>
        </section>

        <section className="ps-section-white hc-reader-section">
          <div className="ps-container hc-layout">
            <aside className="hc-sidebar" aria-label="Help guides navigation">
              <div className="hc-sidebar-group-title mono">ALL GUIDES</div>
              {HELP_CATEGORIES.map((cat) => {
                const guides = HELP_GUIDES.filter((g) => g.category === cat.id);
                return (
                  <div key={cat.id} className="hc-sidebar-cat">
                    <div className="hc-sidebar-cat-label">{cat.title}</div>
                    {guides.map((g) => (
                      <a
                        key={g.slug}
                        href={`/help/${g.slug}`}
                        className={`hc-sidebar-link ${g.slug === activeGuide.slug ? 'active' : ''}`}
                        onClick={(e) => {
                          if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                            e.preventDefault();
                            onNavigate('help', `/help/${g.slug}`);
                          }
                        }}
                      >
                        {g.title}
                      </a>
                    ))}
                  </div>
                );
              })}
            </aside>

            <article className="hc-article">
              {activeGuide.sections.length > 1 && (
                <div className="hc-toc">
                  <div className="hc-toc-title mono">ON THIS PAGE</div>
                  <div className="hc-toc-links">
                    {activeGuide.sections.map((sec) => (
                      <a key={sec.id} href={`#${sec.id}`}>
                        {sec.heading}
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {activeGuide.sections.map((sec) => (
                <section key={sec.id} id={sec.id} className="hc-article-section">
                  <h2>{sec.heading}</h2>
                  {sec.blocks.map((block, i) => renderGuideBlock(block, i))}
                </section>
              ))}

              <div className="hc-pager">
                {prevGuide ? (
                  <a
                    href={`/help/${prevGuide.slug}`}
                    className="hc-pager-card"
                    onClick={(e) => {
                      if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                        e.preventDefault();
                        onNavigate('help', `/help/${prevGuide.slug}`);
                      }
                    }}
                  >
                    <span className="mono">PREVIOUS</span>
                    <strong>
                      <ArrowLeft size={14} /> {prevGuide.title}
                    </strong>
                  </a>
                ) : (
                  <div />
                )}
                {nextGuide ? (
                  <a
                    href={`/help/${nextGuide.slug}`}
                    className="hc-pager-card right"
                    onClick={(e) => {
                      if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                        e.preventDefault();
                        onNavigate('help', `/help/${nextGuide.slug}`);
                      }
                    }}
                  >
                    <span className="mono">NEXT</span>
                    <strong>
                      {nextGuide.title} <ArrowRight size={14} />
                    </strong>
                  </a>
                ) : (
                  <div />
                )}
              </div>

              <div className="ps-ls-note hc-support-box">
                <div>
                  <strong>Still need help?</strong> Email{' '}
                  <a href="mailto:orlando@unomarketing.net">orlando@unomarketing.net</a> with your
                  workspace name and a quick screenshot. Support responds within 1 business day.
                </div>
              </div>
            </article>
          </div>
        </section>
      </main>
    );
  }

  // Hub View (/help or /guides)
  return (
    <main>
      <section className="ps-subhero">
        <div className="ps-container">
          <div className="ps-kicker light">
            <i />
            <span>HELP CENTER &amp; GUIDES</span>
          </div>
          <h1 className="ps-h1-sub">
            Guides for every <em>workflow inside UNO Data.</em>
          </h1>
          <p className="ps-hero-sub">
            Step-by-step setup guides for connecting your {CONNECTOR_LIST.length} marketing sources,
            building Looker Studio reports, sharing AI Dashboards, and managing workspace access.
          </p>

          <div className="hc-search-bar">
            <Search size={18} />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search guides, connectors, Looker Studio, attribution, roles..."
              aria-label="Search help guides"
            />
            {searchQuery && (
              <button
                type="button"
                className="hc-search-clear mono"
                onClick={() => setSearchQuery('')}
              >
                CLEAR
              </button>
            )}
          </div>

          <div className="ps-subhero-stats mono">
            <span>{HELP_GUIDES.length} GUIDES</span>
            <i />
            <span>{HELP_CATEGORIES.length} CATEGORIES</span>
            <i />
            <span>{CONNECTOR_LIST.length} CONNECTORS</span>
            <i />
            <span>1-BUSINESS-DAY SUPPORT</span>
          </div>
        </div>
      </section>

      <section className="ps-section-stone" id="categories">
        <div className="ps-container">
          <div className="hc-filter-row">
            <button
              type="button"
              className={`hc-pill mono ${activeCategory === 'all' ? 'active' : ''}`}
              onClick={() => setActiveCategory('all')}
            >
              ALL ({HELP_GUIDES.length})
            </button>
            {HELP_CATEGORIES.map((cat) => {
              const count = HELP_GUIDES.filter((g) => g.category === cat.id).length;
              return (
                <button
                  key={cat.id}
                  type="button"
                  className={`hc-pill mono ${activeCategory === cat.id ? 'active' : ''}`}
                  onClick={() => setActiveCategory(cat.id)}
                >
                  {cat.title.toUpperCase()} ({count})
                </button>
              );
            })}
          </div>

          {!searchQuery && activeCategory === 'all' && (
            <div className="hc-cat-grid">
              {HELP_CATEGORIES.map((cat) => {
                const count = HELP_GUIDES.filter((g) => g.category === cat.id).length;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    className="hc-cat-card"
                    onClick={() => setActiveCategory(cat.id)}
                  >
                    <div className="hc-cat-icon">{CATEGORY_ICONS[cat.id]}</div>
                    <span className="mono hc-cat-kicker">
                      {cat.kicker} &middot; {count} {count === 1 ? 'GUIDE' : 'GUIDES'}
                    </span>
                    <h3>{cat.title}</h3>
                    <p>{cat.description}</p>
                    <span className="hc-cat-cta">
                      Browse guides <ArrowRight size={14} />
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="hc-results-block">
            <div className="ps-kicker dark">
              <i />
              <span>
                {searchQuery
                  ? `SEARCH RESULTS (${filteredGuides.length})`
                  : activeCategory === 'all'
                  ? 'ALL HELP GUIDES'
                  : getHelpCategory(activeCategory)?.kicker || 'GUIDES'}
              </span>
            </div>
            <h2 className="ps-h2">
              {searchQuery
                ? `Matches for "${searchQuery}"`
                : activeCategory === 'all'
                ? 'Browse every guide.'
                : getHelpCategory(activeCategory)?.title}
            </h2>

            {filteredGuides.length === 0 ? (
              <div className="hc-empty">
                <p>No guides matched your search. Try another term or reach out directly below.</p>
                <button
                  type="button"
                  className="ps-btn-coral-pill"
                  onClick={() => {
                    setSearchQuery('');
                    setActiveCategory('all');
                  }}
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              <div className="hc-guide-grid">
                {filteredGuides.map((g) => {
                  const cat = getHelpCategory(g.category);
                  return (
                    <a
                      key={g.slug}
                      href={`/help/${g.slug}`}
                      className="hc-guide-card"
                      onClick={(e) => {
                        if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                          e.preventDefault();
                          onNavigate('help', `/help/${g.slug}`);
                        }
                      }}
                    >
                      <div className="hc-guide-card-top mono">
                        <span>{cat?.title.toUpperCase()}</span>
                        <span>{g.readTime.toUpperCase()}</span>
                      </div>
                      <h3>{g.title}</h3>
                      <p>{g.summary}</p>
                      <span className="hc-cat-cta">
                        Read guide <ArrowRight size={14} />
                      </span>
                    </a>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="ps-section-white" id="support">
        <div className="ps-container">
          <div className="ps-kicker dark">
            <i />
            <span>QUICK START &amp; SUPPORT</span>
          </div>
          <h2 className="ps-h2">Popular starting points.</h2>
          <div className="ps-spec-table">
            <div className="ps-st-row head mono">
              <span>TOPIC</span>
              <span>DESTINATION</span>
              <span>SUMMARY</span>
            </div>
            {popularGuides.map((g) => (
              <div key={g.slug} className="ps-st-row">
                <strong>
                  <a
                    href={`/help/${g.slug}`}
                    className="hc-table-link"
                    onClick={(e) => {
                      if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                        e.preventDefault();
                        onNavigate('help', `/help/${g.slug}`);
                      }
                    }}
                  >
                    {g.title}
                  </a>
                </strong>
                <span className="mono" style={{ fontSize: 12 }}>
                  /help/{g.slug}
                </span>
                <span>{g.summary}</span>
              </div>
            ))}
            <div className="ps-st-row">
              <strong>
                <a
                  href="/looker-studio"
                  className="hc-table-link"
                  onClick={(e) => {
                    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                      e.preventDefault();
                      onNavigate('looker_studio');
                    }
                  }}
                >
                  Looker Studio Connector Page
                </a>
              </strong>
              <span className="mono" style={{ fontSize: 12 }}>
                /looker-studio
              </span>
              <span>Direct launch link, supported platform directory, and troubleshooting.</span>
            </div>
            <div className="ps-st-row">
              <strong>Direct Support</strong>
              <span>1-Business-Day Response</span>
              <span>
                Email{' '}
                <a href="mailto:orlando@unomarketing.net" className="hc-table-link">
                  orlando@unomarketing.net
                </a>{' '}
                or review our{' '}
                <a href="/privacy" className="hc-table-link">
                  Privacy Policy
                </a>{' '}
                and{' '}
                <a href="/terms" className="hc-table-link">
                  Terms of Service
                </a>
                .
              </span>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
};

// =============================================================================
// UNLISTED DEVELOPER DOCUMENTATION: /docs/mcp
// =============================================================================

interface McpToolDoc {
  name: string;
  group: 'Metrics & Attribution' | 'Dashboards' | 'Sync';
  scope: string;
  summary: string;
  params: string;
}

const MCP_TOOL_DOCS: McpToolDoc[] = [
  {
    name: 'list_accounts',
    group: 'Metrics & Attribution',
    scope: 'metrics:read',
    summary: 'List connected accounts with client tags, platform IDs, sync status, row counts, and last sync timestamps.',
    params: 'source?, client?',
  },
  {
    name: 'get_overview',
    group: 'Metrics & Attribution',
    scope: 'metrics:read',
    summary: 'Blended cross-channel KPIs, prior-period comparisons (previousKpis), daily series, and platform/account rollups.',
    params: 'date_preset?, date_from?, date_to?, sources?, accounts?, clients?',
  },
  {
    name: 'query_metrics',
    group: 'Metrics & Attribution',
    scope: 'metrics:read',
    summary: 'Query normalized metrics with flexible grouping, sorting, limits (1-500), and automatic derived ratios (ROAS, CTR, CPC, CPA, CPL, CPM).',
    params: 'date_preset?, date_from?, date_to?, sources?, accounts?, clients?, group_by?, fields?, sort_by?, sort_dir?, limit?',
  },
  {
    name: 'query_breakdowns',
    group: 'Metrics & Attribution',
    scope: 'metrics:read',
    summary: 'Dimensional breakdowns including content (posts/Reels/Shorts/videos), geo, device, placement, age_gender, and search_term.',
    params: 'breakdown_type (required), date_preset?, date_from?, date_to?, sources?, accounts?, clients?, group_by?, sort_by?, sort_dir?, limit?',
  },
  {
    name: 'list_supported_connectors',
    group: 'Metrics & Attribution',
    scope: 'metrics:read',
    summary: 'List supported data source connectors along with categories and auth capabilities.',
    params: 'none',
  },
  {
    name: 'get_attribution_summary',
    group: 'Metrics & Attribution',
    scope: 'metrics:read',
    summary: 'Executive attribution metrics: MER, aMER, blended CAC & nCAC, new vs. returning split, and verified vs. platform-reported revenue gap.',
    params: 'date_preset?, date_from?, date_to?, sources?, accounts?, clients?, reporting_currency?',
  },
  {
    name: 'get_creative_fatigue',
    group: 'Metrics & Attribution',
    scope: 'metrics:read',
    summary: 'Detect fatigued paid ads comparing recent 7d vs. prior 7d CTR drops, CPM inflation, CPA creep, and frequency ranked by spend at risk.',
    params: 'date_preset?, date_from?, date_to?, sources?, accounts?, clients?, min_spend?, limit?',
  },
  {
    name: 'get_anomalies_and_pacing',
    group: 'Metrics & Attribution',
    scope: 'metrics:read',
    summary: 'Detect zero-spend outages, +/-40% daily spend swings, CPA spikes, ROAS drops, and month-to-date spend pacing by client.',
    params: 'as_of_date?, sources?, accounts?, clients?, reporting_currency?',
  },
  {
    name: 'export_mmm_dataset',
    group: 'Metrics & Attribution',
    scope: 'metrics:read',
    summary: 'Wide-format weekly or daily Marketing Mix Modeling dataset with FX-normalized revenue, orders, per-channel spend/impressions, and controls.',
    params: 'date_preset?, date_from?, date_to?, granularity?, accounts?, clients?, reporting_currency?',
  },
  {
    name: 'list_dashboards',
    group: 'Dashboards',
    scope: 'dashboards:read',
    summary: 'List saved Studio widget dashboards and AI HTML dashboards with IDs, slugs, live URLs, scopes, and layout modes.',
    params: 'render_mode? (studio_widgets | ai_html)',
  },
  {
    name: 'get_dashboard_summary',
    group: 'Dashboards',
    scope: 'dashboards:read',
    summary: 'Fetch a dashboard configuration plus live scoped KPI summary, period comparison, and source/account breakdowns.',
    params: 'dashboard_id (required), date_preset?, date_from?, date_to?',
  },
  {
    name: 'upsert_ai_dashboard',
    group: 'Dashboards',
    scope: 'dashboards:write',
    summary: 'Create or update an AI HTML dashboard wired to window.UNO for live data. Returns saved dashboard ID and live preview URL.',
    params: 'html_code (required), dashboard_id?, title?, description?, client_scope?, account_scope?, layout_mode?, default_date_preset?',
  },
  {
    name: 'trigger_sync',
    group: 'Sync',
    scope: 'sync:write',
    summary: 'Trigger an immediate data sync for a specific connection ID or all active connections matching a source or client.',
    params: 'connection_id?, source?, client?, lookback_days?',
  },
];

const MCP_SCOPES = [
  { scope: 'mcp:read', desc: 'Read-only access to all reporting metrics, breakdowns, attribution, anomalies, dashboards, and MCP resources.' },
  { scope: 'mcp:write', desc: 'Read & write access including creating/updating AI dashboards and triggering data syncs.' },
  { scope: 'metrics:read', desc: 'Required for list_accounts, get_overview, query_metrics, query_breakdowns, attribution, fatigue, anomalies, MMM export, and resources.' },
  { scope: 'dashboards:read', desc: 'Required for list_dashboards and get_dashboard_summary.' },
  { scope: 'dashboards:write', desc: 'Required for upsert_ai_dashboard.' },
  { scope: 'sync:write', desc: 'Required for trigger_sync.' },
];

const BASE_ORIGIN = 'https://data.unomarketing.net';

const COMPOSIO_DCR_JSON = JSON.stringify(
  [
    {
      mode: 'DCR_OAUTH',
      discovery_url: `${BASE_ORIGIN}/.well-known/oauth-authorization-server`,
    },
  ],
  null,
  2
);

const COMPOSIO_API_KEY_JSON = JSON.stringify(
  [
    {
      mode: 'API_KEY',
      headers: {
        Authorization: 'Bearer {{generic_api_key}}',
      },
    },
  ],
  null,
  2
);

const COMPOSIO_TS_SNIPPET = `import { Composio } from '@composio/core';

const composio = new Composio({ apiKey: process.env.COMPOSIO_API_KEY });

await composio.customToolkits.create({
  slug: 'uno_data',
  name: 'UNO Data',
  description: 'Unified marketing analytics, attribution, anomalies, and dashboards.',
  mcpUrl: '${BASE_ORIGIN}/mcp',
  authSchemes: [
    {
      mode: 'DCR_OAUTH',
      discovery_url: '${BASE_ORIGIN}/.well-known/oauth-authorization-server',
    },
  ],
});`;

const MCP_CLIENT_CONFIG = JSON.stringify(
  {
    mcpServers: {
      'uno-data': {
        url: `${BASE_ORIGIN}/mcp`,
        headers: {
          Authorization: 'Bearer YOUR_UNO_DATA_API_KEY',
        },
      },
    },
  },
  null,
  2
);

const CURL_SNIPPET = `# 1. Initialize MCP session
curl -sS -X POST ${BASE_ORIGIN}/mcp \\
  -H "Authorization: Bearer YOUR_UNO_DATA_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"test-client","version":"1.0.0"}}}'

# 2. List available MCP tools
curl -sS -X POST ${BASE_ORIGIN}/mcp \\
  -H "Authorization: Bearer YOUR_UNO_DATA_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}'

# 3. Query normalized metrics via REST API v1
curl -sS "${BASE_ORIGIN}/api/v1/all?date_preset=last_30d" \\
  -H "Authorization: Bearer YOUR_UNO_DATA_API_KEY"`;

export const McpDocsView: React.FC<{ onNavigate: (page: PublicPageId, customPath?: string) => void }> = ({
  onNavigate,
}) => {
  const [setupTab, setSetupTab] = useState<'composio_oauth' | 'composio_key' | 'client_json' | 'curl'>(
    'composio_oauth'
  );

  return (
    <main>
      <section className="ps-subhero">
        <div className="ps-container">
          <div className="ps-kicker light">
            <i />
            <span>DEVELOPER DOCUMENTATION &middot; MCP &amp; REST API</span>
          </div>
          <h1 className="ps-h1-sub">
            UNO Data <em>Remote MCP Server</em> &amp; API Reference.
          </h1>
          <p className="ps-hero-sub">
            Technical reference for connecting AI assistants, workflow orchestrators, and internal tools to UNO Data using Streamable HTTP MCP with OAuth 2.1 Dynamic Client Registration (RFC 7591) or scoped API keys.
          </p>
          <div className="ps-ls-actions">
            <a href="#endpoints" className="ps-btn-coral-pill">
              Endpoints &amp; Auth <ArrowRight size={15} />
            </a>
            <a href="#tools" className="ps-btn-ghost-pill">
              13 MCP Tools
            </a>
            <a href="#composio" className="ps-btn-ghost-pill">
              Integration Setup
            </a>
          </div>
          <div className="ps-subhero-stats mono">
            <span>STREAMABLE HTTP</span>
            <i />
            <span>OAUTH 2.1 + PKCE S256</span>
            <i />
            <span>RFC 7591 DCR</span>
            <i />
            <span>{CONNECTOR_LIST.length} DATA SOURCES</span>
            <i />
            <span>13 TOOLS &middot; 2 RESOURCES</span>
          </div>
        </div>
      </section>

      <section className="ps-section-white hc-reader-section">
        <div className="ps-container hc-layout">
          <aside className="hc-sidebar" aria-label="Developer docs navigation">
            <div className="hc-sidebar-group-title mono">MCP REFERENCE</div>
            <div className="hc-sidebar-cat">
              <a href="#overview" className="hc-sidebar-link">Overview &amp; Server Info</a>
              <a href="#endpoints" className="hc-sidebar-link">Endpoints &amp; Discovery</a>
              <a href="#auth" className="hc-sidebar-link">Authentication &amp; OAuth 2.1</a>
              <a href="#composio" className="hc-sidebar-link">Client &amp; Composio Setup</a>
              <a href="#scopes" className="hc-sidebar-link">Scopes &amp; Permissions</a>
              <a href="#tools" className="hc-sidebar-link">MCP Tools (13)</a>
              <a href="#resources" className="hc-sidebar-link">MCP Resources (2)</a>
              <a href="#rest-api" className="hc-sidebar-link">REST API v1 Endpoints</a>
              <a href="#dates" className="hc-sidebar-link">Date Presets &amp; Filters</a>
              <a href="#support" className="hc-sidebar-link">Access &amp; Support</a>
            </div>
          </aside>

          <article className="hc-article">
            <section id="overview" className="hc-article-section">
              <div className="ps-kicker dark">
                <i />
                <span>OVERVIEW</span>
              </div>
              <h2>Connection basics</h2>
              <p className="hc-body-p">
                UNO Data exposes a remote Streamable HTTP Model Context Protocol (MCP) server alongside a unified REST API v1. All endpoints run over HTTPS with strict workspace isolation and least-privilege scopes.
              </p>
              <div className="ps-spec-table hc-guide-table">
                <div className="ps-st-row head mono" style={{ gridTemplateColumns: '0.85fr 1.55fr' }}>
                  <span>PROPERTY</span>
                  <span>VALUE</span>
                </div>
                <div className="ps-st-row" style={{ gridTemplateColumns: '0.85fr 1.55fr' }}>
                  <strong>Server Name &amp; Version</strong>
                  <span className="mono">uno-data (v1.0.0)</span>
                </div>
                <div className="ps-st-row" style={{ gridTemplateColumns: '0.85fr 1.55fr' }}>
                  <strong>Primary MCP URL</strong>
                  <span className="mono">{BASE_ORIGIN}/mcp (no redirects)</span>
                </div>
                <div className="ps-st-row" style={{ gridTemplateColumns: '0.85fr 1.55fr' }}>
                  <strong>Transport</strong>
                  <span>Streamable HTTP (JSON-RPC 2.0 over HTTPS POST/GET)</span>
                </div>
                <div className="ps-st-row" style={{ gridTemplateColumns: '0.85fr 1.55fr' }}>
                  <strong>Supported Protocol Versions</strong>
                  <span className="mono">2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05</span>
                </div>
                <div className="ps-st-row" style={{ gridTemplateColumns: '0.85fr 1.55fr' }}>
                  <strong>Auth Modes</strong>
                  <span>OAuth 2.1 (Authorization Code + PKCE S256 + RFC 7591 DCR) or scoped API key Bearer / x-api-key</span>
                </div>
                <div className="ps-st-row" style={{ gridTemplateColumns: '0.85fr 1.55fr' }}>
                  <strong>Account Access</strong>
                  <span>Invite-only (authorized agency teams and clients bring their own UNO Data workspace)</span>
                </div>
              </div>
            </section>

            <section id="endpoints" className="hc-article-section">
              <div className="ps-kicker dark">
                <i />
                <span>DISCOVERY</span>
              </div>
              <h2>Endpoints &amp; OAuth metadata</h2>
              <div className="ps-spec-table hc-guide-table">
                <div className="ps-st-row head mono" style={{ gridTemplateColumns: '0.6fr 1.25fr 1.15fr' }}>
                  <span>METHOD</span>
                  <span>URL</span>
                  <span>PURPOSE</span>
                </div>
                {[
                  ['POST / GET', '/mcp', 'Primary remote MCP Streamable HTTP endpoint (also aliased at /api/mcp).'],
                  ['GET', '/.well-known/oauth-protected-resource', 'RFC 9728 Protected Resource Metadata (also /mcp and /api/mcp variants).'],
                  ['GET', '/.well-known/oauth-authorization-server', 'RFC 8414 Authorization Server Metadata (open CORS for auto-discovery).'],
                  ['POST', '/oauth/register', 'RFC 7591 Dynamic Client Registration (DCR) endpoint.'],
                  ['GET', '/oauth/authorize', 'OAuth 2.1 Authorization Code + PKCE S256 consent screen.'],
                  ['POST', '/oauth/token', 'Token exchange & refresh token rotation endpoint.'],
                  ['POST', '/oauth/revoke', 'Token revocation endpoint.'],
                ].map(([method, path, purpose]) => (
                  <div key={path} className="ps-st-row" style={{ gridTemplateColumns: '0.6fr 1.25fr 1.15fr' }}>
                    <strong className="mono" style={{ fontSize: 12 }}>{method}</strong>
                    <span className="mono" style={{ fontSize: 12, wordBreak: 'break-all' }}>{BASE_ORIGIN}{path}</span>
                    <span>{purpose}</span>
                  </div>
                ))}
              </div>
            </section>

            <section id="auth" className="hc-article-section">
              <div className="ps-kicker dark">
                <i />
                <span>AUTHENTICATION</span>
              </div>
              <h2>OAuth 2.1 (DCR) &amp; API Keys</h2>
              <div className="ps-pipeline-grid hc-two-col">
                <div className="ps-pipe-step">
                  <span className="mono">
                    <Lock size={12} style={{ verticalAlign: -1, marginRight: 6 }} />
                    OAUTH 2.1 + PKCE S256
                  </span>
                  <h3>Recommended for directories &amp; AI clients</h3>
                  <p>
                    Supports RFC 9728 / RFC 8414 auto-discovery, RFC 7591 Dynamic Client Registration, PKCE S256, and refresh token rotation. Any valid HTTPS callback URL, localhost HTTP callback, or native desktop scheme (such as <code>cursor://</code> or <code>claude://</code>) is permitted.
                  </p>
                </div>
                <div className="ps-pipe-step">
                  <span className="mono">
                    <KeyRound size={12} style={{ verticalAlign: -1, marginRight: 6 }} />
                    SCOPED API KEY
                  </span>
                  <h3>Recommended for scripts &amp; server tools</h3>
                  <p>
                    Generate a scoped key inside <strong>UNO Data &rarr; Settings &rarr; API Keys</strong>. Send it via <code>Authorization: Bearer YOUR_KEY</code> or <code>x-api-key: YOUR_KEY</code>. Keys support workspace, client, and account scoping and can be revoked anytime.
                  </p>
                </div>
              </div>
              <div className="hc-callout hc-callout-note" style={{ marginTop: 18 }}>
                <div className="hc-callout-icon">
                  <Terminal size={16} />
                </div>
                <div>
                  <strong>OAuth discovery notes</strong>
                  <p>
                    Token endpoint auth methods supported: <code>none</code>, <code>client_secret_post</code>, and <code>client_secret_basic</code>. Response type: <code>code</code>. Grant types: <code>authorization_code</code> and <code>refresh_token</code>.
                  </p>
                </div>
              </div>
            </section>

            <section id="composio" className="hc-article-section">
              <div className="ps-kicker dark">
                <i />
                <span>CLIENT SETUP</span>
              </div>
              <h2>Quick configuration examples</h2>
              <div className="hc-filter-row" style={{ marginBottom: 14 }}>
                <button
                  type="button"
                  className={`hc-pill mono ${setupTab === 'composio_oauth' ? 'active' : ''}`}
                  onClick={() => setSetupTab('composio_oauth')}
                >
                  COMPOSIO (DCR OAUTH)
                </button>
                <button
                  type="button"
                  className={`hc-pill mono ${setupTab === 'composio_key' ? 'active' : ''}`}
                  onClick={() => setSetupTab('composio_key')}
                >
                  COMPOSIO (API KEY)
                </button>
                <button
                  type="button"
                  className={`hc-pill mono ${setupTab === 'client_json' ? 'active' : ''}`}
                  onClick={() => setSetupTab('client_json')}
                >
                  MCP CLIENT JSON
                </button>
                <button
                  type="button"
                  className={`hc-pill mono ${setupTab === 'curl' ? 'active' : ''}`}
                  onClick={() => setSetupTab('curl')}
                >
                  CURL SMOKE TEST
                </button>
              </div>

              {setupTab === 'composio_oauth' && (
                <>
                  <CodeBlock label="AUTH SCHEMES (DCR_OAUTH)" code={COMPOSIO_DCR_JSON} />
                  <CodeBlock label="TYPESCRIPT SDK EXAMPLE" code={COMPOSIO_TS_SNIPPET} />
                </>
              )}
              {setupTab === 'composio_key' && (
                <CodeBlock label="AUTH SCHEMES (API_KEY)" code={COMPOSIO_API_KEY_JSON} />
              )}
              {setupTab === 'client_json' && (
                <CodeBlock label="MCP SERVER CONFIG JSON" code={MCP_CLIENT_CONFIG} />
              )}
              {setupTab === 'curl' && <CodeBlock label="BASH / CURL" code={CURL_SNIPPET} />}
            </section>

            <section id="scopes" className="hc-article-section">
              <div className="ps-kicker dark">
                <i />
                <span>PERMISSIONS</span>
              </div>
              <h2>Scopes &amp; least privilege</h2>
              <p className="hc-body-p">
                Every MCP tool and resource verifies the caller&apos;s OAuth token or API key scope before executing. Users can choose read-only (<code>mcp:read</code>) during OAuth consent even if a client asks for broader access.
              </p>
              <div className="ps-spec-table hc-guide-table">
                <div className="ps-st-row head mono" style={{ gridTemplateColumns: '0.7fr 1.9fr' }}>
                  <span>SCOPE</span>
                  <span>DESCRIPTION</span>
                </div>
                {MCP_SCOPES.map((s) => (
                  <div key={s.scope} className="ps-st-row" style={{ gridTemplateColumns: '0.7fr 1.9fr' }}>
                    <strong className="mono">{s.scope}</strong>
                    <span>{s.desc}</span>
                  </div>
                ))}
              </div>
            </section>

            <section id="tools" className="hc-article-section">
              <div className="ps-kicker dark">
                <i />
                <span>MCP TOOLS</span>
              </div>
              <h2>Tool reference ({MCP_TOOL_DOCS.length} tools)</h2>
              <div className="ps-spec-table hc-guide-table">
                <div className="ps-st-row head mono" style={{ gridTemplateColumns: '0.9fr 0.65fr 1.45fr' }}>
                  <span>TOOL &amp; GROUP</span>
                  <span>SCOPE</span>
                  <span>DESCRIPTION &amp; PARAMETERS</span>
                </div>
                {MCP_TOOL_DOCS.map((t) => (
                  <div key={t.name} className="ps-st-row" style={{ gridTemplateColumns: '0.9fr 0.65fr 1.45fr' }}>
                    <div>
                      <strong className="mono" style={{ display: 'block', fontSize: 13 }}>{t.name}</strong>
                      <span className="hc-tool-group mono">{t.group.toUpperCase()}</span>
                    </div>
                    <span className="mono" style={{ fontSize: 12 }}>{t.scope}</span>
                    <div>
                      <span style={{ display: 'block', marginBottom: 6 }}>{t.summary}</span>
                      <span className="mono hc-tool-params">Params: {t.params}</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section id="resources" className="hc-article-section">
              <div className="ps-kicker dark">
                <i />
                <span>MCP RESOURCES</span>
              </div>
              <h2>Readable JSON resources</h2>
              <div className="ps-spec-table hc-guide-table">
                <div className="ps-st-row head mono" style={{ gridTemplateColumns: '0.75fr 0.6fr 1.65fr' }}>
                  <span>URI</span>
                  <span>SCOPE</span>
                  <span>DESCRIPTION</span>
                </div>
                <div className="ps-st-row" style={{ gridTemplateColumns: '0.75fr 0.6fr 1.65fr' }}>
                  <strong className="mono">uno://accounts</strong>
                  <span className="mono" style={{ fontSize: 12 }}>metrics:read</span>
                  <span>Live JSON inventory of connected platforms, client tags, account IDs, and sync status in the authorized workspace.</span>
                </div>
                <div className="ps-st-row" style={{ gridTemplateColumns: '0.75fr 0.6fr 1.65fr' }}>
                  <strong className="mono">uno://schema</strong>
                  <span className="mono" style={{ fontSize: 12 }}>metrics:read</span>
                  <span>Complete JSON catalog of queryable metrics, derived ratios, dimensions, and supported breakdown types.</span>
                </div>
              </div>
            </section>

            <section id="rest-api" className="hc-article-section">
              <div className="ps-kicker dark">
                <i />
                <span>REST API</span>
              </div>
              <h2>REST API v1 endpoints</h2>
              <p className="hc-body-p">
                All REST API v1 endpoints accept <code>Authorization: Bearer YOUR_KEY</code> or <code>x-api-key</code> and return JSON.
              </p>
              <div className="ps-spec-table hc-guide-table">
                <div className="ps-st-row head mono" style={{ gridTemplateColumns: '0.5fr 1.1fr 1.4fr' }}>
                  <span>METHOD</span>
                  <span>PATH</span>
                  <span>PURPOSE</span>
                </div>
                {[
                  ['GET', '/api/v1/all', 'Query blended normalized metrics across all connected sources.'],
                  ['GET', '/api/v1/:connector', 'Query normalized metrics for a single connector ID (e.g. meta_ads, google_ads, ga4).'],
                  ['GET', '/api/v1/breakdowns', 'Query content, geo, device, placement, age_gender, or search_term breakdowns.'],
                  ['GET', '/api/v1/attribution', 'Attribution summary: MER, aMER, CAC, nCAC, and verified vs. platform revenue.'],
                  ['GET', '/api/v1/creative-fatigue', 'Recent 7d vs. prior 7d paid ad creative fatigue rankings.'],
                  ['GET', '/api/v1/anomalies', 'Daily paid-media anomalies and MTD spend pacing projections.'],
                  ['GET', '/api/v1/mmm-export', 'Wide-format weekly or daily MMM dataset.'],
                  ['POST', '/api/v1/surveys/ingest', 'Ingest post-purchase survey responses (requires write-scoped API key).'],
                  ['GET', '/api/v1/connector/schema', 'Normalized field schema metadata (OAuth Bearer compatible).'],
                  ['GET', '/api/v1/connector/options', 'Available platforms, clients, and accounts for the authorized workspace.'],
                  ['GET / POST', '/api/v1/connector/data', 'Structured reporting query endpoint for BI connectors.'],
                ].map(([method, p, purpose]) => (
                  <div key={p} className="ps-st-row" style={{ gridTemplateColumns: '0.5fr 1.1fr 1.4fr' }}>
                    <strong className="mono" style={{ fontSize: 12 }}>{method}</strong>
                    <span className="mono" style={{ fontSize: 12 }}>{p}</span>
                    <span>{purpose}</span>
                  </div>
                ))}
              </div>
            </section>

            <section id="dates" className="hc-article-section">
              <div className="ps-kicker dark">
                <i />
                <span>PARAMETERS</span>
              </div>
              <h2>Supported date presets &amp; filtering</h2>
              <p className="hc-body-p">
                Pass either an explicit <code>date_from</code> / <code>date_to</code> range (<code>YYYY-MM-DD</code>) or one of the preset keys below:
              </p>
              <div className="hc-preset-chips mono">
                {[
                  'today',
                  'yesterday',
                  'last_7d',
                  'last_14d',
                  'last_30d',
                  'last_90d',
                  'this_month',
                  'last_month',
                  'this_year',
                  'last_12m',
                  'last_year',
                  'all_time',
                ].map((preset) => (
                  <span key={preset}>{preset}</span>
                ))}
              </div>
            </section>

            <section id="support" className="hc-article-section">
              <div className="ps-kicker dark">
                <i />
                <span>ACCESS &amp; SUPPORT</span>
              </div>
              <h2>Reviewer access &amp; governance</h2>
              <div className="ps-spec-table hc-guide-table">
                <div className="ps-st-row head mono" style={{ gridTemplateColumns: '0.8fr 1.8fr' }}>
                  <span>ITEM</span>
                  <span>DETAILS</span>
                </div>
                <div className="ps-st-row" style={{ gridTemplateColumns: '0.8fr 1.8fr' }}>
                  <strong>Workspace access</strong>
                  <span>UNO Data is invite-only. Integration reviewers can request a dedicated test account via email (credentials are shared privately, never posted publicly).</span>
                </div>
                <div className="ps-st-row" style={{ gridTemplateColumns: '0.8fr 1.8fr' }}>
                  <strong>Technical contact</strong>
                  <span>
                    <a href="mailto:orlando@unomarketing.net" className="hc-table-link">
                      <Mail size={13} style={{ verticalAlign: -2, marginRight: 5 }} />
                      orlando@unomarketing.net
                    </a>{' '}
                    (1-business-day response)
                  </span>
                </div>
                <div className="ps-st-row" style={{ gridTemplateColumns: '0.8fr 1.8fr' }}>
                  <strong>Logo asset</strong>
                  <span className="mono" style={{ fontSize: 12 }}>
                    <a href={`${BASE_ORIGIN}/uno-data-logo.png`} target="_blank" rel="noopener noreferrer" className="hc-table-link">
                      {BASE_ORIGIN}/uno-data-logo.png <ExternalLink size={11} style={{ verticalAlign: -1 }} />
                    </a>
                  </span>
                </div>
                <div className="ps-st-row" style={{ gridTemplateColumns: '0.8fr 1.8fr' }}>
                  <strong>Policies</strong>
                  <span>
                    <a href="/privacy" className="hc-table-link">Privacy Policy</a> &middot;{' '}
                    <a href="/terms" className="hc-table-link">Terms of Service</a> &middot;{' '}
                    <a
                      href="/help"
                      className="hc-table-link"
                      onClick={(e) => {
                        if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                          e.preventDefault();
                          onNavigate('help', '/help');
                        }
                      }}
                    >
                      Help Center
                    </a>
                  </span>
                </div>
              </div>
            </section>
          </article>
        </div>
      </section>
    </main>
  );
};
