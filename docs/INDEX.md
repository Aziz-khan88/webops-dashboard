# OpsPulse — Master Codebase Map (AI & Developer Index)

> **Start here.** Every `.md` file in this repository links to this hub and cross-links to related modules so both AI coding assistants and human developers can navigate the entire codebase without guessing.

```mermaid
flowchart TD
  ROOT["README.md / AGENTS.md"] --> INDEX["docs/INDEX.md (This Hub)"]
  INDEX --> ARCH["docs/ARCHITECTURE.md"]
  INDEX --> DB["docs/DATABASE.md"]
  INDEX --> SEC["docs/SECURITY_AUTH.md"]
  INDEX --> BRAND["docs/BRAND_MONITOR_SCRAPING.md"]
  INDEX --> MON["docs/MONITORING_JOBS_INTEGRATIONS.md"]
  INDEX --> API["docs/API_REFERENCE.md"]
  INDEX --> UI["docs/FRONTEND_UI.md"]
  INDEX --> TEST["docs/SCRIPTS_AND_TESTS.md"]

  ARCH <--> DB
  ARCH <--> SEC
  BRAND <--> MON
  BRAND <--> DB
  API <--> SEC
  API <--> UI
  MON <--> TEST
```

---

## Documentation Graph (All Connected `.md` Files)

| Document | What It Explains | Primary Code Paths |
| --- | --- | --- |
| [README.md](../README.md) | Quick start, local commands, production checklist | Root config, `package.json` |
| [AGENTS.md](../AGENTS.md) | AI agent rules (Next.js 16 + OpsPulse codebase conventions) | Entire repo |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | App bootstrap, proxy middleware, runtime modes, env vars | `src/instrumentation.ts`, `src/proxy.ts`, `next.config.ts` |
| [DATABASE.md](./DATABASE.md) | Dual driver (PostgreSQL / PGlite), all 24 tables, migrations, team sync | `src/server/db/*`, `src/server/queries/dashboard.ts` |
| [SECURITY_AUTH.md](./SECURITY_AUTH.md) | Sessions, RBAC, access groups, SSRF guard, vault refs, redaction | `src/server/security/*`, `src/server/activity.ts` |
| [BRAND_MONITOR_SCRAPING.md](./BRAND_MONITOR_SCRAPING.md) | Cheerio + Playwright + XML deep scraping, social activity & daily Trustpilot diffs | `src/server/brands/*` |
| [MONITORING_JOBS_INTEGRATIONS.md](./MONITORING_JOBS_INTEGRATIONS.md) | Uptime probes, incidents, renewals, queue/scheduler, discovery, XLSX import, WP AI, Git/Vercel | `src/server/monitoring/*`, `jobs/*`, `onboarding/*`, `imports/*`, `integrations/*` |
| [API_REFERENCE.md](./API_REFERENCE.md) | Complete index of all REST API & webhook routes + RBAC roles | `src/app/api/**/route.ts` |
| [FRONTEND_UI.md](./FRONTEND_UI.md) | All App Router pages, layout shell, modals, charts & styling | `src/app/**/page.tsx`, `src/components/**` |
| [SCRIPTS_AND_TESTS.md](./SCRIPTS_AND_TESTS.md) | CLI scripts, standalone worker, Vitest test suites | `scripts/*`, `tests/*` |

---

## Quick Lookup: "Where Do I Edit X?"

| Task / Feature | Read First | Files to Edit |
| --- | --- | --- |
| Add/modify a database table or column | [DATABASE.md](./DATABASE.md) | [schema.ts](../src/server/db/schema.ts) + [migrate.ts](../src/server/db/migrate.ts) |
| Add/update core team users or login | [SECURITY_AUTH.md](./SECURITY_AUTH.md) | [teamSync.ts](../src/server/db/teamSync.ts) + [seed.ts](../src/server/db/seed.ts) + [auth.ts](../src/server/security/auth.ts) |
| Change social media scraping or activity rules | [BRAND_MONITOR_SCRAPING.md](./BRAND_MONITOR_SCRAPING.md) | [socialScraper.ts](../src/server/brands/socialScraper.ts) + [scraperEngine.ts](../src/server/brands/scraperEngine.ts) |
| Change Trustpilot daily diffing (added/removed) | [BRAND_MONITOR_SCRAPING.md](./BRAND_MONITOR_SCRAPING.md) | [trustpilot.ts](../src/server/brands/trustpilot.ts) + [queue.ts](../src/server/jobs/queue.ts) |
| Change website uptime/incident/renewal rules | [MONITORING_JOBS_INTEGRATIONS.md](./MONITORING_JOBS_INTEGRATIONS.md) | [engine.ts](../src/server/monitoring/engine.ts) + [ssrf.ts](../src/server/security/ssrf.ts) |
| Add a scheduled background job | [MONITORING_JOBS_INTEGRATIONS.md](./MONITORING_JOBS_INTEGRATIONS.md) | [queue.ts](../src/server/jobs/queue.ts) + [schema.ts](../src/server/db/schema.ts) |
| Add a new API route | [API_REFERENCE.md](./API_REFERENCE.md) | `src/app/api/<route>/route.ts` + [http.ts](../src/server/api/http.ts) |
| Add a new dashboard page or sidebar nav item | [FRONTEND_UI.md](./FRONTEND_UI.md) | `src/app/<page>/page.tsx` + [AppShell.tsx](../src/components/shell/AppShell.tsx) |
| Add automated acceptance/unit tests | [SCRIPTS_AND_TESTS.md](./SCRIPTS_AND_TESTS.md) | [acceptance.test.ts](../tests/acceptance.test.ts), [brands-monitor.test.ts](../tests/brands-monitor.test.ts) |

---

## Core Tech Stack

- **Framework**: Next.js `16.5.1` (App Router, Turbopack, `src/proxy.ts` middleware, `src/instrumentation.ts`)
- **UI**: React `19.3.1`, TypeScript `5`, Tailwind CSS `4`, `lucide-react`
- **Database**: Drizzle ORM `0.45` over PostgreSQL (`pg`) or zero-config embedded `@electric-sql/pglite`
- **Deep Scraping**: `cheerio`, `playwright-core`, `fast-xml-parser` + optional Python `trustpilot-scraper` bridge ([trustpilot_py_scraper.py](../scripts/trustpilot_py_scraper.py)) guarded by `src/server/security/ssrf.ts`
- **Observability & Validation**: `pino` structured JSON logging ([logger.ts](../src/server/logging/logger.ts)), `zod`, `xlsx`
- **CI / Deployment**: GitHub Actions ([ci.yml](../.github/workflows/ci.yml)), multi-stage [Dockerfile](../Dockerfile), [docker-compose.yml](../docker-compose.yml), `/api/health`
- **Testing**: Vitest (`npm.cmd test`), ESLint (`npm.cmd run lint`), TypeScript (`npm.cmd run typecheck`), doc-link check (`npm.cmd run docs:check`)

---

**Next:** [ARCHITECTURE.md](./ARCHITECTURE.md) | [DATABASE.md](./DATABASE.md) | [SECURITY_AUTH.md](./SECURITY_AUTH.md)
