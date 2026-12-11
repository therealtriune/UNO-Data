import type { ConnectorId } from '../../shared/types.js';
import type { ConnectorAdapter } from './base.js';
import { metaAdsConnector } from './meta-ads.js';
import { googleAdsConnector } from './google-ads.js';
import { ga4Connector } from './ga4.js';
import { tiktokAdsConnector } from './tiktok-ads.js';
import { linkedinAdsConnector } from './linkedin-ads.js';
import { linkedinOrganicConnector } from './linkedin-organic.js';
import { shopifyConnector } from './shopify.js';
import { woocommerceConnector } from './woocommerce.js';
import { stripeConnector } from './stripe.js';
import { hubspotConnector } from './hubspot.js';
import { salesforceConnector } from './salesforce.js';

export const CONNECTOR_REGISTRY: Record<ConnectorId, ConnectorAdapter> = {
  meta_ads: metaAdsConnector,
  google_ads: googleAdsConnector,
  ga4: ga4Connector,
  tiktok_ads: tiktokAdsConnector,
  linkedin_ads: linkedinAdsConnector,
  linkedin_organic: linkedinOrganicConnector,
  shopify: shopifyConnector,
  woocommerce: woocommerceConnector,
  stripe: stripeConnector,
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
