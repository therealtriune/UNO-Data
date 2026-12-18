import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Lock,
  Menu,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { CONNECTOR_LIST } from '../../shared/connectors';
import type { ConnectorCategory } from '../../shared/types';
import { PlatformIcon } from '../components/PlatformIcon';

export type PublicPageId =
  | 'home'
  | 'platform'
  | 'connectors'
  | 'ai-mcp'
  | 'attribution'
  | 'security'
  | 'login';

const PUBLIC_PATHS: Record<PublicPageId, string> = {
  home: '/',
  platform: '/platform',
  connectors: '/connectors',
  'ai-mcp': '/ai-mcp',
  attribution: '/attribution-overview',
  security: '/security',
  login: '/login',
};

function resolvePublicPageFromPath(): PublicPageId {
  const path = window.location.pathname.replace(/\/+$/, '').toLowerCase() || '/';
  if (path === '/platform') return 'platform';
  if (path === '/connectors') return 'connectors';
  if (path === '/ai-mcp' || path === '/mcp-overview') return 'ai-mcp';
  if (path === '/attribution-overview') return 'attribution';
  if (path === '/security') return 'security';
  if (path === '/login' || path === '/signin') return 'login';
  return 'home';
}

interface PublicSiteProps {
  passwordInput: string;
  onPasswordChange: (val: string) => void;
  loginError: string | null;
  onLogin: (e: React.FormEvent) => void;
}

type HeroPreviewTab = 'overview' | 'attribution' | 'reports';
type McpToolKey = 'overview' | 'fatigue' | 'content' | 'accounts';

const MCP_PREVIEW_RESPONSES: Record<McpToolKey, { call: string; json: string; desc: string }> = {
  overview: {
    call: 'get_overview({ date_preset: "last_30d", group_by: "source" })',
    desc: 'Cross-channel spend, verified revenue, MER, and period-over-period comparisons.',
    json: `{
  "status": "connected",
  "period": "last_30d",
  "blended_mer": 4.57,
  "reconciled_revenue": 1914600,
  "channels": [
    { "source": "google_ads", "spend": 148400, "roas": 4.82 },
    { "source": "meta_ads",   "spend": 132100, "roas": 4.24 },
    { "source": "amazon_dsp", "spend":  64820, "roas": 3.89 },
    { "source": "apple_ads",  "spend":  41200, "roas": 5.10 }
  ]
}`,
  },
  fatigue: {
    call: 'get_creative_fatigue({ date_preset: "last_30d", min_spend: 1500 })',
    desc: 'Automated frequency spike and CTR decay detection across active ad sets.',
    json: `{
  "flagged_creatives": 2,
  "healthy_creatives": 14,
  "alerts": [
    { "ad": "Spring_Offer_UGC_04", "source": "meta_ads",   "frequency": 4.9, "ctr_delta": "-34%", "status": "FATIGUED" },
    { "ad": "CTV_Brand_Spot_30s",  "source": "stackadapt", "frequency": 4.1, "ctr_delta": "-21%", "status": "WATCH" }
  ]
}`,
  },
  content: {
    call: 'query_breakdowns({ breakdown_type: "content", sources: ["youtube_analytics", "meta_organic"], limit: 3 })',
    desc: 'Individual video, Short, Reel, and post metrics with preview thumbnails and links.',
    json: `{
  "rows": [
    { "format": "YouTube Short",  "title": "Weekly Highlight Breakdown", "views": 94200, "engagements": 5120 },
    { "format": "YouTube Video",  "title": "Q4 Strategy Deep Dive",      "views": 48900, "engagements": 3180 },
    { "format": "Instagram Reel", "title": "Behind the Scenes Studio",   "views": 28400, "engagements": 2490 }
  ]
}`,
  },
  accounts: {
    call: 'list_accounts({ client: "Enterprise Retail" })',
    desc: 'Inspect synced accounts, client tags, row counts, and sync health in real time.',
    json: `{
  "client_scope": "Enterprise Retail",
  "active_connections": 7,
  "sources": ["google_ads", "meta_ads", "amazon_dsp", "apple_ads", "ga4", "shopify", "klaviyo"],
  "last_sync": "2 minutes ago"
}`,
  },
};

export const PublicSite: React.FC<PublicSiteProps> = ({
  passwordInput,
  onPasswordChange,
  loginError,
  onLogin,
}) => {
  const [page, setPage] = useState<PublicPageId>(resolvePublicPageFromPath);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [heroTab, setHeroTab] = useState<HeroPreviewTab>('overview');
  const [mcpTool, setMcpTool] = useState<McpToolKey>('overview');
  const [connSearch, setConnSearch] = useState('');
  const [connCategory, setConnCategory] = useState<'all' | ConnectorCategory>('all');

  const navigate = (next: PublicPageId) => {
    setPage(next);
    setMobileMenuOpen(false);
    const target = PUBLIC_PATHS[next];
    if (window.location.pathname !== target) {
      window.history.pushState({ publicPage: next }, '', target);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    const onPop = () => setPage(resolvePublicPageFromPath());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const filteredConnectors = useMemo(() => {
    const q = connSearch.trim().toLowerCase();
    return CONNECTOR_LIST.filter((c) => {
      const catMatch = connCategory === 'all' || c.category === connCategory;
      const textMatch =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q);
      return catMatch && textMatch;
    });
  }, [connSearch, connCategory]);

  const categoryCounts = useMemo(() => {
    return {
      all: CONNECTOR_LIST.length,
      paid_media: CONNECTOR_LIST.filter((c) => c.category === 'paid_media').length,
      analytics: CONNECTOR_LIST.filter((c) => c.category === 'analytics').length,
      commerce: CONNECTOR_LIST.filter((c) => c.category === 'commerce').length,
      crm: CONNECTOR_LIST.filter((c) => c.category === 'crm').length,
    };
  }, []);

  const navItems: Array<{ id: PublicPageId; label: string }> = [
    { id: 'platform', label: 'Platform' },
    { id: 'connectors', label: 'Connectors' },
    { id: 'ai-mcp', label: 'AI & MCP' },
    { id: 'attribution', label: 'Attribution' },
    { id: 'security', label: 'Security' },
  ];

  const renderHeroShowcase = () => {
    return (
      <div className="pub-stage">
        {/* Top-right floating reconciliation callout */}
        <div className="pub-float-top">
          <div className="pub-float-label">ROAS Reconciled</div>
          <div className="pub-float-row">
            <span className="pub-float-val">+14.2%</span>
            <svg width="58" height="20" viewBox="0 0 58 20" fill="none" aria-hidden="true">
              <path
                d="M2 16C10 15 15 12 22 13C29 14 35 7 42 8C48 9 52 4 56 2"
                stroke="#FA6F61"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </div>
          <div className="pub-float-sub">vs prior 30 days</div>
        </div>

        {/* Main crisp warm-white UNO Data workspace window */}
        <div className="pub-workspace-card">
          <div className="pub-ws-header">
            <div className="pub-ws-title">UNO Data &middot; Blended Performance</div>
            <div className="pub-ws-tabs" role="tablist">
              <button
                type="button"
                className={`pub-ws-tab ${heroTab === 'overview' ? 'active' : ''}`}
                onClick={() => setHeroTab('overview')}
              >
                Overview
              </button>
              <button
                type="button"
                className={`pub-ws-tab ${heroTab === 'attribution' ? 'active' : ''}`}
                onClick={() => setHeroTab('attribution')}
              >
                Attribution
              </button>
              <button
                type="button"
                className={`pub-ws-tab ${heroTab === 'reports' ? 'active' : ''}`}
                onClick={() => setHeroTab('reports')}
              >
                Live Decks
              </button>
            </div>
          </div>

          {heroTab === 'overview' && (
            <>
              <div className="pub-ws-kpis">
                <div>
                  <div className="pub-ws-kpi-top">
                    <span className="pub-ws-kpi-val">$1.91M</span>
                    <span className="pub-ws-delta pos">+12.4%</span>
                  </div>
                  <div className="pub-ws-kpi-lbl">Verified Revenue</div>
                </div>
                <div>
                  <div className="pub-ws-kpi-top">
                    <span className="pub-ws-kpi-val">4.57x</span>
                  </div>
                  <div className="pub-ws-kpi-lbl">Blended MER</div>
                </div>
                <div>
                  <div className="pub-ws-kpi-top">
                    <span className="pub-ws-kpi-val">$38.40</span>
                    <span className="pub-ws-delta pos">-4.1%</span>
                  </div>
                  <div className="pub-ws-kpi-lbl">New Customer CAC</div>
                </div>
              </div>

              <div className="pub-ws-chart-wrap">
                <div className="pub-ws-legend">
                  <span>
                    <i className="pub-dot teal" /> Verified Revenue
                  </span>
                  <span>
                    <i className="pub-dot coral" /> Blended Spend
                  </span>
                </div>
                <svg viewBox="0 0 460 132" className="pub-ws-svg" aria-label="Revenue vs Spend trend chart">
                  <defs>
                    <linearGradient id="unoRevGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#1F6B5C" stopOpacity="0.16" />
                      <stop offset="100%" stopColor="#1F6B5C" stopOpacity="0" />
                    </linearGradient>
                    <linearGradient id="unoSpendGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#FA6F61" stopOpacity="0.14" />
                      <stop offset="100%" stopColor="#FA6F61" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <line x1="28" y1="22" x2="452" y2="22" stroke="rgba(36,28,26,0.07)" strokeDasharray="3 3" />
                  <line x1="28" y1="62" x2="452" y2="62" stroke="rgba(36,28,26,0.07)" strokeDasharray="3 3" />
                  <line x1="28" y1="102" x2="452" y2="102" stroke="rgba(36,28,26,0.09)" />
                  <text x="0" y="25" fontSize="9" fill="#8A7B72" fontFamily="IBM Plex Mono, monospace">$40K</text>
                  <text x="0" y="65" fontSize="9" fill="#8A7B72" fontFamily="IBM Plex Mono, monospace">$20K</text>
                  <text x="12" y="105" fontSize="9" fill="#8A7B72" fontFamily="IBM Plex Mono, monospace">$0</text>
                  <path
                    d="M32 88 C82 72, 118 58, 158 72 C198 86, 242 46, 294 42 C346 38, 384 62, 450 16 L450 102 L32 102 Z"
                    fill="url(#unoRevGrad)"
                  />
                  <path
                    d="M32 76 C84 94, 128 84, 174 68 C220 52, 266 78, 318 68 C370 58, 404 42, 450 58 L450 102 L32 102 Z"
                    fill="url(#unoSpendGrad)"
                  />
                  <path
                    d="M32 88 C82 72, 118 58, 158 72 C198 86, 242 46, 294 42 C346 38, 384 62, 450 16"
                    fill="none"
                    stroke="#1F6B5C"
                    strokeWidth="2.3"
                    strokeLinecap="round"
                  />
                  <path
                    d="M32 76 C84 94, 128 84, 174 68 C220 52, 266 78, 318 68 C370 58, 404 42, 450 58"
                    fill="none"
                    stroke="#FA6F61"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                  <text x="32" y="120" fontSize="9" fill="#8A7B72">Jan</text>
                  <text x="114" y="120" fontSize="9" fill="#8A7B72">Feb</text>
                  <text x="196" y="120" fontSize="9" fill="#8A7B72">Mar</text>
                  <text x="278" y="120" fontSize="9" fill="#8A7B72">Apr</text>
                  <text x="360" y="120" fontSize="9" fill="#8A7B72">May</text>
                  <text x="434" y="120" fontSize="9" fill="#8A7B72">Jun</text>
                </svg>
              </div>

              <div className="pub-ws-table-wrap">
                <div className="pub-ws-table-head">
                  <span>Channel</span>
                  <span>Attributed Rev</span>
                  <span>Efficiency</span>
                </div>
                <div className="pub-ws-table-row">
                  <span className="pub-ch-name">
                    <i className="pub-ch-dot" style={{ background: '#4285F4' }} /> Google Ads
                  </span>
                  <span className="mono">$642,800</span>
                  <span className="mono pub-roas">4.8x</span>
                </div>
                <div className="pub-ws-table-row">
                  <span className="pub-ch-name">
                    <i className="pub-ch-dot" style={{ background: '#1877F2' }} /> Meta Ads
                  </span>
                  <span className="mono">$512,100</span>
                  <span className="mono pub-roas">4.2x</span>
                </div>
                <div className="pub-ws-table-row">
                  <span className="pub-ch-name">
                    <i className="pub-ch-dot" style={{ background: '#232F3E' }} /> Amazon DSP
                  </span>
                  <span className="mono">$318,400</span>
                  <span className="mono pub-roas">3.9x</span>
                </div>
                <div className="pub-ws-table-row">
                  <span className="pub-ch-name">
                    <i className="pub-ch-dot" style={{ background: '#111111' }} /> Apple Ads
                  </span>
                  <span className="mono">$184,200</span>
                  <span className="mono pub-roas">5.1x</span>
                </div>
                <div className="pub-ws-table-row">
                  <span className="pub-ch-name">
                    <i className="pub-ch-dot" style={{ background: '#5E8E3E' }} /> Shopify
                  </span>
                  <span className="mono">$256,500</span>
                  <span className="mono pub-reconciled">Verified Ledger</span>
                </div>
              </div>
            </>
          )}

          {heroTab === 'attribution' && (
            <div className="pub-ws-alt">
              <div className="pub-ws-alt-block">
                <div className="pub-ws-alt-row">
                  <span>Platform-Claimed Revenue</span>
                  <strong className="mono">$2,286,400</strong>
                </div>
                <div className="pub-bar-track light">
                  <div className="pub-bar-fill amber" style={{ width: '94%' }} />
                </div>
                <div className="pub-ws-alt-row" style={{ marginTop: 12 }}>
                  <span>Verified Commerce Revenue</span>
                  <strong className="mono" style={{ color: '#1F6B5C' }}>$1,914,600</strong>
                </div>
                <div className="pub-bar-track light">
                  <div className="pub-bar-fill teal" style={{ width: '78%' }} />
                </div>
              </div>
              <div className="pub-ws-alt-grid">
                <div className="pub-ws-mini">
                  <span>Creative Fatigue Alert</span>
                  <strong>Meta · UGC_Hook_04</strong>
                  <small>Freq 4.9 · CTR -34%</small>
                </div>
                <div className="pub-ws-mini">
                  <span>New Customer Revenue</span>
                  <strong>64.8% of Orders</strong>
                  <small>aMER 2.96x · nCAC $38.40</small>
                </div>
              </div>
            </div>
          )}

          {heroTab === 'reports' && (
            <div className="pub-ws-alt">
              <div className="pub-ws-alt-block">
                <div className="pub-ws-alt-row">
                  <strong>Live Client Executive Deck</strong>
                  <span className="pub-reconciled mono">Brand-Matched</span>
                </div>
                <p className="pub-ws-alt-desc">
                  Automatically pulls client brand colors and logo, refreshes live on client calls, supports email-gated share links, and exports crisp 16:9 or portrait PDFs.
                </p>
              </div>
              <div className="pub-ws-alt-grid">
                <div className="pub-ws-mini">
                  <span>Interactive Filters</span>
                  <strong>Date, Channel &amp; Campaign</strong>
                  <small>Zero static slide screenshots</small>
                </div>
                <div className="pub-ws-mini">
                  <span>Content Breakdowns</span>
                  <strong>Videos, Shorts &amp; Reels</strong>
                  <small>Real thumbnails &amp; outbound links</small>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Bottom-left overlapping live MCP card */}
        <div className="pub-float-mcp">
          <div className="pub-mcp-head">
            <span className="pub-mcp-dot" />
            <span className="mono">POST /mcp &middot; get_overview</span>
          </div>
          <pre className="pub-mcp-pre">{`{
  "status": "connected",
  "active_sources": 27,
  "sync_latency": "14ms",
  "reconciled_revenue": 1914600
}`}</pre>
        </div>
      </div>
    );
  };

  return (
    <div className="pub-shell">
      {/* HIGH-CONTRAST WARM-CREAM HEADER OVER DARK ESPRESSO HERO */}
      <header className="pub-header">
        <div className="pub-wrap pub-header-inner">
          <a
            href="/"
            className="pub-logo-link"
            aria-label="UNO Data — All Your Data In One Place"
            onClick={(e) => {
              if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                e.preventDefault();
                navigate('home');
              }
            }}
          >
            <img
              src="/uno-data-logo-light.png"
              alt="UNO Data — All Your Data In One Place"
              className="pub-header-logo"
            />
          </a>

          <nav className="pub-nav" aria-label="Primary navigation">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`pub-nav-link ${page === item.id ? 'active' : ''}`}
                onClick={() => navigate(item.id)}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="pub-header-actions">
            <button
              type="button"
              className="pub-btn-coral"
              onClick={() => navigate('login')}
            >
              Sign In
            </button>
            <button
              type="button"
              className="pub-mobile-toggle"
              aria-label="Toggle navigation menu"
              onClick={() => setMobileMenuOpen((o) => !o)}
            >
              {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="pub-mobile-menu">
            <div className="pub-wrap pub-mobile-menu-inner">
              <button type="button" className={page === 'home' ? 'active' : ''} onClick={() => navigate('home')}>
                Home
              </button>
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={page === item.id ? 'active' : ''}
                  onClick={() => navigate(item.id)}
                >
                  {item.label}
                </button>
              ))}
              <button type="button" className="pub-mobile-signin" onClick={() => navigate('login')}>
                Sign In to Workspace
              </button>
            </div>
          </div>
        )}
      </header>

      {/* =================================================================== */}
      {/* PAGE 1: HOME                                                        */}
      {/* =================================================================== */}
      {page === 'home' && (
        <main>
          <section className="pub-hero">
            <div className="pub-wrap pub-hero-grid">
              <div className="pub-hero-copy">
                <div className="pub-eyebrow">
                  <span>UNIFIED MARKETING INTELLIGENCE</span>
                  <i className="pub-eyebrow-rule" />
                </div>
                <h1>
                  Every marketing channel, engineered into <em>one source of truth.</em>
                </h1>
                <p className="pub-lead">
                  Connect 27 paid media, programmatic DSP, organic social, commerce, and CRM accounts into one warehouse. Reconcile real revenue, share live brand-matched client decks, and power AI agents through native MCP.
                </p>
                <div className="pub-cta-row">
                  <button type="button" className="pub-btn-coral pub-btn-lg" onClick={() => navigate('login')}>
                    Sign In to Workspace
                  </button>
                  <button type="button" className="pub-btn-outline-dark pub-btn-lg" onClick={() => navigate('platform')}>
                    Explore Platform <ArrowRight size={15} />
                  </button>
                </div>
                <div className="pub-proof-strip mono">
                  <span>27 Native Connectors</span>
                  <i />
                  <span>4-in-1 Platform</span>
                  <i />
                  <span>AES-256 Read-Only</span>
                </div>
              </div>

              {renderHeroShowcase()}
            </div>
          </section>

          {/* PLATFORM CONSOLIDATION & DISCREPANCY SECTION (Warm Cream #FBF1E7) */}
          <section className="pub-section-cream">
            <div className="pub-wrap">
              <div className="pub-eyebrow dark">
                <i className="pub-eyebrow-rule" />
                <span>PLATFORM CONSOLIDATION</span>
              </div>
              <h2 className="pub-h2">
                One unified platform.
                <br />
                Four legacy tools replaced.
              </h2>

              <div className="pub-consolidation-grid">
                <div className="pub-paper-card">
                  <div className="pub-matrix-list">
                    <div className="pub-matrix-row">
                      <strong>27-Source Data Pipelines</strong>
                      <span>Unified ingestion across ad, DSP, social, commerce &amp; CRM APIs with zero maintenance</span>
                    </div>
                    <div className="pub-matrix-row">
                      <strong>First-Party Attribution &amp; MER</strong>
                      <span>True cross-channel contribution, aMER, nCAC, and creative fatigue diagnostics</span>
                    </div>
                    <div className="pub-matrix-row">
                      <strong>Live Brand-Matched Client Reports</strong>
                      <span>Custom-built interactive decks styled to each client with email-gated sharing</span>
                    </div>
                    <div className="pub-matrix-row">
                      <strong>Native MCP AI Layer</strong>
                      <span>Client-scoped read-only telemetry endpoint ready for your AI agents and workflows</span>
                    </div>
                  </div>
                  <div className="pub-matrix-tag mono">REPLACES 4 LEGACY TOOLS</div>
                </div>

                <div className="pub-espresso-card">
                  <div className="pub-esp-title">The Discrepancy Problem</div>
                  <div className="pub-esp-sub">Platform attribution vs. verified financial ledger</div>

                  <div className="pub-compare-group">
                    <div className="pub-compare-meta">
                      <span>Platform-Claimed ROAS</span>
                      <span className="mono amber-txt">3.42x (Over-reported / duplicated)</span>
                    </div>
                    <div className="pub-bar-track dark">
                      <div className="pub-bar-fill amber" style={{ width: '96%' }} />
                    </div>
                  </div>

                  <div className="pub-compare-group">
                    <div className="pub-compare-meta">
                      <span>Verified Store Revenue</span>
                      <span className="mono teal-txt">2.18x (Net reconciled ledger)</span>
                    </div>
                    <div className="pub-bar-track dark">
                      <div className="pub-bar-fill teal" style={{ width: '64%' }} />
                    </div>
                  </div>

                  <div className="pub-esp-stats">
                    <div>
                      <div className="pub-esp-stat-val">36.2%</div>
                      <div className="pub-esp-stat-lbl">Over-reporting detected</div>
                    </div>
                    <div>
                      <div className="pub-esp-stat-val">100%</div>
                      <div className="pub-esp-stat-lbl">Reconciliation accuracy via UNO Data</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* MULTI-PAGE EXPLORATION GATEWAYS (Warm White #FFFCF8) */}
          <section className="pub-section-white">
            <div className="pub-wrap">
              <div className="pub-eyebrow dark">
                <i className="pub-eyebrow-rule" />
                <span>EXPLORE THE PLATFORM</span>
              </div>
              <h2 className="pub-h2">Built for every layer of agency reporting.</h2>

              <div className="pub-gateway-grid">
                <article className="pub-gateway-card">
                  <div className="pub-gw-kicker mono">INTEGRATION CATALOG</div>
                  <h3>27 Native Connectors</h3>
                  <p>
                    Paid search, social, Amazon DSP, Apple Ads, StackAdapt, AdRoll, YouTube, GA4, Shopify, Stripe, HubSpot, Salesforce, and more.
                  </p>
                  <button type="button" className="pub-link-btn" onClick={() => navigate('connectors')}>
                    Browse all 27 connectors <ArrowRight size={14} />
                  </button>
                </article>

                <article className="pub-gateway-card">
                  <div className="pub-gw-kicker mono teal">AI INFRASTRUCTURE</div>
                  <h3>Native MCP Server</h3>
                  <p>
                    Query blended performance, creative fatigue, and individual post metrics directly from your AI assistants using scoped read-only keys.
                  </p>
                  <button type="button" className="pub-link-btn" onClick={() => navigate('ai-mcp')}>
                    Explore AI &amp; MCP <ArrowRight size={14} />
                  </button>
                </article>

                <article className="pub-gateway-card">
                  <div className="pub-gw-kicker mono">GOVERNANCE</div>
                  <h3>Read-Only OAuth Vault</h3>
                  <p>
                    AES-256-GCM encrypted credentials, strict read-only reporting scopes, client-isolated API keys, and zero third-party data resale.
                  </p>
                  <button type="button" className="pub-link-btn" onClick={() => navigate('security')}>
                    Review security &amp; privacy <ArrowRight size={14} />
                  </button>
                </article>
              </div>
            </div>
          </section>
        </main>
      )}

      {/* =================================================================== */}
      {/* PAGE 2: PLATFORM ARCHITECTURE                                       */}
      {/* =================================================================== */}
      {page === 'platform' && (
        <main>
          <section className="pub-subhero">
            <div className="pub-wrap">
              <div className="pub-eyebrow">
                <span>PLATFORM ARCHITECTURE</span>
                <i className="pub-eyebrow-rule" />
              </div>
              <h1>
                Four unified engines built on <em>one normalized warehouse.</em>
              </h1>
              <p className="pub-lead">
                Every ad click, video view, search term, storefront order, and CRM deal flows into UNO Data Cloud, powering executive dashboards, first-party attribution, scheduled destinations, and native MCP simultaneously.
              </p>
            </div>
          </section>

          <section className="pub-section-cream">
            <div className="pub-wrap pub-stack-list">
              <div className="pub-arch-card">
                <div>
                  <div className="pub-gw-kicker mono">01 &middot; INGESTION &amp; NORMALIZATION</div>
                  <h3>Automated multi-account syncs with deep breakdowns</h3>
                  <p>
                    Connect unlimited client seats across 27 native sources with automatic OAuth refresh rotation, historical backfills, currency normalization, and granular breakdowns including geo, device, placement, age/gender, search terms, and individual post/video performance.
                  </p>
                </div>
                <div className="pub-arch-spec mono">
                  <div className="pub-arch-spec-head">
                    <span>UNO Data Cloud Schema</span>
                    <span className="teal-txt">Managed</span>
                  </div>
                  <div className="pub-arch-spec-row"><span>daily_metrics</span><span>spend, impr, clicks, conv, rev</span></div>
                  <div className="pub-arch-spec-row"><span>metric_breakdowns</span><span>content, geo, device, query</span></div>
                  <div className="pub-arch-spec-row"><span>commerce_orders</span><span>verified order &amp; cohort ledger</span></div>
                  <div className="pub-arch-spec-row"><span>sync_runs</span><span>cron history &amp; audit trails</span></div>
                </div>
              </div>

              <div className="pub-arch-card">
                <div>
                  <div className="pub-gw-kicker mono teal">02 &middot; AI DASHBOARDS &amp; LIVE CLIENT PORTALS</div>
                  <h3>Custom-built interactive decks styled to every brand</h3>
                  <p>
                    Extract any client's real brand colors and logo automatically, design full-screen executive reports powered by your connected data and AI model, present live on client calls, and distribute via email-verified share links or PDF exports.
                  </p>
                </div>
                <div className="pub-arch-pills">
                  <span>Auto Brand Theme &amp; Logo Extraction</span>
                  <span>Live Date, Channel &amp; Campaign Filters</span>
                  <span>Email-Gated Client Share Links</span>
                  <span>16:9 &amp; Portrait PDF Exports</span>
                </div>
              </div>

              <div className="pub-arch-card">
                <div>
                  <div className="pub-gw-kicker mono">03 &middot; UNIFIED REST, CSV &amp; DESTINATIONS</div>
                  <h3>Query once, deliver to every team workflow</h3>
                  <p>
                    Pull clean JSON or CSV from <code>/api/v1/all</code> directly into spreadsheets and BI tools, or push blended datasets on automated daily schedules to external reporting views and cloud warehouses.
                  </p>
                </div>
                <div className="pub-arch-pills">
                  <span>Unified /api/v1/all JSON &amp; CSV</span>
                  <span>Scheduled Automated Sync Runs</span>
                  <span>Client-Scoped API Key Permissions</span>
                  <span>Multi-Currency FX Conversion</span>
                </div>
              </div>
            </div>
          </section>
        </main>
      )}

      {/* =================================================================== */}
      {/* PAGE 3: 27 CONNECTORS DIRECTORY                                     */}
      {/* =================================================================== */}
      {page === 'connectors' && (
        <main>
          <section className="pub-subhero">
            <div className="pub-wrap pub-conn-hero-row">
              <div>
                <div className="pub-eyebrow">
                  <span>INTEGRATION DIRECTORY</span>
                  <i className="pub-eyebrow-rule" />
                </div>
                <h1>
                  <em>{CONNECTOR_LIST.length} native connectors,</em> built in-house.
                </h1>
                <p className="pub-lead">
                  Direct API integrations across paid search, social, programmatic DSPs, organic media, analytics, commerce, and CRM. No third-party connector fees.
                </p>
              </div>
              <div className="pub-search-box">
                <Search size={16} />
                <input
                  type="text"
                  value={connSearch}
                  onChange={(e) => setConnSearch(e.target.value)}
                  placeholder="Search connectors (e.g. Amazon DSP, Apple, GA4)..."
                />
              </div>
            </div>
          </section>

          <section className="pub-section-cream">
            <div className="pub-wrap">
              <div className="pub-filter-bar">
                <button
                  type="button"
                  className={`pub-filter-pill ${connCategory === 'all' ? 'active' : ''}`}
                  onClick={() => setConnCategory('all')}
                >
                  All ({categoryCounts.all})
                </button>
                <button
                  type="button"
                  className={`pub-filter-pill ${connCategory === 'paid_media' ? 'active' : ''}`}
                  onClick={() => setConnCategory('paid_media')}
                >
                  Paid Media &amp; DSP ({categoryCounts.paid_media})
                </button>
                <button
                  type="button"
                  className={`pub-filter-pill ${connCategory === 'analytics' ? 'active' : ''}`}
                  onClick={() => setConnCategory('analytics')}
                >
                  Analytics &amp; Organic ({categoryCounts.analytics})
                </button>
                <button
                  type="button"
                  className={`pub-filter-pill ${connCategory === 'commerce' ? 'active' : ''}`}
                  onClick={() => setConnCategory('commerce')}
                >
                  Commerce ({categoryCounts.commerce})
                </button>
                <button
                  type="button"
                  className={`pub-filter-pill ${connCategory === 'crm' ? 'active' : ''}`}
                  onClick={() => setConnCategory('crm')}
                >
                  CRM, Email &amp; Calls ({categoryCounts.crm})
                </button>
              </div>

              <div className="pub-conn-grid">
                {filteredConnectors.map((c) => {
                  const authLabel =
                    c.id === 'apple_ads'
                      ? 'ES256 JWT'
                      : c.supportsOAuth
                        ? 'OAuth 2.0'
                        : 'API Key';
                  return (
                    <article key={c.id} className="pub-conn-card">
                      <div className="pub-conn-card-top">
                        <div className="pub-conn-title-wrap">
                          <PlatformIcon connectorId={c.id} size={34} />
                          <div>
                            <h3>{c.name}</h3>
                            <span className="pub-conn-cat">{c.category.replace('_', ' ')}</span>
                          </div>
                        </div>
                        <span className="pub-auth-badge mono">{authLabel}</span>
                      </div>
                      <p>{c.description}</p>
                      {c.supportedBreakdownTypes && c.supportedBreakdownTypes.length > 0 && (
                        <div className="pub-conn-tags">
                          {c.supportedBreakdownTypes.map((bt) => (
                            <span key={bt} className="mono">{bt.replace('_', ' ')}</span>
                          ))}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </div>
          </section>
        </main>
      )}

      {/* =================================================================== */}
      {/* PAGE 4: AI & MCP INFRASTRUCTURE                                     */}
      {/* =================================================================== */}
      {page === 'ai-mcp' && (
        <main>
          <section className="pub-subhero">
            <div className="pub-wrap">
              <div className="pub-eyebrow">
                <span>NATIVE MCP SERVER</span>
                <i className="pub-eyebrow-rule" />
              </div>
              <h1>
                Live marketing telemetry for <em>every AI workflow.</em>
              </h1>
              <p className="pub-lead">
                UNO Data exposes a production Streamable HTTP MCP server at <code>https://data.unomarketing.net/mcp</code>. Issue client-scoped read-only API keys so every connected AI assistant only sees the accounts you authorize.
              </p>
            </div>
          </section>

          <section className="pub-section-cream">
            <div className="pub-wrap pub-mcp-page-grid">
              <div className="pub-mcp-selector">
                <h3>Interactive Tool Preview</h3>
                <p>Select any built-in MCP tool to inspect live response structure returned to authorized AI clients.</p>
                <div className="pub-mcp-btn-list">
                  {(
                    [
                      ['overview', 'get_overview', 'Blended KPIs, MER & channel splits'],
                      ['fatigue', 'get_creative_fatigue', 'Frequency spikes & CTR decay alerts'],
                      ['content', 'query_breakdowns', 'Videos, Shorts, Reels & post rankings'],
                      ['accounts', 'list_accounts', 'Connected sources & sync status'],
                    ] as Array<[McpToolKey, string, string]>
                  ).map(([key, title, sub]) => (
                    <button
                      key={key}
                      type="button"
                      className={`pub-mcp-tool-btn ${mcpTool === key ? 'active' : ''}`}
                      onClick={() => setMcpTool(key)}
                    >
                      <strong className="mono">{title}</strong>
                      <span>{sub}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="pub-espresso-card pub-mcp-console">
                <div className="pub-mcp-console-head mono">
                  <span className="coral-txt">POST /mcp</span>
                  <span>Header: X-API-Key: uno_live_...</span>
                </div>
                <div className="pub-mcp-console-desc">{MCP_PREVIEW_RESPONSES[mcpTool].desc}</div>
                <div className="pub-mcp-console-call mono">&gt; {MCP_PREVIEW_RESPONSES[mcpTool].call}</div>
                <pre className="pub-mcp-console-pre">{MCP_PREVIEW_RESPONSES[mcpTool].json}</pre>
              </div>
            </div>
          </section>
        </main>
      )}

      {/* =================================================================== */}
      {/* PAGE 5: ATTRIBUTION & CREATIVE RADAR                                */}
      {/* =================================================================== */}
      {page === 'attribution' && (
        <main>
          <section className="pub-subhero">
            <div className="pub-wrap">
              <div className="pub-eyebrow">
                <span>FIRST-PARTY ATTRIBUTION</span>
                <i className="pub-eyebrow-rule" />
              </div>
              <h1>
                Measure revenue on <em>your ledger,</em> not ad-network claims.
              </h1>
              <p className="pub-lead">
                Pair cross-channel ad spend against verified Shopify, WooCommerce, and Stripe orders to expose over-reporting, track true MER and new-customer CAC, and spot creative fatigue before efficiency drops.
              </p>
            </div>
          </section>

          <section className="pub-section-cream">
            <div className="pub-wrap pub-consolidation-grid">
              <div className="pub-espresso-card">
                <div className="pub-esp-title">Reconciled Revenue vs. Ad Claims</div>
                <div className="pub-esp-sub">Live first-party order verification across every channel</div>

                <div className="pub-compare-group">
                  <div className="pub-compare-meta">
                    <span>Platform-Claimed Conversions</span>
                    <span className="mono amber-txt">$2,286,400</span>
                  </div>
                  <div className="pub-bar-track dark">
                    <div className="pub-bar-fill amber" style={{ width: '95%' }} />
                  </div>
                </div>
                <div className="pub-compare-group">
                  <div className="pub-compare-meta">
                    <span>Verified Commerce Orders</span>
                    <span className="mono teal-txt">$1,914,600</span>
                  </div>
                  <div className="pub-bar-track dark">
                    <div className="pub-bar-fill teal" style={{ width: '79%' }} />
                  </div>
                </div>

                <div className="pub-esp-stats">
                  <div>
                    <div className="pub-esp-stat-val">4.57x</div>
                    <div className="pub-esp-stat-lbl">True Blended MER</div>
                  </div>
                  <div>
                    <div className="pub-esp-stat-val">$38.40</div>
                    <div className="pub-esp-stat-lbl">New Customer CAC</div>
                  </div>
                </div>
              </div>

              <div className="pub-paper-card">
                <div className="pub-matrix-list">
                  <div className="pub-matrix-row">
                    <strong>MER &amp; aMER Pacing</strong>
                    <span>Track total and new-customer marketing efficiency across every paid channel</span>
                  </div>
                  <div className="pub-matrix-row">
                    <strong>New vs. Returning Cohorts</strong>
                    <span>Separate true acquisition growth from repeat-buyer remarketing revenue</span>
                  </div>
                  <div className="pub-matrix-row">
                    <strong>Creative Fatigue Radar</strong>
                    <span>Automatic frequency spike and CTR decay alerts across active ads</span>
                  </div>
                  <div className="pub-matrix-row">
                    <strong>UTM &amp; Survey Reconciliation</strong>
                    <span>Combine first-party order UTMs with post-purchase attribution signals</span>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </main>
      )}

      {/* =================================================================== */}
      {/* PAGE 6: SECURITY & GOVERNANCE                                       */}
      {/* =================================================================== */}
      {page === 'security' && (
        <main>
          <section className="pub-subhero">
            <div className="pub-wrap">
              <div className="pub-eyebrow">
                <span>SECURITY &amp; GOVERNANCE</span>
                <i className="pub-eyebrow-rule" />
              </div>
              <h1>
                Strict read-only compliance for <em>every authorized account.</em>
              </h1>
              <p className="pub-lead">
                UNO Data connects exclusively to reporting accounts authorized by workspace administrators, encrypts every token at rest, and never modifies live campaigns or resells client data.
              </p>
            </div>
          </section>

          <section className="pub-section-cream">
            <div className="pub-wrap">
              <div className="pub-gateway-grid">
                <article className="pub-gateway-card">
                  <div className="pub-gw-kicker mono teal">ENCRYPTION</div>
                  <h3>AES-256-GCM Credential Vault</h3>
                  <p>
                    Every OAuth access token, refresh token, and platform API secret is encrypted at rest using AES-256-GCM. Workspace API keys are stored strictly as SHA-256 hashes.
                  </p>
                </article>
                <article className="pub-gateway-card">
                  <div className="pub-gw-kicker mono">LEAST PRIVILEGE</div>
                  <h3>Read-Only Reporting Scopes</h3>
                  <p>
                    UNO Data reads campaign spend, impressions, clicks, sessions, video/post telemetry, conversions, and verified revenue. It never alters budgets, bids, or live ads.
                  </p>
                </article>
                <article className="pub-gateway-card">
                  <div className="pub-gw-kicker mono teal">ISOLATION</div>
                  <h3>Zero Third-Party Data Sharing</h3>
                  <p>
                    Authorized reporting data is never sold, pooled across clients, or shared with external brokers. Scoped API keys and email-gated links enforce strict client isolation.
                  </p>
                </article>
              </div>

              <div className="pub-paper-card pub-compliance-note">
                <div className="pub-comp-head">
                  <ShieldCheck size={20} color="#1F6B5C" />
                  <strong>Platform API &amp; Limited Use Compliance</strong>
                </div>
                <p>
                  UNO Data adheres to platform API terms and limited-use policies across Google, Meta, Microsoft, TikTok, LinkedIn, Pinterest, Snapchat, Reddit, Amazon, Apple, Shopify, and CRM providers. Workspace administrators can revoke OAuth tokens or delete synced client datasets at any time.
                </p>
                <div className="pub-comp-links">
                  <a href="/privacy">Read Privacy Policy &rarr;</a>
                  <a href="/terms">Read Terms of Service &rarr;</a>
                </div>
              </div>
            </div>
          </section>
        </main>
      )}

      {/* =================================================================== */}
      {/* PAGE 7: DEDICATED ENTERPRISE SIGN IN                                */}
      {/* =================================================================== */}
      {page === 'login' && (
        <main className="pub-login-page">
          <div className="pub-wrap">
            <div className="pub-login-split">
              <div className="pub-login-brand-panel">
                <div>
                  <img
                    src="/uno-data-logo-dark.png"
                    alt="UNO Data — All Your Data In One Place"
                    className="pub-footer-logo"
                  />
                  <h1>Sign in to your UNO Data workspace.</h1>
                  <p>
                    Access 27 connected marketing, commerce, and CRM sources, live client dashboards, first-party attribution, and scoped MCP API keys.
                  </p>
                </div>
                <ul className="pub-login-checks">
                  <li>
                    <CheckCircle2 size={15} color="#4FD8B8" />
                    <span>AES-256-GCM encrypted OAuth credential vault</span>
                  </li>
                  <li>
                    <CheckCircle2 size={15} color="#4FD8B8" />
                    <span>Read-only reporting across authorized accounts</span>
                  </li>
                  <li>
                    <CheckCircle2 size={15} color="#4FD8B8" />
                    <span>Client-scoped white-label sharing &amp; MCP access</span>
                  </li>
                </ul>
              </div>

              <form className="pub-login-form-panel" onSubmit={onLogin}>
                <div>
                  <div className="pub-eyebrow dark" style={{ marginBottom: 10 }}>
                    <i className="pub-eyebrow-rule" />
                    <span>WORKSPACE ACCESS</span>
                  </div>
                  <h2>Workspace Sign In</h2>
                  <p className="pub-login-sub">Authorized UNO Marketing team access.</p>
                </div>

                {loginError && <div className="badge badge-err">{loginError}</div>}

                <div className="field-group">
                  <label className="field-label" htmlFor="uno-admin-password">
                    Admin Password
                  </label>
                  <input
                    id="uno-admin-password"
                    type="password"
                    className="input"
                    value={passwordInput}
                    onChange={(e) => onPasswordChange(e.target.value)}
                    placeholder="Enter workspace password"
                    autoFocus
                    required
                  />
                </div>

                <button type="submit" className="pub-btn-coral pub-btn-lg" style={{ width: '100%', justifyContent: 'center' }}>
                  <Lock size={15} /> Sign In to Dashboard
                </button>

                <div className="pub-login-legal">
                  <a href="/privacy">Privacy Policy</a> &middot; <a href="/terms">Terms of Service</a>
                </div>
              </form>
            </div>
          </div>
        </main>
      )}

      {/* =================================================================== */}
      {/* STRUCTURED 5-COLUMN ENTERPRISE FOOTER                               */}
      {/* =================================================================== */}
      <footer className="pub-footer">
        <div className="pub-wrap">
          {page !== 'login' && (
            <div className="pub-footer-cta">
              <h2>All your marketing data, ready in one workspace.</h2>
              <button type="button" className="pub-btn-coral pub-btn-lg" onClick={() => navigate('login')}>
                Sign In to Workspace <ArrowRight size={15} />
              </button>
            </div>
          )}

          <div className="pub-footer-grid">
            <div className="pub-footer-brand">
              <a
                href="/"
                onClick={(e) => {
                  if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                    e.preventDefault();
                    navigate('home');
                  }
                }}
              >
                <img
                  src="/uno-data-logo-dark.png"
                  alt="UNO Data — All Your Data In One Place"
                  className="pub-footer-logo"
                />
              </a>
              <p>
                Unified reporting, first-party attribution, live client decks, and native AI telemetry by UNO Marketing Creative.
              </p>
            </div>

            <div className="pub-footer-col">
              <div className="pub-footer-heading mono">PLATFORM</div>
              <button type="button" onClick={() => navigate('home')}>Overview</button>
              <button type="button" onClick={() => navigate('platform')}>Architecture</button>
              <button type="button" onClick={() => navigate('attribution')}>Attribution &amp; MER</button>
              <button type="button" onClick={() => navigate('ai-mcp')}>AI Dashboards</button>
            </div>

            <div className="pub-footer-col">
              <div className="pub-footer-heading mono">INTEGRATIONS</div>
              <button type="button" onClick={() => { setConnCategory('paid_media'); navigate('connectors'); }}>Paid Media &amp; DSP</button>
              <button type="button" onClick={() => { setConnCategory('analytics'); navigate('connectors'); }}>Analytics &amp; Organic</button>
              <button type="button" onClick={() => { setConnCategory('commerce'); navigate('connectors'); }}>Commerce &amp; Revenue</button>
              <button type="button" onClick={() => { setConnCategory('crm'); navigate('connectors'); }}>CRM &amp; Call Tracking</button>
              <button type="button" onClick={() => { setConnCategory('all'); navigate('connectors'); }}>All {CONNECTOR_LIST.length} Connectors</button>
            </div>

            <div className="pub-footer-col">
              <div className="pub-footer-heading mono">DEVELOPERS</div>
              <button type="button" onClick={() => navigate('ai-mcp')}>Native MCP Server</button>
              <button type="button" onClick={() => navigate('platform')}>Unified REST &amp; CSV API</button>
              <button type="button" onClick={() => navigate('security')}>API Key Scoping</button>
              <button type="button" onClick={() => navigate('login')}>Workspace Sign In</button>
            </div>

            <div className="pub-footer-col">
              <div className="pub-footer-heading mono">GOVERNANCE</div>
              <button type="button" onClick={() => navigate('security')}>Security &amp; AES-256 Vault</button>
              <button type="button" onClick={() => navigate('security')}>Read-Only OAuth Scope</button>
              <a href="/privacy">Privacy Policy</a>
              <a href="/terms">Terms of Service</a>
            </div>
          </div>

          <div className="pub-footer-bottom">
            <span>&copy; {new Date().getFullYear()} UNO Marketing Creative &middot; All Your Data In One Place</span>
            <div className="pub-footer-bottom-links">
              <a href="/privacy">Privacy Policy</a>
              <span>&middot;</span>
              <a href="/terms">Terms of Service</a>
              <span>&middot;</span>
              <a href="https://unomarketing.net" target="_blank" rel="noreferrer">
                UNO Marketing
              </a>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
};
