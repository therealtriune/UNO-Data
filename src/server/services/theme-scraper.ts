import { DEFAULT_DASHBOARD_THEME, type DashboardFontFamily, type DashboardTheme } from '../../shared/dashboards.js';

export interface ExtractedThemeResult {
  theme: DashboardTheme;
  meta: {
    url: string;
    brandName: string;
    mode: 'light' | 'dark';
    detectedColors: string[];
    fontFamily: DashboardFontFamily;
    logoUrl: string | null;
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
    // IPv6 literal — reject loopback, link-local, unique-local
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

function parseColorToken(raw: string): Rgb | null {
  const s = raw.trim().toLowerCase();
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

  return null;
}

function ensureReadableAccent(hex: string, surfaceBg: Rgb, isDark: boolean): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  if (contrastRatio(rgb, surfaceBg) >= 3.2) return rgbToHex(rgb);
  const hsl = rgbToHsl(rgb);
  let nextL = hsl.l;
  for (let i = 0; i < 12; i++) {
    nextL = isDark ? clamp(nextL + 0.05, 0.48, 0.78) : clamp(nextL - 0.05, 0.22, 0.55);
    const candidate = hslToRgb({ h: hsl.h, s: Math.max(hsl.s, 0.45), l: nextL });
    if (contrastRatio(candidate, surfaceBg) >= 3.4) {
      return rgbToHex(candidate);
    }
  }
  return rgbToHex(hslToRgb({ h: hsl.h, s: Math.max(hsl.s, 0.45), l: isDark ? 0.65 : 0.38 }));
}

// -----------------------------------------------------------------------------
// HTML & CSS Extraction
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

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

function getAttr(tag: string, name: string): string | null {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = re.exec(tag);
  return m ? decodeHtmlEntities(m[1] ?? m[2] ?? m[3] ?? '') : null;
}

function extractBrandName(html: string, baseUrl: URL): string {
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
    // Often brand name is the shortest clean segment (either first or last)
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

  // Fallback to humanized hostname
  const host = baseUrl.hostname.replace(/^www\./i, '');
  const stem = host.split('.')[0] || host;
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}

function extractLogoUrl(html: string, baseUrl: URL): string | null {
  // 1. Header/navbar logo <img> tags
  const imgTags = html.match(/<img\b[^>]*>/gi) || [];
  let bestImg: { url: string; score: number } | null = null;
  for (const tag of imgTags.slice(0, 80)) {
    const src = getAttr(tag, 'src') || getAttr(tag, 'data-src') || getAttr(tag, 'data-lazy-src');
    const url = resolveAssetUrl(src, baseUrl);
    if (!url) continue;
    const alt = (getAttr(tag, 'alt') || '').toLowerCase();
    const cls = (getAttr(tag, 'class') || '').toLowerCase();
    const id = (getAttr(tag, 'id') || '').toLowerCase();
    const lowerUrl = url.toLowerCase();

    if (/pixel|spacer|tracking|facebook\.com\/tr|doubleclick|analytics|1x1|avatar|badge|payment|visa|mastercard/.test(lowerUrl)) {
      continue;
    }

    let score = 0;
    if (/\blogo\b|brand-logo|site-logo|navbar-brand/.test(`${cls} ${id}`)) score += 30;
    if (/logo/.test(lowerUrl)) score += 24;
    if (/logo/.test(alt)) score += 18;
    if (/brand|header/.test(`${cls} ${id}`)) score += 8;
    if (lowerUrl.endsWith('.svg') || lowerUrl.includes('.svg?')) score += 10;
    if (lowerUrl.endsWith('.png') || lowerUrl.includes('.png?')) score += 5;
    if (/white|light|inverse/.test(lowerUrl)) score -= 3; // prefer full-color logo slightly

    if (score >= 18 && (!bestImg || score > bestImg.score)) {
      bestImg = { url, score };
    }
  }
  if (bestImg) return bestImg.url;

  // 2. Link icons (apple-touch-icon, high-res PNG/SVG icon)
  const linkTags = html.match(/<link\b[^>]*>/gi) || [];
  let bestIcon: { url: string; score: number } | null = null;
  for (const tag of linkTags) {
    const rel = (getAttr(tag, 'rel') || '').toLowerCase();
    if (!rel.includes('icon')) continue;
    const href = getAttr(tag, 'href');
    const url = resolveAssetUrl(href, baseUrl);
    if (!url) continue;
    let score = 5;
    if (rel.includes('apple-touch-icon')) score += 20;
    if (url.toLowerCase().includes('.svg')) score += 16;
    if (url.toLowerCase().includes('.png')) score += 10;
    const sizes = getAttr(tag, 'sizes') || '';
    const sizeNum = parseInt(sizes, 10);
    if (Number.isFinite(sizeNum) && sizeNum >= 120) score += 12;
    if (!bestIcon || score > bestIcon.score) {
      bestIcon = { url, score };
    }
  }
  if (bestIcon) return bestIcon.url;

  return null;
}

function extractStylesheetUrls(html: string, baseUrl: URL): string[] {
  const linkTags = html.match(/<link\b[^>]*>/gi) || [];
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const tag of linkTags) {
    const rel = (getAttr(tag, 'rel') || '').toLowerCase();
    if (!rel.includes('stylesheet')) continue;
    const href = getAttr(tag, 'href');
    const resolved = resolveAssetUrl(href, baseUrl);
    if (!resolved || seen.has(resolved)) continue;
    // Skip icon-only or font-only stylesheets when hunting colors (we inspect font links separately)
    if (/fonts\.googleapis\.com|font-awesome|fontawesome|bootstrap-icons/i.test(resolved)) continue;
    seen.add(resolved);
    urls.push(resolved);
    if (urls.length >= 4) break;
  }
  return urls;
}

function detectFontFamily(html: string, combinedCss: string): DashboardFontFamily {
  const fontSignals: string[] = [];

  // Google Fonts links
  const gfMatches = html.match(/fonts\.googleapis\.com\/css[^"'\s>]+/gi) || [];
  fontSignals.push(...gfMatches);

  // Heading and body font-family rules
  const ffRegex = /(?:body|html|h1|h2|:root)[^{}]{0,120}\{[^}]*?font-family\s*:\s*([^;}{]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = ffRegex.exec(combinedCss)) !== null) {
    fontSignals.push(m[1]);
  }
  const customFontVarRegex = /--[a-z0-9_-]*font[a-z0-9_-]*\s*:\s*([^;}{]+)/gi;
  while ((m = customFontVarRegex.exec(combinedCss)) !== null) {
    fontSignals.push(m[1]);
  }

  const joined = fontSignals.join(' ').toLowerCase();
  if (!joined) return 'sans';

  if (/jetbrains|fira\s*code|space\s*mono|ibm\s*plex\s*mono|roboto\s*mono|source\s*code/i.test(joined)) {
    return 'mono';
  }
  if (
    /playfair|merriweather|lora|cormorant|baskerville|garamond|fraunces|dm\s*serif|crimson|bodoni|editorial|georgia|times\s*new\s*roman|libre\s*caslon|source\s*serif/i.test(
      joined
    )
  ) {
    return 'editorial';
  }
  if (
    /montserrat|poppins|futura|outfit|space\s*grotesk|proxima\s*nova|raleway|dm\s*sans|manrope|jost|urbanist|sora|circular|quicksand|nunito/i.test(
      joined
    )
  ) {
    return 'geometric';
  }
  return 'sans';
}

function detectBorderRadius(combinedCss: string): number {
  const radii: number[] = [];
  const regex = /(?:card|btn|button|panel|box|modal|input)[^{}]{0,80}\{[^}]*?border-radius\s*:\s*(\d+(?:\.\d+)?)px/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(combinedCss)) !== null) {
    const val = parseFloat(m[1]);
    if (val >= 0 && val <= 28) radii.push(val);
    if (radii.length >= 30) break;
  }
  if (radii.length === 0) return 12;
  radii.sort((a, b) => a - b);
  const median = radii[Math.floor(radii.length / 2)];
  const stepped = Math.round(clamp(median, 4, 20) / 2) * 2;
  return stepped;
}

// -----------------------------------------------------------------------------
// Core Theme Synthesis (pure function — easy to unit test!)
// -----------------------------------------------------------------------------

export function synthesizeThemeFromSource(input: {
  url: URL;
  html: string;
  stylesheets: string[];
}): ExtractedThemeResult {
  const { url, html, stylesheets } = input;
  const brandName = extractBrandName(html, url);
  const logoUrl = extractLogoUrl(html, url);

  const inlineStyles = (html.match(/<style\b[^>]*>([\s\S]*?)<\/style>/gi) || [])
    .map((s) => s.replace(/^<style\b[^>]*>|<\/style>$/gi, ''))
    .join('\n');
  const combinedCss = `${inlineStyles}\n${stylesheets.join('\n')}`;

  // Track weighted color votes
  const colorScores = new Map<string, { rgb: Rgb; score: number }>();
  const addColorVote = (raw: string, weight: number) => {
    const rgb = parseColorToken(raw);
    if (!rgb) return;
    const hex = rgbToHex(rgb);
    const existing = colorScores.get(hex);
    if (existing) {
      existing.score += weight;
    } else {
      colorScores.set(hex, { rgb, score: weight });
    }
  };

  // 1. Meta theme-color / tile color (highest brand signal)
  const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of metaTags) {
    const name = (getAttr(tag, 'name') || '').toLowerCase();
    if (name === 'theme-color' || name === 'msapplication-tilecolor') {
      const content = getAttr(tag, 'content');
      if (content) addColorVote(content, 40);
    }
  }

  // 2. CSS custom properties (--primary, --brand, --accent, --secondary, --bg, --surface, etc.)
  let explicitPageBg: Rgb | null = null;
  let explicitTextPrimary: Rgb | null = null;
  const varRegex = /(--[a-z0-9_-]+)\s*:\s*([^;}{]+);/gi;
  let m: RegExpExecArray | null;
  while ((m = varRegex.exec(combinedCss)) !== null) {
    const varName = m[1].toLowerCase();
    const val = m[2].trim();
    const rgb = parseColorToken(val);
    if (!rgb) continue;

    if (/primary|brand|accent|cta|highlight|theme|main|hero/.test(varName)) {
      addColorVote(val, 26);
    } else if (/secondary|link|button|badge|teal|coral|gold|blue|green|red|purple/.test(varName)) {
      addColorVote(val, 16);
    } else if (/^--(bg|page-bg|background|site-bg|body-bg)/.test(varName) && !explicitPageBg) {
      explicitPageBg = rgb;
    } else if (/^--(text|ink|foreground|body-color)/.test(varName) && !explicitTextPrimary) {
      explicitTextPrimary = rgb;
    } else {
      addColorVote(val, 4);
    }
  }

  // 3. Body / HTML background & text color rules
  const bodyRuleRegex = /(?:^|[}\s,])(?:html|body)\s*\{([^}]*)\}/gi;
  while ((m = bodyRuleRegex.exec(combinedCss)) !== null) {
    const decls = m[1];
    const bgMatch = /background(?:-color)?\s*:\s*(#[0-9a-f]{3,8}|rgba?\([^)]+\)|hsla?\([^)]+\))/i.exec(decls);
    if (bgMatch && !explicitPageBg) {
      explicitPageBg = parseColorToken(bgMatch[1]);
    }
    const textMatch = /(?:^|[;\s])color\s*:\s*(#[0-9a-f]{3,8}|rgba?\([^)]+\)|hsla?\([^)]+\))/i.exec(decls);
    if (textMatch && !explicitTextPrimary) {
      explicitTextPrimary = parseColorToken(textMatch[1]);
    }
  }

  // 4. High-signal UI selectors (buttons, headers, navs, links, headings)
  const uiRuleRegex =
    /(?:button|\.btn|\.cta|header|nav|\.hero|h1|h2|a:hover|a\b)[^{}]{0,90}\{([^}]*)\}/gi;
  while ((m = uiRuleRegex.exec(combinedCss)) !== null) {
    const decls = m[1];
    const tokens = decls.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]+\)|hsla?\([^)]+\)/gi) || [];
    for (const tok of tokens) addColorVote(tok, 6);
  }

  // 5. General CSS color frequency (capped to stay fast on giant bundles)
  const allColorRegex = /#[0-9a-f]{3,8}\b|rgba?\([^)]+\)|hsla?\([^)]+\)/gi;
  let scannedCount = 0;
  while ((m = allColorRegex.exec(combinedCss)) !== null && scannedCount < 4000) {
    scannedCount++;
    addColorVote(m[0], 1);
  }

  // Cluster near-duplicate colors by Euclidean RGB distance
  const sortedEntries = Array.from(colorScores.entries())
    .map(([hex, entry]) => ({ hex, ...entry, hsl: rgbToHsl(entry.rgb) }))
    .sort((a, b) => b.score - a.score);

  const clusters: Array<{ hex: string; rgb: Rgb; hsl: Hsl; score: number }> = [];
  for (const item of sortedEntries) {
    const match = clusters.find((c) => colorDistance(c.rgb, item.rgb) < 28);
    if (match) {
      match.score += item.score;
    } else {
      clusters.push({ ...item });
    }
  }
  clusters.sort((a, b) => b.score - a.score);

  // Filter chromatic brand accents (exclude near-whites, near-blacks, pure grays)
  const chromatic = clusters.filter(
    (c) => c.hsl.s >= 0.22 && c.hsl.l >= 0.14 && c.hsl.l <= 0.82
  );

  // Detect light vs. dark mode from explicit page background
  const isDark = explicitPageBg ? relativeLuminance(explicitPageBg) < 0.16 : false;

  // Synthesize refined pageBg, cardBg, borderColor, textPrimary, textMuted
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
    const lifted = mixRgb(baseDark, { r: 255, g: 255, b: 255 }, 0.06);
    cardBg = rgbToHex(lifted);
    borderColor = rgbToHex(mixRgb(baseDark, { r: 255, g: 255, b: 255 }, 0.14));
    textPrimary =
      explicitTextPrimary && contrastRatio(explicitTextPrimary, lifted) >= 7
        ? rgbToHex(explicitTextPrimary)
        : '#F4F5F7';
    textMuted = '#9CA3AF';
  } else {
    // Use site's light background if genuinely light & clean, else subtle 3.5% tint of primary brand color
    const lightTint = mixRgb({ r: 255, g: 255, b: 255 }, rawPrimaryRgb, 0.045);
    const hasCustomWarmBg =
      explicitPageBg &&
      relativeLuminance(explicitPageBg) >= 0.82 &&
      relativeLuminance(explicitPageBg) < 0.992;
    const baseLight = hasCustomWarmBg && explicitPageBg ? explicitPageBg : lightTint;
    pageBg = rgbToHex(baseLight);
    cardBg = '#FFFFFF';
    borderColor = rgbToHex(mixRgb({ r: 229, g: 231, b: 235 }, rawPrimaryRgb, 0.12));
    const cardRgb = { r: 255, g: 255, b: 255 };
    textPrimary =
      explicitTextPrimary && contrastRatio(explicitTextPrimary, cardRgb) >= 7
        ? rgbToHex(explicitTextPrimary)
        : '#1B1D22';
    textMuted = '#64707D';
  }

  const cardRgb = hexToRgb(cardBg) || { r: 255, g: 255, b: 255 };
  const accentPrimary = ensureReadableAccent(rawPrimaryHex, cardRgb, isDark);

  // Choose hue-distinct secondary accent
  const primaryHsl = rgbToHsl(hexToRgb(accentPrimary) || rawPrimaryRgb);
  const secondaryCandidate = chromatic.find(
    (c, idx) => idx > 0 && hueDistance(c.hsl.h, primaryHsl.h) >= 32
  );
  const rawSecondaryHex = secondaryCandidate
    ? secondaryCandidate.hex
    : rgbToHex(
        hslToRgb({
          h: (primaryHsl.h + 150) % 360,
          s: clamp(primaryHsl.s * 0.88, 0.38, 0.72),
          l: isDark ? 0.62 : 0.36,
        })
      );
  const accentSecondary = ensureReadableAccent(rawSecondaryHex, cardRgb, isDark);

  // Build 6-color harmonious chart palette
  const palette: string[] = [accentPrimary, accentSecondary];
  for (const c of chromatic) {
    if (palette.length >= 6) break;
    const candidateHex = ensureReadableAccent(c.hex, cardRgb, isDark);
    const candidateRgb = hexToRgb(candidateHex);
    if (!candidateRgb) continue;
    const tooClose = palette.some((existing) => {
      const eRgb = hexToRgb(existing);
      return eRgb ? colorDistance(eRgb, candidateRgb) < 42 : false;
    });
    if (!tooClose) palette.push(candidateHex);
  }

  // Fill remaining palette slots with balanced brand-adjacent tones
  const fallbackOffsets = [45, -45, 195, 110, 270];
  let offsetIdx = 0;
  while (palette.length < 6 && offsetIdx < fallbackOffsets.length) {
    const derived = rgbToHex(
      hslToRgb({
        h: (primaryHsl.h + fallbackOffsets[offsetIdx]) % 360,
        s: clamp(primaryHsl.s * 0.82, 0.42, 0.7),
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

  const fontFamily = detectFontFamily(html, combinedCss);
  const borderRadius = detectBorderRadius(combinedCss);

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
    fontFamily,
    borderRadius,
    cardStyle: isDark ? 'subtle' : 'elevated',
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
      fontFamily,
      logoUrl,
      stylesheetsScanned: stylesheets.length,
    },
  };
}

// -----------------------------------------------------------------------------
// Live HTTP Scraper Entry Point
// -----------------------------------------------------------------------------

async function fetchTextCapped(url: string, headers: Record<string, string>, timeoutMs: number, maxBytes: number): Promise<string> {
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

export async function extractThemeFromWebsite(rawUrl: string): Promise<ExtractedThemeResult> {
  const url = normalizeAndValidateUrl(rawUrl);

  let html: string;
  try {
    html = await fetchTextCapped(url.toString(), FETCH_HEADERS, 10_000, 1_200_000);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Could not fetch ${url.hostname}: ${msg}`);
  }

  const cssUrls = extractStylesheetUrls(html, url);
  const settled = await Promise.allSettled(
    cssUrls.map(async (cssUrl) => {
      // Re-validate stylesheet URL against SSRF rules
      normalizeAndValidateUrl(cssUrl);
      return fetchTextCapped(cssUrl, CSS_HEADERS, 5_000, 350_000);
    })
  );

  const stylesheets = settled
    .filter((r): r is PromiseFulfilledResult<string> => r.status === 'fulfilled')
    .map((r) => r.value);

  return synthesizeThemeFromSource({ url, html, stylesheets });
}
