/**
 * UNO Data — All Your Data In One Place
 * Looker Studio Community Connector for UNO Marketing Creative.
 *
 * Deployment:
 * 1. Open https://script.google.com and create a new Apps Script project ("UNO Data").
 * 2. Paste this file into Code.gs.
 * 3. In Project Settings (gear icon), check "Show appsscript.json manifest file in editor",
 *    then paste appsscript.json from UNO Data > Destinations.
 * 4. Click Deploy > Test deployments > Copy the Deployment ID (or click the Looker Studio link).
 */

var cc = DataStudioApp.createCommunityConnector();

function isAdminUser() {
  return true;
}

function getAuthType() {
  return cc.newAuthTypeResponse()
    .setAuthType(cc.AuthType.NONE)
    .build();
}

function getConfig() {
  var config = cc.getConfig();

  config.newInfo()
    .setId('instructions')
    .setText('UNO Data — All Your Data In One Place. Connect your Meta Ads, Google Ads, GA4, TikTok, LinkedIn, Shopify, Stripe, HubSpot, and Salesforce data directly inside Looker Studio.');

  config.newTextInput()
    .setId('baseUrl')
    .setName('UNO Data Base URL')
    .setHelpText('Your UNO Data URL without trailing slash (default: https://data.unomarketing.net).')
    .setPlaceholder('https://data.unomarketing.net');

  config.newTextInput()
    .setId('apiKey')
    .setName('API Key')
    .setHelpText('Generate a read-only API key in UNO Data > API Keys & Settings.')
    .setPlaceholder('uno_live_...');

  config.newSelectSingle()
    .setId('dataset')
    .setName('Dataset')
    .setHelpText('Choose Daily Campaigns & Metrics (/api/v1/all) or Breakdowns (/api/v1/breakdowns for Geo, Device, Placement, Demographics, Search Terms & Content).')
    .addOption(config.newOptionBuilder().setLabel('Daily Metrics & Campaigns').setValue('metrics'))
    .addOption(config.newOptionBuilder().setLabel('Breakdowns (Geo, Device, Placement, Search Terms, Content)').setValue('breakdowns'));

  config.newTextInput()
    .setId('breakdownType')
    .setName('Breakdown Type (Only for Breakdowns dataset)')
    .setHelpText('Optional: geo, device, placement, age_gender, search_term, or content (leave blank for all).')
    .setPlaceholder('geo,device,content');

  config.newTextInput()
    .setId('sources')
    .setName('Platforms Filter (Optional)')
    .setHelpText('Comma-separated platforms (e.g. meta_ads,google_ads,ga4,tiktok_ads,linkedin_ads) or leave blank for all.')
    .setPlaceholder('all');

  config.newTextInput()
    .setId('clients')
    .setName('Client Filter (Optional)')
    .setHelpText('Comma-separated Client Names (e.g. Keck Medicine USC) to scope this Looker Studio source to specific clients.')
    .setPlaceholder('All clients');

  config.newTextInput()
    .setId('accounts')
    .setName('Accounts Filter (Optional)')
    .setHelpText('Comma-separated Account IDs or Account Names to scope this report to specific client accounts, or leave blank for all.')
    .setPlaceholder('All connected accounts');

  config.setDateRangeRequired(true);
  return config.build();
}

function getFields(dataset) {
  var fields = cc.getFields();
  var types = cc.FieldType;
  var aggregations = cc.AggregationType;

  if (dataset === 'breakdowns') {
    fields.newDimension().setId('date').setName('Date').setType(types.YEAR_MONTH_DAY);
    fields.newDimension().setId('client_name').setName('Client Name').setType(types.TEXT);
    fields.newDimension().setId('source').setName('Source').setType(types.TEXT);
    fields.newDimension().setId('account_id').setName('Account ID').setType(types.TEXT);
    fields.newDimension().setId('account_name').setName('Account Name').setType(types.TEXT);
    fields.newDimension().setId('breakdown_type').setName('Breakdown Type').setType(types.TEXT);
    fields.newDimension().setId('dimension_1').setName('Segment 1 (Country / Device / Query / Post)').setType(types.TEXT);
    fields.newDimension().setId('dimension_2').setName('Segment 2 (Region / Position / Gender / URL)').setType(types.TEXT);
    fields.newDimension().setId('thumbnail_url').setName('Thumbnail URL').setType(types.URL);
    fields.newDimension().setId('campaign').setName('Campaign / Format').setType(types.TEXT);
    fields.newDimension().setId('currency').setName('Currency').setType(types.TEXT);

    fields.newMetric().setId('spend').setName('Spend').setType(types.CURRENCY_USD).setAggregation(aggregations.SUM);
    fields.newMetric().setId('impressions').setName('Impressions').setType(types.NUMBER).setAggregation(aggregations.SUM);
    fields.newMetric().setId('reach').setName('Reach').setType(types.NUMBER).setAggregation(aggregations.SUM);
    fields.newMetric().setId('clicks').setName('Clicks').setType(types.NUMBER).setAggregation(aggregations.SUM);
    fields.newMetric().setId('conversions').setName('Conversions').setType(types.NUMBER).setAggregation(aggregations.SUM);
    fields.newMetric().setId('revenue').setName('Revenue').setType(types.CURRENCY_USD).setAggregation(aggregations.SUM);
    fields.newMetric().setId('leads').setName('Leads').setType(types.NUMBER).setAggregation(aggregations.SUM);
    fields.newMetric().setId('sessions').setName('Sessions').setType(types.NUMBER).setAggregation(aggregations.SUM);
    fields.newMetric().setId('users').setName('Users').setType(types.NUMBER).setAggregation(aggregations.SUM);
    fields.newMetric().setId('pageviews').setName('Pageviews').setType(types.NUMBER).setAggregation(aggregations.SUM);
    fields.newMetric().setId('engagements').setName('Engagements').setType(types.NUMBER).setAggregation(aggregations.SUM);
    fields.newMetric().setId('reactions').setName('Reactions / Likes').setType(types.NUMBER).setAggregation(aggregations.SUM);
    fields.newMetric().setId('comments').setName('Comments').setType(types.NUMBER).setAggregation(aggregations.SUM);
    fields.newMetric().setId('shares').setName('Shares').setType(types.NUMBER).setAggregation(aggregations.SUM);
    fields.newMetric().setId('video_views').setName('Video Views').setType(types.NUMBER).setAggregation(aggregations.SUM);
    fields.newMetric().setId('avg_position').setName('Avg Search Position').setType(types.NUMBER).setAggregation(aggregations.AVG);
    return fields;
  }

  fields.newDimension().setId('date').setName('Date').setType(types.YEAR_MONTH_DAY);
  fields.newDimension().setId('client_name').setName('Client Name').setType(types.TEXT);
  fields.newDimension().setId('source').setName('Source').setType(types.TEXT);
  fields.newDimension().setId('channel').setName('Channel').setType(types.TEXT);
  fields.newDimension().setId('account_id').setName('Account ID').setType(types.TEXT);
  fields.newDimension().setId('account_name').setName('Account Name').setType(types.TEXT);
  fields.newDimension().setId('campaign_group').setName('Campaign Group').setType(types.TEXT);
  fields.newDimension().setId('campaign_id').setName('Campaign ID').setType(types.TEXT);
  fields.newDimension().setId('campaign').setName('Campaign').setType(types.TEXT);
  fields.newDimension().setId('objective').setName('Objective').setType(types.TEXT);
  fields.newDimension().setId('buying_type').setName('Buying Type').setType(types.TEXT);
  fields.newDimension().setId('adgroup_id').setName('Ad Set / Group ID').setType(types.TEXT);
  fields.newDimension().setId('adgroup_name').setName('Ad Set / Group').setType(types.TEXT);
  fields.newDimension().setId('ad_id').setName('Ad ID').setType(types.TEXT);
  fields.newDimension().setId('ad_name').setName('Ad Name').setType(types.TEXT);
  fields.newDimension().setId('currency').setName('Currency').setType(types.TEXT);

  fields.newMetric().setId('spend').setName('Spend').setType(types.CURRENCY_USD).setAggregation(aggregations.SUM);
  fields.newMetric().setId('impressions').setName('Impressions').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('reach').setName('Reach').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('frequency').setName('Frequency').setType(types.NUMBER).setFormula('SUM($impressions) / SUM($reach)');
  fields.newMetric().setId('clicks').setName('Clicks').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('unique_clicks').setName('Unique Clicks').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('link_clicks').setName('Link Clicks').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('outbound_clicks').setName('Outbound Clicks').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('landing_page_views').setName('Landing Page Views').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('engagements').setName('Engagements').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('reactions').setName('Reactions / Likes').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('comments').setName('Comments').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('shares').setName('Shares').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('saves').setName('Saves').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('follows').setName('Follows / Page Likes').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('company_page_clicks').setName('Company Page Clicks').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('other_engagements').setName('Other Engagements').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('video_views').setName('Video Views').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('video_thruplays').setName('Video ThruPlays').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('video_p25').setName('Video 25% Watched').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('video_p50').setName('Video 50% Watched').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('video_p75').setName('Video 75% Watched').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('video_p100').setName('Video 100% Completed').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('conversions').setName('Conversions').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('post_click_conversions').setName('Post-Click Conversions').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('post_view_conversions').setName('Post-View Conversions').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('revenue').setName('Revenue').setType(types.CURRENCY_USD).setAggregation(aggregations.SUM);
  fields.newMetric().setId('leads').setName('Leads').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('lead_form_opens').setName('Lead Form Opens').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('add_to_cart').setName('Add to Cart').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('initiate_checkout').setName('Initiate Checkout').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('complete_registration').setName('Complete Registration').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('messaging_conversations').setName('Messaging Conversations').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('sends').setName('Message Sends').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('opens').setName('Message Opens').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('sessions').setName('Sessions').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('users').setName('Users').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('pageviews').setName('Pageviews').setType(types.NUMBER).setAggregation(aggregations.SUM);

  fields.newMetric().setId('ctr').setName('CTR').setType(types.PERCENT).setFormula('SUM($clicks) / SUM($impressions)');
  fields.newMetric().setId('link_ctr').setName('Link CTR').setType(types.PERCENT).setFormula('SUM($link_clicks) / SUM($impressions)');
  fields.newMetric().setId('cpc').setName('CPC').setType(types.CURRENCY_USD).setFormula('SUM($spend) / SUM($clicks)');
  fields.newMetric().setId('cost_per_link_click').setName('Cost per Link Click').setType(types.CURRENCY_USD).setFormula('SUM($spend) / SUM($link_clicks)');
  fields.newMetric().setId('cpm').setName('CPM').setType(types.CURRENCY_USD).setFormula('(SUM($spend) / SUM($impressions)) * 1000');
  fields.newMetric().setId('cpa').setName('CPA').setType(types.CURRENCY_USD).setFormula('SUM($spend) / SUM($conversions)');
  fields.newMetric().setId('cpl').setName('CPL').setType(types.CURRENCY_USD).setFormula('SUM($spend) / SUM($leads)');
  fields.newMetric().setId('roas').setName('ROAS').setType(types.NUMBER).setFormula('SUM($revenue) / SUM($spend)');
  fields.newMetric().setId('engagement_rate').setName('Engagement Rate').setType(types.PERCENT).setFormula('SUM($engagements) / SUM($impressions)');
  fields.newMetric().setId('video_completion_rate').setName('Video Completion Rate').setType(types.PERCENT).setFormula('SUM($video_p100) / SUM($video_views)');
  fields.newMetric().setId('lead_form_completion_rate').setName('Lead Form Completion Rate').setType(types.PERCENT).setFormula('SUM($leads) / SUM($lead_form_opens)');
  fields.newMetric().setId('open_rate').setName('Message Open Rate').setType(types.PERCENT).setFormula('SUM($opens) / SUM($sends)');

  return fields;
}

function getSchema(request) {
  var dataset = (request && request.configParams && request.configParams.dataset) || 'metrics';
  return { schema: getFields(dataset).build() };
}

var NUMERIC_FIELDS = {
  spend: true,
  impressions: true,
  reach: true,
  frequency: true,
  clicks: true,
  unique_clicks: true,
  link_clicks: true,
  outbound_clicks: true,
  landing_page_views: true,
  engagements: true,
  reactions: true,
  comments: true,
  shares: true,
  saves: true,
  follows: true,
  company_page_clicks: true,
  other_engagements: true,
  video_views: true,
  video_thruplays: true,
  video_p25: true,
  video_p50: true,
  video_p75: true,
  video_p100: true,
  conversions: true,
  post_click_conversions: true,
  post_view_conversions: true,
  revenue: true,
  leads: true,
  lead_form_opens: true,
  add_to_cart: true,
  initiate_checkout: true,
  complete_registration: true,
  messaging_conversations: true,
  sends: true,
  opens: true,
  sessions: true,
  users: true,
  pageviews: true,
  avg_position: true,
};

function getData(request) {
  var params = request.configParams || {};
  var baseUrl = (params.baseUrl || 'https://data.unomarketing.net').trim().replace(/\/+$/, '');
  var apiKey = (params.apiKey || '').trim();
  var dataset = (params.dataset || 'metrics').trim();
  var breakdownType = (params.breakdownType || '').trim();
  var sources = (params.sources || '').trim();
  var clients = (params.clients || '').trim();
  var accounts = (params.accounts || '').trim();

  if (!apiKey) {
    cc.newUserError()
      .setText('Please enter your UNO Data API Key (generate one in UNO Data > API Keys & Settings).')
      .throwException();
  }

  var requestedIds = request.fields.map(function(field) {
    return field.name;
  });
  var requestedFields = getFields(dataset).forIds(requestedIds);

  var queryParts = [
    'format=json',
    'limit=' + (dataset === 'breakdowns' ? '50000' : '100000')
  ];
  if (dataset !== 'breakdowns') {
    queryParts.push('fields=' + encodeURIComponent(requestedIds.join(',')));
  } else if (breakdownType && breakdownType.toLowerCase() !== 'all') {
    queryParts.push('breakdown_type=' + encodeURIComponent(breakdownType));
  }

  if (request.dateRange && request.dateRange.startDate && request.dateRange.endDate) {
    queryParts.push('date_from=' + encodeURIComponent(request.dateRange.startDate));
    queryParts.push('date_to=' + encodeURIComponent(request.dateRange.endDate));
  } else {
    queryParts.push('date_preset=last_30d');
  }

  if (sources && sources.toLowerCase() !== 'all') {
    queryParts.push('source=' + encodeURIComponent(sources));
  }

  if (clients) {
    queryParts.push('client=' + encodeURIComponent(clients));
  }

  if (accounts) {
    queryParts.push('select_accounts=' + encodeURIComponent(accounts));
  }

  var endpointPath = dataset === 'breakdowns' ? '/api/v1/breakdowns?' : '/api/v1/all?';
  var url = baseUrl + endpointPath + queryParts.join('&');
  var response = UrlFetchApp.fetch(url, {
    headers: {
      Authorization: 'Bearer ' + apiKey
    },
    muteHttpExceptions: true
  });
  var status = response.getResponseCode();

  if (status < 200 || status >= 300) {
    cc.newUserError()
      .setText('UNO Data API returned HTTP ' + status + ': ' + response.getContentText().slice(0, 200))
      .throwException();
  }

  var parsed = JSON.parse(response.getContentText());
  var dataRows = parsed.data || [];

  var rows = dataRows.map(function(item) {
    var values = requestedIds.map(function(fieldId) {
      var val = item[fieldId];
      if (fieldId === 'date' && typeof val === 'string') {
        return val.replace(/-/g, '');
      }
      if (NUMERIC_FIELDS[fieldId]) {
        return Number(val || 0);
      }
      return val === undefined || val === null ? '' : String(val);
    });
    return { values: values };
  });

  return {
    schema: requestedFields.build(),
    rows: rows
  };
}
