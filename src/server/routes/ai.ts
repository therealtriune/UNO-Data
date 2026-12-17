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
  buildAiDashboardSystemPrompt,
  buildCopyableExternalPrompt,
  type BrandThemePromptInput,
} from '../services/ai-dashboard-prompt.js';
import {
  discoverProviderModels,
  extractHtmlFromLlmResponse,
  findInlineScriptSyntaxError,
  generateLlmCompletion,
  isHtmlReplyIncomplete,
  restoreInlineDataImages,
  stitchContinuationText,
  stripInlineDataImages,
  testLlmProviderConnection,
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

const generateSchema = z.object({
  prompt: z.string().min(1).max(8000),
  providerId: z.string().optional(),
  currentHtml: z.string().max(2_000_000).optional(),
  brandTheme: z.record(z.unknown()).optional(),
  runtimeError: z.string().max(2000).optional(),
  async: z.boolean().optional(),
});

const promptPackSchema = z.object({
  dashboardId: z.string().min(1),
  prompt: z.string().max(4000).optional(),
  includeCurrentHtml: z.boolean().optional(),
  brandTheme: z.record(z.unknown()).optional(),
});

const MAX_STORED_VERSIONS = 20;
const MAX_CHAT_HISTORY = 40;
const JOB_TTL_MS = 30 * 60 * 1000;

interface AiGenerationJob {
  id: string;
  dashboardId: string;
  status: 'running' | 'done' | 'error';
  stage: string;
  startedAt: number;
  finishedAt?: number;
  dashboard?: unknown;
  version?: AiDashboardVersion;
  usage?: { inputTokens?: number; outputTokens?: number };
  error?: string;
}

export function createAiRouter(repo: Repository, config: AppConfig): Router {
  const router = Router();
  const generationJobs = new Map<string, AiGenerationJob>();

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

  router.post('/oauth/chatgpt/start', async (req, res) => {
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
      const session = await startChatGptOAuthSession(repo, parsed.data);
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
      const result = await completeChatGptOAuthSession(repo, parsed.data);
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
      const session = await startOpenRouterOAuthSession(repo, config.appUrl, parsed.data);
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
<style>body{font-family:system-ui,-apple-system,sans-serif;max-width:460px;margin:64px auto;padding:24px;text-align:center;background:#FBF1E7;color:#231C18}.card{background:#FFFCF8;border:1px solid #E7DACB;border-radius:16px;padding:28px;box-shadow:0 8px 24px rgba(35,28,24,.06)}h1{font-size:20px;margin:0 0 10px}p{font-size:14px;color:#5A4F47;line-height:1.5;margin:0 0 16px}a{color:#1F6B5C;font-weight:600;text-decoration:none}</style>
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
  router.get('/providers', async (_req, res) => {
    try {
      const providers = await repo.listLlmProviders();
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
      const parsed = updateProviderSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid provider update', details: parsed.error.flatten() });
      }
      const d = parsed.data;
      let cleanBaseUrl: string | null | undefined = undefined;
      if (d.baseUrl !== undefined) {
        cleanBaseUrl = d.baseUrl && d.baseUrl.trim() ? validateLlmBaseUrl(d.baseUrl) : null;
      }

      const updated = await repo.updateLlmProvider(req.params.id, {
        provider: d.provider as LlmProviderId | undefined,
        label: d.label,
        model: d.model,
        baseUrl: cleanBaseUrl,
        apiKey: d.apiKey,
        isDefault: d.isDefault,
      });
      if (!updated) return res.status(404).json({ error: 'LLM provider not found' });
      return res.json({ provider: updated });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // DELETE /api/ai/providers/:id — revokes ChatGPT OAuth session (best-effort) and deletes encrypted credentials
  router.delete('/providers/:id', async (req, res) => {
    try {
      const existing = await repo.getLlmProviderWithSecret(req.params.id);
      if (!existing) return res.status(404).json({ error: 'LLM provider not found' });
      if (existing.authMode === 'oauth_chatgpt') {
        await revokeChatGptSession(existing);
      }
      const ok = await repo.deleteLlmProvider(req.params.id);
      if (!ok) return res.status(404).json({ error: 'LLM provider not found' });
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // POST /api/ai/providers/discover-models — fetches live models using an unsaved key (or public OpenRouter list)
  router.post('/providers/discover-models', async (req, res) => {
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
      let provider = await repo.getLlmProviderWithSecret(req.params.id);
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
  router.post('/providers/:id/test', async (req, res) => {
    try {
      let provider = await repo.getLlmProviderWithSecret(req.params.id);
      if (!provider) return res.status(404).json({ error: 'LLM provider not found' });

      try {
        if (provider.authMode === 'oauth_chatgpt') {
          provider = await ensureFreshChatGptProvider(repo, provider);
        }
        const result = await testLlmProviderConnection(provider, config.appUrl);
        await repo.recordLlmProviderTest(provider.id, 'ok', null);
        const updated = await repo.getLlmProviderSummary(provider.id);
        return res.json({ ok: true, model: result.model, reply: result.reply, provider: updated });
      } catch (testErr) {
        const msg = testErr instanceof Error ? testErr.message : String(testErr);
        await repo.recordLlmProviderTest(provider.id, 'error', msg.slice(0, 400));
        const updated = await repo.getLlmProviderSummary(provider.id);
        return res.status(400).json({ ok: false, error: msg, provider: updated });
      }
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // POST /api/ai/prompt-pack — generates a copy-paste prompt for ChatGPT / Claude / Gemini / Perplexity web chat
  router.post('/prompt-pack', async (req, res) => {
    try {
      const parsed = promptPackSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid prompt pack request' });
      }
      const d = parsed.data;
      const dashboard = await repo.getDashboardById(d.dashboardId);
      if (!dashboard) return res.status(404).json({ error: 'Dashboard not found' });

      const availableAccounts = await repo.listSyncedAccounts();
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
      dashboard: job.dashboard,
      version: job.version,
      usage: job.usage,
      error: job.error,
    });
  });

  // POST /api/ai/dashboards/:id/generate — invokes user's encrypted LLM provider (API key or OAuth) to generate/edit HTML dashboard
  router.post('/dashboards/:id/generate', async (req, res) => {
    try {
      const parsed = generateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid generate request', details: parsed.error.flatten() });
      }
      const d = parsed.data;

      const dashboard = await repo.getDashboardById(req.params.id);
      if (!dashboard) return res.status(404).json({ error: 'Dashboard not found' });

      const initialProvider = d.providerId
        ? await repo.getLlmProviderWithSecret(d.providerId)
        : await repo.getDefaultLlmProviderWithSecret();

      if (!initialProvider) {
        return res.status(400).json({
          error:
            'No AI model connected yet. Sign in with ChatGPT via OAuth, add an encrypted API key in "Connect Model", or use the "External Chat" tab.',
        });
      }

      const executeGeneration = async (onStage: (stage: string) => void) => {
        let provider = initialProvider;
        if (provider.authMode === 'oauth_chatgpt') {
          onStage('Verifying ChatGPT session…');
          provider = await ensureFreshChatGptProvider(repo, provider);
        }

        const availableAccounts = await repo.listSyncedAccounts();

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

        const systemPrompt = buildAiDashboardSystemPrompt({
          dashboardTitle: dashboard.title,
          layoutMode: dashboard.layoutMode,
          clientScope: dashboard.clientScope,
          accountScope: dashboard.accountScope,
          availableAccounts,
          brandTheme: promptBrandTheme,
        });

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

        // Build compact conversational context (recent turns + current HTML source)
        const messages: LlmChatInputMessage[] = [];
        const recentChat = (dashboard.chatHistory || []).slice(-4);
        for (const msg of recentChat) {
          if (msg.role === 'user' || msg.role === 'assistant') {
            messages.push({ role: msg.role, content: msg.content });
          }
        }

        let userTurn = d.prompt.trim();
        if (d.runtimeError) {
          userTurn = `Fix this runtime error in the current dashboard HTML while preserving the visual design:\n\nRuntime Error:\n${d.runtimeError}\n\nAdditional instruction:\n${userTurn}`;
        }
        if (baseHtml) {
          userTurn = `Current dashboard HTML to update:\n\`\`\`html\n${baseHtml}\n\`\`\`\n\nRequested changes:\n${userTurn}\n\nReturn the full updated standalone HTML document inside a single \`\`\`html code block. Keep CSS and JavaScript clean and concise (no verbose comments or redundant boilerplate), preserve any __UNO_BRAND_LOGO__ or __UNO_INLINE_IMG_*__ tokens verbatim, and make sure the document finishes completely through </script></body></html>.`;
        }

        messages.push({ role: 'user', content: userTurn });

        onStage(`Designing report with ${provider.model}…`);
        const completion = await generateLlmCompletion(provider, {
          systemPrompt,
          messages,
          maxTokens: 24000,
          temperature: 0.35,
          appUrl: config.appUrl,
        });

        let combinedText = completion.text;
        let finalModel = completion.model;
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
          });
          finalModel = nextPart.model || finalModel;
          combinedText = stitchContinuationText(combinedText, nextPart.text);
          stillTruncated = Boolean(nextPart.truncated) || isHtmlReplyIncomplete(combinedText);
        }

        onStage('Validating script & saving live report…');
        const extracted = extractHtmlFromLlmResponse(combinedText, {
          truncated: stillTruncated,
        });
        const restoredInlineHtml = restoreInlineDataImages(extracted.htmlCode, strippedInline.replacements);
        const finalHtmlCode = applyBrandLogoToHtml(
          restoredInlineHtml,
          activeLogoUrl,
          resolvedBrandTheme?.brandName || dashboard.title
        );

        const syntaxErr = findInlineScriptSyntaxError(finalHtmlCode);
        if (syntaxErr) {
          throw new Error(
            `The model generated a JavaScript syntax error (${syntaxErr}), so your previous report was kept intact. Please try again.`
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
          prompt: d.runtimeError ? `Auto-fix: ${d.runtimeError.slice(0, 120)}` : d.prompt.trim(),
          summary: extracted.summary,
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
            content: d.runtimeError ? `Fix runtime error: ${d.runtimeError.slice(0, 180)}` : d.prompt.trim(),
            createdAt: nowIso,
          },
          {
            id: createId('msg'),
            role: 'assistant' as const,
            content: extracted.summary,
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
        });

        return {
          dashboard: updated,
          version: newVersion,
          usage: completion.usage,
        };
      };

      if (d.async === true) {
        pruneExpiredJobs();
        const jobId = createId('aijob');
        const job: AiGenerationJob = {
          id: jobId,
          dashboardId: dashboard.id,
          status: 'running',
          stage: `Starting generation with ${initialProvider.model}…`,
          startedAt: Date.now(),
        };
        generationJobs.set(jobId, job);

        void executeGeneration((stage) => {
          job.stage = stage;
        })
          .then((result) => {
            job.status = 'done';
            job.stage = 'Completed';
            job.dashboard = result.dashboard;
            job.version = result.version;
            job.usage = result.usage;
            job.finishedAt = Date.now();
          })
          .catch((err) => {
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
