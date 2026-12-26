import net from 'node:net';
import vm from 'node:vm';
import {
  LLM_PROVIDER_MAP,
  extractInlineScripts,
  usesLiveUnoSdk,
  type AiChatImageAttachment,
  type LlmAuthMode,
  type LlmProviderId,
} from '../../shared/ai-dashboards.js';
import type { StoredLlmProvider } from '../db/repository.js';
import { fetchChatGptPlanModels, OPENAI_RESOURCE } from './llm-oauth.js';
import { safeFetch } from './ssrf-guard.js';

export interface LlmChatInputMessage {
  role: 'user' | 'assistant';
  content: string;
  images?: AiChatImageAttachment[];
}

function parseImageDataUrl(img: AiChatImageAttachment): { mimeType: string; base64: string; dataUrl: string } | null {
  const m = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec((img.dataUrl || '').trim());
  if (!m) return null;
  const mimeType = m[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[1].toLowerCase();
  const base64 = m[2].replace(/\s+/g, '');
  return { mimeType, base64, dataUrl: `data:${mimeType};base64,${base64}` };
}

export interface LlmCompletionResult {
  text: string;
  model: string;
  truncated?: boolean;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
}

export interface ExtractedDashboardOutput {
  htmlCode: string;
  summary: string;
}

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /^metadata\.google\.internal$/i,
  /^169\.254\./,
  /^127\./,
  /^10\./,
  /^0\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^\[?::1\]?$/,
  /^\[?fe80:/i,
  /^\[?fc/i,
  /^\[?fd/i,
];

/**
 * Validates custom LLM API base URLs to prevent SSRF against private/metadata networks.
 */
export function validateLlmBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Base URL must be a valid HTTPS URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Custom LLM Base URL must use HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || PRIVATE_HOST_PATTERNS.some((re) => re.test(host))) {
    throw new Error('Private, loopback, or metadata hosts are not allowed for LLM endpoints.');
  }
  if (net.isIP(host)) {
    throw new Error('Raw IP addresses are not allowed for custom LLM endpoints. Use an HTTPS domain.');
  }
  return trimmed;
}

function resolveBaseUrl(provider: StoredLlmProvider): string {
  const preset = LLM_PROVIDER_MAP[provider.provider];
  if (provider.provider === 'custom') {
    if (!provider.baseUrl) {
      throw new Error('Custom provider requires an HTTPS Base URL.');
    }
    return validateLlmBaseUrl(provider.baseUrl);
  }
  if (provider.baseUrl) {
    return validateLlmBaseUrl(provider.baseUrl);
  }
  return preset.defaultBaseUrl;
}

function parseProviderError(status: number, bodyText: string): string {
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: { type?: string; code?: string; message?: string } | string;
      message?: string;
    };
    const errObj = typeof parsed.error === 'object' && parsed.error ? parsed.error : undefined;
    const errType = errObj?.type;
    const errCode = errObj?.code;
    const msg =
      typeof parsed.error === 'string'
        ? parsed.error
        : errObj?.message || parsed.message;

    if (errCode === 'subscription_sharing_usage_limit_exceeded') {
      return 'Your ChatGPT plan reached its usage cap for UNO Data. Review your weekly app limit in ChatGPT Settings -> Usage (https://chatgpt.com/settings/usage) or wait for it to reset.';
    }
    if (errCode === 'subscription_sharing_usage_unavailable') {
      return 'ChatGPT plan usage verification is temporarily unavailable. Please try again in a moment.';
    }
    if (status === 429 || errType === 'rate_limit_error') {
      return `Provider rate limit (429): Your account hit its per-minute token/request limit (this is a temporary speed limit, not out of credits). Wait 30-60 seconds and try again. Details: ${(msg || '').slice(0, 180)}`;
    }
    if (msg) return `Provider error (${status}): ${msg.slice(0, 320)}`;
  } catch {
    // ignore JSON parse failure
  }
  return `Provider error (${status}): ${bodyText.slice(0, 220) || 'Request failed'}`;
}

async function generateChatGptResponsesStream(
  provider: StoredLlmProvider,
  options: {
    systemPrompt: string;
    messages: LlmChatInputMessage[];
    isConnectionTest?: boolean;
    onProgress?: (chars: number) => void;
  },
  signal: AbortSignal,
  touchActivity: () => void
): Promise<LlmCompletionResult> {
  const accessToken = provider.oauth?.accessToken;
  if (!accessToken) {
    throw new Error('ChatGPT OAuth token is missing. Reconnect your ChatGPT account in Connect Model.');
  }

  const sendRequest = async (includeReasoning: boolean) => {
    const body: Record<string, unknown> = {
      model: provider.model,
      instructions: options.systemPrompt,
      input: options.messages.map((m) => {
        if (m.role === 'user' && m.images && m.images.length > 0) {
          const parts: Array<Record<string, unknown>> = [{ type: 'input_text', text: m.content }];
          for (const img of m.images) {
            const parsed = parseImageDataUrl(img);
            if (parsed) {
              parts.push({ type: 'input_image', image_url: parsed.dataUrl });
            }
          }
          return { role: m.role, content: parts };
        }
        return { role: m.role, content: m.content };
      }),
      store: false,
      stream: true,
    };
    if (includeReasoning && !options.isConnectionTest && /^(o[1-9]|gpt-[5-9])/i.test(provider.model.trim())) {
      body.reasoning = { effort: 'low' };
    }
    return fetch(`${OPENAI_RESOURCE}/responses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(body),
      signal,
    });
  };

  let res = await sendRequest(true);
  touchActivity();
  if (res.status === 400) {
    const errText = await res.text();
    if (/reasoning/i.test(errText)) {
      res = await sendRequest(false);
      touchActivity();
    } else {
      throw new Error(parseProviderError(res.status, errText));
    }
  }

  if (!res.ok) {
    const errText = await res.text();
    if (res.status === 401) {
      throw new Error('Your ChatGPT OAuth session expired or was revoked. Open Connect Model and click Reconnect ChatGPT.');
    }
    throw new Error(parseProviderError(res.status, errText));
  }

  if (!res.body) {
    throw new Error('OpenAI Responses stream returned an empty body.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let resolvedModel = provider.model;
  let completed = false;
  let truncated = false;
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;
  let lastProgressAt = 0;

  const emitProgress = () => {
    if (!options.onProgress) return;
    const now = Date.now();
    if (now - lastProgressAt >= 200) {
      lastProgressAt = now;
      options.onProgress(text.length);
    }
  };

  const processEventData = (rawData: string) => {
    const trimmed = rawData.trim();
    if (!trimmed || trimmed === '[DONE]') return;
    let evt: Record<string, unknown>;
    try {
      evt = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = String(evt.type || '');
    if (type === 'response.output_text.delta' && typeof evt.delta === 'string') {
      text += evt.delta;
      emitProgress();
      return;
    }
    if (type === 'response.in_progress' || type === 'response.reasoning_summary_text.delta' || type === 'response.output_item.added') {
      emitProgress();
      return;
    }
    if (type === 'response.completed') {
      completed = true;
      const resp = evt.response as
        | {
            model?: string;
            usage?: { input_tokens?: number; output_tokens?: number };
            output?: Array<{ content?: Array<{ type?: string; text?: string }> }>;
          }
        | undefined;
      if (resp?.model) resolvedModel = resp.model;
      if (resp?.usage) {
        inputTokens = resp.usage.input_tokens;
        outputTokens = resp.usage.output_tokens;
      }
      if (!text && Array.isArray(resp?.output)) {
        text = resp.output
          .flatMap((o) => o.content || [])
          .filter((c) => typeof c.text === 'string')
          .map((c) => c.text || '')
          .join('\n');
      }
      return;
    }
    if (type === 'response.incomplete') {
      completed = true;
      truncated = true;
      const resp = evt.response as
        | { model?: string; usage?: { input_tokens?: number; output_tokens?: number } }
        | undefined;
      if (resp?.model) resolvedModel = resp.model;
      if (resp?.usage) {
        inputTokens = resp.usage.input_tokens;
        outputTokens = resp.usage.output_tokens;
      }
      return;
    }
    if (type === 'response.failed' || type === 'error') {
      const resp = evt.response as { error?: { code?: string; message?: string } } | undefined;
      const errObj = resp?.error || (evt.error as { code?: string; message?: string } | undefined);
      const code = errObj?.code || '';
      if (code === 'subscription_sharing_usage_limit_exceeded') {
        throw new Error(
          'Your ChatGPT plan reached its usage cap for UNO Data. Review your weekly app limit in ChatGPT Settings -> Usage (https://chatgpt.com/settings/usage) or wait for it to reset.'
        );
      }
      if (code === 'subscription_sharing_usage_unavailable') {
        throw new Error('ChatGPT plan usage verification is temporarily unavailable. Please try again in a moment.');
      }
      throw new Error(errObj?.message || `ChatGPT Responses stream failed (${code || type}).`);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    touchActivity();
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

    let sepIndex: number;
    while ((sepIndex = buffer.indexOf('\n\n')) !== -1) {
      const chunk = buffer.slice(0, sepIndex);
      buffer = buffer.slice(sepIndex + 2);
      const dataLines = chunk
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim());
      if (dataLines.length > 0) {
        processEventData(dataLines.join('\n'));
      }
    }
  }

  if (buffer.trim()) {
    const dataLines = buffer
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim());
    if (dataLines.length > 0) {
      processEventData(dataLines.join('\n'));
    }
  }

  if (!completed && !text.trim()) {
    throw new Error('ChatGPT response stream ended before completion. Please try again.');
  }

  options.onProgress?.(text.length);
  return {
    text,
    model: resolvedModel,
    // Only response.completed means success; a stream that just ends was cut off
    truncated: truncated || !completed,
    usage: { inputTokens, outputTokens },
  };
}

export async function generateLlmCompletion(
  provider: StoredLlmProvider,
  options: {
    systemPrompt: string;
    messages: LlmChatInputMessage[];
    maxTokens?: number;
    temperature?: number;
    appUrl?: string;
    timeoutMs?: number;
    isConnectionTest?: boolean;
    onProgress?: (chars: number) => void;
    signal?: AbortSignal;
  }
): Promise<LlmCompletionResult> {
  // Activity-based idle timeout (resets on every incoming stream chunk) + hard total ceiling
  // so active streaming dashboards never get cut off mid-build, while stalled streams fail fast.
  const createLinkedController = (idleMs: number, maxTotalMs: number) => {
    const controller = new AbortController();
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let totalTimer: ReturnType<typeof setTimeout> | null = null;

    const resetIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => controller.abort(), idleMs);
    };

    resetIdleTimer();
    totalTimer = setTimeout(() => controller.abort(), maxTotalMs);

    const onExternalAbort = () => controller.abort();
    if (options.signal) {
      if (options.signal.aborted) controller.abort();
      else options.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
    const cleanup = () => {
      if (idleTimer) clearTimeout(idleTimer);
      if (totalTimer) clearTimeout(totalTimer);
      if (options.signal) options.signal.removeEventListener('abort', onExternalAbort);
    };
    return { controller, cleanup, touchActivity: resetIdleTimer };
  };

  const isStreamingProvider =
    provider.authMode === 'oauth_chatgpt' ||
    (Boolean(options.onProgress) && !options.isConnectionTest && provider.provider !== 'gemini' && provider.provider !== 'perplexity');
  const idleTimeoutMs = options.timeoutMs ?? (isStreamingProvider ? 90_000 : 210_000);
  const maxDurationMs = options.isConnectionTest ? options.timeoutMs ?? 30_000 : Math.max(idleTimeoutMs, 300_000);

  if (provider.authMode === 'oauth_chatgpt') {
    const { controller, cleanup, touchActivity } = createLinkedController(idleTimeoutMs, maxDurationMs);
    try {
      return await generateChatGptResponsesStream(provider, options, controller.signal, touchActivity);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        if (options.signal?.aborted) throw new Error('Generation cancelled.');
        throw new Error('ChatGPT stopped responding before finishing the report. Please try again or switch to a faster model.');
      }
      throw err;
    } finally {
      cleanup();
    }
  }

  if (!provider.apiKey) {
    throw new Error('Stored API key is empty. Please update this provider with a valid API key.');
  }

  const baseUrl = resolveBaseUrl(provider);
  const maxTokens = options.maxTokens ?? 24000;
  const temperature = options.temperature ?? 0.35;
  const { controller, cleanup, touchActivity } = createLinkedController(idleTimeoutMs, maxDurationMs);

  try {
    if (provider.provider === 'anthropic') {
      const modelId = provider.model.trim().toLowerCase();
      const isClaude55Family = /^claude-(sonnet|opus|haiku)-5-5/.test(modelId);
      const isClaude5OrFable = /^claude-(sonnet|opus|haiku|fable|mythos)-5/.test(modelId);
      const wantStream = Boolean(options.onProgress && !options.isConnectionTest);

      // Build Anthropic payload tuned for fast, reliable HTML dashboard generation:
      // - On Claude 5.5 models: disable up-front thinking with `between_tools` + `low` effort so
      //   responses start immediately (~5-15s instead of 60-120s), spend 100% of max_tokens on
      //   actual HTML/CSS/JS, and stay safely inside Tier 1 OTPM limits.
      // - On Claude 5 / Fable 5.x models: use `low` effort for fast latency.
      // - Cache the system prompt ephemerally for faster, cheaper follow-up edits.
      const anthropicBody: Record<string, unknown> = {
        model: provider.model,
        max_tokens: Math.min(maxTokens, 24000),
        ...(wantStream ? { stream: true } : {}),
        system: [
          {
            type: 'text',
            text: options.systemPrompt,
            cache_control: { type: 'ephemeral' },
          },
        ],
        messages: options.messages.map((m) => {
          if (m.role === 'user' && m.images && m.images.length > 0) {
            const blocks: Array<Record<string, unknown>> = [];
            for (const img of m.images) {
              const parsed = parseImageDataUrl(img);
              if (parsed) {
                blocks.push({
                  type: 'image',
                  source: {
                    type: 'base64',
                    media_type: parsed.mimeType,
                    data: parsed.base64,
                  },
                });
              }
            }
            blocks.push({ type: 'text', text: m.content });
            return { role: m.role, content: blocks };
          }
          return { role: m.role, content: m.content };
        }),
      };

      if (isClaude55Family) {
        anthropicBody.thinking = { type: 'between_tools' };
        anthropicBody.output_config = { effort: 'low' };
      } else if (isClaude5OrFable) {
        anthropicBody.output_config = { effort: 'low' };
      }

      const res = await safeFetch(`${baseUrl}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': provider.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(anthropicBody),
        signal: controller.signal,
        requireHttps: true,
        disallowIpLiterals: true,
        maxRedirects: 2,
      });

      if (!res.ok) {
        const bodyText = await res.text();
        throw new Error(parseProviderError(res.status, bodyText));
      }

      if (wantStream && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        let text = '';
        let resolvedModel = provider.model;
        let stopReason = '';
        let inputTokens: number | undefined;
        let outputTokens: number | undefined;
        let lastEmit = 0;

        const parseChunk = (raw: string) => {
          const dataLines = raw
            .split(/\r?\n/)
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).trim());
          if (dataLines.length === 0) return;
          const payload = dataLines.join('\n');
          if (!payload || payload === '[DONE]') return;
          try {
            const evt = JSON.parse(payload) as Record<string, unknown>;
            if (evt.type === 'message_start') {
              const msg = evt.message as { model?: string; usage?: { input_tokens?: number } } | undefined;
              if (msg?.model) resolvedModel = msg.model;
              if (msg?.usage?.input_tokens) inputTokens = msg.usage.input_tokens;
            } else if (evt.type === 'content_block_delta') {
              const delta = evt.delta as { type?: string; text?: string } | undefined;
              if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
                text += delta.text;
                const now = Date.now();
                if (now - lastEmit >= 200) {
                  lastEmit = now;
                  options.onProgress?.(text.length);
                }
              }
            } else if (evt.type === 'message_delta') {
              const delta = evt.delta as { stop_reason?: string } | undefined;
              const usage = evt.usage as { output_tokens?: number } | undefined;
              if (delta?.stop_reason) stopReason = delta.stop_reason;
              if (usage?.output_tokens) outputTokens = usage.output_tokens;
            } else if (evt.type === 'error') {
              const errObj = evt.error as { message?: string } | undefined;
              throw new Error(errObj?.message || 'Anthropic stream error');
            }
          } catch (e) {
            if (e instanceof Error && /Anthropic stream error/i.test(e.message)) throw e;
          }
        };

        touchActivity();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          touchActivity();
          buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
          let idx: number;
          while ((idx = buf.indexOf('\n\n')) !== -1) {
            parseChunk(buf.slice(0, idx));
            buf = buf.slice(idx + 2);
          }
        }
        if (buf.trim()) parseChunk(buf);
        options.onProgress?.(text.length);
        return {
          text,
          model: resolvedModel,
          truncated: stopReason === 'max_tokens',
          usage: { inputTokens, outputTokens },
        };
      }

      const bodyText = await res.text();
      const data = JSON.parse(bodyText) as {
        model?: string;
        stop_reason?: string;
        content?: Array<{ type: string; text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      const text = (data.content || [])
        .filter((c) => c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text)
        .join('\n');
      return {
        text,
        model: data.model || provider.model,
        truncated: data.stop_reason === 'max_tokens',
        usage: {
          inputTokens: data.usage?.input_tokens,
          outputTokens: data.usage?.output_tokens,
        },
      };
    }

    if (provider.provider === 'gemini') {
      const endpoint = `${baseUrl}/models/${encodeURIComponent(provider.model)}:generateContent`;
      const res = await safeFetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': provider.apiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: options.systemPrompt }],
          },
          contents: options.messages.map((m) => {
            const parts: Array<Record<string, unknown>> = [];
            if (m.role === 'user' && m.images && m.images.length > 0) {
              for (const img of m.images) {
                const parsed = parseImageDataUrl(img);
                if (parsed) {
                  parts.push({
                    inlineData: {
                      mimeType: parsed.mimeType,
                      data: parsed.base64,
                    },
                  });
                }
              }
            }
            parts.push({ text: m.content });
            return {
              role: m.role === 'assistant' ? 'model' : 'user',
              parts,
            };
          }),
          generationConfig: {
            maxOutputTokens: Math.min(maxTokens, 24000),
          },
        }),
        signal: controller.signal,
        requireHttps: true,
        disallowIpLiterals: true,
        maxRedirects: 2,
      });
      const bodyText = await res.text();
      if (!res.ok) throw new Error(parseProviderError(res.status, bodyText));
      const data = JSON.parse(bodyText) as {
        candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      const text = (data.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || '')
        .join('\n');
      options.onProgress?.(text.length);
      return {
        text,
        model: provider.model,
        truncated: data.candidates?.[0]?.finishReason === 'MAX_TOKENS',
        usage: {
          inputTokens: data.usageMetadata?.promptTokenCount,
          outputTokens: data.usageMetadata?.candidatesTokenCount,
        },
      };
    }

    // OpenAI, Perplexity, OpenRouter, and Custom OpenAI-compatible endpoints
    const chatUrl = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${provider.apiKey}`,
    };
    if (provider.provider === 'openrouter') {
      headers['HTTP-Referer'] = options.appUrl || 'https://data.unomarketing.net';
      headers['X-Title'] = 'UNO Data AI Dashboards';
    }

    const wantStream = Boolean(options.onProgress && !options.isConnectionTest && provider.provider !== 'perplexity');
    const payload: Record<string, unknown> = {
      model: provider.model,
      ...(wantStream ? { stream: true } : {}),
      messages: [
        { role: 'system', content: options.systemPrompt },
        ...options.messages.map((m) => {
          if (m.role === 'user' && m.images && m.images.length > 0) {
            const parts: Array<Record<string, unknown>> = [{ type: 'text', text: m.content }];
            for (const img of m.images) {
              const parsed = parseImageDataUrl(img);
              if (parsed) {
                parts.push({ type: 'image_url', image_url: { url: parsed.dataUrl } });
              }
            }
            return { role: m.role, content: parts };
          }
          return { role: m.role, content: m.content };
        }),
      ],
    };

    // OpenAI reasoning & GPT-5/GPT-6 models use max_completion_tokens and low reasoning_effort for speed
    const isReasoningModel =
      provider.provider === 'openai' && /^(o[1-9]|gpt-[5-9])/i.test(provider.model.trim());
    if (isReasoningModel) {
      payload.max_completion_tokens = Math.min(maxTokens, 24000);
      if (!options.isConnectionTest) {
        payload.reasoning_effort = 'low';
      }
    } else {
      payload.max_tokens = Math.min(maxTokens, provider.provider === 'openrouter' ? 24000 : 16384);
      payload.temperature = temperature;
    }

    const res = await safeFetch(chatUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
      requireHttps: true,
      disallowIpLiterals: true,
      maxRedirects: 2,
    });
    if (!res.ok) {
      const bodyText = await res.text();
      throw new Error(parseProviderError(res.status, bodyText));
    }

    if (wantStream && res.body && (res.headers.get('content-type') || '').includes('text/event-stream')) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let text = '';
      let resolvedModel = provider.model;
      let finishReason = '';
      let lastEmit = 0;

      const parseSse = (raw: string) => {
        for (const line of raw.split(/\r?\n/)) {
          if (!line.startsWith('data:')) continue;
          const payloadStr = line.slice(5).trim();
          if (!payloadStr || payloadStr === '[DONE]') continue;
          try {
            const evt = JSON.parse(payloadStr) as {
              model?: string;
              choices?: Array<{
                finish_reason?: string | null;
                delta?: { content?: string };
              }>;
            };
            if (evt.model) resolvedModel = evt.model;
            const choice = evt.choices?.[0];
            if (choice?.delta?.content) {
              text += choice.delta.content;
              const now = Date.now();
              if (now - lastEmit >= 200) {
                lastEmit = now;
                options.onProgress?.(text.length);
              }
            }
            if (choice?.finish_reason) finishReason = choice.finish_reason;
          } catch {
            // ignore non-JSON keepalives
          }
        }
      };

      touchActivity();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        touchActivity();
        buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
        let idx: number;
        while ((idx = buf.indexOf('\n\n')) !== -1) {
          parseSse(buf.slice(0, idx));
          buf = buf.slice(idx + 2);
        }
      }
      if (buf.trim()) parseSse(buf);
      options.onProgress?.(text.length);
      return {
        text,
        model: resolvedModel,
        truncated: finishReason === 'length',
      };
    }

    const bodyText = await res.text();
    const data = JSON.parse(bodyText) as {
      model?: string;
      choices?: Array<{
        finish_reason?: string;
        message?: { content?: string | Array<{ type?: string; text?: string }> };
      }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const rawContent = data.choices?.[0]?.message?.content;
    const text =
      typeof rawContent === 'string'
        ? rawContent
        : Array.isArray(rawContent)
        ? rawContent.map((p) => p.text || '').join('\n')
        : '';

    return {
      text,
      model: data.model || provider.model,
      truncated: data.choices?.[0]?.finish_reason === 'length',
      usage: {
        inputTokens: data.usage?.prompt_tokens,
        outputTokens: data.usage?.completion_tokens,
      },
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      if (options.signal?.aborted) throw new Error('Generation cancelled.');
      throw new Error('LLM request timed out. Try a faster model or a more focused prompt.');
    }
    throw err;
  } finally {
    cleanup();
  }
}

export async function testLlmProviderConnection(
  provider: StoredLlmProvider,
  appUrl?: string
): Promise<{ ok: boolean; model: string; reply: string }> {
  const res = await generateLlmCompletion(provider, {
    systemPrompt: 'Reply with the single word OK.',
    messages: [{ role: 'user', content: 'Connection test. Reply OK.' }],
    maxTokens: 128,
    temperature: 0,
    appUrl,
    timeoutMs: 30_000,
    isConnectionTest: true,
  });
  return {
    ok: true,
    model: res.model,
    reply: res.text.trim().slice(0, 60) || 'OK',
  };
}

/**
 * Fetches live available models directly from the provider's official /models API
 * so users always see newly released models without relying on hardcoded lists.
 */
export async function discoverProviderModels(input: {
  provider: LlmProviderId;
  authMode?: LlmAuthMode;
  apiKey?: string | null;
  oauthAccessToken?: string | null;
  baseUrl?: string | null;
}): Promise<Array<{ id: string; label: string; ownedBy?: string }>> {
  if (input.authMode === 'oauth_chatgpt') {
    if (!input.oauthAccessToken) {
      throw new Error('ChatGPT OAuth session is missing an access token. Reconnect your ChatGPT account.');
    }
    return fetchChatGptPlanModels(input.oauthAccessToken);
  }

  const preset = LLM_PROVIDER_MAP[input.provider];
  const apiKey = (input.apiKey || '').trim();
  const baseUrl =
    input.provider === 'custom'
      ? validateLlmBaseUrl(input.baseUrl || '')
      : input.baseUrl
      ? validateLlmBaseUrl(input.baseUrl)
      : preset.defaultBaseUrl;

  if (input.provider === 'perplexity') {
    return preset.suggestedModels.map((id) => ({ id, label: id, ownedBy: 'perplexity' }));
  }

  if (input.provider !== 'openrouter' && !apiKey) {
    throw new Error('Enter your API key first to fetch live models from this provider.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);

  try {
    if (input.provider === 'anthropic') {
      const res = await safeFetch(`${baseUrl}/models?limit=100`, {
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        signal: controller.signal,
        requireHttps: true,
        disallowIpLiterals: true,
        maxRedirects: 2,
      });
      const bodyText = await res.text();
      if (!res.ok) throw new Error(parseProviderError(res.status, bodyText));
      const data = JSON.parse(bodyText) as {
        data?: Array<{ id: string; display_name?: string }>;
      };
      return (data.data || [])
        .filter((m) => m && typeof m.id === 'string')
        .map((m) => ({
          id: m.id,
          label: m.display_name ? `${m.display_name} (${m.id})` : m.id,
          ownedBy: 'anthropic',
        }));
    }

    if (input.provider === 'gemini') {
      const res = await safeFetch(`${baseUrl}/models?pageSize=100`, {
        headers: {
          'x-goog-api-key': apiKey,
        },
        signal: controller.signal,
        requireHttps: true,
        disallowIpLiterals: true,
        maxRedirects: 2,
      });
      const bodyText = await res.text();
      if (!res.ok) throw new Error(parseProviderError(res.status, bodyText));
      const data = JSON.parse(bodyText) as {
        models?: Array<{
          name: string;
          displayName?: string;
          supportedGenerationMethods?: string[];
        }>;
      };
      return (data.models || [])
        .filter(
          (m) =>
            m &&
            typeof m.name === 'string' &&
            (!m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
        )
        .map((m) => {
          const id = m.name.replace(/^models\//, '');
          return {
            id,
            label: m.displayName ? `${m.displayName} (${id})` : id,
            ownedBy: 'google',
          };
        })
        .filter((m) => !/embedding|aqa|imagen|veo|tts|transcribe/i.test(m.id));
    }

    // OpenAI, OpenRouter, and Custom OpenAI-compatible /models
    const headers: Record<string, string> = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await safeFetch(`${baseUrl}/models`, {
      headers,
      signal: controller.signal,
      requireHttps: true,
      disallowIpLiterals: true,
      maxRedirects: 2,
    });
    const bodyText = await res.text();
    if (!res.ok) throw new Error(parseProviderError(res.status, bodyText));
    const data = JSON.parse(bodyText) as {
      data?: Array<{ id: string; name?: string; owned_by?: string; created?: number }>;
    };

    let models = (data.data || []).filter((m) => m && typeof m.id === 'string');

    if (input.provider === 'openai') {
      // Keep chat/reasoning text models and sort newest first
      models = models
        .filter(
          (m) =>
            /^(gpt-|o[1-9]|chatgpt-)/i.test(m.id) &&
            !/audio|realtime|transcribe|tts|whisper|dall-e|image|embedding|moderation|search|sora|live/i.test(m.id)
        )
        .sort((a, b) => (b.created || 0) - (a.created || 0));
    } else if (input.provider === 'openrouter') {
      // Keep popular frontier + :free models near the top
      models = models.slice(0, 180);
    }

    return models.map((m) => ({
      id: m.id,
      label: m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id,
      ownedBy: m.owned_by,
    }));
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Fetching live models timed out.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Extracts a standalone HTML document and a clean plain-text assistant summary
 * from an LLM response (handles ```html fences, bare <!DOCTYPE html>, or partial HTML).
 * With `requireFullDocument`, a snippet is an error, so it cannot replace a whole existing report.
 */
export function extractHtmlFromLlmResponse(
  rawText: string,
  options?: { truncated?: boolean; requireFullDocument?: boolean }
): ExtractedDashboardOutput {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('The model returned an empty response. Please try again.');
  }

  const snippetError =
    'The model returned part of a report instead of the full HTML document, so your previous report was kept intact. Please try again.';
  let htmlCode = '';
  let summary = '';

  // 1. Prefer a complete <!DOCTYPE html> ... </html> or <html ...> ... </html> document
  //    (greedy to the LAST </html> so inner template literals or backticks inside <script> never truncate extraction).
  const fullDocMatch = trimmed.match(/(<!doctype\s+html[\s\S]*<\/html>|<html\b[\s\S]*<\/html>)/i);
  if (fullDocMatch) {
    htmlCode = fullDocMatch[1].trim();
    summary = trimmed.replace(fullDocMatch[0], '').trim();
  } else {
    // 2. Fall back to fenced ```html ... ``` or ``` ... ``` block containing HTML
    const fenceRegex = /```(?:html|htm)?\s*\n([\s\S]*?)```/gi;
    let bestMatch: { full: string; code: string } | null = null;
    let match: RegExpExecArray | null;
    while ((match = fenceRegex.exec(trimmed)) !== null) {
      const candidate = match[1].trim();
      if (/<(?:!doctype|html|head|body|div|main|section|style|script)/i.test(candidate)) {
        if (!bestMatch || candidate.length > bestMatch.code.length) {
          bestMatch = { full: match[0], code: candidate };
        }
      }
    }

    if (bestMatch) {
      htmlCode = bestMatch.code;
      summary = trimmed.replace(bestMatch.full, '').trim();
    } else {
      // Check for truncated output (single reply hit its per-message length limit before closing </html> / ```)
      const hasUnclosedDoc = /```(?:html|htm)?\s*\n[\s\S]*<(?:!doctype|html)/i.test(trimmed) || /<!doctype\s+html/i.test(trimmed);
      if (options?.truncated || hasUnclosedDoc) {
        throw new Error(
          'This single reply hit the per-message response length limit before finishing the dashboard script (your API credits are fine). Try asking for a more concise single-page or 2-section layout.'
        );
      }

      if (hasPatchMarkers(trimmed)) {
        throw new Error(
          'The model returned edit instructions instead of a full report, so your previous report was kept intact. Please try again.'
        );
      }

      if (/<(?:div|main|section|header|style|script|article)\b/i.test(trimmed)) {
        if (options?.requireFullDocument) throw new Error(snippetError);
        // 3. Fragment HTML fallback — wrap cleanly in a document shell
        htmlCode = `<!DOCTYPE html>\n<html lang="en">\n<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>\n<body>\n${trimmed}\n</body>\n</html>`;
        summary = 'Generated live HTML dashboard.';
      } else {
        throw new Error(
          'The model responded with text instead of HTML code. Try asking it to output the complete HTML dashboard inside a ```html code block.'
        );
      }
    }
  }

  // Strip any accidental leading/trailing markdown fence lines that leaked into htmlCode
  htmlCode = htmlCode
    .replace(/^```(?:html|htm)?\s*\r?\n/i, '')
    .replace(/\r?\n```\s*$/i, '')
    .trim();

  // Catch truncated scripts inside an otherwise matched block
  const openScripts = (htmlCode.match(/<script\b[^>]*>/gi) || []).length;
  const closeScripts = (htmlCode.match(/<\/script>/gi) || []).length;
  if (openScripts > closeScripts) {
    throw new Error(
      'The generated HTML was cut off inside its <script> block. Try again or ask for a slightly more concise layout.'
    );
  }

  // Ensure document shell if model returned a partial snippet inside ```html
  if (!/<html[\s>]/i.test(htmlCode)) {
    if (options?.requireFullDocument) throw new Error(snippetError);
    htmlCode = `<!DOCTYPE html>\n<html lang="en">\n<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>\n<body>\n${htmlCode}\n</body>\n</html>`;
  }

  // Clean up summary text
  const cleanSummary = summary
    .replace(/```[\s\S]*?```/g, '')
    .replace(/```(?:html|htm)?/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 600);

  return {
    htmlCode,
    summary: cleanSummary || 'Dashboard updated with live UNO Data SDK queries.',
  };
}

/**
 * Replaces every inline base64 data:image/... URI (> 120 chars) with a compact token before
 * sending existing HTML back to the LLM so the model never wastes output tokens copying
 * base64 blobs verbatim.
 */
export function stripInlineDataImages(
  html: string,
  primaryLogoUrl?: string | null,
  primaryPlaceholder = '__UNO_BRAND_LOGO__'
): { html: string; replacements: Array<[string, string]> } {
  if (!html) return { html, replacements: [] };
  const replacements: Array<[string, string]> = [];
  const seen = new Map<string, string>();
  let out = html;

  if (primaryLogoUrl && primaryLogoUrl.startsWith('data:') && out.includes(primaryLogoUrl)) {
    seen.set(primaryLogoUrl, primaryPlaceholder);
    replacements.push([primaryPlaceholder, primaryLogoUrl]);
    out = out.split(primaryLogoUrl).join(primaryPlaceholder);
  }

  let seq = 0;
  const dataImgRegex = /data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]{120,}/gi;
  out = out.replace(dataImgRegex, (match) => {
    const existing = seen.get(match);
    if (existing) return existing;
    seq += 1;
    const token = `__UNO_INLINE_IMG_${seq}__`;
    seen.set(match, token);
    replacements.push([token, match]);
    return token;
  });

  return { html: out, replacements };
}

/**
 * Restores compact placeholder tokens back to their exact original inline data:image/... URIs.
 */
export function restoreInlineDataImages(
  html: string,
  replacements: Array<[string, string]>
): string {
  if (!html || replacements.length === 0) return html;
  let out = html;
  for (const [token, original] of replacements) {
    if (out.includes(token)) {
      out = out.split(token).join(original);
    }
    const encoded = encodeURIComponent(token);
    if (encoded !== token && out.includes(encoded)) {
      out = out.split(encoded).join(original);
    }
  }
  return out;
}

/**
 * Detects whether an LLM HTML reply was cut off before closing its script/document.
 */
export function isHtmlReplyIncomplete(rawText: string): boolean {
  const trimmed = rawText.trim();
  if (!trimmed) return false;
  const startsHtml = /```(?:html|htm)?\s*\n[\s\S]*<(?:!doctype|html)/i.test(trimmed) || /<!doctype\s+html/i.test(trimmed) || /<html[\s>]/i.test(trimmed);
  if (!startsHtml) return false;

  const hasClosingHtml = /<\/html>/i.test(trimmed);
  const openScripts = (trimmed.match(/<script\b[^>]*>/gi) || []).length;
  const closeScripts = (trimmed.match(/<\/script>/gi) || []).length;
  return !hasClosingHtml || openScripts > closeScripts;
}

/**
 * Stitches a continuation chunk onto a truncated LLM HTML response while stripping
 * any redundant opening code fence or duplicated boundary lines.
 */
export function stitchContinuationText(previous: string, continuation: string): string {
  if (!continuation) return previous;
  let next = continuation;

  // If the previous chunk is inside an unclosed ``` fence and the model opened a fresh ```html fence, strip it
  const fenceCount = (previous.match(/```/g) || []).length;
  if (fenceCount % 2 === 1) {
    const redundantFence = next.match(/^[\s\S]{0,120}?```(?:html|htm)?\s*\r?\n/i);
    if (redundantFence && !/<(?:div|script|style|tr|td|section|header|footer|html|body)/i.test(redundantFence[0])) {
      next = next.slice(redundantFence[0].length);
    }
  }

  // Deduplicate exact suffix/prefix overlap (when models repeat the last 1-2 lines before continuing)
  const maxOverlap = Math.min(260, previous.length, next.length);
  for (let len = maxOverlap; len >= 12; len -= 1) {
    if (previous.endsWith(next.slice(0, len))) {
      return previous + next.slice(len);
    }
  }

  // Also handle newline/whitespace boundary repeat of the last non-empty line
  const prevLines = previous.split(/\r?\n/);
  const lastNonEmpty = [...prevLines].reverse().find((l) => l.trim().length >= 16);
  if (lastNonEmpty) {
    const trimmedNext = next.replace(/^\s+/, '');
    if (trimmedNext.startsWith(lastNonEmpty.trim())) {
      const idx = next.indexOf(lastNonEmpty.trim());
      if (idx >= 0 && idx <= 40) {
        return previous + next.slice(idx + lastNonEmpty.trim().length);
      }
    }
  }

  return previous + next;
}

/**
 * Parses every inline classic <script> block in an HTML document without executing it.
 * Returns the SyntaxError message if any inline script fails to parse, or null if valid.
 */
export function findInlineScriptSyntaxError(html: string): string | null {
  const scriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRegex.exec(html)) !== null) {
    const attrs = match[1] || '';
    const body = (match[2] || '').trim();
    if (!body) continue;
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const typeMatch = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs);
    if (typeMatch) {
      const t = typeMatch[1].toLowerCase();
      if (t !== 'text/javascript' && t !== 'application/javascript') continue;
    }
    try {
      new vm.Script(body);
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  }
  return null;
}

/**
 * Validates that a generated AI dashboard HTML document is complete, wired to the live
 * window.UNO SDK, and has syntactically valid inline JavaScript. Returns null if healthy.
 */
export function validateDashboardHtml(html: string): string | null {
  const trimmed = (html || '').trim();
  if (!trimmed) return 'Generated HTML is empty.';
  const openScripts = (trimmed.match(/<script\b[^>]*>/gi) || []).length;
  const closeScripts = (trimmed.match(/<\/script>/gi) || []).length;
  if (openScripts === 0) {
    return 'Generated HTML is missing an inline <script> block wired to window.UNO.';
  }
  if (openScripts > closeScripts) {
    return 'Generated HTML was cut off inside a <script> block before </script>.';
  }
  if (hasPatchMarkers(trimmed)) {
    return 'Generated HTML contains leftover SEARCH/REPLACE edit markers.';
  }
  if (extractInlineScripts(trimmed).length === 0) {
    return 'Generated HTML has no inline <script> body to load live UNO Data.';
  }
  if (!usesLiveUnoSdk(trimmed)) {
    return 'Generated HTML script never calls window.UNO (for example UNO.reportData()).';
  }
  const syntaxErr = findInlineScriptSyntaxError(trimmed);
  if (syntaxErr) {
    return `JavaScript syntax error in inline <script>: ${syntaxErr}`;
  }
  return null;
}

export interface HtmlPatchBlock {
  search: string;
  replace: string;
}

const PATCH_START = /<{5,9}\s*SEARCH\s*$/;
const PATCH_DIVIDER = /^={5,9}\s*$/;
const PATCH_END = /^\s*>{5,9}\s*REPLACE\b/;

/** True when text holds SEARCH / REPLACE markers, which never belong in a saved report. */
export function hasPatchMarkers(text: string): boolean {
  return text.split(/\r?\n/).some((line) => PATCH_START.test(line) || PATCH_END.test(line));
}

/**
 * Extracts surgical SEARCH / REPLACE diff blocks from an LLM edit reply.
 * Returns null if the reply does not contain any SEARCH / REPLACE blocks.
 * `incomplete` means a block was cut off or malformed, so applying the rest would lose an edit.
 */
export function extractPatchBlocks(rawText: string): {
  patches: HtmlPatchBlock[];
  summary: string;
  incomplete: boolean;
} | null {
  if (!hasPatchMarkers(rawText)) return null;

  const patches: HtmlPatchBlock[] = [];
  const outside: string[] = [];
  let section: 'outside' | 'search' | 'replace' = 'outside';
  let search: string[] = [];
  let replace: string[] = [];
  let incomplete = false;

  for (const line of rawText.replace(/\r\n/g, '\n').split('\n')) {
    if (PATCH_START.test(line)) {
      if (section !== 'outside') incomplete = true;
      section = 'search';
      search = [];
      replace = [];
    } else if (section === 'search' && PATCH_DIVIDER.test(line)) {
      section = 'replace';
    } else if (PATCH_END.test(line)) {
      if (section === 'replace' && search.join('').trim()) {
        patches.push({ search: search.join('\n'), replace: replace.join('\n') });
      } else {
        incomplete = true;
      }
      section = 'outside';
    } else if (section === 'search') {
      search.push(line);
    } else if (section === 'replace') {
      replace.push(line);
    } else {
      outside.push(line);
    }
  }
  if (section !== 'outside') incomplete = true;

  const cleanSummary = outside
    .join('\n')
    .replace(/```[a-z]*\s*```/gi, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 600);

  return {
    patches,
    summary: cleanSummary || `Applied ${patches.length} targeted update${patches.length === 1 ? '' : 's'} to the report.`,
    incomplete,
  };
}

/**
 * Applies surgical SEARCH / REPLACE blocks to an existing HTML document with exact,
 * normalized-newline, and indentation-tolerant line-sequence matching.
 */
export function applyHtmlPatches(
  baseHtml: string,
  patches: HtmlPatchBlock[]
): { html: string; applied: number; failed: number; failedSnippets: string[] } {
  let current = baseHtml.replace(/\r\n/g, '\n');
  let applied = 0;
  let failed = 0;
  const failedSnippets: string[] = [];

  for (const patch of patches) {
    const search = patch.search.replace(/\r\n/g, '\n');
    const replace = patch.replace.replace(/\r\n/g, '\n');

    // 1. Exact substring match
    const exactIdx = current.indexOf(search);
    if (exactIdx !== -1) {
      current = current.slice(0, exactIdx) + replace + current.slice(exactIdx + search.length);
      applied += 1;
      continue;
    }

    // 2. Trimmed-edge exact match (in case the model included a leading/trailing blank line)
    const trimmedSearch = search.trim();
    if (trimmedSearch.length >= 12) {
      const trimIdx = current.indexOf(trimmedSearch);
      if (trimIdx !== -1) {
        current = current.slice(0, trimIdx) + replace.trim() + current.slice(trimIdx + trimmedSearch.length);
        applied += 1;
        continue;
      }
    }

    // 3. Line-trimmed consecutive sequence match (tolerates minor indentation differences)
    const docLines = current.split('\n');
    const searchLines = search.split('\n');
    while (searchLines.length > 0 && searchLines[0].trim() === '') searchLines.shift();
    while (searchLines.length > 0 && searchLines[searchLines.length - 1].trim() === '') searchLines.pop();

    let matchedStart = -1;
    if (searchLines.length > 0) {
      const trimmedTargets = searchLines.map((l) => l.trim());
      for (let i = 0; i <= docLines.length - searchLines.length; i++) {
        let allMatch = true;
        for (let j = 0; j < searchLines.length; j++) {
          if (docLines[i + j].trim() !== trimmedTargets[j]) {
            allMatch = false;
            break;
          }
        }
        if (allMatch) {
          matchedStart = i;
          break;
        }
      }
    }

    if (matchedStart !== -1) {
      const replaceLines = replace.split('\n');
      docLines.splice(matchedStart, searchLines.length, ...replaceLines);
      current = docLines.join('\n');
      applied += 1;
      continue;
    }

    failed += 1;
    failedSnippets.push(search.trim().slice(0, 100));
  }

  return { html: current, applied, failed, failedSnippets };
}



