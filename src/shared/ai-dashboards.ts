export type DashboardRenderMode = 'studio_widgets' | 'ai_html';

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
  keyPlaceholder: string;
  docsUrl: string;
}

export const LLM_PROVIDER_PRESETS: LlmProviderPreset[] = [
  {
    id: 'openai',
    name: 'OpenAI (ChatGPT)',
    tagline: 'GPT-5, GPT-4.1 & o-series models via OpenAI API',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1',
    suggestedModels: ['gpt-5', 'gpt-5-mini', 'gpt-4.1', 'gpt-4.1-mini', 'gpt-4o'],
    hasFreeTier: false,
    keyPlaceholder: 'sk-proj-...',
    docsUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'anthropic',
    name: 'Anthropic (Claude)',
    tagline: 'Claude Sonnet & Opus — standout visual design & code quality',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
    suggestedModels: [
      'claude-sonnet-4-20250514',
      'claude-opus-4-20250514',
      'claude-3-7-sonnet-latest',
      'claude-3-5-haiku-latest',
    ],
    hasFreeTier: false,
    keyPlaceholder: 'sk-ant-...',
    docsUrl: 'https://console.anthropic.com/settings/keys',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    tagline: 'Gemini 2.5 Pro & Flash via Google AI Studio (free tier available)',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    suggestedModels: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'],
    hasFreeTier: true,
    keyPlaceholder: 'AIzaSy...',
    docsUrl: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'perplexity',
    name: 'Perplexity',
    tagline: 'Sonar & Sonar Pro models via Perplexity API',
    defaultBaseUrl: 'https://api.perplexity.ai',
    defaultModel: 'sonar-pro',
    suggestedModels: ['sonar-pro', 'sonar', 'sonar-reasoning-pro'],
    hasFreeTier: false,
    keyPlaceholder: 'pplx-...',
    docsUrl: 'https://www.perplexity.ai/settings/api',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    tagline: 'One key for 200+ paid & free (:free) models across all labs',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-sonnet-4',
    suggestedModels: [
      'anthropic/claude-sonnet-4',
      'openai/gpt-4.1',
      'google/gemini-2.5-pro',
      'deepseek/deepseek-chat-v3-0324:free',
      'google/gemini-2.0-flash-exp:free',
    ],
    hasFreeTier: true,
    keyPlaceholder: 'sk-or-v1-...',
    docsUrl: 'https://openrouter.ai/keys',
  },
  {
    id: 'custom',
    name: 'Custom OpenAI-Compatible',
    tagline: 'Any HTTPS OpenAI-compatible API endpoint (Groq, Mistral, Together, etc.)',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    suggestedModels: ['llama-3.3-70b-versatile', 'mistral-large-latest'],
    hasFreeTier: true,
    keyPlaceholder: 'API key...',
    docsUrl: 'https://console.groq.com/keys',
  },
];

export const LLM_PROVIDER_MAP: Record<LlmProviderId, LlmProviderPreset> = Object.fromEntries(
  LLM_PROVIDER_PRESETS.map((p) => [p.id, p])
) as Record<LlmProviderId, LlmProviderPreset>;

/**
 * Sanitized provider configuration sent to the browser.
 * Raw API keys are NEVER returned to the client — only encrypted at rest in Postgres.
 */
export interface LlmProviderConfigSummary {
  id: string;
  provider: LlmProviderId;
  label: string;
  model: string;
  baseUrl: string | null;
  keyHint: string;
  isDefault: boolean;
  lastTestedAt: string | null;
  lastTestStatus: 'ok' | 'error' | null;
  lastTestError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  model?: string;
  providerLabel?: string;
  versionId?: string;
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
  action: 'meta' | 'summary' | 'query' | 'breakdowns';
  datePreset?: string;
  dateFrom?: string;
  dateTo?: string;
  sources?: string[];
  accounts?: string[];
  metrics?: string[];
  fields?: string[];
  groupBy?: string[];
  breakdownType?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  limit?: number;
}
