import { Router } from 'express';
import { z } from 'zod';
import {
  LLM_PROVIDER_MAP,
  LLM_PROVIDER_PRESETS,
  type AiChatMessage,
  type AiDashboardVersion,
  type LlmProviderId,
} from '../../shared/ai-dashboards.js';
import type { DashboardTheme } from '../../shared/dashboards.js';
import type { AppConfig } from '../config.js';
import { createId } from '../crypto.js';
import type { Repository } from '../db/repository.js';
import {
  BRAND_LOGO_PLACEHOLDER,
  buildAiDashboardEditSystemPrompt,
  buildAiDashboardSystemPrompt,
  buildCopyableExternalPrompt,
  type BrandThemePromptInput,
} from '../services/ai-dashboard-prompt.js';
import {
  applyHtmlPatches,
  discoverProviderModels,
  extractHtmlFromLlmResponse,
  extractPatchBlocks,
  findInlineScriptSyntaxError,
  generateLlmCompletion,
  isHtmlReplyIncomplete,
  restoreInlineDataImages,
  stitchContinuationText,
  stripInlineDataImages,
  testLlmProviderConnection,
  validateDashboardHtml,
  validateLlmBaseUrl,
  type LlmChatInputMessage,
} from '../services/llm-client.js';
import {
  completeChatGptOAuthSession,
  completeOpenRouterOAuthSession,
  ensureFreshChatGptProvider,
  revokeChatGptSession,
  startChatGptOAuthSession,
  startOpenRouterOAuthSession,
} from '../services/llm-oauth.js';
import { extractThemeFromWebsite } from '../services/theme-scraper.js';

function applyBrandLogoToHtml(html: string, logoUrl?: string | null, brandName?: string): string {
  if (!logoUrl) return html;
  const safeAlt = (brandName || 'Client Logo').replace(/"/g, '&quot;');
  let out = html;

  // Replace all occurrences of the placeholder token (or URL-encoded variant)
  if (out.includes(BRAND_LOGO_PLACEHOLDER) || out.includes(encodeURIComponent(BRAND_LOGO_PLACEHOLDER))) {
    out = out.split(BRAND_LOGO_PLACEHOLDER).join(logoUrl);
    out = out.split(encodeURIComponent(BRAND_LOGO_PLACEHOLDER)).join(logoUrl);
    return out;
  }

  // If the LLM already embedded this exact logo URL or a brand-logo <img>, leave it intact
  if (out.includes(logoUrl) || /<img\b[^>]*class\s*=\s*["'][^"']*brand-logo[^"']*["']/i.test(out)) {
    return out;
  }

  // Fallback: deterministically inject the verified logo cleanly into the report's top <header>
  const logoTag = `<div class="uno-injected-logo" style="display:inline-flex;align-items:center;flex-shrink:0;margin-right:12px;"><img class="brand-logo" src="${logoUrl}" alt="${safeAlt}" style="max-height:42px;max-width:170px;width:auto;object-fit:contain;display:block;" /></div>`;
  const headerOpenRe = /(<header\b[^>]*>)/i;
  if (headerOpenRe.test(out)) {
    return out.replace(headerOpenRe, `$1${logoTag}`);
  }
  return out;
}

function escapeHtmlAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function detectWebsiteUrlInPrompt(text: string): string | null {
  const explicit = text.match(/https?:\/\/[a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s),.;"']*)?/i);
  if (explicit) return explicit[0];
  const bare = text.match(/\b(?:www\.)?[a-z0-9-]+\.(?:com|org|net|io|co|ai|edu|gov|health|agency|studio|design|app|dev|tv)\b(?:\/[^\s),.;"']*)?/i);
  if (bare && (bare.index === undefined || bare.index === 0 || text[bare.index - 1] !== '@')) {
    return bare[0];
  }
  return null;
}

const providerIdEnum = z.enum(['openai', 'anthropic', 'gemini', 'perplexity', 'openrouter', 'custom']);

const createProviderSchema = z.object({
  provider: providerIdEnum,
  label: z.string().min(1).max(120),
  model: z.string().min(1).max(160),
  baseUrl: z.string().max(400).nullable().optional(),
  apiKey: z.string().min(4).max(400),
  isDefault: z.boolean().optional(),
});

const updateProviderSchema = z.object({
  provider: providerIdEnum.optional(),
  label: z.string().min(1).max(120).optional(),
  model: z.string().min(1).max(160).optional(),
  baseUrl: z.string().max(400).nullable().optional(),
  apiKey: z.string().min(4).max(400).optional(),
  isDefault: z.boolean().optional(),
});

const chatImageSchema = z.object({
  dataUrl: z
    .string()
    .min(30)
    .max(4_500_000)
    .refine((v) => /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(v), {
      message: 'Only PNG, JPEG, WebP, or GIF image uploads are supported.',
    }),
  mimeType: z.string().min(6).max(40),
  name: z.string().max(160).optional(),
});

const generateSchema = z
  .object({
    prompt: z.string().max(8000).default(''),
    providerId: z.string().optional(),
    currentHtml: z.string().max(2_000_000).optional(),
    brandTheme: z.record(z.string(), z.unknown()).optional(),
    runtimeError: z.string().max(2000).optional(),
    images: z.array(chatImageSchema).max(4).optional(),
    async: z.boolean().optional(),
  })
  .refine((d) => d.prompt.trim().length > 0 || (d.images && d.images.length > 0), {
    message: 'Enter a prompt or attach an image.',
  });

const promptPackSchema = z.object({
  dashboardId: z.string().min(1),
  prompt: z.string().max(4000).optional(),
  includeCurrentHtml: z.boolean().optional(),
  brandTheme: z.record(z.string(), z.unknown()).optional(),
});

const MAX_STORED_VERSIONS = 20;
const MAX_CHAT_HISTORY = 40;
const JOB_TTL_MS = 30 * 60 * 1000;

interface AiGenerationJob {
  id: string;
  dashboardId: string;
  status: 'running' | 'done' | 'error';
  stage: string;
  chars: number;
  mode?: 'patch' | 'full';
  patchCount?: number;
  durationMs?: number;
  startedAt: number;
  finishedAt?: number;
  abortController?: AbortController;
  dashboard?: unknown;
  version?: AiDashboardVersion;
  usage?: { inputTokens?: number; outputTokens?: number };
  error?: string;
}

export function createAiRouter(repo: Repository, config: AppConfig): Router {
  const router = Router();
  const generationJobs = new Map<string, AiGenerationJob>();

  const requireExternalAiAllowed = async (
    req: import('express').Request,
    res: import('express').Response,
    next: import('express').NextFunction
  ) => {
    try {
      const wsId = req.auth?.workspaceId;
      if (!wsId) return next();
      const policy = await repo.auth.getWorkspaceSecurityPolicy(wsId);
      if (policy.allowExternalAi === false) {
        return res.status(403).json({
          error: 'External AI provider features are disabled by this workspace security policy.',
        });
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };

  const pruneExpiredJobs = () => {
    const now = Date.now();
    for (const [id, job] of generationJobs) {
      if (now - (job.finishedAt ?? job.startedAt) > JOB_TTL_MS) {
        generationJobs.delete(id);
      }
    }
    if (generationJobs.size > 200) {
      const oldest = generationJobs.keys().next().value;
      if (oldest) generationJobs.delete(oldest);
    }
  };

  // ---------------------------------------------------------------------------
  // OAuth Flows: Sign in with ChatGPT (Plan Usage) & OpenRouter 1-Click PKCE
  // ---------------------------------------------------------------------------

  router.post('/oauth/chatgpt/start', requireExternalAiAllowed, async (req, res) => {
    try {
      const parsed = z
        .object({
          reconnectProviderId: z.string().max(120).optional(),
          label: z.string().max(120).optional(),
          isDefault: z.boolean().optional(),
        })
        .safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid ChatGPT OAuth start request.' });
      }
      const session = await startChatGptOAuthSession(repo, {
        ...parsed.data,
        workspaceId: req.auth?.workspaceId,
      });
      return res.json(session);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/oauth/chatgpt/complete', async (req, res) => {
    try {
      const parsed = z
        .object({
          callbackUrl: z.string().min(8).max(4000),
          label: z.string().max(120).optional(),
          model: z.string().max(160).optional(),
          isDefault: z.boolean().optional(),
        })
        .safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: 'Paste the full callback URL returned by OpenAI.' });
      }
      const result = await completeChatGptOAuthSession(repo, {
        ...parsed.data,
        workspaceId: req.auth?.workspaceId,
      });
      return res.status(201).json(result);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/oauth/openrouter/start', async (req, res) => {
    try {
      const parsed = z
        .object({
          label: z.string().max(120).optional(),
          model: z.string().max(160).optional(),
          isDefault: z.boolean().optional(),
        })
        .safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid OpenRouter OAuth start request.' });
      }
      const session = await startOpenRouterOAuthSession(repo, config.appUrl, {
        ...parsed.data,
        workspaceId: req.auth?.workspaceId,
      });
      return res.json(session);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get('/oauth/openrouter/callback', async (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const errParam = typeof req.query.error === 'string' ? req.query.error : '';

    const renderPopupResult = (payload: { ok: boolean; providerId?: string; label?: string; error?: string }) => {
      const safeJson = JSON.stringify({ type: 'uno:llm-oauth-complete', ...payload }).replace(/</g, '\\u003c');
      const heading = payload.ok ? 'OpenRouter Connected' : 'OpenRouter Connection Failed';
      const detail = payload.ok
        ? `${payload.label || 'OpenRouter'} is now encrypted and ready in UNO Data. You can close this window.`
        : payload.error || 'Could not complete OpenRouter OAuth sign-in.';
      return res.type('html').send(`<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><title>${escapeHtmlAttr(heading)} — UNO Data</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;max-width:460px;margin:64px auto;padding:24px;text-align:center;background:#FBF1E7;color:#231C18}.card{background:#FFFCF8;border:1px solid #E7DACB;border-radius:16px;padding:28px;box-shadow:0 8px 24px #231C180F}h1{font-size:20px;margin:0 0 10px}p{font-size:14px;color:#5A4F47;line-height:1.5;margin:0 0 16px}a{color:#1F6B5C;font-weight:600;text-decoration:none}</style>
</head>
<body>
<div class="card">
  <h1>${escapeHtmlAttr(heading)}</h1>
  <p>${escapeHtmlAttr(detail)}</p>
  <a href="/">Return to UNO Data</a>
</div>
<script>
try {
  if (window.opener) {
    window.opener.postMessage(${safeJson}, window.location.origin);
    setTimeout(function () { window.close(); }, 450);
  }
} catch (_e) {}
</script>
</body></html>`);
    };

    if (errParam) {
      return renderPopupResult({ ok: false, error: `OpenRouter returned error: ${errParam}` });
    }
    if (!code || !state) {
      return renderPopupResult({ ok: false, error: 'Missing OAuth code or state from OpenRouter.' });
    }

    try {
      const created = await completeOpenRouterOAuthSession(repo, code, state);
      return renderPopupResult({ ok: true, providerId: created.id, label: created.label });
    } catch (err) {
      return renderPopupResult({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // GET /api/ai/providers — list sanitized LLM provider configs + presets (keys & OAuth tokens are NEVER returned)
  router.get('/providers', async (req, res) => {
    try {
      const providers = await repo.listLlmProviders(req.auth?.workspaceId);
      return res.json({
        providers,
        presets: LLM_PROVIDER_PRESETS,
        storageSecurity: 'aes-256-gcm-server',
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // POST /api/ai/providers — create encrypted server-side LLM provider configuration
  router.post('/providers', async (req, res) => {
    try {
      if (req.auth && !req.auth.isSuperAdmin && (req.auth.role === 'viewer' || req.auth.role === 'client')) {
        return res.status(403).json({ error: 'Read-only access.' });
      }
      const parsed = createProviderSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid provider configuration', details: parsed.error.flatten() });
      }
      const d = parsed.data;
      let cleanBaseUrl: string | null = null;
      if (d.baseUrl && d.baseUrl.trim()) {
        cleanBaseUrl = validateLlmBaseUrl(d.baseUrl);
      } else if (d.provider === 'custom') {
        return res.status(400).json({ error: 'Custom provider requires an HTTPS Base URL.' });
      }

      const created = await repo.createLlmProvider({
        workspaceId: req.auth?.workspaceId,
        provider: d.provider as LlmProviderId,
        authMode: 'api_key',
        label: d.label,
        model: d.model,
        baseUrl: cleanBaseUrl,
        apiKey: d.apiKey,
        isDefault: d.isDefault,
      });
      return res.status(201).json({ provider: created });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // PATCH /api/ai/providers/:id — update provider config (optionally rotates encrypted key)
  router.patch('/providers/:id', async (req, res) => {
    try {
      if (req.auth && !req.auth.isSuperAdmin && (req.auth.role === 'viewer' || req.auth.role === 'client')) {
        return res.status(403).json({ error: 'Read-only access.' });
      }
      const parsed = updateProviderSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid provider update', details: parsed.error.flatten() });
      }
      const d = parsed.data;
      let cleanBaseUrl: string | null | undefined = undefined;
      if (d.baseUrl !== undefined) {
        cleanBaseUrl = d.baseUrl && d.baseUrl.trim() ? validateLlmBaseUrl(d.baseUrl) : null;
      }

      const updated = await repo.updateLlmProvider(
        req.params.id,
        {
          provider: d.provider as LlmProviderId | undefined,
          label: d.label,
          model: d.model,
          baseUrl: cleanBaseUrl,
          apiKey: d.apiKey,
          isDefault: d.isDefault,
        },
        req.auth?.workspaceId
      );
      if (!updated) return res.status(404).json({ error: 'LLM provider not found' });
      return res.json({ provider: updated });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // DELETE /api/ai/providers/:id — revokes ChatGPT OAuth session (best-effort) and deletes encrypted credentials
  router.delete('/providers/:id', async (req, res) => {
    try {
      if (req.auth && !req.auth.isSuperAdmin && (req.auth.role === 'viewer' || req.auth.role === 'client')) {
        return res.status(403).json({ error: 'Read-only access.' });
      }
      const existing = await repo.getLlmProviderWithSecret(req.params.id, req.auth?.workspaceId);
      if (!existing) return res.status(404).json({ error: 'LLM provider not found' });
      if (existing.authMode === 'oauth_chatgpt') {
        await revokeChatGptSession(existing);
      }
      const ok = await repo.deleteLlmProvider(req.params.id, req.auth?.workspaceId);
      if (!ok) return res.status(404).json({ error: 'LLM provider not found' });
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // POST /api/ai/providers/discover-models — fetches live models using an unsaved key (or public OpenRouter list)
  router.post('/providers/discover-models', requireExternalAiAllowed, async (req, res) => {
    try {
      const parsed = z
        .object({
          provider: providerIdEnum,
          apiKey: z.string().max(400).optional(),
          baseUrl: z.string().max(400).nullable().optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid discovery request' });
      }
      const models = await discoverProviderModels({
        provider: parsed.data.provider as LlmProviderId,
        apiKey: parsed.data.apiKey,
        baseUrl: parsed.data.baseUrl,
      });
      return res.json({ models });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // GET /api/ai/providers/:id/models — fetches live models using the server-encrypted stored key or OAuth session
  router.get('/providers/:id/models', async (req, res) => {
    try {
      let provider = await repo.getLlmProviderWithSecret(req.params.id, req.auth?.workspaceId);
      if (!provider) return res.status(404).json({ error: 'LLM provider not found' });
      if (provider.authMode === 'oauth_chatgpt') {
        provider = await ensureFreshChatGptProvider(repo, provider);
      }
      const models = await discoverProviderModels({
        provider: provider.provider,
        authMode: provider.authMode,
        apiKey: provider.apiKey,
        oauthAccessToken: provider.oauth?.accessToken || null,
        baseUrl: provider.baseUrl,
      });
      return res.json({ models });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // POST /api/ai/providers/:id/test — verifies stored API key or OAuth session server-side
  router.post('/providers/:id/test', requireExternalAiAllowed, async (req, res) => {
    try {
      let provider = await repo.getLlmProviderWithSecret(req.params.id, req.auth?.workspaceId);
      if (!provider) return res.status(404).json({ error: 'LLM provider not found' });

      try {
        if (provider.authMode === 'oauth_chatgpt') {
          provider = await ensureFreshChatGptProvider(repo, provider);
        }
        const result = await testLlmProviderConnection(provider, config.appUrl);
        await repo.recordLlmProviderTest(provider.id, 'ok', null);
        const updated = await repo.getLlmProviderSummary(provider.id, req.auth?.workspaceId);
        return res.json({ ok: true, model: result.model, reply: result.reply, provider: updated });
      } catch (testErr) {
        const msg = testErr instanceof Error ? testErr.message : String(testErr);
        await repo.recordLlmProviderTest(provider.id, 'error', msg.slice(0, 400));
        const updated = await repo.getLlmProviderSummary(provider.id, req.auth?.workspaceId);
        return res.status(400).json({ ok: false, error: msg, provider: updated });
      }
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // POST /api/ai/prompt-pack — generates a copy-paste prompt for ChatGPT / Claude / Gemini / Perplexity web chat
  router.post('/prompt-pack', async (req, res) => {
    try {
      const workspaceId = req.auth?.workspaceId;
      const parsed = promptPackSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid prompt pack request' });
      }
      const d = parsed.data;
      const dashboard = await repo.getDashboardById(d.dashboardId, workspaceId);
      if (!dashboard) return res.status(404).json({ error: 'Dashboard not found' });

      const availableAccounts = await repo.listSyncedAccounts(workspaceId);
      const promptText = buildCopyableExternalPrompt(
        {
          dashboardTitle: dashboard.title,
          layoutMode: dashboard.layoutMode,
          clientScope: dashboard.clientScope,
          accountScope: dashboard.accountScope,
          availableAccounts,
          brandTheme: d.brandTheme as BrandThemePromptInput | undefined,
        },
        d.prompt || '',
        d.includeCurrentHtml ? dashboard.htmlCode : undefined
      );

      return res.json({ prompt: promptText });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // GET /api/ai/jobs/:jobId — polls an async background AI generation job so long LLM responses never hit HTTP 502 proxy timeouts
  router.get('/jobs/:jobId', (req, res) => {
    pruneExpiredJobs();
    const job = generationJobs.get(req.params.jobId);
    if (!job) {
      return res.status(404).json({
        error: 'Generation job not found (the server may have just deployed or restarted). Please click Update to run again.',
      });
    }
    return res.json({
      jobId: job.id,
      status: job.status,
      stage: job.stage,
      chars: job.chars,
      mode: job.mode,
      patchCount: job.patchCount,
      durationMs: job.durationMs,
      dashboard: job.dashboard,
      version: job.version,
      usage: job.usage,
      error: job.error,
    });
  });

  // DELETE /api/ai/jobs/:jobId — cancels an in-flight AI generation job immediately
  router.delete('/jobs/:jobId', (req, res) => {
    const job = generationJobs.get(req.params.jobId);
    if (job && job.status === 'running') {
      job.abortController?.abort();
      job.status = 'error';
      job.stage = 'Cancelled';
      job.error = 'Generation cancelled.';
      job.finishedAt = Date.now();
    }
    return res.json({ ok: true });
  });

  // POST /api/ai/dashboards/:id/generate — invokes user's encrypted LLM provider (API key or OAuth) to generate/edit HTML dashboard
  router.post('/dashboards/:id/generate', requireExternalAiAllowed, async (req, res) => {
    try {
      if (req.auth && !req.auth.isSuperAdmin && (req.auth.role === 'viewer' || req.auth.role === 'client')) {
        return res.status(403).json({ error: 'Read-only access.' });
      }
      const workspaceId = req.auth?.workspaceId;
      const parsed = generateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid generate request', details: parsed.error.flatten() });
      }
      const d = parsed.data;

      const dashboard = await repo.getDashboardById(req.params.id, workspaceId);
      if (!dashboard) return res.status(404).json({ error: 'Dashboard not found' });

      const initialProvider = d.providerId
        ? await repo.getLlmProviderWithSecret(d.providerId, workspaceId)
        : await repo.getDefaultLlmProviderWithSecret(workspaceId);

      if (!initialProvider) {
        return res.status(400).json({
          error:
            'No AI model connected yet. Sign in with ChatGPT via OAuth, add an encrypted API key in "Connect Model", or use the "External Chat" tab.',
        });
      }

      const executeGeneration = async (
        onStage: (stage: string, chars?: number) => void,
        signal?: AbortSignal
      ) => {
        const startedAt = Date.now();
        let provider = initialProvider;
        if (provider.authMode === 'oauth_chatgpt') {
          onStage('Verifying ChatGPT session…');
          provider = await ensureFreshChatGptProvider(repo, provider);
        }

        const availableAccounts = await repo.listSyncedAccounts(workspaceId);

        // Auto-extract brand colors/typography/logo if user mentions a website URL in chat
        let resolvedBrandTheme = d.brandTheme as BrandThemePromptInput | undefined;
        if (!resolvedBrandTheme) {
          const detectedUrl = detectWebsiteUrlInPrompt(d.prompt);
          if (detectedUrl) {
            onStage(`Extracting brand theme from ${detectedUrl}…`);
            try {
              const scraped = await extractThemeFromWebsite(detectedUrl);
              resolvedBrandTheme = {
                ...scraped.theme,
                brandName: scraped.meta.brandName || scraped.theme.brandName,
                logoUrl: scraped.theme.logoUrl || scraped.meta.logoUrl || undefined,
                logoOriginalUrl: scraped.meta.logoOriginalUrl,
                headingFont: scraped.meta.headingFont,
                bodyFont: scraped.meta.bodyFont,
                googleFontsUrl: scraped.meta.googleFontsUrl || undefined,
                headerBg: scraped.meta.headerBg || undefined,
                headerText: scraped.meta.headerText || undefined,
                mode: scraped.meta.mode,
                sourceUrl: scraped.meta.url,
              };
            } catch {
              // Non-fatal: continue generating even if target site blocks scraping
            }
          }
        }

        // If no brand theme was passed in this turn, fall back to any logo/theme already saved on the dashboard
        const activeLogoUrl = resolvedBrandTheme?.logoUrl || dashboard.theme?.logoUrl || null;
        const promptBrandTheme: BrandThemePromptInput | undefined = resolvedBrandTheme
          ? {
              ...resolvedBrandTheme,
              logoUrl: activeLogoUrl || undefined,
              useLogoPlaceholder: Boolean(activeLogoUrl),
            }
          : undefined;

        const rawBaseHtml = (d.currentHtml !== undefined ? d.currentHtml : dashboard.htmlCode).trim();
        // Only reuse baseHtml if it is a complete, live-wired HTML document (prevents carrying forward a truncated skeleton!)
        const hasValidLiveScript =
          rawBaseHtml.length > 0 &&
          /<script\b/i.test(rawBaseHtml) &&
          /<\/script>/i.test(rawBaseHtml) &&
          /\bUNO\s*\./.test(rawBaseHtml) &&
          !/```html/i.test(rawBaseHtml);
        // Replace ALL huge inlined data:image/... base64 URIs with compact placeholders before sending baseHtml to the LLM
        const strippedInline = hasValidLiveScript
          ? stripInlineDataImages(rawBaseHtml, activeLogoUrl, BRAND_LOGO_PLACEHOLDER)
          : { html: '', replacements: [] as Array<[string, string]> };
        const baseHtml = strippedInline.html;

        // Register compact embeddable placeholder tokens for any user-uploaded chat images
        const attachedImages = (d.images || []).slice(0, 4);
        const uploadTokens: string[] = [];
        for (let i = 0; i < attachedImages.length; i++) {
          const tok = `__UNO_UPLOAD_IMG_${i + 1}__`;
          uploadTokens.push(tok);
          strippedInline.replacements.push([tok, attachedImages[i].dataUrl]);
        }

        const effectivePrompt =
          d.prompt.trim() ||
          (attachedImages.length > 0
            ? 'Update the dashboard design to match the attached image(s) while preserving all live UNO Data queries.'
            : '');

        const wantsFullRebuild =
          /\b(from scratch|start over|rebuild (?:the )?(?:entire|whole)|complete(?:ly)? (?:redesign|rebuild|rewrite))\b/i.test(
            effectivePrompt
          );
        const useSurgicalPatchMode = Boolean(baseHtml) && !wantsFullRebuild;

        const promptCtx = {
          dashboardTitle: dashboard.title,
          layoutMode: dashboard.layoutMode,
          clientScope: dashboard.clientScope,
          accountScope: dashboard.accountScope,
          availableAccounts,
          brandTheme: promptBrandTheme,
        };
        const systemPrompt = useSurgicalPatchMode
          ? buildAiDashboardEditSystemPrompt(promptCtx)
          : buildAiDashboardSystemPrompt(promptCtx);

        // Build compact conversational context (recent turns + current HTML source)
        const messages: LlmChatInputMessage[] = [];
        const recentChat = (dashboard.chatHistory || []).slice(-4);
        for (const msg of recentChat) {
          if (msg.role === 'user' || msg.role === 'assistant') {
            messages.push({ role: msg.role, content: msg.content });
          }
        }

        let userTurn = effectivePrompt;
        if (d.runtimeError) {
          userTurn = `Fix this runtime error in the current dashboard HTML while preserving the visual design:\n\nRuntime Error:\n${d.runtimeError}\n\nAdditional instruction:\n${userTurn}`;
        }
        if (attachedImages.length > 0) {
          const tokenNote =
            uploadTokens.length === 1
              ? `If the user wants this uploaded image/logo embedded directly in the report, use src="${uploadTokens[0]}" (the server will inject the actual image automatically; NEVER wrap logos in a white box). Otherwise use it as a visual design/layout reference.`
              : `If the user wants any of the ${uploadTokens.length} uploaded images embedded directly in the report, reference them in order as ${uploadTokens.map((t) => `src="${t}"`).join(', ')} (the server injects the actual images automatically). Otherwise use them as visual design/layout references.`;
          userTurn = `${userTurn}\n\n[Attached Images: ${attachedImages.length}. ${tokenNote}]`;
        }
        if (baseHtml) {
          if (useSurgicalPatchMode) {
            userTurn = `Current dashboard HTML:\n\`\`\`html\n${baseHtml}\n\`\`\`\n\nRequested changes:\n${userTurn}\n\nRespond with 1–2 short sentences and one or more exact \`<<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE\` blocks modifying ONLY the lines needed (include 2–3 surrounding context lines in each SEARCH block). Preserve any __UNO_BRAND_LOGO__, __UNO_INLINE_IMG_*__, or __UNO_UPLOAD_IMG_*__ tokens verbatim.`;
          } else {
            userTurn = `Current dashboard HTML to rebuild:\n\`\`\`html\n${baseHtml}\n\`\`\`\n\nRequested changes:\n${userTurn}\n\nReturn the full updated standalone HTML document inside a single \`\`\`html code block. Keep CSS and JavaScript clean and concise, preserve any __UNO_BRAND_LOGO__, __UNO_INLINE_IMG_*__, or __UNO_UPLOAD_IMG_*__ tokens verbatim, and finish completely through </script></body></html>.`;
          }
        }

        messages.push({
          role: 'user',
          content: userTurn,
          ...(attachedImages.length > 0 ? { images: attachedImages } : {}),
        });

        const formatKb = (n: number) => (n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} chars`);
        onStage(
          useSurgicalPatchMode
            ? `Editing with ${provider.model}…`
            : `Designing report with ${provider.model}…`,
          0
        );

        const completion = await generateLlmCompletion(provider, {
          systemPrompt,
          messages,
          maxTokens: useSurgicalPatchMode ? 16000 : 24000,
          temperature: 0.3,
          appUrl: config.appUrl,
          signal,
          onProgress: (chars) => {
            if (chars <= 0) {
              onStage(
                useSurgicalPatchMode
                  ? `Planning edit with ${provider.model}…`
                  : `Planning custom layout with ${provider.model}…`,
                0
              );
              return;
            }
            onStage(
              useSurgicalPatchMode
                ? `Streaming surgical edit (${formatKb(chars)})…`
                : `Streaming report (${formatKb(chars)})…`,
              chars
            );
          },
        });

        let combinedText = completion.text;
        let finalModel = completion.model;
        let resolvedHtmlCode = '';
        let resolvedSummary = '';
        let executionMode: 'patch' | 'full' = 'full';
        let patchCount = 0;

        // Fast Path: apply surgical SEARCH / REPLACE patches directly to baseHtml!
        const parsedPatches = baseHtml ? extractPatchBlocks(combinedText) : null;
        if (baseHtml && parsedPatches && parsedPatches.patches.length > 0) {
          onStage(`Applying ${parsedPatches.patches.length} surgical edit${parsedPatches.patches.length === 1 ? '' : 's'}…`);
          const patchRes = applyHtmlPatches(baseHtml, parsedPatches.patches);
          if (patchRes.applied > 0 && patchRes.failed === 0) {
            const candidateHtml = restoreInlineDataImages(patchRes.html, strippedInline.replacements);
            const syntaxErr = findInlineScriptSyntaxError(candidateHtml);
            if (!syntaxErr) {
              resolvedHtmlCode = candidateHtml;
              resolvedSummary = parsedPatches.summary;
              executionMode = 'patch';
              patchCount = patchRes.applied;
            } else {
              // One fast self-healing patch retry if a script edit introduced a syntax error
              onStage('Fixing script syntax in patch…');
              const repairRes = await generateLlmCompletion(provider, {
                systemPrompt,
                messages: [
                  ...messages,
                  { role: 'assistant', content: combinedText },
                  {
                    role: 'user',
                    content: `Applying your SEARCH/REPLACE patches produced a JavaScript SyntaxError: ${syntaxErr}. Return ONLY the corrected \`<<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE\` blocks against the original HTML so the script parses cleanly.`,
                  },
                ],
                maxTokens: 12000,
                temperature: 0.15,
                appUrl: config.appUrl,
                signal,
              });
              finalModel = repairRes.model || finalModel;
              const repairedPatches = extractPatchBlocks(repairRes.text);
              if (repairedPatches && repairedPatches.patches.length > 0) {
                const retryPatch = applyHtmlPatches(baseHtml, repairedPatches.patches);
                if (retryPatch.applied > 0 && retryPatch.failed === 0) {
                  resolvedHtmlCode = restoreInlineDataImages(retryPatch.html, strippedInline.replacements);
                  resolvedSummary = repairedPatches.summary;
                  executionMode = 'patch';
                  patchCount = retryPatch.applied;
                } else {
                  combinedText = repairRes.text;
                }
              } else {
                combinedText = repairRes.text;
              }
            }
          } else {
            // If some SEARCH block didn't match cleanly, do 1 fast corrective retry
            onStage('Refining edit match…');
            const retryRes = await generateLlmCompletion(provider, {
              systemPrompt,
              messages: [
                ...messages,
                { role: 'assistant', content: combinedText },
                {
                  role: 'user',
                  content: `One or more SEARCH blocks did not match the current HTML verbatim (unmatched snippet: ${patchRes.failedSnippets[0] || 'unknown'}). Return exact verbatim \`<<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE\` blocks copied directly from the current HTML (or a complete \`\`\`html document if easier).`,
                },
              ],
              maxTokens: 16000,
              temperature: 0.15,
              appUrl: config.appUrl,
              signal,
              onProgress: (chars) => onStage(`Streaming refined edit (${formatKb(chars)})…`, chars),
            });
            finalModel = retryRes.model || finalModel;
            const retryPatches = extractPatchBlocks(retryRes.text);
            if (retryPatches && retryPatches.patches.length > 0) {
              const secondTry = applyHtmlPatches(baseHtml, retryPatches.patches);
              if (secondTry.applied > 0 && secondTry.failed === 0) {
                resolvedHtmlCode = restoreInlineDataImages(secondTry.html, strippedInline.replacements);
                resolvedSummary = retryPatches.summary;
                executionMode = 'patch';
                patchCount = secondTry.applied;
              } else {
                combinedText = retryRes.text;
              }
            } else {
              combinedText = retryRes.text;
            }
          }
        }

        // Full HTML Path (new reports, explicit ground-up redesigns, or fallback if model returned full HTML)
        if (!resolvedHtmlCode) {
          let stillTruncated = Boolean(completion.truncated) || isHtmlReplyIncomplete(combinedText);

          // Automatically continue seamlessly (up to 2 turns) if a rich multi-section dashboard hit max_tokens mid-output
          for (let cont = 0; cont < 2 && stillTruncated; cont += 1) {
            onStage(`Finishing full report HTML (continuation ${cont + 1}/2)…`);
            const tailSnippet = combinedText.slice(-300);
            const contMessages: LlmChatInputMessage[] = [
              ...messages,
              { role: 'assistant', content: combinedText },
              {
                role: 'user',
                content: `Your previous reply stopped early right after:\n\`\`\`\n${tailSnippet}\n\`\`\`\nContinue seamlessly from the exact next character without repeating any prior text or opening a new code fence. Finish the remaining HTML, </script>, </body>, </html>, and closing \`\`\`.`,
              },
            ];
            const nextPart = await generateLlmCompletion(provider, {
              systemPrompt,
              messages: contMessages,
              maxTokens: 24000,
              temperature: 0.2,
              appUrl: config.appUrl,
              signal,
              onProgress: (chars) => onStage(`Continuing report HTML (${formatKb(chars)})…`, chars),
            });
            finalModel = nextPart.model || finalModel;
            combinedText = stitchContinuationText(combinedText, nextPart.text);
            stillTruncated = Boolean(nextPart.truncated) || isHtmlReplyIncomplete(combinedText);
          }

          onStage('Validating script & saving live report…');
          const extracted = extractHtmlFromLlmResponse(combinedText, {
            truncated: stillTruncated,
          });
          resolvedHtmlCode = restoreInlineDataImages(extracted.htmlCode, strippedInline.replacements);
          resolvedSummary = extracted.summary;
          executionMode = 'full';
        }

        let finalHtmlCode = applyBrandLogoToHtml(
          resolvedHtmlCode,
          activeLogoUrl,
          resolvedBrandTheme?.brandName || dashboard.title
        );

        let validationErr = validateDashboardHtml(finalHtmlCode);
        if (validationErr) {
          // Silently auto-repair syntax errors, unclosed scripts, or missing live window.UNO wiring BEFORE saving
          onStage('Auto-fixing report script before saving…');
          const repairStripped = stripInlineDataImages(finalHtmlCode, activeLogoUrl);
          const repairPrompt = `The dashboard HTML you just generated failed validation: ${validationErr}\n\nFix this issue cleanly while preserving the exact visual design and ensuring the inline <script> fetches live data via window.UNO (e.g. await UNO.reportData()) and closes cleanly with </script></body></html>.\n\nCurrent HTML:\n\`\`\`html\n${repairStripped.html}\n\`\`\`\n\nReturn either exact \`<<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE\` patch blocks OR a single complete \`\`\`html ... \`\`\` document.`;
          try {
            const autoRepair = await generateLlmCompletion(provider, {
              systemPrompt: buildAiDashboardEditSystemPrompt(promptCtx),
              messages: [{ role: 'user', content: repairPrompt }],
              maxTokens: 20000,
              temperature: 0.15,
              appUrl: config.appUrl,
              signal,
              onProgress: (chars) => onStage(`Auto-fixing report script (${formatKb(chars)})…`, chars),
            });
            finalModel = autoRepair.model || finalModel;
            const repairPatches = extractPatchBlocks(autoRepair.text);
            let candidateHtml = '';
            if (repairPatches && repairPatches.patches.length > 0) {
              const patched = applyHtmlPatches(repairStripped.html, repairPatches.patches);
              if (patched.applied > 0 && patched.failed === 0) {
                candidateHtml = restoreInlineDataImages(patched.html, [
                  ...repairStripped.replacements,
                  ...strippedInline.replacements,
                ]);
              }
            }
            if (!candidateHtml) {
              const extractedRepair = extractHtmlFromLlmResponse(autoRepair.text, {
                truncated: autoRepair.truncated,
              });
              candidateHtml = restoreInlineDataImages(extractedRepair.htmlCode, [
                ...repairStripped.replacements,
                ...strippedInline.replacements,
              ]);
            }
            const repairedFinal = applyBrandLogoToHtml(
              candidateHtml,
              activeLogoUrl,
              resolvedBrandTheme?.brandName || dashboard.title
            );
            const repairedErr = validateDashboardHtml(repairedFinal);
            if (!repairedErr) {
              finalHtmlCode = repairedFinal;
              validationErr = null;
            } else {
              validationErr = repairedErr;
            }
          } catch {
            // Keep original validationErr below so previous report stays intact
          }
        }

        if (validationErr) {
          throw new Error(
            `The generated report had a script issue (${validationErr}), so your previous report was kept intact. Please try again.`
          );
        }

        const nowIso = new Date().toISOString();
        const versionId = createId('ver');
        const presetName = LLM_PROVIDER_MAP[provider.provider]?.name || provider.provider;
        const providerDisplay =
          provider.label.toLowerCase() === presetName.toLowerCase()
            ? `${provider.label} · ${finalModel}`
            : `${provider.label} (${finalModel})`;

        const newVersion: AiDashboardVersion = {
          id: versionId,
          prompt: d.runtimeError ? `Auto-fix: ${d.runtimeError.slice(0, 120)}` : effectivePrompt,
          summary: resolvedSummary,
          htmlCode: finalHtmlCode,
          model: finalModel,
          providerLabel: providerDisplay,
          createdAt: nowIso,
        };

        const nextVersions = [newVersion, ...(dashboard.versions || [])].slice(0, MAX_STORED_VERSIONS);
        const nextChat: AiChatMessage[] = [
          ...(dashboard.chatHistory || []),
          {
            id: createId('msg'),
            role: 'user' as const,
            content: d.runtimeError ? `Fix runtime error: ${d.runtimeError.slice(0, 180)}` : effectivePrompt,
            createdAt: nowIso,
            ...(attachedImages.length > 0 ? { imageCount: attachedImages.length } : {}),
          },
          {
            id: createId('msg'),
            role: 'assistant' as const,
            content: resolvedSummary,
            createdAt: nowIso,
            model: finalModel,
            providerLabel: providerDisplay,
            versionId,
          },
        ].slice(-MAX_CHAT_HISTORY);

        const nextTheme: DashboardTheme | undefined = resolvedBrandTheme
          ? {
              ...dashboard.theme,
              ...(resolvedBrandTheme.pageBg ? { pageBg: resolvedBrandTheme.pageBg } : {}),
              ...(resolvedBrandTheme.cardBg ? { cardBg: resolvedBrandTheme.cardBg } : {}),
              ...(resolvedBrandTheme.textPrimary ? { textPrimary: resolvedBrandTheme.textPrimary } : {}),
              ...(resolvedBrandTheme.textMuted ? { textMuted: resolvedBrandTheme.textMuted } : {}),
              ...(resolvedBrandTheme.borderColor ? { borderColor: resolvedBrandTheme.borderColor } : {}),
              ...(resolvedBrandTheme.accentPrimary ? { accentPrimary: resolvedBrandTheme.accentPrimary } : {}),
              ...(resolvedBrandTheme.accentSecondary ? { accentSecondary: resolvedBrandTheme.accentSecondary } : {}),
              ...(resolvedBrandTheme.palette ? { palette: resolvedBrandTheme.palette } : {}),
              ...(resolvedBrandTheme.headerBg ? { headerBg: resolvedBrandTheme.headerBg } : {}),
              ...(resolvedBrandTheme.headerText ? { headerText: resolvedBrandTheme.headerText } : {}),
              ...(resolvedBrandTheme.googleFontsUrl ? { googleFontsUrl: resolvedBrandTheme.googleFontsUrl } : {}),
              ...(activeLogoUrl ? { logoUrl: activeLogoUrl } : {}),
            }
          : undefined;

        const updated = await repo.updateDashboard(dashboard.id, {
          renderMode: 'ai_html',
          htmlCode: finalHtmlCode,
          chatHistory: nextChat,
          versions: nextVersions,
          ...(nextTheme ? { theme: nextTheme } : {}),
        }, req.auth?.workspaceId);

        return {
          dashboard: updated,
          version: newVersion,
          usage: completion.usage,
          mode: executionMode,
          patchCount,
          durationMs: Date.now() - startedAt,
        };
      };

      if (d.async === true) {
        pruneExpiredJobs();
        const jobId = createId('aijob');
        const abortController = new AbortController();
        const job: AiGenerationJob = {
          id: jobId,
          dashboardId: dashboard.id,
          status: 'running',
          stage: `Starting with ${initialProvider.model}…`,
          chars: 0,
          startedAt: Date.now(),
          abortController,
        };
        generationJobs.set(jobId, job);

        void executeGeneration((stage, chars) => {
          if (job.status !== 'running') return;
          job.stage = stage;
          if (typeof chars === 'number') job.chars = chars;
        }, abortController.signal)
          .then((result) => {
            if (job.status !== 'running') return;
            job.status = 'done';
            job.stage = 'Completed';
            job.dashboard = result.dashboard;
            job.version = result.version;
            job.usage = result.usage;
            job.mode = result.mode;
            job.patchCount = result.patchCount;
            job.durationMs = result.durationMs;
            job.finishedAt = Date.now();
          })
          .catch((err) => {
            if (job.status !== 'running') return;
            job.status = 'error';
            job.stage = 'Failed';
            job.error = err instanceof Error ? err.message : String(err);
            job.finishedAt = Date.now();
          });

        return res.status(202).json({
          jobId,
          status: 'running',
          stage: job.stage,
        });
      }

      const result = await executeGeneration(() => {});
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  return router;
}
