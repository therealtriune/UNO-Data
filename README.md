# UNO Data — Self-Hosted Marketing ETL, AI Dashboards & MCP Server

A full-stack TypeScript marketing & analytics ETL platform, interactive AI Dashboard Studio, and MCP server designed to replace Windsor.ai subscriptions with a self-hosted, Railway-ready agency stack.

## Features

- **34 Live Data Source Connectors (36 Total, including 2 Coming Soon)** (OAuth 2.0, API Token / Service Account, and 90-day Sandbox Demo Mode):
  - **Paid Media & DSP:** Meta Ads (Marketing API v22.0 + custom conversion/lead/attribution mapping), Google Ads (API v26 GAQL), Microsoft Ads (Bing), TikTok Ads, LinkedIn Ads, Pinterest Ads, Snapchat Ads, Reddit Ads, Apple Ads, AdRoll, StackAdapt, ChatGPT Ads, Display & Video 360 (DV360), The Trade Desk, plus Amazon Ads & Amazon DSP *(Coming Soon)*
  - **Analytics, SEO & Organic:** Google Analytics 4 (GA4 Data API), Google Search Console, Instagram & Facebook Organic (Graph API v22.0), LinkedIn Organic, TikTok Organic, YouTube Analytics, Google Business Profile, Siteimprove, Google Sheets (source)
  - **Commerce & Email:** Shopify, WooCommerce, Stripe, Klaviyo, Mailchimp, Salesforce Marketing Cloud (SFMC)
  - **CRM & Call Attribution:** HubSpot, Salesforce, CallRail, Invoca, CallTrackingMetrics
- **Windsor-Compatible Unified REST API + Multi-Currency FX & Rollups:**
  - `GET /api/v1/all`, `GET /api/v1/:connector`, and `GET /api/v1/breakdowns`
  - Supports `Authorization: Bearer <key>` or `x-api-key` headers (`?api_key=` is disabled by default unless `ALLOW_QUERY_API_KEY=true`), `date_preset`, `date_from`/`date_to`, `fields`, `group_by`, `select_accounts`, `select_clients`, `reporting_currency` (automatic FX normalization across multi-currency ad accounts via daily ECB rates), and `format=json|csv|ndjson`
  - Deduplicated multi-day period rollups (`metrics_period_rollups`) for non-additive metrics (`reach`, `users`) from Meta Ads & GA4
  - Computes derived metrics (`roas`, `ctr`, `link_ctr`, `cpc`, `cpm`, `cpa`, `cpl`, `conversion_rate`, `engagement_rate`, `aov`) on the fly
- **AI Dashboard Studio & Shareable Client Portals:**
  - Live-data AI HTML Dashboard generator (Claude, OpenAI, Gemini, OpenRouter, Perplexity, Custom) rendered in a strict CSP (`connect-src 'none'`; note `img-src https:` remains permitted for external brand logos) sandboxed iframe backed by `/api/public/dashboards/:slug/sdk`
  - Public, salted-passcode, or email-OTP gated client portals with rate limiting and brute-force lockout
- **Native MCP Server (`/mcp`):**
  - Streamable HTTP Model Context Protocol server for Claude, ChatGPT, and Cursor with scope-enforced read/sync/dashboard tools
- **4 Built-In Destinations (Full 63-Column Warehouse Parity):**
  - **Google Sheets:** Direct Google Sheets API v4 push (replace/append) AND `=IMPORTDATA(...)` formula generator
  - **Looker Studio:** Ready-to-deploy Google Apps Script Community Connector (`apps-script/looker-studio-connector/Code.gs`) supporting `metrics` + `breakdowns` datasets, `client_name`, and `Authorization: Bearer` headers
  - **PostgreSQL / Supabase / Neon:** Auto-DDL & schema evolution across all 63 metrics/dimensions, safe date-range transactional replace, and composite-key `ON CONFLICT DO UPDATE` upserts
  - **Google BigQuery:** Native RS256 Service Account JWT + multipart NDJSON Load Jobs across all 63 columns with schema addition and date-range scoped replace
- **HA Scheduled Sync Engine:**
  - Embedded `node-cron` scheduler plus standalone `npm run worker` entrypoint protected by PostgreSQL advisory locks (`pg_try_advisory_lock`) so multi-replica deploys never run duplicate syncs, plus daily FX rate refresh and proactive 7-day OAuth token-expiry alerts.
- **Enterprise Security:**
  - AES-256-GCM encrypted credentials at rest (fail-closed `ENCRYPTION_KEY` in production), SHA-256 hashed API keys with granular scopes (`read`, `mcp:read`, `sync:write`, `dashboards:write`, `admin`) and `allowed_clients`/`allowed_accounts` isolation, DNS-verified SSRF protection, OAuth CSRF state protection, and rate-limited auth endpoints.

---

## Quick Start (Local Development)

```bash
npm install
npm run dev
```

- Web UI: `http://localhost:5173`
- API Server: `http://localhost:3001`
- No database setup is needed locally — when `DATABASE_URL` is unset, UNO Data runs embedded PostgreSQL (`PGlite`) persisted to `./data/pglite`.

---

## Deploying to Railway

1. Create a new Railway project from this GitHub repository (uses the included [`Dockerfile`](./Dockerfile) and [`railway.json`](./railway.json)).
2. Add a **PostgreSQL** service in Railway so `DATABASE_URL` is injected automatically.
3. Configure required environment variables:
   - `APP_URL=https://<your-railway-domain>.up.railway.app`
   - `ENCRYPTION_KEY` (generate via `openssl rand -hex 32` — required in production)
   - `ADMIN_PASSWORD` (locks the web UI and management API)
   - *(Optional)* `SYNC_ALERT_WEBHOOK_URL` (Slack/Discord webhook for sync failure & expiring OAuth token alerts)
   - *(Optional)* `META_GRAPH_VERSION` (defaults to `v22.0`)
4. Add OAuth credentials only for the platforms you want to connect via OAuth (see `.env.example` or **Settings > OAuth Developer App Setup** in the UI for exact redirect URIs).
5. *(Optional)* To run the cron scheduler in a separate Railway worker service, set `ENABLE_EMBEDDED_WORKER=false` on the web service and start a second service with `npm run worker`.

---

## Migrating from Windsor.ai URLs

Replace:
```
https://connectors.windsor.ai/all?api_key=OLD_KEY&date_preset=last_30d&fields=date,source,campaign,spend,clicks,revenue
```

With:
```
https://<your-domain>/api/v1/all?date_preset=last_30d&reporting_currency=USD&fields=date,source,client_name,campaign,spend,clicks,revenue
# Pass header: Authorization: Bearer YOUR_UNO_KEY
```

For Google Sheets (requires `ALLOW_QUERY_API_KEY=true` or use the Apps Script / Sheets destination push instead):
```excel
=IMPORTDATA("https://<your-domain>/api/v1/all?api_key=YOUR_UNO_KEY&date_preset=last_30d&reporting_currency=USD&fields=date,source,campaign,spend,clicks,conversions,revenue,roas&format=csv")
```

## Scripts

- `npm run dev` — Run Express API and Vite dev server together
- `npm run build` — Build frontend bundle (`dist/web`) and server JS (`dist/server`)
- `npm start` — Run production server (serves API + SPA + embedded scheduler)
- `npm run worker` — Run standalone cron sync worker
- `npm run typecheck` — Run TypeScript checks across web and server
- `npm test` — Run Vitest unit & integration test suite