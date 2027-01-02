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
import { mailchimpConnector } from './mailchimp.js';
import { metaOrganicConnector } from './meta-organic.js';
import { callrailConnector } from './callrail.js';
import { siteimproveConnector } from './siteimprove.js';
import { googleBusinessProfileConnector } from './google-business-profile.js';
import { youtubeAnalyticsConnector } from './youtube-analytics.js';
import { pinterestAdsConnector } from './pinterest-ads.js';
import { snapchatAdsConnector } from './snapchat-ads.js';
import { redditAdsConnector } from './reddit-ads.js';
import { amazonAdsConnector } from './amazon-ads.js';
import { amazonDspConnector } from './amazon-dsp.js';
import { appleAdsConnector } from './apple-ads.js';
import { adrollConnector } from './adroll.js';
import { stackadaptConnector } from './stackadapt.js';
import { chatgptAdsConnector } from './chatgpt-ads.js';
import { googleSheetsSourceConnector } from './google-sheets-source.js';
import { dv360Connector } from './dv360.js';
import { theTradeDeskConnector } from './the-trade-desk.js';
import { tiktokOrganicConnector } from './tiktok-organic.js';
import { invocaConnector } from './invoca.js';
import { calltrackingmetricsConnector } from './calltrackingmetrics.js';
import { hubspotConnector } from './hubspot.js';
import { salesforceConnector } from './salesforce.js';
import { sfmcConnector } from './sfmc.js';

export const CONNECTOR_REGISTRY: Record<ConnectorId, ConnectorAdapter> = {
  meta_ads: metaAdsConnector,
  meta_organic: metaOrganicConnector,
  google_ads: googleAdsConnector,
  microsoft_ads: microsoftAdsConnector,
  ga4: ga4Connector,
  google_search_console: googleSearchConsoleConnector,
  google_business_profile: googleBusinessProfileConnector,
  youtube_analytics: youtubeAnalyticsConnector,
  tiktok_ads: tiktokAdsConnector,
  tiktok_organic: tiktokOrganicConnector,
  linkedin_ads: linkedinAdsConnector,
  linkedin_organic: linkedinOrganicConnector,
  pinterest_ads: pinterestAdsConnector,
  snapchat_ads: snapchatAdsConnector,
  reddit_ads: redditAdsConnector,
  amazon_ads: amazonAdsConnector,
  amazon_dsp: amazonDspConnector,
  apple_ads: appleAdsConnector,
  adroll: adrollConnector,
  stackadapt: stackadaptConnector,
  chatgpt_ads: chatgptAdsConnector,
  google_sheets_source: googleSheetsSourceConnector,
  dv360: dv360Connector,
  the_trade_desk: theTradeDeskConnector,
  shopify: shopifyConnector,
  woocommerce: woocommerceConnector,
  stripe: stripeConnector,
  klaviyo: klaviyoConnector,
  mailchimp: mailchimpConnector,
  callrail: callrailConnector,
  invoca: invocaConnector,
  calltrackingmetrics: calltrackingmetricsConnector,
  siteimprove: siteimproveConnector,
  hubspot: hubspotConnector,
  salesforce: salesforceConnector,
  sfmc: sfmcConnector,
};

export function getConnectorAdapter(id: ConnectorId): ConnectorAdapter {
  const adapter = CONNECTOR_REGISTRY[id];
  if (!adapter) {
    throw new Error(`Unsupported connector: ${id}`);
  }
  return adapter;
}
