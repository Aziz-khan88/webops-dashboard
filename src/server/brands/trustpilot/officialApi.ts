import { getDb, schema } from "@/server/db";
import { fetchPageDeep } from "@/server/brands/scraperEngine";
import { applyTrustpilotSnapshotDiff } from "./diffEngine";
import { normalizeFlexibleReviewObject } from "./parser";
import type { ParsedTrustpilotReview, TrustpilotFetchFn, TrustpilotRunResult } from "./types";

/**
 * Official Trustpilot Business API v1 Client (api.trustpilot.com/v1).
 * Uses sanctioned TRUSTPILOT_API_KEY (zero HTTP 403 anti-bot challenges).
 */
export async function runOfficialTrustpilotApiCheck(input: {
  client: typeof schema.clients.$inferSelect;
  target: { domain: string; url: string };
  apiKey: string;
  maxPages: number;
  fetchFn?: TrustpilotFetchFn;
  actorLabel: string;
  now: Date;
}): Promise<TrustpilotRunResult> {
  const db = getDb();
  const apiHeaders = { accept: "application/json", apikey: input.apiKey };

  let businessUnitId = input.client.trustpilotBusinessUnitId?.trim() || "";
  let trustScore = "";
  let totalReviews: number | null = null;
  let starsDistribution: Record<string, number> = {};

  // Step 1: Resolve Business Unit metadata (by cached ID or domain lookup)
  const findUrl = businessUnitId
    ? `https://api.trustpilot.com/v1/business-units/${encodeURIComponent(businessUnitId)}?apikey=${encodeURIComponent(
        input.apiKey
      )}`
    : `https://api.trustpilot.com/v1/business-units/find?name=${encodeURIComponent(
        input.target.domain
      )}&apikey=${encodeURIComponent(input.apiKey)}`;

  const buRes = await fetchPageDeep(findUrl, {
    mode: "http",
    timeoutMs: 12000,
    maxBodyBytes: 400_000,
    headers: apiHeaders,
    customFetchFn: input.fetchFn,
  });

  if (buRes.status === 404) {
    const [run] = await db
      .insert(schema.brandTrustpilotRuns)
      .values({
        clientId: input.client.id,
        checkedAt: input.now,
        trustpilotUrl: input.target.url,
        scrapeStatus: "not_found",
        errorMessage: `Trustpilot API returned 404 for ${input.target.domain}. Verify domain or Business Unit ID.`,
      })
      .returning();
    return {
      runId: run.id,
      clientId: input.client.id,
      scrapeStatus: "not_found",
      source: "official_api",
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

  if (buRes.status < 200 || buRes.status >= 300) {
    const [run] = await db
      .insert(schema.brandTrustpilotRuns)
      .values({
        clientId: input.client.id,
        checkedAt: input.now,
        trustpilotUrl: input.target.url,
        scrapeStatus: "error",
        errorMessage: `Official Trustpilot API returned HTTP ${buRes.status}. Verify TRUSTPILOT_API_KEY in Settings.`,
      })
      .returning();
    return {
      runId: run.id,
      clientId: input.client.id,
      scrapeStatus: "error",
      source: "official_api",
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

  const buJson = JSON.parse(buRes.bodyText) as {
    id?: string;
    score?: { trustScore?: number; stars?: number };
    numberOfReviews?: {
      total?: number;
      fiveStars?: number;
      fourStars?: number;
      threeStars?: number;
      twoStars?: number;
      oneStar?: number;
    };
  };

  businessUnitId = buJson.id || businessUnitId;
  if (buJson.score?.trustScore !== undefined) trustScore = String(buJson.score.trustScore);
  if (typeof buJson.numberOfReviews?.total === "number") {
    totalReviews = buJson.numberOfReviews.total;
  }
  if (buJson.numberOfReviews) {
    starsDistribution = {
      "5": buJson.numberOfReviews.fiveStars ?? 0,
      "4": buJson.numberOfReviews.fourStars ?? 0,
      "3": buJson.numberOfReviews.threeStars ?? 0,
      "2": buJson.numberOfReviews.twoStars ?? 0,
      "1": buJson.numberOfReviews.oneStar ?? 0,
    };
  }

  if (!businessUnitId) {
    throw new Error("Trustpilot API did not return a businessUnit id.");
  }

  // Step 2: Paginate reviews sorted by createdat.desc (100 per page)
  const reviews: ParsedTrustpilotReview[] = [];
  let pagesScraped = 0;
  let partialScrape = false;
  const totalPagesEstimated = totalReviews ? Math.max(1, Math.ceil(totalReviews / 100)) : 1;

  for (let page = 1; page <= input.maxPages; page++) {
    const revUrl = `https://api.trustpilot.com/v1/business-units/${encodeURIComponent(
      businessUnitId
    )}/reviews?apikey=${encodeURIComponent(input.apiKey)}&perPage=100&page=${page}&orderBy=createdat.desc`;

    const revRes = await fetchPageDeep(revUrl, {
      mode: "http",
      timeoutMs: 15000,
      maxBodyBytes: 1_500_000,
      headers: apiHeaders,
      customFetchFn: input.fetchFn,
    });

    if (revRes.status < 200 || revRes.status >= 300) {
      if (page === 1) {
        const [run] = await db
          .insert(schema.brandTrustpilotRuns)
          .values({
            clientId: input.client.id,
            checkedAt: input.now,
            trustpilotUrl: input.target.url,
            scrapeStatus: "error",
            errorMessage: `Trustpilot API reviews endpoint returned HTTP ${revRes.status}.`,
          })
          .returning();
        return {
          runId: run.id,
          clientId: input.client.id,
          scrapeStatus: "error",
          source: "official_api",
          trustScore,
          totalReviews,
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
      partialScrape = true;
      break;
    }

    const revJson = JSON.parse(revRes.bodyText) as {
      reviews?: Array<Record<string, unknown>>;
    };
    const items = revJson.reviews ?? [];
    pagesScraped++;

    for (const item of items) {
      const norm = normalizeFlexibleReviewObject(item);
      if (norm) reviews.push(norm);
    }

    if (items.length < 100 || page >= totalPagesEstimated) {
      break;
    }
  }

  return applyTrustpilotSnapshotDiff({
    client: input.client,
    trustpilotUrl: input.target.url,
    trustpilotDomain: input.target.domain,
    trustScore,
    totalReviews: totalReviews ?? reviews.length,
    starsDistribution,
    reviews,
    pagesScraped,
    totalPagesReported: totalPagesEstimated,
    partialScrape,
    usedBrowser: false,
    source: "official_api",
    actorLabel: input.actorLabel,
    now: input.now,
    businessUnitId,
  });
}
