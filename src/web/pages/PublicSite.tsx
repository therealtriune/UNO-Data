import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Lock,
  Menu,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { CONNECTOR_LIST } from '../../shared/connectors';
import type { ConnectorCategory, ConnectorId } from '../../shared/types';
import { PlatformIcon } from '../components/PlatformIcon';

export type PublicPageId =
  | 'home'
  | 'platform'
  | 'connectors'
  | 'reporting'
  | 'attribution'
  | 'security'
  | 'login';

const PUBLIC_PATHS: Record<PublicPageId, string> = {
  home: '/',
  platform: '/platform',
  connectors: '/connectors',
  reporting: '/reporting',
  attribution: '/attribution-overview',
  security: '/security',
  login: '/login',
};

function resolvePublicPageFromPath(): PublicPageId {
  const path = window.location.pathname.replace(/\/+$/, '').toLowerCase() || '/';
  if (path === '/platform') return 'platform';
  if (path === '/connectors') return 'connectors';
  if (path === '/reporting' || path === '/reports') return 'reporting';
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

type HeroViewId = 'overview' | 'attribution' | 'decks' | 'content';
type ChapterId = 'decks' | 'content' | 'attribution' | 'fatigue';
type IndustryScenarioId = 'ecommerce' | 'healthcare' | 'b2b';
type ReportTemplateKey = 'executive' | 'social' | 'search' | 'commerce';

const INDUSTRY_SCENARIOS: Record<
  IndustryScenarioId,
  {
    label: string;
    claimedLabel: string;
    claimedValue: string;
    claimedPct: number;
    verifiedLabel: string;
    verifiedValue: string;
    verifiedPct: number;
    gapPct: string;
    metric1Val: string;
    metric1Lbl: string;
    metric2Val: string;
    metric2Lbl: string;
  }
> = {
  ecommerce: {
    label: 'DTC Ecommerce',
    claimedLabel: 'Ad Platforms Claimed Revenue',
    claimedValue: '$2,286,400 · 5.45x ROAS',
    claimedPct: 95,
    verifiedLabel: 'Verified Storefront Ledger (Shopify + Stripe)',
    verifiedValue: '$1,914,600 · 4.57x MER',
    verifiedPct: 79,
    gapPct: '19.4%',
    metric1Val: '4.57x',
    metric1Lbl: 'Net Reconciled MER',
    metric2Val: '$38.40',
    metric2Lbl: 'New Customer CAC',
  },
  healthcare: {
    label: 'Multi-Location Healthcare',
    claimedLabel: 'Platform-Reported Lead Conversions',
    claimedValue: '4,820 Leads · $31.20 CPL',
    claimedPct: 92,
    verifiedLabel: 'Verified Booked Appointments (CRM + CallRail)',
    verifiedValue: '3,140 Qualified · $47.90 CPQL',
    verifiedPct: 60,
    gapPct: '34.8%',
    metric1Val: '-41%',
    metric1Lbl: 'Qualified Cost Per Lead',
    metric2Val: '100%',
    metric2Lbl: 'Calls + Forms Tied to CRM',
  },
  b2b: {
    label: 'B2B Pipeline & SaaS',
    claimedLabel: 'Ad-Network Attributed Pipeline',
    claimedValue: '$3,940,000 Claimed',
    claimedPct: 94,
    verifiedLabel: 'CRM Closed-Won & Qualified SQLs (HubSpot / Salesforce)',
    verifiedValue: '$2,610,000 Verified',
    verifiedPct: 62,
    gapPct: '33.7%',
    metric1Val: '3.8x',
    metric1Lbl: 'Verified Pipeline Return',
    metric2Val: '28 days',
    metric2Lbl: 'Avg. Attribution Window',
  },
};

const REPORT_GALLERY: Record<
  ReportTemplateKey,
  {
    name: string;
    badge: string;
    summary: string;
    kpis: Array<[string, string, string]>;
    highlights: string[];
  }
> = {
  executive: {
    name: 'Executive Blended Board Deck',
    badge: 'Paid Media + Commerce',
    summary: 'Full-width live C-suite report combining Google Ads, Meta Ads, Amazon DSP, Apple Ads, and verified storefront revenue with MoM pacing.',
    kpis: [
      ['Verified Revenue', '$1.91M', '+16.2%'],
      ['Blended MER', '4.57x', '+0.34x'],
      ['New Customer CAC', '$38.40', '-6.1%'],
    ],
    highlights: [
      'Auto-styled to each client’s brand colors and logo',
      'Live date range, channel, and campaign filters for client calls',
      'One-click 16:9 widescreen or portrait PDF export',
    ],
  },
  social: {
    name: 'Social & Video Content Brief',
    badge: 'YouTube · IG · FB · TikTok',
    summary: 'Ranks individual YouTube videos, Shorts, Instagram Reels, and Facebook posts with real thumbnails, view velocity, engagement rates, and outbound links.',
    kpis: [
      ['Total Video Views', '1.84M', '+29.4%'],
      ['Avg. Engagement', '6.8%', '+1.4 pts'],
      ['Top Short Reach', '94.2K', '5.4% ER'],
    ],
    highlights: [
      'Real post and video thumbnails pulled directly from each channel',
      'Click any post title to jump straight to the live native video',
      'Audience geography, device, and demographic breakdowns included',
    ],
  },
  search: {
    name: 'Search, SEO & Local Growth',
    badge: 'GA4 · Search Console · GBP',
    summary: 'Pairs organic query rankings and click-through gains with GA4 sessions, local Maps actions, and paid search impression share.',
    kpis: [
      ['Organic Clicks', '142.8K', '+21.5%'],
      ['Avg. Position', '4.2', '+1.6 ranks'],
      ['Local Call Clicks', '3,910', '+18.2%'],
    ],
    highlights: [
      'Top converting search queries alongside paid keyword overlap',
      'Regional geo performance and mobile vs. desktop split',
      'Automated weekly snapshot delivery via verified share link',
    ],
  },
  commerce: {
    name: 'Cohort & Revenue Ledger',
    badge: 'Shopify · Stripe · Klaviyo',
    summary: 'Separates new-customer acquisition revenue from repeat lifecycle email flows so founders see true margin impact per channel.',
    kpis: [
      ['New Customer Rev', '$1.24M', '64.8% mix'],
      ['Lifecycle Email Rev', '$412K', '21.5% mix'],
      ['First-Order AOV', '$148.20', '+9.4%'],
    ],
    highlights: [
      'Verified storefront order deduplication against ad claims',
      'Email & SMS campaign revenue side-by-side with paid spend',
      'Client-isolated email verification for executive stakeholders',
    ],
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
  const [heroView, setHeroView] = useState<HeroViewId>('overview');
  const [activeChapter, setActiveChapter] = useState<ChapterId>('decks');
  const [industry, setIndustry] = useState<IndustryScenarioId>('ecommerce');
  const [reportTab, setReportTab] = useState<ReportTemplateKey>('executive');
  const [connSearch, setConnSearch] = useState('');
  const [connCategory, setConnCategory] = useState<'all' | ConnectorCategory>('all');
  const [selectedConnectorId, setSelectedConnectorId] = useState<ConnectorId>('google_ads');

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

  const selectedConnector = useMemo(() => {
    return (
      filteredConnectors.find((c) => c.id === selectedConnectorId) ||
      filteredConnectors[0] ||
      CONNECTOR_LIST[0]
    );
  }, [filteredConnectors, selectedConnectorId]);

  const categoryCounts = useMemo(
    () => ({
      all: CONNECTOR_LIST.length,
      paid_media: CONNECTOR_LIST.filter((c) => c.category === 'paid_media').length,
      analytics: CONNECTOR_LIST.filter((c) => c.category === 'analytics').length,
      commerce: CONNECTOR_LIST.filter((c) => c.category === 'commerce').length,
      crm: CONNECTOR_LIST.filter((c) => c.category === 'crm').length,
    }),
    []
  );

  const navItems: Array<{ id: PublicPageId; label: string }> = [
    { id: 'platform', label: 'Platform' },
    { id: 'connectors', label: 'Connectors' },
    { id: 'reporting', label: 'Reporting' },
    { id: 'attribution', label: 'Attribution' },
    { id: 'security', label: 'Security' },
  ];

  const scenario = INDUSTRY_SCENARIOS[industry];
  const activeReport = REPORT_GALLERY[reportTab];

  return (
    <div className="ps-root">
      {/* ARCHITECTURAL SINGLE-ROW HEADER (Pure White Hairline Contrast) */}
      <header className="ps-header">
        <div className="ps-container ps-header-inner">
          <a
            href="/"
            className="ps-logo-anchor"
            aria-label="UNO Data | All Your Data In One Place"
            onClick={(e) => {
              if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                e.preventDefault();
                navigate('home');
              }
            }}
          >
            <img
              src="/uno-data-logo-light.png"
              alt="UNO Data | All Your Data In One Place"
              className="ps-header-logo"
            />
          </a>

          <nav className="ps-nav" aria-label="Primary navigation">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`ps-nav-item ${page === item.id ? 'active' : ''}`}
                onClick={() => navigate(item.id)}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="ps-header-right">
            <a
              href="https://unomarketing.net"
              target="_blank"
              rel="noreferrer"
              className="ps-header-quiet"
            >
              UNO Marketing <ArrowUpRight size={13} />
            </a>
            <button
              type="button"
              className="ps-btn-ink"
              onClick={() => navigate('login')}
            >
              Sign In
            </button>
            <button
              type="button"
              className="ps-mobile-btn"
              aria-label="Toggle menu"
              onClick={() => setMobileMenuOpen((v) => !v)}
            >
              {mobileMenuOpen ? <X size={19} /> : <Menu size={19} />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="ps-mobile-drawer">
            <div className="ps-container ps-mobile-drawer-inner">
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
              <button type="button" className="ps-mobile-cta" onClick={() => navigate('login')}>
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
          {/* EDITORIAL DARK ESPRESSO SPLIT HERO + LAYERED LIVE WORKSPACE */}
          <section className="ps-hero">
            <div className="ps-container ps-hero-split">
              <div className="ps-hero-copy">
                <div className="ps-kicker light ps-kicker-after">
                  <span>UNIFIED MARKETING INTELLIGENCE</span>
                  <i />
                </div>
                <h1 className="ps-h1-hero">
                  Every marketing channel, engineered into{' '}
                  <span className="ps-hero-coral">one source of truth.</span>
                </h1>
                <p className="ps-hero-sub">
                  Connect {CONNECTOR_LIST.length} paid media, programmatic DSP, organic social, commerce, and CRM accounts into one warehouse. Reconcile real revenue, catch creative fatigue early, and share live brand-matched client decks.
                </p>
                <div className="ps-hero-actions">
                  <button type="button" className="ps-btn-coral-pill" onClick={() => navigate('login')}>
                    Sign In to Workspace
                  </button>
                  <button type="button" className="ps-btn-ghost-pill" onClick={() => navigate('platform')}>
                    Explore Platform <ArrowRight size={15} />
                  </button>
                </div>
                <div className="ps-hero-meta mono">
                  <span>{CONNECTOR_LIST.length} Native Connectors</span>
                  <i />
                  <span>4-in-1 Platform</span>
                  <i />
                  <span>AES-256 Read-Only</span>
                </div>
              </div>

              <div className="ps-hero-stage-wrap">
                {/* Floating Top-Right Callout */}
                <div className="ps-float-roas" aria-hidden="true">
                  <div className="ps-fr-label">ROAS Reconciled</div>
                  <div className="ps-fr-row">
                    <strong className="mono">+14.2%</strong>
                    <svg viewBox="0 0 64 22" width="64" height="22">
                      <path
                        d="M2 18 L18 15 L32 13 L46 9 L62 3"
                        fill="none"
                        stroke="#FA6F61"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </div>
                  <div className="ps-fr-sub">vs prior 30 days</div>
                </div>

                {/* Main Warm-White Interactive Dashboard Card */}
                <div className="ps-hero-card">
                  <div className="ps-hc-title">UNO Data · Blended Performance</div>
                  <div className="ps-hc-tabs" role="tablist">
                    {(
                      [
                        ['overview', 'Overview'],
                        ['attribution', 'Attribution'],
                        ['decks', 'Live Decks'],
                        ['content', 'Post Telemetry'],
                      ] as Array<[HeroViewId, string]>
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        className={`ps-hc-tab ${heroView === id ? 'active' : ''}`}
                        onClick={() => setHeroView(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {heroView === 'overview' && (
                    <div className="ps-hc-body">
                      <div className="ps-hc-kpis">
                        <div className="ps-hc-kpi">
                          <div className="ps-hc-kpi-val">
                            <strong>$1.91M</strong>
                            <span className="pos mono">+12.4%</span>
                          </div>
                          <div className="ps-hc-kpi-lbl">Verified Revenue</div>
                        </div>
                        <div className="ps-hc-kpi">
                          <div className="ps-hc-kpi-val">
                            <strong>4.57x</strong>
                          </div>
                          <div className="ps-hc-kpi-lbl">Blended MER</div>
                        </div>
                        <div className="ps-hc-kpi">
                          <div className="ps-hc-kpi-val">
                            <strong>$38.40</strong>
                            <span className="pos mono">-4.1%</span>
                          </div>
                          <div className="ps-hc-kpi-lbl">New Customer CAC</div>
                        </div>
                      </div>

                      <div className="ps-hc-legend">
                        <span><i style={{ background: '#1F6B5C' }} />Verified Revenue</span>
                        <span><i style={{ background: '#FA6F61' }} />Blended Spend</span>
                      </div>

                      <svg viewBox="0 0 460 132" className="ps-hc-svg" aria-label="Verified revenue vs blended spend">
                        <defs>
                          <linearGradient id="psHeroRevFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#1F6B5C" stopOpacity="0.18" />
                            <stop offset="100%" stopColor="#1F6B5C" stopOpacity="0" />
                          </linearGradient>
                        </defs>
                        <line x1="34" y1="20" x2="452" y2="20" stroke="rgba(28,22,19,0.08)" strokeDasharray="2 3" />
                        <line x1="34" y1="62" x2="452" y2="62" stroke="rgba(28,22,19,0.08)" strokeDasharray="2 3" />
                        <line x1="34" y1="104" x2="452" y2="104" stroke="rgba(28,22,19,0.12)" />
                        <text x="0" y="24" fontSize="10" fill="#8A7B72" fontFamily="IBM Plex Mono, monospace">$40K</text>
                        <text x="0" y="66" fontSize="10" fill="#8A7B72" fontFamily="IBM Plex Mono, monospace">$20K</text>
                        <text x="12" y="108" fontSize="10" fill="#8A7B72" fontFamily="IBM Plex Mono, monospace">$0</text>
                        <path
                          d="M36 90 C92 66, 134 52, 186 72 C240 90, 294 34, 356 36 C400 38, 424 22, 450 10 L450 104 L36 104 Z"
                          fill="url(#psHeroRevFill)"
                        />
                        <path
                          d="M36 90 C92 66, 134 52, 186 72 C240 90, 294 34, 356 36 C400 38, 424 22, 450 10"
                          fill="none"
                          stroke="#1F6B5C"
                          strokeWidth="2.4"
                          strokeLinecap="round"
                        />
                        <path
                          d="M36 74 C92 94, 140 84, 198 62 C256 44, 314 78, 372 56 C410 44, 428 50, 450 58"
                          fill="none"
                          stroke="#FA6F61"
                          strokeWidth="2.1"
                          strokeLinecap="round"
                        />
                        <text x="36" y="124" fontSize="10" fill="#8A7B72">Jan</text>
                        <text x="118" y="124" fontSize="10" fill="#8A7B72">Feb</text>
                        <text x="200" y="124" fontSize="10" fill="#8A7B72">Mar</text>
                        <text x="282" y="124" fontSize="10" fill="#8A7B72">Apr</text>
                        <text x="364" y="124" fontSize="10" fill="#8A7B72">May</text>
                        <text x="434" y="124" fontSize="10" fill="#1C1613" fontWeight="600">Jun</text>
                      </svg>

                      <div className="ps-hc-table">
                        <div className="ps-hc-thead">
                          <span>Channel</span>
                          <span>Attributed Rev</span>
                          <span>Efficiency</span>
                        </div>
                        {(
                          [
                            ['google_ads', 'Google Ads', '$642,800', '4.8x', false],
                            ['meta_ads', 'Meta Ads', '$512,100', '4.2x', false],
                            ['tiktok_ads', 'TikTok Ads', '$318,400', '3.9x', false],
                            ['linkedin_ads', 'LinkedIn Ads', '$184,200', '5.1x', false],
                            ['shopify', 'Shopify Direct', '$256,500', 'Verified Ledger', true],
                          ] as const
                        ).map(([cid, label, rev, eff, isVerified]) => (
                          <div key={cid} className="ps-hc-trow">
                            <span className="ps-hc-ch">
                              <PlatformIcon connectorId={cid} size={17} />
                              {label}
                            </span>
                            <span className="mono">{rev}</span>
                            <span className={`mono ${isVerified ? 'verified' : 'eff'}`}>{eff}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {heroView === 'attribution' && (
                    <div className="ps-hc-body">
                      <div className="ps-hc-subbanner">
                        <div>
                          <strong>Platform-Claimed vs. Verified Revenue</strong>
                          <span>Eliminates double-counted cross-channel conversions</span>
                        </div>
                        <span className="ps-attr-gap mono">19.4% OVER-CLAIMED</span>
                      </div>
                      <div className="ps-attr-bars" style={{ marginBottom: 16 }}>
                        <div className="ps-abar">
                          <div className="ps-abar-meta"><span>Ad Platforms Claimed</span><strong className="mono">$2,286,400</strong></div>
                          <div className="ps-abar-track"><i style={{ width: '96%', background: '#E8A33D' }} /></div>
                        </div>
                        <div className="ps-abar">
                          <div className="ps-abar-meta"><span>Verified Commerce Orders</span><strong className="mono" style={{ color: '#1F6B5C' }}>$1,914,600</strong></div>
                          <div className="ps-abar-track"><i style={{ width: '80%', background: '#1F6B5C' }} /></div>
                        </div>
                      </div>
                      <div className="ps-hc-table">
                        <div className="ps-hc-thead">
                          <span>Creative Asset</span>
                          <span>14d CTR</span>
                          <span>Status</span>
                        </div>
                        <div className="ps-hc-trow">
                          <span className="ps-hc-ch">Spring_Offer_UGC_04</span>
                          <span className="mono err">-34.2%</span>
                          <span className="mono err">FATIGUED</span>
                        </div>
                        <div className="ps-hc-trow">
                          <span className="ps-hc-ch">CTV_Brand_Spot_30s</span>
                          <span className="mono warn">-21.0%</span>
                          <span className="mono warn">WATCH</span>
                        </div>
                        <div className="ps-hc-trow">
                          <span className="ps-hc-ch">Search_Hero_Demo_15s</span>
                          <span className="mono verified">+12.4%</span>
                          <span className="mono verified">SCALING</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {heroView === 'decks' && (
                    <div className="ps-hc-body">
                      <div className="ps-deck-mock" style={{ marginBottom: 14 }}>
                        <div className="ps-deck-mock-head">
                          <div>
                            <span className="mono">LIVE CLIENT PORTAL</span>
                            <strong>Q4 Executive Growth Deck</strong>
                          </div>
                          <span className="ps-deck-badge mono">BRAND-MATCHED</span>
                        </div>
                        <div className="ps-deck-mock-stats" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
                          <div><span>Blended Reach</span><strong className="mono">4.82M</strong></div>
                          <div><span>Attributed Revenue</span><strong className="mono" style={{ color: '#4FD8B8' }}>$842,100</strong></div>
                          <div><span>Video &amp; Short Views</span><strong className="mono">1.14M</strong></div>
                          <div><span>Blended MER</span><strong className="mono">4.62x</strong></div>
                        </div>
                      </div>
                      <div className="ps-hc-checklist">
                        <div><Check size={14} /><span>Extracts client colors &amp; logo automatically from any URL</span></div>
                        <div><Check size={14} /><span>Interactive date &amp; channel filters during live QBR meetings</span></div>
                        <div><Check size={14} /><span>Email-gated share links plus one-click 16:9 PDF export</span></div>
                      </div>
                    </div>
                  )}

                  {heroView === 'content' && (
                    <div className="ps-hc-body">
                      <div className="ps-hc-subbanner">
                        <div>
                          <strong>Individual Video, Short &amp; Post Telemetry</strong>
                          <span>Thumbnails, engagement velocity &amp; direct outbound links</span>
                        </div>
                        <span className="ps-attr-gap mono" style={{ background: 'rgba(31,107,92,0.12)', color: '#1F6B5C' }}>LIVE SYNC</span>
                      </div>
                      <div className="ps-hc-table">
                        <div className="ps-hc-thead">
                          <span>Content Asset</span>
                          <span>Views</span>
                          <span>Eng. Rate</span>
                        </div>
                        <div className="ps-hc-trow">
                          <span className="ps-hc-ch">Weekly Highlight #shorts</span>
                          <span className="mono">94,200</span>
                          <span className="mono verified">5.4%</span>
                        </div>
                        <div className="ps-hc-trow">
                          <span className="ps-hc-ch">Studio Breakdown Reel</span>
                          <span className="mono">28,400</span>
                          <span className="mono verified">8.7%</span>
                        </div>
                        <div className="ps-hc-trow">
                          <span className="ps-hc-ch">Q4 Strategy Deep Dive</span>
                          <span className="mono">48,900</span>
                          <span className="mono verified">6.5%</span>
                        </div>
                        <div className="ps-hc-trow">
                          <span className="ps-hc-ch">Paid vs Organic Carousel</span>
                          <span className="mono">19,640</span>
                          <span className="mono verified">6.2%</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Floating Bottom-Left Dark Verified Ledger Sync Card */}
                <div className="ps-float-sync mono" aria-hidden="true">
                  <div className="ps-fs-head">
                    <i />
                    <span>LIVE SYNC · verified_ledger</span>
                  </div>
                  <pre className="ps-fs-code">{`{
  "status": "reconciled",
  "active_sources": ${CONNECTOR_LIST.length},
  "sync_latency": "14ms",
  "reconciled_revenue": 1914600
}`}</pre>
                </div>
              </div>
            </div>
          </section>

          {/* FULL-BLEED ARCHITECTURAL HAIRLINE METRIC STRIP */}
          <section className="ps-metrics-strip">
            <div className="ps-container ps-metrics-grid">
              <div className="ps-metric-cell">
                <div className="ps-metric-num">27</div>
                <div className="ps-metric-lbl">Native ad, DSP, social, commerce &amp; CRM connectors</div>
              </div>
              <div className="ps-metric-cell">
                <div className="ps-metric-num">4-in-1</div>
                <div className="ps-metric-lbl">Pipelines, attribution, live decks &amp; warehouse unified</div>
              </div>
              <div className="ps-metric-cell">
                <div className="ps-metric-num">36.2%</div>
                <div className="ps-metric-lbl">Avg. platform over-reporting exposed via ledger sync</div>
              </div>
              <div className="ps-metric-cell">
                <div className="ps-metric-num">AES-256</div>
                <div className="ps-metric-lbl">GCM encrypted vault with strict read-only OAuth scopes</div>
              </div>
            </div>
          </section>

          {/* CHAPTER 1: ARCHITECTURAL STACK CONSOLIDATION + INTERACTIVE LEDGER */}
          <section className="ps-section-stone">
            <div className="ps-container">
              <div className="ps-section-head">
                <div>
                  <div className="ps-kicker dark"><i /><span>PLATFORM CONSOLIDATION</span></div>
                  <h2 className="ps-h2">One unified platform.<br />Four legacy tools replaced.</h2>
                </div>
                <p className="ps-section-intro">
                  Stop stitching together separate connector subscriptions, attribution trackers, slow BI embeds, and manual slide exports. UNO Data runs all four on one normalized schema.
                </p>
              </div>

              <div className="ps-hairline-split">
                <div className="ps-hs-left">
                  <div className="ps-hs-row">
                    <span className="mono ps-hs-idx">01</span>
                    <div>
                      <strong>27-Source Data Pipelines</strong>
                      <p>Direct OAuth &amp; API ingestion across search, social, DSPs, organic video, commerce, and CRM with zero per-row fees.</p>
                    </div>
                  </div>
                  <div className="ps-hs-row">
                    <span className="mono ps-hs-idx">02</span>
                    <div>
                      <strong>First-Party Attribution &amp; MER</strong>
                      <p>Reconcile platform-reported conversions against verified orders, new-customer CAC, and automated creative fatigue alerts.</p>
                    </div>
                  </div>
                  <div className="ps-hs-row">
                    <span className="mono ps-hs-idx">03</span>
                    <div>
                      <strong>Live Brand-Matched Client Decks</strong>
                      <p>Custom-built interactive reports styled to each client's real colors and logo, built for live screen-sharing and PDF export.</p>
                    </div>
                  </div>
                  <div className="ps-hs-row">
                    <span className="mono ps-hs-idx">04</span>
                    <div>
                      <strong>Scheduled Syncs &amp; Unified API</strong>
                      <p>Automated daily refreshes, multi-currency conversion, and clean client-scoped exports to spreadsheets and BI views.</p>
                    </div>
                  </div>
                </div>

                <div className="ps-hs-right">
                  <div className="ps-ledger-head">
                    <div>
                      <h3>The Discrepancy Problem</h3>
                      <p>Compare ad-network claims against verified revenue by vertical.</p>
                    </div>
                    <div className="ps-seg-control">
                      {(Object.keys(INDUSTRY_SCENARIOS) as IndustryScenarioId[]).map((key) => (
                        <button
                          key={key}
                          type="button"
                          className={industry === key ? 'active' : ''}
                          onClick={() => setIndustry(key)}
                        >
                          {INDUSTRY_SCENARIOS[key].label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="ps-ledger-bars">
                    <div>
                      <div className="ps-lb-meta">
                        <span>{scenario.claimedLabel}</span>
                        <span className="mono amber">{scenario.claimedValue}</span>
                      </div>
                      <div className="ps-lb-track">
                        <div className="ps-lb-fill amber" style={{ width: `${scenario.claimedPct}%` }} />
                      </div>
                    </div>
                    <div>
                      <div className="ps-lb-meta">
                        <span>{scenario.verifiedLabel}</span>
                        <span className="mono teal">{scenario.verifiedValue}</span>
                      </div>
                      <div className="ps-lb-track">
                        <div className="ps-lb-fill teal" style={{ width: `${scenario.verifiedPct}%` }} />
                      </div>
                    </div>
                  </div>

                  <div className="ps-ledger-kpis">
                    <div>
                      <div className="ps-lk-val">{scenario.gapPct}</div>
                      <div className="ps-lk-lbl">Over-reporting exposed</div>
                    </div>
                    <div>
                      <div className="ps-lk-val">{scenario.metric1Val}</div>
                      <div className="ps-lk-lbl">{scenario.metric1Lbl}</div>
                    </div>
                    <div>
                      <div className="ps-lk-val">{scenario.metric2Val}</div>
                      <div className="ps-lk-lbl">{scenario.metric2Lbl}</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* CHAPTER 2: DARK FULL-WIDTH INTERACTIVE CAPABILITY EXPLORER */}
          <section className="ps-section-dark">
            <div className="ps-container">
              <div className="ps-section-head dark">
                <div>
                  <div className="ps-kicker light"><i /><span>BUILT FOR LIVE CLIENT MEETINGS</span></div>
                  <h2 className="ps-h2 light">What teams deliver with UNO Data.</h2>
                </div>
                <div className="ps-chapter-tabs">
                  {(
                    [
                      ['decks', '01 · Live Client Decks'],
                      ['content', '02 · Post & Video Telemetry'],
                      ['attribution', '03 · Revenue Reconciliation'],
                      ['fatigue', '04 · Creative Fatigue'],
                    ] as Array<[ChapterId, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className={activeChapter === id ? 'active' : ''}
                      onClick={() => setActiveChapter(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ps-chapter-stage">
                {activeChapter === 'decks' && (
                  <div className="ps-ch-grid">
                    <div className="ps-ch-copy">
                      <span className="mono ps-ch-tag">AI REPORT STUDIO</span>
                      <h3>Custom-built interactive reports styled to every client.</h3>
                      <p>
                        Extract any client's real brand palette and logo automatically, generate full-screen executive reports powered by your connected data, and share email-verified live links built for client calls.
                      </p>
                      <button type="button" className="ps-text-cta light" onClick={() => navigate('reporting')}>
                        Explore Live Reporting Studio <ArrowRight size={14} />
                      </button>
                    </div>
                    <div className="ps-ch-visual">
                      <div className="ps-vis-header mono">
                        <span>EXECUTIVE PERFORMANCE DECK</span>
                        <span style={{ color: '#4FD8B8' }}>4.62x BLENDED MER</span>
                      </div>
                      <div className="ps-vis-bars">
                        <div className="ps-vbar"><i style={{ height: '42%' }} /><span>Jan</span></div>
                        <div className="ps-vbar"><i style={{ height: '58%' }} /><span>Feb</span></div>
                        <div className="ps-vbar"><i style={{ height: '51%' }} /><span>Mar</span></div>
                        <div className="ps-vbar"><i style={{ height: '74%' }} /><span>Apr</span></div>
                        <div className="ps-vbar"><i style={{ height: '68%' }} /><span>May</span></div>
                        <div className="ps-vbar accent"><i style={{ height: '94%' }} /><span>Jun</span></div>
                      </div>
                      <div className="ps-vis-foot mono">
                        <span>Google Ads + Meta + Amazon DSP + Shopify</span>
                        <span>+24.8% QoQ</span>
                      </div>
                    </div>
                  </div>
                )}

                {activeChapter === 'content' && (
                  <div className="ps-ch-grid">
                    <div className="ps-ch-copy">
                      <span className="mono ps-ch-tag">CONTENT TELEMETRY</span>
                      <h3>Individual YouTube videos, Shorts, Reels &amp; posts ranked live.</h3>
                      <p>
                        Go beyond account totals. Surface individual post and video performance with real thumbnails, views, likes, comments, shares, engagement rates, and direct outbound links straight to the native post.
                      </p>
                      <button type="button" className="ps-text-cta light" onClick={() => navigate('connectors')}>
                        Inspect All {CONNECTOR_LIST.length} Connectors <ArrowRight size={14} />
                      </button>
                    </div>
                    <div className="ps-ch-visual ps-media-list">
                      <div className="ps-media-row">
                        <span className="ps-mthumb yt">&#9654;</span>
                        <div><strong>Weekly Highlight Clip #shorts</strong><span>YouTube Short · 94,200 views · 4,820 likes</span></div>
                        <em className="mono">5.4% ER</em>
                      </div>
                      <div className="ps-media-row">
                        <span className="ps-mthumb ig">&#9654;</span>
                        <div><strong>Behind the Scenes Studio Reel</strong><span>Instagram Reel · 28,400 views · 2,190 likes</span></div>
                        <em className="mono">8.7% ER</em>
                      </div>
                      <div className="ps-media-row">
                        <span className="ps-mthumb fb">&#9654;</span>
                        <div><strong>Full Q4 Growth Breakdown</strong><span>YouTube Video · 48,900 views · 3,180 engagements</span></div>
                        <em className="mono">6.5% ER</em>
                      </div>
                    </div>
                  </div>
                )}

                {activeChapter === 'attribution' && (
                  <div className="ps-ch-grid">
                    <div className="ps-ch-copy">
                      <span className="mono ps-ch-tag">FIRST-PARTY LEDGER</span>
                      <h3>Reconcile overlapping ad claims against verified revenue.</h3>
                      <p>
                        Ad networks count the same buyer twice. UNO Data ties total cross-channel media spend directly to verified Shopify, WooCommerce, and Stripe orders so executives budget off real profit.
                      </p>
                      <button type="button" className="ps-text-cta light" onClick={() => navigate('attribution')}>
                        Explore Revenue Intelligence <ArrowRight size={14} />
                      </button>
                    </div>
                    <div className="ps-ch-visual ps-media-list">
                      <div className="ps-media-row">
                        <div><strong>Blended MER (Verified / Spend)</strong><span>All paid search, social &amp; DSP channels combined</span></div>
                        <em className="mono">4.57x</em>
                      </div>
                      <div className="ps-media-row">
                        <div><strong>New Customer Revenue Share</strong><span>First-time storefront buyers isolated from repeat orders</span></div>
                        <em className="mono">64.8%</em>
                      </div>
                      <div className="ps-media-row">
                        <div><strong>Over-Reporting Gap Exposed</strong><span>Duplicated conversions removed automatically</span></div>
                        <em className="mono warn">-19.4%</em>
                      </div>
                    </div>
                  </div>
                )}

                {activeChapter === 'fatigue' && (
                  <div className="ps-ch-grid">
                    <div className="ps-ch-copy">
                      <span className="mono ps-ch-tag">CREATIVE FATIGUE RADAR</span>
                      <h3>Catch decaying creatives before they burn budget.</h3>
                      <p>
                        UNO Data continuously tracks frequency spikes, 14-day CTR drift, and CPA inflation across active ads so media buyers rotate fresh hooks days before client ROAS slips.
                      </p>
                      <button type="button" className="ps-text-cta light" onClick={() => navigate('attribution')}>
                        Explore Attribution &amp; Radar <ArrowRight size={14} />
                      </button>
                    </div>
                    <div className="ps-ch-visual ps-media-list">
                      <div className="ps-media-row">
                        <div><strong>Meta Ads · Spring_Offer_UGC_04</strong><span>Spend $18,400 · Freq 4.9 · CTR -34.2%</span></div>
                        <em className="mono err">FATIGUED</em>
                      </div>
                      <div className="ps-media-row">
                        <div><strong>StackAdapt · CTV_Brand_Spot_30s</strong><span>Spend $11,200 · Freq 4.1 · CPA +18.4%</span></div>
                        <em className="mono warn">WATCH</em>
                      </div>
                      <div className="ps-media-row">
                        <div><strong>YouTube · Product_Demo_Cutdown</strong><span>Spend $14,600 · Freq 1.8 · ROAS 5.10x</span></div>
                        <em className="mono">SCALING</em>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* CHAPTER 3: ARCHITECTURAL 3-COLUMN DIRECTORY STRIP */}
          <section className="ps-section-white">
            <div className="ps-container">
              <div className="ps-hairline-cols-3">
                <div className="ps-hc-cell">
                  <span className="mono ps-hc-idx">01 / CONNECTORS</span>
                  <h3>{CONNECTOR_LIST.length} native integrations</h3>
                  <p>Paid search, social, Amazon DSP, Apple Ads, StackAdapt, AdRoll, YouTube, GA4, Shopify, Stripe, HubSpot, Salesforce, and more.</p>
                  <button type="button" className="ps-text-cta" onClick={() => navigate('connectors')}>
                    Browse integration directory <ArrowRight size={14} />
                  </button>
                </div>
                <div className="ps-hc-cell">
                  <span className="mono ps-hc-idx">02 / REPORTING</span>
                  <h3>Live brand-matched decks</h3>
                  <p>Generate interactive client dashboards styled to each brand, complete with date controls, video thumbnails, and PDF export.</p>
                  <button type="button" className="ps-text-cta" onClick={() => navigate('reporting')}>
                    Explore reporting studio <ArrowRight size={14} />
                  </button>
                </div>
                <div className="ps-hc-cell">
                  <span className="mono ps-hc-idx">03 / GOVERNANCE</span>
                  <h3>AES-256 read-only vault</h3>
                  <p>Encrypted OAuth tokens, SHA-256 hashed access keys, strict client isolation, and zero third-party data resale.</p>
                  <button type="button" className="ps-text-cta" onClick={() => navigate('security')}>
                    Review trust center <ArrowRight size={14} />
                  </button>
                </div>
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
          <section className="ps-subhero">
            <div className="ps-container">
              <div className="ps-kicker light"><i /><span>PLATFORM ARCHITECTURE</span></div>
              <h1 className="ps-h1-sub">Four unified engines built on <em>one normalized warehouse.</em></h1>
              <p className="ps-hero-sub">
                Every impression, video view, search term, verified storefront order, and CRM deal flows through UNO Data Cloud into one canonical schema powering attribution, live client decks, and scheduled exports.
              </p>
            </div>
          </section>

          <section className="ps-section-white">
            <div className="ps-container">
              <div className="ps-kicker dark"><i /><span>END-TO-END DATA FLOW</span></div>
              <h2 className="ps-h2">From raw platform APIs to live client decisions.</h2>
              <div className="ps-pipeline-grid">
                <div className="ps-pipe-step">
                  <span className="mono">STAGE 01</span>
                  <h3>Ingest</h3>
                  <p>27 native OAuth 2.0, ES256 JWT, and API connectors sync daily metrics, deep breakdowns, and commerce orders on automated schedules.</p>
                </div>
                <div className="ps-pipe-step">
                  <span className="mono">STAGE 02</span>
                  <h3>Normalize</h3>
                  <p>Standardizes currency via daily FX rates, aligns campaign hierarchies, tags client scopes, and deduplicates overlapping windows.</p>
                </div>
                <div className="ps-pipe-step">
                  <span className="mono">STAGE 03</span>
                  <h3>Reconcile</h3>
                  <p>Pairs total paid spend against verified storefront revenue to compute MER, aMER, nCAC, and creative fatigue indicators.</p>
                </div>
                <div className="ps-pipe-step">
                  <span className="mono">STAGE 04</span>
                  <h3>Deliver</h3>
                  <p>Powers brand-matched executive decks, email-gated client share links, unified JSON/CSV feeds, and scheduled BI destinations.</p>
                </div>
              </div>
            </div>
          </section>

          <section className="ps-section-stone">
            <div className="ps-container">
              <div className="ps-kicker dark"><i /><span>CAPABILITY SPECIFICATIONS</span></div>
              <h2 className="ps-h2">Engineered for multi-client agency scale.</h2>
              <div className="ps-spec-table">
                <div className="ps-st-row head mono">
                  <span>ENGINE</span><span>WHAT IT REPLACES</span><span>INCLUDED CAPABILITIES</span>
                </div>
                <div className="ps-st-row">
                  <strong>Ingestion &amp; Breakdowns</strong>
                  <span>Paid ETL Connector Subscriptions</span>
                  <span>27 native sources · Auto token refresh · Historical backfills · Geo, Device, Placement, Age/Gender, Search Terms &amp; Post/Video breakdowns</span>
                </div>
                <div className="ps-st-row">
                  <strong>Attribution &amp; Creative Radar</strong>
                  <span>Standalone Attribution SaaS</span>
                  <span>MER, aMER, nCAC · Platform vs. Verified Revenue gap · New vs. Returning cohorts · Automated CTR decay &amp; frequency alerts</span>
                </div>
                <div className="ps-st-row">
                  <strong>AI Dashboards &amp; Studio</strong>
                  <span>Legacy BI &amp; Slide Decks</span>
                  <span>Auto client brand palette &amp; logo extraction · Interactive live meeting mode · Email-verified share links · 16:9 &amp; Portrait PDF export</span>
                </div>
                <div className="ps-st-row">
                  <strong>Automated Sync &amp; Exports</strong>
                  <span>Manual Spreadsheets &amp; Scripts</span>
                  <span>Scheduled daily sync runs · Client-scoped access controls · Multi-currency FX normalization · Audit run logs</span>
                </div>
              </div>
            </div>
          </section>
        </main>
      )}

      {/* =================================================================== */}
      {/* PAGE 3: INTERACTIVE 27-CONNECTOR DIRECTORY + LIVE INSPECTOR         */}
      {/* =================================================================== */}
      {page === 'connectors' && (
        <main>
          <section className="ps-subhero">
            <div className="ps-container ps-conn-top">
              <div>
                <div className="ps-kicker light"><i /><span>INTEGRATION DIRECTORY</span></div>
                <h1 className="ps-h1-sub"><em>{CONNECTOR_LIST.length} native connectors,</em> built in-house.</h1>
                <p className="ps-hero-sub">
                  Select any platform below to inspect authentication methods, granular breakdown dimensions, and default sync windows.
                </p>
              </div>
              <div className="ps-search-input">
                <Search size={15} />
                <input
                  type="text"
                  value={connSearch}
                  onChange={(e) => setConnSearch(e.target.value)}
                  placeholder="Filter connectors (e.g. Amazon DSP, Apple, GA4)..."
                />
              </div>
            </div>
          </section>

          <section className="ps-section-white">
            <div className="ps-container">
              <div className="ps-cat-strip">
                {(
                  [
                    ['all', `All (${categoryCounts.all})`],
                    ['paid_media', `Paid Media & DSP (${categoryCounts.paid_media})`],
                    ['analytics', `Analytics & Organic (${categoryCounts.analytics})`],
                    ['commerce', `Commerce (${categoryCounts.commerce})`],
                    ['crm', `CRM, Email & Calls (${categoryCounts.crm})`],
                  ] as Array<['all' | ConnectorCategory, string]>
                ).map(([cat, label]) => (
                  <button
                    key={cat}
                    type="button"
                    className={connCategory === cat ? 'active' : ''}
                    onClick={() => setConnCategory(cat)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="ps-conn-layout">
                <div className="ps-conn-list">
                  {filteredConnectors.map((c) => {
                    const authLabel =
                      c.id === 'apple_ads' ? 'ES256 JWT' : c.supportsOAuth ? 'OAuth 2.0' : 'API Key';
                    const active = selectedConnector?.id === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className={`ps-conn-row ${active ? 'active' : ''}`}
                        onClick={() => setSelectedConnectorId(c.id)}
                      >
                        <div className="ps-conn-row-l">
                          <PlatformIcon connectorId={c.id} size={28} />
                          <div>
                            <strong>{c.name}</strong>
                            <span>{c.category.replace('_', ' ')}</span>
                          </div>
                        </div>
                        <span className="mono ps-conn-auth">{authLabel}</span>
                      </button>
                    );
                  })}
                </div>

                {selectedConnector && (
                  <aside className="ps-conn-inspector">
                    <div className="ps-ci-head">
                      <PlatformIcon connectorId={selectedConnector.id} size={42} />
                      <div>
                        <span className="mono ps-ci-cat">{selectedConnector.category.replace('_', ' ')}</span>
                        <h2>{selectedConnector.name}</h2>
                      </div>
                    </div>
                    <p className="ps-ci-desc">{selectedConnector.description}</p>

                    <div className="ps-ci-specs">
                      <div className="ps-ci-spec">
                        <span className="mono">AUTHENTICATION</span>
                        <strong>
                          {selectedConnector.id === 'apple_ads'
                            ? 'ES256 JWT Auto-Signed'
                            : selectedConnector.supportsOAuth
                              ? 'One-Click OAuth 2.0 + Manual Token'
                              : 'Encrypted API Token'}
                        </strong>
                      </div>
                      <div className="ps-ci-spec">
                        <span className="mono">DEFAULT LOOKBACK</span>
                        <strong>{selectedConnector.defaultLookbackDays} Days (Historical Backfill Supported)</strong>
                      </div>
                      <div className="ps-ci-spec">
                        <span className="mono">GRANULAR BREAKDOWNS</span>
                        <strong>
                          {selectedConnector.supportedBreakdownTypes && selectedConnector.supportedBreakdownTypes.length > 0
                            ? selectedConnector.supportedBreakdownTypes.map((b) => b.replace('_', ' ')).join(' · ')
                            : 'Daily campaign & account rollups'}
                        </strong>
                      </div>
                      <div className="ps-ci-spec">
                        <span className="mono">DATA GOVERNANCE</span>
                        <strong>Read-only reporting scope · AES-256 encrypted</strong>
                      </div>
                    </div>

                    <button type="button" className="ps-btn-ink" style={{ width: '100%', justifyContent: 'center' }} onClick={() => navigate('login')}>
                      Connect {selectedConnector.name} in Workspace <ArrowRight size={14} />
                    </button>
                  </aside>
                )}
              </div>
            </div>
          </section>
        </main>
      )}

      {/* =================================================================== */}
      {/* PAGE 4: LIVE REPORTING & CLIENT DECKS STUDIO                        */}
      {/* =================================================================== */}
      {page === 'reporting' && (
        <main>
          <section className="ps-subhero">
            <div className="ps-container">
              <div className="ps-kicker light"><i /><span>LIVE REPORTING STUDIO</span></div>
              <h1 className="ps-h1-sub">Client-ready dashboards styled to <em>every brand automatically.</em></h1>
              <p className="ps-hero-sub">
                Replace static PDF decks and slow BI iframes. UNO Data extracts each client's real colors and logo, builds live interactive executive reports, and shares securely via email-gated links.
              </p>
            </div>
          </section>

          <section className="ps-section-stone">
            <div className="ps-container">
              <div className="ps-report-workbench">
                <div className="ps-wb-sidebar">
                  <div className="ps-wb-head mono">REPORT BLUEPRINTS</div>
                  {(Object.keys(REPORT_GALLERY) as ReportTemplateKey[]).map((key) => {
                    const r = REPORT_GALLERY[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        className={`ps-wb-item ${reportTab === key ? 'active' : ''}`}
                        onClick={() => setReportTab(key)}
                      >
                        <strong>{r.name}</strong>
                        <span>{r.badge}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="ps-wb-console ps-rep-stage">
                  <div className="ps-wb-bar mono">
                    <span>{activeReport.name.toUpperCase()}</span>
                    <span className="teal">{activeReport.badge}</span>
                  </div>
                  <div className="ps-rep-body">
                    <p className="ps-rep-summary">{activeReport.summary}</p>
                    <div className="ps-rep-kpis">
                      {activeReport.kpis.map(([lbl, val, delta]) => (
                        <div key={lbl} className="ps-rep-kpi">
                          <span>{lbl}</span>
                          <strong className="mono">{val}</strong>
                          <em className="mono">{delta}</em>
                        </div>
                      ))}
                    </div>
                    <ul className="ps-rep-checks">
                      {activeReport.highlights.map((h) => (
                        <li key={h}>
                          <Check size={14} color="#4FD8B8" />
                          <span>{h}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section className="ps-section-white">
            <div className="ps-container">
              <div className="ps-hairline-cols-3">
                <div className="ps-hc-cell">
                  <span className="mono ps-hc-idx">BRAND MATCHING</span>
                  <h3>Zero manual styling</h3>
                  <p>Point UNO Data at a client website to automatically extract their primary colors, accents, and logo into every report header.</p>
                </div>
                <div className="ps-hc-cell">
                  <span className="mono ps-hc-idx">MEETING MODE</span>
                  <h3>Built for live screen-sharing</h3>
                  <p>Full-width interactive canvas with live date presets, channel filters, and clickable post thumbnails with zero slide exports.</p>
                </div>
                <div className="ps-hc-cell">
                  <span className="mono ps-hc-idx">ACCESS CONTROL</span>
                  <h3>Email-verified client links</h3>
                  <p>Lock shared report links to approved client emails or export presentation-ready 16:9 and portrait PDFs in one click.</p>
                </div>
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
          <section className="ps-subhero">
            <div className="ps-container">
              <div className="ps-kicker light"><i /><span>REVENUE INTELLIGENCE</span></div>
              <h1 className="ps-h1-sub">Measure performance on <em>your ledger,</em> not ad-network claims.</h1>
              <p className="ps-hero-sub">
                Reconcile cross-channel ad spend against verified Shopify, WooCommerce, and Stripe orders to expose over-reporting, track true MER and nCAC, and flag creative fatigue early.
              </p>
            </div>
          </section>

          <section className="ps-section-stone">
            <div className="ps-container">
              <div className="ps-hairline-split">
                <div className="ps-hs-left">
                  <div className="ps-hs-row">
                    <span className="mono ps-hs-idx">MER</span>
                    <div>
                      <strong>Marketing Efficiency Ratio</strong>
                      <p>Blended verified store revenue divided by total paid media spend across every active ad platform and DSP.</p>
                    </div>
                  </div>
                  <div className="ps-hs-row">
                    <span className="mono ps-hs-idx">aMER</span>
                    <div>
                      <strong>Acquisition Efficiency</strong>
                      <p>Isolates first-time customer revenue from repeat buyers so growth teams see true acquisition leverage.</p>
                    </div>
                  </div>
                  <div className="ps-hs-row">
                    <span className="mono ps-hs-idx">nCAC</span>
                    <div>
                      <strong>New Customer Acquisition Cost</strong>
                      <p>Tracks exact cost per net-new customer order alongside first-order AOV and payback velocity.</p>
                    </div>
                  </div>
                  <div className="ps-hs-row">
                    <span className="mono ps-hs-idx">RADAR</span>
                    <div>
                      <strong>Creative Fatigue Diagnostics</strong>
                      <p>Flags rising ad frequency and 14-day CTR decay before creative burnout drags down channel return.</p>
                    </div>
                  </div>
                </div>

                <div className="ps-hs-right">
                  <div className="ps-ledger-head">
                    <div>
                      <h3>Vertical Reconciliation Benchmarks</h3>
                      <p>Switch verticals to inspect platform-claimed vs. verified revenue.</p>
                    </div>
                    <div className="ps-seg-control">
                      {(Object.keys(INDUSTRY_SCENARIOS) as IndustryScenarioId[]).map((key) => (
                        <button
                          key={key}
                          type="button"
                          className={industry === key ? 'active' : ''}
                          onClick={() => setIndustry(key)}
                        >
                          {INDUSTRY_SCENARIOS[key].label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="ps-ledger-bars">
                    <div>
                      <div className="ps-lb-meta"><span>{scenario.claimedLabel}</span><span className="mono amber">{scenario.claimedValue}</span></div>
                      <div className="ps-lb-track"><div className="ps-lb-fill amber" style={{ width: `${scenario.claimedPct}%` }} /></div>
                    </div>
                    <div>
                      <div className="ps-lb-meta"><span>{scenario.verifiedLabel}</span><span className="mono teal">{scenario.verifiedValue}</span></div>
                      <div className="ps-lb-track"><div className="ps-lb-fill teal" style={{ width: `${scenario.verifiedPct}%` }} /></div>
                    </div>
                  </div>

                  <div className="ps-ledger-kpis">
                    <div><div className="ps-lk-val">{scenario.gapPct}</div><div className="ps-lk-lbl">Over-reporting exposed</div></div>
                    <div><div className="ps-lk-val">{scenario.metric1Val}</div><div className="ps-lk-lbl">{scenario.metric1Lbl}</div></div>
                    <div><div className="ps-lk-val">{scenario.metric2Val}</div><div className="ps-lk-lbl">{scenario.metric2Lbl}</div></div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </main>
      )}

      {/* =================================================================== */}
      {/* PAGE 6: ENTERPRISE TRUST & SECURITY CENTER                          */}
      {/* =================================================================== */}
      {page === 'security' && (
        <main>
          <section className="ps-subhero">
            <div className="ps-container">
              <div className="ps-kicker light"><i /><span>TRUST &amp; GOVERNANCE</span></div>
              <h1 className="ps-h1-sub">Strict read-only security for <em>every authorized account.</em></h1>
              <p className="ps-hero-sub">
                UNO Data accesses exclusively the reporting accounts authorized by workspace administrators, encrypts every credential at rest, and never alters live campaigns or resells client data.
              </p>
            </div>
          </section>

          <section className="ps-section-white">
            <div className="ps-container">
              <div className="ps-metrics-grid ps-trust-grid">
                <div className="ps-metric-cell">
                  <span className="mono ps-hc-idx">ENCRYPTION</span>
                  <h3>AES-256-GCM Vault</h3>
                  <p>Every OAuth token, refresh credential, and platform API secret is encrypted at rest with authenticated AES-256-GCM.</p>
                </div>
                <div className="ps-metric-cell">
                  <span className="mono ps-hc-idx">ACCESS KEYS</span>
                  <h3>SHA-256 Hashing</h3>
                  <p>Workspace access keys are shown once at creation and stored strictly as irreversible SHA-256 hashes.</p>
                </div>
                <div className="ps-metric-cell">
                  <span className="mono ps-hc-idx">PERMISSIONS</span>
                  <h3>Read-Only OAuth</h3>
                  <p>Requests reporting scopes only. UNO Data cannot edit ad budgets, bids, creatives, or campaign targeting.</p>
                </div>
                <div className="ps-metric-cell">
                  <span className="mono ps-hc-idx">ISOLATION</span>
                  <h3>Zero Data Sharing</h3>
                  <p>Client datasets are never sold, pooled across accounts, or shared with brokers. Revoke access anytime.</p>
                </div>
              </div>
            </div>
          </section>

          <section className="ps-section-stone">
            <div className="ps-container">
              <div className="ps-spec-table">
                <div className="ps-st-row head mono">
                  <span>DATA CATEGORY</span><span>PERMISSIONS REQUESTED</span><span>RETENTION &amp; CONTROL</span>
                </div>
                <div className="ps-st-row">
                  <strong>Paid Media &amp; DSP Accounts</strong>
                  <span>Read-only campaign, ad set, creative &amp; conversion reporting</span>
                  <span>Instant OAuth token revocation &amp; dataset purge</span>
                </div>
                <div className="ps-st-row">
                  <strong>Analytics &amp; Organic Channels</strong>
                  <span>Read-only traffic, search query, video &amp; post insights</span>
                  <span>Strict adherence to Google API Limited Use Policy</span>
                </div>
                <div className="ps-st-row">
                  <strong>Commerce &amp; CRM Systems</strong>
                  <span>Read-only verified order totals, cohorts &amp; pipeline stages</span>
                  <span>Client-scoped isolation across every dashboard &amp; export</span>
                </div>
              </div>

              <div className="ps-trust-foot">
                <div className="ps-tf-left">
                  <ShieldCheck size={18} color="#1F6B5C" />
                  <span>Full legal disclosures and data-handling policies are publicly available for platform and enterprise reviews.</span>
                </div>
                <div className="ps-tf-links">
                  <a href="/privacy">Privacy Policy <ArrowRight size={13} /></a>
                  <a href="/terms">Terms of Service <ArrowRight size={13} /></a>
                </div>
              </div>
            </div>
          </section>
        </main>
      )}

      {/* =================================================================== */}
      {/* PAGE 7: DEDICATED SPLIT-SCREEN ENTERPRISE SIGN IN                   */}
      {/* =================================================================== */}
      {page === 'login' && (
        <main className="ps-login-shell">
          <div className="ps-login-left">
            <div className="ps-login-left-inner">
              <img
                src="/uno-data-logo-dark.png"
                alt="UNO Data | All Your Data In One Place"
                className="ps-footer-logo"
              />
              <div>
                <div className="ps-kicker light"><i /><span>WORKSPACE PORTAL</span></div>
                <h1>Sign in to UNO Data.</h1>
                <p>
                  Manage 27 connected marketing, commerce, and CRM sources, reconcile real revenue, and publish live brand-matched client dashboards.
                </p>
              </div>
              <ul className="ps-login-list">
                <li><Check size={14} color="#4FD8B8" /> AES-256-GCM encrypted OAuth vault</li>
                <li><Check size={14} color="#4FD8B8" /> Strict read-only reporting permissions</li>
                <li><Check size={14} color="#4FD8B8" /> Client-scoped dashboards &amp; revenue attribution</li>
              </ul>
            </div>
          </div>

          <div className="ps-login-right">
            <form className="ps-login-form" onSubmit={onLogin}>
              <div>
                <div className="ps-kicker dark"><i /><span>AUTHENTICATION</span></div>
                <h2>Workspace Sign In</h2>
                <p>Authorized UNO Marketing team access.</p>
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

              <button type="submit" className="ps-btn-ink" style={{ width: '100%', justifyContent: 'center', padding: '13px 20px' }}>
                <Lock size={14} /> Sign In to Dashboard
              </button>

              <div className="ps-login-legal">
                <a href="/privacy">Privacy Policy</a> &middot; <a href="/terms">Terms of Service</a>
              </div>
            </form>
          </div>
        </main>
      )}

      {/* =================================================================== */}
      {/* ARCHITECTURAL CLOSING BAND + 5-COLUMN ENTERPRISE FOOTER             */}
      {/* =================================================================== */}
      {page !== 'login' && (
        <section className="ps-closing-band">
          <div className="ps-container ps-closing-grid">
            <div>
              <div className="ps-kicker light"><i /><span>READY FOR ONE SOURCE OF TRUTH</span></div>
              <h2>Your reporting stack, unified in <em>one workspace.</em></h2>
              <p>
                Connect 27 native sources, reconcile real revenue against ad spend, and present live brand-matched client decks without stitching four subscriptions together.
              </p>
            </div>
            <div className="ps-closing-right">
              <div className="ps-closing-btns">
                <button type="button" className="ps-btn-coral-sharp" onClick={() => navigate('login')}>
                  Sign In to Workspace <ArrowRight size={15} />
                </button>
                <button type="button" className="ps-btn-ghost-dark" onClick={() => navigate('connectors')}>
                  View {CONNECTOR_LIST.length} Connectors
                </button>
              </div>
              <div className="ps-closing-meta mono">
                AES-256-GCM Encrypted &middot; Read-Only OAuth &middot; Zero Per-Row Fees
              </div>
            </div>
          </div>
        </section>
      )}

      <footer className="ps-footer">
        <div className="ps-container">
          <div className="ps-footer-grid">
            <div className="ps-footer-brand">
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
                  alt="UNO Data | All Your Data In One Place"
                  className="ps-footer-logo"
                />
              </a>
              <p>
                Unified marketing telemetry, first-party attribution, and live brand-matched client reporting by UNO Marketing Creative.
              </p>
            </div>

            <div className="ps-footer-col">
              <div className="ps-footer-title mono">PLATFORM</div>
              <button type="button" onClick={() => navigate('home')}>Overview</button>
              <button type="button" onClick={() => navigate('platform')}>Architecture</button>
              <button type="button" onClick={() => navigate('reporting')}>Live Reporting</button>
              <button type="button" onClick={() => navigate('attribution')}>Attribution &amp; MER</button>
            </div>

            <div className="ps-footer-col">
              <div className="ps-footer-title mono">INTEGRATIONS</div>
              <button type="button" onClick={() => { setConnCategory('paid_media'); navigate('connectors'); }}>Paid Media &amp; DSP</button>
              <button type="button" onClick={() => { setConnCategory('analytics'); navigate('connectors'); }}>Analytics &amp; Organic</button>
              <button type="button" onClick={() => { setConnCategory('commerce'); navigate('connectors'); }}>Commerce &amp; Revenue</button>
              <button type="button" onClick={() => { setConnCategory('crm'); navigate('connectors'); }}>CRM &amp; Call Tracking</button>
              <button type="button" onClick={() => { setConnCategory('all'); navigate('connectors'); }}>All {CONNECTOR_LIST.length} Connectors</button>
            </div>

            <div className="ps-footer-col">
              <div className="ps-footer-title mono">SOLUTIONS</div>
              <button type="button" onClick={() => navigate('reporting')}>Executive Client Decks</button>
              <button type="button" onClick={() => navigate('attribution')}>Creative Fatigue Radar</button>
              <button type="button" onClick={() => navigate('platform')}>Multi-Client Workspaces</button>
              <button type="button" onClick={() => navigate('login')}>Workspace Sign In</button>
            </div>

            <div className="ps-footer-col">
              <div className="ps-footer-title mono">GOVERNANCE</div>
              <button type="button" onClick={() => navigate('security')}>Trust Center</button>
              <button type="button" onClick={() => navigate('security')}>Read-Only OAuth</button>
              <a href="/privacy">Privacy Policy</a>
              <a href="/terms">Terms of Service</a>
            </div>
          </div>

          <div className="ps-footer-bottom">
            <span>&copy; {new Date().getFullYear()} UNO Marketing Creative &middot; All Your Data In One Place</span>
            <div className="ps-footer-links">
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
