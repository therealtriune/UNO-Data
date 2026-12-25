/**
 * Field catalog for the UNO Data Looker Studio connector.
 *
 * Field IDs intentionally mirror Windsor.ai's Looker Studio field IDs (spend, ctr, cpc,
 * actions_lead, adset_name, ...) so an existing Windsor-based report can switch its data
 * source to UNO Data without any red "missing field" errors. Generic cross-platform IDs
 * (leads, conversions, engagements, ...) sit alongside them for blended reporting.
 *
 * Three kinds of fields:
 *  - Fetched dimensions/metrics: `base` points at a FIELD_CATALOG id the query service returns
 *    (optionally with a `transform` applied, e.g. date -> month).
 *  - Calculated metrics: `formula` is a Looker Studio formula over other connector field IDs.
 *    Ratios are calculated (SUM(x)/SUM(y)) so they re-aggregate correctly at any grain,
 *    which is something pre-computed per-row ratios can never do.
 *
 * The Apps Script connector downloads this list at runtime (GET /api/v1/connector/schema),
 * so adding a field here ships to every Looker report without redeploying the script.
 */

export type LookerFieldType =
  | 'TEXT'
  | 'YEAR_MONTH_DAY'
  | 'YEAR_MONTH'
  | 'YEAR_WEEK'
  | 'YEAR'
  | 'DAY_OF_WEEK'
  | 'NUMBER'
  | 'CURRENCY_USD'
  | 'PERCENT';

export type LookerFieldTransform =
  | 'platform_name'
  | 'year_month'
  | 'year_week'
  | 'year'
  | 'day_of_week'
  | 'week_day'
  | 'day_of_month';

export type LookerBreakdownType = 'age_gender' | 'device';

export interface LookerConnectorField {
  id: string;
  name: string;
  description: string;
  group: string;
  conceptType: 'DIMENSION' | 'METRIC';
  type: LookerFieldType;
  /** Underlying query-service field for fetched fields. */
  base?: string;
  transform?: LookerFieldTransform;
  /** Looker Studio calculated-field formula (connector field IDs prefixed with $). */
  formula?: string;
  /** Breakdown table backing for breakdown dimensions (routed to queryBreakdowns). */
  breakdownType?: LookerBreakdownType;
  breakdownField?: 'dimension_1' | 'dimension_2';
}

const G_TIME = 'Time';
const G_ACCOUNT = 'Platform & Account';
const G_STRUCTURE = 'Campaign Structure';
const G_DEMO = 'Demographics';
const G_BREAKDOWNS = 'Breakdowns';
const G_COST = 'Cost & Delivery';
const G_CLICKS = 'Clicks & Traffic';
const G_ENGAGE = 'Engagement';
const G_VIDEO = 'Video';
const G_CONV = 'Conversions & Leads';
const G_ECOM = 'Ecommerce';
const G_WEB = 'Web Analytics & Messaging';
const G_RATES = 'Rates & Costs';

function dim(
  id: string,
  name: string,
  base: string,
  group: string,
  description: string,
  type: LookerFieldType = 'TEXT',
  transform?: LookerFieldTransform
): LookerConnectorField {
  return { id, name, description, group, conceptType: 'DIMENSION', type, base, ...(transform ? { transform } : {}) };
}

function bdim(
  id: string,
  name: string,
  breakdownType: LookerBreakdownType,
  breakdownField: 'dimension_1' | 'dimension_2',
  group: string,
  description: string,
  type: LookerFieldType = 'TEXT'
): LookerConnectorField {
  return { id, name, description, group, conceptType: 'DIMENSION', type, breakdownType, breakdownField };
}

function met(
  id: string,
  name: string,
  base: string,
  group: string,
  description: string,
  type: LookerFieldType = 'NUMBER'
): LookerConnectorField {
  return { id, name, description, group, conceptType: 'METRIC', type, base };
}

function calc(
  id: string,
  name: string,
  formula: string,
  type: LookerFieldType,
  description: string,
  group: string = G_RATES
): LookerConnectorField {
  return { id, name, description, group, conceptType: 'METRIC', type, formula };
}

const ratio = (num: string, den: string, scale = '') => `SUM($${num}) / SUM($${den})${scale}`;

export const LOOKER_CONNECTOR_FIELDS: LookerConnectorField[] = [
  // ---------------------------------------------------------------- Time
  dim('date', 'Date', 'date', G_TIME, 'Calendar date of the activity.', 'YEAR_MONTH_DAY'),
  dim('day', 'Day', 'date', G_TIME, 'Daily breakdown by calendar date (same as Date).', 'YEAR_MONTH_DAY'),
  dim('day_of_week', 'Day of Week', 'date', G_TIME, 'Day of the week (Sunday through Saturday).', 'DAY_OF_WEEK', 'day_of_week'),
  dim('week_day', 'Weekday (Number + Name)', 'date', G_TIME, 'Weekday numbered 0 Sunday through 6 Saturday (Windsor-compatible).', 'TEXT', 'week_day'),
  dim('day_of_month', 'Day of Month', 'date', G_TIME, 'Day number of the month (01 to 31).', 'TEXT', 'day_of_month'),
  dim('week', 'Week', 'date', G_TIME, 'ISO year and week of the activity.', 'YEAR_WEEK', 'year_week'),
  dim('month', 'Month', 'date', G_TIME, 'Year and month of the activity.', 'YEAR_MONTH', 'year_month'),
  dim('year', 'Year', 'date', G_TIME, 'Year of the activity.', 'YEAR', 'year'),

  // ---------------------------------------------------------------- Platform & Account
  dim('platform', 'Platform', 'source', G_ACCOUNT, 'Friendly platform name, e.g. Meta Ads or Google Ads.', 'TEXT', 'platform_name'),
  dim('source', 'Source', 'source', G_ACCOUNT, 'Platform key, e.g. meta_ads, google_ads, linkedin_ads.'),
  dim('datasource', 'Data Source', 'source', G_ACCOUNT, 'Platform key (same as Source).'),
  dim('channel', 'Channel', 'channel', G_ACCOUNT, 'Marketing channel grouping.'),
  dim('client_name', 'Client', 'client_name', G_ACCOUNT, 'Client assigned to the connected account in UNO Data.'),
  dim('account_id', 'Account ID', 'account_id', G_ACCOUNT, 'Ad account, property, or page ID.'),
  dim('account_name', 'Account Name', 'account_name', G_ACCOUNT, 'Ad account, property, or page name.'),
  dim('account_currency', 'Account currency', 'currency', G_ACCOUNT, 'Currency the account reports in.'),
  dim('currency', 'Currency', 'currency', G_ACCOUNT, 'Currency of the cost and revenue values.'),

  // ---------------------------------------------------------------- Campaign structure
  dim('campaign', 'Campaign', 'campaign', G_STRUCTURE, 'Campaign name.'),
  dim('campaign_id', 'Campaign ID', 'campaign_id', G_STRUCTURE, 'Campaign ID.'),
  dim('campaign_group', 'Campaign Group', 'campaign_group', G_STRUCTURE, 'LinkedIn campaign group.'),
  dim('campaign_objective', 'Campaign Objective', 'objective', G_STRUCTURE, 'Campaign objective.'),
  dim('objective', 'Objective', 'objective', G_STRUCTURE, 'Campaign objective.'),
  dim('buying_type', 'Buying Type', 'buying_type', G_STRUCTURE, 'Buying type, e.g. AUCTION.'),
  dim('adset_name', 'Ad Set Name', 'adgroup_name', G_STRUCTURE, 'Ad set (Meta) or ad group name.'),
  dim('adset_id', 'Ad Set ID', 'adgroup_id', G_STRUCTURE, 'Ad set (Meta) or ad group ID.'),
  dim('adgroup_name', 'Ad Group Name', 'adgroup_name', G_STRUCTURE, 'Ad group or ad set name.'),
  dim('adgroup_id', 'Ad Group ID', 'adgroup_id', G_STRUCTURE, 'Ad group or ad set ID.'),
  dim('ad_name', 'Ad Name', 'ad_name', G_STRUCTURE, 'Ad name.'),
  dim('ad_id', 'Ad ID', 'ad_id', G_STRUCTURE, 'Ad ID.'),

  // ---------------------------------------------------------------- Demographics
  bdim('age', 'Age', 'age_gender', 'dimension_1', G_DEMO, 'Audience age bracket (e.g. 18-24, 25-34). Requires granular breakdowns enabled on the connection.'),
  bdim('gender', 'Gender', 'age_gender', 'dimension_2', G_DEMO, 'Audience gender (e.g. female, male, unknown). Requires granular breakdowns enabled on the connection.'),

  // ---------------------------------------------------------------- Breakdowns
  bdim('device', 'Device', 'device', 'dimension_1', G_BREAKDOWNS, 'Device category or platform (e.g. mobile_app, mobile_web, desktop, tablet). Requires granular breakdowns enabled on the connection.'),

  // ---------------------------------------------------------------- Cost & delivery
  met('spend', 'Amount Spent', 'spend', G_COST, 'Total ad spend.', 'CURRENCY_USD'),
  met('totalcost', 'Total Cost', 'spend', G_COST, 'Total ad spend (same as Amount Spent).', 'CURRENCY_USD'),
  met('impressions', 'Impressions', 'impressions', G_COST, 'Times your ads or posts were shown.'),
  met('reach', 'Reach', 'reach', G_COST, 'People reached. Summed across days, so it can exceed true unique reach.'),

  // ---------------------------------------------------------------- Clicks & traffic
  met('clicks', 'Clicks', 'clicks', G_CLICKS, 'All clicks.'),
  met('unique_clicks', 'Unique Clicks', 'unique_clicks', G_CLICKS, 'People who clicked.'),
  met('link_clicks', 'Link Clicks', 'link_clicks', G_CLICKS, 'Clicks on ad links (Meta inline link clicks, LinkedIn landing page clicks).'),
  met('actions_link_click', 'Actions Link Clicks', 'link_clicks', G_CLICKS, 'Link clicks (same as Link Clicks).'),
  met('inline_link_clicks', 'Inline Link Clicks', 'link_clicks', G_CLICKS, 'Link clicks (same as Link Clicks).'),
  met('outbound_clicks', 'Outbound Clicks (All Platforms)', 'outbound_clicks', G_CLICKS, 'Clicks that took people off the platform.'),
  met('outbound_clicks_outbound_click', 'Outbound Clicks', 'outbound_clicks', G_CLICKS, 'Clicks that took people off Meta.'),
  met('landing_page_views', 'Landing Page Views (All Platforms)', 'landing_page_views', G_CLICKS, 'Landing page loads after an ad click.'),
  met('actions_landing_page_view', 'Landing Page Views', 'landing_page_views', G_CLICKS, 'Landing page loads after an ad click.'),

  // ---------------------------------------------------------------- Engagement
  met('engagements', 'Engagements', 'engagements', G_ENGAGE, 'Total engagements (post engagement on Meta).'),
  met('actions_post_engagement', 'Post Engagement', 'engagements', G_ENGAGE, 'Total post engagement.'),
  met('actions_page_engagement', 'Page Engagement', 'engagements', G_ENGAGE, 'Total engagement (same as Post Engagement).'),
  met('reactions', 'Reactions', 'reactions', G_ENGAGE, 'Reactions and likes on posts and ads.'),
  met('actions_post_reaction', 'Post Reactions', 'reactions', G_ENGAGE, 'Reactions on posts and ads.'),
  met('comments', 'Comments', 'comments', G_ENGAGE, 'Comments on posts and ads.'),
  met('actions_comment', 'Post Comments', 'comments', G_ENGAGE, 'Comments on posts and ads.'),
  met('shares', 'Shares', 'shares', G_ENGAGE, 'Shares of posts and ads.'),
  met('actions_post', 'Actions Post Shares', 'shares', G_ENGAGE, 'Shares of posts and ads.'),
  met('saves', 'Saves', 'saves', G_ENGAGE, 'Post saves.'),
  met('actions_onsite_conversion_post_save', 'Post Saves', 'saves', G_ENGAGE, 'Post saves.'),
  met('follows', 'Follows', 'follows', G_ENGAGE, 'Page likes or follows gained.'),
  met('actions_like', 'Page Likes', 'follows', G_ENGAGE, 'Page likes gained.'),
  met('company_page_clicks', 'Company Page Clicks', 'company_page_clicks', G_ENGAGE, 'LinkedIn company page clicks.'),
  met('other_engagements', 'Other Engagements', 'other_engagements', G_ENGAGE, 'Other social actions (LinkedIn).'),

  // ---------------------------------------------------------------- Video
  met('video_views', 'Video Views', 'video_views', G_VIDEO, '3-second video plays (Meta) or video views.'),
  met('actions_video_view', '3-Second Video Plays', 'video_views', G_VIDEO, '3-second video plays.'),
  met('video_play_actions_video_view', 'Video Plays', 'video_views', G_VIDEO, 'Video plays.'),
  met('video_thruplays', 'ThruPlays', 'video_thruplays', G_VIDEO, 'Plays to completion or at least 15 seconds.'),
  met('video_thruplay_watched_actions_video_view', 'ThruPlay actions', 'video_thruplays', G_VIDEO, 'Plays to completion or at least 15 seconds.'),
  met('video_p25', 'Video Watched 25%', 'video_p25', G_VIDEO, 'Plays reaching 25%.'),
  met('video_p50', 'Video Watched 50%', 'video_p50', G_VIDEO, 'Plays reaching 50%.'),
  met('video_p75', 'Video Watched 75%', 'video_p75', G_VIDEO, 'Plays reaching 75%.'),
  met('video_p100', 'Video Watched 100%', 'video_p100', G_VIDEO, 'Plays reaching 100%.'),
  met('video_p25_watched_actions_video_view', 'Video Watched at 25 percent', 'video_p25', G_VIDEO, 'Plays reaching 25%.'),
  met('video_p50_watched_actions_video_view', 'Video Watched at 50 percent', 'video_p50', G_VIDEO, 'Plays reaching 50%.'),
  met('video_p75_watched_actions_video_view', 'Video Watched at 75 percent', 'video_p75', G_VIDEO, 'Plays reaching 75%.'),
  met('video_p100_watched_actions_video_view', 'Video Watched at 100 percent', 'video_p100', G_VIDEO, 'Plays reaching 100%.'),

  // ---------------------------------------------------------------- Conversions & leads
  met('leads', 'Leads (All Platforms)', 'leads', G_CONV, 'Leads from every platform (Meta leads, LinkedIn lead form submits, CRM contacts).'),
  met('actions_lead', 'Leads', 'leads', G_CONV, 'Leads (uses the lead event set on the connection).'),
  met('actions_onsite_conversion_lead_grouped', 'On-Facebook Leads', 'leads', G_CONV, 'Same value as Leads (uses the lead event set on the connection).'),
  met('actions_leadgen_grouped', 'Instant Form Leads', 'leads', G_CONV, 'Same value as Leads (uses the lead event set on the connection).'),
  met('actions_offsite_conversion_fb_pixel_lead', 'Website Leads', 'leads', G_CONV, 'Same value as Leads (uses the lead event set on the connection).'),
  met('lead_form_opens', 'Lead Form Opens', 'lead_form_opens', G_CONV, 'LinkedIn lead form opens.'),
  met('conversions', 'Conversions', 'conversions', G_CONV, 'Conversions (uses the conversion event set on the connection).'),
  met('post_click_conversions', 'Post-Click Conversions', 'post_click_conversions', G_CONV, 'Conversions after an ad click (LinkedIn).'),
  met('post_view_conversions', 'Post-View Conversions', 'post_view_conversions', G_CONV, 'Conversions after an ad view (LinkedIn).'),
  met('complete_registration', 'Registrations', 'complete_registration', G_CONV, 'Completed registrations.'),
  met('actions_complete_registration', 'Registrations Completed', 'complete_registration', G_CONV, 'Completed registrations.'),

  // ---------------------------------------------------------------- Ecommerce
  met('revenue', 'Revenue', 'revenue', G_ECOM, 'Conversion value or revenue.', 'CURRENCY_USD'),
  met('actions_purchase', 'Action Purchase', 'conversions', G_ECOM, 'Purchases (same as Conversions).'),
  met('action_values_purchase', 'Action Values Purchase', 'revenue', G_ECOM, 'Purchase value (same as Revenue).', 'CURRENCY_USD'),
  met('add_to_cart', 'Add to Cart', 'add_to_cart', G_ECOM, 'Adds to cart.'),
  met('actions_add_to_cart', 'Adds to Cart', 'add_to_cart', G_ECOM, 'Adds to cart.'),
  met('initiate_checkout', 'Initiate Checkout', 'initiate_checkout', G_ECOM, 'Checkouts started.'),
  met('actions_initiate_checkout', 'Checkouts Initiated', 'initiate_checkout', G_ECOM, 'Checkouts started.'),

  // ---------------------------------------------------------------- Web analytics & messaging
  met('sessions', 'Sessions', 'sessions', G_WEB, 'Website sessions (GA4).'),
  met('users', 'Users', 'users', G_WEB, 'Active users (GA4).'),
  met('pageviews', 'Pageviews', 'pageviews', G_WEB, 'Page or screen views.'),
  met('messaging_conversations', 'Messaging Conversations', 'messaging_conversations', G_WEB, 'Messaging conversations started.'),
  met('actions_onsite_conversion_messaging_conversation_started_7d', 'Messaging conversation started', 'messaging_conversations', G_WEB, 'Messaging conversations started.'),
  met('sends', 'Message Sends', 'sends', G_WEB, 'LinkedIn message ad sends.'),
  met('opens', 'Message Opens', 'opens', G_WEB, 'LinkedIn message ad opens.'),

  // ---------------------------------------------------------------- Calculated rates & costs
  calc('frequency', 'Frequency', ratio('impressions', 'reach'), 'NUMBER', 'Impressions per person reached.', G_COST),
  calc('ctr', 'CTR', ratio('clicks', 'impressions'), 'PERCENT', 'Clicks / Impressions.'),
  calc('unique_ctr', 'Unique CTR', ratio('unique_clicks', 'reach'), 'PERCENT', 'Unique Clicks / Reach.'),
  calc('link_ctr', 'Link CTR', ratio('link_clicks', 'impressions'), 'PERCENT', 'Link Clicks / Impressions.'),
  calc('inline_link_click_ctr', 'Inline Link Click CTR', ratio('link_clicks', 'impressions'), 'PERCENT', 'Link Clicks / Impressions.'),
  calc('outbound_clicks_ctr_outbound_click', 'Outbound CTR', ratio('outbound_clicks', 'impressions'), 'PERCENT', 'Outbound Clicks / Impressions.'),
  calc('cpc', 'CPC', ratio('spend', 'clicks'), 'CURRENCY_USD', 'Amount Spent / Clicks.'),
  calc('cost_per_unique_click', 'Cost per Unique Clicks', ratio('spend', 'unique_clicks'), 'CURRENCY_USD', 'Amount Spent / Unique Clicks.'),
  calc('cost_per_action_type_link_click', 'Cost per Link Clicks', ratio('spend', 'link_clicks'), 'CURRENCY_USD', 'Amount Spent / Link Clicks.'),
  calc('cost_per_inline_link_click', 'Cost per Inline Link Click', ratio('spend', 'link_clicks'), 'CURRENCY_USD', 'Amount Spent / Link Clicks.'),
  calc('cost_per_outbound_click_outbound_click', 'Cost per Outbound Clicks', ratio('spend', 'outbound_clicks'), 'CURRENCY_USD', 'Amount Spent / Outbound Clicks.'),
  calc('cpm', 'CPM', ratio('spend', 'impressions', ' * 1000'), 'CURRENCY_USD', 'Cost per 1,000 impressions.'),
  calc('cpp', 'Cost per 1,000 People Reached', ratio('spend', 'reach', ' * 1000'), 'CURRENCY_USD', 'Cost per 1,000 people reached.'),
  calc('cost_per_action_type_landing_page_view', 'Cost per Landing Page Views', ratio('spend', 'landing_page_views'), 'CURRENCY_USD', 'Amount Spent / Landing Page Views.'),
  calc('lpv_rate', 'Click to Landing Page View Rate', ratio('landing_page_views', 'link_clicks'), 'PERCENT', 'Landing Page Views / Link Clicks.'),
  calc('cost_per_action_type_lead', 'Cost per Leads', ratio('spend', 'leads'), 'CURRENCY_USD', 'Amount Spent / Leads.'),
  calc('cost_per_action_type_onsite_conversion_lead_grouped', 'Cost per On-Facebook Leads', ratio('spend', 'leads'), 'CURRENCY_USD', 'Amount Spent / Leads.'),
  calc('cpl', 'CPL', ratio('spend', 'leads'), 'CURRENCY_USD', 'Cost per lead.'),
  calc('lead_rate', 'Lead Conversion Rate', ratio('leads', 'clicks'), 'PERCENT', 'Leads / Clicks.'),
  calc('cpa', 'CPA', ratio('spend', 'conversions'), 'CURRENCY_USD', 'Cost per conversion.'),
  calc('cost_per_conversion', 'Cost per Conversion', ratio('spend', 'conversions'), 'CURRENCY_USD', 'Amount Spent / Conversions.'),
  calc('cost_per_action_type_purchase', 'Cost per Purchase', ratio('spend', 'conversions'), 'CURRENCY_USD', 'Amount Spent / Purchases.'),
  calc('conversion_rate', 'Conversion Rate', ratio('conversions', 'clicks'), 'PERCENT', 'Conversions / Clicks.'),
  calc('roas', 'ROAS', ratio('revenue', 'spend'), 'NUMBER', 'Revenue / Amount Spent.'),
  calc('purchase_roas_omni_purchase', 'Purchase ROAS', ratio('revenue', 'spend'), 'NUMBER', 'Purchase value / Amount Spent.'),
  calc('aov', 'Average Order Value', ratio('revenue', 'conversions'), 'CURRENCY_USD', 'Revenue / Conversions.'),
  calc('cost_per_action_type_add_to_cart', 'Cost per Adds to Cart', ratio('spend', 'add_to_cart'), 'CURRENCY_USD', 'Amount Spent / Adds to Cart.'),
  calc('cost_per_action_type_initiate_checkout', 'Cost per Checkouts Initiated', ratio('spend', 'initiate_checkout'), 'CURRENCY_USD', 'Amount Spent / Checkouts Initiated.'),
  calc('cost_per_action_type_complete_registration', 'Cost per Registrations Completed', ratio('spend', 'complete_registration'), 'CURRENCY_USD', 'Amount Spent / Registrations.'),
  calc('engagement_rate', 'Engagement Rate', ratio('engagements', 'impressions'), 'PERCENT', 'Engagements / Impressions.'),
  calc('cost_per_action_type_post_engagement', 'Cost per Post Engagement', ratio('spend', 'engagements'), 'CURRENCY_USD', 'Amount Spent / Post Engagement.'),
  calc('cost_per_follow', 'Cost per Follow', ratio('spend', 'follows'), 'CURRENCY_USD', 'Amount Spent / Follows.'),
  calc('hook_rate', 'Hook Rate', ratio('video_views', 'impressions'), 'PERCENT', '3-second video plays / Impressions.'),
  calc('thruplay_rate', 'ThruPlay Rate', ratio('video_thruplays', 'impressions'), 'PERCENT', 'ThruPlays / Impressions.'),
  calc('video_completion_rate', 'Video Completion Rate', ratio('video_p100', 'video_views'), 'PERCENT', 'Plays reaching 100% / Video Views.'),
  calc('cost_per_action_type_video_view', 'Cost per 3-Second Video Plays', ratio('spend', 'video_views'), 'CURRENCY_USD', 'Amount Spent / 3-second plays.'),
  calc('cost_per_thruplay_video_view', 'Cost per ThruPlays', ratio('spend', 'video_thruplays'), 'CURRENCY_USD', 'Amount Spent / ThruPlays.'),
  calc('cost_per_messaging_conversation', 'Cost per Messaging Conversation', ratio('spend', 'messaging_conversations'), 'CURRENCY_USD', 'Amount Spent / Messaging Conversations.'),
  calc('cost_per_session', 'Cost per Session', ratio('spend', 'sessions'), 'CURRENCY_USD', 'Amount Spent / Sessions.'),
  calc('pages_per_session', 'Pages per Session', ratio('pageviews', 'sessions'), 'NUMBER', 'Pageviews / Sessions.'),
];

export const LOOKER_CONNECTOR_FIELD_MAP: ReadonlyMap<string, LookerConnectorField> = new Map(
  LOOKER_CONNECTOR_FIELDS.map((f) => [f.id, f])
);

/** Formula field IDs referenced via $id. */
export function formulaDependencies(formula: string): string[] {
  return Array.from(new Set(Array.from(formula.matchAll(/\$([a-z0-9_]+)/gi)).map((m) => m[1])));
}

/** Special platform selections understood by the connector data endpoint. */
export const LOOKER_PLATFORM_ALL_PAID = '__paid__';
export const LOOKER_PLATFORM_ALL = '__all__';
