import 'dotenv/config';
import type { ConnectorId } from '../shared/types.js';
import { CONNECTOR_LIST } from '../shared/connectors.js';

export interface AppConfig {
  port: number;
  appUrl: string;
  databaseUrl: string | null;
  pgliteDir: string;
  encryptionKey: string | null;
  adminPassword: string | null;
  superAdminEmail?: string | null;
  allowLegacyAdmin?: boolean;
  allowQueryApiKey?: boolean;
  sessionTtlDays?: number;
  sessionIdleHours?: number;
  enableEmbeddedWorker: boolean;
  syncAlertWebhookUrl: string | null;
  webauthn?: {
    rpId?: string;
    rpName?: string;
    origin?: string;
  };
  piiHashKey?: string | null;
  retention?: {
    expiredAuthDays: number;
    waitlistDays: number;
  };
  email: {
    resendApiKey: string | null;
    fromEmail: string;
  };
  googleSheetsServiceAccountJson?: string | null;
  googleSheetsServiceAccountEmail?: string | null;
  oauth: {
    meta: { clientId?: string; clientSecret?: string };
    google: { clientId?: string; clientSecret?: string; developerToken?: string };
    googleAuth?: { clientId?: string; clientSecret?: string };
    microsoftAds: { clientId?: string; clientSecret?: string; developerToken?: string };
    tiktok: { appId?: string; appSecret?: string };
    tiktokOrganic?: { clientKey?: string; clientSecret?: string };
    linkedin: { clientId?: string; clientSecret?: string };
    linkedinOrganic: { clientId?: string; clientSecret?: string };
    shopify: { clientId?: string; clientSecret?: string };
    hubspot: { clientId?: string; clientSecret?: string };
    salesforce: { clientId?: string; clientSecret?: string; loginUrl: string };
    pinterest: { clientId?: string; clientSecret?: string };
    snapchat: { clientId?: string; clientSecret?: string };
    reddit: { clientId?: string; clientSecret?: string };
    amazonAds: { clientId?: string; clientSecret?: string };
    adroll: { clientId?: string; clientSecret?: string };
  };
}

function parseSharedGoogleServiceAccount(raw?: string): { json: string | null; email: string | null } {
  const trimmed = raw?.trim();
  if (!trimmed) return { json: null, email: null };
  let decoded = trimmed;
  if (!trimmed.startsWith('{')) {
    try {
      const b64 = Buffer.from(trimmed, 'base64').toString('utf8').trim();
      if (b64.startsWith('{')) decoded = b64;
    } catch {
      // fall through to JSON.parse
    }
  }
  try {
    const parsed = JSON.parse(decoded) as { client_email?: string; private_key?: string };
    if (parsed.client_email && parsed.private_key) {
      return { json: decoded, email: String(parsed.client_email).trim() };
    }
  } catch {
    // Ignore malformed env var at boot; connector will report a helpful error when used
  }
  return { json: null, email: null };
}

export function loadConfig(): AppConfig {
  const port = Number(process.env.PORT || 3001);
  const rawAppUrl =
    process.env.APP_URL ||
    (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : `http://localhost:${port}`);
  const sharedSheetsSa = parseSharedGoogleServiceAccount(process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON);

  return {
    port,
    appUrl: rawAppUrl.replace(/\/+$/, ''),
    databaseUrl: process.env.DATABASE_URL?.trim() || null,
    pgliteDir: process.env.PGLITE_DIR?.trim() || './data/pglite',
    encryptionKey: process.env.ENCRYPTION_KEY?.trim() || null,
    adminPassword: process.env.ADMIN_PASSWORD?.trim() || null,
    superAdminEmail: process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase() || null,
    allowLegacyAdmin:
      process.env.ALLOW_LEGACY_ADMIN === 'true'
        ? true
        : process.env.ALLOW_LEGACY_ADMIN === 'false'
          ? false
          : process.env.NODE_ENV !== 'production',
    allowQueryApiKey: process.env.ALLOW_QUERY_API_KEY === 'true',
    sessionTtlDays: Math.min(Math.max(Number(process.env.SESSION_TTL_DAYS || 7), 1), 30),
    sessionIdleHours: Math.min(Math.max(Number(process.env.SESSION_IDLE_HOURS || 24), 1), 720),
    enableEmbeddedWorker: process.env.ENABLE_EMBEDDED_WORKER !== 'false',
    syncAlertWebhookUrl: process.env.SYNC_ALERT_WEBHOOK_URL?.trim() || null,
    webauthn: {
      rpId: process.env.WEBAUTHN_RP_ID?.trim() || undefined,
      rpName: process.env.WEBAUTHN_RP_NAME?.trim() || 'UNO Data',
      origin: process.env.WEBAUTHN_ORIGIN?.trim() || undefined,
    },
    piiHashKey: process.env.PII_HASH_KEY?.trim() || null,
    retention: {
      expiredAuthDays: Math.min(Math.max(Number(process.env.RETENTION_EXPIRED_AUTH_DAYS || 30), 1), 365),
      waitlistDays: Math.min(Math.max(Number(process.env.RETENTION_WAITLIST_DAYS || 365), 30), 1825),
    },
    email: {
      resendApiKey: process.env.RESEND_API_KEY?.trim() || null,
      fromEmail: process.env.RESEND_FROM_EMAIL?.trim() || 'UNO Data Reports <reports@unomarketing.net>',
    },
    googleSheetsServiceAccountJson: sharedSheetsSa.json,
    googleSheetsServiceAccountEmail: sharedSheetsSa.email,
    oauth: {
      meta: {
        clientId: (process.env.META_CLIENT_ID || process.env.META_APP_ID)?.trim(),
        clientSecret: (process.env.META_CLIENT_SECRET || process.env.META_APP_SECRET)?.trim(),
      },
      google: {
        clientId: process.env.GOOGLE_CLIENT_ID?.trim(),
        clientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim(),
        developerToken: process.env.GOOGLE_ADS_DEVELOPER_TOKEN?.trim(),
      },
      googleAuth: {
        clientId: (process.env.GOOGLE_AUTH_CLIENT_ID || process.env.GOOGLE_CLIENT_ID)?.trim(),
        clientSecret: (process.env.GOOGLE_AUTH_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET)?.trim(),
      },
      microsoftAds: {
        clientId: process.env.MICROSOFT_ADS_CLIENT_ID?.trim(),
        clientSecret: process.env.MICROSOFT_ADS_CLIENT_SECRET?.trim(),
        developerToken: process.env.MICROSOFT_ADS_DEVELOPER_TOKEN?.trim(),
      },
      tiktok: {
        appId: process.env.TIKTOK_APP_ID?.trim(),
        appSecret: process.env.TIKTOK_APP_SECRET?.trim(),
      },
      tiktokOrganic: {
        clientKey: (process.env.TIKTOK_ORGANIC_CLIENT_KEY || process.env.TIKTOK_CLIENT_KEY)?.trim(),
        clientSecret: (process.env.TIKTOK_ORGANIC_CLIENT_SECRET || process.env.TIKTOK_CLIENT_SECRET)?.trim(),
      },
      linkedin: {
        clientId: process.env.LINKEDIN_CLIENT_ID?.trim(),
        clientSecret: process.env.LINKEDIN_CLIENT_SECRET?.trim(),
      },
      linkedinOrganic: {
        clientId: process.env.LINKEDIN_ORGANIC_CLIENT_ID?.trim(),
        clientSecret: process.env.LINKEDIN_ORGANIC_CLIENT_SECRET?.trim(),
      },
      shopify: {
        clientId: process.env.SHOPIFY_CLIENT_ID?.trim(),
        clientSecret: process.env.SHOPIFY_CLIENT_SECRET?.trim(),
      },
      hubspot: {
        clientId: process.env.HUBSPOT_CLIENT_ID?.trim(),
        clientSecret: process.env.HUBSPOT_CLIENT_SECRET?.trim(),
      },
      salesforce: {
        clientId: process.env.SALESFORCE_CLIENT_ID?.trim(),
        clientSecret: process.env.SALESFORCE_CLIENT_SECRET?.trim(),
        loginUrl: (process.env.SALESFORCE_LOGIN_URL?.trim() || 'https://login.salesforce.com').replace(/\/+$/, ''),
      },
      pinterest: {
        clientId: process.env.PINTEREST_CLIENT_ID?.trim(),
        clientSecret: process.env.PINTEREST_CLIENT_SECRET?.trim(),
      },
      snapchat: {
        clientId: process.env.SNAPCHAT_CLIENT_ID?.trim(),
        clientSecret: process.env.SNAPCHAT_CLIENT_SECRET?.trim(),
      },
      reddit: {
        clientId: process.env.REDDIT_CLIENT_ID?.trim(),
        clientSecret: process.env.REDDIT_CLIENT_SECRET?.trim(),
      },
      amazonAds: {
        clientId: process.env.AMAZON_ADS_CLIENT_ID?.trim(),
        clientSecret: process.env.AMAZON_ADS_CLIENT_SECRET?.trim(),
      },
      adroll: {
        clientId: process.env.ADROLL_CLIENT_ID?.trim(),
        clientSecret: process.env.ADROLL_CLIENT_SECRET?.trim(),
      },
    },
  };
}

export function isOAuthConfigured(config: AppConfig, connectorId: ConnectorId): boolean {
  switch (connectorId) {
    case 'meta_ads':
    case 'meta_organic':
      return Boolean(config.oauth.meta.clientId && config.oauth.meta.clientSecret);
    case 'google_ads':
    case 'ga4':
    case 'google_search_console':
    case 'google_business_profile':
    case 'youtube_analytics':
    case 'dv360':
      return Boolean(config.oauth.google.clientId && config.oauth.google.clientSecret);
    case 'microsoft_ads':
      return Boolean(
        config.oauth.microsoftAds.clientId &&
          config.oauth.microsoftAds.clientSecret &&
          config.oauth.microsoftAds.developerToken
      );
    case 'tiktok_ads':
      return Boolean(config.oauth.tiktok.appId && config.oauth.tiktok.appSecret);
    case 'tiktok_organic':
      return Boolean(config.oauth.tiktokOrganic?.clientKey && config.oauth.tiktokOrganic?.clientSecret);
    case 'linkedin_ads':
      return Boolean(config.oauth.linkedin.clientId && config.oauth.linkedin.clientSecret);
    case 'linkedin_organic':
      return Boolean(
        (config.oauth.linkedinOrganic.clientId || config.oauth.linkedin.clientId) &&
          (config.oauth.linkedinOrganic.clientSecret || config.oauth.linkedin.clientSecret)
      );
    case 'pinterest_ads':
      return Boolean(config.oauth.pinterest.clientId && config.oauth.pinterest.clientSecret);
    case 'snapchat_ads':
      return Boolean(config.oauth.snapchat.clientId && config.oauth.snapchat.clientSecret);
    case 'reddit_ads':
      return Boolean(config.oauth.reddit.clientId && config.oauth.reddit.clientSecret);
    case 'amazon_ads':
    case 'amazon_dsp':
      return Boolean(config.oauth.amazonAds.clientId && config.oauth.amazonAds.clientSecret);
    case 'adroll':
      return Boolean(config.oauth.adroll.clientId && config.oauth.adroll.clientSecret);
    case 'shopify':
      return Boolean(config.oauth.shopify.clientId && config.oauth.shopify.clientSecret);
    case 'hubspot':
      return Boolean(config.oauth.hubspot.clientId && config.oauth.hubspot.clientSecret);
    case 'salesforce':
      return Boolean(config.oauth.salesforce.clientId && config.oauth.salesforce.clientSecret);
    case 'apple_ads':
    case 'stackadapt':
    case 'chatgpt_ads':
    case 'google_sheets_source':
    case 'the_trade_desk':
    case 'woocommerce':
    case 'stripe':
    case 'klaviyo':
    case 'mailchimp':
    case 'callrail':
    case 'invoca':
    case 'calltrackingmetrics':
    case 'siteimprove':
    case 'sfmc':
      return false;
  }
}

export function getOAuthSetupStatus(config: AppConfig) {
  return CONNECTOR_LIST.map((def) => ({
    connectorId: def.id,
    name: def.name,
    supportsOAuth: def.supportsOAuth,
    configured: isOAuthConfigured(config, def.id),
    requiredEnvVars: def.oauthEnvVars,
    missingEnvVars: def.oauthEnvVars.filter((v) => {
      if (v === 'META_CLIENT_ID') return !config.oauth.meta.clientId;
      if (v === 'META_CLIENT_SECRET') return !config.oauth.meta.clientSecret;
      if (v === 'TIKTOK_ORGANIC_CLIENT_KEY') return !config.oauth.tiktokOrganic?.clientKey;
      if (v === 'TIKTOK_ORGANIC_CLIENT_SECRET') return !config.oauth.tiktokOrganic?.clientSecret;
      if (v === 'LINKEDIN_ORGANIC_CLIENT_ID') {
        return !(config.oauth.linkedinOrganic.clientId || config.oauth.linkedin.clientId);
      }
      if (v === 'LINKEDIN_ORGANIC_CLIENT_SECRET') {
        return !(config.oauth.linkedinOrganic.clientSecret || config.oauth.linkedin.clientSecret);
      }
      return !process.env[v]?.trim();
    }),
    callbackUrl: def.supportsOAuth ? `${config.appUrl}/api/connections/oauth/${def.id}/callback` : null,
  }));
}
