import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import { getWorkspaceSecurityConfig } from "@/server/security/workspaceConfig";
import {
  detectAntiBotChallenge,
  fetchPageDeep,
  type DeepScrapeMode,
} from "@/server/brands/scraperEngine";
import { runPythonTrustpilotScrape } from "@/server/brands/trustpilotPython";
import { applyTrustpilotSnapshotDiff } from "./diffEngine";
import { runOfficialTrustpilotApiCheck } from "./officialApi";
import {
  buildStarsDistribution,
  normalizeFlexibleReviewObject,
  normalizeTrustpilotTarget,
  parseTrustpilotImportPayload,
  parseTrustpilotPageHtml,
} from "./parser";
import type { ParsedTrustpilotReview, TrustpilotFetchFn, TrustpilotRunResult } from "./types";

export async function importTrustpilotSnapshotForBrand(
  clientId: number,
  input: {
    format?: "auto" | "json" | "csv" | "html";
    textContent?: string;
    fileBuffer?: Buffer;
    reviewsJson?: Array<Record<string, unknown>>;
    trustScore?: string | number;
    totalReviews?: number;
    source?: "manual_import" | "webhook";
    actorLabel?: string;
    now?: Date;
  }
): Promise<TrustpilotRunResult> {
  const db = getDb();
  const [client] = await db
    .select()
    .from(schema.clients)
    .where(eq(schema.clients.id, clientId))
    .limit(1);

  if (!client) {
    throw new Error(`Brand ${clientId} not found`);
  }

  const parsed = parseTrustpilotImportPayload({
    format: input.format,
    textContent: input.textContent,
    fileBuffer: input.fileBuffer,
    reviewsJson: input.reviewsJson,
    trustScore: input.trustScore,
    totalReviews: input.totalReviews,
  });

  if (parsed.reviews.length === 0) {
    throw new Error("No valid Trustpilot reviews were found in the imported snapshot.");
  }

  const target = normalizeTrustpilotTarget({
    trustpilotUrl: client.trustpilotUrl,
    trustpilotDomain: client.trustpilotDomain,
  }) ?? { domain: client.slug, url: client.trustpilotUrl || "" };

  return applyTrustpilotSnapshotDiff({
    client,
    trustpilotUrl: target.url,
    trustpilotDomain: target.domain,
    trustScore: parsed.trustScore,
    totalReviews: parsed.totalReviews ?? parsed.reviews.length,
    starsDistribution: parsed.starsDistribution,
    reviews: parsed.reviews,
    pagesScraped: 1,
    totalPagesReported: 1,
    partialScrape: false,
    usedBrowser: false,
    source: input.source ?? "manual_import",
    actorLabel: input.actorLabel ?? "Trustpilot Snapshot Import",
    now: input.now,
  });
}

export async function runTrustpilotCheckForBrand(
  clientId: number,
  options?: {
    maxPages?: number;
    deepMode?: DeepScrapeMode;
    apiKey?: string;
    fetchFn?: TrustpilotFetchFn;
    actorLabel?: string;
    now?: Date;
  }
): Promise<TrustpilotRunResult> {
  const db = getDb();
  const now = options?.now ?? new Date();
  const maxPages = Math.min(10, Math.max(1, options?.maxPages ?? 6));
  const deepMode: DeepScrapeMode = options?.deepMode ?? "auto";

  const [client] = await db
    .select()
    .from(schema.clients)
    .where(eq(schema.clients.id, clientId))
    .limit(1);

  if (!client) {
    throw new Error(`Brand ${clientId} not found`);
  }

  let fallbackDomain = "";
  if (!client.trustpilotUrl && !client.trustpilotDomain) {
    const sites = await db
      .select({ canonicalDomain: schema.websites.canonicalDomain })
      .from(schema.websites)
      .where(
        and(eq(schema.websites.clientId, clientId), eq(schema.websites.lifecycleStatus, "active"))
      )
      .limit(5);
    const primary = sites.find((s) => !s.canonicalDomain.includes("/")) ?? sites[0];
    fallbackDomain = primary?.canonicalDomain ?? "";
  }

  const target = normalizeTrustpilotTarget({
    trustpilotUrl: client.trustpilotUrl,
    trustpilotDomain: client.trustpilotDomain,
    fallbackDomain,
  });

  if (!target) {
    const [failedRun] = await db
      .insert(schema.brandTrustpilotRuns)
      .values({
        clientId,
        checkedAt: now,
        trustpilotUrl: "",
        scrapeStatus: "error",
        errorMessage: "No Trustpilot domain or website domain configured for this brand.",
      })
      .returning();

    return {
      runId: failedRun.id,
      clientId,
      scrapeStatus: "error",
      source: "public_web",
      trustScore: "",
      totalReviews: null,
      scrapedReviewCount: 0,
      pagesScraped: 0,
      usedBrowser: false,
      isBaseline: false,
      addedCount: 0,
      removedCount: 0,
      addedReviewIds: [],
      removedReviewIds: [],
      errorMessage: failedRun.errorMessage,
    };
  }

  // Prefer Official Trustpilot Business API v1 whenever TRUSTPILOT_API_KEY is configured
  let resolvedApiKey = options?.apiKey?.trim() || "";
  if (!resolvedApiKey) {
    try {
      const cfg = await getWorkspaceSecurityConfig();
      resolvedApiKey = cfg.trustpilotApiKey;
    } catch {
      resolvedApiKey = process.env.TRUSTPILOT_API_KEY?.trim() || "";
    }
  }

  if (resolvedApiKey) {
    return runOfficialTrustpilotApiCheck({
      client,
      target,
      apiKey: resolvedApiKey,
      maxPages,
      fetchFn: options?.fetchFn,
      actorLabel: options?.actorLabel ?? "Trustpilot Business API Worker",
      now,
    });
  }

  // Primary Public Web Path: Python `trustpilot-scraper` library (requests + BeautifulSoup __NEXT_DATA__)
  if (!options?.fetchFn) {
    try {
      const pyRes = await runPythonTrustpilotScrape({
        targetUrl: target.url,
        maxPages,
        delaySeconds: 1.5,
        timeoutSeconds: 20,
      });

      if (pyRes) {
        if (pyRes.status === "ok") {
          const pyReviews = (pyRes.reviews ?? [])
            .map((item) => normalizeFlexibleReviewObject(item))
            .filter((r): r is ParsedTrustpilotReview => Boolean(r));
          const avgScore =
            pyReviews.length > 0
              ? (pyReviews.reduce((acc, r) => acc + r.rating, 0) / pyReviews.length).toFixed(1)
              : "";
          return applyTrustpilotSnapshotDiff({
            client,
            trustpilotUrl: target.url,
            trustpilotDomain: target.domain,
            trustScore: pyRes.trustScore || avgScore,
            totalReviews: pyRes.totalReviews ?? pyReviews.length,
            starsDistribution:
              pyRes.starsDistribution && Object.keys(pyRes.starsDistribution).length > 0
                ? pyRes.starsDistribution
                : buildStarsDistribution(pyReviews),
            reviews: pyReviews,
            pagesScraped: pyRes.pagesScraped ?? 1,
            totalPagesReported: pyRes.totalPages ?? (pyRes.pagesScraped ?? 1),
            partialScrape: false,
            usedBrowser: false,
            source: "public_web",
            actorLabel: options?.actorLabel ?? "Trustpilot Python Scraper (trustpilot-scraper)",
            now,
          });
        }

        if (pyRes.status === "not_found") {
          const [run] = await db
            .insert(schema.brandTrustpilotRuns)
            .values({
              clientId,
              checkedAt: now,
              trustpilotUrl: target.url,
              scrapeStatus: "not_found",
              errorMessage: `No Trustpilot profile found for ${target.domain} via trustpilot-scraper (HTTP 404).`,
            })
            .returning();
          await db
            .update(schema.clients)
            .set({ lastTrustpilotCheckedAt: now, updatedAt: now })
            .where(eq(schema.clients.id, clientId));

          return {
            runId: run.id,
            clientId,
            scrapeStatus: "not_found",
            source: "public_web",
            trustScore: "",
            totalReviews: null,
            scrapedReviewCount: 0,
            pagesScraped: 0,
            usedBrowser: false,
            isBaseline: false,
            addedCount: 0,
            removedCount: 0,
            addedReviewIds: [],
            removedReviewIds: [],
            errorMessage: run.errorMessage,
          };
        }

        if (pyRes.status === "blocked") {
          const retryNote = pyRes.retryAfter ? ` (Retry-After: ${pyRes.retryAfter}s)` : "";
          const httpStatus = pyRes.httpStatus ?? 403;
          const [run] = await db
            .insert(schema.brandTrustpilotRuns)
            .values({
              clientId,
              checkedAt: now,
              trustpilotUrl: target.url,
              scrapeStatus: "blocked",
              errorMessage: `trustpilot-scraper (Python BeautifulSoup) received HTTP ${httpStatus} WAF/anti-bot block${retryNote}; baseline preserved. Save the page HTML from your browser and use "Import Snapshot", or configure TRUSTPILOT_API_KEY in Settings.`,
            })
            .returning();
          await db
            .update(schema.clients)
            .set({ lastTrustpilotCheckedAt: now, updatedAt: now })
            .where(eq(schema.clients.id, clientId));

          return {
            runId: run.id,
            clientId,
            scrapeStatus: "blocked",
            source: "public_web",
            trustScore: "",
            totalReviews: null,
            scrapedReviewCount: 0,
            pagesScraped: 0,
            usedBrowser: false,
            isBaseline: false,
            addedCount: 0,
            removedCount: 0,
            addedReviewIds: [],
            removedReviewIds: [],
            errorMessage: run.errorMessage,
          };
        }
      }
    } catch {
      // Fall back cleanly to Node Cheerio/Playwright engine if Python runtime is unavailable
    }
  }

  // Fallback Public Web Path: Node Cheerio + Playwright engine
  const headers = {
    "user-agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    "accept-language": "en-US,en;q=0.9",
  };

  let trustScore = "";
  let totalReviews: number | null = null;
  let starsDistribution: Record<string, number> = {};
  let totalPagesReported = 1;
  let pagesScraped = 0;
  let partialScrape = false;
  let usedBrowser = false;
  const reviews: ParsedTrustpilotReview[] = [];
  const seenReviewIds = new Set<string>();

  for (let page = 1; page <= maxPages; page++) {
    const pageUrl = `${target.url}?sort=recency${page > 1 ? `&page=${page}` : ""}`;
    try {
      const res = await fetchPageDeep(pageUrl, {
        mode: deepMode,
        timeoutMs: 18000,
        maxBodyBytes: 1_200_000,
        headers,
        waitSelector: "article[data-service-review-card-paper], script#__NEXT_DATA__",
        customFetchFn: options?.fetchFn,
        upgradeToBrowserIf: (r) => {
          const parsed = parseTrustpilotPageHtml(r.bodyText);
          return !parsed || parsed.reviews.length === 0;
        },
      });

      if (res.usedBrowser) usedBrowser = true;

      if (res.status === 404) {
        if (page === 1) {
          const [run] = await db
            .insert(schema.brandTrustpilotRuns)
            .values({
              clientId,
              checkedAt: now,
              trustpilotUrl: target.url,
              scrapeStatus: "not_found",
              errorMessage: `No Trustpilot profile found for ${target.domain} (HTTP 404).`,
            })
            .returning();
          await db
            .update(schema.clients)
            .set({ lastTrustpilotCheckedAt: now, updatedAt: now })
            .where(eq(schema.clients.id, clientId));

          return {
            runId: run.id,
            clientId,
            scrapeStatus: "not_found",
            source: "public_web",
            trustScore: "",
            totalReviews: null,
            scrapedReviewCount: 0,
            pagesScraped: 0,
            usedBrowser,
            isBaseline: false,
            addedCount: 0,
            removedCount: 0,
            addedReviewIds: [],
            removedReviewIds: [],
            errorMessage: run.errorMessage,
          };
        }
        break;
      }

      if (
        res.challengeDetected ||
        detectAntiBotChallenge(res.status, res.bodyText) ||
        res.status === 403 ||
        res.status === 429 ||
        res.status === 503
      ) {
        const retryAfterRaw = res.headers?.["retry-after"];
        const retryAfterSec = retryAfterRaw && !Number.isNaN(Number(retryAfterRaw)) ? Number(retryAfterRaw) : null;
        const retryNote = retryAfterSec ? ` (Retry-After: ${retryAfterSec}s)` : "";
        if (page === 1) {
          const [run] = await db
            .insert(schema.brandTrustpilotRuns)
            .values({
              clientId,
              checkedAt: now,
              trustpilotUrl: target.url,
              scrapeStatus: "blocked",
              errorMessage: `Trustpilot returned HTTP ${res.status} WAF/anti-bot verification challenge${retryNote}; baseline preserved. Add your Official Trustpilot API Key in Settings or use "Import Snapshot (HTML/CSV/JSON/JSONL)" here.`,
            })
            .returning();
          await db
            .update(schema.clients)
            .set({ lastTrustpilotCheckedAt: now, updatedAt: now })
            .where(eq(schema.clients.id, clientId));

          return {
            runId: run.id,
            clientId,
            scrapeStatus: "blocked",
            source: "public_web",
            trustScore: "",
            totalReviews: null,
            scrapedReviewCount: 0,
            pagesScraped: 0,
            usedBrowser,
            isBaseline: false,
            addedCount: 0,
            removedCount: 0,
            addedReviewIds: [],
            removedReviewIds: [],
            errorMessage: run.errorMessage,
          };
        }
        partialScrape = true;
        break;
      }

      const parsed = parseTrustpilotPageHtml(res.bodyText);
      if (!parsed) {
        if (page === 1) {
          const [run] = await db
            .insert(schema.brandTrustpilotRuns)
            .values({
              clientId,
              checkedAt: now,
              trustpilotUrl: target.url,
              scrapeStatus: "error",
              errorMessage: `Could not parse Trustpilot review payload from ${pageUrl} (HTTP ${res.status}).`,
            })
            .returning();
          await db
            .update(schema.clients)
            .set({ lastTrustpilotCheckedAt: now, updatedAt: now })
            .where(eq(schema.clients.id, clientId));

          return {
            runId: run.id,
            clientId,
            scrapeStatus: "error",
            source: "public_web",
            trustScore: "",
            totalReviews: null,
            scrapedReviewCount: 0,
            pagesScraped: 0,
            usedBrowser,
            isBaseline: false,
            addedCount: 0,
            removedCount: 0,
            addedReviewIds: [],
            removedReviewIds: [],
            errorMessage: run.errorMessage,
          };
        }
        partialScrape = true;
        break;
      }

      pagesScraped++;
      if (page === 1) {
        trustScore = parsed.trustScore;
        totalReviews = parsed.totalReviews;
        starsDistribution = parsed.starsDistribution;
        totalPagesReported = parsed.totalPages;
      }

      if (parsed.reviews.length === 0) break;
      for (const rev of parsed.reviews) {
        if (!seenReviewIds.has(rev.externalReviewId)) {
          seenReviewIds.add(rev.externalReviewId);
          reviews.push(rev);
        }
      }

      if (page >= totalPagesReported) break;
      if (!options?.fetchFn) {
        await new Promise((r) => setTimeout(r, 1500));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Trustpilot fetch error";
      if (page === 1) {
        const [run] = await db
          .insert(schema.brandTrustpilotRuns)
          .values({
            clientId,
            checkedAt: now,
            trustpilotUrl: target.url,
            scrapeStatus: "error",
            errorMessage: msg.slice(0, 240),
          })
          .returning();
        await db
          .update(schema.clients)
          .set({ lastTrustpilotCheckedAt: now, updatedAt: now })
          .where(eq(schema.clients.id, clientId));

        return {
          runId: run.id,
          clientId,
          scrapeStatus: "error",
          source: "public_web",
          trustScore: "",
          totalReviews: null,
          scrapedReviewCount: 0,
          pagesScraped: 0,
          usedBrowser,
          isBaseline: false,
          addedCount: 0,
          removedCount: 0,
          addedReviewIds: [],
          removedReviewIds: [],
          errorMessage: run.errorMessage,
        };
      }
      partialScrape = true;
      break;
    }
  }

  return applyTrustpilotSnapshotDiff({
    client,
    trustpilotUrl: target.url,
    trustpilotDomain: target.domain,
    trustScore,
    totalReviews,
    starsDistribution,
    reviews,
    pagesScraped,
    totalPagesReported,
    partialScrape,
    usedBrowser,
    source: "public_web",
    actorLabel: options?.actorLabel ?? "Trustpilot Daily Worker",
    now,
  });
}

export async function getBrandMonitorOverview(clientIds: number[]) {
  const db = getDb();
  if (clientIds.length === 0) {
    return {
      socialByClient: new Map<number, Array<typeof schema.brandSocialLinks.$inferSelect>>(),
      latestRunByClient: new Map<number, typeof schema.brandTrustpilotRuns.$inferSelect>(),
      recentEventsByClient: new Map<
        number,
        Array<typeof schema.brandTrustpilotEvents.$inferSelect>
      >(),
      reviewCountsByClient: new Map<number, { active: number; removed: number }>(),
    };
  }

  const [allSocials, allRuns, allEvents, allReviews] = await Promise.all([
    db
      .select()
      .from(schema.brandSocialLinks)
      .where(inArray(schema.brandSocialLinks.clientId, clientIds)),
    db
      .select()
      .from(schema.brandTrustpilotRuns)
      .where(inArray(schema.brandTrustpilotRuns.clientId, clientIds))
      .orderBy(desc(schema.brandTrustpilotRuns.checkedAt), desc(schema.brandTrustpilotRuns.id)),
    db
      .select()
      .from(schema.brandTrustpilotEvents)
      .where(inArray(schema.brandTrustpilotEvents.clientId, clientIds))
      .orderBy(
        desc(schema.brandTrustpilotEvents.detectedAt),
        desc(schema.brandTrustpilotEvents.id)
      ),
    db
      .select({
        clientId: schema.brandTrustpilotReviews.clientId,
        status: schema.brandTrustpilotReviews.status,
      })
      .from(schema.brandTrustpilotReviews)
      .where(inArray(schema.brandTrustpilotReviews.clientId, clientIds)),
  ]);

  const socialByClient = new Map<number, Array<typeof schema.brandSocialLinks.$inferSelect>>();
  for (const s of allSocials) {
    const arr = socialByClient.get(s.clientId) ?? [];
    arr.push(s);
    socialByClient.set(s.clientId, arr);
  }

  const latestRunByClient = new Map<number, typeof schema.brandTrustpilotRuns.$inferSelect>();
  for (const r of allRuns) {
    if (!latestRunByClient.has(r.clientId)) {
      latestRunByClient.set(r.clientId, r);
    }
  }

  const recentEventsByClient = new Map<
    number,
    Array<typeof schema.brandTrustpilotEvents.$inferSelect>
  >();
  for (const ev of allEvents) {
    const arr = recentEventsByClient.get(ev.clientId) ?? [];
    if (arr.length < 25) {
      arr.push(ev);
      recentEventsByClient.set(ev.clientId, arr);
    }
  }

  const reviewCountsByClient = new Map<number, { active: number; removed: number }>();
  for (const rev of allReviews) {
    const curr = reviewCountsByClient.get(rev.clientId) ?? { active: 0, removed: 0 };
    if (rev.status === "removed") curr.removed++;
    else curr.active++;
    reviewCountsByClient.set(rev.clientId, curr);
  }

  return {
    socialByClient,
    latestRunByClient,
    recentEventsByClient,
    reviewCountsByClient,
  };
}

