export type DashboardRenderMode = 'studio_widgets' | 'ai_html';

export const AI_SANDBOX_CSP_POLICY =
  "default-src 'none'; script-src 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:; img-src https: data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none';";

export type LlmProviderId =
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'perplexity'
  | 'openrouter'
  | 'custom';

export interface LlmProviderPreset {
  id: LlmProviderId;
  name: string;
  tagline: string;
  defaultBaseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  hasFreeTier: boolean;
  supportsLiveDiscovery: boolean;
  keyPlaceholder: string;
  docsUrl: string;
}

export interface DiscoveredLlmModel {
  id: string;
  label: string;
  ownedBy?: string;
}

export const LLM_PROVIDER_PRESETS: LlmProviderPreset[] = [
  {
    id: 'anthropic',
    name: 'Anthropic (Claude)',
    tagline: 'Claude Sonnet 5.5, Opus 5.5 & Fable 5.2 — standout design & code quality',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-5-5',
    suggestedModels: [
      'claude-sonnet-5-5',
      'claude-opus-5-5',
      'claude-fable-5-2',
      'claude-haiku-5-5',
    ],
    hasFreeTier: false,
    supportsLiveDiscovery: true,
    keyPlaceholder: 'sk-ant-...',
    docsUrl: 'https://platform.claude.com/settings/keys',
  },
  {
    id: 'openai',
    name: 'OpenAI (ChatGPT)',
    tagline: 'GPT-6.3 Astra, GPT-6.2 Sol, GPT-6 Luna & GPT-5.4 via OpenAI API',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6.2-sol',
    suggestedModels: ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6-luna', 'gpt-5.4'],
    hasFreeTier: false,
    supportsLiveDiscovery: true,
    keyPlaceholder: 'sk-proj-...',
    docsUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    tagline: 'Gemini 4 Neon, Carbon, Hydrogen & Gemini 3.8 Flash via Google AI Studio',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-4-neon',
    suggestedModels: [
      'gemini-4-neon',
      'gemini-4-carbon',
      'gemini-4-hydrogen',
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
    ],
    hasFreeTier: true,
    supportsLiveDiscovery: true,
    keyPlaceholder: 'AIzaSy...',
    docsUrl: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    tagline: 'One key for 700+ paid & free (:free) models across every lab',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-sonnet-5-5',
    suggestedModels: [
      'anthropic/claude-sonnet-5-5',
      'anthropic/claude-opus-5-5',
      'openai/gpt-6.3-astra',
      'google/gemini-4-carbon',
      'openrouter/free',
    ],
    hasFreeTier: true,
    supportsLiveDiscovery: true,
    keyPlaceholder: 'sk-or-v1-...',
    docsUrl: 'https://openrouter.ai/keys',
  },
  {
    id: 'perplexity',
    name: 'Perplexity',
    tagline: 'Sonar Pro & Sonar Reasoning via Perplexity API',
    defaultBaseUrl: 'https://api.perplexity.ai',
    defaultModel: 'sonar-pro',
    suggestedModels: ['sonar-pro', 'sonar', 'sonar-reasoning-pro'],
    hasFreeTier: false,
    supportsLiveDiscovery: false,
    keyPlaceholder: 'pplx-...',
    docsUrl: 'https://www.perplexity.ai/settings/api',
  },
  {
    id: 'custom',
    name: 'Custom OpenAI-Compatible',
    tagline: 'Any HTTPS OpenAI-compatible API endpoint (Groq, Mistral, Together, etc.)',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    suggestedModels: ['llama-3.3-70b-versatile', 'mistral-large-latest'],
    hasFreeTier: true,
    supportsLiveDiscovery: true,
    keyPlaceholder: 'API key...',
    docsUrl: 'https://console.groq.com/keys',
  },
];

export const LLM_PROVIDER_MAP: Record<LlmProviderId, LlmProviderPreset> = Object.fromEntries(
  LLM_PROVIDER_PRESETS.map((p) => [p.id, p])
) as Record<LlmProviderId, LlmProviderPreset>;

export type LlmAuthMode = 'api_key' | 'oauth_chatgpt' | 'oauth_openrouter';

/**
 * Sanitized provider configuration sent to the browser.
 * Raw API keys and OAuth tokens are NEVER returned to the client — only encrypted at rest in Postgres.
 */
export interface LlmProviderConfigSummary {
  id: string;
  provider: LlmProviderId;
  authMode: LlmAuthMode;
  label: string;
  model: string;
  baseUrl: string | null;
  keyHint: string;
  accountEmail: string | null;
  tokenExpiresAt: string | null;
  isDefault: boolean;
  lastTestedAt: string | null;
  lastTestStatus: 'ok' | 'error' | null;
  lastTestError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AiChatImageAttachment {
  dataUrl: string;
  mimeType: string;
  name?: string;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  model?: string;
  providerLabel?: string;
  versionId?: string;
  imageCount?: number;
}

export interface AiDashboardVersion {
  id: string;
  prompt: string;
  summary: string;
  htmlCode: string;
  model?: string;
  providerLabel?: string;
  createdAt: string;
}

export interface AiSdkQueryRequest {
  action: 'meta' | 'summary' | 'query' | 'breakdowns' | 'reportData' | 'attribution' | 'creativeFatigue' | 'budgets';
  datePreset?: string;
  dateFrom?: string;
  dateTo?: string;
  month?: string;
  compareMode?: 'previous_period' | 'weekdays_matched' | 'none';
  campaign?: string;
  sources?: string[];
  accounts?: string[];
  metrics?: string[];
  fields?: string[];
  groupBy?: string[];
  breakdownType?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  limit?: number;
  reportingCurrency?: string;
  minSpend?: number;
}

/**
 * Bodies of the inline scripts in a report, without external or empty ones.
 * Scans forward once, so a malformed document cannot make it slow.
 */
export function extractInlineScripts(html: string): string[] {
  const bodies: string[] = [];
  const open = /<script\b/gi;
  const close = /<\/script/gi;
  while (open.exec(html)) {
    const tagEnd = html.indexOf('>', open.lastIndex);
    if (tagEnd === -1) break;
    close.lastIndex = tagEnd + 1;
    const end = close.exec(html);
    if (!end) break;
    const attrs = html.slice(open.lastIndex, tagEnd);
    const body = html.slice(tagEnd + 1, end.index).trim();
    if (body && !/\bsrc\s*=/i.test(attrs)) bodies.push(body);
    open.lastIndex = close.lastIndex;
  }
  return bodies;
}

/**
 * True when an inline script refers to window.UNO in any form, including UNO?.reportData(),
 * destructuring and aliases. The server and the report frame share this check.
 */
export function usesLiveUnoSdk(html: string): boolean {
  return /\bUNO\b/.test(extractInlineScripts(html).join('\n'));
}
