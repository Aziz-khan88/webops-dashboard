# CLI Scripts, Standalone Worker & Automated Tests

> **Navigation:** [Index](./INDEX.md) · [Architecture](./ARCHITECTURE.md) · [Database](./DATABASE.md) · [Security & Auth](./SECURITY_AUTH.md) · [Brand Scraping](./BRAND_MONITOR_SCRAPING.md) · [Monitoring & Jobs](./MONITORING_JOBS_INTEGRATIONS.md) · [API Reference](./API_REFERENCE.md) · [Frontend UI](./FRONTEND_UI.md) · **Scripts & Tests**

---

## 1. NPM Commands ([package.json](../package.json))

> **Windows PowerShell note:** Use `npm.cmd` and `npx.cmd` when PowerShell script execution policy is restricted.

| Command | Script | Purpose |
| --- | --- | --- |
| `npm.cmd run dev` | `next dev` | Starts dev server + embedded 15s background worker. |
| `npm.cmd run build` | `next build` | Runs Turbopack compilation, TypeScript checks, and static/dynamic route build. |
| `npm.cmd run lint` | `eslint` | Runs ESLint (`eslint-config-next` + React hooks rules). |
| `npm.cmd run typecheck` | `tsc --noEmit` | Runs full strict TypeScript typechecking across `src/`, `scripts/`, and `tests/`. |
| `npm.cmd run docs:check` | [scripts/check-doc-links.mjs](../scripts/check-doc-links.mjs) | Verifies every relative Markdown link across `README.md`, `AGENTS.md`, and `docs/*.md` (also runs in CI). |
| `npm.cmd test` | `vitest run` | Runs all automated Vitest test suites in isolated in-memory PGlite DBs. |
| `npm.cmd run db:migrate` | [scripts/migrate.ts](../scripts/migrate.ts) | Applies idempotent PostgreSQL DDL migrations from [migrate.ts](../src/server/db/migrate.ts). |
| `npm.cmd run db:seed` | [scripts/seed.ts](../scripts/seed.ts) | Seeds demo records (`--force` to wipe & re-seed). |
| `npm.cmd run worker` | [scripts/worker.ts](../scripts/worker.ts) | Runs standalone background worker (direct DB in `postgres://` mode; HTTP `/api/internal/worker/tick` in local PGlite mode to prevent file locking). |
| `npm.cmd run db:import-real` | [scripts/import-real-inventory.ts](../scripts/import-real-inventory.ts) | Imports company inventory spreadsheets into the registry. |
| `npm.cmd run db:refresh-telemetry` | [scripts/refresh-live-telemetry.ts](../scripts/refresh-live-telemetry.ts) | Runs batch live uptime & discovery refreshes across active websites. |

### Additional Maintenance Scripts & CI
- [scripts/trustpilot_py_scraper.py](../scripts/trustpilot_py_scraper.py): Python bridge for the `trustpilot-scraper` PyPI library (`requests` + `beautifulsoup4`) supporting `--mode live` and `--mode parse-html`.
- [scripts/check-doc-links.mjs](../scripts/check-doc-links.mjs): Validates all internal Markdown documentation links (`npm.cmd run docs:check`).
- [scripts/separate-inhouse-and-clients.ts](../scripts/separate-inhouse-and-clients.ts): Splits In-House Brands (`recordType="in_house"`) cleanly from External Client Portfolios (`recordType="client"`).
- [scripts/sync-inhouse-infra.ts](../scripts/sync-inhouse-infra.ts): Reconciles AWS/Vercel/GitHub environment records for In-House Brand websites.
- [.github/workflows/ci.yml](../.github/workflows/ci.yml): GitHub Actions CI running ESLint, TypeScript typecheck, Markdown link verification, Python `.venv` setup, all Vitest suites, and a production `next build` on every push and PR.

---

## 2. Automated Vitest Test Suites ([vitest.config.ts](../vitest.config.ts))

Every test runs against a fresh in-memory PGlite database via `resetDbForTesting()` + `seedDemoData({ force: true })` so tests never touch `.data/pgdata` and require zero external network calls.

### [tests/acceptance.test.ts](../tests/acceptance.test.ts) (9 End-to-End Acceptance Tests)
1. **Fast Multi-Field Search**: Domain, client, owner, provider, and Git repo lookups.
2. **Hosting Match Flows**: Single auto-link, ambiguous review queue, client-owned invite pause/resume.
3. **Spreadsheet Migration**: XLSX/CSV parsing, conflict handling, idempotent retry, secret-column stripping.
4. **Portal Launch vs. Delegated Sign-In**: Distinct audit events + single-use 60s ticket exchange without secret leaks.
5. **Monitoring, Renewals & SSRF**: 2-failure incident confirmation + recovery, deduplicated renewal alerts, `Unknown` missing dates, and private/local IP blocking.
6. **Environment & RBAC Isolation**: Production/staging separation, unverified commits, `viewer` `403` enforcement on restricted groups & mutations.
7. **WordPress AI Tasks**: Idempotent draft creation, approval publish, and `conflict_reapproval_required` when live revision changes mid-review.
8. **Outage Transitions & Lifecycle**: `UP → DOWN` alert payloads and `client_left` exclusion from active monitoring.
9. **Real Session Auth**: Login cookie issuance, invite-gated signup, `DISTINCT ON` telemetry queries, and ops tasks.

### [tests/brands-monitor.test.ts](../tests/brands-monitor.test.ts) (10 Brand Scraping & Trustpilot Diff Tests)
1. **Social Link Extraction & Normalization**: Extracts FB/IG/LinkedIn/X/YouTube/TikTok/Trustpilot while skipping share/intent links.
2. **Social Activity & Health Checks**: YouTube Atom XML (`fast-xml-parser`) recent video detection, LinkedIn `HTTP 999` login-wall classification (`restricted` instead of `broken`), broken link `404` detection + `social_health` notification.
3. **Daily Trustpilot Diff Lifecycle**: Day 1 baseline (0 alerts) → Day 2 `+1 new` (1★ critical alert) & `-1 old removed` → Day 3 Cloudflare `403` blocked scrape preserves baseline with 0 false removals → Day 4 reappeared review reactivates & logs `reappeared`.
4. **Trustpilot JSON-LD Fallback**: Parses Schema.org `AggregateRating` + `Review` when `__NEXT_DATA__` is absent.
5. **Deep Multi-Page Crawl & Cheerio Extraction**: Extracts `twitter:site` meta tags, `data-href` buttons, JSON-LD `sameAs`, `<link rel="me">`, crawls `/contact-us`, and detects JS SPA shells (`looksLikeJsRenderedShell`).
6. **Tier-3 Cheerio DOM Trustpilot Card Parser**: Extracts reviews, ratings, timestamps, and brand replies from rendered `article[data-service-review-card-paper]` HTML.
7. **Official Trustpilot Business API v1**: Resolves & caches `trustpilotBusinessUnitId` and diffs daily reviews with zero `403` blocks.
8. **CSV / JSON Snapshot Import Diffs**: Verifies exact `+New Added` and `-Old Removed` tracking across imported CSV and JSON snapshots (including Colab CSV format).
9. **AWS WAF & Host Allowlist Hardening**: Detects AWS WAF challenges (even on HTTP 200), rejects look-alike/credentialed/non-HTTP Trustpilot URLs, and parses JSONL + PascalCase payloads.
10. **Python `trustpilot-scraper` Bridge**: Verifies end-to-end execution of [trustpilot_py_scraper.py](../scripts/trustpilot_py_scraper.py) via `.venv`.

### [tests/security-hardening.test.ts](../tests/security-hardening.test.ts) (6 Security, Validation, Logging & Performance Tests)
1. **Constant-Time & Fail-Fast Secrets**: Verifies `timingSafeEqualStrings`, production fail-fast missing-secret guard, and production sandbox disablement.
2. **Zod Request Validation & Positive Int IDs**: Verifies malformed JSON/email/ID payloads throw structured `ValidationError`.
3. **Persistent PostgreSQL Login Rate Limiting**: Verifies brute-force lockout persists in `login_rate_limits` and clears on login.
4. **Production Health & Auth Coverage**: Verifies `/api/health` returns `200` with DB latency and `/api/imports/sample` rejects unauthenticated calls (`401`).
5. **SQL `inArray()` Pushdown**: Verifies `getBrandMonitorOverview()` filters strictly in SQL.
6. **Pino Structured Logging Redaction**: Verifies passwords, API keys, bearer tokens, and query secrets are redacted to `[REDACTED]`.

---

**Related Docs:** [INDEX.md](./INDEX.md) · [BRAND_MONITOR_SCRAPING.md](./BRAND_MONITOR_SCRAPING.md) · [MONITORING_JOBS_INTEGRATIONS.md](./MONITORING_JOBS_INTEGRATIONS.md)
