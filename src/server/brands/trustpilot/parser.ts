import crypto from "node:crypto";
import * as cheerio from "cheerio";
import * as XLSX from "xlsx";
import type { ParsedTrustpilotPage, ParsedTrustpilotReview } from "./types";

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
export function normalizeFlexibleReviewObject(raw: Record<string, unknown>): ParsedTrustpilotReview | null {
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

export function buildStarsDistribution(reviews: ParsedTrustpilotReview[]): Record<string, number> {
  const dist: Record<string, number> = { "5": 0, "4": 0, "3": 0, "2": 0, "1": 0 };
  for (const r of reviews) {
    const key = String(Math.min(5, Math.max(1, r.rating)));
    dist[key] = (dist[key] ?? 0) + 1;
  }
  return dist;
}
