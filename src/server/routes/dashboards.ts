import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  DASHBOARD_TEMPLATES,
  DASHBOARD_THEME_PRESETS,
  DEFAULT_DASHBOARD_THEME,
  type DashboardLayoutMode,
  type DashboardPage,
  type DashboardSummary,
  type DashboardTheme,
} from '../../shared/dashboards.js';
import type { DatePreset } from '../../shared/types.js';
import type {
  AiChatMessage,
  AiDashboardVersion,
  AiSdkQueryRequest,
  DashboardRenderMode,
} from '../../shared/ai-dashboards.js';
import type { AppConfig } from '../config.js';
import { hashApiKey, hashPasscode, signViewerToken, verifyPasscode, verifyViewerToken } from '../crypto.js';
import type { Repository } from '../db/repository.js';
import { SdkQueryError } from '../services/ai-sdk-normalize.js';
import { executeAiSdkQuery } from '../services/ai-sdk-query.js';
import { executeDashboardWidgets } from '../services/dashboard-query.js';
import { sendDashboardInviteEmail, sendDashboardLoginCodeEmail } from '../services/email-service.js';
import { extractThemeFromImageDataUri, extractThemeFromWebsite } from '../services/theme-scraper.js';
import { isRequestAuthenticated, parseCookies, requireNonClient, requireWriteAccess } from './auth.js';

const VIEWER_COOKIE_PREFIX = 'uno_dash_viewer_';
const EPHEMERAL_DEV_VIEWER_SECRET = crypto.randomBytes(32).toString('hex');

function getViewerSigningSecret(config: AppConfig): string {
  const base = config.encryptionKey || config.adminPassword;
  if (!base) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('ENCRYPTION_KEY or ADMIN_PASSWORD must be configured in production.');
    }
    return EPHEMERAL_DEV_VIEWER_SECRET;
  }
  return crypto.createHmac('sha256', base).update('uno-viewer-session-v1').digest('hex');
}

function fingerprintPasscodeHash(passcodeHash?: string | null): string | null {
  if (!passcodeHash) return null;
  return crypto.createHash('sha256').update(passcodeHash).digest('hex').slice(0, 24);
}

function sanitizePublicDashboard(dashboard: DashboardSummary): DashboardSummary {
  return {
    ...dashboard,
    chatHistory: [],
    versions: [],
  };
}

function getViewerSession(req: Request, dashboardId: string, config: AppConfig) {
  const cookies = parseCookies(req.headers.cookie);
  const raw = cookies[`${VIEWER_COOKIE_PREFIX}${dashboardId}`];
  const payload = verifyViewerToken(raw, getViewerSigningSecret(config));
  if (!payload || payload.dashboardId !== dashboardId) return null;
  return payload;
}

function setViewerCookie(
  res: Response,
  dashboardId: string,
  payload: { email: string; role: 'viewer' | 'editor'; clientScope?: string | null; passcodeHash?: string | null },
  config: AppConfig
) {
  const exp = Date.now() + 14 * 24 * 60 * 60 * 1000; // 14 days
  const token = signViewerToken(
    {
      dashboardId,
      email: payload.email,
      role: payload.role,
      clientScope: payload.clientScope ?? null,
      passcodeFingerprint: fingerprintPasscodeHash(payload.passcodeHash),
      exp,
    },
    getViewerSigningSecret(config)
  );
  const isProd = process.env.NODE_ENV === 'production';
  res.setHeader(
    'Set-Cookie',
    `${VIEWER_COOKIE_PREFIX}${dashboardId}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${14 * 86400}${isProd ? '; Secure' : ''}`
  );
}

const createDashboardSchema = z.object({
  title: z.string().min(1).max(160),
  description: z.string().max(500).optional(),
  templateId: z.string().optional(),
  clientScope: z.string().max(160).nullable().optional(),
  accountScope: z.array(z.string().max(200)).max(100).optional(),
  defaultDatePreset: z.string().optional(),
  layoutMode: z.enum(['landscape_16_9', 'portrait_letter']).optional(),
  renderMode: z.enum(['studio_widgets', 'ai_html']).optional(),
  htmlCode: z.string().max(2_000_000).optional(),
  theme: z.record(z.string(), z.unknown()).optional(),
  pages: z.array(z.record(z.string(), z.unknown())).optional(),
});

const updateDashboardSchema = z.object({
  title: z.string().min(1).max(160).optional(),
  description: z.string().max(500).optional(),
  clientScope: z.string().max(160).nullable().optional(),
  accountScope: z.array(z.string().max(200)).max(100).optional(),
  defaultDatePreset: z.string().optional(),
  layoutMode: z.enum(['landscape_16_9', 'portrait_letter']).optional(),
  renderMode: z.enum(['studio_widgets', 'ai_html']).optional(),
  htmlCode: z.string().max(2_000_000).optional(),
  chatHistory: z.array(z.record(z.string(), z.unknown())).max(60).optional(),
  versions: z.array(z.record(z.string(), z.unknown())).max(30).optional(),
  isPublicLink: z.boolean().optional(),
  passcode: z.string().max(80).nullable().optional(),
  theme: z.record(z.string(), z.unknown()).optional(),
  pages: z.array(z.record(z.string(), z.unknown())).optional(),
});

const optStr = (maxLen?: number) =>
  z.preprocess(
    (v) => {
      if (v === null || v === undefined) return undefined;
      const s = String(v).trim();
      return s.length === 0 ? undefined : maxLen ? s.slice(0, maxLen) : s;
    },
    z.string().optional()
  );

const optStrArr = (maxItems: number) =>
  z.preprocess(
    (v) => {
      if (v === null || v === undefined || v === '') return undefined;
      if (typeof v === 'string') {
        const parts = v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        return parts.length > 0 ? parts.slice(0, maxItems) : undefined;
      }
      if (Array.isArray(v)) {
        const clean = v
          .map((item) => (item === null || item === undefined ? '' : String(item).trim()))
          .filter(Boolean);
        return clean.length > 0 ? clean.slice(0, maxItems) : undefined;
      }
      return undefined;
    },
    z.array(z.string()).max(maxItems).optional()
  );

const optCompareMode = z.preprocess(
  (v) => {
    if (v === null || v === undefined) return undefined;
    const s = String(v).trim().toLowerCase();
    if (!s) return undefined;
    if (s === 'none' || s === 'off' || s === 'disabled') return 'none';
    if (s === 'weekdays_matched' || s === 'weekdays' || s === 'weekday' || s === 'same_weekdays') {
      return 'weekdays_matched';
    }
    if (s === 'previous_period' || s === 'prior_period' || s === 'prev_period' || s === 'previous' || s === 'prev') {
      return 'previous_period';
    }
    return 'previous_period';
  },
  z.enum(['previous_period', 'weekdays_matched', 'none']).optional()
);

const optSortDir = z.preprocess(
  (v) => {
    if (v === null || v === undefined) return undefined;
    const s = String(v).trim().toLowerCase();
    if (s === 'asc' || s === 'ascending') return 'asc';
    if (s === 'desc' || s === 'descending') return 'desc';
    return undefined;
  },
  z.enum(['asc', 'desc']).optional()
);

const optLimit = z.preprocess(
  (v) => {
    if (v === null || v === undefined || v === '') return undefined;
    const n = Number(v);
    if (!Number.isFinite(n)) return undefined;
    return Math.min(1000, Math.max(1, Math.round(n)));
  },
  z.number().int().min(1).max(1000).optional()
);

const optIsoDate = () =>
  z.preprocess(
    (v) => {
      if (v === null || v === undefined) return undefined;
      if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
      const s = String(v).trim();
      const m = /^(\d{4}-\d{2}-\d{2})(?:[T\s].*)?$/.exec(s);
      if (!m) return undefined;
      const d = new Date(`${m[1]}T00:00:00Z`);
      return Number.isNaN(d.getTime()) ? undefined : m[1];
    },
    z.string().optional()
  );

const sdkQuerySchema = z
  .object({
    action: z.enum(['meta', 'summary', 'query', 'breakdowns', 'reportData', 'budgets']).default('reportData'),
    datePreset: optStr(60),
    dateFrom: optIsoDate(),
    dateTo: optIsoDate(),
    month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
    compareMode: optCompareMode,
    campaign: optStr(300),
    source: optStr(80),
    sources: optStrArr(30),
    accounts: optStrArr(100),
    metrics: optStrArr(40),
    fields: optStrArr(40),
    groupBy: optStrArr(10),
    breakdownType: optStr(60),
    sortBy: optStr(80),
    sortDir: optSortDir,
    limit: optLimit,
    accountFilter: z.array(z.string()).max(100).optional(),
    clientFilter: z.string().nullable().optional(),
  })
  .transform((d) => {
    const mergedSources =
      d.sources && d.sources.length > 0
        ? d.sources
        : d.source && d.source !== 'all'
        ? [d.source]
        : undefined;
    return { ...d, sources: mergedSources };
  });

const shareSchema = z.object({
  email: z.string().email().max(200),
  role: z.enum(['viewer', 'editor']).optional(),
  clientScopeOverride: z.string().max(160).nullable().optional(),
  sendEmail: z.boolean().optional(),
  note: z.string().max(400).optional(),
});

export function createDashboardsAdminRouter(repo: Repository, config: AppConfig): Router {
  const router = Router();

  const isClientPortal = (req: Request) => req.auth?.role === 'client' && !req.auth?.isSuperAdmin;
  const matchesClientScope = (req: Request, dashboardClientScope: string | null) => {
    if (!isClientPortal(req)) return true;
    const assigned = (req.auth?.clientScope || '').trim().toLowerCase();
    const target = (dashboardClientScope || '').trim().toLowerCase();
    return Boolean(assigned && target && assigned === target);
  };

  router.get('/', async (req, res) => {
    try {
      const workspaceId = req.auth?.workspaceId || 'ws_default';
      const rawMode = typeof req.query.renderMode === 'string' ? req.query.renderMode : undefined;
      const renderMode: DashboardRenderMode | undefined =
        rawMode === 'ai_html' || rawMode === 'studio_widgets' ? rawMode : undefined;
      const clientFilter = isClientPortal(req) ? (req.auth?.clientScope?.trim() || '__no_client_assigned__') : null;
      const [dashboards, rawAccounts] = await Promise.all([
        repo.listDashboards(renderMode, workspaceId, clientFilter),
        repo.listSyncedAccounts(workspaceId),
      ]);
      const availableAccounts = isClientPortal(req)
        ? rawAccounts.filter((a) => (a.clientName || '').toLowerCase() === (req.auth?.clientScope || '').trim().toLowerCase())
        : rawAccounts;
      return res.json({
        dashboards,
        availableAccounts,
        emailConfigured: Boolean(config.email.resendApiKey),
        fromEmail: config.email.fromEmail,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // POST /api/dashboards/extract-theme — scrapes colors, typography, and logo from any public website or social channel URL
  router.post('/extract-theme', requireNonClient(), requireWriteAccess(), async (req, res) => {
    try {
      const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      if (!url) {
        return res.status(400).json({ error: 'Please enter a website or channel URL (e.g. keckmedicine.org).' });
      }
      const extracted = await extractThemeFromWebsite(url);
      return res.json(extracted);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // POST /api/dashboards/extract-theme-from-image — extracts brand colors directly from an uploaded logo or profile pic
  router.post('/extract-theme-from-image', requireNonClient(), requireWriteAccess(), async (req, res) => {
    try {
      const imageDataUri = typeof req.body?.imageDataUri === 'string' ? req.body.imageDataUri.trim() : '';
      const brandName = typeof req.body?.brandName === 'string' ? req.body.brandName.trim() : undefined;
      if (!imageDataUri || !imageDataUri.startsWith('data:image/')) {
        return res.status(400).json({ error: 'Please upload a PNG, JPG, or SVG logo or profile picture.' });
      }
      if (imageDataUri.length > 750_000) {
        return res.status(400).json({ error: 'Image is too large. Please upload an image under 500 KB.' });
      }
      const extracted = extractThemeFromImageDataUri(imageDataUri, brandName);
      return res.json(extracted);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/', requireNonClient(), requireWriteAccess(), async (req, res) => {
    try {
      const parsed = createDashboardSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid dashboard payload', details: parsed.error.flatten() });
      }
      const d = parsed.data;
      const isAi = d.renderMode === 'ai_html';
      const template =
        DASHBOARD_TEMPLATES.find((t) => t.id === d.templateId) || DASHBOARD_TEMPLATES[0];
      const themePreset =
        DASHBOARD_THEME_PRESETS.find((p) => p.id === template.defaultThemeId)?.theme ||
        DEFAULT_DASHBOARD_THEME;

      const pages: DashboardPage[] = isAi
        ? []
        : d.pages
        ? (d.pages as unknown as DashboardPage[])
        : JSON.parse(JSON.stringify(template.pages));

      const theme: DashboardTheme = d.theme
        ? ({ ...themePreset, ...(d.theme as Partial<DashboardTheme>) } as DashboardTheme)
        : { ...themePreset };

      const created = await repo.createDashboard({
        workspaceId: req.auth?.workspaceId,
        title: d.title.trim(),
        description:
          d.description?.trim() || (isAi ? 'Custom AI-designed live analytics dashboard' : template.description),
        clientScope: d.clientScope?.trim() || null,
        accountScope: (d.accountScope || []).map((a) => a.trim()).filter(Boolean),
        defaultDatePreset: (d.defaultDatePreset || 'last_30d') as DatePreset,
        layoutMode: (d.layoutMode || template.layoutMode) as DashboardLayoutMode,
        renderMode: d.renderMode || 'studio_widgets',
        htmlCode: d.htmlCode || '',
        theme,
        pages,
      });

      return res.status(201).json({ dashboard: created });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get('/:id', async (req, res) => {
    try {
      const workspaceId = req.auth?.workspaceId || 'ws_default';
      const dashboard = await repo.getDashboardById(req.params.id, workspaceId);
      if (!dashboard) return res.status(404).json({ error: 'Dashboard not found' });
      if (!matchesClientScope(req, dashboard.clientScope)) {
        return res.status(403).json({ error: 'You do not have access to this dashboard.' });
      }
      const shares = isClientPortal(req) ? [] : await repo.listDashboardShares(dashboard.id);
      return res.json({
        dashboard: isClientPortal(req) ? sanitizePublicDashboard(dashboard) : dashboard,
        shares,
        emailConfigured: Boolean(config.email.resendApiKey),
        fromEmail: config.email.fromEmail,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.patch('/:id', requireNonClient(), requireWriteAccess(), async (req, res) => {
    try {
      const parsed = updateDashboardSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid dashboard update', details: parsed.error.flatten() });
      }
      const d = parsed.data;
      const updated = await repo.updateDashboard(
        req.params.id,
        {
          title: d.title?.trim(),
          description: d.description,
          clientScope: d.clientScope !== undefined ? (d.clientScope?.trim() || null) : undefined,
          accountScope:
            d.accountScope !== undefined ? d.accountScope.map((a) => a.trim()).filter(Boolean) : undefined,
          defaultDatePreset: d.defaultDatePreset as DatePreset | undefined,
          layoutMode: d.layoutMode,
          renderMode: d.renderMode,
          htmlCode: d.htmlCode,
          chatHistory: d.chatHistory as unknown as AiChatMessage[] | undefined,
          versions: d.versions as unknown as AiDashboardVersion[] | undefined,
          isPublicLink: d.isPublicLink,
          passcodeHash:
            d.passcode !== undefined
              ? d.passcode && d.passcode.trim().length > 0
                ? hashPasscode(d.passcode.trim())
                : null
              : undefined,
          theme: d.theme as unknown as DashboardTheme | undefined,
          pages: d.pages as unknown as DashboardPage[] | undefined,
        },
        req.auth?.workspaceId
      );
      if (!updated) return res.status(404).json({ error: 'Dashboard not found' });
      return res.json({ dashboard: updated });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/:id/clone', requireNonClient(), requireWriteAccess(), async (req, res) => {
    try {
      const workspaceId = req.auth?.workspaceId;
      const source = await repo.getDashboardById(req.params.id, workspaceId);
      if (!source) return res.status(404).json({ error: 'Dashboard not found' });
      const nextClient = typeof req.body?.clientScope === 'string' ? req.body.clientScope.trim() || null : source.clientScope;
      const nextAccounts = Array.isArray(req.body?.accountScope)
        ? (req.body.accountScope as unknown[]).map((a) => String(a).trim()).filter(Boolean)
        : source.accountScope;
      const nextTitle =
        typeof req.body?.title === 'string' && req.body.title.trim()
          ? req.body.title.trim()
          : nextClient
          ? `${nextClient} — ${source.title}`
          : nextAccounts.length === 1
          ? `${nextAccounts[0]} — ${source.title}`
          : `${source.title} (Copy)`;

      const cloned = await repo.createDashboard({
        workspaceId,
        title: nextTitle,
        description: source.description,
        clientScope: nextClient,
        accountScope: nextAccounts,
        defaultDatePreset: source.defaultDatePreset,
        layoutMode: source.layoutMode,
        renderMode: source.renderMode,
        htmlCode: source.htmlCode,
        theme: JSON.parse(JSON.stringify(source.theme)),
        pages: JSON.parse(JSON.stringify(source.pages)),
      });
      return res.status(201).json({ dashboard: cloned });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.delete('/:id', requireNonClient(), requireWriteAccess(), async (req, res) => {
    const ok = await repo.deleteDashboard(req.params.id, req.auth?.workspaceId);
    if (!ok) return res.status(404).json({ error: 'Dashboard not found' });
    return res.json({ ok: true });
  });

  // POST /api/dashboards/:id/sdk-query — scoped live data endpoint for sandboxed AI HTML dashboards
  router.post('/:id/sdk-query', async (req, res) => {
    try {
      const workspaceId = req.auth?.workspaceId || 'ws_default';
      const dashboard = await repo.getDashboardScopeById(req.params.id, workspaceId);
      if (!dashboard) return res.status(404).json({ error: 'Dashboard not found' });
      if (!matchesClientScope(req, dashboard.clientScope)) {
        return res.status(403).json({ error: 'You do not have access to this dashboard.' });
      }

      const parsed = sdkQuerySchema.safeParse(req.body);
      if (!parsed.success) {
        console.warn('[sdk-query] 400 invalid payload:', JSON.stringify(parsed.error.issues.map((i) => ({ path: i.path, message: i.message }))));
        return res.status(400).json({ error: 'Invalid SDK query', details: parsed.error.flatten() });
      }
      const d = parsed.data;
      const effectiveAccounts = isClientPortal(req)
        ? dashboard.accountScope
        : d.accountFilter !== undefined
        ? d.accountFilter
        : dashboard.accountScope;
      const effectiveClient = isClientPortal(req)
        ? req.auth?.clientScope?.trim() || '__no_client_assigned__'
        : d.clientFilter !== undefined
        ? d.clientFilter?.trim() || null
        : dashboard.clientScope;

      const data = await executeAiSdkQuery(repo, d as AiSdkQueryRequest, {
        workspaceId,
        dashboard,
        datePreset: d.datePreset || dashboard.defaultDatePreset,
        dateFrom: d.dateFrom,
        dateTo: d.dateTo,
        enforcedClientScope: effectiveClient,
        enforcedAccountScope: effectiveAccounts,
      });
      return res.json({ data });
    } catch (err) {
      if (err instanceof SdkQueryError) return res.status(err.status).json({ error: err.message });
      console.warn('[sdk-query] 500 error:', err instanceof Error ? err.message : String(err));
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Query all widgets on a dashboard (or a specific page) for admin Studio preview
  router.post('/:id/query', async (req, res) => {
    try {
      const workspaceId = req.auth?.workspaceId || 'ws_default';
      const dashboard = await repo.getDashboardById(req.params.id, workspaceId);
      if (!dashboard) return res.status(404).json({ error: 'Dashboard not found' });
      if (!matchesClientScope(req, dashboard.clientScope)) {
        return res.status(403).json({ error: 'You do not have access to this dashboard.' });
      }

      const pageId = typeof req.body?.pageId === 'string' ? req.body.pageId : null;
      const customPages = !isClientPortal(req) && Array.isArray(req.body?.pages)
        ? (req.body.pages as DashboardPage[])
        : dashboard.pages;
      const targetPages = pageId ? customPages.filter((p) => p.id === pageId) : customPages;
      const widgets = targetPages.flatMap((p) => p.widgets || []);

      const hasAccountOverride = !isClientPortal(req) && Array.isArray(req.body?.accountFilter);
      const effectiveAccounts = hasAccountOverride
        ? (req.body.accountFilter as unknown[]).map((a) => String(a).trim()).filter(Boolean)
        : dashboard.accountScope;

      const effectiveClient = isClientPortal(req)
        ? req.auth?.clientScope?.trim() || '__no_client_assigned__'
        : req.body?.clientFilter !== undefined
        ? typeof req.body.clientFilter === 'string' && req.body.clientFilter.trim()
          ? req.body.clientFilter
          : null
        : dashboard.clientScope;

      const results = await executeDashboardWidgets(repo, widgets, {
        workspaceId,
        datePreset: typeof req.body?.datePreset === 'string' ? req.body.datePreset : dashboard.defaultDatePreset,
        dateFrom: typeof req.body?.dateFrom === 'string' ? req.body.dateFrom : undefined,
        dateTo: typeof req.body?.dateTo === 'string' ? req.body.dateTo : undefined,
        clientFilter: effectiveClient,
        enforcedClientScope: effectiveClient,
        accountFilter: effectiveAccounts,
        enforcedAccountScope: effectiveAccounts,
        sourceFilter: typeof req.body?.sourceFilter === 'string' ? req.body.sourceFilter : null,
      });

      return res.json({ results });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Shares management
  router.get('/:id/shares', requireNonClient(), async (req, res) => {
    try {
      const dashboard = await repo.getDashboardById(req.params.id, req.auth?.workspaceId);
      if (!dashboard) return res.status(404).json({ error: 'Dashboard not found' });
      const shares = await repo.listDashboardShares(req.params.id);
      return res.json({
        shares,
        emailConfigured: Boolean(config.email.resendApiKey),
        fromEmail: config.email.fromEmail,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/:id/shares', requireNonClient(), requireWriteAccess(), async (req, res) => {
    try {
      const dashboard = await repo.getDashboardById(req.params.id, req.auth?.workspaceId);
      if (!dashboard) return res.status(404).json({ error: 'Dashboard not found' });

      const parsed = shareSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Please enter a valid email address.' });
      }
      const d = parsed.data;
      const share = await repo.upsertDashboardShare({
        dashboardId: dashboard.id,
        email: d.email,
        role: d.role || 'viewer',
        clientScopeOverride: d.clientScopeOverride?.trim() || null,
      });

      const dashboardUrl = `${config.appUrl}/d/${dashboard.slug}`;
      let emailStatus: { sent: boolean; warning?: string } = { sent: false };

      if (d.sendEmail !== false) {
        try {
          const mail = await sendDashboardInviteEmail(config, {
            to: share.email,
            dashboardTitle: dashboard.title,
            dashboardUrl,
            brandName: dashboard.theme.brandName,
            role: share.role,
            note: d.note,
          });
          emailStatus = { sent: mail.sent, warning: mail.warning };
        } catch (err) {
          emailStatus = {
            sent: false,
            warning: err instanceof Error ? err.message : 'Failed to send invite email',
          };
        }
      }

      return res.status(201).json({
        share,
        shareUrl: dashboardUrl,
        emailStatus,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.delete('/:id/shares/:shareId', requireNonClient(), requireWriteAccess(), async (req, res) => {
    const dashboard = await repo.getDashboardById(req.params.id, req.auth?.workspaceId);
    if (!dashboard) return res.status(404).json({ error: 'Dashboard not found' });
    const ok = await repo.deleteDashboardShare(req.params.id, req.params.shareId);
    if (!ok) return res.status(404).json({ error: 'Share entry not found' });
    return res.json({ ok: true });
  });

  return router;
}

export function createDashboardsPublicRouter(repo: Repository, config: AppConfig): Router {
  const router = Router();

  function sanitizeForGate(dashboard: DashboardSummary) {
    return {
      id: dashboard.id,
      slug: dashboard.slug,
      title: dashboard.title,
      description: dashboard.description,
      layoutMode: dashboard.layoutMode,
      isPublicLink: dashboard.isPublicLink,
      hasPasscode: dashboard.hasPasscode,
      theme: dashboard.theme,
    };
  }

  async function resolvePublicAccess(req: Request, slug: string) {
    const found = await repo.getDashboardBySlug(slug);
    if (!found) return null;
    const { dashboard, workspaceId, passcodeHash } = found;

    const sessionAuth = await isRequestAuthenticated(req, repo, config);
    if (
      sessionAuth &&
      (sessionAuth.isSuperAdmin ||
        (sessionAuth.workspaceId === workspaceId &&
          (sessionAuth.role !== 'client' ||
            (sessionAuth.clientScope || '').trim().toLowerCase() === (dashboard.clientScope || '').trim().toLowerCase())))
    ) {
      return {
        authorized: true as const,
        accessMode: 'admin' as const,
        viewerEmail: sessionAuth.email || 'admin',
        role: sessionAuth.role === 'client' || sessionAuth.role === 'viewer' ? ('viewer' as const) : ('editor' as const),
        enforcedClientScope:
          sessionAuth.role === 'client' && !sessionAuth.isSuperAdmin
            ? sessionAuth.clientScope
            : dashboard.clientScope,
        workspaceId,
        dashboard,
        passcodeHash,
      };
    }

    const viewerSession = getViewerSession(req, dashboard.id, config);
    if (viewerSession) {
      if (viewerSession.email === 'public_link') {
        const expectedFp = fingerprintPasscodeHash(passcodeHash);
        const cookieFp = viewerSession.passcodeFingerprint ?? null;
        if (dashboard.isPublicLink && (!passcodeHash || cookieFp === expectedFp)) {
          return {
            authorized: true as const,
            accessMode: 'public_link' as const,
            viewerEmail: null,
            role: 'viewer' as const,
            enforcedClientScope: dashboard.clientScope,
            workspaceId,
            dashboard,
            passcodeHash,
          };
        }
      } else {
        const share = await repo.findDashboardShareByEmail(dashboard.id, viewerSession.email);
        if (share) {
          return {
            authorized: true as const,
            accessMode: 'email_share' as const,
            viewerEmail: share.email,
            role: share.role,
            enforcedClientScope: share.clientScopeOverride || dashboard.clientScope,
            workspaceId,
            dashboard,
            passcodeHash,
          };
        }
      }
    }

    if (dashboard.isPublicLink && !passcodeHash) {
      return {
        authorized: true as const,
        accessMode: 'public_link' as const,
        viewerEmail: null,
        role: 'viewer' as const,
        enforcedClientScope: dashboard.clientScope,
        workspaceId,
        dashboard,
        passcodeHash,
      };
    }

    return {
      authorized: false as const,
      requiresPasscode: Boolean(dashboard.isPublicLink && passcodeHash),
      requiresEmail: !dashboard.isPublicLink,
      workspaceId,
      dashboard,
      passcodeHash,
    };
  }

  // GET /api/public/dashboards/:slug — metadata + auth status (or full dashboard if authorized)
  router.get('/:slug', async (req, res) => {
    try {
      const access = await resolvePublicAccess(req, req.params.slug);
      if (!access) return res.status(404).json({ error: 'Dashboard not found' });

      if (!access.authorized) {
        return res.json({
          authorized: false,
          requiresEmail: access.requiresEmail,
          requiresPasscode: access.requiresPasscode,
          emailConfigured: Boolean(config.email.resendApiKey),
          preview: sanitizeForGate(access.dashboard),
        });
      }

      if (access.accessMode !== 'admin') {
        await repo.recordDashboardView(access.dashboard.id, access.viewerEmail || undefined);
      }

      return res.json({
        authorized: true,
        accessMode: access.accessMode,
        viewerEmail: access.viewerEmail,
        role: access.role,
        enforcedClientScope: access.enforcedClientScope,
        dashboard: sanitizePublicDashboard(access.dashboard),
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // POST /api/public/dashboards/:slug/request-code — sends a 6-digit code + 1-click magic link to an invited email
  router.post('/:slug/request-code', async (req, res) => {
    try {
      const found = await repo.getDashboardBySlug(req.params.slug);
      if (!found) return res.status(404).json({ error: 'Dashboard not found' });
      const { dashboard } = found;

      const email = String(req.body?.email || '').trim().toLowerCase();
      if (!email || !email.includes('@')) {
        return res.status(400).json({ error: 'Please enter a valid email address.' });
      }

      const share = await repo.findDashboardShareByEmail(dashboard.id, email);
      if (!share) {
        return res.status(403).json({
          error: 'This email address has not been invited to this dashboard. Ask your agency contact to add it under Share.',
        });
      }

      const code = String(crypto.randomInt(100000, 999999));
      const magicToken = crypto.randomBytes(20).toString('base64url');
      await repo.createDashboardAuthCode({
        dashboardId: dashboard.id,
        email,
        codeHash: hashApiKey(code),
        magicTokenHash: hashApiKey(magicToken),
        ttlMinutes: 15,
      });

      const magicUrl = `${config.appUrl}/d/${dashboard.slug}?magic=${encodeURIComponent(magicToken)}`;

      if (config.email.resendApiKey) {
        await sendDashboardLoginCodeEmail(config, {
          to: email,
          dashboardTitle: dashboard.title,
          code,
          magicUrl,
          brandName: dashboard.theme.brandName,
        });
        return res.json({
          ok: true,
          sent: true,
          message: `We sent a 6-digit sign-in code and 1-click link to ${email}.`,
        });
      }

      // If RESEND_API_KEY is not configured yet (e.g. local dev/testing), return an informative warning
      return res.json({
        ok: true,
        sent: false,
        warning: 'Email delivery is not configured yet in UNO Data.',
        devCode: process.env.NODE_ENV === 'production' ? undefined : code,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // POST /api/public/dashboards/:slug/verify-code — verifies 6-digit code OR magic token and sets viewer session cookie
  router.post('/:slug/verify-code', async (req, res) => {
    try {
      const found = await repo.getDashboardBySlug(req.params.slug);
      if (!found) return res.status(404).json({ error: 'Dashboard not found' });
      const { dashboard } = found;

      const magicToken = typeof req.body?.magicToken === 'string' ? req.body.magicToken.trim() : '';
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';

      let verifyResult: { email: string | null; locked?: boolean } = { email: null };
      if (magicToken) {
        verifyResult = await repo.consumeDashboardAuthCode({
          dashboardId: dashboard.id,
          magicTokenHash: hashApiKey(magicToken),
        });
      } else if (email && code) {
        verifyResult = await repo.consumeDashboardAuthCode({
          dashboardId: dashboard.id,
          email,
          codeHash: hashApiKey(code),
        });
      } else {
        return res.status(400).json({ error: 'Provide either email + 6-digit code or a magic link token.' });
      }

      if (verifyResult.locked) {
        return res.status(429).json({
          error: 'Too many incorrect code attempts. This sign-in code has been invalidated; please request a new code.',
        });
      }

      const verifiedEmail = verifyResult.email;
      if (!verifiedEmail) {
        return res.status(401).json({ error: 'Invalid or expired sign-in code. Please request a new code.' });
      }

      const share = await repo.findDashboardShareByEmail(dashboard.id, verifiedEmail);
      if (!share) {
        return res.status(403).json({ error: 'Access for this email was revoked.' });
      }

      setViewerCookie(
        res,
        dashboard.id,
        {
          email: share.email,
          role: share.role,
          clientScope: share.clientScopeOverride || dashboard.clientScope,
        },
        config
      );
      await repo.recordDashboardView(dashboard.id, share.email);

      return res.json({
        ok: true,
        viewerEmail: share.email,
        role: share.role,
        dashboard: sanitizePublicDashboard(dashboard),
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // POST /api/public/dashboards/:slug/verify-passcode — unlocks passcode-protected public link
  router.post('/:slug/verify-passcode', async (req, res) => {
    try {
      const found = await repo.getDashboardBySlug(req.params.slug);
      if (!found) return res.status(404).json({ error: 'Dashboard not found' });
      const { dashboard, passcodeHash } = found;
      if (!dashboard.isPublicLink || !passcodeHash) {
        return res.status(400).json({ error: 'This dashboard does not use passcode access.' });
      }
      const passcode = String(req.body?.passcode || '').trim();
      if (!passcode || !verifyPasscode(passcode, passcodeHash)) {
        return res.status(401).json({ error: 'Incorrect passcode.' });
      }

      setViewerCookie(
        res,
        dashboard.id,
        { email: 'public_link', role: 'viewer', clientScope: dashboard.clientScope, passcodeHash },
        config
      );
      await repo.recordDashboardView(dashboard.id);
      return res.json({ ok: true, dashboard: sanitizePublicDashboard(dashboard) });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // POST /api/public/dashboards/:slug/query — executes widget queries under enforced client scope
  router.post('/:slug/query', async (req, res) => {
    try {
      const access = await resolvePublicAccess(req, req.params.slug);
      if (!access) return res.status(404).json({ error: 'Dashboard not found' });
      if (!access.authorized) {
        return res.status(401).json({ error: 'Sign in required to view this dashboard.' });
      }

      const pageId = typeof req.body?.pageId === 'string' ? req.body.pageId : null;
      const targetPages = pageId
        ? access.dashboard.pages.filter((p) => p.id === pageId)
        : access.dashboard.pages;
      const widgets = targetPages.flatMap((p) => p.widgets || []);

      const results = await executeDashboardWidgets(repo, widgets, {
        workspaceId: access.workspaceId,
        datePreset:
          typeof req.body?.datePreset === 'string' ? req.body.datePreset : access.dashboard.defaultDatePreset,
        dateFrom: typeof req.body?.dateFrom === 'string' ? req.body.dateFrom : undefined,
        dateTo: typeof req.body?.dateTo === 'string' ? req.body.dateTo : undefined,
        clientFilter: access.enforcedClientScope,
        enforcedClientScope: access.enforcedClientScope,
        accountFilter: access.dashboard.accountScope,
        enforcedAccountScope: access.dashboard.accountScope,
        sourceFilter: typeof req.body?.sourceFilter === 'string' ? req.body.sourceFilter : null,
      });

      return res.json({ results });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // POST /api/public/dashboards/:slug/sdk-query — executes sandboxed AI SDK queries under strict enforced client/account scope
  router.post('/:slug/sdk-query', async (req, res) => {
    try {
      const access = await resolvePublicAccess(req, req.params.slug);
      if (!access) return res.status(404).json({ error: 'Dashboard not found' });
      if (!access.authorized) {
        return res.status(401).json({ error: 'Sign in required to view this dashboard.' });
      }

      const parsed = sdkQuerySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid SDK query', details: parsed.error.flatten() });
      }
      const d = parsed.data;
      const data = await executeAiSdkQuery(repo, d as AiSdkQueryRequest, {
        workspaceId: access.workspaceId,
        dashboard: access.dashboard,
        datePreset: d.datePreset || access.dashboard.defaultDatePreset,
        dateFrom: d.dateFrom,
        dateTo: d.dateTo,
        enforcedClientScope: access.enforcedClientScope,
        enforcedAccountScope: access.dashboard.accountScope,
      });

      return res.json({ data });
    } catch (err) {
      if (err instanceof SdkQueryError) return res.status(err.status).json({ error: err.message });
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  return router;
}
