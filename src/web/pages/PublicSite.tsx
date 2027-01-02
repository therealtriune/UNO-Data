import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Edit3,
  ExternalLink,
  FileText,
  Lock,
  Menu,
  Palette,
  Search,
  Share2,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { ALL_CONNECTOR_LIST, COMING_SOON_CONNECTOR_LIST, CONNECTOR_LIST } from '../../shared/connectors';
import type { AuthStatusResponse, ConnectorCategory, ConnectorId } from '../../shared/types';
import { api } from '../api';
import { AuthViews, type AuthViewMode } from '../components/AuthViews';
import { PlatformIcon } from '../components/PlatformIcon';
import { McpDocsView } from './HelpCenter';

export type PublicPageId =
  | 'home'
  | 'platform'
  | 'connectors'
  | 'reporting'
  | 'attribution'
  | 'security'
  | 'looker_studio'
  | 'waitlist'
  | 'mcp_docs'
  | 'login'
  | 'signup'
  | 'forgot'
  | 'reset'
  | 'verify'
  | 'invite'
  | 'not_found';

const PUBLIC_PATHS: Record<PublicPageId, string> = {
  home: '/',
  platform: '/platform',
  connectors: '/connectors',
  reporting: '/reporting',
  attribution: '/attribution-overview',
  security: '/security',
  looker_studio: '/looker-studio',
  waitlist: '/waitlist',
  mcp_docs: '/docs/mcp',
  login: '/login',
  signup: '/signup',
  forgot: '/forgot-password',
  reset: '/reset-password',
  verify: '/verify-email',
  invite: '/invite',
  not_found: '/404',
};

const AUTH_PAGES: ReadonlySet<PublicPageId> = new Set([
  'login',
  'signup',
  'forgot',
  'reset',
  'verify',
  'invite',
]);

function resolvePublicPageFromPath(defaultToLogin = false): PublicPageId {
  const path = window.location.pathname.replace(/\/+$/, '').toLowerCase() || '/';
  if (path === '/') return 'home';
  if (path === '/platform') return 'platform';
  if (path === '/connectors') return 'connectors';
  if (path === '/reporting' || path === '/reports') return 'reporting';
  if (path === '/attribution-overview') return 'attribution';
  if (path === '/security') return 'security';
  if (path === '/looker-studio') return 'looker_studio';
  if (path === '/waitlist' || path === '/request-access') return 'waitlist';
  if (path === '/docs/mcp' || path === '/mcp-docs') return 'mcp_docs';
  if (path === '/login' || path === '/signin') return 'login';
  if (path === '/signup' || path === '/register') return 'signup';
  if (path === '/forgot-password') return 'forgot';
  if (path === '/reset-password') return 'reset';
  if (path === '/verify-email') return 'verify';
  if (path.startsWith('/invite/')) return 'invite';
  if (defaultToLogin) return 'login';
  return 'not_found';
}

function resolveInviteTokenFromPath(): string | null {
  const m = window.location.pathname.match(/^\/invite\/([^/]+)\/?$/i);
  if (m) {
    try {
      return decodeURIComponent(m[1]);
    } catch {
      return null;
    }
  }
  const q = new URLSearchParams(window.location.search).get('invite');
  return q ? q.trim() : null;
}

function resolveActionTokenFromQuery(): string | null {
  const q = new URLSearchParams(window.location.search).get('token');
  return q ? q.trim() : null;
}

interface PublicSiteProps {
  googleAuthEnabled: boolean;
  legacyAdminEnabled: boolean;
  initialAuthError?: string | null;
  defaultToLogin?: (pathname: string) => boolean;
  onAuthenticated: (status: AuthStatusResponse) => void;
}

type HeroViewId = 'overview' | 'attribution' | 'decks' | 'content';
type ChapterId = 'decks' | 'content' | 'attribution' | 'fatigue';
type IndustryScenarioId = 'ecommerce' | 'healthcare' | 'b2b';
type ReportTemplateKey = 'executive' | 'social' | 'search' | 'fatigue';
type BrandThemeKey = 'meridian' | 'apex' | 'nova';
type SecurityStageId = 'ingest' | 'vault' | 'isolation' | 'delivery';

const SECURITY_STAGES: Record<
  SecurityStageId,
  {
    step: string;
    title: string;
    subtitle: string;
    protocol: string;
    guarantee: string;
    revocation: string;
    guardrail: string;
    description: string;
  }
> = {
  ingest: {
    step: '01',
    title: 'Reporting-Only Platform Ingestion',
    subtitle: `${CONNECTOR_LIST.length} External Ad, DSP, Social, Commerce & CRM APIs`,
    protocol: 'Encrypted API Transport (TLS 1.3)',
    guarantee: 'Reporting permissions only · Zero campaign edits',
    revocation: 'Revoke anytime inside platform settings',
    guardrail: 'CAMPAIGN WRITE ATTEMPT → BLOCKED BY REPORTING-ONLY ACCESS',
    description:
      'Connectors request strictly reporting permissions. Ad spend, budgets, bids, creatives, and campaign status can never be altered by UNO Data.',
  },
  vault: {
    step: '02',
    title: 'Encrypted Credential Vault',
    subtitle: 'Zero-Plaintext Secret Boundary',
    protocol: 'Authenticated Encryption at Rest · Hashed Access Keys',
    guarantee: 'Encrypted at rest · Never logged in plaintext',
    revocation: 'Immediate token wipe on disconnect',
    guardrail: 'ACCESS KEY LOOKUP → ONE-WAY HASH MATCH ONLY',
    description:
      'Every platform token and API credential is encrypted before storage, while workspace access keys are stored exclusively as irreversible hashes.',
  },
  isolation: {
    step: '03',
    title: 'Client-Isolated Warehouse Partitions',
    subtitle: 'UNO Data Cloud Normalized Schema',
    protocol: 'Strict Account & Client Scope Filtering',
    guarantee: 'Zero cross-client leakage · Zero data resale',
    revocation: 'Full dataset purge on account removal',
    guardrail: 'CROSS-CLIENT QUERY ATTEMPT → ISOLATED BY WORKSPACE SCOPE',
    description:
      'Every synced metric row, commerce order, and breakdown record is bound to its authorized client scope. Datasets are never pooled across clients, sold, or exposed to third-party data brokers.',
  },
  delivery: {
    step: '04',
    title: 'Email-Verified Client Delivery',
    subtitle: 'AI Dashboards, Share Links & 16:9 PDFs',
    protocol: 'Signed Portal Links + Verified Recipient Allowlist',
    guarantee: 'Client-scoped read-only presentation views',
    revocation: '1-click share link rotation & revocation',
    guardrail: 'UNVERIFIED EMAIL ACCESS → BLOCKED AT PORTAL GATE',
    description:
      'Shared AI Dashboards enforce email-verified recipient allowlists and scoped read-only queries so executives inspect only their own live performance data.',
  },
};

const BRAND_THEMES: Record<
  BrandThemeKey,
  {
    client: string;
    domain: string;
    monogram: string;
    headerBg: string;
    accent: string;
    secondary: string;
    surfaceTint: string;
  }
> = {
  meridian: {
    client: 'Meridian Outdoor Co.',
    domain: 'meridianoutdoor.com',
    monogram: 'MO',
    headerBg: '#153A32',
    accent: '#D98A2B',
    secondary: '#1F6B5C',
    surfaceTint: '#F4F8F6',
  },
  apex: {
    client: 'Apex Health Partners',
    domain: 'apexhealthpartners.org',
    monogram: 'AH',
    headerBg: '#132440',
    accent: '#FA6F61',
    secondary: '#2B5EA7',
    surfaceTint: '#F4F6FA',
  },
  nova: {
    client: 'NovaCloud Systems',
    domain: 'novacloud.io',
    monogram: 'NC',
    headerBg: '#1C1917',
    accent: '#10B981',
    secondary: '#0F766E',
    surfaceTint: '#F5F7F6',
  },
};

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

const AI_REPORT_BLUEPRINTS: Record<
  ReportTemplateKey,
  {
    name: string;
    badge: string;
    prompt: string;
    deckTitle: string;
    deckSubtitle: string;
    kpis: Array<[string, string, string]>;
    rowsHead: [string, string, string, string];
    rows: Array<{
      title: string;
      meta: string;
      col2: string;
      col3: string;
      badge: string;
      outbound?: boolean;
      thumbColor?: string;
    }>;
    narrative: string;
  }
> = {
  executive: {
    name: 'Executive QBR Board Deck',
    badge: 'Paid Media · Commerce · MER',
    prompt:
      'Build an executive QBR comparing daily paid spend across Google, Meta, and StackAdapt against verified Shopify revenue with MER pacing.',
    deckTitle: 'Executive Growth & Blended MER Review',
    deckSubtitle: 'Live warehouse sync · Last 30 days · 7 connected channels',
    kpis: [
      ['Verified Revenue', '$1,914,600', '+16.2%'],
      ['Blended MER', '4.57x', '+0.34x'],
      ['New Customer CAC', '$38.40', '-6.1%'],
      ['Media Spend', '$418,920', '98.4% paced'],
    ],
    rowsHead: ['Channel', 'Media Spend', 'Verified Rev', 'Efficiency'],
    rows: [
      { title: 'Google Ads (Search + PMax)', meta: '48 active campaigns', col2: '$148,400', col3: '$715,288', badge: '4.82x MER' },
      { title: 'Meta Ads (ASC + Retargeting)', meta: '31 active ad sets', col2: '$132,100', col3: '$560,104', badge: '4.24x MER' },
      { title: 'StackAdapt Programmatic', meta: 'Upper + mid funnel', col2: '$64,820', col3: '$252,150', badge: '3.89x MER' },
      { title: 'Apple Ads (App Store)', meta: 'Exact & brand terms', col2: '$41,200', col3: '$210,120', badge: '5.10x MER' },
    ],
    narrative:
      'Blended MER rose 0.34x month-over-month after shifting 14% of fatigued social spend into high-intent Search and StackAdapt retargeting.',
  },
  social: {
    name: 'Social, Video & Post Telemetry',
    badge: 'YouTube · Shorts · Reels · Geo',
    prompt:
      'Create a creator & social report ranking top YouTube videos, Shorts, and Instagram Reels with clickable outbound post links and engagement rates.',
    deckTitle: 'Cross-Platform Video & Post Performance',
    deckSubtitle: 'Individual post telemetry · Direct outbound links · US geo breakdown',
    kpis: [
      ['Total Video Views', '1.84M', '+29.4%'],
      ['Avg. Engagement', '6.84%', '+1.4 pts'],
      ['Top Short Views', '94,200', '5.4% ER'],
      ['Outbound Clicks', '18,420', '+22.1%'],
    ],
    rowsHead: ['Post / Video Asset', 'Format', 'Views', 'Engagement'],
    rows: [
      { title: 'Weekly Highlight Breakdown #shorts', meta: 'Click to open native post', col2: 'YouTube Short', col3: '94,200', badge: '5.4% ER', outbound: true, thumbColor: '#DC2626' },
      { title: 'Behind the Scenes Studio Tour Reel', meta: 'Click to open native post', col2: 'Instagram Reel', col3: '28,400', badge: '8.7% ER', outbound: true, thumbColor: '#DB2777' },
      { title: 'Full Q4 Strategy Live Deep Dive', meta: 'Click to open native post', col2: 'YouTube Video', col3: '48,900', badge: '6.5% ER', outbound: true, thumbColor: '#B91C1C' },
      { title: 'Paid vs Organic Attribution Carousel', meta: 'Click to open native post', col2: 'LinkedIn Post', col3: '19,640', badge: '6.2% ER', outbound: true, thumbColor: '#0A66C2' },
    ],
    narrative:
      'Short-form vertical clips drove 62% of net-new subscriber discovery, led by California (18.6%), Texas (12.4%), and Florida (9.8%).',
  },
  search: {
    name: 'Search, SEO & Local Growth',
    badge: 'GA4 · Search Console · GBP',
    prompt:
      'Combine Google Search Console non-brand query wins with GA4 engaged sessions and Google Business Profile call clicks by market.',
    deckTitle: 'Organic Search, SEO & Local Maps Impact',
    deckSubtitle: 'Query-level rankings · Landing page conversions · Local Maps actions',
    kpis: [
      ['Organic Clicks', '142,840', '+21.5%'],
      ['Avg. Position', '4.2', '+1.6 ranks'],
      ['GA4 Engaged Sessions', '218,900', '+14.8%'],
      ['Local Call Clicks', '3,910', '+18.2%'],
    ],
    rowsHead: ['Top Search Query', 'Impressions', 'Clicks', 'Avg. Pos'],
    rows: [
      { title: 'enterprise sports medicine clinic near me', meta: 'High-intent local', col2: '68,400', col3: '11,240', badge: '#1.8' },
      { title: 'same day orthopedic evaluation', meta: 'Commercial query', col2: '44,120', col3: '6,890', badge: '#2.4' },
      { title: 'physical therapy recovery timeline', meta: 'Mid-funnel guide', col2: '91,300', col3: '8,410', badge: '#3.1' },
      { title: 'multi-location clinic booking', meta: 'Branded + local', col2: '29,800', col3: '5,120', badge: '#1.4' },
    ],
    narrative:
      'Non-brand local queries climbed 1.6 positions after technical landing-page updates, lifting verified Google Business Profile call actions by 18.2%.',
  },
  fatigue: {
    name: 'Creative Fatigue & DSP Radar',
    badge: 'Meta · TikTok · StackAdapt',
    prompt:
      'Flag every paid creative whose 14-day CTR dropped more than 20% or frequency exceeded 4.0 across Meta, TikTok, and StackAdapt CTV.',
    deckTitle: 'Creative Health & Frequency Diagnostics',
    deckSubtitle: 'Automated 14-day decay monitoring · Media buyer rotation queue',
    kpis: [
      ['Active Creatives', '64', '3 platforms'],
      ['Fatigued Alerts', '4', 'Rotate now'],
      ['Scaling Winners', '19', '+14.6% CTR'],
      ['Protected Spend', '$42,800', 'Reallocated'],
    ],
    rowsHead: ['Creative Asset', 'Channel', 'Freq / 14d CTR', 'Action'],
    rows: [
      { title: 'Spring_Offer_UGC_04 (9:16)', meta: '$18,400 spend · 14d decay', col2: 'Meta Ads', col3: '4.9x · -34.2%', badge: 'ROTATE' },
      { title: 'CTV_Brand_Spot_30s_v2', meta: '$11,200 spend · rising freq', col2: 'StackAdapt', col3: '4.1x · -21.0%', badge: 'WATCH' },
      { title: 'Founder_Hook_Demo_15s', meta: '$14,600 spend · strong hold', col2: 'TikTok Ads', col3: '1.8x · +12.4%', badge: 'SCALE' },
      { title: 'Comparison_Carousel_Q4', meta: '$9,850 spend · steady CPA', col2: 'Meta Ads', col3: '2.1x · +6.8%', badge: 'HEALTHY' },
    ],
    narrative:
      'Rotating the 4 flagged high-frequency hooks into fresh creator cutdowns preserves an estimated $42,800 in monthly acquisition efficiency.',
  },
};

export const PublicSite: React.FC<PublicSiteProps> = ({
  googleAuthEnabled,
  legacyAdminEnabled,
  initialAuthError,
  defaultToLogin,
  onAuthenticated,
}) => {
  const [page, setPage] = useState<PublicPageId>(() =>
    resolvePublicPageFromPath(defaultToLogin ? defaultToLogin(window.location.pathname) : false)
  );
  const [inviteToken, setInviteToken] = useState<string | null>(resolveInviteTokenFromPath);
  const [actionToken, setActionToken] = useState<string | null>(resolveActionTokenFromQuery);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [heroView, setHeroView] = useState<HeroViewId>('overview');
  const [activeChapter, setActiveChapter] = useState<ChapterId>('decks');
  const [industry, setIndustry] = useState<IndustryScenarioId>('ecommerce');
  const [reportTab, setReportTab] = useState<ReportTemplateKey>('executive');
  const [brandTheme, setBrandTheme] = useState<BrandThemeKey>('meridian');
  const [securityStage, setSecurityStage] = useState<SecurityStageId>('vault');
  const [connSearch, setConnSearch] = useState('');
  const [connCategory, setConnCategory] = useState<'all' | ConnectorCategory>('all');
  const [selectedConnectorId, setSelectedConnectorId] = useState<ConnectorId>('google_ads');
  const [lookerConnectUrl, setLookerConnectUrl] = useState<string | null>(null);
  const [waitlistEmail, setWaitlistEmail] = useState('');
  const [waitlistName, setWaitlistName] = useState('');
  const [waitlistCompany, setWaitlistCompany] = useState('');
  const [waitlistUseCase, setWaitlistUseCase] = useState('Looker Studio Reporting');
  const [waitlistNotes, setWaitlistNotes] = useState('');
  const [waitlistBusy, setWaitlistBusy] = useState(false);
  const [waitlistError, setWaitlistError] = useState<string | null>(null);
  const [waitlistSuccess, setWaitlistSuccess] = useState<{ message: string; alreadyRegistered: boolean } | null>(null);

  const navigate = (next: PublicPageId, customPath?: string) => {
    setPage(next);
    setMobileMenuOpen(false);
    const target = customPath || PUBLIC_PATHS[next];
    if (window.location.pathname + window.location.search !== target) {
      window.history.pushState({ publicPage: next }, '', target);
    }
    setInviteToken(resolveInviteTokenFromPath());
    setActionToken(resolveActionTokenFromQuery());
    if (next === 'waitlist') {
      setWaitlistError(null);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleWaitlistSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setWaitlistError(null);
    const trimmedEmail = waitlistEmail.trim();
    if (!trimmedEmail) {
      setWaitlistError('Please enter your work email address.');
      return;
    }
    const sourceParam = new URLSearchParams(window.location.search).get('source')?.trim() || 'web';
    setWaitlistBusy(true);
    try {
      const res = await api.submitWaitlist({
        email: trimmedEmail,
        name: waitlistName.trim() || undefined,
        company: waitlistCompany.trim() || undefined,
        useCase: waitlistUseCase.trim() || undefined,
        source: sourceParam,
        notes: waitlistNotes.trim() || undefined,
      });
      setWaitlistSuccess({ message: res.message, alreadyRegistered: res.alreadyRegistered });
    } catch (err) {
      setWaitlistError(err instanceof Error ? err.message : 'Unable to submit your request right now.');
    } finally {
      setWaitlistBusy(false);
    }
  };

  useEffect(() => {
    if (page !== 'looker_studio') return;
    let active = true;
    void fetch('/api/public/looker-studio')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { connectUrl?: string | null } | null) => {
        if (active && d && typeof d.connectUrl === 'string') setLookerConnectUrl(d.connectUrl);
      })
      .catch(() => {});
    if (window.location.hash) {
      const target = document.getElementById(window.location.hash.slice(1));
      if (target) setTimeout(() => target.scrollIntoView({ behavior: 'smooth' }), 60);
    }
    return () => {
      active = false;
    };
  }, [page]);

  useEffect(() => {
    const onPop = () => {
      setPage(resolvePublicPageFromPath(defaultToLogin ? defaultToLogin(window.location.pathname) : false));
      setInviteToken(resolveInviteTokenFromPath());
      setActionToken(resolveActionTokenFromQuery());
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [defaultToLogin]);

  const filteredConnectors = useMemo(() => {
    const q = connSearch.trim().toLowerCase();
    return ALL_CONNECTOR_LIST.filter((c) => {
      const catMatch = connCategory === 'all' || c.category === connCategory;
      const textMatch =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q) ||
        (c.comingSoon && 'coming soon'.includes(q));
      return catMatch && textMatch;
    });
  }, [connSearch, connCategory]);

  const selectedConnector = useMemo(() => {
    return (
      filteredConnectors.find((c) => c.id === selectedConnectorId) ||
      filteredConnectors[0] ||
      ALL_CONNECTOR_LIST[0]
    );
  }, [filteredConnectors, selectedConnectorId]);

  const categoryCounts = useMemo(
    () => ({
      all: ALL_CONNECTOR_LIST.length,
      paid_media: ALL_CONNECTOR_LIST.filter((c) => c.category === 'paid_media').length,
      analytics: ALL_CONNECTOR_LIST.filter((c) => c.category === 'analytics').length,
      commerce: ALL_CONNECTOR_LIST.filter((c) => c.category === 'commerce').length,
      crm: ALL_CONNECTOR_LIST.filter((c) => c.category === 'crm').length,
    }),
    []
  );

  const navItems: Array<{ id: PublicPageId; label: string }> = [
    { id: 'platform', label: 'Platform' },
    { id: 'connectors', label: 'Connectors' },
    { id: 'reporting', label: 'AI Dashboards' },
    { id: 'attribution', label: 'Attribution' },
    { id: 'security', label: 'Security' },
  ];

  const scenario = INDUSTRY_SCENARIOS[industry];
  const activeReport = AI_REPORT_BLUEPRINTS[reportTab];
  const activeBrand = BRAND_THEMES[brandTheme];
  const activeSecurity = SECURITY_STAGES[securityStage];

  return (
    <div className="ps-root">
      {/* HIGH-END 3-ZONE FROSTED ARCHITECTURAL LIGHT HEADER */}
      <a href="#main-content" className="skip-link">Skip to main content</a>
      <header className="ps-header">
        <div className="ps-container ps-header-inner">
          <div className="ps-header-left">
            <a
              href="/"
              className="ps-logo-anchor"
              aria-label="UNO Data | All Your Data, Safely In One Place"
              onClick={(e) => {
                if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                  e.preventDefault();
                  navigate('home');
                }
              }}
            >
              <img
                src="/uno-data-logo-light.png"
                alt="UNO Data | All Your Data, Safely In One Place"
                className="ps-header-logo"
              />
            </a>
          </div>

          <nav className="ps-nav" aria-label="Primary navigation">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`ps-nav-item ${page === item.id ? 'active' : ''}`}
                aria-current={page === item.id ? 'page' : undefined}
                onClick={() => navigate(item.id)}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="ps-header-right">
            <button
              type="button"
              className="ps-btn-header-ghost"
              onClick={() => navigate('login')}
            >
              Sign In
            </button>
            <div className="ps-invite-only-wrap" title="UNO Data is currently invite-only. Join the waitlist to request access.">
              <span className="ps-invite-only-pill">Invite Only</span>
              <button
                type="button"
                className="ps-btn-header-cta"
                onClick={() => navigate('waitlist')}
              >
                Join Waitlist
              </button>
            </div>
            <button
              type="button"
              className="ps-mobile-btn"
              aria-label="Toggle menu"
              aria-expanded={mobileMenuOpen}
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
              <button type="button" className="ps-mobile-cta" onClick={() => navigate('waitlist')}>
                Join Waitlist
              </button>
              <button type="button" onClick={() => navigate('login')}>
                Sign In
              </button>
            </div>
          </div>
        )}
      </header>

      {/* =================================================================== */}
      {/* PAGE 1: HOME                                                        */}
      {/* =================================================================== */}
      {page === 'home' && (
        <main id="main-content" tabIndex={-1}>
          {/* EDITORIAL DARK ESPRESSO SPLIT HERO + LAYERED LIVE WORKSPACE */}
          <section className="ps-hero">
            <div className="ps-container ps-hero-split">
              <div className="ps-hero-copy">
                <div className="ps-kicker light ps-kicker-after">
                  <span>INVITE-ONLY MARKETING INTELLIGENCE</span>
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
                  <span>Invite-Only Access</span>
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
                        ['content', 'Content'],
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
                        <line x1="34" y1="20" x2="452" y2="20" stroke="#1C161314" strokeDasharray="2 3" />
                        <line x1="34" y1="62" x2="452" y2="62" stroke="#1C161314" strokeDasharray="2 3" />
                        <line x1="34" y1="104" x2="452" y2="104" stroke="#1C16131F" />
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
                        <span className="ps-attr-gap mono" style={{ background: '#1F6B5C1F', color: '#1F6B5C' }}>LIVE SYNC</span>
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
                <div className="ps-metric-num">{CONNECTOR_LIST.length}</div>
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
                <div className="ps-metric-num">Invite Only</div>
                <div className="ps-metric-lbl">Private multi-client workspaces &amp; scoped client portals</div>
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
                      <strong>{CONNECTOR_LIST.length}-Source Data Pipelines</strong>
                      <p>Direct API ingestion across search, social, DSPs, organic video, commerce, and CRM in one normalized schema.</p>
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
                        <span>Google Ads + Meta + StackAdapt + Shopify</span>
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
                  <p>Paid search, social, Apple Ads, StackAdapt, AdRoll, YouTube, GA4, Shopify, Stripe, HubSpot, Salesforce, and more (Amazon Ads &amp; DSP coming soon).</p>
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
                  <h3>Enterprise-grade privacy</h3>
                  <p>Encrypted credential storage, hashed workspace keys, strict client isolation, and zero third-party data resale.</p>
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
        <main id="main-content" tabIndex={-1}>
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
                  <p>{CONNECTOR_LIST.length} native OAuth 2.0, ES256 JWT, and API connectors sync daily metrics, deep breakdowns, and commerce orders on automated schedules.</p>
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
                  <span>{CONNECTOR_LIST.length} native sources · Auto token refresh · Historical backfills · Geo, Device, Placement, Age/Gender, Search Terms &amp; Post/Video breakdowns</span>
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
      {/* PAGE 3: INTERACTIVE CONNECTOR DIRECTORY + LIVE INSPECTOR            */}
      {/* =================================================================== */}
      {page === 'connectors' && (
        <main id="main-content" tabIndex={-1}>
          <section className="ps-subhero">
            <div className="ps-container ps-conn-top">
              <div>
                <div className="ps-kicker light"><i /><span>INTEGRATION DIRECTORY</span></div>
                <h1 className="ps-h1-sub"><em>{CONNECTOR_LIST.length} native connectors,</em> built in-house.</h1>
                <p className="ps-hero-sub">
                  Select any platform below to inspect authentication methods, granular breakdown dimensions, and default sync windows.
                  {COMING_SOON_CONNECTOR_LIST.length > 0 && (
                    <> {COMING_SOON_CONNECTOR_LIST.map((c) => c.name).join(' & ')} {COMING_SOON_CONNECTOR_LIST.length === 1 ? 'is' : 'are'} coming soon.</>
                  )}
                </p>
              </div>
              <div className="ps-search-input">
                <Search size={15} />
                <input
                  type="text"
                  value={connSearch}
                  onChange={(e) => setConnSearch(e.target.value)}
                  placeholder="Filter connectors (e.g. StackAdapt, GA4)..."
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
                    const authLabel = c.comingSoon
                      ? 'COMING SOON'
                      : c.id === 'apple_ads'
                        ? 'ES256 JWT'
                        : c.supportsOAuth
                          ? 'OAuth 2.0'
                          : 'API Key';
                    const active = selectedConnector?.id === c.id;
                    const catLabel = c.category === 'crm' ? 'CRM' : c.category.replace('_', ' ');
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className={`ps-conn-row ${active ? 'active' : ''}`}
                        onClick={() => setSelectedConnectorId(c.id)}
                      >
                        <div className="ps-conn-row-l">
                          <span className="ps-conn-icon-box">
                            <PlatformIcon connectorId={c.id} size={22} />
                          </span>
                          <div className="ps-conn-row-txt">
                            <strong>{c.name}</strong>
                            <span>{catLabel}</span>
                          </div>
                        </div>
                        <span className={`mono ps-conn-auth ${c.comingSoon ? 'coming-soon' : ''}`}>{authLabel}</span>
                      </button>
                    );
                  })}
                  {filteredConnectors.length % 2 === 1 && (
                    <div className="ps-conn-row ps-conn-filler" aria-hidden="true">
                      <div className="ps-conn-row-l">
                        <span className="ps-conn-icon-box mono" style={{ fontSize: 12, fontWeight: 700, color: '#1F6B5C' }}>
                          {CONNECTOR_LIST.length}
                        </span>
                        <div className="ps-conn-row-txt">
                          <strong>Unified Coverage</strong>
                          <span>All {CONNECTOR_LIST.length} live native sources in one place</span>
                        </div>
                      </div>
                      <span className="mono ps-conn-auth">NATIVE</span>
                    </div>
                  )}
                </div>

                {selectedConnector && (
                  <aside className="ps-conn-inspector">
                    <div className="ps-ci-head">
                      <span className="ps-ci-icon-box">
                        <PlatformIcon connectorId={selectedConnector.id} size={32} />
                      </span>
                      <div>
                        <span className="mono ps-ci-cat">
                          {selectedConnector.category === 'crm'
                            ? 'CRM'
                            : selectedConnector.category.replace('_', ' ')}
                          {selectedConnector.comingSoon && (
                            <span className="mono ps-ci-soon-pill">COMING SOON</span>
                          )}
                        </span>
                        <h2>{selectedConnector.name}</h2>
                      </div>
                    </div>
                    <p className="ps-ci-desc">{selectedConnector.description}</p>

                    <div className="ps-ci-specs">
                      <div className="ps-ci-spec">
                        <span className="mono">STATUS</span>
                        <strong>
                          {selectedConnector.comingSoon
                            ? 'Coming soon — not yet available in workspaces'
                            : 'Live & available in all workspaces'}
                        </strong>
                      </div>
                      <div className="ps-ci-spec">
                        <span className="mono">AUTHENTICATION</span>
                        <strong>
                          {selectedConnector.id === 'apple_ads'
                            ? 'Signed JWT Auto-Auth'
                            : selectedConnector.supportsOAuth
                              ? 'One-Click OAuth + Manual Token'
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
                        <strong>Reporting-only access · Client-isolated storage</strong>
                      </div>
                    </div>

                    {selectedConnector.comingSoon ? (
                      <button
                        type="button"
                        className="ps-btn-ink"
                        style={{ width: '100%', justifyContent: 'center', opacity: 0.58, cursor: 'not-allowed' }}
                        disabled
                      >
                        {selectedConnector.name} — Coming Soon
                      </button>
                    ) : (
                      <button type="button" className="ps-btn-ink" style={{ width: '100%', justifyContent: 'center' }} onClick={() => navigate('login')}>
                        Connect {selectedConnector.name} in Workspace <ArrowRight size={14} />
                      </button>
                    )}
                  </aside>
                )}
              </div>
            </div>
          </section>
        </main>
      )}

      {/* =================================================================== */}
      {/* PAGE 4: AI DASHBOARDS & LIVE CLIENT REPORTING                       */}
      {/* =================================================================== */}
      {page === 'reporting' && (
        <main id="main-content" tabIndex={-1}>
          <section className="ps-subhero">
            <div className="ps-container">
              <div className="ps-kicker light"><i /><span>AI DASHBOARDS</span></div>
              <h1 className="ps-h1-sub">Turn live marketing data into client-ready executive decks in <em>seconds, not days.</em></h1>
              <p className="ps-hero-sub">
                Design unlimited custom-built live UNO Data reports powered by your connected data and AI model. Stop spending hours screenshotting ad accounts into static slides: describe the report you want, auto-match any client's website brand, and present live on every call.
              </p>
              <div className="ps-subhero-stats mono">
                <span>Under 2 min avg. report build</span>
                <i />
                <span>100% live warehouse queries</span>
                <i />
                <span>Auto brand &amp; logo matching</span>
                <i />
                <span>16:9 PDF &amp; gated share links</span>
              </div>
            </div>
          </section>

          {/* 6 CORE BENEFITS OF AI DASHBOARDS */}
          <section className="ps-section-white">
            <div className="ps-container">
              <div className="ps-section-head">
                <div>
                  <div className="ps-kicker dark"><i /><span>WHY TEAMS LOVE AI DASHBOARDS</span></div>
                  <h2 className="ps-h2">Built to eliminate monthly reporting busywork.</h2>
                </div>
                <p className="ps-section-intro">
                  Every AI Dashboard connects directly to your normalized {CONNECTOR_LIST.length}-source warehouse, so numbers stay accurate and interactive from kickoff to QBR.
                </p>
              </div>

              <div className="ps-benefits-grid">
                <div className="ps-benefit-cell">
                  <span className="mono ps-hc-idx">01 / PROMPT TO LIVE DECK</span>
                  <h3>Create any view in plain English</h3>
                  <p>Ask for an executive MER overview, paid vs. organic breakdown, or campaign deep dive, or start from built-in Quick-Start Templates. No drag-and-drop widget fatigue.</p>
                </div>
                <div className="ps-benefit-cell">
                  <span className="mono ps-hc-idx">02 / AUTOMATIC BRAND MATCHING</span>
                  <h3>Styled to every client automatically</h3>
                  <p>Paste a client website URL and UNO Data extracts their real color palette and logo onto the report header and charts with zero manual hex-code setup.</p>
                </div>
                <div className="ps-benefit-cell">
                  <span className="mono ps-hc-idx">03 / LIVE CLIENT MEETINGS</span>
                  <h3>Interactive on every QBR screen-share</h3>
                  <p>Present full-width live charts with real-time date pickers and channel filters so you answer executive follow-up questions live instead of pulling data after the call.</p>
                </div>
                <div className="ps-benefit-cell">
                  <span className="mono ps-hc-idx">04 / INLINE CANVAS EDITING</span>
                  <h3>Click directly to edit any takeaway</h3>
                  <p>Tighten a headline, adjust an executive summary, or add strategic commentary right on the dashboard before your meeting without re-running the AI prompt.</p>
                </div>
                <div className="ps-benefit-cell">
                  <span className="mono ps-hc-idx">05 / POST &amp; VIDEO TELEMETRY</span>
                  <h3>Thumbnails &amp; outbound post links</h3>
                  <p>Rank individual YouTube videos, Shorts, Instagram Reels, and social posts with views, engagement velocity, US state geo data, and clickable links to each live post.</p>
                </div>
                <div className="ps-benefit-cell">
                  <span className="mono ps-hc-idx">06 / SECURE DELIVERY</span>
                  <h3>Email-gated links &amp; 16:9 PDF export</h3>
                  <p>Share live dashboards restricted strictly to verified client email addresses with instant revocation, or download clean 16:9 widescreen and portrait PDFs in one click.</p>
                </div>
              </div>
            </div>
          </section>

          {/* COMPACT INTERACTIVE LIVE PREVIEW */}
          <section className="ps-section-stone">
            <div className="ps-container">
              <div className="ps-section-head">
                <div>
                  <div className="ps-kicker dark"><i /><span>LIVE BRAND &amp; PROMPT PREVIEW</span></div>
                  <h2 className="ps-h2">See automatic brand matching in action.</h2>
                </div>
                <p className="ps-section-intro">
                  Click any client website on the left to watch the live report re-skin its header, accent palette, and tables immediately.
                </p>
              </div>

              <div className="ps-ai-studio">
                <div className="ps-ai-rail">
                  <div className="ps-ai-rail-block">
                    <div className="ps-ai-rail-head mono">
                      <Palette size={13} />
                      <span>CLIENT BRAND EXTRACTOR</span>
                    </div>
                    <div className="ps-brand-switcher">
                      {(Object.keys(BRAND_THEMES) as BrandThemeKey[]).map((key) => {
                        const b = BRAND_THEMES[key];
                        return (
                          <button
                            key={key}
                            type="button"
                            className={`ps-brand-pill ${brandTheme === key ? 'active' : ''}`}
                            onClick={() => setBrandTheme(key)}
                          >
                            <span className="ps-brand-swatch" style={{ background: b.headerBg }}>
                              <i style={{ background: b.accent }} />
                            </span>
                            <span className="ps-brand-txt">
                              <strong>{b.client}</strong>
                              <em className="mono">{b.domain}</em>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="ps-ai-rail-block">
                    <div className="ps-ai-rail-head mono">
                      <Sparkles size={13} />
                      <span>QUICK-START AI PROMPTS</span>
                    </div>
                    <div className="ps-prompt-list">
                      {(Object.keys(AI_REPORT_BLUEPRINTS) as ReportTemplateKey[]).map((key) => {
                        const r = AI_REPORT_BLUEPRINTS[key];
                        return (
                          <button
                            key={key}
                            type="button"
                            className={`ps-prompt-btn ${reportTab === key ? 'active' : ''}`}
                            onClick={() => setReportTab(key)}
                          >
                            <strong>{r.name}</strong>
                            <span className="mono">{r.badge}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="ps-ai-rail-foot mono">
                    <span>POWERED BY YOUR CONNECTED DATA &amp; AI MODEL</span>
                  </div>
                </div>

                <div className="ps-ai-canvas-shell">
                  <div className="ps-ai-prompt-bar">
                    <span className="ps-ai-prompt-tag mono">
                      <Sparkles size={12} /> PROMPT
                    </span>
                    <p>&ldquo;{activeReport.prompt}&rdquo;</p>
                  </div>

                  <div className="ps-ai-deck" style={{ background: activeBrand.surfaceTint }}>
                    <div className="ps-ai-deck-header" style={{ background: activeBrand.headerBg }}>
                      <div className="ps-ai-deck-brand">
                        <span className="ps-ai-monogram mono" style={{ background: activeBrand.accent }}>
                          {activeBrand.monogram}
                        </span>
                        <div>
                          <div className="ps-ai-deck-client mono">{activeBrand.client} · {activeBrand.domain}</div>
                          <h3>{activeReport.deckTitle}</h3>
                        </div>
                      </div>
                      <div className="ps-ai-deck-actions mono">
                        <span className="ps-ai-chip"><Edit3 size={11} /> Inline Edit</span>
                        <span className="ps-ai-chip"><Share2 size={11} /> Share Link</span>
                        <span className="ps-ai-chip"><FileText size={11} /> 16:9 PDF</span>
                      </div>
                    </div>

                    <div className="ps-ai-deck-body">
                      <div className="ps-ai-deck-meta">
                        <span>{activeReport.deckSubtitle}</span>
                        <span className="mono" style={{ color: activeBrand.secondary }}>● LIVE WAREHOUSE QUERY</span>
                      </div>

                      <div className="ps-ai-kpi-row">
                        {activeReport.kpis.map(([lbl, val, delta]) => (
                          <div key={lbl} className="ps-ai-kpi-card">
                            <span className="ps-ai-kpi-lbl">{lbl}</span>
                            <strong className="mono">{val}</strong>
                            <em className="mono" style={{ color: activeBrand.secondary }}>{delta}</em>
                          </div>
                        ))}
                      </div>

                      <div className="ps-ai-narrative" style={{ borderLeftColor: activeBrand.accent }}>
                        <div className="ps-ai-narr-head mono">
                          <span>EXECUTIVE SUMMARY · CLICK TO EDIT INLINE</span>
                          <Edit3 size={12} />
                        </div>
                        <p>{activeReport.narrative}</p>
                      </div>

                      <div className="ps-ai-table">
                        <div className="ps-ai-thead mono">
                          <span>{activeReport.rowsHead[0]}</span>
                          <span>{activeReport.rowsHead[1]}</span>
                          <span>{activeReport.rowsHead[2]}</span>
                          <span>{activeReport.rowsHead[3]}</span>
                        </div>
                        {activeReport.rows.map((row) => (
                          <div key={row.title} className="ps-ai-trow">
                            <div className="ps-ai-tcell-main">
                              {row.thumbColor && (
                                <span className="ps-ai-thumb" style={{ background: row.thumbColor }}>
                                  &#9654;
                                </span>
                              )}
                              <div>
                                <strong>
                                  {row.title}
                                  {row.outbound && <ExternalLink size={11} style={{ marginLeft: 5, opacity: 0.65 }} />}
                                </strong>
                                <span>{row.meta}</span>
                              </div>
                            </div>
                            <span className="mono">{row.col2}</span>
                            <span className="mono">{row.col3}</span>
                            <span
                              className="mono ps-ai-row-badge"
                              style={{ color: activeBrand.headerBg, background: `${activeBrand.accent}22` }}
                            >
                              {row.badge}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* BEFORE VS AFTER COMPARISON */}
          <section className="ps-section-white">
            <div className="ps-container">
              <div className="ps-kicker dark"><i /><span>THE DIFFERENCE</span></div>
              <h2 className="ps-h2">Static slide screenshots vs. live AI Dashboards.</h2>
              <div className="ps-spec-table">
                <div className="ps-st-row head mono">
                  <span>WORKFLOW</span><span>STATIC DECKS &amp; LEGACY BI</span><span>UNO DATA AI DASHBOARDS</span>
                </div>
                <div className="ps-st-row">
                  <strong>Monthly prep time</strong>
                  <span>8+ hours per client exporting CSVs and pasting charts into slides</span>
                  <span>Under 2 minutes via plain-English prompt or quick-start template</span>
                </div>
                <div className="ps-st-row">
                  <strong>Client brand matching</strong>
                  <span>Generic templates or manual hex-code formatting on every deck</span>
                  <span>Automatic website color system and logo extraction per client</span>
                </div>
                <div className="ps-st-row">
                  <strong>Live client QBR calls</strong>
                  <span>Static snapshots that stall when clients ask for a different date window</span>
                  <span>Interactive full-width canvas with live filters and inline narrative edits</span>
                </div>
                <div className="ps-st-row">
                  <strong>Post &amp; video reporting</strong>
                  <span>Channel totals only with no creative previews or post links</span>
                  <span>Ranked Videos, Shorts &amp; Reels with thumbnails and clickable outbound URLs</span>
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
        <main id="main-content" tabIndex={-1}>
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
        <main id="main-content" tabIndex={-1}>
          <section className="ps-subhero">
            <div className="ps-container">
              <div className="ps-kicker light"><i /><span>TRUST &amp; GOVERNANCE</span></div>
              <h1 className="ps-h1-sub">Hardened security for <em>every authorized workspace.</em></h1>
              <p className="ps-hero-sub">
                UNO Data accesses exclusively the reporting accounts authorized by workspace administrators, encrypts every credential at rest, and never alters live campaigns or resells client data.
              </p>
            </div>
          </section>

          {/* INTERACTIVE SECURITY ARCHITECTURE VISUALIZATION */}
          <section className="ps-section-stone">
            <div className="ps-container">
              <div className="ps-section-head">
                <div>
                  <div className="ps-kicker dark"><i /><span>DATA SECURITY ARCHITECTURE</span></div>
                  <h2 className="ps-h2">How every token and metric moves safely through UNO Data.</h2>
                </div>
                <p className="ps-section-intro">
                  Click any boundary in the live architecture diagram below to inspect encryption standards, read-only guardrails, and client isolation controls.
                </p>
              </div>

              <div className="ps-sec-viz">
                <div className="ps-sec-viz-bar">
                  <div className="ps-sec-tabs" role="tablist">
                    {(
                      [
                        ['ingest', '01 · Reporting Ingest'],
                        ['vault', '02 · Encrypted Vault'],
                        ['isolation', '03 · Client Isolation'],
                        ['delivery', '04 · Gated Delivery'],
                      ] as Array<[SecurityStageId, string]>
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        className={`ps-sec-tab ${securityStage === id ? 'active' : ''}`}
                        onClick={() => setSecurityStage(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <span className="ps-sec-status mono">
                    <i /> VERIFIED TLS · MFA &amp; AUDIT LOGGED
                  </span>
                </div>

                {/* ARCHITECTURAL VECTOR FLOW DIAGRAM */}
                <div className="ps-sec-svg-wrap">
                  <svg
                    viewBox="0 0 1120 310"
                    className="ps-sec-svg"
                    role="img"
                    aria-label="UNO Data 4-layer security architecture diagram"
                  >
                    <defs>
                      <linearGradient id="secFlowTeal" x1="0" y1="0" x2="1" y2="0">
                        <stop offset="0%" stopColor="#4FD8B8" stopOpacity="0.35" />
                        <stop offset="50%" stopColor="#4FD8B8" stopOpacity="0.95" />
                        <stop offset="100%" stopColor="#4FD8B8" stopOpacity="0.35" />
                      </linearGradient>
                      <linearGradient id="secVaultGlow" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#FA6F61" stopOpacity="0.18" />
                        <stop offset="100%" stopColor="#4FD8B8" stopOpacity="0.06" />
                      </linearGradient>
                    </defs>

                    {/* Subtle Architectural Blueprint Frame */}
                    <rect x="16" y="16" width="1088" height="278" rx="14" fill="#14100E" stroke="#FFFCF814" />
                    <line x1="286" y1="16" x2="286" y2="294" stroke="#FFFCF80D" strokeDasharray="3 5" />
                    <line x1="560" y1="16" x2="560" y2="294" stroke="#FFFCF80D" strokeDasharray="3 5" />
                    <line x1="834" y1="16" x2="834" y2="294" stroke="#FFFCF80D" strokeDasharray="3 5" />

                    {/* Encrypted Conduit Lines Between Nodes */}
                    <line x1="256" y1="146" x2="314" y2="146" stroke="url(#secFlowTeal)" strokeWidth="2.5" strokeDasharray="6 4" className="ps-sec-pulse" />
                    <polygon points="310,140 320,146 310,152" fill="#4FD8B8" />
                    <text x="285" y="128" textAnchor="middle" fontSize="9.5" fill="#4FD8B8" fontFamily="IBM Plex Mono, monospace">TLS 1.3</text>

                    <line x1="532" y1="146" x2="588" y2="146" stroke="url(#secFlowTeal)" strokeWidth="2.5" strokeDasharray="6 4" className="ps-sec-pulse" />
                    <polygon points="584,140 594,146 584,152" fill="#4FD8B8" />
                    <text x="560" y="128" textAnchor="middle" fontSize="9.5" fill="#4FD8B8" fontFamily="IBM Plex Mono, monospace">SCOPED</text>

                    <line x1="806" y1="146" x2="862" y2="146" stroke="url(#secFlowTeal)" strokeWidth="2.5" strokeDasharray="6 4" className="ps-sec-pulse" />
                    <polygon points="858,140 868,146 858,152" fill="#4FD8B8" />
                    <text x="834" y="128" textAnchor="middle" fontSize="9.5" fill="#4FD8B8" fontFamily="IBM Plex Mono, monospace">SIGNED</text>

                    {/* NODE 01: REPORTING INGEST */}
                    <g
                      className={`ps-sec-node ${securityStage === 'ingest' ? 'active' : ''}`}
                      onClick={() => setSecurityStage('ingest')}
                    >
                      <rect
                        x="42"
                        y="56"
                        width="214"
                        height="182"
                        rx="12"
                        fill={securityStage === 'ingest' ? '#231B17' : '#1B1512'}
                        stroke={securityStage === 'ingest' ? '#FA6F61' : '#FFFCF824'}
                        strokeWidth={securityStage === 'ingest' ? '2' : '1'}
                      />
                      <text x="60" y="82" fontSize="10" fill="#FA6F61" fontFamily="IBM Plex Mono, monospace" letterSpacing="1">01 · EXTERNAL SOURCES</text>
                      <text x="60" y="106" fontSize="15.5" fill="#FAF6F1" fontWeight="600">{CONNECTOR_LIST.length} Native APIs</text>
                      <text x="60" y="126" fontSize="11" fill="#FAF6F19E">Reporting-only permissions</text>
                      {/* Read-only pill */}
                      <rect x="60" y="144" width="176" height="28" rx="6" fill="#4FD8B81F" stroke="#4FD8B859" />
                      <circle cx="74" cy="158" r="3.5" fill="#4FD8B8" />
                      <text x="85" y="162" fontSize="10.5" fill="#4FD8B8" fontFamily="IBM Plex Mono, monospace">REPORTING METRICS</text>
                      {/* Write-blocked guardrail */}
                      <rect x="60" y="182" width="176" height="36" rx="6" fill="#FA6F611F" stroke="#FA6F6166" />
                      <text x="72" y="198" fontSize="9.5" fill="#FFB2A8" fontFamily="IBM Plex Mono, monospace" fontWeight="600">✕ WRITE SCOPE BLOCKED</text>
                      <text x="72" y="211" fontSize="9.5" fill="#FAF6F19E">Budgets &amp; bids locked</text>
                    </g>

                    {/* NODE 02: ENCRYPTED VAULT */}
                    <g
                      className={`ps-sec-node ${securityStage === 'vault' ? 'active' : ''}`}
                      onClick={() => setSecurityStage('vault')}
                    >
                      <rect
                        x="320"
                        y="56"
                        width="212"
                        height="182"
                        rx="12"
                        fill={securityStage === 'vault' ? 'url(#secVaultGlow)' : '#1B1512'}
                        stroke={securityStage === 'vault' ? '#FA6F61' : '#FFFCF824'}
                        strokeWidth={securityStage === 'vault' ? '2' : '1'}
                      />
                      <text x="338" y="82" fontSize="10" fill="#FA6F61" fontFamily="IBM Plex Mono, monospace" letterSpacing="1">02 · ENCRYPTION BOUNDARY</text>
                      <text x="338" y="106" fontSize="15.5" fill="#FAF6F1" fontWeight="600">Encrypted Vault</text>
                      <text x="338" y="126" fontSize="11" fill="#FAF6F19E">Zero-plaintext token storage</text>
                      {/* Cipher visual layers */}
                      <rect x="338" y="144" width="176" height="34" rx="6" fill="#FFFCF80A" stroke="#FFFCF81F" />
                      <text x="350" y="159" fontSize="9.5" fill="#4FD8B8" fontFamily="IBM Plex Mono, monospace">PLATFORM TOKENS</text>
                      <text x="350" y="171" fontSize="9.5" fill="#FAF6F1AD" fontFamily="IBM Plex Mono, monospace">Encrypted At Rest</text>
                      <rect x="338" y="186" width="176" height="34" rx="6" fill="#FFFCF80A" stroke="#FFFCF81F" />
                      <text x="350" y="201" fontSize="9.5" fill="#E8A33D" fontFamily="IBM Plex Mono, monospace">WORKSPACE KEYS</text>
                      <text x="350" y="213" fontSize="9.5" fill="#FAF6F1AD" fontFamily="IBM Plex Mono, monospace">One-Way Cryptographic Hash</text>
                    </g>

                    {/* NODE 03: CLIENT ISOLATION */}
                    <g
                      className={`ps-sec-node ${securityStage === 'isolation' ? 'active' : ''}`}
                      onClick={() => setSecurityStage('isolation')}
                    >
                      <rect
                        x="594"
                        y="56"
                        width="212"
                        height="182"
                        rx="12"
                        fill={securityStage === 'isolation' ? '#231B17' : '#1B1512'}
                        stroke={securityStage === 'isolation' ? '#FA6F61' : '#FFFCF824'}
                        strokeWidth={securityStage === 'isolation' ? '2' : '1'}
                      />
                      <text x="612" y="82" fontSize="10" fill="#FA6F61" fontFamily="IBM Plex Mono, monospace" letterSpacing="1">03 · WAREHOUSE ISOLATION</text>
                      <text x="612" y="106" fontSize="15.5" fill="#FAF6F1" fontWeight="600">Scoped Client Lanes</text>
                      <text x="612" y="126" fontSize="11" fill="#FAF6F19E">Zero cross-tenant pooling</text>
                      {/* 3 Isolated Client Swimlanes */}
                      <rect x="612" y="144" width="54" height="76" rx="6" fill="#4FD8B81A" stroke="#4FD8B859" />
                      <text x="639" y="172" textAnchor="middle" fontSize="9.5" fill="#4FD8B8" fontFamily="IBM Plex Mono, monospace">CLIENT</text>
                      <text x="639" y="188" textAnchor="middle" fontSize="13" fill="#FAF6F1" fontWeight="700">A</text>
                      <text x="639" y="208" textAnchor="middle" fontSize="8.5" fill="#FAF6F18C">ISOLATED</text>

                      <rect x="673" y="144" width="54" height="76" rx="6" fill="#FFFCF80D" stroke="#FFFCF82E" />
                      <text x="700" y="172" textAnchor="middle" fontSize="9.5" fill="#FAF6F1B2" fontFamily="IBM Plex Mono, monospace">CLIENT</text>
                      <text x="700" y="188" textAnchor="middle" fontSize="13" fill="#FAF6F1" fontWeight="700">B</text>
                      <text x="700" y="208" textAnchor="middle" fontSize="8.5" fill="#FAF6F18C">ISOLATED</text>

                      <rect x="734" y="144" width="54" height="76" rx="6" fill="#FFFCF80D" stroke="#FFFCF82E" />
                      <text x="761" y="172" textAnchor="middle" fontSize="9.5" fill="#FAF6F1B2" fontFamily="IBM Plex Mono, monospace">CLIENT</text>
                      <text x="761" y="188" textAnchor="middle" fontSize="13" fill="#FAF6F1" fontWeight="700">C</text>
                      <text x="761" y="208" textAnchor="middle" fontSize="8.5" fill="#FAF6F18C">ISOLATED</text>
                    </g>

                    {/* NODE 04: EMAIL-GATED DELIVERY */}
                    <g
                      className={`ps-sec-node ${securityStage === 'delivery' ? 'active' : ''}`}
                      onClick={() => setSecurityStage('delivery')}
                    >
                      <rect
                        x="868"
                        y="56"
                        width="210"
                        height="182"
                        rx="12"
                        fill={securityStage === 'delivery' ? '#231B17' : '#1B1512'}
                        stroke={securityStage === 'delivery' ? '#FA6F61' : '#FFFCF824'}
                        strokeWidth={securityStage === 'delivery' ? '2' : '1'}
                      />
                      <text x="886" y="82" fontSize="10" fill="#FA6F61" fontFamily="IBM Plex Mono, monospace" letterSpacing="1">04 · CONTROLLED OUTPUT</text>
                      <text x="886" y="106" fontSize="15.5" fill="#FAF6F1" fontWeight="600">Gated Client Portals</text>
                      <text x="886" y="126" fontSize="11" fill="#FAF6F19E">AI Dashboards &amp; 16:9 PDF</text>
                      <rect x="886" y="144" width="174" height="34" rx="6" fill="#4FD8B81A" stroke="#4FD8B859" />
                      <text x="898" y="159" fontSize="9.5" fill="#4FD8B8" fontFamily="IBM Plex Mono, monospace">✓ EMAIL ALLOWLIST</text>
                      <text x="898" y="171" fontSize="9.5" fill="#FAF6F1AD">Verified recipients only</text>
                      <rect x="886" y="186" width="174" height="34" rx="6" fill="#FFFCF80A" stroke="#FFFCF81F" />
                      <text x="898" y="201" fontSize="9.5" fill="#FAF6F1" fontFamily="IBM Plex Mono, monospace">INSTANT REVOCATION</text>
                      <text x="898" y="213" fontSize="9.5" fill="#FAF6F19E">1-click share link kill</text>
                    </g>

                    {/* Bottom Architecture Legend */}
                    <text x="42" y="274" fontSize="10" fill="#FAF6F173" fontFamily="IBM Plex Mono, monospace">
                      ZERO DATA BROKER RESALE · ZERO AD CAMPAIGN WRITE ACCESS · INSTANT OAUTH DISCONNECT
                    </text>
                    <text x="1078" y="274" textAnchor="end" fontSize="10" fill="#4FD8B8" fontFamily="IBM Plex Mono, monospace">
                      ACTIVE LAYER: {activeSecurity.step} / 04
                    </text>
                  </svg>
                </div>

                {/* INTERACTIVE CONTROL INSPECTOR STRIP */}
                <div className="ps-sec-inspector">
                  <div className="ps-sec-insp-main">
                    <span className="mono ps-sec-insp-step">LAYER {activeSecurity.step} · {activeSecurity.subtitle.toUpperCase()}</span>
                    <h3>{activeSecurity.title}</h3>
                    <p>{activeSecurity.description}</p>
                    <div className="ps-sec-guardrail mono">
                      <Lock size={12} />
                      <span>{activeSecurity.guardrail}</span>
                    </div>
                  </div>
                  <div className="ps-sec-insp-specs">
                    <div>
                      <span className="mono">PROTOCOL &amp; CIPHER</span>
                      <strong>{activeSecurity.protocol}</strong>
                    </div>
                    <div>
                      <span className="mono">SECURITY GUARANTEE</span>
                      <strong>{activeSecurity.guarantee}</strong>
                    </div>
                    <div>
                      <span className="mono">REVOCATION CONTROL</span>
                      <strong>{activeSecurity.revocation}</strong>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section className="ps-section-white">
            <div className="ps-container">
              <div className="ps-metrics-grid ps-trust-grid">
                <div className="ps-metric-cell">
                  <span className="mono ps-hc-idx">ENCRYPTION &amp; TLS</span>
                  <h3>Encrypted Vault &amp; Verified TLS</h3>
                  <p>OAuth tokens, refresh credentials, and TOTP MFA secrets are encrypted at rest with AES-256-GCM. Outbound and PostgreSQL connections verify TLS certificates by default and block internal SSRF targets.</p>
                </div>
                <div className="ps-metric-cell">
                  <span className="mono ps-hc-idx">ACCESS KEYS &amp; MFA</span>
                  <h3>MFA &amp; Header-Only API Keys</h3>
                  <p>Accounts support TOTP two-factor authentication with single-use recovery codes and revocable sessions. API keys use Bearer or x-api-key headers only (?api_key= is deprecated) and are stored as SHA-256 hashes.</p>
                </div>
                <div className="ps-metric-cell">
                  <span className="mono ps-hc-idx">AUDIT &amp; GOVERNANCE</span>
                  <h3>Append-Only Audit Logs</h3>
                  <p>Authentication, MFA, API key, destination, and policy changes are captured in an append-only audit log with automatic secret redaction, paired with CSP headers, CSRF Origin checks, and DB-backed rate limits.</p>
                </div>
                <div className="ps-metric-cell">
                  <span className="mono ps-hc-idx">ISOLATION &amp; POLICIES</span>
                  <h3>Tenant Isolation &amp; AI/MCP Controls</h3>
                  <p>Cross-tenant database reader access is disabled by default. Workspaces enforce domain allowlists, mandatory admin MFA, and independent toggles for external AI and MCP access. Data is never sold or pooled.</p>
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
                  <span>Reporting-only campaign, ad set, creative &amp; conversion metrics</span>
                  <span>Instant token revocation &amp; dataset purge</span>
                </div>
                <div className="ps-st-row">
                  <strong>Analytics &amp; Organic Channels</strong>
                  <span>Reporting-only traffic, search query, video &amp; post insights</span>
                  <span>Strict adherence to Google API Limited Use Policy</span>
                </div>
                <div className="ps-st-row">
                  <strong>Commerce &amp; CRM Systems</strong>
                  <span>Reporting-only verified order totals, cohorts &amp; pipeline stages</span>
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
      {/* PAGE 7: DEDICATED SPLIT-SCREEN ENTERPRISE AUTH & INVITE FLOWS       */}
      {/* =================================================================== */}
      {AUTH_PAGES.has(page) && (
        <AuthViews
          mode={page as AuthViewMode}
          googleAuthEnabled={googleAuthEnabled}
          legacyAdminEnabled={legacyAdminEnabled}
          inviteToken={inviteToken}
          actionToken={actionToken}
          initialError={initialAuthError}
          onAuthenticated={onAuthenticated}
          onSwitchMode={(nextMode, targetPath) => navigate(nextMode, targetPath)}
        />
      )}

      {/* =================================================================== */}
      {/* ARCHITECTURAL CLOSING BAND + 5-COLUMN ENTERPRISE FOOTER             */}
      {/* =================================================================== */}
      {!AUTH_PAGES.has(page) && page !== 'waitlist' && page !== 'mcp_docs' && (
        <section className="ps-closing-band">
          <div className="ps-container ps-closing-grid">
            <div>
              <div className="ps-kicker light"><i /><span>INVITE-ONLY ACCESS</span></div>
              <h2>Your reporting stack, unified in <em>one workspace.</em></h2>
              <p>
                Connect {CONNECTOR_LIST.length} native sources, reconcile real revenue against ad spend, and build live brand-matched AI dashboards without stitching four subscriptions together. UNO Data is currently available by invitation only.
              </p>
            </div>
            <div className="ps-closing-right">
              <div className="ps-closing-btns">
                <button type="button" className="ps-btn-coral-pill" onClick={() => navigate('login')}>
                  Sign In to Workspace <ArrowRight size={15} />
                </button>
                <div className="ps-invite-only-wrap" title="UNO Data is currently invite-only. Join the waitlist to request access.">
                  <span className="ps-invite-only-pill on-dark">Invite Only</span>
                  <button
                    type="button"
                    className="ps-btn-ghost-pill"
                    onClick={() => navigate('waitlist')}
                  >
                    Join Waitlist
                  </button>
                </div>
              </div>
              <div className="ps-closing-meta mono">
                Invite-Only Platform &middot; Dedicated Client Portals &middot; {CONNECTOR_LIST.length} Native Connectors
              </div>
            </div>
          </div>
        </section>
      )}

      {/* =================================================================== */}
      {/* PAGE: LOOKER STUDIO CONNECTOR                                       */}
      {/* =================================================================== */}
      {page === 'looker_studio' && (
        <main id="main-content" tabIndex={-1}>
          <section className="ps-subhero">
            <div className="ps-container">
              <div className="ps-kicker light"><i /><span>LOOKER STUDIO CONNECTOR</span></div>
              <h1 className="ps-h1-sub">All your marketing data in <em>one Looker Studio source.</em></h1>
              <p className="ps-hero-sub">
                Connect Meta Ads, Google Ads, Google Analytics 4, Search Console, LinkedIn, TikTok, YouTube Analytics, and more into Looker Studio. Sign in once, choose one or multiple platforms (including all paid channels blended together) from dropdowns, and build reports with calculated rates that re-aggregate accurately.
              </p>
              <div className="ps-ls-actions">
                {lookerConnectUrl ? (
                  <a
                    href={lookerConnectUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ps-btn-coral-pill"
                  >
                    Open in Looker Studio <ExternalLink size={15} />
                  </a>
                ) : (
                  <button type="button" className="ps-btn-coral-pill" onClick={() => navigate('login')}>
                    Sign In to UNO Data <ArrowRight size={15} />
                  </button>
                )}
                {lookerConnectUrl && (
                  <button type="button" className="ps-btn-ghost-pill" onClick={() => navigate('login')}>
                    Workspace Sign In
                  </button>
                )}
                <button
                  type="button"
                  className="ps-btn-ghost-pill"
                  onClick={() => navigate('waitlist', '/waitlist?source=looker-studio')}
                >
                  Join Waitlist
                </button>
                <a href="#support" className="ps-btn-ghost-pill">
                  Get Support
                </a>
              </div>
              <div className="ps-subhero-stats mono">
                <span>130+ NORMALIZED FIELDS</span>
                <i />
                <span>{CONNECTOR_LIST.length} NATIVE PLATFORMS</span>
                <i />
                <span>MULTI-CHANNEL BLENDING</span>
                <i />
                <span>INVITE-ONLY ACCESS</span>
              </div>
            </div>
          </section>

          <section className="ps-section-white" id="setup">
            <div className="ps-container">
              <div className="ps-kicker dark"><i /><span>HOW TO CONNECT</span></div>
              <h2 className="ps-h2">Up and running in three steps.</h2>
              <div className="ps-pipeline-grid ps-pipeline-grid-3">
                <div className="ps-pipe-step">
                  <span className="mono">STEP 01</span>
                  <h3>Authorize with UNO Data</h3>
                  <p>Open the connector in Looker Studio, click Authorize, sign in with your invited UNO Data account, and approve workspace access.</p>
                </div>
                <div className="ps-pipe-step">
                  <span className="mono">STEP 02</span>
                  <h3>Pick platforms &amp; accounts</h3>
                  <p>Select one platform, multiple platforms, or All paid ad platforms to blend paid channels in one source, then optionally narrow by client or account.</p>
                </div>
                <div className="ps-pipe-step">
                  <span className="mono">STEP 03</span>
                  <h3>Build your report</h3>
                  <p>Click Connect. Date pickers, friendly field names, and calculated metrics (CTR, CPC, CPM, ROAS, CPL, CPA) work automatically across every grain.</p>
                </div>
              </div>
              <div className="ps-ls-note">
                <div>
                  <strong>Account access (invite-only):</strong> An active UNO Data account is required to use this connector. New to UNO Data?{' '}
                  <a
                    href="/waitlist?source=looker-studio"
                    onClick={(e) => {
                      if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                        e.preventDefault();
                        navigate('waitlist', '/waitlist?source=looker-studio');
                      }
                    }}
                    style={{ color: '#1F6B5C', fontWeight: 700 }}
                  >
                    Sign up for the waitlist
                  </a>{' '}
                  to request an invitation. Already invited? Sign in at{' '}
                  <a href="/login">data.unomarketing.net/login</a>.
                </div>
              </div>
            </div>
          </section>

          <section className="ps-section-stone" id="platforms">
            <div className="ps-container">
              <div className="ps-kicker dark"><i /><span>SUPPORTED PLATFORMS</span></div>
              <h2 className="ps-h2">Blend any combination of connected sources.</h2>
              <p style={{ margin: 0, maxWidth: 640, fontSize: 15, color: '#5C514B' }}>
                Combine one or more paid, organic, analytics, commerce, or CRM sources inside a single Looker Studio data source. Select any platform below to inspect its schema.
              </p>
              <div className="ps-ls-platforms">
                {ALL_CONNECTOR_LIST.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`ps-ls-platform-item ${c.comingSoon ? 'coming-soon' : ''}`}
                    onClick={() => {
                      setConnCategory('all');
                      setSelectedConnectorId(c.id);
                      navigate('connectors');
                    }}
                  >
                    <PlatformIcon connectorId={c.id} size={20} />
                    <span>
                      {c.name}
                      <span className="ps-ls-platform-cat">
                        {c.comingSoon ? 'Coming soon' : c.category.replace('_', ' ')}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="ps-section-white" id="support">
            <div className="ps-container">
              <div className="ps-kicker dark"><i /><span>SUPPORT &amp; GOVERNANCE</span></div>
              <h2 className="ps-h2">Troubleshooting, access, and policies.</h2>
              <div className="ps-spec-table">
                <div className="ps-st-row head mono">
                  <span>TOPIC</span><span>WHAT TO CHECK</span><span>RESOLUTION</span>
                </div>
                <div className="ps-st-row">
                  <strong>No data in a chart</strong>
                  <span>Date Range or Filters</span>
                  <span>Confirm the Looker Studio date range overlaps synced dates in UNO Data and that the chosen platform or account contains rows.</span>
                </div>
                <div className="ps-st-row">
                  <strong>Expired sign-in</strong>
                  <span>Connector Authorization</span>
                  <span>Open the data source in Looker Studio, click Reconnect, and approve UNO Data access again.</span>
                </div>
                <div className="ps-st-row">
                  <strong>New metrics missing</strong>
                  <span>Field Schema Cache</span>
                  <span>Click Refresh fields in Looker Studio&apos;s data source field editor to pull the latest normalized field catalog.</span>
                </div>
                <div className="ps-st-row">
                  <strong>Direct support</strong>
                  <span>1-Business-Day Response</span>
                  <span>
                    Email <a href="mailto:support@unomarketing.net" style={{ color: '#1F6B5C', fontWeight: 600 }}>support@unomarketing.net</a> with your workspace name and a brief description of the issue.
                  </span>
                </div>
                <div className="ps-st-row">
                  <strong>Policies &amp; revocation</strong>
                  <span>Same-Domain Governance</span>
                  <span>
                    Review our <a href="/privacy" style={{ color: '#1F6B5C', fontWeight: 600 }}>Privacy Policy</a> and{' '}
                    <a href="/terms" style={{ color: '#1F6B5C', fontWeight: 600 }}>Terms of Service</a> for data handling and access revocation details.
                  </span>
                </div>
              </div>
            </div>
          </section>
        </main>
      )}

      {/* =================================================================== */}
      {/* PAGE: WAITLIST / REQUEST ACCESS                                     */}
      {/* =================================================================== */}
      {page === 'waitlist' && (
        <main id="main-content" tabIndex={-1}>
          <section className="ps-subhero">
            <div className="ps-container">
              <div className="ps-kicker light"><i /><span>EARLY ACCESS &middot; INVITE ONLY</span></div>
              <h1 className="ps-h1-sub">Request access to <em>UNO Data.</em></h1>
              <p className="ps-hero-sub">
                UNO Data is currently onboarding marketing teams, agencies, and client reporting workspaces by invitation. Join the waitlist below and we will email your personal invitation link as spots open.
              </p>
              <div className="ps-ls-meta mono">
                <span>Manual Review</span>
                <span>&middot;</span>
                <span>{CONNECTOR_LIST.length} Native Connectors</span>
                <span>&middot;</span>
                <span>Looker Studio Ready</span>
              </div>
            </div>
          </section>

          <section className="ps-section-white">
            <div className="ps-container" style={{ maxWidth: 960 }}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
                  gap: 32,
                  alignItems: 'start',
                }}
              >
                <div
                  style={{
                    background: '#FFFCF8',
                    border: '1px solid #E5D9CC',
                    borderRadius: 16,
                    padding: '28px 30px',
                    boxShadow: '0 8px 28px -18px #1C16132E',
                  }}
                >
                  {waitlistSuccess ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                      <div
                        style={{
                          width: 44,
                          height: 44,
                          borderRadius: 12,
                          background: '#1F6B5C1F',
                          color: '#1F6B5C',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Check size={22} />
                      </div>
                      <h2 style={{ margin: 0, fontSize: 24, color: '#1C1613', fontWeight: 700 }}>
                        {waitlistSuccess.alreadyRegistered ? 'You are already on the list' : 'You are on the waitlist'}
                      </h2>
                      <p style={{ margin: 0, fontSize: 15, lineHeight: 1.6, color: '#5C514B' }}>
                        {waitlistSuccess.message}
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 6 }}>
                        <button
                          type="button"
                          className="ps-btn-ink"
                          onClick={() => navigate('looker_studio')}
                        >
                          Looker Studio Overview <ArrowRight size={14} />
                        </button>
                        <button
                          type="button"
                          className="ps-btn-header-ghost"
                          style={{ color: '#1C1613', borderColor: '#D8CBBF' }}
                          onClick={() => navigate('login')}
                        >
                          Workspace Sign In
                        </button>
                      </div>
                    </div>
                  ) : (
                    <form onSubmit={handleWaitlistSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                      <div>
                        <div className="ps-kicker dark"><i /><span>WAITLIST SIGNUP</span></div>
                        <h2 style={{ margin: '6px 0 4px', fontSize: 24, color: '#1C1613', fontWeight: 700 }}>
                          Join the waitlist
                        </h2>
                        <p style={{ margin: 0, fontSize: 14, color: '#5C514B' }}>
                          Tell us a bit about your reporting stack so we can prioritize your workspace invite.
                        </p>
                      </div>

                      {waitlistError && (
                        <div
                          style={{
                            padding: '10px 14px',
                            borderRadius: 10,
                            border: '1px solid #DC262652',
                            background: '#FEF2F2',
                            color: '#991B1B',
                            fontSize: 13.5,
                          }}
                        >
                          {waitlistError}
                        </div>
                      )}

                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <label htmlFor="wl-email" style={{ fontSize: 13, fontWeight: 600, color: '#2B2420' }}>
                          Work Email <span style={{ color: '#FA6F61' }}>*</span>
                        </label>
                        <input
                          id="wl-email"
                          type="email"
                          required
                          value={waitlistEmail}
                          onChange={(e) => setWaitlistEmail(e.target.value)}
                          placeholder="you@company.com"
                          style={{
                            width: '100%',
                            padding: '11px 13px',
                            borderRadius: 10,
                            border: '1px solid #D8CBBF',
                            background: '#FFFFFF',
                            color: '#1C1613',
                            fontSize: 14.5,
                            boxSizing: 'border-box',
                          }}
                        />
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14 }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <label htmlFor="wl-name" style={{ fontSize: 13, fontWeight: 600, color: '#2B2420' }}>
                            Full Name
                          </label>
                          <input
                            id="wl-name"
                            type="text"
                            value={waitlistName}
                            onChange={(e) => setWaitlistName(e.target.value)}
                            placeholder="Alex Rivera"
                            style={{
                              width: '100%',
                              padding: '11px 13px',
                              borderRadius: 10,
                              border: '1px solid #D8CBBF',
                              background: '#FFFFFF',
                              color: '#1C1613',
                              fontSize: 14.5,
                              boxSizing: 'border-box',
                            }}
                          />
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <label htmlFor="wl-company" style={{ fontSize: 13, fontWeight: 600, color: '#2B2420' }}>
                            Company / Agency
                          </label>
                          <input
                            id="wl-company"
                            type="text"
                            value={waitlistCompany}
                            onChange={(e) => setWaitlistCompany(e.target.value)}
                            placeholder="Northstar Media"
                            style={{
                              width: '100%',
                              padding: '11px 13px',
                              borderRadius: 10,
                              border: '1px solid #D8CBBF',
                              background: '#FFFFFF',
                              color: '#1C1613',
                              fontSize: 14.5,
                              boxSizing: 'border-box',
                            }}
                          />
                        </div>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <label htmlFor="wl-usecase" style={{ fontSize: 13, fontWeight: 600, color: '#2B2420' }}>
                          Primary Use Case
                        </label>
                        <select
                          id="wl-usecase"
                          value={waitlistUseCase}
                          onChange={(e) => setWaitlistUseCase(e.target.value)}
                          style={{
                            width: '100%',
                            padding: '11px 13px',
                            borderRadius: 10,
                            border: '1px solid #D8CBBF',
                            background: '#FFFFFF',
                            color: '#1C1613',
                            fontSize: 14.5,
                            boxSizing: 'border-box',
                          }}
                        >
                          <option value="Looker Studio Reporting">Looker Studio Reporting</option>
                          <option value="Cross-Channel Paid Ads">Cross-Channel Paid Ads</option>
                          <option value="Agency Client Reporting">Agency Client Reporting</option>
                          <option value="Analytics & Organic Social">Analytics &amp; Organic Social</option>
                          <option value="AI Dashboards">AI Dashboards</option>
                          <option value="Other">Other</option>
                        </select>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <label htmlFor="wl-notes" style={{ fontSize: 13, fontWeight: 600, color: '#2B2420' }}>
                          Platforms or notes (optional)
                        </label>
                        <textarea
                          id="wl-notes"
                          rows={3}
                          value={waitlistNotes}
                          onChange={(e) => setWaitlistNotes(e.target.value)}
                          placeholder="Meta Ads, Google Ads, GA4, number of clients..."
                          style={{
                            width: '100%',
                            padding: '11px 13px',
                            borderRadius: 10,
                            border: '1px solid #D8CBBF',
                            background: '#FFFFFF',
                            color: '#1C1613',
                            fontSize: 14,
                            resize: 'vertical',
                            boxSizing: 'border-box',
                            fontFamily: 'inherit',
                          }}
                        />
                      </div>

                      <button
                        type="submit"
                        className="ps-btn-ink"
                        disabled={waitlistBusy}
                        style={{ width: '100%', justifyContent: 'center', padding: '13px 20px', fontSize: 15 }}
                      >
                        {waitlistBusy ? 'Submitting...' : 'Join Waitlist'} <ArrowRight size={15} />
                      </button>

                      <p style={{ margin: 0, fontSize: 12.5, color: '#786B63', lineHeight: 1.5 }}>
                        By requesting access you agree to our{' '}
                        <a href="/terms" style={{ color: '#1F6B5C', fontWeight: 600 }}>Terms of Service</a> and{' '}
                        <a href="/privacy" style={{ color: '#1F6B5C', fontWeight: 600 }}>Privacy Policy</a>.
                      </p>
                    </form>
                  )}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                  <div
                    style={{
                      background: '#FBF1E7',
                      border: '1px solid #E5D9CC',
                      borderRadius: 16,
                      padding: '24px 26px',
                    }}
                  >
                    <div className="ps-kicker dark"><i /><span>HOW INVITES WORK</span></div>
                    <ol style={{ margin: '12px 0 0', paddingLeft: 18, color: '#4A403A', fontSize: 14.5, lineHeight: 1.8 }}>
                      <li>Submit your work email and reporting goals.</li>
                      <li>Our team reviews each request manually.</li>
                      <li>Approved accounts receive a personal invitation link to activate their workspace and connect Looker Studio.</li>
                    </ol>
                  </div>

                  <div
                    style={{
                      background: '#FFFCF8',
                      border: '1px solid #E5D9CC',
                      borderRadius: 16,
                      padding: '22px 26px',
                      fontSize: 14,
                      color: '#5C514B',
                      lineHeight: 1.6,
                    }}
                  >
                    <strong style={{ color: '#1C1613', display: 'block', marginBottom: 6 }}>
                      Already invited or need urgent client access?
                    </strong>
                    Sign in at{' '}
                    <a
                      href="/login"
                      onClick={(e) => {
                        if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                          e.preventDefault();
                          navigate('login');
                        }
                      }}
                      style={{ color: '#1F6B5C', fontWeight: 600 }}
                    >
                      data.unomarketing.net/login
                    </a>{' '}
                    or email{' '}
                    <a href="mailto:support@unomarketing.net" style={{ color: '#1F6B5C', fontWeight: 600 }}>
                      support@unomarketing.net
                    </a>
                    .
                  </div>
                </div>
              </div>
            </div>
          </section>
        </main>
      )}

      {page === 'mcp_docs' && (
        <McpDocsView />
      )}

      {page === 'not_found' && (
        <main id="main-content" tabIndex={-1}>
          <section className="ps-section" style={{ paddingTop: 96, paddingBottom: 112 }}>
            <div className="ps-container" style={{ maxWidth: 620, textAlign: 'center' }}>
              <div className="ps-kicker mono" style={{ justifyContent: 'center', marginBottom: 14 }}>
                ERROR 404
              </div>
              <h1 className="ps-h2" style={{ marginBottom: 14 }}>
                We couldn&apos;t find that page.
              </h1>
              <p className="ps-lead" style={{ marginBottom: 28 }}>
                The link may be outdated or the address may have a typo. Head back home, browse our{' '}
                {CONNECTOR_LIST.length} live connectors, or sign in to your workspace.
              </p>
              <div style={{ display: 'flex', justifyContent: 'center', gap: 12, flexWrap: 'wrap' }}>
                <button type="button" className="ps-btn-coral-pill" onClick={() => navigate('home')}>
                  Back to Home
                </button>
                <button type="button" className="ps-btn-ink" onClick={() => navigate('connectors')}>
                  Browse Connectors
                </button>
                <button type="button" className="ps-btn-header-ghost" onClick={() => navigate('login')}>
                  Sign In
                </button>
              </div>
            </div>
          </section>
        </main>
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
                  src="/uno-data-logo-light.png"
                  alt="UNO Data | All Your Data, Safely In One Place"
                  className="ps-footer-logo"
                />
              </a>
              <p>
                Unified marketing data pipelines, verified first-party attribution, and live brand-matched AI dashboards.
              </p>
            </div>

            <div className="ps-footer-col">
              <div className="ps-footer-title mono">PLATFORM</div>
              <button type="button" onClick={() => navigate('home')}>Overview</button>
              <button type="button" onClick={() => navigate('platform')}>Architecture</button>
              <button type="button" onClick={() => navigate('reporting')}>AI Dashboards</button>
              <button type="button" onClick={() => navigate('attribution')}>Attribution &amp; MER</button>
            </div>

            <div className="ps-footer-col">
              <div className="ps-footer-title mono">INTEGRATIONS</div>
              <button type="button" onClick={() => { setConnCategory('paid_media'); navigate('connectors'); }}>Paid Media &amp; DSP</button>
              <button type="button" onClick={() => { setConnCategory('analytics'); navigate('connectors'); }}>Analytics &amp; Organic</button>
              <button type="button" onClick={() => { setConnCategory('commerce'); navigate('connectors'); }}>Commerce &amp; Revenue</button>
              <button type="button" onClick={() => { setConnCategory('crm'); navigate('connectors'); }}>CRM &amp; Call Tracking</button>
              <button type="button" onClick={() => { setConnCategory('all'); navigate('connectors'); }}>All {CONNECTOR_LIST.length} Connectors</button>
              <button type="button" onClick={() => navigate('looker_studio')}>Looker Studio</button>
            </div>

            <div className="ps-footer-col">
              <div className="ps-footer-title mono">SOLUTIONS</div>
              <button type="button" onClick={() => navigate('reporting')}>AI Client Decks</button>
              <button type="button" onClick={() => navigate('attribution')}>Creative Fatigue Radar</button>
              <button type="button" onClick={() => navigate('platform')}>Multi-Client Workspaces</button>
              <button type="button" onClick={() => navigate('waitlist')}>Join Waitlist</button>
              <button type="button" onClick={() => navigate('login')}>Workspace Sign In</button>
            </div>

            <div className="ps-footer-col">
              <div className="ps-footer-title mono">GOVERNANCE</div>
              <button type="button" onClick={() => navigate('security')}>Trust Center</button>
              <button type="button" onClick={() => navigate('security')}>Data Governance</button>
              <a href="/privacy">Privacy Policy</a>
              <a href="/terms">Terms of Service</a>
            </div>
          </div>

          <div className="ps-footer-bottom">
            <span>&copy; {new Date().getFullYear()} UNO Data &middot; All Your Data, Safely In One Place</span>
            <div className="ps-footer-links">
              <a href="/privacy">Privacy Policy</a>
              <span>&middot;</span>
              <a href="/terms">Terms of Service</a>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
};
