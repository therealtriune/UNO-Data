/**
 * UNO Data — Looker Studio Community Connector
 * Drop-in self-hosted replacement for Windsor.ai Looker Studio Connector.
 *
 * Deployment:
 * 1. Open https://script.google.com and create a new Apps Script project.
 * 2. Paste this file into Code.gs and appsscript.json into the manifest.
 * 3. Deploy > Test deployments (or Publish) > Copy the Deployment ID.
 * 4. Open https://lookerstudio.google.com/datasources/create?connectorId=<DEPLOYMENT_ID>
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
    .setText('Connect your self-hosted UNO Data server to blend ad platforms, GA4, commerce, and CRM metrics directly inside Looker Studio.');

  config.newTextInput()
    .setId('baseUrl')
    .setName('UNO Data Base URL')
    .setHelpText('Your Railway or self-hosted server URL without trailing slash (e.g. https://uno-data.up.railway.app).')
    .setPlaceholder('https://your-uno-data.up.railway.app');

  config.newTextInput()
    .setId('apiKey')
    .setName('API Key')
    .setHelpText('Generate a read-only API key in UNO Data > Settings > API Keys.')
    .setPlaceholder('uno_live_...');

  config.newTextInput()
    .setId('sources')
    .setName('Connectors Filter (Optional)')
    .setHelpText('Comma-separated sources (e.g. meta_ads,google_ads,ga4) or leave blank for all connected sources.')
    .setPlaceholder('all');

  config.setDateRangeRequired(true);
  return config.build();
}

function getFields() {
  var fields = cc.getFields();
  var types = cc.FieldType;
  var aggregations = cc.AggregationType;

  fields.newDimension().setId('date').setName('Date').setType(types.YEAR_MONTH_DAY);
  fields.newDimension().setId('source').setName('Source').setType(types.TEXT);
  fields.newDimension().setId('channel').setName('Channel').setType(types.TEXT);
  fields.newDimension().setId('account_id').setName('Account ID').setType(types.TEXT);
  fields.newDimension().setId('account_name').setName('Account Name').setType(types.TEXT);
  fields.newDimension().setId('campaign_id').setName('Campaign ID').setType(types.TEXT);
  fields.newDimension().setId('campaign').setName('Campaign').setType(types.TEXT);
  fields.newDimension().setId('adgroup_name').setName('Ad Group').setType(types.TEXT);
  fields.newDimension().setId('ad_name').setName('Ad Name').setType(types.TEXT);
  fields.newDimension().setId('currency').setName('Currency').setType(types.TEXT);

  fields.newMetric().setId('spend').setName('Spend').setType(types.CURRENCY_USD).setAggregation(aggregations.SUM);
  fields.newMetric().setId('impressions').setName('Impressions').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('clicks').setName('Clicks').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('conversions').setName('Conversions').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('revenue').setName('Revenue').setType(types.CURRENCY_USD).setAggregation(aggregations.SUM);
  fields.newMetric().setId('sessions').setName('Sessions').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('users').setName('Users').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('pageviews').setName('Pageviews').setType(types.NUMBER).setAggregation(aggregations.SUM);
  fields.newMetric().setId('leads').setName('Leads').setType(types.NUMBER).setAggregation(aggregations.SUM);

  fields.newMetric().setId('ctr').setName('CTR').setType(types.PERCENT).setFormula('SUM($clicks) / SUM($impressions)');
  fields.newMetric().setId('cpc').setName('CPC').setType(types.CURRENCY_USD).setFormula('SUM($spend) / SUM($clicks)');
  fields.newMetric().setId('cpa').setName('CPA').setType(types.CURRENCY_USD).setFormula('SUM($spend) / SUM($conversions)');
  fields.newMetric().setId('roas').setName('ROAS').setType(types.NUMBER).setFormula('SUM($revenue) / SUM($spend)');

  return fields;
}

function getSchema() {
  return { schema: getFields().build() };
}

function getData(request) {
  var params = request.configParams || {};
  var baseUrl = (params.baseUrl || '').replace(/\/+$/, '');
  var apiKey = params.apiKey || '';
  var sources = (params.sources || '').trim();

  if (!baseUrl || !apiKey) {
    cc.newUserError()
      .setText('Please provide both your UNO Data Base URL and API Key in connector configuration.')
      .throwException();
  }

  var requestedIds = request.fields.map(function(field) {
    return field.name;
  });
  var requestedFields = getFields().forIds(requestedIds);

  var queryParts = [
    'api_key=' + encodeURIComponent(apiKey),
    'fields=' + encodeURIComponent(requestedIds.join(',')),
    'format=json',
    'limit=50000'
  ];

  if (request.dateRange && request.dateRange.startDate && request.dateRange.endDate) {
    queryParts.push('date_from=' + encodeURIComponent(request.dateRange.startDate));
    queryParts.push('date_to=' + encodeURIComponent(request.dateRange.endDate));
  } else {
    queryParts.push('date_preset=last_30d');
  }

  if (sources && sources !== 'all') {
    queryParts.push('source=' + encodeURIComponent(sources));
  }

  var url = baseUrl + '/api/v1/all?' + queryParts.join('&');
  var response = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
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
      return val === undefined || val === null ? '' : val;
    });
    return { values: values };
  });

  return {
    schema: requestedFields.build(),
    rows: rows
  };
}
