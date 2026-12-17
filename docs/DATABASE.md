# Database Layer, Schema & Queries

> **Navigation:** [Index](./INDEX.md) · [Architecture](./ARCHITECTURE.md) · **Database** · [Security & Auth](./SECURITY_AUTH.md) · [Brand Scraping](./BRAND_MONITOR_SCRAPING.md) · [Monitoring & Jobs](./MONITORING_JOBS_INTEGRATIONS.md) · [API Reference](./API_REFERENCE.md) · [Frontend UI](./FRONTEND_UI.md) · [Scripts & Tests](./SCRIPTS_AND_TESTS.md)

---

## 1. Driver & Connection Layer ([src/server/db/index.ts](../src/server/db/index.ts))

- **`getDb()`**: Returns a singleton Drizzle instance cached on `globalThis`.
  - If `DATABASE_URL` starts with `postgres://` or `postgresql://`, connects via `pg.Pool` (`drizzle-orm/node-postgres`).
  - Otherwise, initializes embedded `@electric-sql/pglite` at `.data/pgdata` (or `pglite://:memory:`).
- **`execRawSql(sql)`**: Runs raw idempotent DDL migrations from [migrate.ts](../src/server/db/migrate.ts).
- **`resetDbForTesting()`**: Creates an isolated fresh in-memory `PGlite` instance for each Vitest test case (see [SCRIPTS_AND_TESTS.md](./SCRIPTS_AND_TESTS.md)).

---

## 2. Core Data Model ([src/server/db/schema.ts](../src/server/db/schema.ts))

```mermaid
erDiagram
  users ||--o{ sessions : has
  users ||--o{ clients : owns
  clients ||--o{ websites : owns
  clients ||--o{ brand_social_links : tracks
  clients ||--o{ brand_trustpilot_runs : runs
  clients ||--o{ brand_trustpilot_reviews : stores
  brand_trustpilot_runs ||--o{ brand_trustpilot_events : emits
  hosting_accounts ||--o{ websites : hosts
  websites ||--o{ website_domains : aliases
  websites ||--o{ website_environments : deploys
  websites ||--|| monitoring_configs : configures
  websites ||--o{ uptime_checks : probes
  websites ||--o{ incidents : outages
  websites ||--o{ performance_runs : perf
  websites ||--o{ ai_tasks : editorial
```

### Identity & Team Roster
| Table | Purpose | Key Columns |
| --- | --- | --- |
| `users` | Internal staff accounts | `email` (unique), `passwordHash` (scrypt), `role` (`admin`/`developer`/`content_editor`/`viewer`), `accessGroups` (JSONB), `jobTitle` |
| `sessions` | Active cookie sessions | `userId`, `tokenHash` (HMAC-SHA256, unique), `expiresAt` |

### Brands, Websites & Infrastructure
| Table | Purpose | Key Columns |
| --- | --- | --- |
| `clients` | Both **In-House Brands** (`recordType="in_house"`) and **Client Portfolios** (`recordType="client"`) | `slug` (unique), `recordType`, `accessGroup`, `isRestricted`, `trustpilotDomain`, `trustpilotUrl`, `trustpilotEnabled`, `socialScrapeEnabled`, `lastSocialScrapedAt`, `lastTrustpilotCheckedAt` |
| `hosting_accounts` | Company/client hosting providers (`wp_engine`, `kinsta`, `cpanel_whm`, `vercel`, `aws`, `shopify`, `cloudways`) | `inventoryDomains` (JSONB), `vaultCredentialRef`, `delegatedSignInSupported`, `hostingExpiryDate` |
| `websites` | Canonical website registry | `clientId`, `canonicalDomain` (unique), `platform`, `ownershipType`, `healthStatus`, `lifecycleStatus`, `hostMatchStatus`, `fieldProvenance` (JSONB with `manualLocked`), `domainExpiryDate`, `sslExpiryDate`, `hostingExpiryDate`, `needsVaultLink` |
| `website_domains` | Domain aliases & duplicate prevention | `websiteId`, `domain` (unique), `isCanonical`, `isConfirmedAlias` |
| `website_environments` | Production / staging / preview deployments | `websiteId`, `envType`, `repoUrl`, `providerType` (`github`/`vercel`/`aws_amplify`/`manual`), `declaredBranch`, `liveCommitSha`, `liveCommitVerified` |

### Brand Social Scraping & Daily Trustpilot Diffs (see [BRAND_MONITOR_SCRAPING.md](./BRAND_MONITOR_SCRAPING.md))
| Table | Purpose | Key Columns |
| --- | --- | --- |
| `brand_social_links` | Scraped & manual social media profiles per brand | `(clientId, url)` unique, `platform`, `handle`, `source`, `linkStatus`, `activityStatus`, `httpStatus`, `followerHint`, `lastActivityAt`, `activitySummary` |
| `brand_trustpilot_runs` | Daily Trustpilot snapshot executions | `clientId`, `scrapeStatus` (`ok`/`not_found`/`blocked`/`error`), `trustScore`, `totalReviews`, `starsDistribution`, `isBaseline`, `addedCount`, `removedCount`, `addedReviewIds`, `removedReviewIds` |
| `brand_trustpilot_reviews` | Persistent review ledger per brand | `(clientId, externalReviewId)` unique, `authorName`, `rating`, `title`, `body`, `replyText`, `status` (`active`/`removed`), `firstSeenAt`, `lastSeenAt`, `removedAt` |
| `brand_trustpilot_events` | Chronological added/removed/reappeared diff log | `clientId`, `runId`, `reviewId`, `eventType` (`added`/`removed`/`reappeared`), `rating`, `title`, `bodySnippet`, `detectedAt` |

### Monitoring, Alerts, Tasks & Queue (see [MONITORING_JOBS_INTEGRATIONS.md](./MONITORING_JOBS_INTEGRATIONS.md))
| Table | Purpose | Key Columns |
| --- | --- | --- |
| `monitoring_configs` | Per-site probe intervals & failure threshold | `websiteId` (unique), `uptimeIntervalMinutes`, `failureThreshold` (default 2), `consecutiveFailures`, `renewalReminderDays` |
| `uptime_checks` | Historical HTTP/DNS/TLS probe results (pruned >14d) | `websiteId`, `statusCode`, `responseTimeMs`, `outcome`, `failureCategory`, `evidence` |
| `incidents` | Confirmed outage timelines | `websiteId`, `status` (`open`/`resolved`), `severity`, `timeline` (JSONB), `startedAt`, `confirmedAt`, `resolvedAt` |
| `performance_runs` | TTFB / Lighthouse PSI scores (pruned >14d) | `websiteId`, `measurementSource`, `performanceScore`, `ttfbMs`, `lcpMs`, `clsScore` |
| `notifications` | Deduplicated in-app & webhook alerts | `dedupeKey` (unique), `category`, `severity`, `isRead`, `alertDispatched` |
| `provider_integrations` | Global integration status & workspace security config | `providerKey` (unique), `status`, `configMeta` (JSONB) |
| `import_batches` | XLSX/CSV bulk import audit trail | `fileName`, `createdCount`, `updatedCount`, `skippedSecretColumns`, `missingVaultRecords` |
| `ai_tasks` | Approval-gated WordPress AI content tasks | `idempotencyKey` (unique), `lane`, `workflowStatus`, `baseRevisionId`, `diffSummary`, `previewUrl`, `verificationReport` |
| `activity_logs` | Global redacted audit log | `websiteId`, `clientId`, `actorUserId`, `eventType`, `summary`, `metadata` |
| `background_jobs` | DB-backed async job queue | `jobType`, `payload`, `status`, `dedupeKey`, `attempts`, `maxAttempts`, `runAfter` |
| `scheduler_state` | Periodic job watermarks & worker heartbeat | `key` (unique: `heartbeat`, `renewal_scan`, `retention_prune`, `brand_daily_trustpilot`, `brand_daily_social`) |
| `sandbox_wp_posts` | Local WordPress REST v2 test posts | `siteSlug`, `postType`, `status`, `revisionId` |
| `sandbox_delegated_tickets` | Single-use 60s delegated login tickets | `ticketHash` (unique), `expiresAt`, `consumedAt` |

---

## 3. Migrations, Seeding, Team Sync & Queries

- **[src/server/db/migrate.ts](../src/server/db/migrate.ts)**: Single idempotent `MIGRATION_SQL` script (`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`). **Always mirror any `schema.ts` addition here.**
- **[src/server/db/seed.ts](../src/server/db/seed.ts)**: Seeds core users (`Ahsan Sahal`, `Abdullah`, `Ali Sher`, `Wajahat`, `Ali`), demo clients/websites, hosting accounts, incidents, tasks, and sandbox WP posts. Supports `{ force: true }`.
- **[src/server/db/teamSync.ts](../src/server/db/teamSync.ts)**: Runs on startup via `instrumentation.ts`. Ensures all `CORE_EMAILS` exist with canonical designations and cleans up legacy/imported `@opspulse.internal` / `@crystallite.local` staff rows. **Any new permanent `@opspulse.internal` team member must be added to `CORE_EMAILS` and `roster` here.**
- **[src/server/queries/dashboard.ts](../src/server/queries/dashboard.ts)**: High-level RBAC-filtered read queries (`getAccessibleClients`, `getAccessibleWebsites`, `getOverviewPayload`, `getWebsiteDetail`, etc.) using PostgreSQL `DISTINCT ON` for latest telemetry.

---

**Related Docs:** [ARCHITECTURE.md](./ARCHITECTURE.md) · [SECURITY_AUTH.md](./SECURITY_AUTH.md) · [BRAND_MONITOR_SCRAPING.md](./BRAND_MONITOR_SCRAPING.md)
