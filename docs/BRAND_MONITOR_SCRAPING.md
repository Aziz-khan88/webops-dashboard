# Brand Social Scraping & Daily Trustpilot Diff Engine

> **Navigation:** [Index](./INDEX.md) · [Architecture](./ARCHITECTURE.md) · [Database](./DATABASE.md) · [Security & Auth](./SECURITY_AUTH.md) · **Brand Scraping** · [Monitoring & Jobs](./MONITORING_JOBS_INTEGRATIONS.md) · [API Reference](./API_REFERENCE.md) · [Frontend UI](./FRONTEND_UI.md) · [Scripts & Tests](./SCRIPTS_AND_TESTS.md)

---

## 1. Deep Scraping Stack ([src/server/brands/scraperEngine.ts](../src/server/brands/scraperEngine.ts))

Powered by three modern libraries (configured as `serverExternalPackages` in [next.config.ts](../next.config.ts)):
- **`cheerio`**: Full HTML DOM & CSS selector extraction.
- **`playwright-core`**: Headless Chromium/Edge rendering (auto-detects local Google Chrome / Microsoft Edge or `PLAYWRIGHT_EXECUTABLE_PATH`) for JS-rendered SPAs, lazy-loaded footers, and dynamic DOMs.
- **`fast-xml-parser`**: Clean XML parsing for `sitemap.xml` discovery and YouTube Atom feeds.

### Scraping Modes (`DeepScrapeMode`)
| Mode | Behavior |
| --- | --- |
| `auto` (default) | Starts with fast SSRF-safe HTTP (`safePublicFetch`). If Cheerio detects a thin JS SPA shell (`looksLikeJsRenderedShell`) or missing target data (`upgradeToBrowserIf`), automatically upgrades to Playwright headless rendering. |
| `browser` | Forces Playwright headless rendering (waits for hydration + scrolls to bottom). |
| `http` | Fast HTTP + Cheerio only (no headless browser). |

### Anti-Bot & SSRF Safety
- Before launching Playwright, URLs are validated with `validatePublicDestination()`. Inside Playwright, `page.route("**/*")` aborts private/local subrequests and heavy media (`image`, `media`, `font`).
- If a CAPTCHA or Cloudflare challenge (`403`/`429`/`503` or `"Just a moment..."`) is detected (`detectAntiBotChallenge`), scraping stops immediately and reports `challengeDetected: true` — **never bypassing challenges**.

---

## 2. Social Media Link Scraper & Activity Checker ([src/server/brands/socialScraper.ts](../src/server/brands/socialScraper.ts))

### Discovery Pipeline (`scrapeAndCheckBrandSocials`)
1. Loads active websites for the brand (`clientId`).
2. Deep-fetches each homepage (`fetchPageDeep`), then runs a **multi-page internal crawl** (`discoverInternalPages`) across up to 4 high-value pages (`/contact`, `/contact-us`, `/about`, `/reviews`, `/social`, `/links`), with `sitemap.xml` fallback (`discoverSitemapHighValueUrls`).
3. Extracts and normalizes links via Cheerio (`extractSocialLinksFromHtml`) from:
   - `<a href>`, `<area href>`, `<link rel="me">`
   - `[data-href]`, `[data-url]`, `[data-social-url]` widget buttons
   - `<script type="application/ld+json">` (`sameAs` graphs)
   - `<meta name="twitter:site">`, `twitter:creator`, `og:see_also`
   - Embedded hydrated JSON/HTML URLs
4. Classifies **Facebook, Instagram, LinkedIn, X/Twitter, YouTube, TikTok, Pinterest, Threads**, and **Trustpilot** (auto-populating `clients.trustpilotUrl` if found!) while filtering out share/intent/plugin links.

### Activity Verification (`checkSocialLinkActivity`)
| Status | Trigger |
| --- | --- |
| `active_recent` (`linkStatus: "active"`) | Public post/video date within 30 days (YouTube Atom feed via `fast-xml-parser` including 30d upload count, or Cheerio `<time datetime>` / JSON-LD `datePublished`). |
| `stale` (`linkStatus: "active"`) | Latest public post/video is older than 30 days. |
| `live_unverified` (`active` or `restricted`) | Reachable live profile (`HTTP 200`) without exposed post dates, OR login/anti-bot wall (e.g., LinkedIn `HTTP 999`, Instagram/FB login redirect) — intentionally NOT marked broken. |
| `broken` (`linkStatus: "broken"`) | `HTTP 404/410/5xx`, DNS/TLS failure, or "page unavailable / account suspended" notice. Emits a deduplicated `social_health` alert. |

---

## 3. Daily Trustpilot Review Diff Engine ([src/server/brands/trustpilot/](../src/server/brands/trustpilot/index.ts))

The Trustpilot engine is organized as a modular domain package (with [src/server/brands/trustpilot.ts](../src/server/brands/trustpilot.ts) preserved as a compatibility barrel):
- [types.ts](../src/server/brands/trustpilot/types.ts) — shared review, page, and run-result TypeScript interfaces.
- [parser.ts](../src/server/brands/trustpilot/parser.ts) — strict Trustpilot host validator, 3-tier HTML extractor (`__NEXT_DATA__` → JSON-LD → Cheerio DOM), and CSV/XLSX/JSON/JSONL/HTML snapshot parser.
- [diffEngine.ts](../src/server/brands/trustpilot/diffEngine.ts) — daily `added` / `removed` / `reappeared` database diffing, baseline protection, and critical/warning notifications.
- [officialApi.ts](../src/server/brands/trustpilot/officialApi.ts) — sanctioned Official Trustpilot Business API v1 client (`TRUSTPILOT_API_KEY`).
- [runner.ts](../src/server/brands/trustpilot/runner.ts) — orchestrator (Official API → Python `trustpilot-scraper` bridge → Node/Cheerio/Playwright) and SQL `inArray()` brand overview loader.

```mermaid
flowchart TD
  Start["Daily Schedule (24h) or Manual Check"] --> Target["Resolve Trustpilot URL (config or primary domain)"]
  Target --> Fetch["Scrape up to 6-10 pages (?sort=recency) via fetchPageDeep"]
  Fetch --> Blocked{"HTTP 403/429/503 or Challenge?"}
  Blocked -->|Yes| Preserve["Log scrapeStatus='blocked'; KEEP baseline untouched (0 false removals)"]
  Blocked -->|No| Parse["3-Tier Cheerio Extractor (__NEXT_DATA__ -> JSON-LD -> DOM Cards)"]
  Parse --> Base{"First OK run for brand?"}
  Base -->|Yes| SaveBase["Save baseline reviews (isBaseline=true, 0 alerts)"]
  Base -->|No| Diff["Compare scrapedMap vs active brand_trustpilot_reviews"]
  Diff --> Added["New ID -> insert 'active' + emit 'added' event"]
  Diff --> Reapp["Previously 'removed' ID returned -> reactivate + emit 'reappeared'"]
  Diff --> Removed["Missing active ID within scraped date window -> mark 'removed' + emit 'removed'"]
  Added & Reapp & Removed --> Notify["Emit deduplicated 'trustpilot_change' alert (critical if 1-2★ added)"]
```

### Key Safeguards & 3 Sanctioned Daily Ingestion Channels
1. **Official Trustpilot Business API v1 (`api.trustpilot.com/v1`)** *(recommended for 100% automated daily diffs with zero `HTTP 403` blocks)*: Configure `TRUSTPILOT_API_KEY` in `.env` or `/settings`. Auto-resolves and caches `clients.trustpilotBusinessUnitId` via `/v1/business-units/find?name=<domain>`, paginates up to 100 reviews/page (`orderBy=createdat.desc`), and feeds straight into `applyTrustpilotSnapshotDiff()`.
2. **One-Click Snapshot Import (`POST /api/brands/[id]/trustpilot-import`)**: Upload or paste Trustpilot Business **CSV/XLSX exports**, **JSON**, or **browser-saved HTML** directly inside `/brands` to run immediate `+New Added` / `-Old Removed` diffing.
3. **Daily Automation Webhook (`POST /api/webhooks/trustpilot-snapshot`)**: Authenticated via `x-trustpilot-webhook-secret` for Zapier, Make, n8n, or Trustpilot Business webhooks.
4. **Public Web 3-Tier Cheerio Fallback (`parseTrustpilotPageHtml`)**:
   - `script#__NEXT_DATA__` → `script[type="application/ld+json"]` → Cheerio DOM card parser (`article[data-service-review-card-paper]`).
   - If Trustpilot returns `HTTP 403/429/503` anti-bot challenge, records `scrapeStatus: "blocked"` and preserves baseline safely.
- **Pagination-Safe Removal Detection**: Only marks a missing review as `removed` if either all pages were scraped OR the missing review's `publishedAt` is newer than the oldest scraped review date (prevents false removals when new reviews push old ones past page 6).
- **Daily Automation**: Scheduled every 24h in [queue.ts](../src/server/jobs/queue.ts) (`brand_daily_trustpilot` & `brand_daily_social`) and exposed in UI at [/brands](../src/app/brands/page.tsx).

---

**Related Docs:** [DATABASE.md](./DATABASE.md) · [MONITORING_JOBS_INTEGRATIONS.md](./MONITORING_JOBS_INTEGRATIONS.md) · [API_REFERENCE.md](./API_REFERENCE.md) · [SCRIPTS_AND_TESTS.md](./SCRIPTS_AND_TESTS.md)
