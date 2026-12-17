"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Globe,
  MinusCircle,
  Plus,
  PlusCircle,
  RefreshCw,
  Search,
  Share2,
  Star,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { AppShell, type ShellUser } from "@/components/shell/AppShell";

interface SocialLinkItem {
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

interface TrustpilotRunItem {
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

interface TrustpilotReviewItem {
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

interface TrustpilotEventItem {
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

interface BrandOverviewItem {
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

interface BrandSummaryStats {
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

interface BrandDetailPayload {
  brand: BrandOverviewItem;
  websites: BrandOverviewItem["websites"];
  socialLinks: SocialLinkItem[];
  trustpilotRuns: TrustpilotRunItem[];
  trustpilotReviews: TrustpilotReviewItem[];
  trustpilotEvents: TrustpilotEventItem[];
}

interface ScraperEngineInfo {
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

const PLATFORM_SHORT: Record<string, string> = {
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

const PLATFORM_LABEL: Record<string, string> = {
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

function fmtDate(iso?: string | null): string {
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

function fmtShortDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

function socialPillTone(link: SocialLinkItem): string {
  if (link.linkStatus === "broken" || link.activityStatus === "broken") {
    return "border-rose-500/40 bg-rose-500/15 text-rose-200";
  }
  if (link.activityStatus === "active_recent") {
    return "border-emerald-500/40 bg-emerald-500/15 text-emerald-200";
  }
  if (link.activityStatus === "stale") {
    return "border-amber-500/40 bg-amber-500/15 text-amber-200";
  }
  if (link.linkStatus === "restricted" || link.linkStatus === "active") {
    return "border-indigo-500/35 bg-indigo-500/12 text-indigo-200";
  }
  return "border-[#2a2a33] bg-[#1b1f2e] text-slate-300";
}

function activityBadge(status: SocialLinkItem["activityStatus"]): { label: string; cls: string } {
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
        label: "Live / Dates Hidden",
        cls: "border-indigo-500/40 bg-indigo-500/15 text-indigo-200",
      };
    case "broken":
      return {
        label: "Broken Link",
        cls: "border-rose-500/40 bg-rose-500/15 text-rose-200",
      };
    default:
      return {
        label: "Unchecked",
        cls: "border-[#2a2a33] bg-[#1b1f2e] text-slate-300",
      };
  }
}

function renderStars(rating: number) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${rating} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={`size-3.5 ${
            n <= rating
              ? rating >= 4
                ? "fill-emerald-400 text-emerald-400"
                : rating === 3
                ? "fill-amber-400 text-amber-400"
                : "fill-rose-400 text-rose-400"
              : "text-slate-600"
          }`}
        />
      ))}
    </span>
  );
}

export default function BrandMonitorPage() {
  const [user, setUser] = useState<ShellUser | null>(null);
  const [brands, setBrands] = useState<BrandOverviewItem[]>([]);
  const [summary, setSummary] = useState<BrandSummaryStats | null>(null);
  const [scraperEngine, setScraperEngine] = useState<ScraperEngineInfo | null>(null);
  const [deepMode, setDeepMode] = useState<"auto" | "browser" | "http">("auto");
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const [recordFilter, setRecordFilter] = useState<"all" | "in_house" | "client">("all");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "tp_changes" | "broken_socials" | "unchecked"
  >("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [selectedBrandId, setSelectedBrandId] = useState<number | null>(null);
  const [detail, setDetail] = useState<BrandDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailTab, setDetailTab] = useState<"trustpilot" | "social">("trustpilot");
  const [tpSubTab, setTpSubTab] = useState<"events" | "active" | "removed" | "runs">("events");

  // Brand settings editor state
  const [tpDomainInput, setTpDomainInput] = useState("");
  const [tpBusinessUnitIdInput, setTpBusinessUnitIdInput] = useState("");
  const [tpEnabledInput, setTpEnabledInput] = useState(true);
  const [socialEnabledInput, setSocialEnabledInput] = useState(true);
  const [newSocialUrl, setNewSocialUrl] = useState("");
  const [showImportPanel, setShowImportPanel] = useState(false);
  const [importText, setImportText] = useState("");
  const [importScore, setImportScore] = useState("");
  const [importFile, setImportFile] = useState<File | null>(null);

  // Action busy states
  const [busyBrandKey, setBusyBrandKey] = useState<string>("");
  const [busyBulk, setBusyBulk] = useState(false);

  const canMutate = user ? user.role === "admin" || user.role === "developer" : false;

  const loadBrands = useCallback(async () => {
    try {
      const [meRes, bRes] = await Promise.all([
        fetch("/api/auth/me", { cache: "no-store" }),
        fetch("/api/brands", { cache: "no-store" }),
      ]);
      if (meRes.ok) setUser((await meRes.json()).user ?? null);
      if (bRes.ok) {
        const data = await bRes.json();
        const list = (data.brands ?? []) as BrandOverviewItem[];
        setBrands(list);
        setSummary(data.summary ?? null);
        if (data.scraperEngine) setScraperEngine(data.scraperEngine);
        setSelectedBrandId((prev) => {
          if (prev && list.some((b) => b.id === prev)) return prev;
          if (typeof window !== "undefined") {
            const urlId = Number(new URLSearchParams(window.location.search).get("brandId"));
            if (urlId && list.some((b) => b.id === urlId)) return urlId;
          }
          return list[0]?.id ?? null;
        });
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const loadBrandDetail = useCallback(async (brandId: number) => {
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/brands/${brandId}`, { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as BrandDetailPayload;
        setDetail(data);
        setTpDomainInput(data.brand.trustpilotDomain || data.brand.resolvedTrustpilotDomain || "");
        setTpBusinessUnitIdInput(data.brand.trustpilotBusinessUnitId || "");
        setTpEnabledInput(data.brand.trustpilotEnabled);
        setSocialEnabledInput(data.brand.socialScrapeEnabled);
      }
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((me) => {
        if (active && me?.user) setUser(me.user);
      })
      .catch(() => {});

    fetch("/api/brands", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        const list = (data.brands ?? []) as BrandOverviewItem[];
        setBrands(list);
        setSummary(data.summary ?? null);
        if (data.scraperEngine) setScraperEngine(data.scraperEngine);
        setSelectedBrandId((prev) => {
          if (prev && list.some((b) => b.id === prev)) return prev;
          if (typeof window !== "undefined") {
            const urlId = Number(new URLSearchParams(window.location.search).get("brandId"));
            if (urlId && list.some((b) => b.id === urlId)) return urlId;
          }
          return list[0]?.id ?? null;
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedBrandId) return;
    let active = true;
    fetch(`/api/brands/${selectedBrandId}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: BrandDetailPayload | null) => {
        if (!active || !data) return;
        setDetail(data);
        setTpDomainInput(data.brand.trustpilotDomain || data.brand.resolvedTrustpilotDomain || "");
        setTpBusinessUnitIdInput(data.brand.trustpilotBusinessUnitId || "");
        setTpEnabledInput(data.brand.trustpilotEnabled);
        setSocialEnabledInput(data.brand.socialScrapeEnabled);
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedBrandId]);

  const filteredBrands = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return brands.filter((b) => {
      if (recordFilter !== "all" && b.recordType !== recordFilter) return false;
      if (
        statusFilter === "tp_changes" &&
        b.trustpilot.recentAdded7d === 0 &&
        b.trustpilot.recentRemoved7d === 0
      ) {
        return false;
      }
      if (statusFilter === "broken_socials" && b.socialSummary.broken === 0) return false;
      if (
        statusFilter === "unchecked" &&
        b.lastTrustpilotCheckedAt &&
        b.lastSocialScrapedAt
      ) {
        return false;
      }
      if (!q) return true;
      return (
        b.name.toLowerCase().includes(q) ||
        b.resolvedTrustpilotDomain.toLowerCase().includes(q) ||
        b.websites.some((w) => w.canonicalDomain.toLowerCase().includes(q)) ||
        b.socialLinks.some((l) =>
          `${l.platform} ${l.handle} ${l.url}`.toLowerCase().includes(q)
        )
      );
    });
  }, [brands, recordFilter, statusFilter, searchQuery]);

  async function runTrustpilotNow(brandId: number) {
    setBusyBrandKey(`tp-${brandId}`);
    setErrorMsg("");
    setBanner("");
    try {
      const res = await fetch(`/api/brands/${brandId}/trustpilot-check`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ maxPages: deepMode === "browser" ? 8 : 6, deepMode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Trustpilot check failed");
      } else {
        const r = data.result;
        if (r.scrapeStatus === "ok") {
          setBanner(
            r.isBaseline
              ? `Trustpilot baseline indexed (${r.pagesScraped ?? 1} page(s)${
                  r.usedBrowser ? " · Playwright JS" : " · Cheerio"
                }): ${r.trustScore || "N/A"}★ (${r.scrapedReviewCount} reviews saved). Future daily runs will highlight added & removed reviews.`
              : `Trustpilot diff complete (${r.pagesScraped ?? 1} page(s)${
                  r.usedBrowser ? " · Playwright JS" : " · Cheerio"
                }): +${r.addedCount} new added, -${r.removedCount} old removed (${r.trustScore || "N/A"}★).`
          );
        } else {
          setErrorMsg(r.errorMessage || `Trustpilot check status: ${r.scrapeStatus}`);
        }
        await loadBrands();
        if (selectedBrandId === brandId) await loadBrandDetail(brandId);
      }
    } finally {
      setBusyBrandKey("");
    }
  }

  async function runSocialScrapeNow(brandId: number) {
    setBusyBrandKey(`social-${brandId}`);
    setErrorMsg("");
    setBanner("");
    try {
      const res = await fetch(`/api/brands/${brandId}/social-scrape`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ deepMode, maxPagesPerSite: 4 }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Social scrape failed");
      } else {
        const r = data.result;
        setBanner(
          `Deep-scraped ${r.pagesCrawled ?? r.websitesScraped} page(s) across ${r.websitesScraped} site(s)${
            r.usedBrowser ? " (Playwright JS)" : " (Cheerio)"
          } & verified ${r.linksChecked} social link(s): ${r.activeCount} live/reachable, ${r.brokenCount} broken.${
            r.detectedTrustpilotUrl ? " Auto-detected Trustpilot profile!" : ""
          }`
        );
        await loadBrands();
        if (selectedBrandId === brandId) await loadBrandDetail(brandId);
      }
    } finally {
      setBusyBrandKey("");
    }
  }

  async function saveBrandConfig(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedBrandId) return;
    setBusyBrandKey(`cfg-${selectedBrandId}`);
    setErrorMsg("");
    setBanner("");
    try {
      const res = await fetch(`/api/brands/${selectedBrandId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          trustpilotDomain: tpDomainInput,
          trustpilotBusinessUnitId: tpBusinessUnitIdInput,
          trustpilotEnabled: tpEnabledInput,
          socialScrapeEnabled: socialEnabledInput,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Failed saving brand settings");
      } else {
        setBanner("Saved Trustpilot & social monitoring settings.");
        await loadBrands();
        await loadBrandDetail(selectedBrandId);
      }
    } finally {
      setBusyBrandKey("");
    }
  }

  async function handleImportTrustpilotSnapshot(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedBrandId) return;
    if (!importFile && !importText.trim()) {
      setErrorMsg("Upload a CSV/XLSX/JSON/HTML file or paste Trustpilot snapshot data.");
      return;
    }
    setBusyBrandKey(`import-${selectedBrandId}`);
    setErrorMsg("");
    setBanner("");
    try {
      let res: Response;
      if (importFile) {
        const form = new FormData();
        form.append("file", importFile);
        if (importScore.trim()) form.append("trustScore", importScore.trim());
        res = await fetch(`/api/brands/${selectedBrandId}/trustpilot-import`, {
          method: "POST",
          body: form,
        });
      } else {
        res = await fetch(`/api/brands/${selectedBrandId}/trustpilot-import`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            format: "auto",
            textContent: importText,
            ...(importScore.trim() ? { trustScore: importScore.trim() } : {}),
          }),
        });
      }
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Trustpilot snapshot import failed");
      } else {
        const r = data.result;
        setImportText("");
        setImportFile(null);
        setImportScore("");
        setShowImportPanel(false);
        setBanner(
          r.isBaseline
            ? `Imported Trustpilot baseline: ${r.scrapedReviewCount} review(s) indexed (${r.trustScore || "N/A"}★). Next import or daily API check will flag every +new and -removed review.`
            : `Trustpilot Snapshot Diff complete: +${r.addedCount} new added, -${r.removedCount} old removed (${r.trustScore || "N/A"}★).`
        );
        await loadBrands();
        await loadBrandDetail(selectedBrandId);
      }
    } finally {
      setBusyBrandKey("");
    }
  }

  async function addManualSocialLink(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedBrandId || !newSocialUrl.trim()) return;
    setBusyBrandKey(`add-social-${selectedBrandId}`);
    setErrorMsg("");
    setBanner("");
    try {
      const res = await fetch(`/api/brands/${selectedBrandId}/social-links`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: newSocialUrl.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Failed adding social link");
      } else {
        setNewSocialUrl("");
        setBanner(`Added & verified ${data.link.platform} link (${data.link.activityStatus}).`);
        await loadBrands();
        await loadBrandDetail(selectedBrandId);
      }
    } finally {
      setBusyBrandKey("");
    }
  }

  async function deleteSocialLink(linkId: number) {
    if (!selectedBrandId) return;
    const res = await fetch(`/api/brands/${selectedBrandId}/social-links?linkId=${linkId}`, {
      method: "DELETE",
    });
    if (res.ok) {
      await loadBrands();
      await loadBrandDetail(selectedBrandId);
    }
  }

  async function queueDailyRun(mode: "trustpilot" | "social" | "both") {
    setBusyBulk(true);
    setErrorMsg("");
    setBanner("");
    try {
      const res = await fetch("/api/brands/run-daily", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode, recordType: recordFilter }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Failed queuing daily jobs");
      } else {
        setBanner(
          `Queued background jobs for ${data.brandsMatched} brand(s): ${data.queuedTrustpilot} Trustpilot checks, ${data.queuedSocial} social scrapes. Worker processes them every 15s.`
        );
      }
    } finally {
      setBusyBulk(false);
    }
  }

  const activeReviews = useMemo(
    () => (detail?.trustpilotReviews ?? []).filter((r) => r.status === "active"),
    [detail]
  );
  const removedReviews = useMemo(
    () => (detail?.trustpilotReviews ?? []).filter((r) => r.status === "removed"),
    [detail]
  );

  return (
    <AppShell breadcrumbRoot="Operations" breadcrumbPage="Brand Monitor">
      <div className="mx-auto max-w-[1520px] space-y-6 px-4 py-6 lg:px-7">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1f2433] pb-5">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight text-white">
                Brand Social &amp; Trustpilot Monitor
              </h1>
              <span className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-emerald-300">
                Daily Diff Tracking
              </span>
              {scraperEngine && (
                <>
                  <span className="rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-2.5 py-0.5 text-[11px] font-medium text-indigo-200">
                    Cheerio + XML +{" "}
                    {scraperEngine.headlessBrowser.available
                      ? `Playwright (${scraperEngine.headlessBrowser.engineName})`
                      : "HTTP Deep Crawl"}
                  </span>
                  <Link
                    href="/settings"
                    className={`rounded-lg border px-2.5 py-0.5 text-[11px] font-semibold ${
                      scraperEngine.trustpilotApiConfigured
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                        : "border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
                    }`}
                  >
                    {scraperEngine.trustpilotApiConfigured
                      ? "Trustpilot Official API: Active"
                      : "Set Trustpilot API Key in Settings →"}
                  </Link>
                </>
              )}
            </div>
            <p className="mt-1 text-[13px] text-slate-400">
              Scrape brand websites for all social media links &amp; activity status, and run daily
              Trustpilot review snapshots to catch every{" "}
              <span className="font-semibold text-emerald-300">new added</span> and{" "}
              <span className="font-semibold text-rose-300">old removed</span> review.
            </p>
            {summary && (
              <div className="mt-2 flex flex-wrap items-center gap-4 text-[11.5px] text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="size-3.5 text-indigo-400" />
                  Last daily Trustpilot schedule: {fmtDate(summary.lastDailyTrustpilotAt)}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Share2 className="size-3.5 text-indigo-400" />
                  Last daily social schedule: {fmtDate(summary.lastDailySocialAt)}
                </span>
              </div>
            )}
          </div>

          {canMutate && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={deepMode}
                onChange={(e) => setDeepMode(e.target.value as "auto" | "browser" | "http")}
                aria-label="Scraping Depth Mode"
                className="h-10 rounded-xl border border-[#2a2a33] bg-[#161822] px-3 text-[12px] font-medium text-slate-200 focus:border-indigo-500 focus:outline-none"
              >
                <option value="auto">Deep Auto (HTTP → Playwright JS)</option>
                <option value="browser">Force Playwright JS Browser</option>
                <option value="http">Fast HTTP + Cheerio Only</option>
              </select>
              <button
                type="button"
                disabled={busyBulk}
                onClick={() => void queueDailyRun("social")}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#2a2a33] bg-[#161822] px-3.5 text-[12.5px] font-medium text-slate-200 hover:border-indigo-500/50 hover:text-white disabled:opacity-50"
              >
                <Share2 className="size-3.5 text-indigo-400" />
                <span>Queue All Social Scrapes</span>
              </button>
              <button
                type="button"
                disabled={busyBulk}
                onClick={() => void queueDailyRun("trustpilot")}
                className="btn-primary-violet inline-flex h-10 items-center gap-2 rounded-xl px-4 text-[12.5px] font-medium shadow-sm disabled:opacity-50"
              >
                <Star className="size-3.5" />
                <span>Run Daily Trustpilot Check</span>
              </button>
            </div>
          )}
        </div>

        {/* Status Banners */}
        {banner && (
          <div className="flex items-center justify-between rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-[13px] text-emerald-200">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="size-4 shrink-0" />
              {banner}
            </span>
            <button
              type="button"
              onClick={() => setBanner("")}
              className="text-xs text-emerald-300/80 hover:text-white"
            >
              Dismiss
            </button>
          </div>
        )}
        {errorMsg && (
          <div className="flex items-center justify-between rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-[13px] text-rose-200">
            <span className="flex items-center gap-2">
              <AlertTriangle className="size-4 shrink-0" />
              {errorMsg}
            </span>
            <button
              type="button"
              onClick={() => setErrorMsg("")}
              className="text-xs text-rose-300/80 hover:text-white"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* 4 KPI Strip */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Monitored Brands
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="text-2xl font-bold text-white">{summary?.totalBrands ?? 0}</span>
              <span className="text-[11.5px] text-slate-400">
                {summary?.inHouseCount ?? 0} in-house · {summary?.clientCount ?? 0} clients
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Social Media Links
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="text-2xl font-bold text-white">
                {summary?.totalSocialLinks ?? 0}
              </span>
              <span className="text-[11.5px]">
                <span className="text-emerald-300">{summary?.activeRecentSocials ?? 0} active</span>
                {" · "}
                <span
                  className={
                    (summary?.brokenSocialLinks ?? 0) > 0 ? "text-rose-300" : "text-slate-400"
                  }
                >
                  {summary?.brokenSocialLinks ?? 0} broken
                </span>
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Trustpilot Score &amp; Volume
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="flex items-center gap-1.5 text-2xl font-bold text-white">
                <Star className="size-5 fill-emerald-400 text-emerald-400" />
                {summary?.avgTrustScore ?? "—"}
              </span>
              <span className="text-[11.5px] text-slate-400">
                {summary?.totalTrustpilotReviews ?? 0} tracked reviews
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Trustpilot Diffs (7 Days)
            </div>
            <div className="mt-2 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1 text-lg font-bold text-emerald-300">
                  <PlusCircle className="size-4" />+{summary?.addedReviews7d ?? 0}
                </span>
                <span className="inline-flex items-center gap-1 text-lg font-bold text-rose-300">
                  <MinusCircle className="size-4" />-{summary?.removedReviews7d ?? 0}
                </span>
              </div>
              <span className="text-[11px] text-slate-400">added / removed</span>
            </div>
          </div>
        </div>

        {/* Filters & Search */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ["all", "All Brands"],
                ["in_house", "In-House Brands"],
                ["client", "Client Brands"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setRecordFilter(key)}
                className={`h-9 rounded-xl border px-3 text-[12px] font-medium transition ${
                  recordFilter === key
                    ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-200"
                    : "border-[#2a2a33] bg-[#161822] text-slate-300 hover:text-white"
                }`}
              >
                {label}
              </button>
            ))}

            <div className="mx-1 h-5 w-px bg-[#262b3d]" />

            {(
              [
                ["all", "All Statuses"],
                ["tp_changes", "Trustpilot Diffs"],
                ["broken_socials", "Broken Socials"],
                ["unchecked", "Needs Check"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`h-9 rounded-xl border px-3 text-[12px] font-medium transition ${
                  statusFilter === key
                    ? "border-violet-500/60 bg-violet-500/15 text-violet-200"
                    : "border-[#2a2a33] bg-[#131722] text-slate-400 hover:text-white"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search brand, domain, handle..."
              className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#131722] pl-9 pr-3 text-[12.5px] text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>

        {/* Main Master-Detail Split */}
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* Brand List Column */}
          <div className="space-y-2.5 xl:col-span-5">
            {loading ? (
              <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-8 text-center text-[13px] text-slate-400">
                Loading brands...
              </div>
            ) : filteredBrands.length === 0 ? (
              <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-8 text-center text-[13px] text-slate-400">
                No brands match your current filter.
              </div>
            ) : (
              filteredBrands.map((brand) => {
                const isSelected = brand.id === selectedBrandId;
                const latestRun = brand.trustpilot.latestRun;
                const isCheckingTp = busyBrandKey === `tp-${brand.id}`;
                const isScrapingSocial = busyBrandKey === `social-${brand.id}`;

                return (
                  <div
                    key={brand.id}
                    onClick={() => setSelectedBrandId(brand.id)}
                    className={`cursor-pointer rounded-2xl border p-4 transition-all ${
                      isSelected
                        ? "border-indigo-500/70 bg-[#181d2e] ring-1 ring-indigo-500/30"
                        : "border-[#232838] bg-[#121624] hover:border-[#343b52]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="truncate text-[15px] font-semibold text-white">
                            {brand.name}
                          </h3>
                          <span
                            className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                              brand.recordType === "in_house"
                                ? "border-indigo-500/35 bg-indigo-500/10 text-indigo-300"
                                : "border-[#2a2f42] bg-[#1a1f2e] text-slate-300"
                            }`}
                          >
                            {brand.recordType === "in_house" ? "In-House" : "Client"}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[12px] text-slate-400">
                          {brand.resolvedTrustpilotDomain ||
                            brand.websites[0]?.canonicalDomain ||
                            "No website linked"}
                        </div>
                      </div>

                      {/* Trustpilot Score Pill */}
                      <div className="shrink-0 text-right">
                        {latestRun?.scrapeStatus === "ok" ? (
                          <div className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[12px] font-semibold text-emerald-200">
                            <Star className="size-3.5 fill-emerald-400 text-emerald-400" />
                            <span>{latestRun.trustScore || "—"}</span>
                            <span className="text-[10.5px] font-normal text-emerald-300/80">
                              ({latestRun.totalReviews ?? latestRun.scrapedReviewCount})
                            </span>
                          </div>
                        ) : latestRun ? (
                          <span className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-200">
                            {latestRun.scrapeStatus}
                          </span>
                        ) : (
                          <span className="rounded-lg border border-[#2a2a33] bg-[#1a1d28] px-2 py-0.5 text-[11px] text-slate-400">
                            TP Pending
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Trustpilot Diff Badges + Social Pill Strip */}
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {brand.socialLinks.length > 0 ? (
                          brand.socialLinks.slice(0, 7).map((l) => (
                            <span
                              key={l.id}
                              title={`${PLATFORM_LABEL[l.platform] ?? l.platform}: ${l.activitySummary || l.linkStatus}`}
                              className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${socialPillTone(
                                l
                              )}`}
                            >
                              {PLATFORM_SHORT[l.platform] ?? "SOC"}
                            </span>
                          ))
                        ) : (
                          <span className="text-[11px] text-slate-500">No social links scraped</span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        {brand.trustpilot.recentAdded7d > 0 && (
                          <span className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10.5px] font-semibold text-emerald-200">
                            +{brand.trustpilot.recentAdded7d} new
                          </span>
                        )}
                        {brand.trustpilot.recentRemoved7d > 0 && (
                          <span className="rounded-md border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.5 text-[10.5px] font-semibold text-rose-200">
                            -{brand.trustpilot.recentRemoved7d} removed
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Quick Actions */}
                    {canMutate && (
                      <div
                        className="mt-3 flex items-center gap-2 border-t border-[#1e2334] pt-2.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={Boolean(busyBrandKey)}
                          onClick={() => void runTrustpilotNow(brand.id)}
                          className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`size-3 ${isCheckingTp ? "animate-spin" : ""}`}
                          />
                          <span>{isCheckingTp ? "Checking..." : "Check Trustpilot"}</span>
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(busyBrandKey)}
                          onClick={() => void runSocialScrapeNow(brand.id)}
                          className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-2.5 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/20 disabled:opacity-50"
                        >
                          <Share2
                            className={`size-3 ${isScrapingSocial ? "animate-spin" : ""}`}
                          />
                          <span>{isScrapingSocial ? "Scraping..." : "Scrape Socials"}</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Right Brand Detail Inspector */}
          <div className="xl:col-span-7">
            {!selectedBrandId || !detail ? (
              <div className="rounded-2xl border border-[#2a2a33] bg-[#121624] p-10 text-center text-[13px] text-slate-400">
                {detailLoading
                  ? "Loading brand telemetry..."
                  : "Select a brand on the left to inspect its Trustpilot review diffs and social media links."}
              </div>
            ) : (
              <div className="rounded-2xl border border-[#232838] bg-[#121624] p-5">
                {/* Inspector Header */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1f2433] pb-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-xl font-bold text-white">{detail.brand.name}</h2>
                      {detail.brand.resolvedTrustpilotUrl && (
                        <a
                          href={detail.brand.resolvedTrustpilotUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/20"
                        >
                          <span>Trustpilot Profile</span>
                          <ExternalLink className="size-3" />
                        </a>
                      )}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12px] text-slate-400">
                      <Globe className="size-3.5 text-slate-500" />
                      {detail.websites.length > 0 ? (
                        detail.websites.slice(0, 4).map((w) => (
                          <Link
                            key={w.id}
                            href={`/websites/${w.id}`}
                            className="rounded-md bg-[#1a1f2e] px-2 py-0.5 text-slate-200 hover:text-indigo-300"
                          >
                            {w.canonicalDomain}
                          </Link>
                        ))
                      ) : (
                        <span>No websites linked</span>
                      )}
                    </div>
                  </div>

                  {/* Primary Inspector Tabs */}
                  <div className="flex items-center gap-1.5 rounded-xl border border-[#232838] bg-[#0e121e] p-1">
                    <button
                      type="button"
                      onClick={() => setDetailTab("trustpilot")}
                      className={`rounded-lg px-3 py-1.5 text-[12px] font-medium transition ${
                        detailTab === "trustpilot"
                          ? "bg-indigo-600 text-white"
                          : "text-slate-400 hover:text-white"
                      }`}
                    >
                      Trustpilot Daily Diffs ({detail.trustpilotEvents.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setDetailTab("social")}
                      className={`rounded-lg px-3 py-1.5 text-[12px] font-medium transition ${
                        detailTab === "social"
                          ? "bg-indigo-600 text-white"
                          : "text-slate-400 hover:text-white"
                      }`}
                    >
                      Social Links &amp; Activity ({detail.socialLinks.length})
                    </button>
                  </div>
                </div>

                {/* TAB 1: TRUSTPILOT REVIEWS & DAILY DIFFS */}
                {detailTab === "trustpilot" && (
                  <div className="mt-4 space-y-4">
                    {/* Config & Manual Trigger Bar */}
                    {canMutate && (
                      <div className="space-y-3">
                      <form
                        onSubmit={saveBrandConfig}
                        className="flex flex-wrap items-end gap-3 rounded-xl border border-[#1f2433] bg-[#0e121e] p-3.5"
                      >
                        <div className="min-w-[180px] flex-1">
                          <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                            Trustpilot Domain / Review URL
                          </label>
                          <input
                            type="text"
                            value={tpDomainInput}
                            onChange={(e) => setTpDomainInput(e.target.value)}
                            placeholder="e.g. bookwriting.us"
                            className="mt-1 h-9 w-full rounded-lg border border-[#2a2a33] bg-[#161822] px-3 text-[12.5px] text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                          />
                        </div>
                        <div className="w-44">
                          <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                            Business Unit ID (API)
                          </label>
                          <input
                            type="text"
                            value={tpBusinessUnitIdInput}
                            onChange={(e) => setTpBusinessUnitIdInput(e.target.value)}
                            placeholder="Auto-resolved"
                            className="mt-1 h-9 w-full rounded-lg border border-[#2a2a33] bg-[#161822] px-3 font-mono text-[12px] text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                          />
                        </div>
                        <label className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#232838] bg-[#161822] px-3 text-[12px] text-slate-200">
                          <input
                            type="checkbox"
                            checked={tpEnabledInput}
                            onChange={(e) => setTpEnabledInput(e.target.checked)}
                            className="accent-indigo-500"
                          />
                          <span>Daily Check</span>
                        </label>
                        <button
                          type="submit"
                          disabled={Boolean(busyBrandKey)}
                          className="h-9 rounded-lg border border-[#2a2a33] bg-[#1b2030] px-3 text-[12px] font-medium text-white hover:border-indigo-500/60"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowImportPanel((v) => !v)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 text-[12px] font-medium text-emerald-200 hover:bg-emerald-500/20"
                        >
                          <Upload className="size-3.5" />
                          <span>Import Snapshot</span>
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(busyBrandKey)}
                          onClick={() => void runTrustpilotNow(detail.brand.id)}
                          className="btn-primary-violet inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-[12px] font-medium"
                        >
                          <RefreshCw
                            className={`size-3.5 ${
                              busyBrandKey === `tp-${detail.brand.id}` ? "animate-spin" : ""
                            }`}
                          />
                          <span>Check Now</span>
                        </button>
                      </form>

                      {showImportPanel && (
                        <form
                          onSubmit={handleImportTrustpilotSnapshot}
                          className="space-y-3 rounded-xl border border-emerald-500/35 bg-[#0e1520] p-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <h4 className="text-[13px] font-semibold text-white">
                                Import Trustpilot Snapshot (CSV / XLSX / JSON / Saved HTML)
                              </h4>
                              <p className="text-[11.5px] text-slate-400">
                                Upload a Trustpilot Business CSV export, browser-saved HTML page, or paste JSON reviews to compute exact{" "}
                                <span className="text-emerald-300">+New Added</span> and{" "}
                                <span className="text-rose-300">-Old Removed</span> diffs immediately.
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setShowImportPanel(false)}
                              className="text-xs text-slate-400 hover:text-white"
                            >
                              Close
                            </button>
                          </div>

                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[1fr_140px]">
                            <input
                              type="file"
                              accept=".csv,.xlsx,.xls,.json,.html,.htm"
                              onChange={(e) => setImportFile(e.target.files?.[0] ?? null)}
                              className="rounded-lg border border-[#2a2a33] bg-[#161822] px-3 py-1.5 text-[12px] text-slate-200 file:mr-3 file:rounded file:border-0 file:bg-indigo-600 file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-white"
                            />
                            <input
                              type="text"
                              value={importScore}
                              onChange={(e) => setImportScore(e.target.value)}
                              placeholder="Score (e.g. 4.6)"
                              className="h-9 rounded-lg border border-[#2a2a33] bg-[#161822] px-3 text-[12px] text-white placeholder:text-slate-500"
                            />
                          </div>

                          <textarea
                            rows={4}
                            value={importText}
                            onChange={(e) => setImportText(e.target.value)}
                            placeholder='Or paste JSON / CSV / saved HTML here, e.g. [{"id":"rev-1","author":"John","rating":5,"title":"Great work","text":"Fast delivery","publishedAt":"2026-12-16T10:00:00Z"}]'
                            className="w-full rounded-lg border border-[#2a2a33] bg-[#161822] p-2.5 font-mono text-[11.5px] text-slate-200 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                          />

                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="submit"
                              disabled={Boolean(busyBrandKey)}
                              className="btn-primary-violet inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-[12px] font-semibold"
                            >
                              <Upload className="size-3.5" />
                              <span>Run Diff Import</span>
                            </button>
                          </div>
                        </form>
                      )}
                      </div>
                    )}

                    {/* Latest Snapshot Metrics */}
                    {detail.trustpilotRuns[0] && (
                      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                        <div className="rounded-xl border border-[#1f2433] bg-[#161a29] p-3">
                          <div className="text-[10.5px] uppercase text-slate-400">TrustScore</div>
                          <div className="mt-1 text-lg font-bold text-emerald-300">
                            {detail.trustpilotRuns[0].trustScore || "—"} ★
                          </div>
                        </div>
                        <div className="rounded-xl border border-[#1f2433] bg-[#161a29] p-3">
                          <div className="text-[10.5px] uppercase text-slate-400">Active / Total</div>
                          <div className="mt-1 text-lg font-bold text-white">
                            {activeReviews.length}{" "}
                            <span className="text-xs font-normal text-slate-400">
                              / {detail.trustpilotRuns[0].totalReviews ?? activeReviews.length}
                            </span>
                          </div>
                        </div>
                        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3">
                          <div className="text-[10.5px] uppercase text-emerald-300/80">
                            Last Run Added
                          </div>
                          <div className="mt-1 text-lg font-bold text-emerald-300">
                            +{detail.trustpilotRuns[0].addedCount}
                          </div>
                        </div>
                        <div className="rounded-xl border border-rose-500/25 bg-rose-500/5 p-3">
                          <div className="text-[10.5px] uppercase text-rose-300/80">
                            Last Run Removed
                          </div>
                          <div className="mt-1 text-lg font-bold text-rose-300">
                            -{detail.trustpilotRuns[0].removedCount}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Sub-tabs */}
                    <div className="flex flex-wrap items-center gap-2 border-b border-[#1f2433] pb-2.5">
                      {(
                        [
                          ["events", `Added / Removed Diff Log (${detail.trustpilotEvents.length})`],
                          ["active", `Active Reviews (${activeReviews.length})`],
                          ["removed", `Removed Reviews (${removedReviews.length})`],
                          ["runs", `Daily Runs (${detail.trustpilotRuns.length})`],
                        ] as const
                      ).map(([k, label]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setTpSubTab(k)}
                          className={`rounded-lg px-2.5 py-1 text-[12px] font-medium transition ${
                            tpSubTab === k
                              ? "bg-[#222840] text-white"
                              : "text-slate-400 hover:text-white"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {/* Sub-tab 1: Diff Log (New Added & Old Removed) */}
                    {tpSubTab === "events" && (
                      <div className="space-y-2.5">
                        {detail.trustpilotEvents.length === 0 ? (
                          <div className="rounded-xl border border-dashed border-[#2a2f42] p-6 text-center text-[12.5px] text-slate-400">
                            No review additions or removals detected yet. Run the first check to
                            establish a baseline, then subsequent daily checks will list every new
                            added and old removed review here.
                          </div>
                        ) : (
                          detail.trustpilotEvents.map((ev) => {
                            const isRemoved = ev.eventType === "removed";
                            return (
                              <div
                                key={ev.id}
                                className={`rounded-xl border p-3.5 ${
                                  isRemoved
                                    ? "border-rose-500/35 bg-rose-500/8"
                                    : "border-emerald-500/35 bg-emerald-500/8"
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={`rounded-md px-2 py-0.5 text-[10.5px] font-bold uppercase ${
                                        isRemoved
                                          ? "bg-rose-500/25 text-rose-200"
                                          : "bg-emerald-500/25 text-emerald-200"
                                      }`}
                                    >
                                      {ev.eventType === "removed"
                                        ? "− Old Removed"
                                        : ev.eventType === "reappeared"
                                        ? "↺ Reappeared"
                                        : "+ New Added"}
                                    </span>
                                    {renderStars(ev.rating)}
                                    <span className="text-[12.5px] font-semibold text-white">
                                      {ev.authorName || "Anonymous"}
                                    </span>
                                  </div>
                                  <span className="text-[11px] text-slate-400">
                                    Detected {fmtDate(ev.detectedAt)}
                                    {ev.publishedAt ? ` · Posted ${fmtShortDate(ev.publishedAt)}` : ""}
                                  </span>
                                </div>
                                {ev.title && (
                                  <div className="mt-1.5 text-[13px] font-medium text-slate-100">
                                    {ev.title}
                                  </div>
                                )}
                                {ev.bodySnippet && (
                                  <p className="mt-1 text-[12px] leading-relaxed text-slate-300">
                                    {ev.bodySnippet}
                                  </p>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}

                    {/* Sub-tab 2 & 3: Active / Removed Reviews */}
                    {(tpSubTab === "active" || tpSubTab === "removed") && (
                      <div className="max-h-[540px] space-y-2.5 overflow-y-auto pr-1">
                        {(tpSubTab === "active" ? activeReviews : removedReviews).length === 0 ? (
                          <div className="rounded-xl border border-dashed border-[#2a2f42] p-6 text-center text-[12.5px] text-slate-400">
                            No {tpSubTab} Trustpilot reviews recorded for this brand yet.
                          </div>
                        ) : (
                          (tpSubTab === "active" ? activeReviews : removedReviews).map((rev) => (
                            <div
                              key={rev.id}
                              className={`rounded-xl border p-3.5 ${
                                rev.status === "removed"
                                  ? "border-rose-500/30 bg-rose-500/5"
                                  : "border-[#1f2433] bg-[#161a29]"
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  {renderStars(rev.rating)}
                                  <span className="text-[13px] font-semibold text-white">
                                    {rev.authorName || "Anonymous"}
                                  </span>
                                  {rev.status === "removed" && (
                                    <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200">
                                      REMOVED {fmtShortDate(rev.removedAt)}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 text-[11px] text-slate-400">
                                  <span>Posted {fmtShortDate(rev.publishedAt)}</span>
                                  <span>·</span>
                                  <span>First seen {fmtShortDate(rev.firstSeenAt)}</span>
                                  {rev.reviewUrl && (
                                    <a
                                      href={rev.reviewUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="text-indigo-300 hover:underline"
                                    >
                                      Open
                                    </a>
                                  )}
                                </div>
                              </div>
                              {rev.title && (
                                <div className="mt-1.5 text-[13px] font-medium text-white">
                                  {rev.title}
                                </div>
                              )}
                              {rev.body && (
                                <p className="mt-1 text-[12px] leading-relaxed text-slate-300">
                                  {rev.body}
                                </p>
                              )}
                              {rev.replyText && (
                                <div className="mt-2 rounded-lg border border-[#232838] bg-[#0f1320] p-2.5 text-[11.5px] text-slate-300">
                                  <span className="font-semibold text-indigo-300">
                                    Brand Reply:{" "}
                                  </span>
                                  {rev.replyText}
                                </div>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    )}

                    {/* Sub-tab 4: Daily Check Run History */}
                    {tpSubTab === "runs" && (
                      <div className="overflow-x-auto rounded-xl border border-[#1f2433]">
                        <table className="w-full text-left text-[12px]">
                          <thead className="bg-[#0e121e] text-[10.5px] uppercase text-slate-400">
                            <tr>
                              <th className="px-3 py-2.5">Checked At</th>
                              <th className="px-3 py-2.5">Status</th>
                              <th className="px-3 py-2.5">Score</th>
                              <th className="px-3 py-2.5">Scraped / Total</th>
                              <th className="px-3 py-2.5">Diff</th>
                              <th className="px-3 py-2.5">Notes</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#1f2433]">
                            {detail.trustpilotRuns.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={6}
                                  className="px-3 py-6 text-center text-slate-400"
                                >
                                  No Trustpilot runs recorded yet.
                                </td>
                              </tr>
                            ) : (
                              detail.trustpilotRuns.map((run) => (
                                <tr key={run.id} className="hover:bg-[#161b2c]">
                                  <td className="whitespace-nowrap px-3 py-2.5 text-slate-200">
                                    {fmtDate(run.checkedAt)}
                                  </td>
                                  <td className="px-3 py-2.5">
                                    <span
                                      className={`rounded-md px-2 py-0.5 text-[10.5px] font-semibold uppercase ${
                                        run.scrapeStatus === "ok"
                                          ? "bg-emerald-500/15 text-emerald-300"
                                          : run.scrapeStatus === "blocked"
                                          ? "bg-amber-500/15 text-amber-300"
                                          : "bg-rose-500/15 text-rose-300"
                                      }`}
                                    >
                                      {run.scrapeStatus}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2.5 font-semibold text-white">
                                    {run.trustScore ? `${run.trustScore} ★` : "—"}
                                  </td>
                                  <td className="px-3 py-2.5 text-slate-300">
                                    {run.scrapedReviewCount} / {run.totalReviews ?? "—"}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2.5">
                                    {run.isBaseline ? (
                                      <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10.5px] text-indigo-300">
                                        Baseline
                                      </span>
                                    ) : (
                                      <span className="flex items-center gap-2 font-semibold">
                                        <span className="text-emerald-300">+{run.addedCount}</span>
                                        <span className="text-rose-300">-{run.removedCount}</span>
                                      </span>
                                    )}
                                  </td>
                                  <td className="max-w-[260px] truncate px-3 py-2.5 text-slate-400">
                                    {run.errorMessage || `${run.pagesScraped} page(s)`}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 2: SOCIAL MEDIA LINKS & ACTIVITY CHECK */}
                {detailTab === "social" && (
                  <div className="mt-4 space-y-4">
                    {canMutate && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1f2433] bg-[#0e121e] p-3.5">
                        <form
                          onSubmit={addManualSocialLink}
                          className="flex min-w-[260px] flex-1 items-center gap-2"
                        >
                          <input
                            type="text"
                            value={newSocialUrl}
                            onChange={(e) => setNewSocialUrl(e.target.value)}
                            placeholder="Add social URL manually (e.g. https://instagram.com/brand)"
                            className="h-9 flex-1 rounded-lg border border-[#2a2a33] bg-[#161822] px-3 text-[12.5px] text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={Boolean(busyBrandKey) || !newSocialUrl.trim()}
                            className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#2a2a33] bg-[#1b2030] px-3 text-[12px] font-medium text-white hover:border-indigo-500/60 disabled:opacity-50"
                          >
                            <Plus className="size-3.5" />
                            <span>Add &amp; Check</span>
                          </button>
                        </form>

                        <button
                          type="button"
                          disabled={Boolean(busyBrandKey)}
                          onClick={() => void runSocialScrapeNow(detail.brand.id)}
                          className="btn-primary-violet inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-[12px] font-medium"
                        >
                          <RefreshCw
                            className={`size-3.5 ${
                              busyBrandKey === `social-${detail.brand.id}` ? "animate-spin" : ""
                            }`}
                          />
                          <span>Scrape Site &amp; Check Activity</span>
                        </button>
                      </div>
                    )}

                    {detail.socialLinks.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[#2a2f42] p-8 text-center text-[13px] text-slate-400">
                        No social media links found yet for {detail.brand.name}. Click{" "}
                        <strong className="text-slate-200">Scrape Site &amp; Check Activity</strong>{" "}
                        to automatically discover links from this brand&apos;s websites, or add one
                        manually above.
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {detail.socialLinks.map((link) => {
                          const act = activityBadge(link.activityStatus);
                          return (
                            <div
                              key={link.id}
                              className="rounded-xl border border-[#1f2433] bg-[#161a29] p-3.5"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="rounded-md border border-[#2a2f42] bg-[#0e121e] px-2 py-0.5 text-[11px] font-bold uppercase text-indigo-300">
                                      {PLATFORM_LABEL[link.platform] ?? link.platform}
                                    </span>
                                    <span className="text-[13px] font-semibold text-white">
                                      {link.handle || link.profileTitle || link.url}
                                    </span>
                                    <span
                                      className={`rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${act.cls}`}
                                    >
                                      {act.label}
                                    </span>
                                    <span className="rounded bg-[#1e2336] px-1.5 py-0.5 text-[10px] uppercase text-slate-400">
                                      {link.source}
                                    </span>
                                  </div>

                                  <a
                                    href={link.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="mt-1 inline-flex items-center gap-1 break-all text-[12px] text-indigo-300 hover:underline"
                                  >
                                    <span>{link.url}</span>
                                    <ExternalLink className="size-3 shrink-0" />
                                  </a>

                                  <p className="mt-1.5 text-[12px] text-slate-300">
                                    {link.activitySummary || "Pending first activity check."}
                                  </p>

                                  <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                                    <span>HTTP: {link.httpStatus ?? "—"}</span>
                                    {link.followerHint && (
                                      <span className="text-emerald-300">{link.followerHint}</span>
                                    )}
                                    {link.lastActivityAt && (
                                      <span>
                                        Last Activity: {fmtShortDate(link.lastActivityAt)}
                                      </span>
                                    )}
                                    <span>Checked: {fmtDate(link.lastCheckedAt)}</span>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5">
                                  {link.linkStatus === "broken" ? (
                                    <XCircle className="size-4 text-rose-400" />
                                  ) : (
                                    <CheckCircle2 className="size-4 text-emerald-400" />
                                  )}
                                  {canMutate && (
                                    <button
                                      type="button"
                                      onClick={() => void deleteSocialLink(link.id)}
                                      title="Remove link"
                                      className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/10 hover:text-rose-300"
                                    >
                                      <Trash2 className="size-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
