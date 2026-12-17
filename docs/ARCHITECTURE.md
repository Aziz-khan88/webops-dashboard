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
| [next.config.ts](../next.config.ts) | Configures Turbopack CSS loader and marks native/server-only packages (`@electric-sql/pglite`, `pg`, `xlsx`, `cheerio`, `fast-xml-parser`, `playwright-core`) as `serverExternalPackages`. |
| [src/instrumentation.ts](../src/instrumentation.ts) | Runs once on Node.js server boot (`register()`). Applies DB migrations (`runMigrations`), seeds demo data if empty (`seedDemoData`), syncs core team members (`syncCoreTeamMembers`), and starts an in-process 15-second scheduler loop when `EMBEDDED_WORKER !== "false"`. |
| [src/proxy.ts](../src/proxy.ts) | Next.js 16 proxy middleware. Allows `/login`, `/signup`, `/api/*`, `/sandbox/*`, and static assets; redirects any unauthenticated browser route without the `opspulse_session` cookie to `/login?next=...`. |
| [src/server/api/http.ts](../src/server/api/http.ts) | Shared API error serializer (`apiErrorResponse`): maps `AuthError` → `401/403/404`, `SsrfBlockedError` → `400` (`code: "SSRF_BLOCKED"`), and general errors → `400`. |
| [src/server/activity.ts](../src/server/activity.ts) | Central audit logger (`logActivity`) that redacts secrets via [redaction.ts](../src/server/security/redaction.ts) before writing to `activity_logs`. |

---

## 3. Environment Configuration ([.env.example](../.env.example))

| Variable | Default / Behavior | Used By |
| --- | --- | --- |
| `DATABASE_URL` | `pglite://.data/pgdata` (or `postgres://...`) | [db/index.ts](../src/server/db/index.ts) |
| `SESSION_SECRET` | Local dev fallback secret | [security/auth.ts](../src/server/security/auth.ts) |
| `WORKER_SECRET` | Shared secret for `/api/internal/worker/tick` | [scripts/worker.ts](../scripts/worker.ts), [tick/route.ts](../src/app/api/internal/worker/tick/route.ts) |
| `APP_URL` | `http://localhost:3000` | Alert links, sandbox base URLs |
| `EMBEDDED_WORKER` | `true` (set `false` in multi-instance prod) | [instrumentation.ts](../src/instrumentation.ts) |
| `PLAYWRIGHT_EXECUTABLE_PATH` | Auto-detects Chrome/Edge locally | [scraperEngine.ts](../src/server/brands/scraperEngine.ts) |
| `DISABLE_PLAYWRIGHT_SCRAPER` | `false` (set `true` to disable browser renders) | [scraperEngine.ts](../src/server/brands/scraperEngine.ts) |
| `GITHUB_TOKEN`, `VERCEL_TOKEN`, `VERCEL_TEAM_ID` | Optional read-only deployment sync | [deployments.ts](../src/server/integrations/deployments.ts) |
| `GEMINI_API_KEY` | Optional AI copy generation for WP tasks | [wordpress.ts](../src/server/integrations/wordpress.ts) |
| `PAGESPEED_API_KEY` | Optional Lighthouse PSI performance checks | [monitoring/engine.ts](../src/server/monitoring/engine.ts) |
| `ALERT_WEBHOOK_URL` | Optional Slack / Discord / Generic webhook | [monitoring/engine.ts](../src/server/monitoring/engine.ts) |
| `WP_ACTIVITY_WEBHOOK_SECRET` | Authenticates incoming WP activity webhooks | [wp-activity/route.ts](../src/app/api/webhooks/wp-activity/route.ts) |
| `VAULT_SECRET_*` | Resolves opaque `vault://...` refs at runtime | [security/vault.ts](../src/server/security/vault.ts) |

---

## 4. Coding Conventions for AI Agents

1. **Always update both `schema.ts` and `migrate.ts`** when changing DB structure (see [DATABASE.md](./DATABASE.md)).
2. **Every external HTTP fetch MUST pass through `safePublicFetch()` or `fetchPageDeep()`** so SSRF protection and IP pinning are never bypassed (see [SECURITY_AUTH.md](./SECURITY_AUTH.md)).
3. **Never write secrets into DB columns, logs, or job payloads** — use opaque vault refs (`vault://...`) and `redactSecrets()`.
4. **In local PGlite mode**, avoid running concurrent Node processes directly against `.data/pgdata`; drive ticks via `POST /api/internal/worker/tick` or stop `next dev` before running direct DB scripts.
5. **Windows PowerShell**: use `npm.cmd` and `npx.cmd` instead of bare `npm`/`npx`.

---

**Related Docs:** [DATABASE.md](./DATABASE.md) · [SECURITY_AUTH.md](./SECURITY_AUTH.md) · [API_REFERENCE.md](./API_REFERENCE.md)
