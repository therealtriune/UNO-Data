import { describe, expect, it } from 'vitest';
import { normalizeAndValidateUrl, synthesizeThemeFromSource } from '../src/server/services/theme-scraper.js';

describe('Website brand theme scraper', () => {
  it('validates public URLs and blocks private/internal SSRF addresses', () => {
    expect(normalizeAndValidateUrl('keckmedicine.org').toString()).toBe('https://keckmedicine.org/');
    expect(normalizeAndValidateUrl('https://spokenmedspa.com/services').hostname).toBe('spokenmedspa.com');

    expect(() => normalizeAndValidateUrl('http://localhost:3001')).toThrow();
    expect(() => normalizeAndValidateUrl('http://127.0.0.1/admin')).toThrow();
    expect(() => normalizeAndValidateUrl('http://169.254.169.254/latest/meta-data')).toThrow();
    expect(() => normalizeAndValidateUrl('http://postgres.railway.internal')).toThrow();
  });

  it('extracts light brand palette, editorial serif font, corner radius, and optional logo without autopopulating brand text', () => {
    const url = new URL('https://keckmedicine.org/');
    const html = `
      <!doctype html>
      <html>
        <head>
          <title>Keck Medicine of USC | Academic Medical Center</title>
          <meta property="og:site_name" content="Keck Medicine of USC" />
          <meta name="theme-color" content="#990000" />
          <link href="https://fonts.googleapis.com/css2?family=Merriweather:wght@400;700" rel="stylesheet" />
        </head>
        <body>
          <header><img class="site-logo" src="/assets/keck-logo.svg" alt="Keck Medicine Logo" /></header>
        </body>
      </html>
    `;
    const css = `
      :root {
        --brand-primary: #990000;
        --brand-secondary: #FFCC00;
        --page-bg: #FAF8F5;
      }
      body { background-color: #FAF8F5; color: #1A1A1A; font-family: 'Merriweather', Georgia, serif; }
      .card { border-radius: 10px; }
    `;

    const result = synthesizeThemeFromSource({ url, html, stylesheets: [css] });
    expect(result.meta.mode).toBe('light');
    expect(result.meta.brandName).toBe('Keck Medicine of USC');
    expect(result.meta.logoUrl).toBe('https://keckmedicine.org/assets/keck-logo.svg');
    expect(result.theme.fontFamily).toBe('editorial');
    expect(result.theme.borderRadius).toBe(10);
    expect(result.theme.palette.length).toBe(6);
    // Must never autopopulate Header Brand Name, Footer Text, or Logo on the theme object
    expect(result.theme.brandName).toBe('');
    expect(result.theme.footerText).toBe('');
    expect(result.theme.logoUrl).toBeUndefined();
  });

  it('detects dark-mode sites and builds a readable high-contrast dark palette', () => {
    const url = new URL('https://nightstudio.co/');
    const html = `
      <html>
        <head>
          <title>Night Studio — Creative Agency</title>
          <link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600" rel="stylesheet" />
        </head>
        <body></body>
      </html>
    `;
    const css = `
      :root { --accent-primary: #22D3EE; --accent-secondary: #A855F7; }
      body { background: #0B0F19; color: #F9FAFB; font-family: 'Montserrat', sans-serif; }
      .btn { background: #22D3EE; border-radius: 16px; }
    `;

    const result = synthesizeThemeFromSource({ url, html, stylesheets: [css] });
    expect(result.meta.mode).toBe('dark');
    expect(result.theme.pageBg).toBe('#0B0F19');
    expect(result.theme.fontFamily).toBe('geometric');
    expect(result.theme.borderRadius).toBe(16);
    expect(result.theme.palette.length).toBe(6);
  });
});
