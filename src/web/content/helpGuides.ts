export type HelpCategoryId =
  | 'getting-started'
  | 'sources'
  | 'reporting'
  | 'attribution'
  | 'security'
  | 'troubleshooting';

export interface HelpCategory {
  id: HelpCategoryId;
  title: string;
  kicker: string;
  description: string;
}

export type GuideBlock =
  | { type: 'p'; text: string }
  | { type: 'steps'; items: Array<{ title: string; body: string }> }
  | { type: 'list'; items: string[] }
  | { type: 'callout'; tone: 'tip' | 'note' | 'warning'; title: string; body: string }
  | { type: 'code'; label: string; code: string }
  | { type: 'table'; headers: string[]; rows: string[][] };

export interface GuideSection {
  id: string;
  heading: string;
  blocks: GuideBlock[];
}

export interface HelpGuide {
  slug: string;
  category: HelpCategoryId;
  title: string;
  summary: string;
  readTime: string;
  updatedAt: string;
  popular?: boolean;
  keywords: string[];
  sections: GuideSection[];
}

export const HELP_CATEGORIES: HelpCategory[] = [
  {
    id: 'getting-started',
    title: 'Getting Started',
    kicker: 'ONBOARDING',
    description: 'Invite-only sign-in, workspace roles, and organizing client accounts cleanly.',
  },
  {
    id: 'sources',
    title: 'Data Sources & Syncing',
    kicker: 'CONNECTORS',
    description: 'Connect paid media, analytics, commerce, and CRM platforms and manage sync schedules.',
  },
  {
    id: 'reporting',
    title: 'Reporting & Destinations',
    kicker: 'DESTINATIONS',
    description: 'Set up Looker Studio, build AI Dashboards, and share live Client Portal links.',
  },
  {
    id: 'attribution',
    title: 'Attribution & Insights',
    kicker: 'INTELLIGENCE',
    description: 'Read MER, aMER, CAC, creative fatigue alerts, anomaly pacing, and MMM exports.',
  },
  {
    id: 'security',
    title: 'Security & Governance',
    kicker: 'GOVERNANCE',
    description: 'Workspace isolation, scoped access keys, OAuth permissions, and revocation steps.',
  },
  {
    id: 'troubleshooting',
    title: 'Troubleshooting',
    kicker: 'SUPPORT',
    description: 'Fix empty charts, expired sign-ins, missing fields, or delayed sync runs.',
  },
];

export const HELP_GUIDES: HelpGuide[] = [
  {
    slug: 'welcome-and-access',
    category: 'getting-started',
    title: 'Signing In, Roles & Invite-Only Access',
    summary: 'How to accept an invitation, sign in to your workspace, and understand member permissions.',
    readTime: '3 min read',
    updatedAt: 'Dec 2026',
    popular: true,
    keywords: ['login', 'invite', 'roles', 'owner', 'admin', 'member', 'viewer', 'client portal', 'access'],
    sections: [
      {
        id: 'invite-only',
        heading: 'Accepting an invitation',
        blocks: [
          {
            type: 'p',
            text: 'UNO Data is invite-only for authorized agency teams and clients. Public workspace creation is disabled so every organization starts inside an isolated, provisioned workspace.',
          },
          {
            type: 'steps',
            items: [
              {
                title: 'Open your invitation link',
                body: 'Click the invite link sent by your workspace Owner or Admin. It loads the dedicated onboarding screen for that workspace.',
              },
              {
                title: 'Set up your login',
                body: 'Sign in with Google or create your password using the invited email address.',
              },
              {
                title: 'Land inside your workspace',
                body: 'Once verified, you will be routed directly to your assigned workspace Overview or Client Portal view.',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'note',
            title: 'Need an invitation?',
            body: 'Email support@unomarketing.net with your name, company, and team email to request access.',
          },
        ],
      },
      {
        id: 'workspace-roles',
        heading: 'Workspace roles explained',
        blocks: [
          {
            type: 'table',
            headers: ['Role', 'Access Level', 'Best For'],
            rows: [
              ['Owner', 'Full workspace control including billing, team management, connections, keys, and settings.', 'Agency leads and account owners'],
              ['Admin', 'Manage data sources, sync schedules, dashboards, destinations, and team invitations.', 'Operations and analytics managers'],
              ['Member', 'View metrics, build dashboards, and run reports inside the workspace.', 'Media buyers and strategists'],
              ['Viewer', 'Read-only access to dashboards and reporting views without edit controls.', 'Internal stakeholders'],
              ['Client Portal', 'Scoped view of shared client dashboards only, secured by session or verification code.', 'External client contacts'],
            ],
          },
        ],
      },
    ],
  },
  {
    slug: 'workspaces-and-clients',
    category: 'getting-started',
    title: 'Organizing Workspaces & Client Tags',
    summary: 'Keep every client isolated and make multi-account filtering effortless across dashboards and exports.',
    readTime: '3 min read',
    updatedAt: 'Dec 2026',
    keywords: ['client', 'workspace', 'tagging', 'multi-tenant', 'isolation', 'filter'],
    sections: [
      {
        id: 'client-tagging',
        heading: 'Tagging accounts by client',
        blocks: [
          {
            type: 'p',
            text: 'Consistent client tags power dropdown filtering in Overview, Attribution, AI Dashboards, and the Looker Studio connector. Assign a single standardized client name to every ad, analytics, and commerce account belonging to the same brand.',
          },
          {
            type: 'steps',
            items: [
              {
                title: 'Open Data Sources',
                body: 'Navigate to Data Sources from the left sidebar inside your workspace.',
              },
              {
                title: 'Click Configure on each account',
                body: 'Enter or select the exact client name (for example, matching the brand name used on reports) and save.',
              },
              {
                title: 'Reuse the tag everywhere',
                body: 'Reports and destinations immediately group accounts under that client name without duplicating data.',
              },
            ],
          },
        ],
      },
      {
        id: 'workspace-isolation',
        heading: 'Strict workspace isolation',
        blocks: [
          {
            type: 'list',
            items: [
              'Every connection, metric row, dashboard, schedule, and API key belongs to exactly one workspace.',
              'If you belong to multiple workspaces, switch between them using the workspace menu in the sidebar footer.',
              'Shared Client Portal links only expose the accounts and date range locked to that specific dashboard.',
            ],
          },
        ],
      },
    ],
  },
  {
    slug: 'connecting-ad-analytics',
    category: 'sources',
    title: 'Connecting Paid Media, Analytics & CRM Sources',
    summary: 'Step-by-step instructions to authorize Google Ads, GA4, Meta Ads, LinkedIn, TikTok, and commerce sources.',
    readTime: '4 min read',
    updatedAt: 'Dec 2026',
    popular: true,
    keywords: ['connect', 'oauth', 'google ads', 'ga4', 'meta ads', 'facebook', 'linkedin', 'tiktok', 'search console', 'shopify', 'hubspot'],
    sections: [
      {
        id: 'connect-source',
        heading: 'Adding a new data source',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: 'Open Data Sources',
                body: 'Go to Data Sources in the workspace sidebar and scroll to the Available Connectors grid.',
              },
              {
                title: 'Choose your platform',
                body: 'Click Connect on the platform card (for example, Google Ads, Google Analytics 4, Meta Ads, LinkedIn Ads, TikTok Ads, or Shopify).',
              },
              {
                title: 'Authorize access',
                body: 'Complete the platform OAuth sign-in or enter the required API token/credentials. UNO Data requests read-only reporting access wherever platforms support scoped permissions.',
              },
              {
                title: 'Pick your accounts and tag the client',
                body: 'Select the specific ad account, property, or store ID you want to sync and assign a Client Name tag.',
              },
            ],
          },
        ],
      },
      {
        id: 'google-scopes',
        heading: 'What Google permissions UNO Data uses',
        blocks: [
          {
            type: 'table',
            headers: ['Integration', 'Permission Purpose', 'Data Behavior'],
            rows: [
              ['Google Ads', 'Read campaign, ad group, ad, and account performance metrics.', 'Read-only reporting queries. Never creates, edits, pauses, or deletes campaigns.'],
              ['Google Analytics 4', 'Read accessible GA4 properties and aggregated traffic/conversion metrics.', 'Read-only reporting.'],
              ['Google Search Console', 'Read verified search performance queries, clicks, impressions, and positions.', 'Read-only reporting.'],
              ['YouTube Analytics', 'Read channel and video watch time, views, and engagement reports.', 'Read-only reporting.'],
            ],
          },
        ],
      },
    ],
  },
  {
    slug: 'sync-schedules-and-backfills',
    category: 'sources',
    title: 'Sync Schedules, Lookback Windows & Currency Normalization',
    summary: 'How automatic refreshes, manual backfills, and multi-currency reporting keep numbers accurate.',
    readTime: '3 min read',
    updatedAt: 'Dec 2026',
    keywords: ['sync', 'schedule', 'backfill', 'lookback', 'refresh', 'currency', 'fx', 'history'],
    sections: [
      {
        id: 'manual-sync',
        heading: 'Running a manual sync or backfill',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: 'Trigger a single account refresh',
                body: 'On Data Sources, click Sync Now next to any connected account to pull fresh rows immediately.',
              },
              {
                title: 'Refresh all accounts',
                body: 'Use the workspace Sync action to update every active connection in sequence.',
              },
              {
                title: 'Check sync status',
                body: 'Review the status badge, row count, and last synced timestamp right inside the Connected Accounts table.',
              },
            ],
          },
        ],
      },
      {
        id: 'schedules',
        heading: 'Automated sync schedules',
        blocks: [
          {
            type: 'p',
            text: 'Use the Schedules page to automate recurring refreshes across your active sources. Short recent lookback windows capture late attribution conversions (such as 7-day or 28-day click windows) without re-fetching years of unchanged history.',
          },
          {
            type: 'callout',
            tone: 'tip',
            title: 'Multi-currency workspaces',
            body: 'If your workspace connects accounts reporting in different currencies, UNO Data normalizes monetary values using exchange rates into your requested reporting currency during blended overview, attribution, and export queries.',
          },
        ],
      },
    ],
  },
  {
    slug: 'looker-studio-guide',
    category: 'reporting',
    title: 'Connecting UNO Data to Looker Studio',
    summary: 'Set up the native Looker Studio connector, blend all paid channels in one source, and pick date presets including All Time.',
    readTime: '4 min read',
    updatedAt: 'Dec 2026',
    popular: true,
    keywords: ['looker studio', 'data studio', 'connector', 'blend', 'paid channels', 'ctr', 'cpc', 'cpm', 'roas', 'fields', 'all time'],
    sections: [
      {
        id: 'quick-setup',
        heading: 'Connecting in three steps',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: 'Launch the connector',
                body: 'Open Destinations inside UNO Data and click Open in Looker Studio (or visit /looker-studio).',
              },
              {
                title: 'Authorize once',
                body: 'Click Authorize in Looker Studio, sign in with your invited UNO Data account, choose your workspace, and approve read-only access.',
              },
              {
                title: 'Pick platforms and accounts',
                body: 'Choose a single platform, multiple platforms, or All paid ad platforms to blend paid channels in one data source. Optionally filter by client or account, then click Connect.',
              },
            ],
          },
        ],
      },
      {
        id: 'metrics-and-blending',
        heading: 'Calculated metrics & field blending',
        blocks: [
          {
            type: 'list',
            items: [
              'Over 130 normalized dimensions and metrics are loaded automatically from UNO Data at runtime.',
              'Calculated ratios (CTR, CPC, CPM, CPL, CPA, ROAS, engagement rate, conversion rate) use proper SUM-over-SUM formulas inside Looker Studio so totals re-aggregate accurately at every chart level.',
              'Check Allow "Platforms" to be modified in reports or Allow "Accounts" to be modified in reports if you want viewers to switch channels live.',
              'Use Looker Studio date pickers or built-in reporting presets including Last 12 Months, Last Year, and All Time.',
            ],
          },
          {
            type: 'callout',
            tone: 'tip',
            title: 'Picking up newly added metrics',
            body: 'Whenever new fields are added to UNO Data, open your data source in Looker Studio and click Refresh fields inside the field editor. No connector reinstall is needed.',
          },
        ],
      },
      {
        id: 'troubleshooting-looker',
        heading: 'Common Looker Studio checks',
        blocks: [
          {
            type: 'table',
            headers: ['Symptom', 'Cause', 'Fix'],
            rows: [
              ['Empty table or chart', 'Date range does not overlap synced data or selected account filter has no rows.', 'Expand the Looker Studio date picker or clear narrow account filters.'],
              ['Authorization expired', 'Stored connector session expired or was revoked.', 'Open the data source, click Reconnect, and re-approve UNO Data access.'],
              ['Missing a new field', 'Looker Studio cached the previous schema.', 'Click Refresh fields inside the data source editor.'],
            ],
          },
        ],
      },
    ],
  },
  {
    slug: 'dashboards-and-sharing',
    category: 'reporting',
    title: 'AI Dashboards, Studio Widgets & Client Sharing',
    summary: 'Build interactive client-ready dashboards and share them securely with optional passcode or email code verification.',
    readTime: '3 min read',
    updatedAt: 'Dec 2026',
    popular: true,
    keywords: ['ai dashboards', 'dashboards', 'share', 'client portal', 'otp', 'passcode', 'pdf', 'brand theme'],
    sections: [
      {
        id: 'studio-vs-ai',
        heading: 'Choosing between Studio Dashboards and AI Dashboards',
        blocks: [
          {
            type: 'list',
            items: [
              'Studio Dashboards use configurable drag-and-drop KPI cards, trend lines, and tables pinned to selected platforms, clients, or accounts.',
              'AI Dashboards generate custom, brand-matched HTML/Chart.js executive decks wired directly to live UNO Data metrics and supporting both 16:9 presentation and portrait letter layouts.',
            ],
          },
        ],
      },
      {
        id: 'sharing-safely',
        heading: 'Sharing with clients',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: 'Open Share settings on any dashboard',
                body: 'Toggle sharing on to generate a dedicated share link scoped strictly to that dashboard.',
              },
              {
                title: 'Choose your protection level',
                body: 'Require a Client Portal login, email one-time verification code, or passcode depending on how sensitive the report is.',
              },
              {
                title: 'Adjust default date range',
                body: 'Set a default preset such as Last 30 Days, Month to Date, Last 12 Months, Last Year, or All Time before sending the link.',
              },
            ],
          },
        ],
      },
    ],
  },
  {
    slug: 'attribution-and-mer',
    category: 'attribution',
    title: 'Understanding Attribution, MER, aMER & Verified Revenue',
    summary: 'Compare platform-reported conversions against verified first-party commerce revenue to spot over-reporting.',
    readTime: '4 min read',
    updatedAt: 'Dec 2026',
    keywords: ['attribution', 'mer', 'amer', 'cac', 'ncac', 'roas', 'utm', 'click id', 'verified revenue'],
    sections: [
      {
        id: 'core-metrics',
        heading: 'Key attribution metrics',
        blocks: [
          {
            type: 'table',
            headers: ['Metric', 'Definition', 'Why It Matters'],
            rows: [
              ['MER', 'Total verified revenue divided by total paid media spend.', 'True top-line blended marketing efficiency without double counting.'],
              ['aMER', 'New-customer verified revenue divided by total paid media spend.', 'Measures acquisition efficiency independently of repeat buyers.'],
              ['CAC / nCAC', 'Paid spend divided by total customers or new customers acquired.', 'Tracks how expensive it is to win net-new business.'],
              ['Over-reporting gap', 'Difference between combined platform-claimed revenue and verified store/CRM revenue.', 'Exposes overlap when multiple ad networks claim the same conversion.'],
            ],
          },
        ],
      },
      {
        id: 'utm-reconciliation',
        heading: 'UTM & Click-ID reconciliation',
        blocks: [
          {
            type: 'p',
            text: 'UNO Data parses UTM parameters and click identifiers across connected analytics and commerce sources so you can reconcile campaign naming side by side with verified orders and customer cohorts.',
          },
        ],
      },
    ],
  },
  {
    slug: 'creative-fatigue-and-anomalies',
    category: 'attribution',
    title: 'Creative Fatigue Radar, Anomalies & Spend Pacing',
    summary: 'Catch underperforming ads, sudden spend spikes, zero-spend outages, and monthly pacing drift early.',
    readTime: '3 min read',
    updatedAt: 'Dec 2026',
    keywords: ['creative fatigue', 'anomaly', 'pacing', 'ctr drop', 'cpm', 'cpa', 'roas', 'mmm', 'meridian', 'robyn'],
    sections: [
      {
        id: 'fatigue-signals',
        heading: 'How creative fatigue scoring works',
        blocks: [
          {
            type: 'p',
            text: 'Creative Fatigue Radar compares each active paid ad over the recent 7-day window against the prior 7-day window to surface ads with CTR drops, CPM inflation, CPA creep, or elevated audience frequency, ranked by spend at risk.',
          },
        ],
      },
      {
        id: 'anomalies-pacing',
        heading: 'Daily anomalies & pacing checks',
        blocks: [
          {
            type: 'list',
            items: [
              'Zero-spend outage alerts highlight active campaigns that unexpectedly stopped delivering.',
              'Spend spike and drop alerts flag daily swings of +/-40% compared with baseline.',
              'CPA spike and ROAS drop alerts call out efficiency shifts before monthly budgets overrun.',
              'Month-to-date pacing compares current run rate against prior trajectory by client.',
            ],
          },
          {
            type: 'callout',
            tone: 'tip',
            title: 'Marketing Mix Modeling (MMM) ready',
            body: 'Export wide-format weekly or daily datasets with normalized verified revenue, orders, per-channel spend, impressions, and organic/email controls ready for modeling tools like Meridian or Robyn.',
          },
        ],
      },
    ],
  },
  {
    slug: 'access-and-revocation',
    category: 'security',
    title: 'API Keys, Scopes & Revoking Access',
    summary: 'Follow least-privilege access using scoped API keys and revoke connected accounts or sessions anytime.',
    readTime: '3 min read',
    updatedAt: 'Dec 2026',
    keywords: ['security', 'api key', 'scopes', 'revoke', 'oauth', 'google account', 'permissions', 'privacy'],
    sections: [
      {
        id: 'api-key-scopes',
        heading: 'Using scoped API keys safely',
        blocks: [
          {
            type: 'p',
            text: 'Create dedicated API keys inside Settings -> API Keys instead of sharing passwords or reusing one broad key across tools. Grant only the minimum scope required for each integration (for example, read-only reporting permissions).',
          },
          {
            type: 'list',
            items: [
              'Store keys securely in your integration secret manager and never commit them to public code repositories.',
              'Optionally restrict a key to specific client tags or accounts for narrow downstream access.',
              'Revoke unused or compromised keys immediately inside Settings -> API Keys.',
            ],
          },
        ],
      },
      {
        id: 'revoking-google',
        heading: 'Revoking Google or Looker Studio access',
        blocks: [
          {
            type: 'list',
            items: [
              'To disconnect a single data source in UNO Data, open Data Sources and click Disconnect on that account.',
              'To revoke an OAuth authorization in Looker Studio, open the connector menu (three dots) in Looker Studio and click Revoke access.',
              'To remove all Google Account permissions issued to UNO Data, visit your Google Account Connections page (myaccount.google.com/connections).',
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            title: 'Heads up on Google Account Remove all access',
            body: 'If your Google login authorized multiple UNO Data integrations (such as Google Ads, GA4, Search Console, and the Looker Studio connector), choosing Remove all access in Google Account revokes all of them at once and requires reconnecting each source.',
          },
        ],
      },
    ],
  },
  {
    slug: 'common-issues',
    category: 'troubleshooting',
    title: 'Troubleshooting Common Issues',
    summary: 'Quick checklist for empty charts, expired OAuth grants, sync errors, and reaching support.',
    readTime: '3 min read',
    updatedAt: 'Dec 2026',
    popular: true,
    keywords: ['troubleshoot', 'error', 'no data', 'empty', 'expired', 'invalid grant', 'rate limit', 'support', 'help'],
    sections: [
      {
        id: 'quick-fixes',
        heading: 'Most common issues and fixes',
        blocks: [
          {
            type: 'table',
            headers: ['Issue', 'Likely Cause', 'Recommended Fix'],
            rows: [
              ['No data shown in charts', 'Selected date range has no synced rows, or client/account filter is too narrow.', 'Switch to Last 30 Days or All Time and verify row count in Data Sources.'],
              ['Sync failed with auth error', 'Upstream token expired, password changed, or access was revoked in Google/Meta.', 'Open Data Sources and re-authorize the affected connection.'],
              ['Client missing from dropdown', 'Account does not have a Client Name tag assigned yet.', 'Click Configure on the connection in Data Sources and save a Client Name.'],
              ['Metric values look inconsistent', 'Different timezones or currency defaults across accounts.', 'Confirm reporting currency and date range match across compared views.'],
              ['Need a new workspace or seat', 'UNO Data is invite-only.', 'Ask your workspace Owner to send an invite from Team & Access, or email support.'],
            ],
          },
        ],
      },
      {
        id: 'contact-support',
        heading: 'Contacting support',
        blocks: [
          {
            type: 'p',
            text: 'Email support@unomarketing.net with your workspace name, the platform or report involved, and a brief description or screenshot. Support responds within 1 business day.',
          },
        ],
      },
    ],
  },
];

export function getHelpCategory(id: HelpCategoryId): HelpCategory | undefined {
  return HELP_CATEGORIES.find((c) => c.id === id);
}

export function getHelpGuideBySlug(slug: string): HelpGuide | undefined {
  return HELP_GUIDES.find((g) => g.slug === slug);
}
