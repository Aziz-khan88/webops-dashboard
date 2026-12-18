export interface SocialLinkItem {
  id: number;
  clientId: number;
  websiteId: number | null;
  platform: string;
  url: string;
  handle: string;
  source: "scraped" | "manual";
  linkStatus: "active" | "restricted" | "broken" | "unknown";
  activityStatus: "active_recent" | "stale" | "live_unverified" | "broken" | "unknown";
  httpStatus: number | null;
  finalUrl: string;
  profileTitle: string;
  activitySummary: string;
  followerHint: string;
  lastActivityAt: string | null;
  lastCheckedAt: string | null;
}

export interface TrustpilotRunItem {
  id: number;
  clientId: number;
  checkedAt: string;
  trustpilotUrl: string;
  scrapeStatus: "ok" | "not_found" | "blocked" | "error";
  trustScore: string;
  totalReviews: number | null;
  starsDistribution: Record<string, number>;
  scrapedReviewCount: number;
  pagesScraped: number;
  isBaseline: boolean;
  addedCount: number;
  removedCount: number;
  addedReviewIds: string[];
  removedReviewIds: string[];
  errorMessage: string;
}

export interface TrustpilotReviewItem {
  id: number;
  externalReviewId: string;
  authorName: string;
  rating: number;
  title: string;
  body: string;
  publishedAt: string | null;
  reviewUrl: string;
  replyText: string;
  status: "active" | "removed";
  firstSeenAt: string;
  lastSeenAt: string;
  removedAt: string | null;
}

export interface TrustpilotEventItem {
  id: number;
  runId: number;
  externalReviewId: string;
  eventType: "added" | "removed" | "reappeared";
  authorName: string;
  rating: number;
  title: string;
  bodySnippet: string;
  publishedAt: string | null;
  detectedAt: string;
}

export interface BrandOverviewItem {
  id: number;
  name: string;
  slug: string;
  recordType: "client" | "in_house";
  niche: string;
  trustpilotDomain: string;
  trustpilotUrl: string;
  trustpilotBusinessUnitId?: string;
  resolvedTrustpilotDomain: string;
  resolvedTrustpilotUrl: string;
  trustpilotEnabled: boolean;
  socialScrapeEnabled: boolean;
  lastSocialScrapedAt: string | null;
  lastTrustpilotCheckedAt: string | null;
  websites: Array<{
    id: number;
    name: string;
    canonicalDomain: string;
    canonicalUrl: string;
    healthStatus: string;
  }>;
  socialLinks: SocialLinkItem[];
  socialSummary: {
    total: number;
    active: number;
    restricted: number;
    broken: number;
    activeRecent: number;
    stale: number;
  };
  trustpilot: {
    latestRun: TrustpilotRunItem | null;
    reviewCounts: { active: number; removed: number };
    recentAdded7d: number;
    recentRemoved7d: number;
    recentEvents: TrustpilotEventItem[];
  };
}

export interface BrandSummaryStats {
  totalBrands: number;
  inHouseCount: number;
  clientCount: number;
  totalSocialLinks: number;
  brokenSocialLinks: number;
  activeRecentSocials: number;
  avgTrustScore: string | null;
  totalTrustpilotReviews: number;
  addedReviews7d: number;
  removedReviews7d: number;
  lastDailyTrustpilotAt: string | null;
  lastDailySocialAt: string | null;
}

export interface BrandDetailPayload {
  brand: BrandOverviewItem;
  websites: BrandOverviewItem["websites"];
  socialLinks: SocialLinkItem[];
  trustpilotRuns: TrustpilotRunItem[];
  trustpilotReviews: TrustpilotReviewItem[];
  trustpilotEvents: TrustpilotEventItem[];
}

export interface ScraperEngineInfo {
  domParser: string;
  xmlParser: string;
  multiPageCrawler: boolean;
  trustpilotApiConfigured?: boolean;
  headlessBrowser: {
    library: string;
    available: boolean;
    engineName: string;
  };
}

export const PLATFORM_SHORT: Record<string, string> = {
  facebook: "FB",
  instagram: "IG",
  linkedin: "IN",
  twitter_x: "X",
  youtube: "YT",
  tiktok: "TT",
  pinterest: "PI",
  threads: "TH",
  trustpilot: "TP",
  other: "WEB",
};

export const PLATFORM_LABEL: Record<string, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  linkedin: "LinkedIn",
  twitter_x: "X (Twitter)",
  youtube: "YouTube",
  tiktok: "TikTok",
  pinterest: "Pinterest",
  threads: "Threads",
  trustpilot: "Trustpilot",
  other: "Social",
};

export function fmtDate(iso?: string | null): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function fmtShortDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

export function socialPillTone(link: SocialLinkItem): string {
  if (link.linkStatus === "broken" || link.activityStatus === "broken") {
    return "border-rose-500/45 bg-rose-500/15 text-rose-200";
  }
  if (link.activityStatus === "active_recent") {
    return "border-emerald-500/45 bg-emerald-500/15 text-emerald-200";
  }
  if (link.activityStatus === "stale") {
    return "border-amber-500/45 bg-amber-500/15 text-amber-200";
  }
  if (link.linkStatus === "restricted" || link.linkStatus === "active") {
    return "border-sky-500/35 bg-sky-500/12 text-sky-200";
  }
  return "border-[#2a2a33] bg-[#1b1f2e] text-slate-300";
}

export function activityBadge(status: SocialLinkItem["activityStatus"]): {
  label: string;
  cls: string;
} {
  switch (status) {
    case "active_recent":
      return {
        label: "Active (<30d)",
        cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200",
      };
    case "stale":
      return {
        label: "Stale (>30d)",
        cls: "border-amber-500/40 bg-amber-500/15 text-amber-200",
      };
    case "live_unverified":
      return {
        label: "Live",
        cls: "border-sky-500/35 bg-sky-500/12 text-sky-200",
      };
    case "broken":
      return {
        label: "Broken",
        cls: "border-rose-500/45 bg-rose-500/15 text-rose-200",
      };
    default:
      return {
        label: "Pending",
        cls: "border-[#2a2a33] bg-[#1b1f2e] text-slate-300",
      };
  }
}
