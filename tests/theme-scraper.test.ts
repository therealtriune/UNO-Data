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

  it('extracts light brand palette, header banner, editorial serif font, corner radius, and applies logo without autopopulating text fields', () => {
    const url = new URL('https://keckmedicine.org/');
    const html = `
      <!doctype html>
      <html>
        <head>
          <title>Keck Medicine of USC | Academic Medical Center</title>
          <meta property="og:site_name" content="Keck Medicine of USC" />
          <meta name="theme-color" content="#990000" />
          <link href="https://fonts.googleapis.com/css2?family=Merriweather:wght@400;700&family=Open+Sans:wght@400;600" rel="stylesheet" />
        </head>
        <body>
          <header class="site-header">
            <a href="/"><img class="site-logo" src="/assets/keck-logo.svg" alt="Keck Medicine Logo" /></a>
          </header>
        </body>
      </html>
    `;
    const css = `
      :root {
        --wp--preset--color--cyan-bluish-gray: #abb8c3;
        --bs-blue: #0d6efd;
        --brand-primary: #990000;
        --brand-secondary: #FFCC00;
        --page-bg: #FAF8F5;
      }
      body { background-color: var(--page-bg); color: #1A1A1A; font-family: 'Open Sans', sans-serif; }
      h1 { font-family: 'Merriweather', Georgia, serif; }
      header.site-header { background-color: #990000; color: #FFFFFF; }
      .card { border-radius: 10px; }
      .social-fb { color: #1877F2; }
    `;

    const result = synthesizeThemeFromSource({ url, html, stylesheets: [css] });
    expect(result.meta.mode).toBe('light');
    expect(result.meta.brandName).toBe('Keck Medicine of USC');
    expect(result.meta.logoUrl).toBe('https://keckmedicine.org/assets/keck-logo.svg');
    expect(result.theme.logoUrl).toBe('https://keckmedicine.org/assets/keck-logo.svg');
    expect(result.theme.accentPrimary).toBe('#990000');
    expect(result.theme.headerBg).toBe('#990000');
    expect(result.theme.headerText).toBe('#FFFFFF');
    expect(result.theme.pageBg).toBe('#FAF8F5');
    expect(result.theme.fontFamily).toBe('editorial');
    expect(result.meta.headingFont).toBe('Merriweather');
    expect(result.meta.bodyFont).toBe('Open Sans');
    expect(result.meta.googleFontsUrl).toContain('fonts.googleapis.com');
    expect(result.theme.borderRadius).toBe(10);
    expect(result.theme.palette.length).toBe(6);
    // Still never autopopulate Header Brand Name or Footer Text on the theme object
    expect(result.theme.brandName).toBe('');
    expect(result.theme.footerText).toBe('');
  });

  it('extracts inline SVG header logos and resolves CSS var() dark mode backgrounds', () => {
    const url = new URL('https://nightstudio.co/');
    const html = `
      <html>
        <head>
          <title>Night Studio | Creative Agency</title>
          <link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600" rel="stylesheet" />
        </head>
        <body>
          <header>
            <a href="/">
              <svg class="brand-logo" viewBox="0 0 120 32" width="120" height="32">
                <rect width="28" height="28" fill="#22D3EE" />
                <path d="M40 8 L60 24" stroke="currentColor" stroke-width="3" />
              </svg>
            </a>
          </header>
        </body>
      </html>
    `;
    const css = `
      :root {
        --site-bg: #0B0F19;
        --accent-primary: 34 211 238;
        --accent-secondary: #A855F7;
      }
      body { background: var(--site-bg); color: #F9FAFB; font-family: 'Montserrat', sans-serif; }
      .btn { background: rgb(var(--accent-primary)); border-radius: 16px; }
    `;

    const result = synthesizeThemeFromSource({ url, html, stylesheets: [css] });
    expect(result.meta.mode).toBe('dark');
    expect(result.theme.pageBg).toBe('#0B0F19');
    expect(result.theme.fontFamily).toBe('geometric');
    expect(result.theme.borderRadius).toBe(16);
    expect(result.theme.palette.length).toBe(6);
    expect(result.theme.logoUrl).toMatch(/^data:image\/svg\+xml;base64,/);
  });

  it('falls back to JSON-LD Organization logo when header has no img or svg logo', () => {
    const url = new URL('https://acmehealth.com/');
    const html = `
      <html>
        <head>
          <script type="application/ld+json">
            {"@context":"https://schema.org","@type":"Organization","name":"Acme Health","logo":{"@type":"ImageObject","url":"https://acmehealth.com/static/brand-mark.png"}}
          </script>
        </head>
        <body class="bg-[#F4F6F9]">
          <header class="bg-[#0F2C59] text-white"><span>Acme Health</span></header>
        </body>
      </html>
    `;

    const result = synthesizeThemeFromSource({ url, html, stylesheets: [] });
    expect(result.meta.brandName).toBe('Acme Health');
    expect(result.theme.logoUrl).toBe('https://acmehealth.com/static/brand-mark.png');
    expect(result.theme.headerBg).toBe('#0F2C59');
    expect(result.theme.headerText).toBe('#FFFFFF');
    expect(result.theme.pageBg).toBe('#F4F6F9');
  });
});
