import { DEFAULT_DASHBOARD_THEME, type DashboardFontFamily, type DashboardTheme } from '../../shared/dashboards.js';

export interface ExtractedThemeResult {
  theme: DashboardTheme;
  meta: {
    url: string;
    brandName: string;
    mode: 'light' | 'dark';
    detectedColors: string[];
    fontFamily: DashboardFontFamily;
    headingFont: string | null;
    bodyFont: string | null;
    googleFontsUrl: string | null;
    headerBg: string | null;
    headerText: string | null;
    logoUrl: string | null;
    logoOriginalUrl: string | null;
    stylesheetsScanned: number;
  };
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

interface Hsl {
  h: number; // 0..360
  s: number; // 0..1
  l: number; // 0..1
}

interface LogoCandidate {
  url: string;
  score: number;
  source: string;
}

const FETCH_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

const CSS_HEADERS = {
  'User-Agent': FETCH_HEADERS['User-Agent'],
  Accept: 'text/css,*/*;q=0.1',
};

const IMAGE_HEADERS = {
  'User-Agent': FETCH_HEADERS['User-Agent'],
  Accept: 'image/svg+xml,image/png,image/webp,image/jpeg,image/*,*/*;q=0.8',
};

// Third-party social/platform icon colors that often appear in footers and shouldn't hijack a site's brand palette
const SOCIAL_NOISE_HEXES = new Set([
  '#1877F2', // Facebook
  '#3B5998', // Facebook legacy
  '#1DA1F2', // Twitter
  '#0A66C2', // LinkedIn
  '#0077B5', // LinkedIn legacy
  '#FF0000', // YouTube
  '#25D366', // WhatsApp
  '#E60023', // Pinterest
  '#E4405F', // Instagram pink
  '#1DB954', // Spotify
]);

// Common Tailwind background utility classes for body/header detection
const TAILWIND_BG_MAP: Record<string, string> = {
  'bg-white': '#FFFFFF',
  'bg-black': '#000000',
  'bg-slate-50': '#F8FAFC',
  'bg-slate-100': '#F1F5F9',
  'bg-slate-800': '#1E293B',
  'bg-slate-900': '#0F172A',
  'bg-slate-950': '#020617',
  'bg-gray-50': '#F9FAFB',
  'bg-gray-100': '#F3F4F6',
  'bg-gray-800': '#1F2937',
  'bg-gray-900': '#111827',
  'bg-gray-950': '#030712',
  'bg-zinc-50': '#FAFAFA',
  'bg-zinc-900': '#18181B',
  'bg-zinc-950': '#09090B',
  'bg-neutral-50': '#FAFAFA',
  'bg-neutral-900': '#171717',
  'bg-neutral-950': '#0A0A0A',
  'bg-stone-50': '#FAFAF9',
  'bg-stone-100': '#F5F5F4',
  'bg-stone-900': '#1C1917',
  'bg-stone-950': '#0C0A09',
};

// -----------------------------------------------------------------------------
// URL Validation & SSRF Guard
// -----------------------------------------------------------------------------

export function normalizeAndValidateUrl(rawInput: string): URL {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('Please enter a website URL (e.g. keckmedicine.org).');
  }
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withProto);
  } catch {
    throw new Error('Invalid website URL. Please enter a domain like example.com or https://example.com.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are supported.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    !host.includes('.') ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    throw new Error('Please enter a public website domain.');
  }

  // Reject raw private/loopback/link-local IPv4 & IPv6 literals
  if (isBlockedIpLiteral(host)) {
    throw new Error('Private or internal network addresses cannot be scanned.');
  }

  return parsed;
}

function isBlockedIpLiteral(host: string): boolean {
  const unbracketed = host.replace(/^\[|\]$/g, '');
  if (unbracketed.includes(':')) {
    return (
      unbracketed === '::1' ||
      unbracketed.startsWith('fe80') ||
      unbracketed.startsWith('fc') ||
      unbracketed.startsWith('fd')
    );
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(unbracketed);
  if (!ipv4Match) return false;
  const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

// -----------------------------------------------------------------------------
// Color Math Helpers
// -----------------------------------------------------------------------------

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function rgbToHex({ r, g, b }: Rgb): string {
  const toHex = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function hexToRgb(hex: string): Rgb | null {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return { r, g, b };
  }
  if (clean.length === 6 || clean.length === 8) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (clean.length === 8) {
      const a = parseInt(clean.slice(6, 8), 16) / 255;
      if (a < 0.35) return null;
    }
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return { r, g, b };
  }
  return null;
}

function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
  else if (max === gn) h = ((bn - rn) / d + 2) * 60;
  else h = ((rn - gn) / d + 4) * 60;
  return { h, s, l };
}

function hslToRgb({ h, s, l }: Hsl): Rgb {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  let rn = 0;
  let gn = 0;
  let bn = 0;
  if (hue < 60) [rn, gn, bn] = [c, x, 0];
  else if (hue < 120) [rn, gn, bn] = [x, c, 0];
  else if (hue < 180) [rn, gn, bn] = [0, c, x];
  else if (hue < 240) [rn, gn, bn] = [0, x, c];
  else if (hue < 300) [rn, gn, bn] = [x, 0, c];
  else [rn, gn, bn] = [c, 0, x];
  return {
    r: Math.round((rn + m) * 255),
    g: Math.round((gn + m) * 255),
    b: Math.round((bn + m) * 255),
  };
}

function relativeLuminance({ r, g, b }: Rgb): number {
  const lin = [r, g, b].map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastRatio(c1: Rgb, c2: Rgb): number {
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function colorDistance(a: Rgb, b: Rgb): number {
  return Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2);
}

function hueDistance(h1: number, h2: number): number {
  const d = Math.abs(h1 - h2) % 360;
  return d > 180 ? 360 - d : d;
}

function mixRgb(a: Rgb, b: Rgb, ratioB: number): Rgb {
  const t = clamp(ratioB, 0, 1);
  return {
    r: Math.round(a.r * (1 - t) + b.r * t),
    g: Math.round(a.g * (1 - t) + b.g * t),
    b: Math.round(a.b * (1 - t) + b.b * t),
  };
}

const NAMED_COLORS: Record<string, string> = {
  white: '#FFFFFF',
  black: '#000000',
  ivory: '#FFFFF0',
  snow: '#FFFAFA',
  cream: '#FFFDD0',
  beige: '#F5F5DC',
  navy: '#001F3F',
  crimson: '#DC143C',
  maroon: '#800000',
  teal: '#008080',
  gold: '#FFD700',
};

function parseColorToken(raw: string, varMap?: Map<string, Rgb>, depth = 0): Rgb | null {
  if (!raw || depth > 4) return null;
  let s = raw.trim().replace(/\s*!important\s*$/i, '').trim().toLowerCase();
  if (!s || s === 'transparent' || s === 'inherit' || s === 'initial' || s === 'none' || s === 'currentcolor') {
    return null;
  }

  // Resolve CSS var(--name) or var(--name, fallback)
  const varMatch = /^var\(\s*(--[a-z0-9_-]+)\s*(?:,\s*([^)]+))?\)$/i.exec(s);
  if (varMatch) {
    const varName = varMatch[1].toLowerCase();
    if (varMap?.has(varName)) return varMap.get(varName)!;
    if (varMatch[2]) return parseColorToken(varMatch[2], varMap, depth + 1);
    return null;
  }

  // Handle rgb(var(--x) / 0.9) or rgba(var(--x), 1)
  const fnVarMatch = /^(rgba?|hsla?)\(\s*var\(\s*(--[a-z0-9_-]+)\s*\)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(s);
  if (fnVarMatch) {
    const varName = fnVarMatch[2].toLowerCase();
    if (fnVarMatch[3]) {
      const aStr = fnVarMatch[3];
      const alpha = aStr.endsWith('%') ? parseFloat(aStr) / 100 : parseFloat(aStr);
      if (Number.isFinite(alpha) && alpha < 0.35) return null;
    }
    if (varMap?.has(varName)) return varMap.get(varName)!;
    return null;
  }

  if (NAMED_COLORS[s]) return hexToRgb(NAMED_COLORS[s]);
  if (s.startsWith('#')) return hexToRgb(s);

  const rgbMatch = /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(
    s
  );
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    if (rgbMatch[4]) {
      const aStr = rgbMatch[4];
      const alpha = aStr.endsWith('%') ? parseFloat(aStr) / 100 : parseFloat(aStr);
      if (Number.isFinite(alpha) && alpha < 0.35) return null;
    }
    if (r <= 255 && g <= 255 && b <= 255) return { r, g, b };
  }

  const hslMatch = /^hsla?\(\s*([\d.]+)(?:deg)?\s*[,\s]\s*([\d.]+)%\s*[,\s]\s*([\d.]+)%(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(
    s
  );
  if (hslMatch) {
    const h = parseFloat(hslMatch[1]);
    const sat = parseFloat(hslMatch[2]) / 100;
    const lig = parseFloat(hslMatch[3]) / 100;
    if (hslMatch[4]) {
      const aStr = hslMatch[4];
      const alpha = aStr.endsWith('%') ? parseFloat(aStr) / 100 : parseFloat(aStr);
      if (Number.isFinite(alpha) && alpha < 0.35) return null;
    }
    if (Number.isFinite(h) && Number.isFinite(sat) && Number.isFinite(lig)) {
      return hslToRgb({ h, s: clamp(sat, 0, 1), l: clamp(lig, 0, 1) });
    }
  }

  // Modern Tailwind/Shopify raw RGB triplets inside CSS custom properties: "153 0 0" or "153, 0, 0"
  const rawTriplet = /^(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})$/.exec(s);
  if (rawTriplet) {
    const r = Number(rawTriplet[1]);
    const g = Number(rawTriplet[2]);
    const b = Number(rawTriplet[3]);
    if (r <= 255 && g <= 255 && b <= 255) return { r, g, b };
  }

  // Raw HSL triplet in Shadcn/Tailwind custom properties: "222.2 84% 4.9%"
  const rawHslTriplet = /^([\d.]+)\s+([\d.]+)%\s+([\d.]+)%$/.exec(s);
  if (rawHslTriplet) {
    const h = parseFloat(rawHslTriplet[1]);
    const sat = parseFloat(rawHslTriplet[2]) / 100;
    const lig = parseFloat(rawHslTriplet[3]) / 100;
    if (Number.isFinite(h) && Number.isFinite(sat) && Number.isFinite(lig)) {
      return hslToRgb({ h, s: clamp(sat, 0, 1), l: clamp(lig, 0, 1) });
    }
  }

  return null;
}

function ensureReadableAccent(hex: string, surfaceBg: Rgb, isDark: boolean): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  // Preserve exact site brand color whenever contrast is already solid (>= 3.0)
  if (contrastRatio(rgb, surfaceBg) >= 3.0) return rgbToHex(rgb);
  const hsl = rgbToHsl(rgb);
  let nextL = hsl.l;
  for (let i = 0; i < 14; i++) {
    nextL = isDark ? clamp(nextL + 0.04, 0.45, 0.8) : clamp(nextL - 0.04, 0.2, 0.56);
    const candidate = hslToRgb({ h: hsl.h, s: Math.max(hsl.s, 0.42), l: nextL });
    if (contrastRatio(candidate, surfaceBg) >= 3.1) {
      return rgbToHex(candidate);
    }
  }
  return rgbToHex(hslToRgb({ h: hsl.h, s: Math.max(hsl.s, 0.42), l: isDark ? 0.65 : 0.36 }));
}

function pickContrastingText(bg: Rgb): string {
  const white = { r: 255, g: 255, b: 255 };
  const dark = { r: 17, g: 24, b: 39 };
  return contrastRatio(white, bg) >= contrastRatio(dark, bg) ? '#FFFFFF' : '#111827';
}

// -----------------------------------------------------------------------------
// HTML & CSS Helpers
// -----------------------------------------------------------------------------

function resolveAssetUrl(raw: string | null | undefined, baseUrl: URL): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^['"]|['"]$/g, '');
  if (!cleaned || cleaned.startsWith('data:image/gif') || cleaned.startsWith('javascript:')) return null;
  if (cleaned.startsWith('data:image/')) {
    return cleaned.length <= 250_000 ? cleaned : null;
  }
  try {
    const resolved = new URL(cleaned, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

function pickBestFromSrcset(srcset: string | null | undefined, baseUrl: URL): string | null {
  if (!srcset) return null;
  const entries = srcset
    .split(',')
    .map((part) => {
      const tokens = part.trim().split(/\s+/);
      const url = resolveAssetUrl(tokens[0], baseUrl);
      const descriptor = tokens[1] || '1x';
      const weight = descriptor.endsWith('w')
        ? parseInt(descriptor, 10) || 100
        : descriptor.endsWith('x')
        ? Math.round((parseFloat(descriptor) || 1) * 300)
        : 200;
      return url ? { url, weight } : null;
    })
    .filter((e): e is { url: string; weight: number } => Boolean(e));

  if (entries.length === 0) return null;
  // Prefer crisp medium-high resolution (not 4000w giant banners, not tiny 16w thumbnails)
  entries.sort((a, b) => {
    const aIdeal = a.weight >= 120 && a.weight <= 1200 ? 1 : 0;
    const bIdeal = b.weight >= 120 && b.weight <= 1200 ? 1 : 0;
    if (aIdeal !== bIdeal) return bIdeal - aIdeal;
    return b.weight - a.weight;
  });
  return entries[0].url;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&mdash;/gi, '-')
    .replace(/&ndash;/gi, '-')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

function getAttr(tag: string, name: string): string | null {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = re.exec(tag);
  return m ? decodeHtmlEntities(m[1] ?? m[2] ?? m[3] ?? '') : null;
}

function extractTagBlocks(html: string, tagName: string, limit = 6): string[] {
  const re = new RegExp(`<${tagName}\\b[^>]*>[\\s\\S]*?<\\/${tagName}>`, 'gi');
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null && out.length < limit) {
    out.push(m[0]);
  }
  return out;
}

function extractBrandName(html: string, baseUrl: URL): string {
  // 1. JSON-LD Organization / WebSite name
  const jsonLdNames = extractJsonLdInfo(html, baseUrl).names;
  for (const name of jsonLdNames) {
    if (name.length >= 2 && name.length <= 50) return name;
  }

  const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of metaTags) {
    const prop = (getAttr(tag, 'property') || getAttr(tag, 'name') || '').toLowerCase();
    if (prop === 'og:site_name' || prop === 'application-name') {
      const content = getAttr(tag, 'content');
      if (content && content.length >= 2 && content.length <= 60) {
        return content;
      }
    }
  }

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (titleMatch) {
    const rawTitle = decodeHtmlEntities(titleMatch[1]);
    const parts = rawTitle
      .split(/\s*(?:\||—|–|::|•|\s-\s)\s*/)
      .map((p) => p.trim())
      .filter((p) => p.length >= 2);
    if (parts.length > 0) {
      const first = parts[0];
      const last = parts[parts.length - 1];
      if (last.length >= 2 && last.length <= 36 && last.length < first.length && !/home|welcome/i.test(last)) {
        return last;
      }
      if (first.length <= 44) return first;
      return first.slice(0, 44).trim();
    }
  }

  const host = baseUrl.hostname.replace(/^www\./i, '');
  const stem = host.split('.')[0] || host;
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}

// -----------------------------------------------------------------------------
// JSON-LD Structured Data Extraction (Official Organization Logos & Brand Name)
// -----------------------------------------------------------------------------

function extractJsonLdInfo(html: string, baseUrl: URL): { logos: string[]; names: string[] } {
  const logos: string[] = [];
  const names: string[] = [];
  const scripts = html.match(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) || [];

  const visit = (node: unknown, depth = 0) => {
    if (!node || depth > 8) return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    if (typeof node !== 'object') return;
    const obj = node as Record<string, unknown>;
    const rawType = Array.isArray(obj['@type']) ? obj['@type'].join(' ') : String(obj['@type'] || '');
    const isOrg = /organization|localbusiness|corporation|medical|brand|publisher|store|restaurant|hotel|website/i.test(rawType);

    if (isOrg && typeof obj.name === 'string' && obj.name.trim()) {
      names.push(decodeHtmlEntities(obj.name));
    }

    const rawLogo = obj.logo;
    if (rawLogo) {
      if (typeof rawLogo === 'string') {
        const resolved = resolveAssetUrl(rawLogo, baseUrl);
        if (resolved) logos.push(resolved);
      } else if (typeof rawLogo === 'object' && rawLogo !== null) {
        const logoObj = rawLogo as Record<string, unknown>;
        const candidate = (logoObj.url || logoObj.contentUrl || logoObj['@id']) as string | undefined;
        if (typeof candidate === 'string') {
          const resolved = resolveAssetUrl(candidate, baseUrl);
          if (resolved) logos.push(resolved);
        }
      }
    }

    if (obj['@graph']) visit(obj['@graph'], depth + 1);
    if (obj.publisher) visit(obj.publisher, depth + 1);
    if (obj.author) visit(obj.author, depth + 1);
  };

  for (const script of scripts.slice(0, 10)) {
    const inner = script.replace(/^<script\b[^>]*>|<\/script>$/gi, '').trim();
    if (!inner || inner.length > 300_000) continue;
    try {
      const parsed = JSON.parse(inner);
      visit(parsed);
    } catch {
      // Ignore invalid JSON-LD
    }
  }

  return { logos: Array.from(new Set(logos)), names: Array.from(new Set(names)) };
}

// -----------------------------------------------------------------------------
// Inline SVG Logo Serializer
// -----------------------------------------------------------------------------

function inlineSvgToDataUri(svgRaw: string, fallbackInkHex: string): string | null {
  const trimmed = svgRaw.trim();
  if (!trimmed.toLowerCase().startsWith('<svg') || trimmed.length > 90_000) return null;

  // Reject tiny UI icons (hamburger menus, search magnifiers, chevrons, social icons)
  const openTagMatch = /^<svg\b[^>]*>/i.exec(trimmed);
  if (!openTagMatch) return null;
  const openTag = openTagMatch[0];
  const clsId = `${getAttr(openTag, 'class') || ''} ${getAttr(openTag, 'id') || ''} ${getAttr(openTag, 'aria-label') || ''}`.toLowerCase();

  if (/\b(menu|hamburger|search|close|caret|chevron|arrow|cart|bag|user|account|facebook|twitter|instagram|youtube|linkedin|tiktok|pinterest)\b/.test(clsId)) {
    return null;
  }

  const widthAttr = parseFloat(getAttr(openTag, 'width') || '');
  const heightAttr = parseFloat(getAttr(openTag, 'height') || '');
  if (Number.isFinite(widthAttr) && Number.isFinite(heightAttr) && widthAttr <= 24 && heightAttr <= 24 && !/logo|brand/.test(clsId)) {
    return null;
  }

  // Must actually contain drawing primitives (skip empty <use> sprite references that won't render standalone)
  const hasPrimitives = /<(?:path|rect|circle|ellipse|polygon|polyline|text|g)\b/i.test(trimmed);
  const onlyUseRef = /<use\b/i.test(trimmed) && !/<(?:path|rect|circle|polygon|text)\b/i.test(trimmed);
  if (!hasPrimitives || onlyUseRef) return null;

  // Ensure xmlns and viewBox
  let normalized = trimmed
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
    .replace(/currentColor/gi, fallbackInkHex);

  if (!/xmlns\s*=/i.test(openTag)) {
    normalized = normalized.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }

  const b64 = Buffer.from(normalized, 'utf-8').toString('base64');
  return `data:image/svg+xml;base64,${b64}`;
}

// -----------------------------------------------------------------------------
// Ranked Multi-Source Logo Candidate Extractor
// -----------------------------------------------------------------------------

function extractLogoCandidates(
  html: string,
  baseUrl: URL,
  brandName: string,
  svgFallbackInk: string
): LogoCandidate[] {
  const candidates: LogoCandidate[] = [];
  const seen = new Set<string>();
  const brandStem = baseUrl.hostname.replace(/^www\./i, '').split('.')[0].toLowerCase();
  const brandWords = brandName
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);

  const pushCandidate = (url: string | null, score: number, source: string) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    candidates.push({ url, score, source });
  };

  const scoreImgTag = (tag: string, inHeader: boolean, inHomeLink: boolean): { url: string; score: number } | null => {
    const rawSrc =
      getAttr(tag, 'src') ||
      getAttr(tag, 'data-src') ||
      getAttr(tag, 'data-lazy-src') ||
      getAttr(tag, 'data-original') ||
      getAttr(tag, 'data-srcset');
    let url = resolveAssetUrl(rawSrc, baseUrl);
    if (!url) {
      url = pickBestFromSrcset(getAttr(tag, 'srcset') || getAttr(tag, 'data-srcset'), baseUrl);
    }
    if (!url) return null;

    const alt = (getAttr(tag, 'alt') || '').toLowerCase();
    const cls = (getAttr(tag, 'class') || '').toLowerCase();
    const id = (getAttr(tag, 'id') || '').toLowerCase();
    const lowerUrl = url.toLowerCase();

    if (
      /pixel|spacer|tracking|facebook\.com\/tr|doubleclick|analytics|1x1|avatar|payment|visa|mastercard|amex|paypal|bbb|trustpilot|yelp|award|certif|hero-bg|banner-bg/.test(
        lowerUrl
      )
    ) {
      return null;
    }

    // Reject tiny 1x1 tracking images
    const w = parseInt(getAttr(tag, 'width') || '', 10);
    const h = parseInt(getAttr(tag, 'height') || '', 10);
    if ((Number.isFinite(w) && w <= 4) || (Number.isFinite(h) && h <= 4)) return null;

    let score = 0;
    if (inHeader) score += 28;
    if (inHomeLink) score += 26;
    if (/\blogo\b|brand-logo|site-logo|navbar-brand|custom-logo|header-logo/.test(`${cls} ${id}`)) score += 36;
    if (/logo|wordmark|brandmark/.test(lowerUrl)) score += 28;
    if (/logo/.test(alt)) score += 20;
    if (brandStem.length >= 3 && (lowerUrl.includes(brandStem) || alt.includes(brandStem))) score += 12;
    if (brandWords.some((bw) => alt.includes(bw) || lowerUrl.includes(bw))) score += 8;
    if (/\.svg(\?|$)/i.test(lowerUrl)) score += 14;
    else if (/\.png(\?|$)/i.test(lowerUrl)) score += 8;
    else if (/\.webp(\?|$)/i.test(lowerUrl)) score += 6;
    else if (/\.jpe?g(\?|$)/i.test(lowerUrl)) score -= 6; // Logos are rarely JPEGs with solid boxes

    // Slight preference for primary/dark/color logos over explicit white-only variants unless header is dark
    if (/(?:^|[-_/])(white|inverse|reverse|light)(?:[-_.]|$)/i.test(lowerUrl)) score -= 4;

    return { url, score };
  };

  // 1. Inspect <header> and <nav> regions first (highest accuracy!)
  const headerBlocks = [...extractTagBlocks(html, 'header', 4), ...extractTagBlocks(html, 'nav', 3)];
  const headerCombined = headerBlocks.join('\n');

  if (headerCombined) {
    // 1a. Anchor links pointing to home ("/" or brand origin) inside header/nav
    const homeLinks = headerCombined.match(/<a\b[^>]*href\s*=\s*["'](?:\/|https?:\/\/[^"']*?\/?)["'][^>]*>[\s\S]*?<\/a>/gi) || [];
    for (const link of homeLinks.slice(0, 6)) {
      const href = (getAttr(link, 'href') || '').trim();
      const isHome =
        href === '/' ||
        href === './' ||
        href === '#' ||
        href.replace(/\/$/, '') === baseUrl.origin ||
        /logo|brand/i.test(link);
      if (!isHome) continue;

      // Check <picture><source> or <img> inside home link
      const imgs = link.match(/<img\b[^>]*>/gi) || [];
      for (const img of imgs.slice(0, 3)) {
        const scored = scoreImgTag(img, true, true);
        if (scored && scored.score >= 30) {
          pushCandidate(scored.url, scored.score + 15, 'header-home-img');
        }
      }

      const sources = link.match(/<source\b[^>]*>/gi) || [];
      for (const srcTag of sources.slice(0, 3)) {
        const srcUrl = pickBestFromSrcset(getAttr(srcTag, 'srcset'), baseUrl);
        if (srcUrl) pushCandidate(srcUrl, 72, 'header-home-picture');
      }

      // Check inline <svg> inside home link
      const svgs = link.match(/<svg\b[\s\S]*?<\/svg>/gi) || [];
      for (const svg of svgs.slice(0, 2)) {
        const dataUri = inlineSvgToDataUri(svg, svgFallbackInk);
        if (dataUri) pushCandidate(dataUri, 88, 'header-home-svg');
      }
    }

    // 1b. Any <img> inside <header>/<nav>
    const headerImgs = headerCombined.match(/<img\b[^>]*>/gi) || [];
    for (const img of headerImgs.slice(0, 16)) {
      const scored = scoreImgTag(img, true, false);
      if (scored && scored.score >= 34) {
        pushCandidate(scored.url, scored.score, 'header-img');
      }
    }

    // 1c. Any logo-classed inline <svg> inside <header>/<nav>
    const headerSvgs = headerCombined.match(/<svg\b[\s\S]*?<\/svg>/gi) || [];
    for (const svg of headerSvgs.slice(0, 8)) {
      const openTag = /^<svg\b[^>]*>/i.exec(svg)?.[0] || '';
      if (/logo|brand|wordmark/i.test(openTag)) {
        const dataUri = inlineSvgToDataUri(svg, svgFallbackInk);
        if (dataUri) pushCandidate(dataUri, 82, 'header-svg');
      }
    }
  }

  // 2. JSON-LD Organization / Publisher official logo
  const jsonLd = extractJsonLdInfo(html, baseUrl);
  for (const logoUrl of jsonLd.logos) {
    const bonus = /\.svg(\?|$)/i.test(logoUrl) ? 10 : /\.png(\?|$)/i.test(logoUrl) ? 6 : 0;
    pushCandidate(logoUrl, 78 + bonus, 'json-ld');
  }

  // 3. Page-wide <img> tags (top 80)
  const imgTags = html.match(/<img\b[^>]*>/gi) || [];
  for (const tag of imgTags.slice(0, 80)) {
    const scored = scoreImgTag(tag, false, false);
    if (scored && scored.score >= 28) {
      pushCandidate(scored.url, scored.score, 'page-img');
    }
  }

  // 4. Meta og:logo
  const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of metaTags) {
    const prop = (getAttr(tag, 'property') || getAttr(tag, 'name') || '').toLowerCase();
    if (prop === 'og:logo' || prop === 'twitter:image:logo') {
      const url = resolveAssetUrl(getAttr(tag, 'content'), baseUrl);
      if (url) pushCandidate(url, 65, 'meta-logo');
    }
  }

  // 5. High-resolution link icons (apple-touch-icon, SVG favicon, >= 96px PNG icon)
  const linkTags = html.match(/<link\b[^>]*>/gi) || [];
  for (const tag of linkTags) {
    const rel = (getAttr(tag, 'rel') || '').toLowerCase();
    if (!rel.includes('icon')) continue;
    const href = getAttr(tag, 'href');
    const url = resolveAssetUrl(href, baseUrl);
    if (!url) continue;
    let score = 15;
    if (rel.includes('apple-touch-icon')) score += 28;
    if (url.toLowerCase().includes('.svg') || (getAttr(tag, 'type') || '').includes('svg')) score += 24;
    else if (url.toLowerCase().includes('.png')) score += 12;
    const sizes = getAttr(tag, 'sizes') || '';
    const sizeNum = parseInt(sizes, 10);
    if (Number.isFinite(sizeNum) && sizeNum >= 120) score += 14;
    else if (Number.isFinite(sizeNum) && sizeNum <= 32) score -= 8;
    pushCandidate(url, score, 'link-icon');
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates;
}

// -----------------------------------------------------------------------------
// Stylesheet Discovery & Prioritization (Skip Framework/Plugin Noise!)
// -----------------------------------------------------------------------------

const NOISE_STYLESHEET_RE =
  /fonts\.googleapis\.com|font-awesome|fontawesome|bootstrap-icons|wp-block-library|wp-includes\/css|woocommerce|elementor-icons|eicons|swiper|slick-theme|slick\.css|owl\.carousel|animate\.min\.css|normalize\.css|cookie|onetrust|cookiebot|hubspot|intercom|zendesk|recaptcha|magnific-popup|fancybox|lightbox|dashicons|genericons/i;

function extractStylesheetUrls(html: string, baseUrl: URL): string[] {
  const candidates: Array<{ url: string; priority: number }> = [];
  const seen = new Set<string>();
  const siteHost = baseUrl.hostname.replace(/^www\./i, '').toLowerCase();

  const addCandidate = (rawHref: string | null) => {
    const resolved = resolveAssetUrl(rawHref, baseUrl);
    if (!resolved || seen.has(resolved)) return;
    if (NOISE_STYLESHEET_RE.test(resolved)) return;
    seen.add(resolved);

    let priority = 10;
    try {
      const parsed = new URL(resolved);
      const h = parsed.hostname.replace(/^www\./i, '').toLowerCase();
      if (h === siteHost || h.endsWith(`.${siteHost}`)) priority += 30;
      if (/cdn\.shopify\.com|website-files\.com|squarespace\.com|_next\/static\/css/i.test(resolved)) priority += 25;
      if (/theme|brand|main|app|style|custom|global|site|tokens|variables|design/i.test(parsed.pathname)) priority += 20;
      if (/wp-content\/themes\//i.test(parsed.pathname)) priority += 28;
      if (/wp-content\/plugins\//i.test(parsed.pathname)) priority -= 18;
      if (/bootstrap(?:\.min)?\.css/i.test(parsed.pathname)) priority -= 25;
    } catch {
      // keep default priority
    }
    candidates.push({ url: resolved, priority });
  };

  const linkTags = html.match(/<link\b[^>]*>/gi) || [];
  for (const tag of linkTags) {
    const rel = (getAttr(tag, 'rel') || '').toLowerCase();
    const asAttr = (getAttr(tag, 'as') || '').toLowerCase();
    if (rel.includes('stylesheet') || (rel.includes('preload') && asAttr === 'style')) {
      addCandidate(getAttr(tag, 'href'));
    }
  }

  // Also discover @import url(...) inside inline <style> tags
  const inlineStyleMatches = html.match(/<style\b[^>]*>([\s\S]*?)<\/style>/gi) || [];
  for (const block of inlineStyleMatches) {
    const importRe = /@import\s+(?:url\(\s*)?['"]?([^'")\s;]+)['"]?\s*\)?/gi;
    let m: RegExpExecArray | null;
    while ((m = importRe.exec(block)) !== null) {
      addCandidate(m[1]);
    }
  }

  candidates.sort((a, b) => b.priority - a.priority);
  return candidates.slice(0, 8).map((c) => c.url);
}

// -----------------------------------------------------------------------------
// Typography Extraction (Exact Webfont Names + DashboardFontFamily Bucket)
// -----------------------------------------------------------------------------

const GENERIC_FONTS = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  '-apple-system',
  'blinkmacsystemfont',
  'segoe ui',
  'helvetica neue',
  'helvetica',
  'arial',
  'inherit',
  'initial',
  'unset',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
  'apple color emoji',
  'segoe ui emoji',
]);

function cleanFirstFontName(rawList: string): string | null {
  const parts = rawList.split(',').map((p) => p.trim().replace(/^['"]|['"]$/g, '').trim());
  for (const p of parts) {
    if (!p || p.startsWith('var(') || p.length > 48) continue;
    if (GENERIC_FONTS.has(p.toLowerCase())) continue;
    if (/fontawesome|icomoon|dashicons|material icons|bootstrap-icons|swiper/i.test(p)) continue;
    return p;
  }
  return null;
}

function extractTypography(
  html: string,
  combinedCss: string
): {
  fontFamily: DashboardFontFamily;
  headingFont: string | null;
  bodyFont: string | null;
  googleFontsUrl: string | null;
} {
  const gfLinks: string[] = [];
  const gfLinkMatches = html.match(/https?:\/\/fonts\.googleapis\.com\/css2?\?[^"'\s)>]+/gi) || [];
  for (const raw of gfLinkMatches) {
    const clean = decodeHtmlEntities(raw);
    if (!gfLinks.includes(clean)) gfLinks.push(clean);
  }
  const cssGfMatches = combinedCss.match(/https?:\/\/fonts\.googleapis\.com\/css2?\?[^"'\s)>]+/gi) || [];
  for (const raw of cssGfMatches) {
    const clean = decodeHtmlEntities(raw);
    if (!gfLinks.includes(clean)) gfLinks.push(clean);
  }

  // Extract family names listed in Google Fonts URLs
  const googleFontNames: string[] = [];
  for (const gf of gfLinks) {
    const famRe = /[?&]family=([^&:]+)/gi;
    let m: RegExpExecArray | null;
    while ((m = famRe.exec(gf)) !== null) {
      const decoded = decodeURIComponent(m[1].replace(/\+/g, ' ')).split('|');
      for (const name of decoded) {
        const clean = name.split(':')[0].trim();
        if (clean && !googleFontNames.includes(clean) && !/material\s*icons|material\s*symbols/i.test(clean)) {
          googleFontNames.push(clean);
        }
      }
    }
  }

  // Extract CSS font variables
  const fontVarMap = new Map<string, string>();
  const fontVarRe = /(--[a-z0-9_-]*font[a-z0-9_-]*)\s*:\s*([^;}{]+);/gi;
  let m: RegExpExecArray | null;
  while ((m = fontVarRe.exec(combinedCss)) !== null) {
    const k = m[1].toLowerCase();
    const cleaned = cleanFirstFontName(m[2]);
    if (cleaned) fontVarMap.set(k, cleaned);
  }

  const resolveFontDecl = (raw: string): string | null => {
    const varM = /var\(\s*(--[a-z0-9_-]+)/i.exec(raw);
    if (varM) {
      const resolved = fontVarMap.get(varM[1].toLowerCase());
      if (resolved) return resolved;
    }
    return cleanFirstFontName(raw);
  };

  let headingFont: string | null = null;
  let bodyFont: string | null = null;

  const headingRe = /(?:^|[}\s,])(?:h1|h2|\.h1|\.heading)[^{}]{0,60}\{[^}]*?font-family\s*:\s*([^;}{]+)/gi;
  while ((m = headingRe.exec(combinedCss)) !== null) {
    const f = resolveFontDecl(m[1]);
    if (f) headingFont = f;
  }

  const bodyRe = /(?:^|[}\s,])(?:html|body)[^{}]{0,40}\{[^}]*?font-family\s*:\s*([^;}{]+)/gi;
  while ((m = bodyRe.exec(combinedCss)) !== null) {
    const f = resolveFontDecl(m[1]);
    if (f) bodyFont = f;
  }

  if (!headingFont) {
    for (const [k, v] of fontVarMap.entries()) {
      if (/heading|display|title|serif|primary/.test(k)) {
        headingFont = v;
        break;
      }
    }
  }
  if (!bodyFont) {
    for (const [k, v] of fontVarMap.entries()) {
      if (/body|text|base|sans|secondary/.test(k)) {
        bodyFont = v;
        break;
      }
    }
  }

  if (!headingFont && googleFontNames.length > 0) headingFont = googleFontNames[0];
  if (!bodyFont && googleFontNames.length > 1) bodyFont = googleFontNames[1];
  else if (!bodyFont && googleFontNames.length === 1) bodyFont = googleFontNames[0];

  // Build clean Google Fonts URL if site loaded one (prefer the first clean css2 link)
  let googleFontsUrl: string | null = null;
  if (gfLinks.length > 0) {
    const preferred = gfLinks.find((u) => !/material/i.test(u)) || gfLinks[0];
    if (preferred.startsWith('https://fonts.googleapis.com/')) {
      googleFontsUrl = preferred;
    }
  }

  const joined = [headingFont, bodyFont, ...googleFontNames, ...Array.from(fontVarMap.values())]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  let fontFamily: DashboardFontFamily = 'sans';
  if (/jetbrains|fira\s*code|space\s*mono|ibm\s*plex\s*mono|roboto\s*mono|source\s*code/i.test(joined)) {
    fontFamily = 'mono';
  } else if (
    /playfair|merriweather|lora|cormorant|baskerville|garamond|fraunces|dm\s*serif|crimson|bodoni|editorial|georgia|times\s*new\s*roman|libre\s*caslon|source\s*serif|bitter|eb\s*garamond|noticia|pt\s*serif|spectral|newsreader/i.test(
      joined
    )
  ) {
    fontFamily = 'editorial';
  } else if (
    /montserrat|poppins|futura|outfit|space\s*grotesk|proxima\s*nova|raleway|dm\s*sans|manrope|jost|urbanist|sora|circular|quicksand|nunito|plus\s*jakarta|syne|lexend|figtree/i.test(
      joined
    )
  ) {
    fontFamily = 'geometric';
  }

  return { fontFamily, headingFont, bodyFont, googleFontsUrl };
}

function detectBorderRadius(combinedCss: string): number {
  const radii: number[] = [];
  const regex = /(?:card|btn|button|panel|box|modal|input)[^{}]{0,80}\{[^}]*?border-radius\s*:\s*(\d+(?:\.\d+)?)px/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(combinedCss)) !== null) {
    const val = parseFloat(m[1]);
    if (val >= 0 && val <= 28) radii.push(val);
    if (radii.length >= 40) break;
  }
  if (radii.length === 0) return 10;
  radii.sort((a, b) => a - b);
  const median = radii[Math.floor(radii.length / 2)];
  return Math.round(clamp(median, 4, 20) / 2) * 2;
}

// Extract background/text color from an HTML opening tag's inline style or Tailwind utility classes
function extractColorsFromElementTag(
  openTag: string,
  varMap: Map<string, Rgb>
): { bg: Rgb | null; text: Rgb | null } {
  let bg: Rgb | null = null;
  let text: Rgb | null = null;

  const styleAttr = getAttr(openTag, 'style') || '';
  if (styleAttr) {
    const bgM = /background(?:-color)?\s*:\s*([^;]+)/i.exec(styleAttr);
    if (bgM) bg = parseColorToken(bgM[1].split(/\s+(?:url|no-repeat|center|top|left)/i)[0], varMap);
    const txtM = /(?:^|;\s*)color\s*:\s*([^;]+)/i.exec(styleAttr);
    if (txtM) text = parseColorToken(txtM[1], varMap);
  }

  const clsAttr = getAttr(openTag, 'class') || '';
  if (clsAttr) {
    for (const token of clsAttr.split(/\s+/)) {
      if (!bg) {
        if (TAILWIND_BG_MAP[token]) {
          bg = hexToRgb(TAILWIND_BG_MAP[token]);
        } else {
          const arbBg = /^bg-\[(#[0-9a-f]{3,8}|rgba?\([^)]+\))\]$/i.exec(token);
          if (arbBg) bg = parseColorToken(arbBg[1], varMap);
        }
      }
      if (!text) {
        if (token === 'text-white') text = { r: 255, g: 255, b: 255 };
        else if (token === 'text-black') text = { r: 0, g: 0, b: 0 };
        else {
          const arbTxt = /^text-\[(#[0-9a-f]{3,8}|rgba?\([^)]+\))\]$/i.exec(token);
          if (arbTxt) text = parseColorToken(arbTxt[1], varMap);
        }
      }
    }
  }

  return { bg, text };
}

function isFrameworkNoiseVar(varName: string): boolean {
  return (
    varName.startsWith('--wp--preset--') ||
    varName.startsWith('--wp--style--') ||
    varName.startsWith('--bs-') ||
    varName.startsWith('--tw-') ||
    varName.startsWith('--swiper-') ||
    varName.startsWith('--woocommerce') ||
    varName.startsWith('--wc-') ||
    varName.startsWith('--gf-') ||
    varName.startsWith('--chakra-') ||
    varName.startsWith('--mantine-') ||
    /^--(gray|grey|slate|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}$/.test(
      varName
    )
  );
}

// -----------------------------------------------------------------------------
// Core Theme Synthesis (pure function for fast deterministic unit testing)
// -----------------------------------------------------------------------------

export function synthesizeThemeFromSource(input: {
  url: URL;
  html: string;
  stylesheets: string[];
}): ExtractedThemeResult & { logoCandidates: LogoCandidate[] } {
  const { url, html, stylesheets } = input;
  const brandName = extractBrandName(html, url);

  const inlineStyles = (html.match(/<style\b[^>]*>([\s\S]*?)<\/style>/gi) || [])
    .map((s) => s.replace(/^<style\b[^>]*>|<\/style>$/gi, ''))
    .join('\n');
  // Put external theme stylesheets BEFORE inline styles so inline overrides win in cascading rules
  const combinedCss = `${stylesheets.join('\n')}\n${inlineStyles}`;

  // 1. Build CSS custom property resolution map first (including RGB/HSL triplets)
  const varMap = new Map<string, Rgb>();
  const varRegex = /(--[a-z0-9_-]+)\s*:\s*([^;}{]+);/gi;
  let m: RegExpExecArray | null;
  const varDeclarations: Array<{ name: string; raw: string }> = [];
  while ((m = varRegex.exec(combinedCss)) !== null) {
    const varName = m[1].toLowerCase();
    const val = m[2].trim();
    varDeclarations.push({ name: varName, raw: val });
    const rgb = parseColorToken(val);
    if (rgb) varMap.set(varName, rgb);
  }
  // Second pass for chained variables like --accent: var(--brand-primary);
  for (const decl of varDeclarations) {
    if (!varMap.has(decl.name)) {
      const rgb = parseColorToken(decl.raw, varMap);
      if (rgb) varMap.set(decl.name, rgb);
    }
  }

  // Track weighted color votes
  const colorScores = new Map<string, { rgb: Rgb; score: number; highSignal: boolean }>();
  const addColorVote = (rawOrRgb: string | Rgb, weight: number, highSignal = false) => {
    const rgb = typeof rawOrRgb === 'string' ? parseColorToken(rawOrRgb, varMap) : rawOrRgb;
    if (!rgb) return;
    const hex = rgbToHex(rgb);
    if (!highSignal && SOCIAL_NOISE_HEXES.has(hex)) return;
    const existing = colorScores.get(hex);
    if (existing) {
      existing.score += weight;
      if (highSignal) existing.highSignal = true;
    } else {
      colorScores.set(hex, { rgb, score: weight, highSignal });
    }
  };

  // 2. Meta theme-color / msapplication-TileColor (explicit author brand signal)
  const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of metaTags) {
    const name = (getAttr(tag, 'name') || '').toLowerCase();
    if (name === 'theme-color' || name === 'msapplication-tilecolor') {
      const content = getAttr(tag, 'content');
      if (content) addColorVote(content, 52, true);
    }
  }

  // 3. Real brand CSS custom properties (filtering out Bootstrap/WP/Tailwind default palettes!)
  let explicitPageBg: Rgb | null = null;
  let explicitCardBg: Rgb | null = null;
  let explicitTextPrimary: Rgb | null = null;
  let explicitHeaderBg: Rgb | null = null;
  let explicitHeaderText: Rgb | null = null;

  for (const decl of varDeclarations) {
    if (isFrameworkNoiseVar(decl.name)) continue;
    const rgb = varMap.get(decl.name);
    if (!rgb) continue;
    const v = decl.name;

    if (
      /^--(brand|primary|color-primary|theme-primary|site-primary|main-color|accent-primary|e-global-color-primary|global-palette1|ast-global-color-0)$/.test(
        v
      ) ||
      /(?:^|-)(brand-primary|primary-color|theme-color|brand-color|accent-color)(?:$|-)/.test(v)
    ) {
      addColorVote(rgb, 44, true);
    } else if (
      /^--(secondary|accent|color-secondary|color-accent|accent-secondary|e-global-color-secondary|e-global-color-accent|global-palette2|ast-global-color-1)$/.test(
        v
      ) ||
      /(?:^|-)(brand-secondary|secondary-color|cta-bg|button-bg|btn-bg)(?:$|-)/.test(v)
    ) {
      addColorVote(rgb, 30, true);
    } else if (/primary|brand|accent|cta|highlight|hero/.test(v) && !/bg|surface|border|muted|text|ink/.test(v)) {
      addColorVote(rgb, 24, true);
    } else if (/^--(bg|page-bg|background|site-bg|body-bg|color-bg|color-background|canvas-bg|global-palette8|ast-global-color-5)$/.test(v)) {
      explicitPageBg = rgb;
    } else if (/^--(card-bg|surface|surface-bg|panel-bg|color-surface|global-palette9)$/.test(v)) {
      explicitCardBg = rgb;
    } else if (/^--(text|ink|foreground|body-color|text-primary|color-text|e-global-color-text|global-palette3|ast-global-color-2)$/.test(v)) {
      explicitTextPrimary = rgb;
    } else if (/^--(header-bg|nav-bg|navbar-bg|topbar-bg)$/.test(v)) {
      explicitHeaderBg = rgb;
    } else if (/^--(header-text|header-color|nav-color|navbar-color)$/.test(v)) {
      explicitHeaderText = rgb;
    }
  }

  // 4. Inspect CSS rules for html / body (last-wins cascade with var() resolution!)
  const bodyRuleRegex = /(?:^|[}\s,])(?:html|body)\s*\{([^}]*)\}/gi;
  while ((m = bodyRuleRegex.exec(combinedCss)) !== null) {
    const decls = m[1];
    const bgMatch = /background(?:-color)?\s*:\s*([^;]+)/i.exec(decls);
    if (bgMatch) {
      const candidate = parseColorToken(bgMatch[1].split(/\s+(?:url|no-repeat|center|top|left)/i)[0], varMap);
      if (candidate) explicitPageBg = candidate;
    }
    const textMatch = /(?:^|[;\s])color\s*:\s*([^;]+)/i.exec(decls);
    if (textMatch) {
      const candidate = parseColorToken(textMatch[1], varMap);
      if (candidate) explicitTextPrimary = candidate;
    }
  }

  // Also inspect inline style / Tailwind classes directly on <html> and <body> tags (highest override priority)
  const htmlOpen = /<html\b[^>]*>/i.exec(html)?.[0];
  const bodyOpen = /<body\b[^>]*>/i.exec(html)?.[0];
  for (const tag of [htmlOpen, bodyOpen]) {
    if (!tag) continue;
    const { bg, text } = extractColorsFromElementTag(tag, varMap);
    if (bg) explicitPageBg = bg;
    if (text) explicitTextPrimary = text;
  }

  // 5. Inspect <header> / <nav> CSS rules and HTML elements for brand header bar colors
  const headerRuleRegex =
    /(?:^|[}\s,])(?:header|nav|\.site-header|\.main-header|\.navbar|\.nav-bar|#header|#masthead|\.topbar|\.header-wrapper)[^{}]{0,60}\{([^}]*)\}/gi;
  while ((m = headerRuleRegex.exec(combinedCss)) !== null) {
    const decls = m[1];
    const bgMatch = /background(?:-color)?\s*:\s*([^;]+)/i.exec(decls);
    if (bgMatch) {
      const candidate = parseColorToken(bgMatch[1].split(/\s+(?:url|no-repeat|center|top|left)/i)[0], varMap);
      if (candidate) {
        explicitHeaderBg = candidate;
        const h = rgbToHsl(candidate);
        if (h.s >= 0.22 && h.l >= 0.12 && h.l <= 0.78) {
          addColorVote(candidate, 30, true);
        }
      }
    }
    const textMatch = /(?:^|[;\s])color\s*:\s*([^;]+)/i.exec(decls);
    if (textMatch) {
      const candidate = parseColorToken(textMatch[1], varMap);
      if (candidate) explicitHeaderText = candidate;
    }
  }

  const headerBlocks = [...extractTagBlocks(html, 'header', 3), ...extractTagBlocks(html, 'nav', 2)];
  for (const block of headerBlocks) {
    const openTag = /^<(?:header|nav)\b[^>]*>/i.exec(block)?.[0];
    if (openTag) {
      const { bg, text } = extractColorsFromElementTag(openTag, varMap);
      if (bg) {
        explicitHeaderBg = bg;
        const h = rgbToHsl(bg);
        if (h.s >= 0.22 && h.l >= 0.12 && h.l <= 0.78) addColorVote(bg, 32, true);
      }
      if (text) explicitHeaderText = text;
    }

    // Inline <svg> logo fills/strokes inside <header>/<nav> are pure brand colors!
    const svgs = block.match(/<svg\b[\s\S]*?<\/svg>/gi) || [];
    for (const svg of svgs.slice(0, 4)) {
      const svgColors = svg.match(/(?:fill|stroke)\s*[:=]\s*["']?(#[0-9a-f]{3,8}|rgba?\([^)]+\))/gi) || [];
      for (const tok of svgColors.slice(0, 20)) {
        const colorPart = tok.replace(/^(?:fill|stroke)\s*[:=]\s*["']?/i, '');
        const rgb = parseColorToken(colorPart, varMap);
        if (!rgb) continue;
        const hsl = rgbToHsl(rgb);
        if (hsl.s >= 0.24 && hsl.l >= 0.14 && hsl.l <= 0.8) {
          addColorVote(rgb, 34, true);
        }
      }
    }
  }

  // 6. Primary CTA buttons & Hero sections (strong brand accent signals)
  const ctaRuleRegex =
    /(?:\.btn-primary|\.button-primary|\.wp-block-button__link|\.elementor-button|\.cta|\.hero-cta|button\[type=["']?submit["']?\]|\.primary-btn)[^{}]{0,60}\{([^}]*)\}/gi;
  while ((m = ctaRuleRegex.exec(combinedCss)) !== null) {
    const decls = m[1];
    const bgMatch = /background(?:-color)?\s*:\s*([^;]+)/i.exec(decls);
    if (bgMatch) {
      const candidate = parseColorToken(bgMatch[1].split(/\s+(?:url|no-repeat|center|top|left)/i)[0], varMap);
      if (candidate) addColorVote(candidate, 24, true);
    }
  }

  // Tailwind arbitrary brand colors directly in the HTML markup (e.g. bg-[#990000], text-[#FFCC00])
  const twArbRe = /(?:bg|text|border|from|to)-\[(#[0-9a-f]{3,8})\]/gi;
  let twCount = 0;
  while ((m = twArbRe.exec(html)) !== null && twCount < 150) {
    twCount++;
    addColorVote(m[1], 10, true);
  }

  // Inline styles in HTML body (top 35KB of markup)
  const topHtml = html.slice(0, 35_000);
  const inlineColorRe = /(?:background(?:-color)?|color|border-color)\s*:\s*(#[0-9a-f]{3,8}\b|rgba?\([^)]+\))/gi;
  let inlineCount = 0;
  while ((m = inlineColorRe.exec(topHtml)) !== null && inlineCount < 120) {
    inlineCount++;
    addColorVote(m[1], 6, false);
  }

  // 7. General high-signal UI selectors (buttons, links, headings, accents)
  const uiRuleRegex = /(?:button|\.btn|h1|h2|a:hover|\ba\b|\.badge|\.tag)[^{}]{0,60}\{([^}]*)\}/gi;
  let uiCount = 0;
  while ((m = uiRuleRegex.exec(combinedCss)) !== null && uiCount < 400) {
    uiCount++;
    const decls = m[1];
    const tokens = decls.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]+\)|hsla?\([^)]+\)|var\(--[a-z0-9_-]+\)/gi) || [];
    for (const tok of tokens) addColorVote(tok, 4, false);
  }

  // 8. Low-weight general CSS frequency fallback (kept very low so giant vendor bundles can't drown out real brand tokens)
  const allColorRegex = /#[0-9a-f]{3,8}\b|rgba?\([^)]+\)|hsla?\([^)]+\)/gi;
  let scannedCount = 0;
  while ((m = allColorRegex.exec(combinedCss)) !== null && scannedCount < 2500) {
    scannedCount++;
    addColorVote(m[0], 0.5, false);
  }

  // Cluster near-duplicate colors by Euclidean RGB distance
  const sortedEntries = Array.from(colorScores.entries())
    .map(([hex, entry]) => ({ hex, ...entry, hsl: rgbToHsl(entry.rgb) }))
    .sort((a, b) => b.score - a.score);

  const clusters: Array<{ hex: string; rgb: Rgb; hsl: Hsl; score: number; highSignal: boolean }> = [];
  for (const item of sortedEntries) {
    const match = clusters.find((c) => colorDistance(c.rgb, item.rgb) < 26);
    if (match) {
      match.score += item.score;
      if (item.highSignal) match.highSignal = true;
    } else {
      clusters.push({ ...item });
    }
  }
  // Prefer high-signal brand colors strongly over background CSS noise
  clusters.sort((a, b) => {
    const aRank = a.score * (a.highSignal ? 1.8 : 1);
    const bRank = b.score * (b.highSignal ? 1.8 : 1);
    return bRank - aRank;
  });

  // Filter chromatic brand accents (exclude near-whites, near-blacks, pure grays)
  const chromatic = clusters.filter(
    (c) => c.hsl.s >= 0.2 && c.hsl.l >= 0.12 && c.hsl.l <= 0.84
  );

  // Detect light vs. dark mode from explicit page background
  const isDark = explicitPageBg ? relativeLuminance(explicitPageBg) < 0.18 : false;

  // Synthesize refined pageBg, cardBg, borderColor, textPrimary, textMuted, headerBg, headerText
  const rawPrimaryHex = chromatic[0]?.hex || DEFAULT_DASHBOARD_THEME.accentPrimary;
  const rawPrimaryRgb = hexToRgb(rawPrimaryHex) || { r: 31, g: 107, b: 92 };

  let pageBg: string;
  let cardBg: string;
  let borderColor: string;
  let textPrimary: string;
  let textMuted: string;

  if (isDark) {
    const baseDark = explicitPageBg || { r: 14, g: 17, b: 23 };
    pageBg = rgbToHex(baseDark);
    const lifted =
      explicitCardBg && relativeLuminance(explicitCardBg) < 0.3 && colorDistance(explicitCardBg, baseDark) >= 10
        ? explicitCardBg
        : mixRgb(baseDark, { r: 255, g: 255, b: 255 }, 0.065);
    cardBg = rgbToHex(lifted);
    borderColor = rgbToHex(mixRgb(baseDark, { r: 255, g: 255, b: 255 }, 0.15));
    textPrimary =
      explicitTextPrimary && contrastRatio(explicitTextPrimary, lifted) >= 6.5
        ? rgbToHex(explicitTextPrimary)
        : '#F4F5F7';
    textMuted = '#9CA3AF';
  } else {
    // Respect the site's actual light background!
    // If the site uses a distinct warm/tinted light background (e.g. #FAF8F5, #F5F6F8), preserve it verbatim.
    // If it uses pure #FFFFFF or none, use a clean neutral #F6F7F9 canvas so crisp #FFFFFF cards pop like a real agency deck.
    const hasDistinctLightBg =
      explicitPageBg &&
      relativeLuminance(explicitPageBg) >= 0.78 &&
      relativeLuminance(explicitPageBg) < 0.992;
    const baseLight = hasDistinctLightBg && explicitPageBg
      ? explicitPageBg
      : mixRgb({ r: 247, g: 248, b: 250 }, rawPrimaryRgb, 0.02);
    pageBg = rgbToHex(baseLight);
    cardBg =
      explicitCardBg && relativeLuminance(explicitCardBg) >= 0.92
        ? rgbToHex(explicitCardBg)
        : '#FFFFFF';
    borderColor = rgbToHex(mixRgb({ r: 226, g: 230, b: 235 }, rawPrimaryRgb, 0.08));
    const cardRgb = hexToRgb(cardBg) || { r: 255, g: 255, b: 255 };
    textPrimary =
      explicitTextPrimary && contrastRatio(explicitTextPrimary, cardRgb) >= 6.5
        ? rgbToHex(explicitTextPrimary)
        : '#181C22';
    textMuted = '#5E6875';
  }

  const cardRgb = hexToRgb(cardBg) || { r: 255, g: 255, b: 255 };
  const pageRgb = hexToRgb(pageBg) || { r: 247, g: 248, b: 250 };
  const accentPrimary = ensureReadableAccent(rawPrimaryHex, cardRgb, isDark);

  // Determine authentic header banner color if the website has a distinct colored or dark header bar
  let headerBg: string | null = null;
  let headerText: string | null = null;
  if (explicitHeaderBg && colorDistance(explicitHeaderBg, pageRgb) >= 24) {
    const hdrLum = relativeLuminance(explicitHeaderBg);
    const hdrHsl = rgbToHsl(explicitHeaderBg);
    // Keep if dark header OR saturated brand header
    if (hdrLum < 0.35 || hdrHsl.s >= 0.25) {
      headerBg = rgbToHex(explicitHeaderBg);
      headerText =
        explicitHeaderText && contrastRatio(explicitHeaderText, explicitHeaderBg) >= 4.5
          ? rgbToHex(explicitHeaderText)
          : pickContrastingText(explicitHeaderBg);
    }
  }

  // Choose hue-distinct secondary accent (prefer real extracted secondary brand color!)
  const primaryHsl = rgbToHsl(hexToRgb(accentPrimary) || rawPrimaryRgb);
  const secondaryCandidate = chromatic.find(
    (c, idx) => idx > 0 && hueDistance(c.hsl.h, primaryHsl.h) >= 28
  );
  const rawSecondaryHex = secondaryCandidate
    ? secondaryCandidate.hex
    : rgbToHex(
        hslToRgb({
          h: (primaryHsl.h + 150) % 360,
          s: clamp(primaryHsl.s * 0.85, 0.38, 0.72),
          l: isDark ? 0.62 : 0.38,
        })
      );
  const accentSecondary = ensureReadableAccent(rawSecondaryHex, cardRgb, isDark);

  // Build 6-color harmonious chart palette anchored in the site's actual extracted brand colors
  const palette: string[] = [accentPrimary, accentSecondary];
  for (const c of chromatic) {
    if (palette.length >= 6) break;
    const candidateHex = ensureReadableAccent(c.hex, cardRgb, isDark);
    const candidateRgb = hexToRgb(candidateHex);
    if (!candidateRgb) continue;
    const tooClose = palette.some((existing) => {
      const eRgb = hexToRgb(existing);
      return eRgb ? colorDistance(eRgb, candidateRgb) < 40 : false;
    });
    if (!tooClose) palette.push(candidateHex);
  }

  const fallbackOffsets = [42, -42, 195, 115, 265];
  let offsetIdx = 0;
  while (palette.length < 6 && offsetIdx < fallbackOffsets.length) {
    const derived = rgbToHex(
      hslToRgb({
        h: (primaryHsl.h + fallbackOffsets[offsetIdx]) % 360,
        s: clamp(primaryHsl.s * 0.8, 0.4, 0.68),
        l: isDark ? 0.62 : 0.44,
      })
    );
    const adjusted = ensureReadableAccent(derived, cardRgb, isDark);
    if (!palette.includes(adjusted)) palette.push(adjusted);
    offsetIdx++;
  }
  while (palette.length < 6) {
    palette.push(DEFAULT_DASHBOARD_THEME.palette[palette.length % DEFAULT_DASHBOARD_THEME.palette.length]);
  }

  const typo = extractTypography(html, combinedCss);
  const borderRadius = detectBorderRadius(combinedCss);

  // Extract ranked logo candidates (using headerText or textPrimary for inline SVG currentColor)
  const svgInk = headerText || (isDark ? '#FFFFFF' : accentPrimary);
  const logoCandidates = extractLogoCandidates(html, url, brandName, svgInk);
  const topLogoUrl = logoCandidates[0]?.url || null;

  const theme: DashboardTheme = {
    presetId: `web:${url.hostname.replace(/^www\./i, '')}`,
    pageBg,
    cardBg,
    textPrimary,
    textMuted,
    borderColor,
    accentPrimary,
    accentSecondary,
    palette: palette.slice(0, 6),
    fontFamily: typo.fontFamily,
    borderRadius,
    cardStyle: isDark ? 'subtle' : 'elevated',
    headerBg: headerBg || undefined,
    headerText: headerText || undefined,
    customFontHeading: typo.headingFont || undefined,
    customFontBody: typo.bodyFont || undefined,
    googleFontsUrl: typo.googleFontsUrl || undefined,
    logoUrl: topLogoUrl || undefined,
    brandName: '',
    footerText: '',
    showHeader: true,
    showFooter: true,
  };

  return {
    theme,
    meta: {
      url: url.toString(),
      brandName,
      mode: isDark ? 'dark' : 'light',
      detectedColors: palette.slice(0, 6),
      fontFamily: typo.fontFamily,
      headingFont: typo.headingFont,
      bodyFont: typo.bodyFont,
      googleFontsUrl: typo.googleFontsUrl,
      headerBg,
      headerText,
      logoUrl: topLogoUrl,
      logoOriginalUrl: topLogoUrl && /^https?:\/\//i.test(topLogoUrl) ? topLogoUrl : null,
      stylesheetsScanned: stylesheets.length,
    },
    logoCandidates,
  };
}

// -----------------------------------------------------------------------------
// Live HTTP Scraper Entry Point (with Server-Side Logo Verification & Inlining)
// -----------------------------------------------------------------------------

async function fetchTextCapped(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  maxBytes: number
): Promise<string> {
  const res = await fetch(url, {
    headers,
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`Website responded with HTTP ${res.status}`);
  }
  const buf = await res.arrayBuffer();
  const sliced = buf.byteLength > maxBytes ? buf.slice(0, maxBytes) : buf;
  return new TextDecoder('utf-8', { fatal: false }).decode(sliced);
}

async function resolveWorkingLogo(
  candidates: LogoCandidate[],
  refererOrigin: string
): Promise<{ logoUrl: string | null; logoOriginalUrl: string | null }> {
  for (const cand of candidates.slice(0, 6)) {
    if (cand.url.startsWith('data:image/')) {
      return { logoUrl: cand.url, logoOriginalUrl: null };
    }
    try {
      normalizeAndValidateUrl(cand.url);
      const res = await fetch(cand.url, {
        headers: { ...IMAGE_HEADERS, Referer: refererOrigin },
        redirect: 'follow',
        signal: AbortSignal.timeout(4_500),
      });
      if (!res.ok) continue;

      const rawCt = (res.headers.get('content-type') || '').toLowerCase().split(';')[0].trim();
      const lowerUrl = cand.url.toLowerCase();
      let mime = rawCt;
      if (!mime.startsWith('image/')) {
        if (lowerUrl.includes('.svg')) mime = 'image/svg+xml';
        else if (lowerUrl.includes('.png')) mime = 'image/png';
        else if (lowerUrl.includes('.webp')) mime = 'image/webp';
        else if (lowerUrl.includes('.jpg') || lowerUrl.includes('.jpeg')) mime = 'image/jpeg';
        else if (lowerUrl.includes('.ico')) mime = 'image/x-icon';
        else continue;
      }

      const buf = await res.arrayBuffer();
      if (buf.byteLength < 32) continue;

      // Guard against HTML error pages masquerading with wrong MIME
      if (mime === 'image/svg+xml') {
        const preview = new TextDecoder('utf-8', { fatal: false }).decode(buf.slice(0, 512)).toLowerCase();
        if (!preview.includes('<svg')) continue;
      } else {
        const preview = new TextDecoder('utf-8', { fatal: false }).decode(buf.slice(0, 64)).trim().toLowerCase();
        if (preview.startsWith('<!doctype') || preview.startsWith('<html')) continue;
      }

      // Inline images <= 200 KB as base64 data URIs so they NEVER break in sandboxed iframes, hotlink guards, or PDF exports
      if (buf.byteLength <= 200_000) {
        const b64 = Buffer.from(buf).toString('base64');
        return {
          logoUrl: `data:${mime};base64,${b64}`,
          logoOriginalUrl: cand.url,
        };
      }

      // Larger verified image: keep direct verified HTTPS URL
      return {
        logoUrl: cand.url,
        logoOriginalUrl: cand.url,
      };
    } catch {
      // Try next candidate
    }
  }
  return { logoUrl: null, logoOriginalUrl: null };
}

export async function extractThemeFromWebsite(rawUrl: string): Promise<ExtractedThemeResult> {
  const url = normalizeAndValidateUrl(rawUrl);

  let html: string;
  try {
    html = await fetchTextCapped(url.toString(), FETCH_HEADERS, 10_000, 1_500_000);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Could not fetch ${url.hostname}: ${msg}`);
  }

  const cssUrls = extractStylesheetUrls(html, url);
  const settled = await Promise.allSettled(
    cssUrls.map(async (cssUrl) => {
      normalizeAndValidateUrl(cssUrl);
      return fetchTextCapped(cssUrl, CSS_HEADERS, 5_000, 450_000);
    })
  );

  const stylesheets = settled
    .filter((r): r is PromiseFulfilledResult<string> => r.status === 'fulfilled')
    .map((r) => r.value);

  const synthesized = synthesizeThemeFromSource({ url, html, stylesheets });

  // Verify and inline the best working logo candidate
  const resolvedLogo = await resolveWorkingLogo(synthesized.logoCandidates, url.origin);
  const finalLogoUrl = resolvedLogo.logoUrl || synthesized.meta.logoUrl;
  const finalOriginalUrl = resolvedLogo.logoOriginalUrl || synthesized.meta.logoOriginalUrl;

  return {
    theme: {
      ...synthesized.theme,
      logoUrl: finalLogoUrl || undefined,
    },
    meta: {
      ...synthesized.meta,
      logoUrl: finalLogoUrl,
      logoOriginalUrl: finalOriginalUrl,
    },
  };
}
