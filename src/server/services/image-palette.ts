import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

export interface ImageRgb {
  r: number;
  g: number;
  b: number;
}

export interface ImageColorCluster {
  hex: string;
  rgb: ImageRgb;
  h: number;
  s: number;
  l: number;
  pct: number; // 0..1 share of sampled non-transparent pixels
}

export interface ImagePaletteAnalysis {
  chromatic: ImageColorCluster[];
  darks: ImageColorCluster[];
  lights: ImageColorCluster[];
  neutrals: ImageColorCluster[];
  all: ImageColorCluster[];
  darkShare: number;
  lightShare: number;
  pixelCount: number;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function rgbToHex({ r, g, b }: ImageRgb): string {
  const h = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`.toUpperCase();
}

function rgbToHsl({ r, g, b }: ImageRgb): { h: number; s: number; l: number } {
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

function colorDist(a: ImageRgb, b: ImageRgb): number {
  return Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2);
}

function hexToRgbSimple(hex: string): ImageRgb | null {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) ? null : { r, g, b };
  }
  if (clean.length === 6 || clean.length === 8) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) ? null : { r, g, b };
  }
  return null;
}

function analyzeRgbaPixels(data: Uint8Array | Buffer, width: number, height: number): ImagePaletteAnalysis {
  const totalPixels = Math.max(1, width * height);
  // Stride sample up to ~12,000 pixels for fast (<15ms) accurate quantization
  const targetSamples = 12_000;
  const stride = Math.max(1, Math.floor(totalPixels / targetSamples));

  const buckets = new Map<number, { rSum: number; gSum: number; bSum: number; count: number }>();
  let sampledCount = 0;
  let darkCount = 0;
  let lightCount = 0;

  for (let p = 0; p < totalPixels; p += stride) {
    const idx = p * 4;
    const a = data[idx + 3];
    if (a !== undefined && a < 140) continue; // skip transparent pixels
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    sampledCount++;

    // 5-bit per channel quantization key (32x32x32 color cube)
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.rSum += r;
      bucket.gSum += g;
      bucket.bSum += b;
      bucket.count++;
    } else {
      buckets.set(key, { rSum: r, gSum: g, bSum: b, count: 1 });
    }

    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    if (lum < 0.2) darkCount++;
    else if (lum > 0.82) lightCount++;
  }

  if (sampledCount === 0) {
    return { chromatic: [], darks: [], lights: [], neutrals: [], all: [], darkShare: 0, lightShare: 0, pixelCount: 0 };
  }

  // Convert buckets to sorted centroid candidates
  const rawClusters = Array.from(buckets.values())
    .map((b) => {
      const rgb: ImageRgb = {
        r: Math.round(b.rSum / b.count),
        g: Math.round(b.gSum / b.count),
        b: Math.round(b.bSum / b.count),
      };
      return { rgb, count: b.count };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 120);

  // Merge nearby color clusters (preserve the dominant centroid color!)
  const merged: Array<{ rgb: ImageRgb; count: number }> = [];
  for (const item of rawClusters) {
    const match = merged.find((c) => colorDist(c.rgb, item.rgb) < 34);
    if (match) {
      match.count += item.count;
    } else {
      merged.push({ ...item });
    }
  }

  const all: ImageColorCluster[] = merged
    .sort((a, b) => b.count - a.count)
    .map((c) => {
      const hsl = rgbToHsl(c.rgb);
      return {
        hex: rgbToHex(c.rgb),
        rgb: c.rgb,
        h: hsl.h,
        s: hsl.s,
        l: hsl.l,
        pct: c.count / sampledCount,
      };
    });

  // Classify clusters
  const chromatic = all
    .filter((c) => c.s >= 0.25 && c.l >= 0.12 && c.l <= 0.82 && c.pct >= 0.004)
    .sort((a, b) => {
      // Weight by coverage * saturation boost so bold brand colors beat tiny anti-aliased fringes
      const scoreA = Math.sqrt(a.pct) * (0.6 + a.s * 0.9);
      const scoreB = Math.sqrt(b.pct) * (0.6 + b.s * 0.9);
      return scoreB - scoreA;
    });

  const darks = all.filter((c) => c.l < 0.2 && c.s < 0.45 && c.pct >= 0.02);
  const lights = all.filter((c) => c.l > 0.82 && c.s < 0.35 && c.pct >= 0.02);
  const neutrals = all.filter((c) => c.s < 0.25 && c.l >= 0.2 && c.l <= 0.82 && c.pct >= 0.02);

  return {
    chromatic,
    darks,
    lights,
    neutrals,
    all,
    darkShare: darkCount / sampledCount,
    lightShare: lightCount / sampledCount,
    pixelCount: sampledCount,
  };
}

function analyzeSvgColors(svgText: string): ImagePaletteAnalysis {
  const counts = new Map<string, { rgb: ImageRgb; count: number }>();
  const re = /(?:fill|stroke|stop-color)\s*[:=]\s*["']?(#[0-9a-f]{3,8}|rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+[^)]*\))/gi;
  let m: RegExpExecArray | null;
  let total = 0;

  while ((m = re.exec(svgText)) !== null) {
    const raw = m[1].trim();
    let rgb: ImageRgb | null = null;
    if (raw.startsWith('#')) {
      rgb = hexToRgbSimple(raw);
    } else {
      const rm = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(raw);
      if (rm) rgb = { r: Number(rm[1]), g: Number(rm[2]), b: Number(rm[3]) };
    }
    if (!rgb) continue;
    const hex = rgbToHex(rgb);
    total++;
    const existing = counts.get(hex);
    if (existing) existing.count++;
    else counts.set(hex, { rgb, count: 1 });
  }

  if (total === 0) {
    return { chromatic: [], darks: [], lights: [], neutrals: [], all: [], darkShare: 0, lightShare: 0, pixelCount: 0 };
  }

  const all: ImageColorCluster[] = Array.from(counts.entries())
    .sort((a, b) => b[1].count - a[1].count)
    .map(([hex, entry]) => {
      const hsl = rgbToHsl(entry.rgb);
      return { hex, rgb: entry.rgb, h: hsl.h, s: hsl.s, l: hsl.l, pct: entry.count / total };
    });

  const chromatic = all.filter((c) => c.s >= 0.22 && c.l >= 0.12 && c.l <= 0.84);
  const darks = all.filter((c) => c.l < 0.22 && c.s < 0.45);
  const lights = all.filter((c) => c.l > 0.82 && c.s < 0.35);
  const neutrals = all.filter((c) => c.s < 0.22 && c.l >= 0.22 && c.l <= 0.82);

  return {
    chromatic,
    darks,
    lights,
    neutrals,
    all,
    darkShare: darks.reduce((s, c) => s + c.pct, 0),
    lightShare: lights.reduce((s, c) => s + c.pct, 0),
    pixelCount: total,
  };
}

/**
 * Decodes JPEG, PNG, or SVG buffers in pure JavaScript and extracts dominant brand colors.
 */
export function extractColorsFromImageBuffer(buf: Buffer, mimeType: string): ImagePaletteAnalysis | null {
  try {
    const mime = mimeType.toLowerCase().split(';')[0].trim();

    if (mime === 'image/svg+xml' || buf.slice(0, 256).toString('utf-8').toLowerCase().includes('<svg')) {
      return analyzeSvgColors(buf.toString('utf-8'));
    }

    // Detect PNG by magic bytes (89 50 4E 47) or MIME
    if (mime === 'image/png' || (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47)) {
      const decoded = PNG.sync.read(buf);
      return analyzeRgbaPixels(decoded.data, decoded.width, decoded.height);
    }

    // Detect JPEG by magic bytes (FF D8) or MIME
    if (mime === 'image/jpeg' || mime === 'image/jpg' || (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8)) {
      const decoded = jpeg.decode(buf, { useTArray: true, maxMemoryUsageInMB: 64 });
      return analyzeRgbaPixels(decoded.data, decoded.width, decoded.height);
    }

    return null;
  } catch {
    return null;
  }
}

export function extractColorsFromDataUri(dataUri: string): ImagePaletteAnalysis | null {
  const m = /^data:([^;,]+);base64,(.+)$/i.exec(dataUri.trim());
  if (!m) return null;
  const mime = m[1];
  const buf = Buffer.from(m[2], 'base64');
  return extractColorsFromImageBuffer(buf, mime);
}
