# System Architecture & Request Lifecycle

> **Navigation:** [Index](./INDEX.md) · **Architecture** · [Database](./DATABASE.md) · [Security & Auth](./SECURITY_AUTH.md) · [Brand Scraping](./BRAND_MONITOR_SCRAPING.md) · [Monitoring & Jobs](./MONITORING_JOBS_INTEGRATIONS.md) · [API Reference](./API_REFERENCE.md) · [Frontend UI](./FRONTEND_UI.md) · [Scripts & Tests](./SCRIPTS_AND_TESTS.md)

---

## 1. High-Level Request & Worker Flow

```mermaid
flowchart LR
  Browser["Browser UI (React 19)"] --> Proxy["src/proxy.ts (Session Cookie Gate)"]
  Proxy --> Pages["Next.js App Router Pages"]
  Proxy --> API["src/app/api/**/route.ts"]
  API --> Auth["security/auth.ts (RBAC + Access Groups)"]
  Auth --> Engines["Server Engines (monitoring, brands, onboarding, wp, imports)"]
  Engines --> SSRF["security/ssrf.ts (DoH + IP Pinning)"]
  Engines --> DB["db/index.ts (PostgreSQL or PGlite)"]
  Boot["src/instrumentation.ts"] --> Worker["jobs/queue.ts (15s Scheduler Tick)"]
  Worker --> Engines
  Worker --> DB
```

---

## 2. Entry Points & Runtime Bootstrap

| File | Role |
| --- | --- |
| [next.config.ts](../next.config.ts) | Configures Turbopack CSS loader, optional Docker `standalone` output (`NEXT_STANDALONE=true`), global security headers, and `serverExternalPackages` (`@electric-sql/pglite`, `pg`, `pino`, `xlsx`, `cheerio`, `fast-xml-parser`, `playwright-core`). |
| [src/instrumentation.ts](../src/instrumentation.ts) | Runs once on Node.js server boot (`register()`). Applies DB migrations (`runMigrations`), seeds demo data if empty (`seedDemoData`), syncs core team members (`syncCoreTeamMembers`), and starts an in-process 15-second scheduler loop when `EMBEDDED_WORKER !== "false"`. |
| [src/server/config/env.ts](../src/server/config/env.ts) | Centralized Zod-validated server environment parser (`getServerEnv`) with strict bounds for DB pool sizing, timeouts, logging, and worker flags. |
| [src/server/logging/logger.ts](../src/server/logging/logger.ts) | Pino structured JSON logger (`createLogger`, `safeLogPayload`) with automatic secret redaction for tokens, cookies, passwords, and API keys. |
| [src/app/error.tsx](../src/app/error.tsx), [global-error.tsx](../src/app/global-error.tsx), [not-found.tsx](../src/app/not-found.tsx), [loading.tsx](../src/app/loading.tsx) | Branded Next.js App Router runtime error boundaries, 404 fallback, and root loading state. |
| [src/proxy.ts](../src/proxy.ts) | Next.js 16 proxy middleware. Allows `/login`, `/signup`, `/api/*`, `/sandbox/*`, and static assets; redirects any unauthenticated browser route without the `opspulse_session` cookie to `/login?next=...`. |
| [src/server/api/http.ts](../src/server/api/http.ts) | Shared API error serializer (`apiErrorResponse`): logs redacted structured errors via Pino and maps `AuthError` → `401/403/404`, `ValidationError` → `400`, `SsrfBlockedError` → `400` (`code: "SSRF_BLOCKED"`), and general errors → `400`. |
| [src/server/activity.ts](../src/server/activity.ts) | Central audit logger (`logActivity`) that redacts secrets via [redaction.ts](../src/server/security/redaction.ts) before writing to `activity_logs`. |
| [Dockerfile](../Dockerfile) & [docker-compose.yml](../docker-compose.yml) | Multi-stage non-root production container (`node:22-bookworm-slim` + `.venv` Python `trustpilot-scraper` + `/api/health` `HEALTHCHECK`) and 1-command Postgres 16 + OpsPulse stack. |

---

## 3. Environment Configuration ([.env.example](../.env.example))

| Variable | Default / Behavior | Used By |
| --- | --- | --- |
| `DATABASE_URL` | `pglite://.data/pgdata` (or `postgres://...`) | [db/index.ts](../src/server/db/index.ts) |
| `DB_POOL_MAX`, `DB_IDLE_TIMEOUT_MS`, `DB_CONNECT_TIMEOUT_MS` | `15`, `30000`, `8000` (PostgreSQL pool tuning) | [config/env.ts](../src/server/config/env.ts), [db/index.ts](../src/server/db/index.ts) |
| `SESSION_SECRET` | Local dev fallback secret | [security/auth.ts](../src/server/security/auth.ts) |
| `WORKER_SECRET` | Shared secret for `/api/internal/worker/tick` | [scripts/worker.ts](../scripts/worker.ts), [tick/route.ts](../src/app/api/internal/worker/tick/route.ts) |
| `APP_URL` | `http://localhost:3000` | Alert links, sandbox base URLs |
| `EMBEDDED_WORKER` | `true` (set `false` in multi-instance prod) | [instrumentation.ts](../src/instrumentation.ts) |
| `LOG_LEVEL` | `info` (`silent` in tests) | [logger.ts](../src/server/logging/logger.ts) |
| `NEXT_STANDALONE` | `false` (`true` inside Docker builds) | [next.config.ts](../next.config.ts), [Dockerfile](../Dockerfile) |
| `PLAYWRIGHT_EXECUTABLE_PATH` | Auto-detects Chrome/Edge locally | [scraperEngine.ts](../src/server/brands/scraperEngine.ts) |
| `DISABLE_PLAYWRIGHT_SCRAPER` | `false` (set `true` to disable browser renders) | [scraperEngine.ts](../src/server/brands/scraperEngine.ts) |
| `DISABLE_PYTHON_TRUSTPILOT`, `OPSPULSE_PYTHON_PATH` | Auto-detects `.venv` Python runtime | [trustpilotPython.ts](../src/server/brands/trustpilotPython.ts) |
| `GITHUB_TOKEN`, `VERCEL_TOKEN`, `VERCEL_TEAM_ID` | Optional read-only deployment sync | [deployments.ts](../src/server/integrations/deployments.ts) |
| `GEMINI_API_KEY` | Optional AI copy generation for WP tasks | [wordpress.ts](../src/server/integrations/wordpress.ts) |
| `PAGESPEED_API_KEY` | Optional Lighthouse PSI performance checks | [monitoring/engine.ts](../src/server/monitoring/engine.ts) |
| `ALERT_WEBHOOK_URL` | Optional Slack / Discord / Generic webhook | [monitoring/engine.ts](../src/server/monitoring/engine.ts) |
| `WP_ACTIVITY_WEBHOOK_SECRET` | Authenticates incoming WP activity webhooks | [wp-activity/route.ts](../src/app/api/webhooks/wp-activity/route.ts) |
| `VAULT_SECRET_*` | Resolves opaque `vault://...` refs at runtime | [security/vault.ts](../src/server/security/vault.ts) |

---

## 4. Clean Project Directory Structure

```text
webops-dashboard/
├── .github/workflows/ci.yml      # GitHub Actions CI (lint, typecheck, docs:check, test, build)
├── Dockerfile & docker-compose.yml # Multi-stage production container + PostgreSQL 16 stack
├── docs/                         # Interconnected AI & developer documentation (11 files)
├── scripts/                      # DB migrations, seed, worker, doc-link check, Python TP bridge
├── tests/                        # Isolated in-memory PGlite Vitest suites (acceptance, brands, security)
└── src/
    ├── instrumentation.ts        # Boot migrations, seed, team sync, embedded worker & graceful shutdown
    ├── proxy.ts                  # Session cookie gate middleware
    ├── app/                      # Next.js App Router pages, API routes, error/loading/not-found guards
    ├── components/               # Modular UI components (shell/, brands/, overview/, charts/, tasks/)
    └── server/
        ├── config/env.ts         # Zod-validated typed server configuration
        ├── logging/logger.ts     # Pino structured JSON logger + secret redaction
        ├── api/                  # HTTP error responder & Zod request validation helpers
        ├── db/                   # Drizzle schema, idempotent migrations, pooled driver, seed, teamSync
        ├── security/             # Sessions, RBAC, access groups, rate limiting, SSRF, secrets, vault
        ├── brands/               # Deep scraper, social checker, Python bridge & modular trustpilot/
        ├── monitoring/           # Uptime probes, incidents, renewals & alert dispatch
        ├── jobs/                 # PostgreSQL background queue & 15s/24h scheduler
        ├── onboarding/           # Website discovery & company hosting matcher
        ├── imports/              # XLSX/CSV inventory importer
        └── integrations/         # Git/Vercel deployment sync & WordPress AI workflow
```

---

## 5. Coding Conventions for AI Agents

1. **Always update both `schema.ts` and `migrate.ts`** when changing DB structure (see [DATABASE.md](./DATABASE.md)).
2. **Every external HTTP fetch MUST pass through `safePublicFetch()` or `fetchPageDeep()`** so SSRF protection and IP pinning are never bypassed (see [SECURITY_AUTH.md](./SECURITY_AUTH.md)).
3. **Never write secrets into DB columns, logs, or job payloads** — use opaque vault refs (`vault://...`) and `redactSecrets()`.
4. **In local PGlite mode**, avoid running concurrent Node processes directly against `.data/pgdata`; drive ticks via `POST /api/internal/worker/tick` or stop `next dev` before running direct DB scripts.
5. **Windows PowerShell**: use `npm.cmd` and `npx.cmd` instead of bare `npm`/`npx`.

---

**Related Docs:** [DATABASE.md](./DATABASE.md) · [SECURITY_AUTH.md](./SECURITY_AUTH.md) · [API_REFERENCE.md](./API_REFERENCE.md)
