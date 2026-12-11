import type { ConnectorCategory, ConnectorId } from './types.js';

export interface ManualFieldSpec {
  key: string;
  label: string;
  placeholder: string;
  secret?: boolean;
  required?: boolean;
  helpText?: string;
}

export interface ConnectorDefinition {
  id: ConnectorId;
  name: string;
  shortName: string;
  category: ConnectorCategory;
  description: string;
  color: string;
  supportsOAuth: boolean;
  supportsToken: boolean;
  oauthEnvVars: string[];
  manualFields: ManualFieldSpec[];
  defaultLookbackDays: number;
  docsUrl: string;
}

export const CONNECTOR_DEFINITIONS: Record<ConnectorId, ConnectorDefinition> = {
  meta_ads: {
    id: 'meta_ads',
    name: 'Meta Ads',
    shortName: 'Meta',
    category: 'paid_media',
    description: 'Facebook & Instagram campaign, ad set, and ad-level insights via Marketing API v21.0.',
    color: '#1877F2',
    supportsOAuth: true,
    supportsToken: true,
    oauthEnvVars: ['META_CLIENT_ID', 'META_CLIENT_SECRET'],
    manualFields: [
      { key: 'accessToken', label: 'System User Access Token', placeholder: 'EAA...', secret: true, required: true, helpText: 'Long-lived Meta System User token with ads_read permission.' },
      { key: 'accountId', label: 'Ad Account ID', placeholder: 'act_123456789', required: true, helpText: 'Include the act_ prefix or numeric account ID.' },
    ],
    defaultLookbackDays: 30,
    docsUrl: 'https://developers.facebook.com/docs/marketing-api/insights',
  },
  google_ads: {
    id: 'google_ads',
    name: 'Google Ads',
    shortName: 'Google Ads',
    category: 'paid_media',
    description: 'Search, Performance Max, Shopping, and YouTube ad performance via Google Ads API v26.',
    color: '#0F9D58',
    supportsOAuth: true,
    supportsToken: true,
    oauthEnvVars: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
    manualFields: [
      { key: 'refreshToken', label: 'OAuth Refresh Token', placeholder: '1//0g...', secret: true, required: true },
      { key: 'customerId', label: 'Customer ID', placeholder: '123-456-7890', required: true, helpText: '10-digit Google Ads customer ID.' },
      { key: 'loginCustomerId', label: 'Manager (MCC) ID (Optional)', placeholder: '987-654-3210', required: false },
    ],
    defaultLookbackDays: 30,
    docsUrl: 'https://developers.google.com/google-ads/api/docs/start',
  },
  ga4: {
    id: 'ga4',
    name: 'Google Analytics 4',
    shortName: 'GA4',
    category: 'analytics',
    description: 'Sessions, users, pageviews, conversions, and revenue by source/medium/campaign via GA4 Data API.',
    color: '#E37400',
    supportsOAuth: true,
    supportsToken: true,
    oauthEnvVars: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
    manualFields: [
      { key: 'serviceAccountJson', label: 'Google Service Account JSON', placeholder: '{"type":"service_account",...}', secret: true, required: false, helpText: 'Upload your downloaded .json key file below — UNO Data will extract its email and auto-discover GA4 properties.' },
      { key: 'propertyId', label: 'GA4 Property ID (Optional — auto-discovered if blank)', placeholder: 'e.g. 391044821', required: false, helpText: 'Leave blank to auto-detect, or enter a numeric GA4 Property ID.' },
      { key: 'refreshToken', label: 'OAuth Refresh Token (Only if not using Service Account)', placeholder: '1//0g...', secret: true, required: false },
    ],
    defaultLookbackDays: 30,
    docsUrl: 'https://developers.google.com/analytics/devguides/reporting/data/v1',
  },
  tiktok_ads: {
    id: 'tiktok_ads',
    name: 'TikTok Ads',
    shortName: 'TikTok',
    category: 'paid_media',
    description: 'Auction campaign & ad group spend, impressions, clicks, and conversion metrics via TikTok Business API v1.3.',
    color: '#111111',
    supportsOAuth: true,
    supportsToken: true,
    oauthEnvVars: ['TIKTOK_APP_ID', 'TIKTOK_APP_SECRET'],
    manualFields: [
      { key: 'accessToken', label: 'Access Token', placeholder: 'Long-lived TikTok Marketing API token', secret: true, required: true },
      { key: 'advertiserId', label: 'Advertiser ID', placeholder: '7123456789012345678', required: true },
    ],
    defaultLookbackDays: 30,
    docsUrl: 'https://business-api.tiktok.com/portal/docs',
  },
  linkedin_ads: {
    id: 'linkedin_ads',
    name: 'LinkedIn Ads',
    shortName: 'LinkedIn',
    category: 'paid_media',
    description: 'B2B campaign analytics, spend, clicks, leads, and conversions via LinkedIn Marketing API.',
    color: '#0A66C2',
    supportsOAuth: true,
    supportsToken: true,
    oauthEnvVars: ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'],
    manualFields: [
      { key: 'accessToken', label: 'Access Token', placeholder: 'AQV...', secret: true, required: true },
      { key: 'accountId', label: 'Sponsored Account ID', placeholder: '501234567', required: true },
    ],
    defaultLookbackDays: 30,
    docsUrl: 'https://learn.microsoft.com/en-us/linkedin/marketing/',
  },
  linkedin_organic: {
    id: 'linkedin_organic',
    name: 'LinkedIn Organic',
    shortName: 'LI Organic',
    category: 'analytics',
    description: 'Company Page organic post impressions, reach, clicks, reactions, comments, shares, follower gains, and page views via Community Management API.',
    color: '#0A66C2',
    supportsOAuth: true,
    supportsToken: true,
    oauthEnvVars: ['LINKEDIN_ORGANIC_CLIENT_ID', 'LINKEDIN_ORGANIC_CLIENT_SECRET'],
    manualFields: [
      { key: 'accessToken', label: 'Access Token', placeholder: 'AQV...', secret: true, required: true, helpText: 'OAuth token with rw_organization_admin & r_organization_social scopes.' },
      { key: 'accountId', label: 'Organization (Company Page) ID', placeholder: 'e.g. 2414183 (from linkedin.com/company/<id>/admin)', required: true },
    ],
    defaultLookbackDays: 90,
    docsUrl: 'https://learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/share-statistics',
  },
  shopify: {
    id: 'shopify',
    name: 'Shopify',
    shortName: 'Shopify',
    category: 'commerce',
    description: 'Orders, gross & net revenue, customer acquisition, and UTM attribution via Shopify Admin API.',
    color: '#5E8E3E',
    supportsOAuth: true,
    supportsToken: true,
    oauthEnvVars: ['SHOPIFY_CLIENT_ID', 'SHOPIFY_CLIENT_SECRET'],
    manualFields: [
      { key: 'shopDomain', label: 'Shop Domain', placeholder: 'my-store.myshopify.com', required: true },
      {
        key: 'clientId',
        label: 'Dev Dashboard Client ID (2026+)',
        placeholder: 'Found in dev.shopify.com → Settings → Credentials',
        required: false,
        helpText: 'Recommended for new Shopify Dev Dashboard apps (auto-refreshes 24h tokens).',
      },
      {
        key: 'clientSecret',
        label: 'Dev Dashboard Client Secret (2026+)',
        placeholder: 'shpss_...',
        secret: true,
        required: false,
      },
      {
        key: 'accessToken',
        label: 'OR Legacy Admin API Access Token',
        placeholder: 'shpat_... (only for pre-2026 admin custom apps)',
        secret: true,
        required: false,
      },
    ],
    defaultLookbackDays: 60,
    docsUrl: 'https://shopify.dev/docs/api/admin-rest',
  },
  woocommerce: {
    id: 'woocommerce',
    name: 'WooCommerce',
    shortName: 'Woo',
    category: 'commerce',
    description: 'Orders, net revenue (after refunds), and Order Attribution UTM campaigns via WooCommerce REST API v3.',
    color: '#7F54B3',
    supportsOAuth: false,
    supportsToken: true,
    oauthEnvVars: [],
    manualFields: [
      {
        key: 'storeUrl',
        label: 'Store URL',
        placeholder: 'https://your-store.com',
        required: true,
        helpText: 'Your WordPress / WooCommerce site URL (HTTPS recommended).',
      },
      {
        key: 'consumerKey',
        label: 'Consumer Key (Read-Only)',
        placeholder: 'ck_...',
        required: true,
        helpText: 'Create in WooCommerce → Settings → Advanced → REST API (Permissions: Read).',
      },
      {
        key: 'consumerSecret',
        label: 'Consumer Secret',
        placeholder: 'cs_...',
        secret: true,
        required: true,
      },
    ],
    defaultLookbackDays: 60,
    docsUrl: 'https://woocommerce.github.io/woocommerce-rest-api-docs/',
  },
  stripe: {
    id: 'stripe',
    name: 'Stripe',
    shortName: 'Stripe',
    category: 'commerce',
    description: 'Paid charges, subscriptions, MRR, refunds, and daily collected revenue via Stripe REST API.',
    color: '#4F46E5',
    supportsOAuth: false,
    supportsToken: true,
    oauthEnvVars: [],
    manualFields: [
      { key: 'apiKey', label: 'Restricted API Key (Read-Only)', placeholder: 'rk_live_...', secret: true, required: true, helpText: 'Grant read access to Charges and Invoices.' },
    ],
    defaultLookbackDays: 60,
    docsUrl: 'https://docs.stripe.com/api',
  },
  hubspot: {
    id: 'hubspot',
    name: 'HubSpot CRM',
    shortName: 'HubSpot',
    category: 'crm',
    description: 'Closed-won revenue, pipeline deals, and attributed contacts via HubSpot CRM v3 API.',
    color: '#FF5C35',
    supportsOAuth: true,
    supportsToken: true,
    oauthEnvVars: ['HUBSPOT_CLIENT_ID', 'HUBSPOT_CLIENT_SECRET'],
    manualFields: [
      { key: 'accessToken', label: 'Private App Access Token', placeholder: 'pat-na1-...', secret: true, required: true, helpText: 'Scopes: crm.objects.deals.read, crm.objects.contacts.read.' },
    ],
    defaultLookbackDays: 60,
    docsUrl: 'https://developers.hubspot.com/docs/api/crm/deals',
  },
  salesforce: {
    id: 'salesforce',
    name: 'Salesforce',
    shortName: 'Salesforce',
    category: 'crm',
    description: 'Opportunities, closed revenue, lead sources, and campaign attribution via Salesforce SOQL REST API.',
    color: '#00A1E0',
    supportsOAuth: true,
    supportsToken: true,
    oauthEnvVars: ['SALESFORCE_CLIENT_ID', 'SALESFORCE_CLIENT_SECRET'],
    manualFields: [
      { key: 'instanceUrl', label: 'Instance URL', placeholder: 'https://your-org.my.salesforce.com', required: true },
      { key: 'accessToken', label: 'Access Token', placeholder: '00D...', secret: true, required: true },
      { key: 'refreshToken', label: 'Refresh Token (Optional)', placeholder: '5Aep...', secret: true, required: false },
    ],
    defaultLookbackDays: 60,
    docsUrl: 'https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/',
  },
};

export const CONNECTOR_LIST: ConnectorDefinition[] = Object.values(CONNECTOR_DEFINITIONS);

export const CONNECTOR_IDS = Object.keys(CONNECTOR_DEFINITIONS) as ConnectorId[];

export function isConnectorId(value: string): value is ConnectorId {
  return value in CONNECTOR_DEFINITIONS;
}
