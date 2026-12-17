# Monitoring, Background Jobs, Onboarding, Imports & Integrations

> **Navigation:** [Index](./INDEX.md) · [Architecture](./ARCHITECTURE.md) · [Database](./DATABASE.md) · [Security & Auth](./SECURITY_AUTH.md) · [Brand Scraping](./BRAND_MONITOR_SCRAPING.md) · **Monitoring & Jobs** · [API Reference](./API_REFERENCE.md) · [Frontend UI](./FRONTEND_UI.md) · [Scripts & Tests](./SCRIPTS_AND_TESTS.md)

---

## 1. Uptime Monitoring, Incidents & Renewals ([src/server/monitoring/engine.ts](../src/server/monitoring/engine.ts))

### Live Probe Classification (`classifyLiveHttpResponse` + `executeLivePublicProbe`)
Even when a site returns `HTTP 200`, the engine inspects HTML/redirects to detect hidden outages:
- **Down (`healthHint: "down"`)**: Marketplace/parked redirects (`hugedomains`, `sedoparking`, `afternic`, etc.), GoDaddy/registrar `/lander` expired pages, cPanel suspended/default/empty directory pages, gambling/spam domain hijacks, WordPress/PHP fatal crashes & DB connection errors, HTTP `>= 400`, empty HTML, DNS NXDOMAIN, SSL expired/mismatch/self-signed, redirect loops, timeouts.
- **Degraded (`healthHint: "degraded"`)**: Cloudflare anti-bot WAF challenge (`403`/`503` + `cf-mitigated`), Shopify `/password` locked storefronts. Does not open critical outage incidents.
- **Healthy (`healthHint: "healthy"`)**: Verified live `200..299` HTML; computes a calibrated pure-TTFB performance score (`computeCalibratedPerfScore`) and updates `publicEndpointIp` (unless `manualLocked`).

### Incident Confirmation & Recovery (`runUptimeProbeForWebsite`)
- Opens a single `critical` incident in `incidents` only after `failureThreshold` consecutive failures (default `2`), backdating `startedAt` to the first failed probe.
- Appends subsequent failed probes to the same incident's `timeline` JSONB array.
- Resolves the incident on the first healthy probe, emits a deduplicated `recovery` notification, and dispatches alerts (`dispatchInternalAlert`) to Slack, Discord, or generic webhooks.

### Renewals (`scanRenewalsForWebsite`)
- Evaluates `domainExpiryDate`, `sslExpiryDate`, and `hostingExpiryDate` against `[30, 14, 7]`-day windows, emitting deduplicated `renewal_*` notifications. Missing dates remain `Unknown` rather than guessing.

---

## 2. Background Job Queue & Scheduler ([src/server/jobs/queue.ts](../src/server/jobs/queue.ts))

- **`enqueueJob()`**: Redacts secrets from payload, deduplicates against `queued`/`running` jobs with the same `dedupeKey`, and inserts into `background_jobs`.
- **`processQueuedJobs(limit = 25)`**: Claims due jobs atomically, executes them in bounded parallel batches of `6`, and retries failed jobs with linear backoff (`15s * attempts`, max 3 attempts).
- **`runSchedulerTick()`** (called every 15s by [instrumentation.ts](../src/instrumentation.ts) or [scripts/worker.ts](../scripts/worker.ts)):
  1. Enqueues up to 25 due `uptime_probe` jobs and 5 due `daily_performance` jobs (skips demo and non-active lifecycle sites).
  2. Runs `renewal_scan` every **6 hours**.
  3. Runs `brand_daily_trustpilot` (enqueues `brand_trustpilot_check`) every **24 hours**.
  4. Runs `brand_daily_social` (enqueues `brand_social_scrape`) every **24 hours**.
  5. Processes up to 25 queued jobs.
  6. Prunes `uptime_checks`, `performance_runs`, finished `background_jobs` (>14 days), and expired `sessions` every **24 hours** (`retention_prune`).
  7. Updates `scheduler_state.key = "heartbeat"`.

---

## 3. Website Onboarding & Public Discovery ([src/server/onboarding/discovery.ts](../src/server/onboarding/discovery.ts))

- **`normalizeWebsiteUrl()`** & **`detectDuplicateWebsite()`**: Normalizes host/aliases and checks `website_domains` to prevent duplicate entries.
- **`runWebsiteDiscovery(websiteId)`**:
  - Resolves public IP (`validatePublicDestination`), DNS NS provider (`Cloudflare`, `AWS Route 53`, `GoDaddy`, `Namecheap`, `DigitalOcean`, `Vercel`), HTTP platform fingerprint (`WordPress`, `Shopify`, `Next.js/Vercel`, `Ghost`), TLS certificate expiry/issuer (`tls.connect`), and RDAP registrar/expiry (`https://rdap.org/domain/...`).
  - Records source + timestamp in `fieldProvenance` and **never overwrites** `manualLocked` fields or populates `originIp` from public DNS.
- **`matchCompanyHosting(websiteId)`**: Matches domain aliases against `hosting_accounts.inventoryDomains`:
  - `1` company match → auto-links (`matched`) and sets `onboardingStatus = "active"`.
  - `>1` company matches → flags `ambiguous_review` with candidate list.
  - `client_owned` without connected client account → sets `client_invite_required` + `waiting_client_access`.
- **[src/lib/ipClassification.ts](../src/lib/ipClassification.ts)**: Classifies resolved IPs (Cloudflare, AWS/CloudFront, Vercel, WP Engine, Kinsta, Shopify, custom VPS) for UI badges.

---

## 4. Spreadsheet Migration ([src/server/imports/spreadsheet.ts](../src/server/imports/spreadsheet.ts))

- **`parseSpreadsheetBuffer()`**: Reads `.xlsx`/`.csv` via `xlsx`, immediately strips any column matching `isSecretColumnName()`, and auto-maps headers via `AUTO_MAP_ALIASES`.
- **`previewSpreadsheetImport()`**: Normalizes URLs, checks DB & in-batch duplicates, flags `needsVaultLink` rows.
- **`commitSpreadsheetImport()`**: Applies chosen conflict strategy (`skip`, `fill_empty`, `update`) idempotently and records an audit row in `import_batches`.

---

## 5. WordPress AI Tasks & Deployment Sync

- **WordPress Approval-Gated AI ([src/server/integrations/wordpress.ts](../src/server/integrations/wordpress.ts))**:
  - `executeWpAiTask()`: Uses `GEMINI_API_KEY` (or deterministic fallback) to draft a new unpublished post (`wp_create_draft_post`) or compute a line diff (`computeLineDiff`) against an existing post (`wp_update_existing_post`) **without touching live content**.
  - `approveAndApplyWpAiTask()`: Re-fetches the live WordPress post revision before publishing; if the live revision changed during review, aborts and transitions the task to `conflict_reapproval_required` with a refreshed diff.
  - Includes a DB-backed local WordPress REST v2 sandbox (`sandbox_wp_posts`).
- **Deployment Visibility ([src/server/integrations/deployments.ts](../src/server/integrations/deployments.ts))**:
  - `syncEnvironmentDeployment()` performs read-only commit SHA & deployment status sync from GitHub (`GITHUB_TOKEN`) and Vercel (`VERCEL_TOKEN` / `VERCEL_TEAM_ID`) into `website_environments`.

---

**Related Docs:** [BRAND_MONITOR_SCRAPING.md](./BRAND_MONITOR_SCRAPING.md) · [API_REFERENCE.md](./API_REFERENCE.md) · [DATABASE.md](./DATABASE.md)
