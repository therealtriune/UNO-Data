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
  enableEmbeddedWorker: boolean;
  syncAlertWebhookUrl: string | null;
  email: {
    resendApiKey: string | null;
    fromEmail: string;
  };
  oauth: {
    meta: { clientId?: string; clientSecret?: string };
    google: { clientId?: string; clientSecret?: string; developerToken?: string };
    microsoftAds: { clientId?: string; clientSecret?: string; developerToken?: string };
    tiktok: { appId?: string; appSecret?: string };
    linkedin: { clientId?: string; clientSecret?: string };
    linkedinOrganic: { clientId?: string; clientSecret?: string };
    shopify: { clientId?: string; clientSecret?: string };
    hubspot: { clientId?: string; clientSecret?: string };
    salesforce: { clientId?: string; clientSecret?: string; loginUrl: string };
  };
}

export function loadConfig(): AppConfig {
  const port = Number(process.env.PORT || 3001);
  const rawAppUrl =
    process.env.APP_URL ||
    (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : `http://localhost:${port}`);

  return {
    port,
    appUrl: rawAppUrl.replace(/\/+$/, ''),
    databaseUrl: process.env.DATABASE_URL?.trim() || null,
    pgliteDir: process.env.PGLITE_DIR?.trim() || './data/pglite',
    encryptionKey: process.env.ENCRYPTION_KEY?.trim() || null,
    adminPassword: process.env.ADMIN_PASSWORD?.trim() || null,
    enableEmbeddedWorker: process.env.ENABLE_EMBEDDED_WORKER !== 'false',
    syncAlertWebhookUrl: process.env.SYNC_ALERT_WEBHOOK_URL?.trim() || null,
    email: {
      resendApiKey: process.env.RESEND_API_KEY?.trim() || null,
      fromEmail: process.env.RESEND_FROM_EMAIL?.trim() || 'UNO Data Reports <reports@unomarketing.net>',
    },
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
      microsoftAds: {
        clientId: process.env.MICROSOFT_ADS_CLIENT_ID?.trim(),
        clientSecret: process.env.MICROSOFT_ADS_CLIENT_SECRET?.trim(),
        developerToken: process.env.MICROSOFT_ADS_DEVELOPER_TOKEN?.trim(),
      },
      tiktok: {
        appId: process.env.TIKTOK_APP_ID?.trim(),
        appSecret: process.env.TIKTOK_APP_SECRET?.trim(),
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
    },
  };
}

export function isOAuthConfigured(config: AppConfig, connectorId: ConnectorId): boolean {
  switch (connectorId) {
    case 'meta_ads':
      return Boolean(config.oauth.meta.clientId && config.oauth.meta.clientSecret);
    case 'google_ads':
    case 'ga4':
    case 'google_search_console':
      return Boolean(config.oauth.google.clientId && config.oauth.google.clientSecret);
    case 'microsoft_ads':
      return Boolean(
        config.oauth.microsoftAds.clientId &&
          config.oauth.microsoftAds.clientSecret &&
          config.oauth.microsoftAds.developerToken
      );
    case 'tiktok_ads':
      return Boolean(config.oauth.tiktok.appId && config.oauth.tiktok.appSecret);
    case 'linkedin_ads':
      return Boolean(config.oauth.linkedin.clientId && config.oauth.linkedin.clientSecret);
    case 'linkedin_organic':
      return Boolean(
        (config.oauth.linkedinOrganic.clientId || config.oauth.linkedin.clientId) &&
          (config.oauth.linkedinOrganic.clientSecret || config.oauth.linkedin.clientSecret)
      );
    case 'shopify':
      return Boolean(config.oauth.shopify.clientId && config.oauth.shopify.clientSecret);
    case 'hubspot':
      return Boolean(config.oauth.hubspot.clientId && config.oauth.hubspot.clientSecret);
    case 'salesforce':
      return Boolean(config.oauth.salesforce.clientId && config.oauth.salesforce.clientSecret);
    case 'woocommerce':
    case 'stripe':
    case 'klaviyo':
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
