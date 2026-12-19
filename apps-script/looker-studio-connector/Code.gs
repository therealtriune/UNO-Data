/**
 * UNO Data connector for Looker Studio.
 *
 * How it works for the person building a report:
 *   1. Pick "UNO Data" as a data source and click Authorize.
 *   2. Sign in to UNO Data and approve read-only access.
 *   3. Pick platforms (or "All paid ad platforms"), clients and accounts from dropdowns.
 *   4. Click Add. The report date picker, field names and metrics all work automatically.
 *
 * The field list is downloaded from UNO Data at runtime, so new metrics appear in every
 * report without redeploying this script. Nothing in this file needs editing.
 */

var UNO_BASE_URL = 'https://data.unomarketing.net';
var UNO_OAUTH_CLIENT_ID = 'uno-looker-studio';
var PLATFORM_ALL_PAID = '__paid__';
var PLATFORM_ALL = '__all__';
var SCHEMA_CACHE_KEY = 'uno_schema_v1';
var SCHEMA_CACHE_SECONDS = 600;

var cc = DataStudioApp.createCommunityConnector();

// ---------------------------------------------------------------------------
// Base URL (a Script Property named UNO_BASE_URL can point at a staging server)
// ---------------------------------------------------------------------------
function getBaseUrl_() {
  try {
    var override = PropertiesService.getScriptProperties().getProperty('UNO_BASE_URL');
    if (override && /^https:\/\//.test(override)) return override.replace(/\/+$/, '');
  } catch (e) {
    // Script properties are optional.
  }
  return UNO_BASE_URL;
}

// ---------------------------------------------------------------------------
// Authentication (OAuth 2.0 with PKCE against UNO Data)
// ---------------------------------------------------------------------------
function getAuthType() {
  return cc.newAuthTypeResponse().setAuthType(cc.AuthType.OAUTH2).build();
}

function getOAuthService_() {
  var base = getBaseUrl_();
  return OAuth2.createService('unoData')
    .setAuthorizationBaseUrl(base + '/oauth/authorize')
    .setTokenUrl(base + '/oauth/token')
    .setClientId(UNO_OAUTH_CLIENT_ID)
    .setPropertyStore(PropertiesService.getUserProperties())
    .setCache(CacheService.getUserCache())
    .setLock(LockService.getUserLock())
    .setCallbackFunction('authCallback')
    .setScope('mcp:read')
    .generateCodeVerifier();
}

function get3PAuthorizationUrls() {
  return getOAuthService_().getAuthorizationUrl();
}

function authCallback(request) {
  var authorized = false;
  var problem = '';
  try {
    authorized = getOAuthService_().handleCallback(request);
  } catch (e) {
    problem = String(e && e.message ? e.message : e);
  }
  var title = authorized ? 'UNO Data is connected' : 'UNO Data was not connected';
  var body = authorized
    ? 'You can close this tab and go back to Looker Studio.'
    : problem
    ? 'Something went wrong: ' + problem + '. Close this tab and click Authorize again.'
    : 'Access was denied. Close this tab and click Authorize again if that was a mistake.';
  return HtmlService.createHtmlOutput(
    '<div style="font-family:Arial,sans-serif;max-width:420px;margin:60px auto;text-align:center">' +
      '<h2 style="color:#1f2937">' + title + '</h2>' +
      '<p style="color:#4b5563;line-height:1.5">' + body + '</p>' +
      '</div>'
  );
}

function isAuthValid() {
  try {
    return getOAuthService_().hasAccess();
  } catch (e) {
    return false;
  }
}

function resetAuth() {
  getOAuthService_().reset();
  CacheService.getUserCache().remove(SCHEMA_CACHE_KEY);
}

function isAdminUser() {
  return false;
}

// ---------------------------------------------------------------------------
// HTTP helper
// ---------------------------------------------------------------------------
function throwUserError_(message, debug) {
  cc.newUserError().setText(message).setDebugText(debug || message).throwException();
}

function unoRequest_(path, payload) {
  var service = getOAuthService_();
  if (!service.hasAccess()) {
    throwUserError_('Your UNO Data connection has expired. Open the data source, click Reconnect, and sign in again.');
  }

  var send = function (svc) {
    var options = {
      method: payload ? 'post' : 'get',
      headers: { Authorization: 'Bearer ' + svc.getAccessToken(), Accept: 'application/json' },
      muteHttpExceptions: true,
    };
    if (payload) {
      options.contentType = 'application/json';
      options.payload = JSON.stringify(payload);
    }
    return UrlFetchApp.fetch(getBaseUrl_() + path, options);
  };

  var response = send(service);
  if (response.getResponseCode() === 401) {
    // Another chart may have just refreshed the token. Re-read it from storage (a fresh
    // service has no in-memory copy) and retry once before asking the user to reconnect.
    try {
      service = getOAuthService_();
      if (service.hasAccess()) response = send(service);
    } catch (e) {
      // fall through to the error handling below
    }
  }

  var code = response.getResponseCode();
  var text = response.getContentText();
  var json = null;
  try {
    json = JSON.parse(text);
  } catch (e) {
    json = null;
  }

  if (code === 401) {
    service.reset();
    throwUserError_('Your UNO Data sign-in has expired. Click Reconnect and sign in again.', text);
  }
  if (code === 403) {
    throwUserError_((json && json.error) || 'Your UNO Data account does not have access to this data.', text);
  }
  if (code === 429) {
    throwUserError_('UNO Data is receiving a lot of requests right now. Wait a minute and refresh the report.', text);
  }
  if (code >= 400 || !json) {
    throwUserError_('UNO Data could not load this data. Refresh the report, and contact support if it keeps happening.', 'HTTP ' + code + ': ' + text);
  }
  return json;
}

// ---------------------------------------------------------------------------
// Configuration screen (dropdowns, no typing)
// ---------------------------------------------------------------------------
function getConfig(request) {
  var config = cc.getConfig();
  var options;
  try {
    options = unoRequest_('/api/v1/connector/options');
  } catch (e) {
    config
      .newInfo()
      .setId('load_error')
      .setText('Could not load your UNO Data accounts. Close this window, reconnect UNO Data, and try again.');
    config.setDateRangeRequired(true);
    return config.build();
  }

  config
    .newInfo()
    .setId('intro')
    .setText(
      'Connected to ' + options.workspace.name + '. Choose what this data source includes. ' +
        'Leave a box empty to include everything. You can pick several items in every box.'
    );

  var platforms = config
    .newSelectMultiple()
    .setId('platforms')
    .setName('Platforms')
    .setHelpText('Pick one or more platforms, or "All paid ad platforms" to combine every paid channel in one source.')
    .setAllowOverride(true);
  platforms.addOption(config.newOptionBuilder().setLabel('All paid ad platforms').setValue(PLATFORM_ALL_PAID));
  platforms.addOption(config.newOptionBuilder().setLabel('All platforms (paid, organic and analytics)').setValue(PLATFORM_ALL));
  (options.platforms || []).forEach(function (p) {
    var count = p.accountCount === 1 ? '1 account' : p.accountCount + ' accounts';
    platforms.addOption(config.newOptionBuilder().setLabel(p.name + ' (' + count + ')').setValue(p.id));
  });

  if (options.clients && options.clients.length > 0) {
    var clients = config
      .newSelectMultiple()
      .setId('clients')
      .setName('Clients')
      .setHelpText('Optional. Only include accounts assigned to these clients.')
      .setAllowOverride(true);
    options.clients.forEach(function (c) {
      clients.addOption(config.newOptionBuilder().setLabel(c).setValue(encodeURIComponent(c)));
    });
  }

  var accounts = config
    .newSelectMultiple()
    .setId('accounts')
    .setName('Accounts')
    .setHelpText('Optional. Pick specific ad accounts, properties, or pages. Leave empty for all accounts on the platforms above.')
    .setAllowOverride(true);
  (options.accounts || []).forEach(function (a) {
    accounts.addOption(config.newOptionBuilder().setLabel(a.label).setValue(a.value));
  });

  config.setDateRangeRequired(true);
  return config.build();
}

function splitParam_(value) {
  if (!value) return [];
  return String(value)
    .split(',')
    .map(function (v) {
      return v.trim();
    })
    .filter(function (v) {
      return v.length > 0;
    });
}

// ---------------------------------------------------------------------------
// Schema (friendly names, Windsor-compatible field IDs, calculated ratios)
// ---------------------------------------------------------------------------
function getFieldDefinitions_() {
  var cache = CacheService.getUserCache();
  var cached = cache.get(SCHEMA_CACHE_KEY);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch (e) {
      // refetch below
    }
  }
  var defs = unoRequest_('/api/v1/connector/schema').fields || [];
  try {
    cache.put(SCHEMA_CACHE_KEY, JSON.stringify(defs), SCHEMA_CACHE_SECONDS);
  } catch (e) {
    // Values over 100KB cannot be cached; that's fine.
  }
  return defs;
}

function buildFields_(defs, includeFormulas) {
  var fields = cc.getFields();
  var types = cc.FieldType;
  var aggregations = cc.AggregationType;
  defs.forEach(function (d) {
    if (d.formula && !includeFormulas) return;
    var field = d.conceptType === 'DIMENSION' ? fields.newDimension() : fields.newMetric();
    field
      .setId(d.id)
      .setName(d.name)
      .setDescription(d.description || '')
      .setType(types[d.type] || types.TEXT);
    if (d.group) field.setGroup(d.group);
    if (d.formula) {
      field.setFormula(d.formula).setAggregation(aggregations.AUTO);
    } else if (d.conceptType === 'METRIC') {
      field.setAggregation(aggregations.SUM);
    }
  });
  return fields;
}

function getSchema(request) {
  var fields = buildFields_(getFieldDefinitions_(), true);
  fields.setDefaultDimension('date');
  fields.setDefaultMetric('spend');
  return { schema: fields.build() };
}

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------
function getData(request) {
  var defs = getFieldDefinitions_();
  var byId = {};
  defs.forEach(function (d) {
    byId[d.id] = d;
  });

  var requested = request.fields
    .map(function (f) {
      return byId[f.name];
    })
    .filter(function (d) {
      return Boolean(d) && !d.formula;
    });
  var requestedIds = requested.map(function (d) {
    return d.id;
  });

  var params = request.configParams || {};
  var sample = Boolean(request.scriptParams && request.scriptParams.sampleExtraction);
  var payload = {
    fields: requestedIds,
    platforms: splitParam_(params.platforms),
    clients: splitParam_(params.clients),
    accounts: splitParam_(params.accounts),
    date_from: request.dateRange && request.dateRange.startDate,
    date_to: request.dateRange && request.dateRange.endDate,
  };
  if (sample) payload.max_rows = 100;

  var result = unoRequest_('/api/v1/connector/data', payload);
  var rows = (result.rows || []).map(function (values) {
    return {
      values: values.map(function (v, i) {
        if (v !== null && v !== undefined) return v;
        return requested[i] && requested[i].conceptType === 'METRIC' ? 0 : '';
      }),
    };
  });

  return {
    schema: buildFields_(requested, false).build(),
    rows: rows,
    filtersApplied: false,
  };
}
