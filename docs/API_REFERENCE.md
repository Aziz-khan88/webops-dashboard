# Complete REST API & Webhook Reference

> **Navigation:** [Index](./INDEX.md) · [Architecture](./ARCHITECTURE.md) · [Database](./DATABASE.md) · [Security & Auth](./SECURITY_AUTH.md) · [Brand Scraping](./BRAND_MONITOR_SCRAPING.md) · [Monitoring & Jobs](./MONITORING_JOBS_INTEGRATIONS.md) · **API Reference** · [Frontend UI](./FRONTEND_UI.md) · [Scripts & Tests](./SCRIPTS_AND_TESTS.md)

All routes serialize errors consistently via [src/server/api/http.ts](../src/server/api/http.ts) (`AuthError` → `401`/`403`/`404`, `SsrfBlockedError` → `400`).

---

## 1. Authentication (`/api/auth/*`)

| Endpoint | Methods | Auth / Roles | File | Purpose |
| --- | --- | --- | --- | --- |
| `/api/auth/login` | `POST`, `DELETE` | Public (`POST`), Session (`DELETE`) | [login/route.ts](../src/app/api/auth/login/route.ts) | Email/password login (rate-limited) and logout cookie revocation. |
| `/api/auth/signup` | `POST` | Invite code required | [signup/route.ts](../src/app/api/auth/signup/route.ts) | Registers new developer account using workspace invite code. |
| `/api/auth/me` | `GET` | Session | [me/route.ts](../src/app/api/auth/me/route.ts) | Returns current authenticated user profile. |
| `/api/auth/switch-persona` | `POST` | Demo mode only | [switch-persona/route.ts](../src/app/api/auth/switch-persona/route.ts) | Switches local demo persona when enabled. |

---

## 2. Brand Social Scraping & Trustpilot Diffs (`/api/brands/*`)

See [BRAND_MONITOR_SCRAPING.md](./BRAND_MONITOR_SCRAPING.md) for engine internals.

| Endpoint | Methods | Roles | File | Purpose |
| --- | --- | --- | --- | --- |
| `/api/brands` | `GET` | Any authenticated | [brands/route.ts](../src/app/api/brands/route.ts) | Lists accessible brands with social summaries, 7d Trustpilot `+added`/`-removed` counts, KPI summary, and `scraperEngine` status. |
| `/api/brands/run-daily` | `POST` | `admin`, `developer` | [brands/run-daily/route.ts](../src/app/api/brands/run-daily/route.ts) | Queues batch `brand_trustpilot_check` and/or `brand_social_scrape` jobs across brands. |
| `/api/brands/[id]` | `GET`, `PATCH` | Read: any; Patch: `admin`, `developer` | [brands/[id]/route.ts](../src/app/api/brands/%5Bid%5D/route.ts) | Full brand detail (social links, 30 daily Trustpilot runs, active/removed reviews, diff events) + updates Trustpilot domain & toggles. |
| `/api/brands/[id]/social-scrape` | `POST` | `admin`, `developer` | [social-scrape/route.ts](../src/app/api/brands/%5Bid%5D/social-scrape/route.ts) | Runs deep multi-page social scrape + activity check (`deepMode: "auto" \| "browser" \| "http"`). |
| `/api/brands/[id]/social-links` | `POST`, `DELETE` | `admin`, `developer` | [social-links/route.ts](../src/app/api/brands/%5Bid%5D/social-links/route.ts) | Manually adds & verifies a social profile URL or deletes a tracked link (`?linkId=...`). |
| `/api/brands/[id]/trustpilot-check` | `POST` | `admin`, `developer` | [trustpilot-check/route.ts](../src/app/api/brands/%5Bid%5D/trustpilot-check/route.ts) | Runs immediate Trustpilot check (Official Business API v1 when configured, else public web) & added/removed diff. |
| `/api/brands/[id]/trustpilot-import` | `POST` | `admin`, `developer` | [trustpilot-import/route.ts](../src/app/api/brands/%5Bid%5D/trustpilot-import/route.ts) | Imports Trustpilot CSV/XLSX/JSON/HTML snapshot directly into the New Added / Old Removed diff engine. |

---

## 3. Overview, Clients & Websites (`/api/overview`, `/api/clients`, `/api/websites/*`)

| Endpoint | Methods | Roles | File | Purpose |
| --- | --- | --- | --- | --- |
| `/api/overview` | `GET` | Any authenticated | [overview/route.ts](../src/app/api/overview/route.ts) | Aggregated dashboard KPIs, charts, open incidents, renewals, and activity feed. |
| `/api/clients` | `GET`, `POST` | Read: any; Post: `admin`, `developer` | [clients/route.ts](../src/app/api/clients/route.ts) | Lists or creates Client Portfolios / In-House Brands. |
| `/api/websites` | `GET`, `POST` | Read: any; Post: `admin`, `developer` | [websites/route.ts](../src/app/api/websites/route.ts) | Filtered fleet listing (`q`, `platform`, `health`, `recordType`, `lifecycle`, `clientId`). |
| `/api/websites/onboard` | `POST` | `admin`, `developer` | [onboard/route.ts](../src/app/api/websites/onboard/route.ts) | Creates website, registers domain aliases, runs discovery & hosting match. |
| `/api/websites/bulk-lifecycle` | `POST` | `admin`, `developer` | [bulk-lifecycle/route.ts](../src/app/api/websites/bulk-lifecycle/route.ts) | Bulk updates website lifecycle (`active`, `client_left`, `paused`, `archived`). |
| `/api/websites/[id]` | `GET`, `PATCH`, `DELETE` | Read: any; Mutate: `admin`, `developer` | [websites/[id]/route.ts](../src/app/api/websites/%5Bid%5D/route.ts) | Website detail, field updates (with `manualLocked` provenance), environment editing, deletion. |
| `/api/websites/[id]/discover` | `POST` | `admin`, `developer` | [discover/route.ts](../src/app/api/websites/%5Bid%5D/discover/route.ts) | Re-runs public DNS/HTTP/TLS/RDAP discovery & hosting match. |
| `/api/websites/[id]/probe` | `POST` | `admin`, `developer` | [probe/route.ts](../src/app/api/websites/%5Bid%5D/probe/route.ts) | Runs an immediate live uptime probe + incident state update. |
| `/api/websites/[id]/resolve-host` | `POST` | `admin`, `developer` | [resolve-host/route.ts](../src/app/api/websites/%5Bid%5D/resolve-host/route.ts) | Resolves `ambiguous_review` or resumes `client_invite_required` hosting onboarding. |
| `/api/websites/[id]/sync-deployments` | `POST` | `admin`, `developer` | [sync-deployments/route.ts](../src/app/api/websites/%5Bid%5D/sync-deployments/route.ts) | Syncs live GitHub / Vercel commit SHAs for website environments. |
| `/api/websites/[id]/launch` | `POST` | Any (`viewer` = `site` only) | [launch/route.ts](../src/app/api/websites/%5Bid%5D/launch/route.ts) | Audits opening site/admin/hosting/registrar/repo portal in new tab (`portal_launch`). |
| `/api/websites/[id]/delegated-signin` | `POST` | `admin`, `developer`, `content_editor` | [delegated-signin/route.ts](../src/app/api/websites/%5Bid%5D/delegated-signin/route.ts) | Issues 60s single-use delegated sign-in ticket (`delegated_signin_issued`). |

---

## 4. Monitoring, Notifications, Tasks, Imports & Settings

| Endpoint | Methods | Roles | File | Purpose |
| --- | --- | --- | --- | --- |
| `/api/monitoring` | `GET`, `POST` | Read: any; Post: `admin`, `developer` | [monitoring/route.ts](../src/app/api/monitoring/route.ts) | Incidents, uptime checks, performance runs, renewals, and batch probe triggers. |
| `/api/notifications` | `GET`, `PATCH` | Any authenticated | [notifications/route.ts](../src/app/api/notifications/route.ts) | Lists notifications and marks individual/all notifications read. |
| `/api/tasks` | `GET`, `POST`, `PATCH` | Read: any; Mutate: `admin`, `developer`, `content_editor` | [tasks/route.ts](../src/app/api/tasks/route.ts) | Manages WordPress AI content tasks & ops maintenance tasks. |
| `/api/tasks/[id]/approve` | `POST` | `admin`, `developer`, `content_editor` | [approve/route.ts](../src/app/api/tasks/%5Bid%5D/approve/route.ts) | Approves & applies WP task with live revision conflict guard. |
| `/api/tasks/[id]/retry` | `POST` | `admin`, `developer`, `content_editor` | [retry/route.ts](../src/app/api/tasks/%5Bid%5D/retry/route.ts) | Retries a failed or conflicted WP AI task idempotently. |
| `/api/tasks/[id]/simulate-conflict` | `POST` | `admin`, `developer` | [simulate-conflict/route.ts](../src/app/api/tasks/%5Bid%5D/simulate-conflict/route.ts) | Mutates sandbox WP post revision to verify conflict-reapproval guard. |
| `/api/imports/sample` | `GET` | Any authenticated | [sample/route.ts](../src/app/api/imports/sample/route.ts) | Downloads sample XLSX/CSV migration template. |
| `/api/imports/preview` | `POST` | `admin`, `developer` | [preview/route.ts](../src/app/api/imports/preview/route.ts) | Parses uploaded spreadsheet, strips secret columns, returns column mapping & conflicts. |
| `/api/imports/commit` | `POST` | `admin`, `developer` | [commit/route.ts](../src/app/api/imports/commit/route.ts) | Commits previewed rows into `clients` / `websites` / `import_batches`. |
| `/api/settings` | `GET`, `PATCH`, `POST` | Read: any; Mutate: `admin` | [settings/route.ts](../src/app/api/settings/route.ts) | Provider integrations, invite code, webhook alert config & test alert dispatch. |

---

## 5. Health, Internal Worker, Webhooks & Local Sandboxes

| Endpoint | Methods | Auth | File | Purpose |
| --- | --- | --- | --- | --- |
| `/api/health` | `GET` | Public | [health/route.ts](../src/app/api/health/route.ts) | Live DB `SELECT 1` probe, DB driver, latency, and worker heartbeat for uptime/load balancers. |
| `/api/internal/worker/tick` | `POST` | `x-worker-secret` (constant-time) | [tick/route.ts](../src/app/api/internal/worker/tick/route.ts) | Executes one `runSchedulerTick()` cycle (used by [scripts/worker.ts](../scripts/worker.ts) in PGlite mode). |
| `/api/webhooks/wp-activity` | `POST` | `x-wp-webhook-secret` header | [wp-activity/route.ts](../src/app/api/webhooks/wp-activity/route.ts) | Receives WordPress login/post/plugin activity webhooks. |
| `/api/webhooks/trustpilot-snapshot` | `POST` | `x-trustpilot-webhook-secret` header | [trustpilot-snapshot/route.ts](../src/app/api/webhooks/trustpilot-snapshot/route.ts) | Receives automated daily Trustpilot review snapshots (Zapier/Make/n8n) and runs added/removed diffing. |
| `/api/sandbox/delegated/exchange` | `POST` | Single-use ticket | [exchange/route.ts](../src/app/api/sandbox/delegated/exchange/route.ts) | Exchanges 60s delegated ticket and logs `provider_confirmed_signin`. |
| `/api/sandbox/wp/[siteSlug]/wp-json/wp/v2/[...path]` | `GET`, `POST`, `PATCH`, `PUT` | Local sandbox | [wp/v2/[...path]/route.ts](../src/app/api/sandbox/wp/%5BsiteSlug%5D/wp-json/wp/v2/%5B...path%5D/route.ts) | DB-backed WordPress REST v2 test endpoint (`sandbox_wp_posts`). |

---

**Related Docs:** [SECURITY_AUTH.md](./SECURITY_AUTH.md) · [FRONTEND_UI.md](./FRONTEND_UI.md) · [BRAND_MONITOR_SCRAPING.md](./BRAND_MONITOR_SCRAPING.md)
