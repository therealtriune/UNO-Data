import crypto from 'node:crypto';
import type { DiscoveredLlmModel, LlmProviderConfigSummary } from '../../shared/ai-dashboards.js';
import type { Repository, StoredLlmOAuthData, StoredLlmProvider } from '../db/repository.js';

export const OPENAI_AUTH_ISSUER = 'https://auth.openai.com';
export const OPENAI_AUTHORIZE_URL = 'https://auth.openai.com/api/accounts/authorize';
export const OPENAI_TOKEN_URL = 'https://auth.openai.com/api/accounts/oauth/token';
export const OPENAI_OIDC_CONFIG_URL = 'https://auth.openai.com/.well-known/openid-configuration';
export const OPENAI_RESOURCE = 'https://api.openai.com/v1';
export const OPENAI_LOOPBACK_REDIRECT_URI = 'http://127.0.0.1:1455/auth/callback';
export const OPENAI_DYNAMIC_CLIENT_ID = 'dynamic_agent_client';
export const OPENAI_PLAN_USAGE_SCOPE = 'chatgpt.tokens.use.direct';
export const OPENAI_SIWC_SCOPES = `openid profile email offline_access resource.invoke ${OPENAI_PLAN_USAGE_SCOPE}`;

export const OPENROUTER_AUTH_URL = 'https://openrouter.ai/auth';
export const OPENROUTER_KEY_EXCHANGE_URL = 'https://openrouter.ai/api/v1/auth/keys';

interface OidcDiscoveryDoc {
  issuer?: string;
  jwks_uri?: string;
  revocation_endpoint?: string;
  token_endpoint?: string;
  authorization_endpoint?: string;
}

interface JwkKey {
  kid?: string;
  kty?: string;
  alg?: string;
  use?: string;
  [key: string]: unknown;
}

interface CachedOidc {
  doc: OidcDiscoveryDoc;
  fetchedAt: number;
}

interface CachedJwks {
  keys: JwkKey[];
  fetchedAt: number;
}

let cachedOidc: CachedOidc | null = null;
let cachedJwks: CachedJwks | null = null;
const refreshLocks = new Map<string, Promise<StoredLlmProvider>>();

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

function decodeBase64UrlJson<T>(segment: string): T {
  const json = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(json) as T;
}

async function fetchOidcDiscovery(): Promise<OidcDiscoveryDoc> {
  if (cachedOidc && Date.now() - cachedOidc.fetchedAt < 3_600_000) {
    return cachedOidc.doc;
  }
  const res = await fetch(OPENAI_OIDC_CONFIG_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch OpenAI OIDC discovery (${res.status})`);
  }
  const doc = (await res.json()) as OidcDiscoveryDoc;
  cachedOidc = { doc, fetchedAt: Date.now() };
  return doc;
}

async function fetchOpenAiJwks(forceRefresh = false): Promise<JwkKey[]> {
  if (!forceRefresh && cachedJwks && Date.now() - cachedJwks.fetchedAt < 3_600_000) {
    return cachedJwks.keys;
  }
  const oidc = await fetchOidcDiscovery();
  const jwksUri = oidc.jwks_uri || 'https://auth.openai.com/.well-known/jwks.json';
  const res = await fetch(jwksUri);
  if (!res.ok) {
    throw new Error(`Failed to fetch OpenAI JWKS (${res.status})`);
  }
  const data = (await res.json()) as { keys?: JwkKey[] };
  const keys = Array.isArray(data.keys) ? data.keys : [];
  cachedJwks = { keys, fetchedAt: Date.now() };
  return keys;
}

function verifyJwtSignature(
  signingInput: string,
  signatureB64Url: string,
  alg: string,
  jwk: JwkKey
): boolean {
  const publicKey = crypto.createPublicKey({ key: jwk as crypto.JsonWebKey, format: 'jwk' });
  const sig = Buffer.from(signatureB64Url, 'base64url');
  const data = Buffer.from(signingInput, 'utf8');

  if (alg === 'RS256') {
    return crypto.verify('sha256', data, publicKey, sig);
  }
  if (alg === 'RS384') {
    return crypto.verify('sha384', data, publicKey, sig);
  }
  if (alg === 'RS512') {
    return crypto.verify('sha512', data, publicKey, sig);
  }
  if (alg === 'ES256') {
    return crypto.verify('sha256', data, { key: publicKey, dsaEncoding: 'ieee-p1363' }, sig);
  }
  if (alg === 'ES384') {
    return crypto.verify('sha384', data, { key: publicKey, dsaEncoding: 'ieee-p1363' }, sig);
  }
  if (alg === 'ES512') {
    return crypto.verify('sha512', data, { key: publicKey, dsaEncoding: 'ieee-p1363' }, sig);
  }
  if (alg === 'PS256') {
    return crypto.verify(
      'sha256',
      data,
      { key: publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 },
      sig
    );
  }
  throw new Error(`Unsupported ID token signing algorithm: ${alg}`);
}

export async function verifyOpenAiIdToken(
  idToken: string,
  expectedClientId: string,
  expectedNonce: string
): Promise<{ sub: string; email: string | null; name: string | null }> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid OpenAI ID token format.');
  }
  const [headerPart, payloadPart, sigPart] = parts;
  const header = decodeBase64UrlJson<{ kid?: string; alg?: string }>(headerPart);
  const payload = decodeBase64UrlJson<{
    iss?: string;
    sub?: string;
    aud?: string | string[];
    exp?: number;
    nbf?: number;
    nonce?: string;
    email?: string;
    name?: string;
  }>(payloadPart);

  let keys = await fetchOpenAiJwks(false);
  let matchingKey = header.kid ? keys.find((k) => k.kid === header.kid) : keys[0];
  if (!matchingKey) {
    keys = await fetchOpenAiJwks(true);
    matchingKey = header.kid ? keys.find((k) => k.kid === header.kid) : keys[0];
  }
  if (!matchingKey) {
    throw new Error('Could not find matching OpenAI public key to verify ID token.');
  }

  const alg = header.alg || matchingKey.alg || 'RS256';
  const validSig = verifyJwtSignature(`${headerPart}.${payloadPart}`, sigPart, alg, matchingKey);
  if (!validSig) {
    throw new Error('OpenAI ID token signature verification failed.');
  }

  if (payload.iss !== OPENAI_AUTH_ISSUER) {
    throw new Error(`Unexpected ID token issuer: ${payload.iss || 'missing'}`);
  }

  const audList = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
  if (!audList.includes(expectedClientId)) {
    throw new Error('OpenAI ID token audience does not match issued client ID.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp === 'number' && payload.exp < nowSec - 60) {
    throw new Error('OpenAI ID token has expired. Please start sign-in again.');
  }
  if (expectedNonce && payload.nonce !== expectedNonce) {
    throw new Error('OpenAI ID token nonce mismatch. Please start sign-in again.');
  }
  if (!payload.sub) {
    throw new Error('OpenAI ID token is missing account subject identifier.');
  }

  return {
    sub: payload.sub,
    email: typeof payload.email === 'string' && payload.email.trim() ? payload.email.trim() : null,
    name: typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : null,
  };
}

export function parseChatGptCallbackUrl(rawInput: string): {
  code: string | null;
  state: string | null;
  clientId: string | null;
  scope: string | null;
  error: string | null;
  errorDescription: string | null;
} {
  const cleaned = rawInput.trim().replace(/^["'`]+|["'`]+$/g, '').trim();
  if (!cleaned) {
    throw new Error('Paste the full callback URL from your browser address bar.');
  }

  let searchParams: URLSearchParams;
  if (cleaned.startsWith('http://') || cleaned.startsWith('https://')) {
    let parsed: URL;
    try {
      parsed = new URL(cleaned);
    } catch {
      throw new Error('Could not parse the callback URL. Copy the entire URL from your browser address bar.');
    }
    searchParams = parsed.searchParams;
  } else if (cleaned.includes('code=') || cleaned.includes('error=')) {
    const queryStart = cleaned.indexOf('?');
    searchParams = new URLSearchParams(queryStart >= 0 ? cleaned.slice(queryStart + 1) : cleaned);
  } else {
    throw new Error(
      'That does not look like a ChatGPT callback URL. Copy the full http://127.0.0.1:1455/auth/callback?... URL from your browser address bar.'
    );
  }

  return {
    code: searchParams.get('code'),
    state: searchParams.get('state'),
    clientId: searchParams.get('client_id'),
    scope: searchParams.get('scope'),
    error: searchParams.get('error'),
    errorDescription: searchParams.get('error_description'),
  };
}

export async function startChatGptOAuthSession(
  repo: Repository,
  options?: {
    reconnectProviderId?: string;
    label?: string;
    isDefault?: boolean;
    workspaceId?: string;
  }
): Promise<{ authorizeUrl: string; state: string; redirectUri: string }> {
  const extAgentHostId = await repo.getOrCreateAppSetting(
    'openai_siwc_host_id',
    () => `urn:uuid:${crypto.randomUUID()}`
  );

  let existingClientId: string | null = null;
  let existingSubject: string | null = null;
  let idTokenHint: string | null = null;
  let loginHint: string | null = null;
  let reconnectProviderId: string | null = null;

  if (options?.reconnectProviderId) {
    const existing = await repo.getLlmProviderWithSecret(options.reconnectProviderId, options.workspaceId);
    if (!existing || existing.authMode !== 'oauth_chatgpt') {
      throw new Error('ChatGPT OAuth connection not found.');
    }
    reconnectProviderId = existing.id;
    if (existing.oauth?.clientId && existing.oauth.clientId !== OPENAI_DYNAMIC_CLIENT_ID) {
      existingClientId = existing.oauth.clientId;
    }
    existingSubject = existing.oauth?.subject || null;
    idTokenHint = existing.oauth?.idToken || null;
    loginHint = existing.accountEmail || existing.oauth?.email || null;
  }

  const nonce = crypto.randomBytes(24).toString('base64url');
  const { codeVerifier, codeChallenge } = generatePkcePair();
  const redirectUri = OPENAI_LOOPBACK_REDIRECT_URI;

  const state = await repo.createLlmOAuthState('llm_chatgpt_oauth', {
    codeVerifier,
    nonce,
    redirectUri,
    extAgentHostId,
    reconnectProviderId,
    existingClientId,
    existingSubject,
    label: options?.label?.trim() || '',
    isDefault: options?.isDefault ?? true,
  }, options?.workspaceId);

  const params = new URLSearchParams({
    client_id: existingClientId || OPENAI_DYNAMIC_CLIENT_ID,
    ext_agent_host_id: extAgentHostId,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: OPENAI_SIWC_SCOPES,
    resource: OPENAI_RESOURCE,
    state,
    nonce,
    code_challenge_method: 'S256',
    code_challenge: codeChallenge,
  });

  if (!existingClientId) {
    params.set('agent_name_hint', 'UNO Data');
  } else {
    if (idTokenHint) params.set('id_token_hint', idTokenHint);
    if (loginHint) params.set('login_hint', loginHint);
  }

  return {
    authorizeUrl: `${OPENAI_AUTHORIZE_URL}?${params.toString()}`,
    state,
    redirectUri,
  };
}

export async function fetchChatGptPlanModels(accessToken: string): Promise<DiscoveredLlmModel[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(`${OPENAI_RESOURCE}/models`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`OpenAI models request failed (${res.status}): ${text.slice(0, 220)}`);
    }
    const parsed = JSON.parse(text) as {
      models?: Array<{ slug?: string; id?: string; display_name?: string; visibility?: string }>;
      data?: Array<{ id?: string; name?: string; created?: number }>;
    };

    if (Array.isArray(parsed.models)) {
      return parsed.models
        .filter((m) => m && (!m.visibility || m.visibility === 'list'))
        .map((m) => {
          const id = String(m.slug || m.id || '').trim();
          const name = m.display_name ? `${m.display_name} (${id})` : id;
          return { id, label: name, ownedBy: 'openai' };
        })
        .filter((m) => Boolean(m.id));
    }

    if (Array.isArray(parsed.data)) {
      return parsed.data
        .filter(
          (m) =>
            m &&
            typeof m.id === 'string' &&
            /^(gpt-|o[1-9]|chatgpt-)/i.test(m.id) &&
            !/audio|realtime|transcribe|tts|whisper|dall-e|image|embedding|moderation|search|sora|live/i.test(m.id)
        )
        .sort((a, b) => (b.created || 0) - (a.created || 0))
        .map((m) => ({
          id: String(m.id),
          label: m.name && m.name !== m.id ? `${m.name} (${m.id})` : String(m.id),
          ownedBy: 'openai',
        }));
    }

    return [];
  } finally {
    clearTimeout(timer);
  }
}

function pickBestDefaultChatGptModel(models: DiscoveredLlmModel[], requested?: string): string {
  if (requested?.trim()) return requested.trim();
  const preferredOrder = ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6-luna', 'gpt-5.4', 'gpt-5'];
  for (const pref of preferredOrder) {
    const hit = models.find((m) => m.id.toLowerCase() === pref || m.id.toLowerCase().startsWith(pref));
    if (hit) return hit.id;
  }
  return models[0]?.id || 'gpt-6.2-sol';
}

export async function completeChatGptOAuthSession(
  repo: Repository,
  input: {
    callbackUrl: string;
    label?: string;
    model?: string;
    isDefault?: boolean;
    workspaceId?: string;
  }
): Promise<{ provider: LlmProviderConfigSummary; models: DiscoveredLlmModel[] }> {
  const parsed = parseChatGptCallbackUrl(input.callbackUrl);

  if (parsed.error) {
    if (parsed.error === 'access_denied') {
      throw new Error(
        'ChatGPT sign-in was cancelled or "Use your ChatGPT plan" permission was declined. Try again and approve ChatGPT plan usage.'
      );
    }
    throw new Error(`ChatGPT OAuth error (${parsed.error}): ${parsed.errorDescription || 'Authorization failed'}`);
  }

  if (!parsed.code || !parsed.state) {
    throw new Error('Callback URL is missing the authorization code or state parameter. Copy the full address bar URL.');
  }

  const storedMeta = await repo.consumeLlmOAuthState(parsed.state, 'llm_chatgpt_oauth');
  if (!storedMeta) {
    throw new Error('Sign-in session expired or was already used. Click "Continue with ChatGPT" to start a fresh sign-in.');
  }

  const meta = storedMeta as {
    codeVerifier?: string;
    nonce?: string;
    redirectUri?: string;
    extAgentHostId?: string;
    reconnectProviderId?: string | null;
    existingClientId?: string | null;
    existingSubject?: string | null;
    label?: string;
    isDefault?: boolean;
    workspaceId?: string;
  };
  const resolvedWorkspaceId = input.workspaceId || meta.workspaceId;

  let issuedClientId = '';
  if (meta.existingClientId) {
    if (parsed.clientId && parsed.clientId !== meta.existingClientId) {
      throw new Error('Callback client ID did not match the existing ChatGPT connection.');
    }
    issuedClientId = meta.existingClientId;
  } else {
    if (!parsed.clientId || parsed.clientId === OPENAI_DYNAMIC_CLIENT_ID) {
      throw new Error(
        'OpenAI did not return an issued client_id in the callback URL. Make sure you copied the full redirect URL after approving the sign-in.'
      );
    }
    issuedClientId = parsed.clientId;
  }

  const tokenForm = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: issuedClientId,
    code: parsed.code,
    code_verifier: String(meta.codeVerifier || ''),
    redirect_uri: String(meta.redirectUri || OPENAI_LOOPBACK_REDIRECT_URI),
    resource: OPENAI_RESOURCE,
  });

  const tokenRes = await fetch(OPENAI_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: tokenForm.toString(),
  });
  const tokenText = await tokenRes.text();
  if (!tokenRes.ok) {
    let errMsg = tokenText.slice(0, 240);
    try {
      const errJson = JSON.parse(tokenText) as { error?: string; error_description?: string };
      if (errJson.error === 'invalid_grant') {
        throw new Error('That sign-in link has expired or was already used. Click "Continue with ChatGPT" to generate a new one.');
      }
      errMsg = errJson.error_description || errJson.error || errMsg;
    } catch (e) {
      if (e instanceof Error && e.message.includes('sign-in link has expired')) throw e;
    }
    throw new Error(`OpenAI token exchange failed (${tokenRes.status}): ${errMsg}`);
  }

  const tokenData = JSON.parse(tokenText) as {
    access_token?: string;
    refresh_token?: string;
    id_token?: string;
    expires_in?: number;
    scope?: string;
  };

  if (!tokenData.access_token) {
    throw new Error('OpenAI token response did not include an access token.');
  }

  const scopes = String(tokenData.scope || parsed.scope || '')
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (!scopes.includes(OPENAI_PLAN_USAGE_SCOPE)) {
    throw new Error(
      'Your ChatGPT account signed in, but "Use your ChatGPT plan" permission was not granted. Make sure you have an eligible ChatGPT Go, Plus, Pro, or Business plan and toggle on plan usage during sign-in.'
    );
  }

  let email: string | null = null;
  let subject: string | undefined;
  if (tokenData.id_token) {
    const verified = await verifyOpenAiIdToken(
      tokenData.id_token,
      issuedClientId,
      String(meta.nonce || '')
    );
    email = verified.email;
    subject = verified.sub;
    if (meta.existingSubject && subject && subject !== meta.existingSubject) {
      throw new Error(
        'You signed in with a different ChatGPT account than the one being reconnected. Use "Continue with ChatGPT" to add a separate account instead.'
      );
    }
  }

  const expiresInSec = Math.max(60, Number(tokenData.expires_in || 3600));
  const expiresAt = new Date(Date.now() + expiresInSec * 1000).toISOString();

  const oauthData: StoredLlmOAuthData = {
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token || '',
    idToken: tokenData.id_token,
    clientId: issuedClientId,
    extAgentHostId: String(meta.extAgentHostId || `urn:uuid:${crypto.randomUUID()}`),
    scopes,
    expiresAt,
    subject,
    email: email || undefined,
  };

  let models: DiscoveredLlmModel[] = [];
  try {
    models = await fetchChatGptPlanModels(oauthData.accessToken);
  } catch {
    // Non-fatal: fallback to default model list
  }

  const chosenModel = pickBestDefaultChatGptModel(models, input.model);
  const displayLabel =
    input.label?.trim() ||
    meta.label ||
    (email ? `ChatGPT Plan (${email})` : 'ChatGPT Subscription');

  if (meta.reconnectProviderId) {
    const updated = await repo.updateLlmProviderOAuthTokens(meta.reconnectProviderId, oauthData, {
      accountEmail: email,
      keyHint: email || 'ChatGPT Plan',
      markVerified: true,
    });
    if (!updated) throw new Error('Failed to update ChatGPT OAuth session.');
    return { provider: updated, models };
  }

  const created = await repo.createLlmProvider({
    provider: 'openai',
    authMode: 'oauth_chatgpt',
    label: displayLabel,
    model: chosenModel,
    baseUrl: null,
    oauth: oauthData,
    accountEmail: email,
    tokenExpiresAt: expiresAt,
    keyHint: email || 'ChatGPT Plan',
    isDefault: input.isDefault ?? meta.isDefault ?? true,
    markVerified: true,
    workspaceId: resolvedWorkspaceId,
  });

  return { provider: created, models };
}

/**
 * Ensures a ChatGPT OAuth provider has a fresh access token, serializing refreshes
 * per provider ID so concurrent requests never race OpenAI's rotating refresh tokens.
 */
export async function ensureFreshChatGptProvider(
  repo: Repository,
  provider: StoredLlmProvider
): Promise<StoredLlmProvider> {
  if (provider.authMode !== 'oauth_chatgpt') return provider;
  if (!provider.oauth?.accessToken || !provider.oauth?.clientId) {
    throw new Error('ChatGPT OAuth credentials are missing. Reconnect your ChatGPT account in Connect Model.');
  }

  const expiresAtMs = provider.oauth.expiresAt ? Date.parse(provider.oauth.expiresAt) : 0;
  const needsRefresh = !expiresAtMs || expiresAtMs - Date.now() < 5 * 60_000;
  if (!needsRefresh) return provider;

  const existingLock = refreshLocks.get(provider.id);
  if (existingLock) return existingLock;

  const refreshTask = (async (): Promise<StoredLlmProvider> => {
    // Re-read from DB in case another request just finished refreshing
    const latest = await repo.getLlmProviderWithSecret(provider.id);
    if (!latest || !latest.oauth) {
      throw new Error('ChatGPT OAuth connection no longer exists.');
    }
    const latestExp = latest.oauth.expiresAt ? Date.parse(latest.oauth.expiresAt) : 0;
    if (latestExp && latestExp - Date.now() >= 5 * 60_000) {
      return latest;
    }

    if (!latest.oauth.refreshToken) {
      throw new Error('Your ChatGPT session expired. Open Connect Model and click Reconnect ChatGPT.');
    }

    const form = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: latest.oauth.clientId,
      refresh_token: latest.oauth.refreshToken,
      resource: OPENAI_RESOURCE,
    });

    const res = await fetch(OPENAI_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    const text = await res.text();
    if (!res.ok) {
      if (res.status === 400 || res.status === 401) {
        await repo.recordLlmProviderTest(
          latest.id,
          'error',
          'ChatGPT session expired or revoked. Click Reconnect to sign in again.'
        );
        throw new Error(
          'Your ChatGPT session expired or was disconnected in ChatGPT Settings. Open Connect Model and click Reconnect ChatGPT.'
        );
      }
      throw new Error(`Failed to refresh ChatGPT OAuth token (${res.status}): ${text.slice(0, 200)}`);
    }

    const data = JSON.parse(text) as {
      access_token?: string;
      refresh_token?: string;
      id_token?: string;
      expires_in?: number;
      scope?: string;
    };

    if (!data.access_token) {
      throw new Error('ChatGPT token refresh returned no access token.');
    }

    const nextExpiresAt = new Date(
      Date.now() + Math.max(60, Number(data.expires_in || 3600)) * 1000
    ).toISOString();

    const nextScopes = data.scope
      ? data.scope.split(/\s+/).map((s) => s.trim()).filter(Boolean)
      : latest.oauth.scopes;

    const updatedOAuth: StoredLlmOAuthData = {
      ...latest.oauth,
      accessToken: data.access_token,
      refreshToken: data.refresh_token || latest.oauth.refreshToken,
      idToken: data.id_token || latest.oauth.idToken,
      scopes: nextScopes,
      expiresAt: nextExpiresAt,
    };

    await repo.updateLlmProviderOAuthTokens(latest.id, updatedOAuth);
    return {
      ...latest,
      tokenExpiresAt: nextExpiresAt,
      oauth: updatedOAuth,
    };
  })();

  refreshLocks.set(provider.id, refreshTask);
  try {
    return await refreshTask;
  } finally {
    refreshLocks.delete(provider.id);
  }
}

export async function revokeChatGptSession(provider: StoredLlmProvider): Promise<void> {
  if (provider.authMode !== 'oauth_chatgpt' || !provider.oauth?.refreshToken || !provider.oauth?.clientId) {
    return;
  }
  try {
    const oidc = await fetchOidcDiscovery();
    const revokeUrl = oidc.revocation_endpoint || 'https://auth.openai.com/api/accounts/oauth/revoke';
    const form = new URLSearchParams({
      token: provider.oauth.refreshToken,
      token_type_hint: 'refresh_token',
      client_id: provider.oauth.clientId,
    });
    await fetch(revokeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
  } catch {
    // Best-effort revocation; local deletion still proceeds
  }
}

// ---------------------------------------------------------------------------
// OpenRouter 1-Click OAuth PKCE
// ---------------------------------------------------------------------------

export async function startOpenRouterOAuthSession(
  repo: Repository,
  callbackBaseUrl: string,
  options?: { label?: string; model?: string; isDefault?: boolean; workspaceId?: string }
): Promise<{ authorizeUrl: string; state: string }> {
  const { codeVerifier, codeChallenge } = generatePkcePair();

  const state = await repo.createLlmOAuthState('llm_openrouter_oauth', {
    codeVerifier,
    label: options?.label?.trim() || 'OpenRouter (OAuth)',
    model: options?.model?.trim() || 'anthropic/claude-sonnet-5-5',
    isDefault: options?.isDefault ?? true,
  }, options?.workspaceId);

  const callbackUrl = `${callbackBaseUrl.replace(/\/+$/, '')}/api/ai/oauth/openrouter/callback?state=${encodeURIComponent(state)}`;
  const params = new URLSearchParams({
    callback_url: callbackUrl,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });

  return {
    authorizeUrl: `${OPENROUTER_AUTH_URL}?${params.toString()}`,
    state,
  };
}

export async function completeOpenRouterOAuthSession(
  repo: Repository,
  code: string,
  state: string
): Promise<LlmProviderConfigSummary> {
  const storedMeta = await repo.consumeLlmOAuthState(state, 'llm_openrouter_oauth');
  if (!storedMeta) {
    throw new Error('OpenRouter OAuth session expired or was already used. Please try connecting again.');
  }

  const meta = storedMeta as {
    codeVerifier?: string;
    label?: string;
    model?: string;
    isDefault?: boolean;
    workspaceId?: string;
  };

  const res = await fetch(OPENROUTER_KEY_EXCHANGE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code,
      code_verifier: String(meta.codeVerifier || ''),
      code_challenge_method: 'S256',
    }),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`OpenRouter OAuth key exchange failed (${res.status}): ${text.slice(0, 220)}`);
  }

  const data = JSON.parse(text) as { key?: string };
  if (!data.key || !data.key.trim()) {
    throw new Error('OpenRouter did not return an API key.');
  }

  return repo.createLlmProvider({
    provider: 'openrouter',
    authMode: 'oauth_openrouter',
    label: meta.label || 'OpenRouter (OAuth)',
    model: meta.model || 'anthropic/claude-sonnet-5-5',
    baseUrl: null,
    apiKey: data.key.trim(),
    isDefault: meta.isDefault ?? true,
    markVerified: true,
    workspaceId: meta.workspaceId,
  });
}
