import type { DeepFetchOverrideFn } from "@/server/brands/scraperEngine";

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
