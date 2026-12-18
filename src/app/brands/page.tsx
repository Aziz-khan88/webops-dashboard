"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  LayoutGrid,
  MinusCircle,
  Plus,
  PlusCircle,
  RefreshCw,
  Search,
  Share2,
  Star,
  Table2,
} from "lucide-react";
import { AppShell, type ShellUser } from "@/components/shell/AppShell";
import { AddBrandModal } from "@/components/brands/AddBrandModal";
import { BrandDetailDrawer } from "@/components/brands/BrandDetailDrawer";
import {
  fmtDate,
  PLATFORM_LABEL,
  PLATFORM_SHORT,
  socialPillTone,
  type BrandDetailPayload,
  type BrandOverviewItem,
  type BrandSummaryStats,
  type ScraperEngineInfo,
} from "@/components/brands/types";

export default function BrandMonitorPage() {
  const [user, setUser] = useState<ShellUser | null>(null);
  const [brands, setBrands] = useState<BrandOverviewItem[]>([]);
  const [summary, setSummary] = useState<BrandSummaryStats | null>(null);
  const [scraperEngine, setScraperEngine] = useState<ScraperEngineInfo | null>(null);
  const [loading, setLoading] = useState(true);

  const [banner, setBanner] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [busyKey, setBusyKey] = useState("");
  const [busyBulk, setBusyBulk] = useState(false);

  // View & filter controls
  const [viewMode, setViewMode] = useState<"table" | "cards">("table");
  const [recordFilter, setRecordFilter] = useState<"all" | "in_house" | "client">("all");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "issues" | "tp_changes" | "pending"
  >("all");
  const [sortBy, setSortBy] = useState<"smart" | "name" | "issues" | "score">("smart");
  const [deepMode, setDeepMode] = useState<"auto" | "browser" | "http">("auto");
  const [searchQuery, setSearchQuery] = useState("");

  // Drawer & Modal states
  const [showAddModal, setShowAddModal] = useState(false);
  const [openBrandId, setOpenBrandId] = useState<number | null>(null);
  const [detail, setDetail] = useState<BrandDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const canMutate = user ? user.role === "admin" || user.role === "developer" : false;

  const loadBrands = useCallback(async () => {
    const [meRes, bRes] = await Promise.all([
      fetch("/api/auth/me", { cache: "no-store" }),
      fetch("/api/brands", { cache: "no-store" }),
    ]);
    if (meRes.ok) setUser((await meRes.json()).user ?? null);
    if (bRes.ok) {
      const data = await bRes.json();
      setBrands((data.brands ?? []) as BrandOverviewItem[]);
      setSummary(data.summary ?? null);
      if (data.scraperEngine) setScraperEngine(data.scraperEngine);
    }
  }, []);

  const loadBrandDetail = useCallback(async (brandId: number) => {
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/brands/${brandId}`, { cache: "no-store" });
      if (res.ok) {
        setDetail((await res.json()) as BrandDetailPayload);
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
        if (typeof window !== "undefined") {
          const urlId = Number(new URLSearchParams(window.location.search).get("brandId"));
          if (urlId && list.some((b) => b.id === urlId)) {
            setOpenBrandId(urlId);
          }
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!openBrandId) return;
    let active = true;
    fetch(`/api/brands/${openBrandId}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: BrandDetailPayload | null) => {
        if (active && data) setDetail(data);
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });
    return () => {
      active = false;
    };
  }, [openBrandId]);

  const handleOpenBrand = (brandId: number) => {
    setDetail(null);
    setDetailLoading(true);
    setOpenBrandId(brandId);
  };

  const handleCloseDrawer = () => {
    setOpenBrandId(null);
    setDetail(null);
  };

  const visibleBrands = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = brands.filter((b) => {
      if (recordFilter !== "all" && b.recordType !== recordFilter) return false;
      if (statusFilter === "issues") {
        const hasIssue =
          b.socialSummary.broken > 0 ||
          b.socialSummary.stale > 0 ||
          b.trustpilot.latestRun?.scrapeStatus === "blocked" ||
          b.trustpilot.latestRun?.scrapeStatus === "error";
        if (!hasIssue) return false;
      }
      if (
        statusFilter === "tp_changes" &&
        b.trustpilot.recentAdded7d === 0 &&
        b.trustpilot.recentRemoved7d === 0
      ) {
        return false;
      }
      if (statusFilter === "pending" && b.socialSummary.total > 0) return false;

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

    return [...filtered].sort((a, b) => {
      if (sortBy === "name") return a.name.localeCompare(b.name);
      if (sortBy === "issues") {
        const aScore = a.socialSummary.broken * 10 + a.socialSummary.stale * 2;
        const bScore = b.socialSummary.broken * 10 + b.socialSummary.stale * 2;
        return bScore - aScore || a.name.localeCompare(b.name);
      }
      if (sortBy === "score") {
        const aTp = Number.parseFloat(a.trustpilot.latestRun?.trustScore ?? "0") || 0;
        const bTp = Number.parseFloat(b.trustpilot.latestRun?.trustScore ?? "0") || 0;
        return bTp - aTp || a.name.localeCompare(b.name);
      }
      // Smart default: Brands with scraped social links or Trustpilot data come first
      const aActivity =
        (a.socialSummary.total > 0 ? 100 : 0) +
        (a.trustpilot.latestRun ? 50 : 0) +
        (a.recordType === "in_house" ? 10 : 0) +
        a.socialSummary.total;
      const bActivity =
        (b.socialSummary.total > 0 ? 100 : 0) +
        (b.trustpilot.latestRun ? 50 : 0) +
        (b.recordType === "in_house" ? 10 : 0) +
        b.socialSummary.total;
      return bActivity - aActivity || a.name.localeCompare(b.name);
    });
  }, [brands, recordFilter, statusFilter, sortBy, searchQuery]);

  // Actions
  async function runSocialScrape(brandId: number) {
    setBusyKey(`social-${brandId}`);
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
          `Scraped ${r.pagesCrawled ?? r.websitesScraped} page(s) & verified ${r.linksChecked} social link(s): ${r.activeCount} live, ${r.brokenCount} broken.`
        );
        await loadBrands();
        if (openBrandId === brandId) await loadBrandDetail(brandId);
      }
    } finally {
      setBusyKey("");
    }
  }

  async function runTrustpilotCheck(brandId: number) {
    setBusyKey(`tp-${brandId}`);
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
              ? `Trustpilot baseline indexed (${r.trustScore || "N/A"}★ · ${r.scrapedReviewCount} reviews).`
              : `Trustpilot diff complete: +${r.addedCount} added, -${r.removedCount} removed (${r.trustScore || "N/A"}★).`
          );
        } else {
          setErrorMsg(r.errorMessage || `Trustpilot status: ${r.scrapeStatus}`);
        }
        await loadBrands();
        if (openBrandId === brandId) await loadBrandDetail(brandId);
      }
    } finally {
      setBusyKey("");
    }
  }

  async function saveBrandConfig(
    brandId: number,
    payload: {
      trustpilotDomain: string;
      trustpilotBusinessUnitId: string;
      trustpilotEnabled: boolean;
      socialScrapeEnabled: boolean;
    }
  ) {
    setBusyKey(`cfg-${brandId}`);
    setErrorMsg("");
    setBanner("");
    try {
      const res = await fetch(`/api/brands/${brandId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Failed saving brand settings");
      } else {
        setBanner("Saved brand monitoring settings.");
        await loadBrands();
        if (openBrandId === brandId) await loadBrandDetail(brandId);
      }
    } finally {
      setBusyKey("");
    }
  }

  async function importTrustpilotSnapshot(
    brandId: number,
    payload: { file?: File | null; textContent?: string; trustScore?: string }
  ): Promise<boolean> {
    if (!payload.file && !payload.textContent?.trim()) {
      setErrorMsg("Upload a CSV/XLSX/JSON/HTML file or paste snapshot content.");
      return false;
    }
    setBusyKey(`import-${brandId}`);
    setErrorMsg("");
    setBanner("");
    try {
      let res: Response;
      if (payload.file) {
        const form = new FormData();
        form.append("file", payload.file);
        if (payload.trustScore?.trim()) form.append("trustScore", payload.trustScore.trim());
        res = await fetch(`/api/brands/${brandId}/trustpilot-import`, {
          method: "POST",
          body: form,
        });
      } else {
        res = await fetch(`/api/brands/${brandId}/trustpilot-import`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            format: "auto",
            textContent: payload.textContent,
            ...(payload.trustScore?.trim() ? { trustScore: payload.trustScore.trim() } : {}),
          }),
        });
      }
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Snapshot import failed");
        return false;
      }
      const r = data.result;
      setBanner(
        r.isBaseline
          ? `Imported Trustpilot baseline: ${r.scrapedReviewCount} reviews (${r.trustScore || "N/A"}★).`
          : `Trustpilot diff imported: +${r.addedCount} added, -${r.removedCount} removed (${r.trustScore || "N/A"}★).`
      );
      await loadBrands();
      if (openBrandId === brandId) await loadBrandDetail(brandId);
      return true;
    } finally {
      setBusyKey("");
    }
  }

  async function addManualSocialLink(brandId: number, url: string): Promise<boolean> {
    setBusyKey(`add-social-${brandId}`);
    setErrorMsg("");
    setBanner("");
    try {
      const res = await fetch(`/api/brands/${brandId}/social-links`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Failed adding social link");
        return false;
      }
      setBanner(`Added & verified ${PLATFORM_LABEL[data.link.platform] ?? data.link.platform}.`);
      await loadBrands();
      if (openBrandId === brandId) await loadBrandDetail(brandId);
      return true;
    } finally {
      setBusyKey("");
    }
  }

  async function deleteSocialLink(brandId: number, linkId: number) {
    const res = await fetch(`/api/brands/${brandId}/social-links?linkId=${linkId}`, {
      method: "DELETE",
    });
    if (res.ok) {
      await loadBrands();
      if (openBrandId === brandId) await loadBrandDetail(brandId);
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
          `Queued background jobs for ${data.brandsMatched} brand(s): ${data.queuedSocial} social scrapes, ${data.queuedTrustpilot} Trustpilot checks.`
        );
      }
    } finally {
      setBusyBulk(false);
    }
  }

  function exportBrandReportCsv() {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [
      [
        "Brand",
        "Category",
        "Website",
        "Social Links Total",
        "Broken Links",
        "Stale Links",
        "Trustpilot Score",
        "Trustpilot Status",
        "Reviews Added (7d)",
        "Reviews Removed (7d)",
        "Last Social Scrape",
        "Social Handles",
      ].join(","),
    ];

    for (const b of visibleBrands) {
      rows.push(
        [
          esc(b.name),
          esc(b.recordType === "in_house" ? "In-House" : "Client"),
          esc(b.websites[0]?.canonicalDomain || b.resolvedTrustpilotDomain || ""),
          esc(b.socialSummary.total),
          esc(b.socialSummary.broken),
          esc(b.socialSummary.stale),
          esc(b.trustpilot.latestRun?.trustScore || ""),
          esc(b.trustpilot.latestRun?.scrapeStatus || "pending"),
          esc(b.trustpilot.recentAdded7d),
          esc(b.trustpilot.recentRemoved7d),
          esc(b.lastSocialScrapedAt ? fmtDate(b.lastSocialScrapedAt) : "Never"),
          esc(b.socialLinks.map((l) => `${PLATFORM_SHORT[l.platform]}:${l.handle}(${l.activityStatus})`).join(" | ")),
        ].join(",")
      );
    }

    const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `opspulse-brand-monitor-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const brandsWithIssuesCount = useMemo(
    () =>
      brands.filter(
        (b) =>
          b.socialSummary.broken > 0 ||
          b.socialSummary.stale > 0 ||
          b.trustpilot.latestRun?.scrapeStatus === "blocked"
      ).length,
    [brands]
  );

  return (
    <AppShell breadcrumbRoot="Operations" breadcrumbPage="Brand Monitor">
      <div className="mx-auto max-w-[1480px] space-y-5 px-4 py-6 lg:px-7">
        {/* Clean Executive Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1f2433] pb-5">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white">Brand Monitor</h1>
            <p className="mt-1 text-[13px] text-slate-400">
              Central view of brand social media channels, link health, and daily Trustpilot review
              additions &amp; removals.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={exportBrandReportCsv}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#2a2f42] bg-[#141826] px-3.5 text-[12px] font-medium text-slate-200 hover:border-indigo-500/50 hover:text-white"
            >
              <Download className="size-3.5" />
              <span>Export CSV</span>
            </button>

            {canMutate && (
              <>
                <button
                  type="button"
                  disabled={busyBulk}
                  onClick={() => void queueDailyRun("both")}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#2a2f42] bg-[#141826] px-3.5 text-[12px] font-medium text-slate-200 hover:border-indigo-500/50 hover:text-white disabled:opacity-50"
                >
                  <RefreshCw className={`size-3.5 text-indigo-400 ${busyBulk ? "animate-spin" : ""}`} />
                  <span>Sync All Brands</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddModal(true)}
                  className="btn-primary-violet inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-[12.5px] font-semibold shadow-sm"
                >
                  <Plus className="size-4" />
                  <span>Add Brand</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Status Banners */}
        {banner && (
          <div className="flex items-center justify-between rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-[12.5px] text-emerald-200">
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
          <div className="flex items-center justify-between rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-[12.5px] text-rose-200">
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

        {/* Interactive 4-Card KPI Strip */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => {
              setRecordFilter("all");
              setStatusFilter("all");
            }}
            className={`rounded-2xl border p-4 text-left transition ${
              statusFilter === "all" && recordFilter === "all"
                ? "border-indigo-500/60 bg-[#171c2e]"
                : "border-[#232838] bg-[#121624] hover:border-[#343b52]"
            }`}
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Tracked Brands
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="text-2xl font-bold text-white">{summary?.totalBrands ?? 0}</span>
              <span className="text-[11.5px] text-slate-400">
                {summary?.inHouseCount ?? 0} in-house · {summary?.clientCount ?? 0} clients
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter(statusFilter === "issues" ? "all" : "issues")}
            className={`rounded-2xl border p-4 text-left transition ${
              statusFilter === "issues"
                ? "border-rose-500/60 bg-[#1e1522]"
                : "border-[#232838] bg-[#121624] hover:border-[#343b52]"
            }`}
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Social Health
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="text-2xl font-bold text-white">
                {summary?.totalSocialLinks ?? 0}{" "}
                <span className="text-xs font-normal text-slate-400">links</span>
              </span>
              <span className="text-[11.5px]">
                {(summary?.brokenSocialLinks ?? 0) > 0 ? (
                  <span className="font-semibold text-rose-300">
                    {summary?.brokenSocialLinks} broken
                  </span>
                ) : (
                  <span className="text-emerald-300">0 broken</span>
                )}
                {" · "}
                <span className="text-amber-300">{brandsWithIssuesCount} flagged</span>
              </span>
            </div>
          </button>

          <div className="rounded-2xl border border-[#232838] bg-[#121624] p-4">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Trustpilot Status
              </span>
              <Link
                href="/settings"
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                  scraperEngine?.trustpilotApiConfigured
                    ? "bg-emerald-500/15 text-emerald-300"
                    : "bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                }`}
              >
                {scraperEngine?.trustpilotApiConfigured ? "API Active" : "Setup API →"}
              </Link>
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="flex items-center gap-1.5 text-2xl font-bold text-white">
                <Star className="size-5 fill-emerald-400 text-emerald-400" />
                {summary?.avgTrustScore ?? "—"}
              </span>
              <span className="text-[11.5px] text-slate-400">
                {summary?.totalTrustpilotReviews ?? 0} reviews tracked
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setStatusFilter(statusFilter === "tp_changes" ? "all" : "tp_changes")}
            className={`rounded-2xl border p-4 text-left transition ${
              statusFilter === "tp_changes"
                ? "border-emerald-500/60 bg-[#131f24]"
                : "border-[#232838] bg-[#121624] hover:border-[#343b52]"
            }`}
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Trustpilot Diffs (7 Days)
            </div>
            <div className="mt-2 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1 text-xl font-bold text-emerald-300">
                  <PlusCircle className="size-4" />+{summary?.addedReviews7d ?? 0}
                </span>
                <span className="inline-flex items-center gap-1 text-xl font-bold text-rose-300">
                  <MinusCircle className="size-4" />-{summary?.removedReviews7d ?? 0}
                </span>
              </div>
              <span className="text-[11px] text-slate-400">new / removed</span>
            </div>
          </button>
        </div>

        {/* Unified Filter, Sort & View Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#1f2433] bg-[#121624] p-3">
          <div className="flex flex-wrap items-center gap-2">
            {/* Category Tabs */}
            <div className="inline-flex rounded-xl border border-[#232838] bg-[#0c101b] p-0.5">
              {(
                [
                  ["all", "All"],
                  ["in_house", "In-House"],
                  ["client", "Clients"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setRecordFilter(k)}
                  className={`rounded-lg px-3 py-1.5 text-[12px] font-medium transition ${
                    recordFilter === k ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-white"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Status Filter */}
            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as "all" | "issues" | "tp_changes" | "pending")
              }
              aria-label="Filter by status"
              className="h-9 rounded-xl border border-[#232838] bg-[#0c101b] px-3 text-[12px] text-slate-200 focus:border-indigo-500 focus:outline-none"
            >
              <option value="all">All Statuses</option>
              <option value="issues">Needs Attention (Broken / Stale / Blocked)</option>
              <option value="tp_changes">Has Trustpilot Changes</option>
              <option value="pending">Not Scraped Yet</option>
            </select>

            {/* Sort By */}
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as "smart" | "name" | "issues" | "score")}
              aria-label="Sort brands"
              className="h-9 rounded-xl border border-[#232838] bg-[#0c101b] px-3 text-[12px] text-slate-200 focus:border-indigo-500 focus:outline-none"
            >
              <option value="smart">Sort: Active &amp; Scraped First</option>
              <option value="issues">Sort: Most Issues First</option>
              <option value="score">Sort: Trustpilot Score</option>
              <option value="name">Sort: Brand Name (A–Z)</option>
            </select>

            {canMutate && (
              <select
                value={deepMode}
                onChange={(e) => setDeepMode(e.target.value as "auto" | "browser" | "http")}
                aria-label="Scrape engine mode"
                className="h-9 rounded-xl border border-[#232838] bg-[#0c101b] px-3 text-[12px] text-slate-300 focus:border-indigo-500 focus:outline-none"
              >
                <option value="auto">Engine: Auto (Cheerio → Playwright)</option>
                <option value="browser">Engine: Playwright JS Browser</option>
                <option value="http">Engine: Fast HTTP + Cheerio</option>
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-56 sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search brand, domain, handle..."
                className="h-9 w-full rounded-xl border border-[#232838] bg-[#0c101b] pl-8 pr-3 text-[12px] text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            {/* Table vs Cards Toggle */}
            <div className="inline-flex rounded-xl border border-[#232838] bg-[#0c101b] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("table")}
                title="Table View"
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] font-medium ${
                  viewMode === "table" ? "bg-[#222840] text-white" : "text-slate-400 hover:text-white"
                }`}
              >
                <Table2 className="size-3.5" />
                <span>Table</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("cards")}
                title="Card Grid View"
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] font-medium ${
                  viewMode === "cards" ? "bg-[#222840] text-white" : "text-slate-400 hover:text-white"
                }`}
              >
                <LayoutGrid className="size-3.5" />
                <span>Cards</span>
              </button>
            </div>
          </div>
        </div>

        {/* Main Content: Presentation Table View OR Card Grid View */}
        {loading ? (
          <div className="rounded-2xl border border-[#1f2433] bg-[#121624] p-12 text-center text-[13px] text-slate-400">
            Loading monitored brands...
          </div>
        ) : visibleBrands.length === 0 ? (
          <div className="rounded-2xl border border-[#1f2433] bg-[#121624] p-12 text-center">
            <p className="text-[13.5px] text-slate-300">No brands match your current filters.</p>
            <button
              type="button"
              onClick={() => {
                setRecordFilter("all");
                setStatusFilter("all");
                setSearchQuery("");
              }}
              className="mt-3 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3.5 py-1.5 text-[12px] font-medium text-indigo-200 hover:bg-indigo-500/20"
            >
              Reset Filters
            </button>
          </div>
        ) : viewMode === "table" ? (
          <div className="overflow-x-auto rounded-2xl border border-[#1f2433] bg-[#121624]">
            <table className="w-full text-left text-[12.5px]">
              <thead className="border-b border-[#1f2433] bg-[#0d111c] text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-3.5">Brand &amp; Website</th>
                  <th className="px-4 py-3.5">Social Channels &amp; Activity</th>
                  <th className="px-4 py-3.5">Trustpilot</th>
                  <th className="px-4 py-3.5">7d Diff</th>
                  <th className="px-4 py-3.5">Last Checked</th>
                  <th className="px-4 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1b2030]">
                {visibleBrands.map((brand) => {
                  const tp = brand.trustpilot.latestRun;
                  const isScraping = busyKey === `social-${brand.id}`;
                  const isCheckingTp = busyKey === `tp-${brand.id}`;
                  return (
                    <tr
                      key={brand.id}
                      onClick={() => handleOpenBrand(brand.id)}
                      className="cursor-pointer transition hover:bg-[#171c2e]"
                    >
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-white">{brand.name}</span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                              brand.recordType === "in_house"
                                ? "bg-indigo-500/15 text-indigo-300"
                                : "bg-[#1e2336] text-slate-400"
                            }`}
                          >
                            {brand.recordType === "in_house" ? "In-House" : "Client"}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11.5px] text-slate-400">
                          {brand.websites[0]?.canonicalDomain ||
                            brand.resolvedTrustpilotDomain ||
                            "No website"}
                        </div>
                      </td>

                      <td className="px-4 py-3.5">
                        {brand.socialLinks.length === 0 ? (
                          <span className="text-[11.5px] text-slate-500">Not scraped yet</span>
                        ) : (
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-1">
                              {brand.socialLinks.slice(0, 8).map((l) => (
                                <span
                                  key={l.id}
                                  title={`${PLATFORM_LABEL[l.platform] ?? l.platform}: ${l.handle} — ${l.activitySummary || l.linkStatus}`}
                                  className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${socialPillTone(
                                    l
                                  )}`}
                                >
                                  {PLATFORM_SHORT[l.platform] ?? "SOC"}
                                </span>
                              ))}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                              <span>{brand.socialSummary.total} links</span>
                              {brand.socialSummary.broken > 0 && (
                                <span className="font-semibold text-rose-300">
                                  · {brand.socialSummary.broken} broken
                                </span>
                              )}
                              {brand.socialSummary.stale > 0 && (
                                <span className="font-semibold text-amber-300">
                                  · {brand.socialSummary.stale} stale
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-4 py-3.5">
                        {tp?.scrapeStatus === "ok" ? (
                          <div className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-semibold text-emerald-200">
                            <Star className="size-3.5 fill-emerald-400 text-emerald-400" />
                            <span>{tp.trustScore || "—"}</span>
                            <span className="text-[11px] font-normal text-emerald-300/80">
                              ({tp.totalReviews ?? tp.scrapedReviewCount})
                            </span>
                          </div>
                        ) : tp?.scrapeStatus === "blocked" ? (
                          <span className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-200">
                            Needs API / Import
                          </span>
                        ) : tp ? (
                          <span className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-200">
                            {tp.scrapeStatus}
                          </span>
                        ) : (
                          <span className="text-[11.5px] text-slate-500">Pending</span>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-4 py-3.5">
                        {brand.trustpilot.recentAdded7d > 0 ||
                        brand.trustpilot.recentRemoved7d > 0 ? (
                          <div className="flex items-center gap-1.5 font-semibold">
                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[11px] text-emerald-300">
                              +{brand.trustpilot.recentAdded7d}
                            </span>
                            <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[11px] text-rose-300">
                              -{brand.trustpilot.recentRemoved7d}
                            </span>
                          </div>
                        ) : (
                          <span className="text-[11.5px] text-slate-500">—</span>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-4 py-3.5 text-[11.5px] text-slate-400">
                        {fmtDate(brand.lastSocialScrapedAt || brand.lastTrustpilotCheckedAt)}
                      </td>

                      <td
                        className="whitespace-nowrap px-4 py-3.5 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          {canMutate && (
                            <>
                              <button
                                type="button"
                                disabled={Boolean(busyKey)}
                                onClick={() => void runSocialScrape(brand.id)}
                                title="Scrape Social Links"
                                className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#2a2f42] bg-[#161a29] px-2 text-[11px] font-medium text-slate-200 hover:border-indigo-500/60 hover:text-white disabled:opacity-50"
                              >
                                <Share2 className={`size-3 ${isScraping ? "animate-spin" : ""}`} />
                                <span>Social</span>
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(busyKey)}
                                onClick={() => void runTrustpilotCheck(brand.id)}
                                title="Check Trustpilot"
                                className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#2a2f42] bg-[#161a29] px-2 text-[11px] font-medium text-slate-200 hover:border-emerald-500/60 hover:text-white disabled:opacity-50"
                              >
                                <RefreshCw
                                  className={`size-3 ${isCheckingTp ? "animate-spin" : ""}`}
                                />
                                <span>TP</span>
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => handleOpenBrand(brand.id)}
                            className="inline-flex h-7 items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 text-[11px] font-semibold text-indigo-200 hover:bg-indigo-500/25"
                          >
                            <span>Inspect</span>
                            <ExternalLink className="size-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          /* Clean 3-Column Presentation Card Grid */
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {visibleBrands.map((brand) => {
              const tp = brand.trustpilot.latestRun;
              return (
                <div
                  key={brand.id}
                  onClick={() => handleOpenBrand(brand.id)}
                  className="flex cursor-pointer flex-col justify-between rounded-2xl border border-[#232838] bg-[#121624] p-4 transition hover:border-indigo-500/60 hover:bg-[#161b2d]"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="truncate text-[15px] font-bold text-white">{brand.name}</h3>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                              brand.recordType === "in_house"
                                ? "bg-indigo-500/15 text-indigo-300"
                                : "bg-[#1e2336] text-slate-400"
                            }`}
                          >
                            {brand.recordType === "in_house" ? "In-House" : "Client"}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[12px] text-slate-400">
                          {brand.websites[0]?.canonicalDomain || brand.resolvedTrustpilotDomain || "—"}
                        </div>
                      </div>

                      {tp?.scrapeStatus === "ok" ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[12px] font-semibold text-emerald-200">
                          <Star className="size-3.5 fill-emerald-400 text-emerald-400" />
                          {tp.trustScore || "—"}
                        </span>
                      ) : tp?.scrapeStatus === "blocked" ? (
                        <span className="shrink-0 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[10.5px] font-medium text-amber-200">
                          API / Import
                        </span>
                      ) : null}
                    </div>

                    {/* Social Pills */}
                    <div className="mt-3.5 flex flex-wrap gap-1.5">
                      {brand.socialLinks.length > 0 ? (
                        brand.socialLinks.slice(0, 8).map((l) => (
                          <span
                            key={l.id}
                            className={`rounded-md border px-2 py-0.5 text-[10.5px] font-bold ${socialPillTone(
                              l
                            )}`}
                          >
                            {PLATFORM_SHORT[l.platform] ?? "SOC"}
                          </span>
                        ))
                      ) : (
                        <span className="text-[11.5px] text-slate-500">No social links yet</span>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-[#1e2334] pt-3 text-[11.5px]">
                    <div className="flex items-center gap-2">
                      {brand.socialSummary.broken > 0 ? (
                        <span className="font-semibold text-rose-300">
                          {brand.socialSummary.broken} broken
                        </span>
                      ) : brand.socialSummary.stale > 0 ? (
                        <span className="font-semibold text-amber-300">
                          {brand.socialSummary.stale} stale
                        </span>
                      ) : brand.socialSummary.total > 0 ? (
                        <span className="text-emerald-300">All links live</span>
                      ) : (
                        <span className="text-slate-500">Pending scrape</span>
                      )}
                    </div>
                    <span className="font-medium text-indigo-300">Inspect →</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add Brand Modal */}
      <AddBrandModal
        open={showAddModal}
        onClose={() => setShowAddModal(false)}
        onCreated={async (brandId, message) => {
          setBanner(message);
          await loadBrands();
          handleOpenBrand(brandId);
        }}
      />

      {/* Spacious Slide-Over Brand Detail Inspector */}
      <BrandDetailDrawer
        detail={detail}
        loading={detailLoading}
        canMutate={canMutate}
        busyKey={busyKey}
        onClose={handleCloseDrawer}
        onRunTrustpilot={runTrustpilotCheck}
        onRunSocialScrape={runSocialScrape}
        onSaveConfig={saveBrandConfig}
        onImportSnapshot={importTrustpilotSnapshot}
        onAddSocialLink={addManualSocialLink}
        onDeleteSocialLink={deleteSocialLink}
      />
    </AppShell>
  );
}
