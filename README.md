# OpsPulse — Internal Website Operations Dashboard

Internal developer operations dashboard for managing client & in-house websites, hosting ownership, domain/SSL/hosting renewals, deployment visibility, monitoring incidents, and approval-gated WordPress AI content tasks.

## Stack

- **Framework**: Next.js 16 (App Router, TypeScript, Tailwind CSS)
- **Database**: PostgreSQL via Drizzle ORM (`pg` for external `postgres://` or zero-install `@electric-sql/pglite` persisted to `.data/pgdata` by default)
- **Deep Scraping**: `cheerio` + `playwright-core` (headless Chrome/Edge) + `fast-xml-parser` + optional Python `trustpilot-scraper` bridge (`requirements.txt`)
- **Observability & Validation**: `pino` structured JSON logging with secret redaction + `zod` request validation
- **Background Jobs & Scheduler**: PostgreSQL `background_jobs` + `scheduler_state` (`src/instrumentation.ts` embedded worker + standalone `scripts/worker.ts`)
- **CI & Containers**: GitHub Actions (`.github/workflows/ci.yml`), multi-stage `Dockerfile`, `docker-compose.yml`, `/api/health`
- **Testing**: Vitest (`tests/acceptance.test.ts`, `tests/brands-monitor.test.ts`, `tests/security-hardening.test.ts`)

## Documentation Map (AI & Developer Readable)

All codebase documentation lives in [`docs/`](./docs/INDEX.md) and cross-links every subsystem, table, API route, and UI page:

- **[docs/INDEX.md](./docs/INDEX.md)** — Master Codebase Map & "Where do I edit X?" lookup table
- **[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)** — Bootstrap (`instrumentation.ts`), proxy auth gate, env vars & coding rules
- **[docs/DATABASE.md](./docs/DATABASE.md)** — Dual PostgreSQL/PGlite driver, all 24 tables, migrations, team sync & queries
- **[docs/SECURITY_AUTH.md](./docs/SECURITY_AUTH.md)** — Session auth, RBAC roles, access groups, SSRF guard & opaque vault refs
- **[docs/BRAND_MONITOR_SCRAPING.md](./docs/BRAND_MONITOR_SCRAPING.md)** — Cheerio + Playwright + XML deep social scraper & daily Trustpilot added/removed diff engine
- **[docs/MONITORING_JOBS_INTEGRATIONS.md](./docs/MONITORING_JOBS_INTEGRATIONS.md)** — Uptime probes, incidents, renewals, job queue, discovery, XLSX import, WordPress AI & Git/Vercel sync
- **[docs/API_REFERENCE.md](./docs/API_REFERENCE.md)** — Complete REST API, internal worker & webhook index
- **[docs/FRONTEND_UI.md](./docs/FRONTEND_UI.md)** — All App Router pages, `AppShell` navigation & reusable components
- **[docs/SCRIPTS_AND_TESTS.md](./docs/SCRIPTS_AND_TESTS.md)** — CLI scripts, standalone worker & Vitest test coverage
- **[AGENTS.md](./AGENTS.md)** — AI agent onboarding & Next.js 16 rules

## Quick Start (Zero-Config Local Mode)

> Note on Windows PowerShell with Restricted script execution policy: use `npm.cmd` and `npx.cmd` instead of bare `npm` / `npx`.

1. Copy `.env.example` to `.env` (optional — defaults to embedded PostgreSQL at `.data/pgdata` and labeled demo mode):
   ```powershell
   Copy-Item .env.example .env
   ```
2. Install dependencies:
   ```powershell
   npm.cmd install
   ```
3. Run PostgreSQL schema migrations:
   ```powershell
   npm.cmd run db:migrate
   ```
4. Seed labeled synthetic demo data (4 RBAC users, 5 clients/brands, 4 hosting accounts, 10 websites, incidents, tasks, sandbox WP posts):
   ```powershell
   npm.cmd run db:seed
   ```
5. Start the web app (includes embedded scheduler heartbeat when `EMBEDDED_WORKER=true`):
   ```powershell
   npm.cmd run dev
   ```
6. Optional standalone worker process (use in production with `postgres://...`, or alongside `npm.cmd run dev` to drive `/api/internal/worker/tick`):
   ```powershell
   npm.cmd run worker
   ```

## Commands

- `npm.cmd run db:migrate` — Apply idempotent PostgreSQL DDL migrations
- `npm.cmd run db:seed` — Seed demo records (`--force` to reset & re-seed)
- `npm.cmd run dev` — Start Next.js dev server at `http://localhost:3000`
- `npm.cmd run worker` — Run persistent background worker
- `npm.cmd test` — Run automated Vitest test suites (25 tests)
- `npm.cmd run lint` — Run ESLint
- `npm.cmd run typecheck` — Run strict TypeScript check (`tsc --noEmit`)
- `npm.cmd run docs:check` — Verify all internal Markdown links across `docs/`
- `npm.cmd run build` — Run production TypeScript + Next.js build

## Docker Production Quick Start

```bash
cp .env.example .env
# Set strong SESSION_SECRET, WORKER_SECRET, and POSTGRES_PASSWORD in .env
docker compose up -d --build
# Health probe: curl http://localhost:3000/api/health
```

## Setup & Verification Checklist

### Verified Live / End-to-End in Local Workspace
- [x] **PostgreSQL Registry, RBAC & Access Groups**: Server-enforced `Admin`, `Developer`, `Content Editor`, and `Viewer` roles + per-group isolation (`403` on unauthorized mutations and restricted groups).
- [x] **Public Discovery & SSRF Guard**: HTTP/DNS/TLS/RDAP lookups with private/local IP & redirect blocking (`127.0.0.1`, `169.254.169.254`, `localhost`, RFC1918) and manual field locking.
- [x] **Company Hosting Match & Client Onboarding**: Unambiguous match auto-link, ambiguous match review queue, and client-owned missing invite resume flow.
- [x] **XLSX/CSV Spreadsheet Migration**: Column mapping, duplicate conflict resolution, idempotent re-imports, `Needs Vault Link` tracking, and automatic secret-column stripping.
- [x] **Portal Launch vs. Delegated Sign-In**: Distinct `portal_launch` vs. `provider_confirmed_signin` audit events via the local single-use 60s delegated test provider (`/sandbox/delegated-portal`).
- [x] **Monitoring, Incidents & Renewals**: 2-consecutive-failure incident confirmation, single-incident recovery timeline, fault-isolated probes, 30/14/7d deduplicated renewal reminders, and `Unknown` missing-date visibility.
- [x] **WordPress AI Drafts & Revision-Conflict Guard**: Local WordPress REST v2 sandbox (`/api/sandbox/wp/...`) creating idempotent drafts with live previews and blocking apply (`conflict_reapproval_required`) if a post revision changes during review.
- [x] **Brand Social Scraping & Daily Trustpilot Diffs**: Deep multi-page Cheerio + Playwright + `fast-xml-parser` social link & activity verification plus daily Trustpilot snapshot diffing (`+added`, `-removed`, `reappeared`) with anti-bot baseline protection (`/brands`).

### Requires Company Configuration for Live Production
- [ ] **External PostgreSQL**: Set `DATABASE_URL=postgres://...` and `EMBEDDED_WORKER=false` (run `npm.cmd run worker` as a separate process).
- [ ] **Company SSO / Strict Auth**: Set `REQUIRE_EXPLICIT_LOGIN=true`, `ALLOW_DEMO_PERSONA_SWITCH=false`, and a strong `SESSION_SECRET`.
- [ ] **Read-Only Deployment Sync**: Configure `GITHUB_TOKEN`, `VERCEL_TOKEN` (+ optional `VERCEL_TEAM_ID`), `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_REGION`.
- [ ] **Live WordPress & Vault Secrets**: Configure per-site `wpApiBaseUrl` + `serviceVaultRef` (`VAULT_SECRET_*` env vars or company vault integration) and `WP_ACTIVITY_WEBHOOK_SECRET`.
- [ ] **AI & Performance APIs**: Configure `GEMINI_API_KEY` (optional AI copy generation), `PAGESPEED_API_KEY` (Google Lighthouse PSI), and `ALERT_WEBHOOK_URL` (Slack/Teams alerts).
