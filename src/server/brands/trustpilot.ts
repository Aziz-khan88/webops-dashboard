import crypto from "node:crypto";
import * as cheerio from "cheerio";
import * as XLSX from "xlsx";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import { logActivity } from "@/server/activity";
import { dispatchInternalAlert } from "@/server/monitoring/engine";
import { getWorkspaceSecurityConfig } from "@/server/security/workspaceConfig";
import {
  detectAntiBotChallenge,
  fetchPageDeep,
  type DeepFetchOverrideFn,
  type DeepScrapeMode,
} from "@/server/brands/scraperEngine";
import { runPythonTrustpilotScrape } from "@/server/brands/trustpilotPython";

export interface ParsedTrustpilotReview {
  externalReviewId: string;
  authorName: string;
  rating: number;
  title: string;
  body: string;
  publishedAt: Date | null;
  reviewUrl: string;
  replyText: string;
}

export interface ParsedTrustpilotPage {
  businessName: string;
  trustScore: string;
  totalReviews: number | null;
  starsDistribution: Record<string, number>;
  totalPages: number;
  reviews: ParsedTrustpilotReview[];
  extractionMethod: "official_api" | "next_data" | "json_ld" | "cheerio_dom" | "import_json" | "import_csv";
}

export interface TrustpilotRunResult {
  runId: number;
  clientId: number;
  scrapeStatus: "ok" | "not_found" | "blocked" | "error";
  source: "official_api" | "public_web" | "manual_import" | "webhook";
  trustScore: string;
  totalReviews: number | null;
  scrapedReviewCount: number;
  pagesScraped: number;
  usedBrowser: boolean;
  isBaseline: boolean;
  addedCount: number;
  removedCount: number;
  addedReviewIds: string[];
  removedReviewIds: string[];
  errorMessage: string;
}

export type TrustpilotFetchFn = DeepFetchOverrideFn;

// Matches real Trustpilot hosts only (trustpilot.com, uk.trustpilot.com, trustpilot.co.uk)
// and rejects look-alikes such as nottrustpilot.com or trustpilot.example.org.
const TRUSTPILOT_HOST_RE = /^(?:[a-z0-9-]+\.)*trustpilot(?:\.[a-z]{2,3}){1,2}$/i;

export function normalizeTrustpilotTarget(input: {
  trustpilotUrl?: string;
  trustpilotDomain?: string;
  fallbackDomain?: string;
}): { domain: string; url: string } | null {
  const rawUrl = (input.trustpilotUrl ?? "").trim();
  if (rawUrl) {
    try {
      const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(rawUrl);
      const parsed = new URL(hasScheme ? rawUrl : `https://${rawUrl}`);
      if (
        (parsed.protocol === "http:" || parsed.protocol === "https:") &&
        !parsed.username &&
        !parsed.password
      ) {
        const host = parsed.hostname.toLowerCase();
        if (TRUSTPILOT_HOST_RE.test(host)) {
          const match = parsed.pathname.match(/^\/review\/([^/?#]+)/i);
          if (match?.[1]) {
            const domain = match[1].toLowerCase().replace(/^www\./, "");
            return { domain, url: `https://${host}/review/${domain}` };
          }
        } else {
          const cleanHost = host.replace(/^www\./, "");
          if (cleanHost && cleanHost.includes(".") && !cleanHost.includes("trustpilot")) {
            return { domain: cleanHost, url: `https://www.trustpilot.com/review/${cleanHost}` };
          }
        }
      }
    } catch {
      // fall through
    }
  }

  const rawDomain = (input.trustpilotDomain || input.fallbackDomain || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0];

  if (!rawDomain || !rawDomain.includes(".")) {
    return null;
  }

  return {
    domain: rawDomain,
    url: `https://www.trustpilot.com/review/${rawDomain}`,
  };
}

function deterministicReviewId(author: string, publishedIso: string, title: string): string {
  const hash = crypto
    .createHash("sha1")
    .update(`${author.toLowerCase().trim()}|${publishedIso}|${title.toLowerCase().trim()}`)
    .digest("hex")
    .slice(0, 16);
  return `tp-hash-${hash}`;
}

function parseSafeDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value !== "string" || !value.trim()) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * 3-Tier Cheerio Trustpilot HTML Extractor:
 * 1. <script id="__NEXT_DATA__"> embedded Next.js state
 * 2. <script type="application/ld+json"> structured Schema.org data
 * 3. Cheerio DOM Review Card parser (article[data-service-review-card-paper])
 */
export function parseTrustpilotPageHtml(html: string): ParsedTrustpilotPage | null {
  const $ = cheerio.load(html || "");

  // Tier 1: __NEXT_DATA__
  const nextDataText = $("script#__NEXT_DATA__").first().text();
  if (nextDataText.trim()) {
    try {
      const nextJson = JSON.parse(nextDataText) as {
        props?: {
          pageProps?: {
            businessUnit?: {
              displayName?: string;
              trustScore?: number | string;
              numberOfReviews?: number;
            };
            filters?: {
              pagination?: { totalPages?: number; totalCount?: number };
              reviewStatistics?: {
                ratings?: {
                  one?: number;
                  two?: number;
                  three?: number;
                  four?: number;
                  five?: number;
                };
              };
            };
            reviews?: Array<{
              id?: string;
              title?: string;
              text?: string;
              rating?: number;
              consumer?: { displayName?: string };
              dates?: { publishedDate?: string; experiencedDate?: string };
              reply?: { message?: string } | null;
            }>;
          };
        };
      };

      const pageProps = nextJson.props?.pageProps;
      if (pageProps && (pageProps.businessUnit || Array.isArray(pageProps.reviews))) {
        const bu = pageProps.businessUnit;
        const ratings = pageProps.filters?.reviewStatistics?.ratings;
        const starsDistribution: Record<string, number> = {};
        if (ratings) {
          if (typeof ratings.five === "number") starsDistribution["5"] = ratings.five;
          if (typeof ratings.four === "number") starsDistribution["4"] = ratings.four;
          if (typeof ratings.three === "number") starsDistribution["3"] = ratings.three;
          if (typeof ratings.two === "number") starsDistribution["2"] = ratings.two;
          if (typeof ratings.one === "number") starsDistribution["1"] = ratings.one;
        }

        const reviews: ParsedTrustpilotReview[] = (pageProps.reviews ?? [])
          .filter((r) => Boolean(r && (r.id || r.title || r.text)))
          .map((r) => {
            const pubDate = parseSafeDate(r.dates?.publishedDate ?? r.dates?.experiencedDate);
            const authorName = (r.consumer?.displayName ?? "Anonymous").trim();
            const title = (r.title ?? "").trim();
            const body = (r.text ?? "").trim();
            const extId =
              r.id?.trim() ||
              deterministicReviewId(
                authorName,
                pubDate?.toISOString() ?? "",
                title || body.slice(0, 40)
              );

            return {
              externalReviewId: extId,
              authorName,
              rating: Math.min(5, Math.max(1, Number(r.rating ?? 5) || 5)),
              title,
              body,
              publishedAt: pubDate,
              reviewUrl: r.id ? `https://www.trustpilot.com/reviews/${encodeURIComponent(r.id)}` : "",
              replyText: (r.reply?.message ?? "").trim(),
            };
          });

        const totalReviews =
          typeof bu?.numberOfReviews === "number"
            ? bu.numberOfReviews
            : typeof pageProps.filters?.pagination?.totalCount === "number"
            ? pageProps.filters.pagination.totalCount
            : null;

        const totalPages = Math.max(
          1,
          Number(
            pageProps.filters?.pagination?.totalPages ??
              (totalReviews ? Math.ceil(totalReviews / 20) : 1)
          ) || 1
        );

        return {
          businessName: bu?.displayName ?? "",
          trustScore:
            bu?.trustScore !== undefined && bu?.trustScore !== null ? String(bu.trustScore) : "",
          totalReviews,
          starsDistribution,
          totalPages,
          reviews,
          extractionMethod: "next_data",
        };
      }
    } catch {
      // Fall through to Tier 2
    }
  }

  // Tier 2: JSON-LD via Cheerio
  let businessName = "";
  let trustScore = "";
  let totalReviews: number | null = null;
  const ldReviews: ParsedTrustpilotReview[] = [];

  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).text();
    if (!raw.trim()) return;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const nodes: Array<Record<string, unknown>> = Array.isArray(parsed["@graph"])
        ? (parsed["@graph"] as Array<Record<string, unknown>>)
        : [parsed];

      for (const node of nodes) {
        const type = String(node["@type"] ?? "");
        if (type === "Organization" || type === "LocalBusiness") {
          if (typeof node.name === "string" && !businessName) businessName = node.name;
          const agg = node.aggregateRating as Record<string, unknown> | undefined;
          if (agg) {
            if (agg.ratingValue !== undefined) trustScore = String(agg.ratingValue);
            if (agg.reviewCount !== undefined) {
              const n = Number(agg.reviewCount);
              if (!Number.isNaN(n)) totalReviews = n;
            }
          }
        }
        if (type === "AggregateRating") {
          if (node.ratingValue !== undefined) trustScore = String(node.ratingValue);
          if (node.reviewCount !== undefined) {
            const n = Number(node.reviewCount);
            if (!Number.isNaN(n)) totalReviews = n;
          }
        }
        if (type === "Review") {
          const authorObj = node.author as { name?: string } | undefined;
          const ratingObj = node.reviewRating as { ratingValue?: number | string } | undefined;
          const authorName = String(authorObj?.name ?? "Anonymous").trim();
          const title = String(node.headline ?? "").trim();
          const body = String(node.reviewBody ?? "").trim();
          const pubDate = parseSafeDate(node.datePublished);
          const idFromUrl =
            typeof node["@id"] === "string"
              ? node["@id"].split("/").filter(Boolean).pop() ?? ""
              : "";
          const extId =
            idFromUrl ||
            deterministicReviewId(
              authorName,
              pubDate?.toISOString() ?? "",
              title || body.slice(0, 40)
            );

          ldReviews.push({
            externalReviewId: extId,
            authorName,
            rating: Math.min(5, Math.max(1, Number(ratingObj?.ratingValue ?? 5) || 5)),
            title,
            body,
            publishedAt: pubDate,
            reviewUrl:
              typeof node["@id"] === "string" && node["@id"].startsWith("http") ? node["@id"] : "",
            replyText: "",
          });
        }
      }
    } catch {
      // skip malformed JSON-LD block
    }
  });

  if (ldReviews.length > 0 || trustScore || totalReviews !== null) {
    return {
      businessName,
      trustScore,
      totalReviews,
      starsDistribution: {},
      totalPages: totalReviews ? Math.max(1, Math.ceil(totalReviews / 20)) : 1,
      reviews: ldReviews,
      extractionMethod: "json_ld",
    };
  }

  // Tier 3: Cheerio DOM Review Card Parser (stable data-* attrs + resilient class-prefix fallback)
  const domReviews: ParsedTrustpilotReview[] = [];
  const cardSelector =
    'article[data-service-review-card-paper], [data-service-review-card-paper="true"], article[data-review-id], article:has([data-service-review-rating])';

  $(cardSelector).each((_, cardEl) => {
    const card = $(cardEl);
    const authorName =
      card
        .find(
          '[data-consumer-name-typography="true"], [data-consumer-name-typography], [class*="consumerName"]'
        )
        .first()
        .text()
        .trim() || "Anonymous";
    const title = card
      .find(
        '[data-service-review-title-typography="true"], [data-service-review-title-typography], h2'
      )
      .first()
      .text()
      .trim();
    const body = card
      .find(
        '[data-service-review-text-typography="true"], [data-service-review-text-typography], [class*="styles_reviewContent"]'
      )
      .first()
      .text()
      .trim();
    const replyText = card
      .find("[data-service-review-business-reply-text-typography]")
      .first()
      .text()
      .trim();
    const ratingAttr =
      card.find("[data-service-review-rating]").first().attr("data-service-review-rating") ||
      card.find('[class*="styles_reviewHeader"]').first().attr("data-service-review-rating") ||
      card.attr("data-service-review-rating") ||
      "5";
    const rating = Math.min(5, Math.max(1, Number.parseInt(ratingAttr, 10) || 5));

    const timeAttr = card.find("time[datetime]").first().attr("datetime") || "";
    const publishedAt = parseSafeDate(timeAttr);

    const reviewHref = card.find('a[href*="/reviews/"]').first().attr("href") || "";
    const hrefIdMatch = reviewHref.match(/\/reviews\/([^/?#]+)/i);
    const rawId = card.attr("data-review-id") || hrefIdMatch?.[1] || "";
    const extId =
      rawId ||
      deterministicReviewId(
        authorName,
        publishedAt?.toISOString() ?? "",
        title || body.slice(0, 40)
      );

    if (title || body || rawId) {
      domReviews.push({
        externalReviewId: extId,
        authorName,
        rating,
        title,
        body,
        publishedAt,
        reviewUrl: rawId ? `https://www.trustpilot.com/reviews/${encodeURIComponent(rawId)}` : "",
        replyText,
      });
    }
  });

  if (domReviews.length > 0) {
    const scoreText = $('[data-rating-typography="true"], [data-rating-typography]')
      .first()
      .text()
      .trim();
    const scoreMatch = scoreText.match(/\d+(?:\.\d+)?/);
    const domScore = scoreMatch?.[0] ?? "";

    const countText = $('[data-reviews-count-typography="true"], [data-reviews-count-typography]')
      .first()
      .text()
      .replace(/,/g, "");
    const countMatch = countText.match(/\d+/);
    const domTotal = countMatch ? Number.parseInt(countMatch[0], 10) : domReviews.length;

    const lastPageLink = $('a[data-pagination-button-last-link="true"]').first().text().trim();
    const domPages = Math.max(1, Number.parseInt(lastPageLink, 10) || Math.ceil(domTotal / 20));

    return {
      businessName: $("h1").first().text().trim(),
      trustScore: domScore,
      totalReviews: domTotal,
      starsDistribution: {},
      totalPages: domPages,
      reviews: domReviews,
      extractionMethod: "cheerio_dom",
    };
  }

  return null;
}

/**
 * Normalizes a review object from Official Trustpilot API JSON, custom JSON, or webhook payload.
 */
function normalizeFlexibleReviewObject(raw: Record<string, unknown>): ParsedTrustpilotReview | null {
  const consumer = raw.consumer as { displayName?: string } | undefined;
  const authorObj = (raw.author ?? raw.Author) as { name?: string } | string | undefined;
  const authorName = String(
    raw.authorName ??
      raw.author_name ??
      consumer?.displayName ??
      (typeof authorObj === "string" ? authorObj : authorObj?.name) ??
      raw.consumerName ??
      raw.Username ??
      raw.username ??
      raw.name ??
      "Anonymous"
  ).trim();

  const title = String(raw.title ?? raw.Title ?? raw.headline ?? raw.Heading ?? raw.heading ?? "").trim();
  const body = String(raw.body ?? raw.Body ?? raw.text ?? raw.Text ?? raw.content ?? raw.reviewBody ?? "").trim();

  const rawRating = Number(raw.rating ?? raw.Rating ?? raw.stars ?? raw.score ?? 5);
  const rating = Math.min(5, Math.max(1, Number.isNaN(rawRating) ? 5 : Math.round(rawRating)));

  const dates = raw.dates as { publishedDate?: string; experiencedDate?: string } | undefined;
  const publishedAt = parseSafeDate(
    raw.publishedAt ??
      raw.published_at ??
      raw.createdAt ??
      raw.created_at ??
      raw.datePublished ??
      raw.date ??
      raw.Date ??
      raw.ExperienceDate ??
      dates?.publishedDate ??
      dates?.experiencedDate
  );

  const companyReply = raw.companyReply as { text?: string; message?: string } | undefined;
  const replyObj = (raw.reply ?? raw.Reply) as { message?: string; text?: string } | string | undefined;
  const replyText = String(
    raw.replyText ??
      raw.reply_text ??
      companyReply?.text ??
      companyReply?.message ??
      (typeof replyObj === "string" ? replyObj : replyObj?.message ?? replyObj?.text) ??
      ""
  ).trim();

  const explicitId = String(
    raw.externalReviewId ?? raw.external_review_id ?? raw.ReviewId ?? raw.reviewId ?? raw.id ?? ""
  ).trim();
  if (!explicitId && !title && !body) return null;

  const externalReviewId =
    explicitId ||
    deterministicReviewId(authorName, publishedAt?.toISOString() ?? "", title || body.slice(0, 40));

  const reviewUrl = String(
    raw.reviewUrl ??
      raw.review_url ??
      raw.url ??
      (explicitId && !explicitId.startsWith("tp-hash-")
        ? `https://www.trustpilot.com/reviews/${encodeURIComponent(explicitId)}`
        : "")
  ).trim();

  return {
    externalReviewId,
    authorName,
    rating,
    title,
    body,
    publishedAt,
    reviewUrl,
    replyText,
  };
}

/**
 * Parses imported Trustpilot snapshots in HTML, JSON, or CSV/XLSX format so users can
 * run daily New Added / Old Removed diffs from Official API exports, browser saves, or webhooks.
 */
export function parseTrustpilotImportPayload(input: {
  format?: "auto" | "json" | "csv" | "html";
  textContent?: string;
  fileBuffer?: Buffer;
  reviewsJson?: Array<Record<string, unknown>>;
  trustScore?: string | number;
  totalReviews?: number;
}): ParsedTrustpilotPage {
  if (Array.isArray(input.reviewsJson)) {
    const reviews = input.reviewsJson
      .map((r) => normalizeFlexibleReviewObject(r))
      .filter((r): r is ParsedTrustpilotReview => Boolean(r));
    const avg =
      reviews.length > 0
        ? (reviews.reduce((acc, r) => acc + r.rating, 0) / reviews.length).toFixed(1)
        : "";
    return {
      businessName: "",
      trustScore: input.trustScore !== undefined ? String(input.trustScore) : avg,
      totalReviews: input.totalReviews ?? reviews.length,
      starsDistribution: buildStarsDistribution(reviews),
      totalPages: 1,
      reviews,
      extractionMethod: "import_json",
    };
  }

  const rawText = input.textContent?.trim() ?? "";
  const fmt = input.format ?? "auto";

  // 1. HTML (browser-saved Trustpilot page)
  if (
    fmt === "html" ||
    (fmt === "auto" && (rawText.startsWith("<!") || rawText.includes("<html") || rawText.includes("__NEXT_DATA__")))
  ) {
    const parsedHtml = parseTrustpilotPageHtml(rawText);
    if (!parsedHtml) {
      throw new Error("Could not find Trustpilot reviews inside the provided HTML.");
    }
    return parsedHtml;
  }

  // 2. JSON or JSONL (array of reviews, newline-delimited JSON, Trustpilot API response, or { reviews: [...] })
  if (fmt === "json" || (fmt === "auto" && (rawText.startsWith("{") || rawText.startsWith("[")))) {
    let data: unknown;
    try {
      data = JSON.parse(rawText) as unknown;
    } catch {
      // Support JSONL (one JSON review object per line, e.g. trustpilot-scraper -o reviews.jsonl)
      const lines = rawText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const parsedLines: unknown[] = [];
      for (const line of lines) {
        parsedLines.push(JSON.parse(line));
      }
      data = parsedLines;
    }
    const arr = Array.isArray(data)
      ? data
      : Array.isArray((data as Record<string, unknown>)?.reviews)
      ? ((data as Record<string, unknown>).reviews as unknown[])
      : [];
    const reviews = arr
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item) => normalizeFlexibleReviewObject(item))
      .filter((r): r is ParsedTrustpilotReview => Boolean(r));

    const meta = !Array.isArray(data) && data && typeof data === "object"
      ? (data as Record<string, unknown>)
      : {};
    const avg =
      reviews.length > 0
        ? (reviews.reduce((acc, r) => acc + r.rating, 0) / reviews.length).toFixed(1)
        : "";

    return {
      businessName: String(meta.businessName ?? meta.displayName ?? ""),
      trustScore:
        meta.trustScore !== undefined
          ? String(meta.trustScore)
          : input.trustScore !== undefined
          ? String(input.trustScore)
          : avg,
      totalReviews:
        typeof meta.totalReviews === "number"
          ? meta.totalReviews
          : input.totalReviews ?? reviews.length,
      starsDistribution: buildStarsDistribution(reviews),
      totalPages: 1,
      reviews,
      extractionMethod: "import_json",
    };
  }

  // 3. CSV or XLSX (Trustpilot Business CSV export)
  const buf = input.fileBuffer ?? Buffer.from(rawText, "utf8");
  if (!buf.length) {
    throw new Error("Import payload is empty. Provide Trustpilot CSV, JSON, or saved HTML.");
  }
  const wb = XLSX.read(buf, { type: "buffer", cellDates: true });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    throw new Error("No worksheet found in uploaded Trustpilot file.");
  }
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[sheetName], {
    defval: "",
    raw: false,
  });

  const reviews: ParsedTrustpilotReview[] = [];
  for (const row of rows) {
    const pick = (re: RegExp): string => {
      for (const [k, v] of Object.entries(row)) {
        if (re.test(k.trim().replace(/\s+/g, "_"))) {
          return String(v ?? "").trim();
        }
      }
      return "";
    };

    const normalized = normalizeFlexibleReviewObject({
      externalReviewId: pick(/^(review_?id|id|external_?id)$/i),
      authorName: pick(
        /^(username|user_?name|author|author_?name|consumer|consumer_?name|reviewer|customer|name)$/i
      ),
      rating: pick(/^(rating|stars|star_?rating|score)$/i) || "5",
      title: pick(/^(title|review_?title|headline|heading|subject)$/i),
      body: pick(/^(body|text|content|review_?text|review_?content|review_?body|comment|message)$/i),
      publishedAt: pick(/^(published|published_?at|created|created_?at|date|review_?date)$/i),
      replyText: pick(/^(reply|reply_?text|company_?reply|business_?reply|response)$/i),
      reviewUrl: pick(/^(url|review_?url|link)$/i),
    });
    if (normalized) reviews.push(normalized);
  }

  const avg =
    reviews.length > 0
      ? (reviews.reduce((acc, r) => acc + r.rating, 0) / reviews.length).toFixed(1)
      : "";

  return {
    businessName: "",
    trustScore: input.trustScore !== undefined ? String(input.trustScore) : avg,
    totalReviews: input.totalReviews ?? reviews.length,
    starsDistribution: buildStarsDistribution(reviews),
    totalPages: 1,
    reviews,
    extractionMethod: "import_csv",
  };
}

function buildStarsDistribution(reviews: ParsedTrustpilotReview[]): Record<string, number> {
  const dist: Record<string, number> = { "5": 0, "4": 0, "3": 0, "2": 0, "1": 0 };
  for (const r of reviews) {
    const key = String(Math.min(5, Math.max(1, r.rating)));
    dist[key] = (dist[key] ?? 0) + 1;
  }
  return dist;
}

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

/**
 * Official Trustpilot Business API v1 Client (api.trustpilot.com/v1).
 * Uses sanctioned TRUSTPILOT_API_KEY (zero HTTP 403 anti-bot challenges).
 */
async function runOfficialTrustpilotApiCheck(input: {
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
