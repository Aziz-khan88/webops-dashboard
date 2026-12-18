import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import { logActivity } from "@/server/activity";
import { dispatchInternalAlert } from "@/server/monitoring/engine";
import type { ParsedTrustpilotReview, TrustpilotRunResult } from "./types";

/**
 * Shared Diff Core: compares any parsed Trustpilot snapshot (from Official API, Public Web,
 * Manual CSV/JSON/HTML Import, or Webhook) against persisted brand_trustpilot_reviews to
 * record exact New Added, Old Removed, and Reappeared reviews + emit deduplicated alerts.
 */
export async function applyTrustpilotSnapshotDiff(input: {
  client: typeof schema.clients.$inferSelect;
  trustpilotUrl: string;
  trustpilotDomain: string;
  trustScore: string;
  totalReviews: number | null;
  starsDistribution: Record<string, number>;
  reviews: ParsedTrustpilotReview[];
  pagesScraped: number;
  totalPagesReported: number;
  partialScrape: boolean;
  usedBrowser: boolean;
  source: "official_api" | "public_web" | "manual_import" | "webhook";
  actorLabel: string;
  now?: Date;
  businessUnitId?: string;
}): Promise<TrustpilotRunResult> {
  const db = getDb();
  const now = input.now ?? new Date();
  const clientId = input.client.id;

  const scrapedMap = new Map<string, ParsedTrustpilotReview>();
  for (const rev of input.reviews) {
    scrapedMap.set(rev.externalReviewId, rev);
  }

  const priorOkRuns = await db
    .select({ id: schema.brandTrustpilotRuns.id })
    .from(schema.brandTrustpilotRuns)
    .where(
      and(
        eq(schema.brandTrustpilotRuns.clientId, clientId),
        eq(schema.brandTrustpilotRuns.scrapeStatus, "ok")
      )
    )
    .limit(1);

  const isBaseline = priorOkRuns.length === 0;

  const [run] = await db
    .insert(schema.brandTrustpilotRuns)
    .values({
      clientId,
      checkedAt: now,
      trustpilotUrl: input.trustpilotUrl,
      scrapeStatus: "ok",
      trustScore: input.trustScore,
      totalReviews: input.totalReviews,
      starsDistribution: input.starsDistribution,
      scrapedReviewCount: scrapedMap.size,
      pagesScraped: input.pagesScraped,
      isBaseline,
    })
    .returning();

  const existingReviews = await db
    .select()
    .from(schema.brandTrustpilotReviews)
    .where(eq(schema.brandTrustpilotReviews.clientId, clientId));

  const existingByExtId = new Map(existingReviews.map((r) => [r.externalReviewId, r]));

  const addedReviewIds: string[] = [];
  const removedReviewIds: string[] = [];
  let lowStarAddedCount = 0;

  // 1. Added / Reappeared / Still Active
  for (const rev of scrapedMap.values()) {
    const existing = existingByExtId.get(rev.externalReviewId);
    if (!existing) {
      const [inserted] = await db
        .insert(schema.brandTrustpilotReviews)
        .values({
          clientId,
          externalReviewId: rev.externalReviewId,
          authorName: rev.authorName,
          rating: rev.rating,
          title: rev.title,
          body: rev.body,
          publishedAt: rev.publishedAt,
          reviewUrl: rev.reviewUrl,
          replyText: rev.replyText,
          status: "active",
          firstSeenAt: now,
          lastSeenAt: now,
          firstSeenRunId: run.id,
        })
        .returning();

      if (!isBaseline) {
        addedReviewIds.push(rev.externalReviewId);
        if (rev.rating <= 2) lowStarAddedCount++;
        await db.insert(schema.brandTrustpilotEvents).values({
          clientId,
          runId: run.id,
          reviewId: inserted.id,
          externalReviewId: rev.externalReviewId,
          eventType: "added",
          authorName: rev.authorName,
          rating: rev.rating,
          title: rev.title,
          bodySnippet: rev.body.slice(0, 220),
          publishedAt: rev.publishedAt,
          detectedAt: now,
        });
      }
    } else if (existing.status === "removed") {
      await db
        .update(schema.brandTrustpilotReviews)
        .set({
          status: "active",
          authorName: rev.authorName || existing.authorName,
          rating: rev.rating,
          title: rev.title || existing.title,
          body: rev.body || existing.body,
          replyText: rev.replyText,
          lastSeenAt: now,
          removedAt: null,
          removedInRunId: null,
        })
        .where(eq(schema.brandTrustpilotReviews.id, existing.id));

      if (!isBaseline) {
        addedReviewIds.push(rev.externalReviewId);
        await db.insert(schema.brandTrustpilotEvents).values({
          clientId,
          runId: run.id,
          reviewId: existing.id,
          externalReviewId: rev.externalReviewId,
          eventType: "reappeared",
          authorName: rev.authorName,
          rating: rev.rating,
          title: rev.title,
          bodySnippet: rev.body.slice(0, 220),
          publishedAt: rev.publishedAt,
          detectedAt: now,
        });
      }
    } else {
      await db
        .update(schema.brandTrustpilotReviews)
        .set({
          authorName: rev.authorName || existing.authorName,
          rating: rev.rating,
          title: rev.title || existing.title,
          body: rev.body || existing.body,
          replyText: rev.replyText,
          lastSeenAt: now,
        })
        .where(eq(schema.brandTrustpilotReviews.id, existing.id));
    }
  }

  // 2. Old Removed Reviews
  if (!isBaseline) {
    const coveredAllPages =
      !input.partialScrape &&
      (input.pagesScraped >= input.totalPagesReported ||
        (input.totalReviews !== null && scrapedMap.size >= input.totalReviews));

    const scrapedDates = Array.from(scrapedMap.values())
      .map((r) => r.publishedAt?.getTime() ?? null)
      .filter((t): t is number => t !== null);
    const oldestScrapedTs = scrapedDates.length > 0 ? Math.min(...scrapedDates) : null;

    for (const existing of existingReviews) {
      if (existing.status !== "active") continue;
      if (scrapedMap.has(existing.externalReviewId)) continue;

      const withinScrapedWindow =
        coveredAllPages ||
        (existing.publishedAt !== null &&
          oldestScrapedTs !== null &&
          existing.publishedAt.getTime() > oldestScrapedTs);

      if (!withinScrapedWindow) continue;

      removedReviewIds.push(existing.externalReviewId);
      await db
        .update(schema.brandTrustpilotReviews)
        .set({
          status: "removed",
          removedAt: now,
          removedInRunId: run.id,
        })
        .where(eq(schema.brandTrustpilotReviews.id, existing.id));

      await db.insert(schema.brandTrustpilotEvents).values({
        clientId,
        runId: run.id,
        reviewId: existing.id,
        externalReviewId: existing.externalReviewId,
        eventType: "removed",
        authorName: existing.authorName,
        rating: existing.rating,
        title: existing.title,
        bodySnippet: existing.body.slice(0, 220),
        publishedAt: existing.publishedAt,
        detectedAt: now,
      });
    }
  }

  await db
    .update(schema.brandTrustpilotRuns)
    .set({
      addedCount: addedReviewIds.length,
      removedCount: removedReviewIds.length,
      addedReviewIds,
      removedReviewIds,
    })
    .where(eq(schema.brandTrustpilotRuns.id, run.id));

  await db
    .update(schema.clients)
    .set({
      trustpilotDomain: input.client.trustpilotDomain || input.trustpilotDomain,
      trustpilotUrl: input.client.trustpilotUrl || input.trustpilotUrl,
      ...(input.businessUnitId ? { trustpilotBusinessUnitId: input.businessUnitId } : {}),
      lastTrustpilotCheckedAt: now,
      updatedAt: now,
    })
    .where(eq(schema.clients.id, clientId));

  if (!isBaseline && (addedReviewIds.length > 0 || removedReviewIds.length > 0)) {
    const severity: "critical" | "warning" | "info" =
      lowStarAddedCount > 0
        ? "critical"
        : removedReviewIds.length > 0
        ? "warning"
        : "info";

    const parts: string[] = [];
    if (addedReviewIds.length > 0) parts.push(`+${addedReviewIds.length} new`);
    if (removedReviewIds.length > 0) parts.push(`-${removedReviewIds.length} removed`);

    const title = `Trustpilot Change (${input.client.name}): ${parts.join(", ")}`;
    const body = `Score ${input.trustScore || "N/A"}★ (${input.totalReviews ?? scrapedMap.size} total). ${parts.join(
      " and "
    )} review(s) detected on ${input.trustpilotDomain}.${
      lowStarAddedCount > 0 ? ` Includes ${lowStarAddedCount} low-star (1-2★) review(s).` : ""
    }`;

    const dedupeKey = `tp-diff-${clientId}-run-${run.id}`;
    const dispatched = await dispatchInternalAlert({
      title,
      body,
      severity,
      actionUrl: `/brands?brandId=${clientId}`,
    });

    await db.insert(schema.notifications).values({
      websiteId: null,
      category: "trustpilot_change",
      severity,
      title,
      body,
      actionUrl: `/brands?brandId=${clientId}`,
      dedupeKey,
      isRead: false,
      alertDispatched: dispatched,
    });
  }

  await logActivity({
    clientId,
    actorLabel: input.actorLabel,
    eventType: "trustpilot_check",
    summary: isBaseline
      ? `Captured Trustpilot baseline (${input.source}) for ${input.client.name}: ${
          input.trustScore || "N/A"
        }★, ${scrapedMap.size} review(s)`
      : `Trustpilot diff (${input.source}) for ${input.client.name}: +${addedReviewIds.length} added, -${removedReviewIds.length} removed (${input.trustScore || "N/A"}★)`,
    metadata: {
      runId: run.id,
      source: input.source,
      trustpilotUrl: input.trustpilotUrl,
      trustScore: input.trustScore,
      totalReviews: input.totalReviews,
      scrapedReviewCount: scrapedMap.size,
      pagesScraped: input.pagesScraped,
      usedBrowser: input.usedBrowser,
      isBaseline,
      addedCount: addedReviewIds.length,
      removedCount: removedReviewIds.length,
    },
  });

  return {
    runId: run.id,
    clientId,
    scrapeStatus: "ok",
    source: input.source,
    trustScore: input.trustScore,
    totalReviews: input.totalReviews,
    scrapedReviewCount: scrapedMap.size,
    pagesScraped: input.pagesScraped,
    usedBrowser: input.usedBrowser,
    isBaseline,
    addedCount: addedReviewIds.length,
    removedCount: removedReviewIds.length,
    addedReviewIds,
    removedReviewIds,
    errorMessage: "",
  };
}
