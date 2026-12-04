# UNO Data — Self-Hosted Windsor.ai Replacement

A full-stack TypeScript marketing & analytics ETL platform designed to replace Windsor.ai subscriptions with a self-hosted, Railway-ready service.

## Features

- **9 Built-In Data Source Connectors** (OAuth 2.0, API Token / Service Account, and 90-day Sandbox Demo Mode):
  - **Paid Media:** Meta / Facebook Ads (Marketing API v21.0), Google Ads (API v18 GAQL), TikTok Ads (Business API v1.3), LinkedIn Ads (Marketing REST API)
  - **Analytics:** Google Analytics 4 (GA4 Data API v1beta)
  - **Commerce & Billing:** Shopify (Admin REST API), Stripe (Charges & Invoices)
  - **CRM:** HubSpot (CRM v3 Deals), Salesforce (REST SOQL v61.0)
- **Windsor-Compatible Unified REST API:**
  - `GET /api/v1/all` and `GET /api/v1/:connector`
  - Supports `api_key`, `date_preset` (`last_7d`, `last_30d`, `last_90d`, `this_month`, `last_month`, etc.), `date_from`/`date_to`, `fields`, `group_by`, `select_accounts`, and `format=json|csv|ndjson`
  - Computes derived metrics (`roas`, `ctr`, `cpc`, `cpm`, `cpa`, `conversion_rate`, `aov`) on the fly
- **4 Built-In Destinations:**
  - **Google Sheets:** Direct Google Sheets API v4 push (replace/append) AND zero-auth `=IMPORTDATA(".../api/v1/all?...&format=csv")` formula generator
  - **Looker Studio:** Ready-to-deploy Google Apps Script Community Connector (`apps-script/looker-studio-connector/Code.gs`)
  - **PostgreSQL / Supabase / Neon:** Auto-DDL + batched composite-key `ON CONFLICT DO UPDATE` upserts
  - **Google BigQuery:** Native RS256 Service Account JWT + multipart NDJSON Load Jobs with auto-schema
- **Scheduled Sync Engine:** Embedded `node-cron` scheduler plus standalone `npm run worker` entrypoint for horizontal scaling on Railway.
- **Security:** AES-256-GCM encrypted credentials at rest, SHA-256 hashed API keys, OAuth CSRF state protection, and optional `ADMIN_PASSWORD` dashboard lock.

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
   - `ENCRYPTION_KEY` (generate via `openssl rand -hex 32`)
   - `ADMIN_PASSWORD` (locks the web UI and management API)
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
https://<your-domain>/api/v1/all?api_key=YOUR_UNO_KEY&date_preset=last_30d&fields=date,source,campaign,spend,clicks,revenue
```

For Google Sheets:
```excel
=IMPORTDATA("https://<your-domain>/api/v1/all?api_key=YOUR_UNO_KEY&date_preset=last_30d&fields=date,source,campaign,spend,clicks,conversions,revenue,roas&format=csv")
```

## Scripts

- `npm run dev` — Run Express API and Vite dev server together
- `npm run build` — Build frontend bundle (`dist/web`) and server JS (`dist/server`)
- `npm start` — Run production server (serves API + SPA + embedded scheduler)
- `npm run worker` — Run standalone cron sync worker
- `npm run typecheck` — Run TypeScript checks across web and server
- `npm test` — Run Vitest unit & integration test suite