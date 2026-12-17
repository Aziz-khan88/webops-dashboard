<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## OpsPulse Codebase Map (Read First)

Start at **[docs/INDEX.md](./docs/INDEX.md)** for the complete interconnected map of this repository:

- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — Startup (`src/instrumentation.ts`), middleware (`src/proxy.ts`), env vars, conventions
- [docs/DATABASE.md](./docs/DATABASE.md) — Drizzle ORM schema (24 tables), idempotent `migrate.ts`, `seed.ts`, `teamSync.ts`
- [docs/SECURITY_AUTH.md](./docs/SECURITY_AUTH.md) — Auth sessions, RBAC, access groups, SSRF guard (`safePublicFetch`), vault refs
- [docs/BRAND_MONITOR_SCRAPING.md](./docs/BRAND_MONITOR_SCRAPING.md) — Cheerio + Playwright + XML deep social scraper & daily Trustpilot added/removed diff engine
- [docs/MONITORING_JOBS_INTEGRATIONS.md](./docs/MONITORING_JOBS_INTEGRATIONS.md) — Uptime engine, incidents, renewals, queue/scheduler, discovery, XLSX import, WP AI, deployments
- [docs/API_REFERENCE.md](./docs/API_REFERENCE.md) — Every REST API route, method, and RBAC requirement
- [docs/FRONTEND_UI.md](./docs/FRONTEND_UI.md) — Every App Router page and component
- [docs/SCRIPTS_AND_TESTS.md](./docs/SCRIPTS_AND_TESTS.md) — CLI scripts, worker runner, and Vitest test suites

### Critical Invariants for AI Agents
1. **Schema sync**: Any change in `src/server/db/schema.ts` MUST have a matching idempotent SQL statement in `src/server/db/migrate.ts`.
2. **Core team roster**: Any permanent `@opspulse.internal` user MUST be listed in `CORE_EMAILS` and `roster` in `src/server/db/teamSync.ts` (otherwise startup sync treats unlisted `@opspulse.internal` rows as legacy and removes them).
3. **SSRF & anti-bot rules**: All outbound fetches must use `safePublicFetch()` (`src/server/security/ssrf.ts`) or `fetchPageDeep()` (`src/server/brands/scraperEngine.ts`). Never bypass CAPTCHAs or Cloudflare challenges; report `blocked` and preserve prior snapshots.
4. **Windows commands**: Run `npm.cmd` and `npx.cmd` in PowerShell. Verify changes with `npm.cmd test`, `npm.cmd run lint`, and `npm.cmd run build`.

