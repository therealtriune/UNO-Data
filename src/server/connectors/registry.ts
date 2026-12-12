import type { ConnectorId } from '../../shared/types.js';
import type { ConnectorAdapter } from './base.js';
import { metaAdsConnector } from './meta-ads.js';
import { googleAdsConnector } from './google-ads.js';
import { microsoftAdsConnector } from './microsoft-ads.js';
import { ga4Connector } from './ga4.js';
import { googleSearchConsoleConnector } from './google-search-console.js';
import { tiktokAdsConnector } from './tiktok-ads.js';
import { linkedinAdsConnector } from './linkedin-ads.js';
import { linkedinOrganicConnector } from './linkedin-organic.js';
import { shopifyConnector } from './shopify.js';
import { woocommerceConnector } from './woocommerce.js';
import { stripeConnector } from './stripe.js';
import { klaviyoConnector } from './klaviyo.js';
import { hubspotConnector } from './hubspot.js';
import { salesforceConnector } from './salesforce.js';

export const CONNECTOR_REGISTRY: Record<ConnectorId, ConnectorAdapter> = {
  meta_ads: metaAdsConnector,
  google_ads: googleAdsConnector,
  microsoft_ads: microsoftAdsConnector,
  ga4: ga4Connector,
  google_search_console: googleSearchConsoleConnector,
  tiktok_ads: tiktokAdsConnector,
  linkedin_ads: linkedinAdsConnector,
  linkedin_organic: linkedinOrganicConnector,
  shopify: shopifyConnector,
  woocommerce: woocommerceConnector,
  stripe: stripeConnector,
  klaviyo: klaviyoConnector,
  hubspot: hubspotConnector,
  salesforce: salesforceConnector,
};

export function getConnectorAdapter(id: ConnectorId): ConnectorAdapter {
  const adapter = CONNECTOR_REGISTRY[id];
  if (!adapter) {
    throw new Error(`Unsupported connector: ${id}`);
  }
  return adapter;
}
