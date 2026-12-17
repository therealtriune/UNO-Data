import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  Check,
  ChevronDown,
  ClipboardCopy,
  Code2,
  Copy,
  ExternalLink,
  FileDown,
  FileText,
  Filter,
  Globe,
  History,
  ImagePlus,
  KeyRound,
  Maximize2,
  MessageSquare,
  Minimize2,
  Monitor,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import {
  LLM_PROVIDER_MAP,
  type AiChatImageAttachment,
  type AiDashboardVersion,
  type AiSdkQueryRequest,
  type LlmProviderConfigSummary,
} from '../../shared/ai-dashboards';
import {
  INSTANT_AI_TEMPLATES,
  applyBrandThemeInstant,
  buildInstantAiReportHtml,
  type InstantAiTemplateId,
} from '../../shared/ai-starter-templates';
import type { DashboardLayoutMode, DashboardSummary, DashboardTheme } from '../../shared/dashboards';
import { CONNECTOR_DEFINITIONS } from '../../shared/connectors';
import { DATE_PRESETS } from '../../shared/fields';
import type { ConnectionSummary, ConnectorId, DatePreset } from '../../shared/types';
import { api, formatRelativeTime } from '../api';
import { AiDashboardFrame, type AiDashboardFrameHandle } from '../components/AiDashboardFrame';
import { ConfirmModal } from '../components/ConfirmModal';
import { LlmSettingsModal } from '../components/LlmSettingsModal';
import { ShareDashboardModal } from '../components/ShareDashboardModal';

interface Props {
  connections: ConnectionSummary[];
  onToast: (message: string, kind?: 'success' | 'error') => void;
}

type StudioTab = 'chat' | 'byo' | 'code';

const BYO_CHAT_SENTINEL = '__byo_chat__';

interface AvailableAccount {
  source: ConnectorId;
  accountId: string;
  accountName: string;
  clientName: string | null;
}

const STARTER_PROMPTS = [
  {
    title: 'Executive Client Report',
    prompt:
      'Build an agency-grade executive performance report powered by UNO.reportData() with a branded header, sleek single-row sticky surface filter bar (date range popover with quick presets + custom dates, Compare To, Platform/Campaign filters, Copy link), 6 KPI scorecards with polarity-aware deltas and edge-to-edge SVG sparklines, a dual-axis daily combo chart with dashed comparison-period overlay, Platform Mix SVG donut, Monthly Spend Pacing bar, sortable & clickable Campaigns table with spend-share micro-bars, and expandable Account Health diagnostics.',
  },
  {
    title: 'Dark Obsidian Command Center',
    prompt:
      'Create an obsidian dark-mode executive command center powered by UNO.reportData() with emerald and amber accents, sticky single-row date/compare/campaign controls, 6 high-contrast KPI scorecards with bottom sparklines, a dual-axis daily performance chart with comparison overlay, Monthly Spend Pacing card, interactive cross-filterable campaign table, and expandable Account Health diagnostics.',
  },
  {
    title: 'Paid Media Pacing & Diagnostics',
    prompt:
      'Build a paid media efficiency and budget pacing report powered by UNO.reportData() comparing Meta Ads, Google Ads, Microsoft Ads, TikTok, and LinkedIn. Highlight Spend, Conversions, CPA, Clicks, CTR, and ROAS with inverted cost-delta pills, daily Spend vs Conversions with dashed prior-period trend, Monthly Spend Pacing against prior month, sortable campaign table with high-CPA outlier highlighting, and full Account Health diagnostics.',
  },
  {
    title: 'GA4 & Search Growth Briefing',
    prompt:
      'Design a clean editorial traffic and organic search report combining UNO.reportData() and UNO.breakdowns({ breakdownType: "search_term" }): sleek single-row sticky date & compare bar, Sessions, Users, Pageviews, Conversions, Clicks, and CTR scorecards with sparklines, Daily Sessions & Conversions trend with prior-period overlay, Channel Mix donut, and sortable Top Campaigns & Search Terms tables.',
  },
  {
    title: 'Meta Ads & Creative Funnel',
    prompt:
      'Build a sleek paid social creative performance report powered by UNO.reportData() plus UNO.breakdowns({ breakdownType: "placement" }) and UNO.query({ groupBy: ["ad_name"], metrics: ["spend","impressions","reach","clicks","link_clicks","ctr","cpc","video_thruplays","leads","conversions"], sortBy: "spend", limit: 15 }). Include Spend, Reach, Frequency, Link Clicks, CTR, and Video ThruPlays KPIs with sparklines, daily delivery trend, Placement Mix donut, and a sortable Top Creatives leaderboard.',
  },
  {
    title: 'Lead Gen, Calls & Local Clinic Report',
    prompt:
      'Create a crisp healthcare & local lead-generation client report powered by UNO.reportData() and UNO.breakdowns({ breakdownType: "geo" }). Focus on Spend, Total Leads, Cost per Lead (CPL, inverted delta), Conversions/Qualified Calls, Clicks, and CTR with sparklines, Daily Leads vs Spend trend with prior-period comparison, Monthly Spend Pacing bar, Top Geo Regions bar chart, and a cross-filterable Campaigns table.',
  },
  {
    title: 'Social Media & Organic Growth',
    prompt:
      'Design a modern editorial organic social report powered by UNO.reportData() and UNO.breakdowns({ breakdownType: "geo" }) covering Instagram, Facebook, LinkedIn Organic, and YouTube. Include a sleek single-row sticky surface filter bar (date range popover, compare, platform, copy link), Impressions, Reach, Engagements, Engagement Rate, Video Views, and New Followers KPIs with sparklines, Daily Impressions & Engagements momentum chart, Top Audience Countries breakdown, and a redesigned Post Performance by Channel section powered by data.byContent featuring ranked media rows with video/post thumbnails, clickable outbound post copy opening in a new tab, platform + format badges, visual views progress bars, clean metric strips, and a Cards | Table view toggle.',
  },
  {
    title: 'Ecommerce & Email Lifecycle',
    prompt:
      'Build an ecommerce & retention executive dashboard powered by UNO.reportData() blending paid media with Shopify/WooCommerce/Stripe and Klaviyo/Mailchimp email metrics. Highlight Total Revenue, Blended ROAS, Ad Spend, Orders/Conversions, AOV, and Email Sends/Open Rate with sparklines, Daily Revenue vs Spend trend, Revenue by Channel donut, and a sortable Campaigns & Flows performance table.',
  },
  {
    title: 'Local SEO & Google Business Profile',
    prompt:
      'Create a clean local visibility & SEO briefing combining UNO.reportData() with UNO.breakdowns({ breakdownType: "search_term" }) and UNO.breakdowns({ breakdownType: "device" }). Feature Search & Maps Impressions, Website Clicks, Call Clicks/Leads, Direction Requests/Conversions, CTR, and Avg Position, plus a daily visibility trend, Device Split donut, and Top Search Queries table.',
  },
  {
    title: 'Quarterly Client QBR Presentation',
    prompt:
      'Design a magazine-grade 16:9 presentation-ready Quarterly Business Review (QBR) deck powered by UNO.reportData() with print-clean section breaks: Section 1 Executive Summary (6 KPI scorecards with prior-period deltas and sparklines), Section 2 Channel & Pacing Analysis (daily combo trend, Platform Mix donut, Monthly Spend Pacing), and Section 3 Campaign Leaderboard & Automated Key Takeaways computed live from the top and bottom performers.',
  },
];

function toggleInList(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

function formatScopeLabel(clientScope: string | null, accountScope: string[] | undefined): string | null {
  const accounts = accountScope || [];
  if (clientScope && accounts.length > 0) {
    return `${clientScope} · ${accounts.length === 1 ? accounts[0] : `${accounts.length} accounts`}`;
  }
  if (accounts.length > 0) {
    return accounts.length <= 2 ? accounts.join(', ') : `${accounts.slice(0, 2).join(', ')} +${accounts.length - 2} more`;
  }
  return clientScope;
}

function extractPastedHtml(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const fenceMatch = trimmed.match(/```(?:html|htm)?\s*\n([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    return fenceMatch[1].trim();
  }
  const docMatch = trimmed.match(/(<!doctype\s+html[\s\S]*?<\/html>|<html[\s\S]*?<\/html>)/i);
  if (docMatch && docMatch[1]) {
    return docMatch[1].trim();
  }
  return trimmed;
}

const MAX_CHAT_IMAGES = 4;
const ALLOWED_CHAT_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read image file'));
    };
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });
}

async function readChatImageFile(file: File): Promise<AiChatImageAttachment> {
  const mime = (file.type || '').toLowerCase();
  if (!ALLOWED_CHAT_IMAGE_TYPES.has(mime)) {
    throw new Error('Supported image formats: PNG, JPG, WebP, and GIF.');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('Image must be under 15 MB.');
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  // Keep small images (like transparent PNG logos) and GIFs untouched for crisp fidelity
  if (file.size <= 350_000 || (mime === 'image/gif' && rawDataUrl.length <= 2_800_000)) {
    return { dataUrl: rawDataUrl, mimeType: mime, name: file.name?.slice(0, 120) };
  }

  // Downscale larger screenshots/photos via canvas so multimodal uploads stay fast
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Invalid or corrupted image file.'));
    el.src = rawDataUrl;
  });

  const maxDim = 1600;
  const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { dataUrl: rawDataUrl, mimeType: mime, name: file.name?.slice(0, 120) };
  }
  ctx.drawImage(img, 0, 0, width, height);

  // Preserve PNG transparency for moderately sized graphics; use JPEG for large screenshots
  const outMime = mime === 'image/png' && width <= 800 && height <= 800 ? 'image/png' : 'image/jpeg';
  let outDataUrl = canvas.toDataURL(outMime, outMime === 'image/jpeg' ? 0.86 : undefined);
  if (outDataUrl.length > 2_500_000) {
    outDataUrl = canvas.toDataURL('image/jpeg', 0.72);
  }
  const finalMime = outDataUrl.startsWith('data:image/png') ? 'image/png' : 'image/jpeg';
  return {
    dataUrl: outDataUrl,
    mimeType: finalMime,
    name: file.name?.slice(0, 120),
  };
}

export const AiDashboardsPage: React.FC<Props> = ({ connections, onToast }) => {
  const [dashboards, setDashboards] = useState<DashboardSummary[]>([]);
  const [availableAccounts, setAvailableAccounts] = useState<AvailableAccount[]>([]);
  const [providers, setProviders] = useState<LlmProviderConfigSummary[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);

  // Launchpad & Modals
  const [showLlmModal, setShowLlmModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newAccountScope, setNewAccountScope] = useState<string[]>([]);
  const [showLaunchAccountPicker, setShowLaunchAccountPicker] = useState(false);
  const [launchAccountSearch, setLaunchAccountSearch] = useState('');
  const [newLayoutMode, setNewLayoutMode] = useState<DashboardLayoutMode>('landscape_16_9');
  const [launchPrompt, setLaunchPrompt] = useState('');
  const [launchImages, setLaunchImages] = useState<AiChatImageAttachment[]>([]);
  const [launchDragOver, setLaunchDragOver] = useState(false);
  const [creating, setCreating] = useState(false);

  const [deletingDash, setDeletingDash] = useState<DashboardSummary | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [shareModalDash, setShareModalDash] = useState<DashboardSummary | null>(null);

  // Studio Editor state
  const [draft, setDraft] = useState<DashboardSummary | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [studioTab, setStudioTab] = useState<StudioTab>('chat');
  const [panelCollapsed, setPanelCollapsed] = useState(false);

  const [selectedProviderId, setSelectedProviderId] = useState<string>('');
  const [promptInput, setPromptInput] = useState('');
  const [chatImages, setChatImages] = useState<AiChatImageAttachment[]>([]);
  const [chatDragOver, setChatDragOver] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generatingSeconds, setGeneratingSeconds] = useState(0);
  const [generatingStage, setGeneratingStage] = useState('');
  const [loadingDashboard, setLoadingDashboard] = useState(false);

  // Brand URL extraction
  const [brandUrlInput, setBrandUrlInput] = useState('');
  const [extractingBrand, setExtractingBrand] = useState(false);
  const [brandContext, setBrandContext] = useState<
    (Partial<DashboardTheme> & {
      sourceUrl?: string;
      mode?: 'light' | 'dark';
      logoOriginalUrl?: string | null;
      headingFont?: string | null;
      bodyFont?: string | null;
    }) | null
  >(null);

  // BYO Chat (Copy Prompt / Paste HTML)
  const [byoGoal, setByoGoal] = useState('');
  const [byoIncludeCurrent, setByoIncludeCurrent] = useState(true);
  const [byoCopying, setByoCopying] = useState(false);
  const [byoCopied, setByoCopied] = useState(false);
  const [byoPastedHtml, setByoPastedHtml] = useState('');

  // Code Editor state
  const [codeDraft, setCodeDraft] = useState('');

  // Live Preview Controls
  const [datePreset, setDatePreset] = useState<string>('last_30d');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [filterVersion, setFilterVersion] = useState(0);
  const [frameLoading, setFrameLoading] = useState(false);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);

  const [showAccountPicker, setShowAccountPicker] = useState(false);
  const [accountSearch, setAccountSearch] = useState('');
  const [showPdfMenu, setShowPdfMenu] = useState(false);
  const [presentMode, setPresentMode] = useState(false);

  useEffect(() => {
    if (!presentMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPresentMode(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [presentMode]);

  const frameRef = useRef<AiDashboardFrameHandle | null>(null);
  const activeJobIdRef = useRef<string | null>(null);
  const cancelRequestedRef = useRef(false);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const launchAccountPickerRef = useRef<HTMLDivElement | null>(null);
  const accountPickerRef = useRef<HTMLDivElement | null>(null);
  const pdfMenuRef = useRef<HTMLDivElement | null>(null);

  const loadAll = useCallback(async () => {
    setLoadingList(true);
    try {
      const [dashRes, llmRes] = await Promise.all([
        api.listDashboards('ai_html'),
        api.listLlmProviders(),
      ]);
      setDashboards(dashRes.dashboards);
      setAvailableAccounts(dashRes.availableAccounts || []);
      setProviders(llmRes.providers);
      setSelectedProviderId((prev) => {
        if (prev === BYO_CHAT_SENTINEL) return prev;
        if (prev && llmRes.providers.some((p) => p.id === prev)) return prev;
        return llmRes.providers.find((p) => p.isDefault)?.id || llmRes.providers[0]?.id || BYO_CHAT_SENTINEL;
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load AI dashboards', 'error');
    } finally {
      setLoadingList(false);
    }
  }, [onToast]);

  const reloadProviders = useCallback(async () => {
    try {
      const llmRes = await api.listLlmProviders();
      setProviders(llmRes.providers);
      setSelectedProviderId((prev) => {
        if (prev && prev !== BYO_CHAT_SENTINEL && llmRes.providers.some((p) => p.id === prev)) return prev;
        if (llmRes.providers.length > 0 && prev === BYO_CHAT_SENTINEL) {
          // If user just added a new key while on BYO, auto-select the newly added/default model
          return llmRes.providers.find((p) => p.isDefault)?.id || llmRes.providers[0].id;
        }
        return llmRes.providers.find((p) => p.isDefault)?.id || llmRes.providers[0]?.id || BYO_CHAT_SENTINEL;
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load LLM providers', 'error');
    }
  }, [onToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!showLaunchAccountPicker && !showAccountPicker && !showPdfMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        showLaunchAccountPicker &&
        launchAccountPickerRef.current &&
        target &&
        !launchAccountPickerRef.current.contains(target)
      ) {
        setShowLaunchAccountPicker(false);
      }
      if (showAccountPicker && accountPickerRef.current && target && !accountPickerRef.current.contains(target)) {
        setShowAccountPicker(false);
      }
      if (showPdfMenu && pdfMenuRef.current && target && !pdfMenuRef.current.contains(target)) {
        setShowPdfMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowLaunchAccountPicker(false);
        setShowAccountPicker(false);
        setShowPdfMenu(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showLaunchAccountPicker, showAccountPicker, showPdfMenu]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [draft?.chatHistory.length, generating]);

  const availableClients = useMemo(() => {
    const set = new Set<string>();
    for (const c of connections) {
      if (c.clientName && c.clientName.trim()) set.add(c.clientName.trim());
    }
    for (const a of availableAccounts) {
      if (a.clientName && a.clientName.trim()) set.add(a.clientName.trim());
    }
    return Array.from(set).sort();
  }, [connections, availableAccounts]);

  const mergedAccounts = useMemo(() => {
    const map = new Map<string, AvailableAccount>();
    for (const a of availableAccounts) {
      const key = `${a.source}:${a.accountName || a.accountId}`.toLowerCase();
      if (!map.has(key)) map.set(key, a);
    }
    for (const c of connections) {
      const name = c.accountName || c.name;
      if (!name) continue;
      const key = `${c.connectorId}:${name}`.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          source: c.connectorId,
          accountId: c.accountId || c.id,
          accountName: name,
          clientName: c.clientName || null,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.accountName.localeCompare(b.accountName));
  }, [availableAccounts, connections]);

  useEffect(() => {
    if (!generating) {
      setGeneratingSeconds(0);
      return;
    }
    setGeneratingSeconds(0);
    const id = window.setInterval(() => setGeneratingSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [generating]);

  const addImageFiles = async (
    files: FileList | File[] | null | undefined,
    target: 'chat' | 'launch'
  ) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    const current = target === 'chat' ? chatImages : launchImages;
    const remaining = MAX_CHAT_IMAGES - current.length;
    if (remaining <= 0) {
      onToast(`You can attach up to ${MAX_CHAT_IMAGES} images per message.`, 'error');
      return;
    }

    const added: AiChatImageAttachment[] = [];
    for (const file of list.slice(0, remaining)) {
      try {
        const attachment = await readChatImageFile(file);
        added.push(attachment);
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Could not attach image', 'error');
      }
    }
    if (list.length > remaining) {
      onToast(`Attached ${remaining} image${remaining === 1 ? '' : 's'} (max ${MAX_CHAT_IMAGES} per message).`, 'error');
    }
    if (added.length > 0) {
      if (target === 'chat') {
        setChatImages((prev) => [...prev, ...added].slice(0, MAX_CHAT_IMAGES));
      } else {
        setLaunchImages((prev) => [...prev, ...added].slice(0, MAX_CHAT_IMAGES));
      }
    }
  };

  const handleImagePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>, target: 'chat' | 'launch') => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) imageFiles.push(f);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      void addImageFiles(imageFiles, target);
    }
  };

  const handleImageDrop = (e: React.DragEvent<HTMLDivElement>, target: 'chat' | 'launch') => {
    e.preventDefault();
    if (target === 'chat') setChatDragOver(false);
    else setLaunchDragOver(false);
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      void addImageFiles(e.dataTransfer.files, target);
    }
  };

  const openDashboard = (d: DashboardSummary, alreadyHydrated = false) => {
    setActiveId(d.id);
    setDraft(d);
    setCodeDraft(d.htmlCode || '');
    setDatePreset(d.defaultDatePreset || 'last_30d');
    setCustomFrom('');
    setCustomTo('');
    setDirty(false);
    setRuntimeError(null);
    setBrandContext(null);
    setBrandUrlInput('');
    setChatImages([]);
    setStudioTab(selectedProviderId === BYO_CHAT_SENTINEL ? 'byo' : 'chat');
    setFilterVersion((v) => v + 1);

    const needsHydration = !alreadyHydrated && !d.htmlCode;
    if (!alreadyHydrated) {
      if (needsHydration) setLoadingDashboard(true);
      void api
        .getDashboard(d.id)
        .then((res) => {
          setDraft((curr) => (curr && curr.id === res.dashboard.id ? res.dashboard : curr));
          setCodeDraft(res.dashboard.htmlCode || '');
          setFilterVersion((v) => v + 1);
        })
        .catch((err) => {
          onToast(err instanceof Error ? err.message : 'Failed to load full dashboard', 'error');
        })
        .finally(() => {
          setLoadingDashboard(false);
        });
    }
  };

  const handleCreate = async (e?: React.FormEvent, presetTitle?: string, presetPrompt?: string) => {
    if (e) e.preventDefault();
    const effectivePrompt = (presetPrompt !== undefined ? presetPrompt : launchPrompt).trim();
    const pendingImages = [...launchImages];
    const derivedTitle =
      newTitle.trim() ||
      presetTitle ||
      (newAccountScope.length === 1
        ? `${newAccountScope[0]} Performance Report`
        : newAccountScope.length === 2
        ? `${newAccountScope[0]} & ${newAccountScope[1]} Report`
        : newAccountScope.length > 2
        ? `${newAccountScope[0]} + ${newAccountScope.length - 1} Accounts Report`
        : 'AI Performance Report');

    setCreating(true);
    try {
      const res = await api.createDashboard({
        title: derivedTitle,
        renderMode: 'ai_html',
        accountScope: newAccountScope,
        layoutMode: newLayoutMode,
        defaultDatePreset: 'last_30d',
      });
      const created = res.dashboard;
      setDashboards((prev) => [created, ...prev]);
      setNewTitle('');
      setNewAccountScope([]);
      setLaunchAccountSearch('');
      setShowLaunchAccountPicker(false);
      setLaunchPrompt('');
      setLaunchImages([]);
      openDashboard(created, true);

      if (selectedProviderId === BYO_CHAT_SENTINEL) {
        if (effectivePrompt) setByoGoal(effectivePrompt);
        onToast('Report ready. Copy your prompt and paste the HTML reply from your chat app.', 'success');
      } else if ((effectivePrompt || pendingImages.length > 0) && providers.length > 0) {
        void handleGenerate(effectivePrompt, undefined, created, pendingImages);
      } else {
        onToast('Report created. Describe your design to generate live charts.', 'success');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create AI dashboard', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleCreateInstant = async (templateId: InstantAiTemplateId) => {
    const tpl = INSTANT_AI_TEMPLATES.find((t) => t.id === templateId) || INSTANT_AI_TEMPLATES[0];
    const derivedTitle =
      newTitle.trim() ||
      (newAccountScope.length === 1
        ? `${newAccountScope[0]} Performance Report`
        : newAccountScope.length === 2
        ? `${newAccountScope[0]} & ${newAccountScope[1]} Report`
        : newAccountScope.length > 2
        ? `${newAccountScope[0]} + ${newAccountScope.length - 1} Accounts Report`
        : tpl.name);

    const htmlCode = buildInstantAiReportHtml({
      templateId,
      title: derivedTitle,
      subtitle: newAccountScope.length > 0 ? newAccountScope.join(' · ') : tpl.badge,
    });

    setCreating(true);
    try {
      const res = await api.createDashboard({
        title: derivedTitle,
        renderMode: 'ai_html',
        accountScope: newAccountScope,
        layoutMode: newLayoutMode,
        defaultDatePreset: 'last_30d',
        htmlCode,
      });
      const created = res.dashboard;
      setDashboards((prev) => [created, ...prev]);
      setNewTitle('');
      setNewAccountScope([]);
      setLaunchAccountSearch('');
      setShowLaunchAccountPicker(false);
      openDashboard(created, true);
      onToast(`Instant "${tpl.name}" report live! Ask AI for any quick tweak.`, 'success');

      const extraGoal = launchPrompt.trim();
      const pendingImages = [...launchImages];
      setLaunchPrompt('');
      setLaunchImages([]);
      if ((extraGoal || pendingImages.length > 0) && selectedProviderId !== BYO_CHAT_SENTINEL && providers.length > 0) {
        void handleGenerate(extraGoal, undefined, created, pendingImages);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create instant report', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleApplyInstantTemplate = async (templateId: InstantAiTemplateId) => {
    if (!draft) return;
    const tpl = INSTANT_AI_TEMPLATES.find((t) => t.id === templateId) || INSTANT_AI_TEMPLATES[0];
    const htmlCode = buildInstantAiReportHtml({
      templateId,
      title: draft.title || tpl.name,
      subtitle: draft.accountScope.length > 0 ? draft.accountScope.join(' · ') : tpl.badge,
      brand: brandContext || draft.theme || undefined,
    });
    await handleApplyPastedHtml(htmlCode, `Instant Template: ${tpl.name}`);
  };

  const handleApplyBrandInstant = async () => {
    if (!draft || !brandContext || !draft.htmlCode.trim()) return;
    setSaving(true);
    try {
      const updatedHtml = applyBrandThemeInstant(draft.htmlCode, brandContext, draft.title);
      const nextTheme: Partial<DashboardTheme> = {
        ...draft.theme,
        ...(brandContext.pageBg ? { pageBg: brandContext.pageBg } : {}),
        ...(brandContext.cardBg ? { cardBg: brandContext.cardBg } : {}),
        ...(brandContext.textPrimary ? { textPrimary: brandContext.textPrimary } : {}),
        ...(brandContext.textMuted ? { textMuted: brandContext.textMuted } : {}),
        ...(brandContext.borderColor ? { borderColor: brandContext.borderColor } : {}),
        ...(brandContext.accentPrimary ? { accentPrimary: brandContext.accentPrimary } : {}),
        ...(brandContext.accentSecondary ? { accentSecondary: brandContext.accentSecondary } : {}),
        ...(brandContext.headerBg ? { headerBg: brandContext.headerBg } : {}),
        ...(brandContext.headerText ? { headerText: brandContext.headerText } : {}),
        ...(brandContext.googleFontsUrl ? { googleFontsUrl: brandContext.googleFontsUrl } : {}),
        ...(brandContext.logoUrl ? { logoUrl: brandContext.logoUrl } : {}),
      };
      const res = await api.updateDashboard(draft.id, {
        htmlCode: updatedHtml,
        theme: nextTheme as Record<string, unknown>,
      });
      setDraft(res.dashboard);
      setCodeDraft(res.dashboard.htmlCode || '');
      setDashboards((prev) => prev.map((d) => (d.id === res.dashboard.id ? res.dashboard : d)));
      setDirty(false);
      setRuntimeError(null);
      onToast('Brand colors & logo applied instantly (0s).', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to apply brand theme', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleClone = async (d: DashboardSummary) => {
    try {
      const res = await api.cloneDashboard(d.id, {});
      setDashboards((prev) => [res.dashboard, ...prev]);
      onToast(`Cloned "${d.title}".`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to clone dashboard', 'error');
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deletingDash) return;
    setDeletingBusy(true);
    try {
      await api.deleteDashboard(deletingDash.id);
      setDashboards((prev) => prev.filter((item) => item.id !== deletingDash.id));
      if (activeId === deletingDash.id) {
        setActiveId(null);
        setDraft(null);
      }
      onToast('AI dashboard deleted.', 'success');
      setDeletingDash(null);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete dashboard', 'error');
    } finally {
      setDeletingBusy(false);
    }
  };

  const handleSaveMeta = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const res = await api.updateDashboard(draft.id, {
        title: draft.title.trim() || 'Untitled AI Dashboard',
        clientScope: draft.clientScope,
        accountScope: draft.accountScope,
        defaultDatePreset: draft.defaultDatePreset,
        layoutMode: draft.layoutMode,
        htmlCode: draft.htmlCode,
      });
      setDraft(res.dashboard);
      setCodeDraft(res.dashboard.htmlCode || '');
      setDashboards((prev) => prev.map((d) => (d.id === res.dashboard.id ? res.dashboard : d)));
      setDirty(false);
      onToast('Dashboard saved.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save dashboard', 'error');
    } finally {
      setSaving(false);
    }
  };

  const applyExtractedBrand = async (res: Awaited<ReturnType<typeof api.extractDashboardTheme>>) => {
    const nextBrand = {
      ...res.theme,
      brandName: res.meta.brandName || res.theme.brandName,
      logoUrl: res.theme.logoUrl || res.meta.logoUrl || undefined,
      logoOriginalUrl: res.meta.logoOriginalUrl,
      headingFont: res.meta.headingFont,
      bodyFont: res.meta.bodyFont,
      googleFontsUrl: res.meta.googleFontsUrl || undefined,
      headerBg: res.meta.headerBg || undefined,
      headerText: res.meta.headerText || undefined,
      mode: res.meta.mode,
      sourceUrl: res.meta.url,
    };
    setBrandContext(nextBrand);
    if (draft) {
      try {
        const updated = await api.updateDashboard(draft.id, {
          theme: {
            ...res.theme,
            logoUrl: res.theme.logoUrl || res.meta.logoUrl || draft.theme?.logoUrl,
          },
        });
        setDraft(updated.dashboard);
        setDashboards((prev) => prev.map((d) => (d.id === updated.dashboard.id ? updated.dashboard : d)));
      } catch {
        // Non-fatal if theme save fails; brandContext is still ready for generation
      }
    }
    onToast(
      `Matched ${res.meta.brandName || res.meta.url}${res.meta.logoUrl ? ' (logo & theme ready)' : ' (theme ready)'}!`,
      'success'
    );
  };

  const handleExtractBrand = async () => {
    if (!brandUrlInput.trim()) return;
    setExtractingBrand(true);
    try {
      const res = await api.extractDashboardTheme(brandUrlInput.trim());
      await applyExtractedBrand(res);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to extract website theme', 'error');
    } finally {
      setExtractingBrand(false);
    }
  };

  const handleExtractBrandFromImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 500_000) {
      onToast('Please choose a logo or profile picture under 500 KB (PNG, JPG, or SVG).', 'error');
      return;
    }
    setExtractingBrand(true);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        if (typeof reader.result !== 'string') return;
        const label = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
        const res = await api.extractDashboardThemeFromImage(reader.result, label);
        await applyExtractedBrand(res);
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Could not extract colors from that image', 'error');
      } finally {
        setExtractingBrand(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleGenerate = async (
    overridePrompt?: string,
    errorToFix?: string,
    targetDashboard?: DashboardSummary,
    overrideImages?: AiChatImageAttachment[]
  ) => {
    const activeDash = targetDashboard || draft;
    if (!activeDash) return;
    const text = (overridePrompt !== undefined ? overridePrompt : promptInput).trim();
    const attached = overrideImages !== undefined ? overrideImages : chatImages;
    if (!text && attached.length === 0) return;

    if (providers.length === 0) {
      setShowLlmModal(true);
      onToast('Add an encrypted LLM API key first, or use the BYO Chat tab.', 'error');
      return;
    }

    const effectiveProviderId =
      selectedProviderId && selectedProviderId !== BYO_CHAT_SENTINEL ? selectedProviderId : undefined;

    cancelRequestedRef.current = false;
    activeJobIdRef.current = null;
    setGenerating(true);
    setGeneratingStage(activeDash.htmlCode?.trim() ? 'Preparing fast surgical edit…' : 'Starting AI generation…');
    try {
      // Save any pending scope/title changes first so prompt context matches
      if (dirty && !targetDashboard) {
        await api.updateDashboard(activeDash.id, {
          title: activeDash.title.trim() || 'Untitled AI Dashboard',
          clientScope: activeDash.clientScope,
          accountScope: activeDash.accountScope,
          defaultDatePreset: activeDash.defaultDatePreset,
          layoutMode: activeDash.layoutMode,
        });
      }

      const startRes = await api.generateAiDashboard(activeDash.id, {
        prompt: text,
        providerId: effectiveProviderId,
        currentHtml: activeDash.htmlCode || undefined,
        brandTheme: brandContext ? (brandContext as Record<string, unknown>) : undefined,
        runtimeError: errorToFix,
        images: attached.length > 0 ? attached : undefined,
        async: true,
      });

      let finalDashboard = startRes.dashboard;
      let finalMode = startRes.mode;
      let finalPatchCount = startRes.patchCount ?? 0;
      let finalDurationMs = startRes.durationMs;

      if (startRes.jobId && !finalDashboard) {
        activeJobIdRef.current = startRes.jobId;
        if (startRes.stage) setGeneratingStage(startRes.stage);
        let transientErrors = 0;
        const deadline = Date.now() + 300_000; // 5 min ceiling
        while (Date.now() < deadline) {
          if (cancelRequestedRef.current) {
            throw new Error('Generation cancelled.');
          }
          await new Promise((r) => setTimeout(r, 800));
          if (cancelRequestedRef.current) {
            throw new Error('Generation cancelled.');
          }
          try {
            const poll = await api.getAiGenerationJob(startRes.jobId);
            transientErrors = 0;
            if (poll.stage) setGeneratingStage(poll.stage);
            if (poll.status === 'done' && poll.dashboard) {
              finalDashboard = poll.dashboard;
              finalMode = poll.mode;
              finalPatchCount = poll.patchCount ?? 0;
              finalDurationMs = poll.durationMs;
              break;
            }
            if (poll.status === 'error') {
              throw new Error(poll.error || 'Generation failed');
            }
          } catch (pollErr) {
            if (cancelRequestedRef.current) {
              throw new Error('Generation cancelled.');
            }
            const msg = pollErr instanceof Error ? pollErr.message : String(pollErr);
            // Retry briefly on transient network/502 hiccups, but fail immediately on job error or 404
            if (/HTTP 502|HTTP 503|HTTP 504|Failed to fetch|NetworkError/i.test(msg) && transientErrors < 4) {
              transientErrors += 1;
              continue;
            }
            throw pollErr;
          }
        }
        if (!finalDashboard) {
          throw new Error('AI generation timed out after 5 minutes. Please try a faster model or simpler edit.');
        }
      }

      if (!finalDashboard) {
        throw new Error('Generation completed without a dashboard payload.');
      }

      setDraft(finalDashboard);
      setCodeDraft(finalDashboard.htmlCode || '');
      setDashboards((prev) => prev.map((d) => (d.id === finalDashboard!.id ? finalDashboard! : d)));
      setDirty(false);
      setRuntimeError(null);
      if (overridePrompt === undefined) setPromptInput('');
      if (overrideImages === undefined) setChatImages([]);
      const secs = finalDurationMs ? ` in ${(finalDurationMs / 1000).toFixed(1)}s` : '';
      if (finalMode === 'patch' && finalPatchCount > 0) {
        onToast(
          `Applied ${finalPatchCount} targeted edit${finalPatchCount === 1 ? '' : 's'}${secs}.`,
          'success'
        );
      } else {
        onToast(`Live dashboard updated${secs}!`, 'success');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Generation failed';
      onToast(msg, msg === 'Generation cancelled.' ? 'success' : 'error');
    } finally {
      activeJobIdRef.current = null;
      cancelRequestedRef.current = false;
      setGenerating(false);
      setGeneratingStage('');
    }
  };

  const handleCancelGeneration = () => {
    cancelRequestedRef.current = true;
    const jobId = activeJobIdRef.current;
    if (jobId) {
      void api.cancelAiGenerationJob(jobId).catch(() => {});
    }
  };

  const handleCopyPromptPack = async () => {
    if (!draft) return;
    setByoCopying(true);
    try {
      const res = await api.getAiPromptPack({
        dashboardId: draft.id,
        prompt: byoGoal.trim() || undefined,
        includeCurrentHtml: byoIncludeCurrent && Boolean(draft.htmlCode.trim()),
        brandTheme: brandContext ? (brandContext as Record<string, unknown>) : undefined,
      });
      await navigator.clipboard.writeText(res.prompt);
      setByoCopied(true);
      onToast('Prompt copied! Paste it into your external AI chat.', 'success');
      setTimeout(() => setByoCopied(false), 3000);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to build prompt', 'error');
    } finally {
      setByoCopying(false);
    }
  };

  const handleApplyPastedHtml = async (rawHtml: string, sourceLabel: string) => {
    if (!draft) return;
    const cleaned = extractPastedHtml(rawHtml);
    if (!cleaned || cleaned.length < 20) {
      onToast('Paste the full HTML output from your AI assistant first.', 'error');
      return;
    }
    setSaving(true);
    try {
      const newVersion: AiDashboardVersion = {
        id: `ver_${Date.now().toString(36)}`,
        prompt: sourceLabel,
        summary: `Applied ${sourceLabel}`,
        htmlCode: cleaned,
        model: sourceLabel,
        createdAt: new Date().toISOString(),
      };
      const nextVersions = [newVersion, ...(draft.versions || [])].slice(0, 20);
      const res = await api.updateDashboard(draft.id, {
        renderMode: 'ai_html',
        htmlCode: cleaned,
        versions: nextVersions,
      });
      setDraft(res.dashboard);
      setCodeDraft(res.dashboard.htmlCode || '');
      setDashboards((prev) => prev.map((d) => (d.id === res.dashboard.id ? res.dashboard : d)));
      setByoPastedHtml('');
      setDirty(false);
      setRuntimeError(null);
      onToast('Live dashboard updated & saved!', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save HTML', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreVersion = async (ver: AiDashboardVersion) => {
    if (!draft) return;
    setSaving(true);
    try {
      const res = await api.updateDashboard(draft.id, {
        htmlCode: ver.htmlCode,
      });
      setDraft(res.dashboard);
      setCodeDraft(res.dashboard.htmlCode || '');
      setDashboards((prev) => prev.map((d) => (d.id === res.dashboard.id ? res.dashboard : d)));
      setDirty(false);
      setRuntimeError(null);
      onToast(`Restored version from ${formatRelativeTime(ver.createdAt)}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to restore version', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSdkQuery = useCallback(
    async (req: AiSdkQueryRequest) => {
      if (!draft) throw new Error('No active dashboard');
      const hasInReportDates = Boolean(req.dateFrom || req.dateTo || req.datePreset);
      const res = await api.sdkQueryDashboard(draft.id, {
        ...req,
        datePreset: hasInReportDates
          ? req.datePreset
          : datePreset === 'custom'
          ? 'last_30d'
          : datePreset,
        dateFrom: hasInReportDates
          ? req.dateFrom
          : datePreset === 'custom' && customFrom
          ? customFrom
          : undefined,
        dateTo: hasInReportDates
          ? req.dateTo
          : datePreset === 'custom' && customTo
          ? customTo
          : undefined,
        accountFilter: draft.accountScope,
        clientFilter: draft.clientScope,
      });
      return res.data;
    },
    [draft, datePreset, customFrom, customTo]
  );

  // Trigger live iframe refresh when filters change
  const bumpFilters = () => setFilterVersion((v) => v + 1);

  const selectedProvider =
    selectedProviderId === BYO_CHAT_SENTINEL
      ? null
      : providers.find((p) => p.id === selectedProviderId) || providers[0] || null;

  const activeModelSummary =
    selectedProviderId === BYO_CHAT_SENTINEL
      ? 'External Chat (No API Key)'
      : selectedProvider
      ? `${selectedProvider.label} · ${selectedProvider.model}`
      : 'Choose Model';

  // ---------------------------------------------------------------------------
  // LIST / GALLERY VIEW (Unified High-End SaaS Launchpad + Saved Reports)
  // ---------------------------------------------------------------------------
  if (!activeId || !draft) {
    return (
      <div className="page-stack">
        {/* Single Unified Launch Surface: Choose Model -> Configure -> Build Report */}
        <section className="ai-launchpad">
          <div className="ai-launchpad-top">
            <div>
              <span className="eyebrow">AI Report Builder</span>
              <h2 className="ai-launchpad-heading">What report would you like to build?</h2>
            </div>
          </div>

          {/* Step 1: Choose Model / Subscription */}
          <div className="ai-launchpad-section">
            <div className="ai-launchpad-label">
              <span>1. Choose your model</span>
              {providers.length > 0 ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ padding: '2px 8px', fontSize: 12, textTransform: 'none', letterSpacing: 0 }}
                  onClick={() => setShowLlmModal(true)}
                >
                  <KeyRound size={12} /> Manage models
                </button>
              ) : (
                <span className="ai-launchpad-hint">Connect ChatGPT via OAuth, an encrypted API key, or use your own external chat tab</span>
              )}
            </div>
            <div className="ai-model-selector-grid">
              {providers.map((p) => {
                const isSelected = selectedProviderId === p.id;
                const meta = LLM_PROVIDER_MAP[p.provider];
                const sourceCaption =
                  p.authMode === 'oauth_chatgpt'
                    ? 'ChatGPT Plan (OAuth)'
                    : p.authMode === 'oauth_openrouter'
                    ? 'OpenRouter (OAuth)'
                    : meta?.name || p.provider;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`ai-model-tile ${isSelected ? 'selected' : ''}`}
                    onClick={() => setSelectedProviderId(p.id)}
                  >
                    <div className="ai-model-tile-head">
                      <span className="ai-model-tile-name">{p.label}</span>
                      {isSelected && (
                        <span className="ai-model-tile-check">
                          <Check size={11} />
                        </span>
                      )}
                    </div>
                    <div className="ai-model-tile-meta">
                      <code className="mono">{p.model}</code>
                      <span>{sourceCaption}</span>
                    </div>
                  </button>
                );
              })}

              <button
                type="button"
                className={`ai-model-tile ${selectedProviderId === BYO_CHAT_SENTINEL ? 'selected' : ''}`}
                onClick={() => setSelectedProviderId(BYO_CHAT_SENTINEL)}
              >
                <div className="ai-model-tile-head">
                  <span className="ai-model-tile-name">External Chat</span>
                  {selectedProviderId === BYO_CHAT_SENTINEL && (
                    <span className="ai-model-tile-check">
                      <Check size={11} />
                    </span>
                  )}
                </div>
                <div className="ai-model-tile-meta">
                  <span>Use any external AI chat tab</span>
                  <span>No API key</span>
                </div>
              </button>

              <button
                type="button"
                className="ai-model-tile ai-model-tile-add"
                onClick={() => setShowLlmModal(true)}
              >
                <div className="ai-model-tile-head">
                  <span className="ai-model-tile-name">
                    <Plus size={13} /> Connect Model
                  </span>
                </div>
                <div className="ai-model-tile-meta">
                  <span>ChatGPT OAuth, OpenRouter, or API key</span>
                </div>
              </button>
            </div>
          </div>

          {/* Step 2: Prompt + Report Setup */}
          <form onSubmit={(e) => void handleCreate(e)} className="ai-launchpad-composer">
            <div className="ai-launchpad-controls">
              <input
                className="input ai-launchpad-input"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Report title (optional, e.g. Q4 Paid Media Executive Deck)"
                aria-label="Report title"
              />

              <div className="ai-launchpad-account-picker" ref={launchAccountPickerRef}>
                <button
                  type="button"
                  className={`input ai-launchpad-account-btn ${newAccountScope.length > 0 ? 'has-selection' : ''}`}
                  onClick={() => setShowLaunchAccountPicker((v) => !v)}
                  aria-label="Account scope"
                  aria-expanded={showLaunchAccountPicker}
                  title={newAccountScope.length > 0 ? newAccountScope.join(', ') : 'All connected accounts'}
                >
                  <span className="ai-launchpad-account-label">
                    {newAccountScope.length === 0
                      ? 'All connected accounts'
                      : newAccountScope.length === 1
                      ? newAccountScope[0]
                      : `${newAccountScope.length} accounts selected`}
                  </span>
                  <ChevronDown size={14} style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />
                </button>

                {showLaunchAccountPicker && (() => {
                  const q = launchAccountSearch.trim().toLowerCase();
                  const visibleLaunchAccounts = mergedAccounts.filter((acc) => {
                    if (!q) return true;
                    const plat = (CONNECTOR_DEFINITIONS[acc.source]?.name || acc.source).toLowerCase();
                    return (
                      acc.accountName.toLowerCase().includes(q) ||
                      acc.source.toLowerCase().includes(q) ||
                      plat.includes(q) ||
                      (acc.clientName || '').toLowerCase().includes(q)
                    );
                  });

                  return (
                    <div className="ai-popover-menu" style={{ width: '100%', minWidth: 300, left: 0 }}>
                      <div style={{ padding: '6px 6px 8px' }}>
                        <input
                          className="input"
                          style={{ padding: '6px 9px', fontSize: 12.5 }}
                          placeholder="Search accounts or platforms..."
                          value={launchAccountSearch}
                          onChange={(e) => setLaunchAccountSearch(e.target.value)}
                          autoFocus
                        />
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                          padding: '0 6px 6px',
                          borderBottom: '1px solid var(--border-subtle)',
                          marginBottom: 4,
                        }}
                      >
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ fontSize: 11.5, padding: '4px 7px' }}
                          onClick={() => setNewAccountScope([])}
                        >
                          {newAccountScope.length === 0 && <Check size={12} />}
                          All accounts
                        </button>
                        <div style={{ display: 'flex', gap: 4 }}>
                          {q && visibleLaunchAccounts.length > 0 && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ fontSize: 11.5, padding: '4px 7px', color: 'var(--coral-dark)' }}
                              onClick={() => {
                                const merged = Array.from(
                                  new Set([...newAccountScope, ...visibleLaunchAccounts.map((a) => a.accountName)])
                                );
                                setNewAccountScope(merged);
                              }}
                            >
                              Select {visibleLaunchAccounts.length} matching
                            </button>
                          )}
                          {newAccountScope.length > 0 && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ fontSize: 11.5, padding: '4px 7px' }}
                              onClick={() => setNewAccountScope([])}
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      </div>
                      <div style={{ maxHeight: 240, overflowY: 'auto', padding: '0 4px 4px' }}>
                        {visibleLaunchAccounts.length === 0 ? (
                          <div style={{ padding: '12px 8px', fontSize: 12, color: 'var(--ink-muted)', textAlign: 'center' }}>
                            No matching accounts
                          </div>
                        ) : (
                          visibleLaunchAccounts.map((acc) => {
                            const active = newAccountScope.includes(acc.accountName);
                            const shortPlatform = CONNECTOR_DEFINITIONS[acc.source]?.shortName || acc.source;
                            return (
                              <label
                                key={`${acc.source}-${acc.accountName}`}
                                className={`ai-account-option ${active ? 'active' : ''}`}
                              >
                                <input
                                  type="checkbox"
                                  checked={active}
                                  onChange={() => setNewAccountScope((prev) => toggleInList(prev, acc.accountName))}
                                />
                                <span
                                  style={{
                                    flex: 1,
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {acc.accountName}
                                </span>
                                <span className="ai-account-source-tag">{shortPlatform}</span>
                              </label>
                            );
                          })
                        )}
                      </div>
                    </div>
                  );
                })()}
              </div>

              <select
                className="input ai-launchpad-select"
                value={newLayoutMode}
                onChange={(e) => setNewLayoutMode(e.target.value as DashboardLayoutMode)}
                aria-label="Report format"
              >
                <option value="landscape_16_9">16:9 Landscape Deck</option>
                <option value="portrait_letter">Portrait Letter PDF</option>
              </select>
            </div>

            {newAccountScope.length > 0 && (
              <div className="ai-launchpad-account-chips">
                {newAccountScope.map((accName) => (
                  <span key={accName} className="ai-launchpad-account-chip">
                    <span>{accName}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${accName}`}
                      onClick={() => setNewAccountScope((prev) => prev.filter((a) => a !== accName))}
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
                {newAccountScope.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ fontSize: 11.5, padding: '2px 7px' }}
                    onClick={() => setNewAccountScope([])}
                  >
                    Clear all
                  </button>
                )}
              </div>
            )}

            <div style={{ marginTop: 12 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 8,
                  fontSize: 11.5,
                  fontWeight: 700,
                  color: 'var(--ink-secondary)',
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Zap size={13} style={{ color: 'var(--coral-dark)' }} />
                  Instant Live Templates — Launch in &lt;1 second, then customize with fast AI edits
                </span>
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                  gap: 10,
                  marginBottom: 14,
                }}
              >
                {INSTANT_AI_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    disabled={creating}
                    onClick={() => void handleCreateInstant(tpl.id)}
                    style={{
                      textAlign: 'left',
                      padding: '12px 13px',
                      borderRadius: 11,
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-surface)',
                      cursor: creating ? 'wait' : 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      transition: 'border-color 0.15s, transform 0.12s',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <strong style={{ fontSize: 13, color: 'var(--ink-primary)' }}>{tpl.name}</strong>
                      <span style={{ display: 'inline-flex', gap: 3 }}>
                        {tpl.swatches.map((hex, i) => (
                          <span
                            key={i}
                            style={{
                              width: 9,
                              height: 9,
                              borderRadius: 99,
                              background: hex,
                              border: '1px solid rgba(0,0,0,0.16)',
                            }}
                          />
                        ))}
                      </span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--ink-muted)', lineHeight: 1.4 }}>{tpl.description}</div>
                    <div
                      style={{
                        marginTop: 'auto',
                        paddingTop: 2,
                        fontSize: 11,
                        fontWeight: 700,
                        color: 'var(--coral-dark)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      <Zap size={11} /> Launch Instant · {tpl.badge}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div
              className={`ai-launchpad-promptbox${launchDragOver ? ' drag-over' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                if (!launchDragOver) setLaunchDragOver(true);
              }}
              onDragLeave={(e) => {
                if (e.currentTarget === e.target) setLaunchDragOver(false);
              }}
              onDrop={(e) => handleImageDrop(e, 'launch')}
            >
              {launchImages.length > 0 && (
                <div className="ai-chat-attachments" style={{ padding: '10px 14px 0', marginBottom: 2 }}>
                  {launchImages.map((img, idx) => (
                    <div key={`${img.name || 'img'}-${idx}`} className="ai-chat-attachment-thumb" title={img.name || `Image ${idx + 1}`}>
                      <img src={img.dataUrl} alt={img.name || `Attached image ${idx + 1}`} />
                      <button
                        type="button"
                        className="ai-chat-attachment-remove"
                        aria-label="Remove attached image"
                        onClick={() => setLaunchImages((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <X size={11} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <textarea
                className="ai-launchpad-textarea"
                rows={3}
                value={launchPrompt}
                onChange={(e) => setLaunchPrompt(e.target.value)}
                onPaste={(e) => handleImagePaste(e, 'launch')}
                placeholder="Describe the design, layout, metrics, and storytelling you want, or paste/drop mockup screenshots & logos..."
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    void handleCreate();
                  }
                }}
              />

              <div className="ai-launchpad-promptbar">
                <div className="ai-launchpad-starters">
                  {STARTER_PROMPTS.map((sp) => (
                    <button
                      key={sp.title}
                      type="button"
                      className="ai-launchpad-starter-pill"
                      onClick={() => {
                        setLaunchPrompt(sp.prompt);
                        if (!newTitle.trim()) setNewTitle(sp.title);
                      }}
                    >
                      <Sparkles size={11} />
                      {sp.title}
                    </button>
                  ))}
                </div>

                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  <label
                    className={`ai-chat-attach-btn${creating || launchImages.length >= MAX_CHAT_IMAGES ? ' disabled' : ''}`}
                    title="Attach reference screenshots or logos (PNG, JPG, WebP, GIF, up to 4)"
                  >
                    <ImagePlus size={13} />
                    <span>{launchImages.length > 0 ? `Images (${launchImages.length}/${MAX_CHAT_IMAGES})` : 'Add Image'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      multiple
                      disabled={creating || launchImages.length >= MAX_CHAT_IMAGES}
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        void addImageFiles(e.target.files, 'launch');
                        e.target.value = '';
                      }}
                    />
                  </label>

                  <button type="submit" className="btn btn-primary ai-launchpad-cta" disabled={creating}>
                    <Wand2 size={14} />
                    {creating
                      ? 'Building...'
                      : launchPrompt.trim() || launchImages.length > 0
                      ? 'Build Report'
                      : 'Open Blank Studio'}
                  </button>
                </div>
              </div>
            </div>

            <div className="ai-launchpad-foot">
              <span>
                Selected: <strong>{activeModelSummary}</strong>
              </span>
              <span>Powered by live synced UNO Data</span>
            </div>
          </form>
        </section>

        {/* Saved Reports Grid (shown only when reports exist) */}
        {loadingList ? (
          <div style={{ padding: 28, textAlign: 'center', color: 'var(--ink-muted)', fontSize: 13 }}>
            Loading saved reports...
          </div>
        ) : dashboards.length > 0 ? (
          <section className="ai-saved-section">
            <div className="ai-saved-header">
              <h3>Saved AI Reports</h3>
              <span>{dashboards.length}</span>
            </div>
            <div className="dash-card-grid">
              {dashboards.map((d) => {
                const scopeText = formatScopeLabel(d.clientScope, d.accountScope);
                return (
                  <div key={d.id} className="dash-card">
                    <div className="dash-card-top" style={{ cursor: 'pointer' }} onClick={() => openDashboard(d)}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span
                          className="pill"
                          style={{
                            fontSize: 11,
                            background: 'var(--blush)',
                            color: 'var(--coral-dark)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                          }}
                        >
                          <Sparkles size={11} /> AI Report
                        </span>
                        <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                          {(d.versionCount ?? d.versions.length) > 0
                            ? `${d.versionCount ?? d.versions.length} version${(d.versionCount ?? d.versions.length) === 1 ? '' : 's'}`
                            : 'Draft'}
                        </span>
                      </div>
                      <h3 style={{ margin: '10px 0 4px', fontSize: 16 }}>{d.title}</h3>
                      <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-muted)' }}>
                        {scopeText ? scopeText : 'All connected accounts'} ·{' '}
                        {d.layoutMode === 'portrait_letter' ? 'Portrait PDF' : '16:9 Deck'}
                      </p>
                      <div style={{ marginTop: 10, fontSize: 11.5, color: 'var(--ink-muted)', display: 'flex', gap: 12 }}>
                        <span>{d.shareCount} invited</span>
                        <span>{d.totalViews} views</span>
                        <span>Updated {formatRelativeTime(d.updatedAt)}</span>
                      </div>
                    </div>
                    <div className="dash-card-actions">
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => openDashboard(d)}>
                        <Wand2 size={13} /> Open Studio
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShareModalDash(d)}>
                        <Share2 size={13} /> Share
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => handleClone(d)} title="Clone">
                        <Copy size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setDeletingDash(d)}
                        title="Delete"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        <LlmSettingsModal
          open={showLlmModal}
          providers={providers}
          onClose={() => setShowLlmModal(false)}
          onChanged={reloadProviders}
          onToast={onToast}
        />

        {shareModalDash && (
          <ShareDashboardModal
            dashboard={shareModalDash}
            availableClients={availableClients}
            onDashboardUpdated={(updated) => {
              setDashboards((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
              setShareModalDash(updated);
            }}
            onClose={() => setShareModalDash(null)}
            onToast={onToast}
          />
        )}

        {deletingDash && (
          <ConfirmModal
            title="Delete AI Dashboard"
            description={`Delete "${deletingDash.title}" and revoke all its share links? This cannot be undone.`}
            confirmLabel="Delete Dashboard"
            busy={deletingBusy}
            onConfirm={handleDeleteConfirm}
            onCancel={() => setDeletingDash(null)}
          />
        )}
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // SPLIT-PANE AI STUDIO EDITOR VIEW
  // ---------------------------------------------------------------------------
  const accountSearchLower = accountSearch.trim().toLowerCase();
  const filteredAccounts = mergedAccounts.filter((a) => {
    if (!accountSearchLower) return true;
    const plat = (CONNECTOR_DEFINITIONS[a.source]?.name || a.source).toLowerCase();
    return (
      a.accountName.toLowerCase().includes(accountSearchLower) ||
      a.source.toLowerCase().includes(accountSearchLower) ||
      plat.includes(accountSearchLower) ||
      (a.clientName || '').toLowerCase().includes(accountSearchLower)
    );
  });

  return (
    <div className={`ai-studio-root${presentMode ? ' present-mode' : ''}`}>
      {/* Top Toolbar */}
      <div className="ai-studio-toolbar">
        <div className="ai-studio-toolbar-left">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setActiveId(null);
              setDraft(null);
              void loadAll();
            }}
          >
            <ArrowLeft size={14} /> Back
          </button>

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setPanelCollapsed((c) => !c)}
            title={panelCollapsed ? 'Show AI Studio sidebar' : 'Expand canvas full-width'}
          >
            {panelCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
          </button>

          <input
            className="ai-studio-title-input"
            value={draft.title}
            onChange={(e) => {
              setDraft({ ...draft, title: e.target.value });
              setDirty(true);
            }}
            aria-label="Dashboard title"
          />
        </div>

        <div className="ai-studio-toolbar-right">
          {/* Account Scope Picker */}
          <div style={{ position: 'relative' }} ref={accountPickerRef}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowAccountPicker((v) => !v)}
              title={draft.accountScope.length > 0 ? draft.accountScope.join(', ') : 'All Accounts'}
            >
              <Filter size={13} />
              {draft.accountScope.length === 0
                ? 'All Accounts'
                : draft.accountScope.length === 1
                ? draft.accountScope[0]
                : `${draft.accountScope.length} Accounts`}
              <ChevronDown size={12} />
            </button>
            {showAccountPicker && (
              <div className="ai-popover-menu" style={{ width: 310, right: 0 }}>
                <div style={{ padding: '6px 6px 8px' }}>
                  <input
                    className="input"
                    style={{ padding: '6px 9px', fontSize: 12 }}
                    placeholder="Search accounts or platforms..."
                    value={accountSearch}
                    onChange={(e) => setAccountSearch(e.target.value)}
                    autoFocus
                  />
                </div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    padding: '0 6px 6px',
                    borderBottom: '1px solid var(--border-subtle)',
                    marginBottom: 4,
                  }}
                >
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ fontSize: 11.5, padding: '4px 7px' }}
                    onClick={() => {
                      setDraft({ ...draft, accountScope: [] });
                      setDirty(true);
                      bumpFilters();
                    }}
                  >
                    {draft.accountScope.length === 0 && <Check size={12} />}
                    All Accounts
                  </button>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {accountSearchLower && filteredAccounts.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ fontSize: 11.5, padding: '4px 7px', color: 'var(--coral-dark)' }}
                        onClick={() => {
                          const next = Array.from(
                            new Set([...draft.accountScope, ...filteredAccounts.map((a) => a.accountName)])
                          );
                          setDraft({ ...draft, accountScope: next });
                          setDirty(true);
                          bumpFilters();
                        }}
                      >
                        Select {filteredAccounts.length} matching
                      </button>
                    )}
                    {draft.accountScope.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ fontSize: 11.5, padding: '4px 7px' }}
                        onClick={() => {
                          setDraft({ ...draft, accountScope: [] });
                          setDirty(true);
                          bumpFilters();
                        }}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
                <div style={{ maxHeight: 240, overflowY: 'auto', padding: '0 4px 4px' }}>
                  {filteredAccounts.length === 0 ? (
                    <div style={{ padding: '12px 8px', fontSize: 12, color: 'var(--ink-muted)', textAlign: 'center' }}>
                      No matching accounts
                    </div>
                  ) : (
                    filteredAccounts.map((acc) => {
                      const active = draft.accountScope.includes(acc.accountName);
                      const shortPlatform = CONNECTOR_DEFINITIONS[acc.source]?.shortName || acc.source;
                      return (
                        <label
                          key={`${acc.source}-${acc.accountName}`}
                          className={`ai-account-option ${active ? 'active' : ''}`}
                        >
                          <input
                            type="checkbox"
                            checked={active}
                            onChange={() => {
                              const next = toggleInList(draft.accountScope, acc.accountName);
                              setDraft({ ...draft, accountScope: next });
                              setDirty(true);
                              bumpFilters();
                            }}
                          />
                          <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {acc.accountName}
                          </span>
                          <span className="ai-account-source-tag">{shortPlatform}</span>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Date Range Picker */}
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Calendar size={13} style={{ color: 'var(--ink-muted)' }} />
            <select
              className="input"
              style={{ padding: '5px 8px', fontSize: 12.5, width: 'auto' }}
              value={datePreset}
              onChange={(e) => {
                const v = e.target.value;
                setDatePreset(v);
                if (v !== 'custom') {
                  setDraft({ ...draft, defaultDatePreset: v as DatePreset });
                  setDirty(true);
                  bumpFilters();
                }
              }}
            >
              {DATE_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
              <option value="custom">Custom Range…</option>
            </select>
            {datePreset === 'custom' && (
              <>
                <input
                  type="date"
                  className="input"
                  style={{ padding: '4px 6px', fontSize: 12, width: 128 }}
                  value={customFrom}
                  onChange={(e) => {
                    setCustomFrom(e.target.value);
                    bumpFilters();
                  }}
                />
                <input
                  type="date"
                  className="input"
                  style={{ padding: '4px 6px', fontSize: 12, width: 128 }}
                  value={customTo}
                  onChange={(e) => {
                    setCustomTo(e.target.value);
                    bumpFilters();
                  }}
                />
              </>
            )}
          </div>

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              bumpFilters();
              frameRef.current?.notifyFiltersChanged();
            }}
            title="Refresh live data"
          >
            <RefreshCw size={13} className={frameLoading ? 'spin' : ''} />
          </button>

          {/* Export PDF */}
          <div style={{ position: 'relative' }} ref={pdfMenuRef}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={!draft.htmlCode.trim()}
              onClick={() => setShowPdfMenu((v) => !v)}
            >
              <FileDown size={13} /> PDF <ChevronDown size={11} />
            </button>
            {showPdfMenu && (
              <div className="ai-popover-menu" style={{ width: 220, right: 0 }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ width: '100%', justifyContent: 'flex-start' }}
                  onClick={() => {
                    setShowPdfMenu(false);
                    frameRef.current?.triggerPrint('landscape_16_9');
                  }}
                >
                  <Monitor size={13} /> 16:9 Landscape Deck
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ width: '100%', justifyContent: 'flex-start' }}
                  onClick={() => {
                    setShowPdfMenu(false);
                    frameRef.current?.triggerPrint('portrait_letter');
                  }}
                >
                  <FileText size={13} /> Portrait Letter Report
                </button>
              </div>
            )}
          </div>

          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShareModalDash(draft)}>
            <Share2 size={13} /> Share
          </button>

          <button
            type="button"
            className={`btn btn-sm ${presentMode ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setPresentMode((v) => !v)}
            title={presentMode ? 'Exit full-screen presentation (Esc)' : 'Present full-screen for live meetings'}
          >
            {presentMode ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            {presentMode ? 'Exit Present' : 'Present'}
          </button>

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => window.open(`/d/${draft.slug}`, '_blank', 'noopener')}
            title="Open live viewer URL"
          >
            <ExternalLink size={13} />
          </button>

          <button
            type="button"
            className={`btn btn-sm ${dirty ? 'btn-primary' : 'btn-secondary'}`}
            disabled={saving || !dirty}
            onClick={handleSaveMeta}
          >
            <Save size={13} /> {saving ? 'Saving…' : dirty ? 'Save' : 'Saved'}
          </button>
        </div>
      </div>

      {/* Main Split Pane */}
      <div className={`ai-studio-body ${panelCollapsed || presentMode ? 'collapsed' : ''}`}>
        {!panelCollapsed && !presentMode && (
          <aside className="ai-studio-sidebar">
            {/* Mode Tabs */}
            <div className="ai-studio-tabs">
              <button
                type="button"
                className={`ai-studio-tab ${studioTab === 'chat' ? 'active' : ''}`}
                onClick={() => setStudioTab('chat')}
              >
                <MessageSquare size={13} /> AI Chat
              </button>
              <button
                type="button"
                className={`ai-studio-tab ${studioTab === 'byo' ? 'active' : ''}`}
                onClick={() => setStudioTab('byo')}
              >
                <ClipboardCopy size={13} /> BYO Chat
              </button>
              <button
                type="button"
                className={`ai-studio-tab ${studioTab === 'code' ? 'active' : ''}`}
                onClick={() => {
                  setCodeDraft(draft.htmlCode || '');
                  setStudioTab('code');
                }}
              >
                <Code2 size={13} /> Code ({draft.versions.length})
              </button>
            </div>

            {/* Brand Website / Channel / Logo Extractor Strip (shared across Chat & BYO) */}
            {studioTab !== 'code' && (
              <div className="ai-brand-strip">
                <div style={{ display: 'flex', gap: 5 }}>
                  <input
                    className="input"
                    style={{ fontSize: 12, padding: '6px 9px', flex: 1, minWidth: 0 }}
                    placeholder="Website or YouTube channel URL…"
                    value={brandUrlInput}
                    onChange={(e) => setBrandUrlInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleExtractBrand();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={extractingBrand || !brandUrlInput.trim()}
                    onClick={handleExtractBrand}
                  >
                    <Globe size={12} /> {extractingBrand ? '…' : 'Pull'}
                  </button>
                  <label
                    className="btn btn-secondary btn-sm"
                    style={{ cursor: extractingBrand ? 'wait' : 'pointer', margin: 0, padding: '6px 8px' }}
                    title="Upload a client logo or profile pic (PNG, JPG, SVG) to extract brand colors and apply the logo"
                  >
                    <Upload size={12} />
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/svg+xml"
                      style={{ display: 'none' }}
                      disabled={extractingBrand}
                      onChange={handleExtractBrandFromImage}
                    />
                  </label>
                </div>
                {brandContext && (
                  <div
                    style={{
                      marginTop: 6,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      fontSize: 11.5,
                      background: 'var(--bg-surface)',
                      padding: '6px 8px',
                      borderRadius: 8,
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                        {brandContext.logoUrl && (
                          <span
                            style={{
                              padding: '2px 5px',
                              borderRadius: 5,
                              background: '#ffffff',
                              border: '1px solid var(--border-subtle)',
                              display: 'inline-flex',
                              alignItems: 'center',
                              flexShrink: 0,
                            }}
                          >
                            <img
                              src={brandContext.logoUrl}
                              alt={brandContext.brandName || 'Brand logo'}
                              style={{ maxHeight: 16, maxWidth: 54, objectFit: 'contain', display: 'block' }}
                            />
                          </span>
                        )}
                        {brandContext.headerBg && (
                          <span
                            title={`Header: ${brandContext.headerBg}`}
                            style={{
                              width: 12,
                              height: 12,
                              borderRadius: 99,
                              background: brandContext.headerBg,
                              border: '1px solid rgba(0,0,0,0.18)',
                              flexShrink: 0,
                            }}
                          />
                        )}
                        <span
                          title={`Primary: ${brandContext.accentPrimary || ''}`}
                          style={{
                            width: 12,
                            height: 12,
                            borderRadius: 99,
                            background: brandContext.accentPrimary || '#FA6F61',
                            border: '1px solid rgba(0,0,0,0.15)',
                            flexShrink: 0,
                          }}
                        />
                        <span
                          title={`Secondary: ${brandContext.accentSecondary || ''}`}
                          style={{
                            width: 12,
                            height: 12,
                            borderRadius: 99,
                            background: brandContext.accentSecondary || '#1F6B5C',
                            border: '1px solid rgba(0,0,0,0.15)',
                            flexShrink: 0,
                          }}
                        />
                        <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {brandContext.brandName || brandContext.sourceUrl}
                        </strong>
                      </span>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '2px 5px', flexShrink: 0 }}
                        onClick={() => setBrandContext(null)}
                        title="Clear brand theme"
                      >
                        <X size={12} />
                      </button>
                    </div>
                    {draft.htmlCode && draft.htmlCode.trim() && (
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          style={{ flex: 1, justifyContent: 'center', fontSize: 11.5, padding: '4px 8px' }}
                          disabled={saving || generating}
                          onClick={handleApplyBrandInstant}
                          title="Apply colors, fonts, and bare logo immediately in 0 seconds (no AI tokens)"
                        >
                          <Zap size={12} /> {saving ? 'Applying…' : 'Apply Instant (0s)'}
                        </button>
                        {providers.length > 0 && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            style={{ justifyContent: 'center', fontSize: 11.5, padding: '4px 8px' }}
                            disabled={generating}
                            onClick={() =>
                              void handleGenerate(
                                `Restyle this report to match the extracted brand design system from ${
                                  brandContext.brandName || brandContext.sourceUrl
                                }: update colors, typography, and embed the bare client logo directly in the header with no white box. Preserve all live data queries and charts.`
                              )
                            }
                          >
                            <Wand2 size={12} /> AI Restyle
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* TAB 1: BUILT-IN ENCRYPTED API KEY CHAT */}
            {studioTab === 'chat' && (
              <div className="ai-chat-pane">
                {/* Model Selector Bar */}
                <div className="ai-model-bar">
                  {providers.length > 0 ? (
                    <select
                      className="input"
                      style={{ fontSize: 12, padding: '6px 8px', flex: 1 }}
                      value={selectedProviderId}
                      onChange={(e) => setSelectedProviderId(e.target.value)}
                    >
                      {providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label} · {p.model}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ flex: 1, justifyContent: 'center' }}
                      onClick={() => setShowLlmModal(true)}
                    >
                      <KeyRound size={13} /> Connect LLM API Key (Encrypted)
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setShowLlmModal(true)}
                    title="Manage server-encrypted LLM API keys"
                  >
                    <KeyRound size={13} />
                  </button>
                </div>

                {/* Chat Thread */}
                <div className="ai-chat-messages" ref={chatScrollRef}>
                  {draft.chatHistory.length === 0 ? (
                    <div className="ai-chat-empty">
                      <p style={{ margin: '0 0 10px', fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                        Describe the exact report design you want.{' '}
                        {selectedProvider
                          ? `Using ${selectedProvider.label} (${selectedProvider.model}).`
                          : 'Connect an API key above, or switch to the BYO Chat tab to use your own external AI chat.'}
                      </p>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                        {STARTER_PROMPTS.map((sp) => (
                          <button
                            key={sp.title}
                            type="button"
                            className="ai-starter-chip"
                            disabled={generating}
                            onClick={() => {
                              setPromptInput(sp.prompt);
                            }}
                          >
                            <strong>{sp.title}</strong>
                            <span>{sp.prompt.slice(0, 92)}…</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    draft.chatHistory.map((m) => {
                      const matchingVer = m.versionId
                        ? draft.versions.find((v) => v.id === m.versionId)
                        : undefined;
                      return (
                        <div key={m.id} className={`ai-chat-bubble ${m.role}`}>
                          <div className="ai-chat-bubble-meta">
                            <span>{m.role === 'user' ? 'You' : m.providerLabel || 'AI Designer'}</span>
                            <span>{formatRelativeTime(m.createdAt)}</span>
                          </div>
                          <div className="ai-chat-bubble-body">{m.content}</div>
                          {m.imageCount && m.imageCount > 0 && (
                            <div>
                              <span className="ai-chat-img-pill">
                                <ImagePlus size={11} /> {m.imageCount} image{m.imageCount === 1 ? '' : 's'} attached
                              </span>
                            </div>
                          )}
                          {matchingVer && (
                            <div style={{ marginTop: 6, display: 'flex', justifyContent: 'flex-end' }}>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                style={{ fontSize: 11, padding: '2px 7px' }}
                                onClick={() => handleRestoreVersion(matchingVer)}
                              >
                                <RotateCcw size={11} /> Restore version
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                  {generating && (
                    <div className="ai-chat-bubble assistant">
                      <div className="ai-chat-bubble-meta">
                        <span>{selectedProvider ? selectedProvider.label : 'AI'}</span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <span className="tabular">{generatingSeconds}s</span>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ fontSize: 10.5, padding: '1px 6px', height: 'auto', color: 'var(--coral-dark)' }}
                            onClick={handleCancelGeneration}
                          >
                            Cancel
                          </button>
                        </span>
                      </div>
                      <div className="ai-chat-bubble-body" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <RefreshCw size={13} className="spin" />
                        <span>{generatingStage || 'Building live HTML & Chart.js wired to your UNO Data SDK…'}</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Runtime Error Auto-Fix Bar */}
                {runtimeError && (
                  <div className="ai-error-banner">
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 7, fontSize: 11.5 }}>
                      <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                      <span style={{ wordBreak: 'break-word' }}>{runtimeError}</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      style={{ marginTop: 6, width: '100%', justifyContent: 'center' }}
                      disabled={generating}
                      onClick={() =>
                        handleGenerate(
                          'Fix this script error cleanly while keeping the exact layout and styling.',
                          runtimeError
                        )
                      }
                    >
                      <Wand2 size={12} /> 1-Click Auto-Fix with AI
                    </button>
                  </div>
                )}

                {/* Prompt Composer */}
                <div
                  className={`ai-chat-composer${chatDragOver ? ' drag-over' : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (!chatDragOver) setChatDragOver(true);
                  }}
                  onDragLeave={(e) => {
                    if (e.currentTarget === e.target) setChatDragOver(false);
                  }}
                  onDrop={(e) => handleImageDrop(e, 'chat')}
                >
                  {chatImages.length > 0 && (
                    <div className="ai-chat-attachments">
                      {chatImages.map((img, idx) => (
                        <div
                          key={`${img.name || 'img'}-${idx}`}
                          className="ai-chat-attachment-thumb"
                          title={img.name || `Image ${idx + 1}`}
                        >
                          <img src={img.dataUrl} alt={img.name || `Attached image ${idx + 1}`} />
                          <button
                            type="button"
                            className="ai-chat-attachment-remove"
                            aria-label="Remove attached image"
                            disabled={generating}
                            onClick={() => setChatImages((prev) => prev.filter((_, i) => i !== idx))}
                          >
                            <X size={11} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <textarea
                    className="input"
                    rows={3}
                    placeholder={
                      draft.htmlCode
                        ? 'Ask for design or data edits, or paste/drop a screenshot or logo (e.g. "Match this layout" or "Add this logo")…'
                        : 'Describe your dream dashboard layout, or paste/drop a mockup screenshot or logo…'
                    }
                    value={promptInput}
                    disabled={generating}
                    onChange={(e) => setPromptInput(e.target.value)}
                    onPaste={(e) => handleImagePaste(e, 'chat')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleGenerate();
                      }
                    }}
                  />
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6, gap: 8 }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <label
                        className={`ai-chat-attach-btn${generating || chatImages.length >= MAX_CHAT_IMAGES ? ' disabled' : ''}`}
                        title="Upload screenshots, mockups, or logos (PNG, JPG, WebP, GIF, up to 4)"
                      >
                        <ImagePlus size={13} />
                        <span>{chatImages.length > 0 ? `${chatImages.length}/${MAX_CHAT_IMAGES}` : 'Image'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          multiple
                          disabled={generating || chatImages.length >= MAX_CHAT_IMAGES}
                          style={{ display: 'none' }}
                          onChange={(e) => {
                            void addImageFiles(e.target.files, 'chat');
                            e.target.value = '';
                          }}
                        />
                      </label>
                      <span style={{ fontSize: 11, color: 'var(--ink-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        Paste or drop images
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={generating || (!promptInput.trim() && chatImages.length === 0)}
                      onClick={() => handleGenerate()}
                    >
                      <Send size={13} /> {generating ? 'Designing…' : draft.htmlCode ? 'Update' : 'Generate'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: BRING YOUR OWN CHAT (ZERO API KEY) */}
            {studioTab === 'byo' && (
              <div className="ai-byo-pane">
                <div className="ai-byo-step">
                  <div className="ai-byo-step-num">1</div>
                  <div style={{ flex: 1 }}>
                    <strong>Copy UNO Data Builder Prompt</strong>
                    <p style={{ margin: '3px 0 8px', fontSize: 12, color: 'var(--ink-muted)' }}>
                      Use your own external AI chat tab with zero API key required.
                    </p>
                    <textarea
                      className="input"
                      rows={3}
                      style={{ fontSize: 12 }}
                      placeholder="Describe what you want (e.g. 'Editorial magazine style paid media report with warm cream palette and ROAS funnel')…"
                      value={byoGoal}
                      onChange={(e) => setByoGoal(e.target.value)}
                    />
                    {draft.htmlCode.trim() && (
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginTop: 6, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={byoIncludeCurrent}
                          onChange={(e) => setByoIncludeCurrent(e.target.checked)}
                        />
                        Include current HTML so the AI edits my existing design
                      </label>
                    )}
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      style={{ marginTop: 8, width: '100%', justifyContent: 'center' }}
                      disabled={byoCopying}
                      onClick={handleCopyPromptPack}
                    >
                      {byoCopied ? <Check size={13} /> : <ClipboardCopy size={13} />}
                      {byoCopying
                        ? 'Building Prompt…'
                        : byoCopied
                        ? 'Copied! Paste into your AI chat'
                        : 'Copy Prompt for External AI Chat'}
                    </button>
                  </div>
                </div>

                <div className="ai-byo-step">
                  <div className="ai-byo-step-num">2</div>
                  <div style={{ flex: 1 }}>
                    <strong>Paste the HTML Reply</strong>
                    <p style={{ margin: '3px 0 8px', fontSize: 12, color: 'var(--ink-muted)' }}>
                      Paste the entire reply (or <code>```html</code> block) below and UNO Data automatically wires it to
                      live data.
                    </p>
                    <textarea
                      className="input mono"
                      rows={8}
                      style={{ fontSize: 11.5 }}
                      placeholder="Paste <!DOCTYPE html>... or the full ```html response from your AI chat here…"
                      value={byoPastedHtml}
                      onChange={(e) => setByoPastedHtml(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      style={{ marginTop: 8, width: '100%', justifyContent: 'center' }}
                      disabled={saving || !byoPastedHtml.trim()}
                      onClick={() => handleApplyPastedHtml(byoPastedHtml, 'External LLM Chat Paste')}
                    >
                      <Sparkles size={13} /> {saving ? 'Applying…' : 'Apply & Render Live Dashboard'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: CODE & VERSION HISTORY */}
            {studioTab === 'code' && (
              <div className="ai-code-pane">
                <div style={{ marginBottom: 12 }}>
                  <div style={{ fontSize: 11.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--ink-muted)', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 5 }}>
                    <History size={12} /> Version History ({draft.versions.length})
                  </div>
                  {draft.versions.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>No saved versions yet.</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 190, overflowY: 'auto' }}>
                      {draft.versions.map((v, idx) => (
                        <div
                          key={v.id}
                          style={{
                            padding: '7px 9px',
                            borderRadius: 9,
                            background: 'var(--bg-surface)',
                            border: '1px solid var(--border-subtle)',
                            fontSize: 11.5,
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                            <strong>v{draft.versions.length - idx}</strong>
                            <span style={{ color: 'var(--ink-muted)' }}>{formatRelativeTime(v.createdAt)}</span>
                          </div>
                          <div style={{ color: 'var(--ink-secondary)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {v.prompt}
                          </div>
                          <div style={{ marginTop: 5, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>{v.model || 'HTML'}</span>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ fontSize: 11, padding: '2px 7px' }}
                              onClick={() => handleRestoreVersion(v)}
                            >
                              <RotateCcw size={11} /> Restore
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <span style={{ fontSize: 11.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--ink-muted)' }}>
                      Live HTML / CSS / JS Source
                    </span>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={saving || codeDraft === draft.htmlCode}
                      onClick={() => handleApplyPastedHtml(codeDraft, 'Manual Code Edit')}
                    >
                      <Save size={12} /> Apply &amp; Save
                    </button>
                  </div>
                  <textarea
                    className="input mono"
                    style={{ flex: 1, minHeight: 260, fontSize: 11.5, lineHeight: 1.45, resize: 'none' }}
                    value={codeDraft}
                    onChange={(e) => setCodeDraft(e.target.value)}
                    spellCheck={false}
                  />
                </div>
              </div>
            )}
          </aside>
        )}

        {/* Right Live Sandboxed Canvas */}
        <section className="ai-studio-canvas">
          <div className="ai-canvas-statusbar">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <ShieldCheck size={13} style={{ color: 'var(--teal)' }} />
              Sandboxed Live Preview
              {draft.accountScope.length > 0 && (
                <span className="pill" style={{ fontSize: 10.5 }}>
                  Scoped: {draft.accountScope.join(', ')}
                </span>
              )}
              {draft.clientScope && (
                <span className="pill" style={{ fontSize: 10.5 }}>
                  Client: {draft.clientScope}
                </span>
              )}
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--ink-muted)' }}>
              {frameLoading && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--teal)' }}>
                  <RefreshCw size={12} className="spin" /> Querying live Postgres data…
                </span>
              )}
              <span>Layout: {draft.layoutMode === 'portrait_letter' ? 'Portrait Letter' : '16:9 Landscape'}</span>
            </span>
          </div>

          {runtimeError && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
                padding: '8px 14px',
                background: '#FEF2F2',
                borderBottom: '1px solid #FECACA',
                color: '#991B1B',
                fontSize: 12,
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0, flex: '1 1 260px' }}>
                <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                <span style={{ wordBreak: 'break-word' }}>{runtimeError}</span>
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                {draft.versions.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={saving || generating}
                    onClick={() => handleRestoreVersion(draft.versions[1])}
                  >
                    <RotateCcw size={12} /> Restore Previous Version
                  </button>
                )}
                {providers.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={generating}
                    onClick={() =>
                      handleGenerate(
                        'Fix this script error cleanly while keeping the exact layout and styling.',
                        runtimeError
                      )
                    }
                  >
                    <Wand2 size={12} /> 1-Click Auto-Fix
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ padding: '2px 5px' }}
                  onClick={() => setRuntimeError(null)}
                  title="Dismiss"
                >
                  <X size={13} />
                </button>
              </span>
            </div>
          )}

          <div className="ai-canvas-stage">
            {loadingDashboard ? (
              <div className="ai-canvas-empty">
                <RefreshCw size={24} className="spin" style={{ color: 'var(--teal)', marginBottom: 12 }} />
                <div style={{ fontSize: 13.5, color: 'var(--ink-secondary)' }}>Loading saved report…</div>
              </div>
            ) : draft.htmlCode.trim() ? (
              <AiDashboardFrame
                ref={frameRef}
                htmlCode={draft.htmlCode}
                filterVersion={filterVersion}
                title={draft.title}
                onSdkQuery={handleSdkQuery}
                onRuntimeError={setRuntimeError}
                onLoadingChange={setFrameLoading}
              />
            ) : (
              <div className="ai-canvas-empty">
                <div
                  style={{
                    width: 56,
                    height: 56,
                    borderRadius: 16,
                    background: 'var(--blush)',
                    color: 'var(--coral-dark)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginBottom: 14,
                  }}
                >
                  <Sparkles size={26} />
                </div>
                <h3 style={{ margin: '0 0 8px', fontSize: 20 }}>Blank AI Canvas Ready</h3>
                <p style={{ maxWidth: 480, margin: '0 auto 20px', color: 'var(--ink-muted)', fontSize: 13.5 }}>
                  Pick a starter prompt on the left, describe your own custom design in <strong>AI Chat</strong>, or use{' '}
                  <strong>BYO Chat</strong> to design in an external AI chat and paste the result straight into UNO Data.
                </p>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap', maxWidth: 640 }}>
                  {INSTANT_AI_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={saving || generating}
                      onClick={() => void handleApplyInstantTemplate(tpl.id)}
                    >
                      <Zap size={13} /> {tpl.name} (Instant)
                    </button>
                  ))}
                  {providers.length === 0 && (
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowLlmModal(true)}>
                      <KeyRound size={13} /> Connect AI Model
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      <LlmSettingsModal
        open={showLlmModal}
        providers={providers}
        onClose={() => setShowLlmModal(false)}
        onChanged={reloadProviders}
        onToast={onToast}
      />

      {shareModalDash && (
        <ShareDashboardModal
          dashboard={shareModalDash}
          availableClients={availableClients}
          onDashboardUpdated={(updated) => {
            setDraft(updated);
            setDashboards((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
            setShareModalDash(updated);
          }}
          onClose={() => setShareModalDash(null)}
          onToast={onToast}
        />
      )}
    </div>
  );
};
