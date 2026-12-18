"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  Search,
  Share2,
  XCircle,
} from "lucide-react";
import { AppShell, type ShellUser } from "@/components/shell/AppShell";
import {
  activityBadge,
  fmtDate,
  fmtShortDate,
  PLATFORM_LABEL,
  type BrandOverviewItem,
  type SocialLinkItem,
} from "@/components/brands/types";

interface FlatSocialRow {
  brandId: number;
  brandName: string;
  brandType: "in_house" | "client";
  brandDomain: string;
  link: SocialLinkItem;
}

export default function BrandSocialsPage() {
  const [user, setUser] = useState<ShellUser | null>(null);
  const [brands, setBrands] = useState<BrandOverviewItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [platformFilter, setPlatformFilter] = useState<string>("all");
  const [healthFilter, setHealthFilter] = useState<"all" | "broken" | "stale" | "active">("all");
  const [brandFilter, setBrandFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [busyKey, setBusyKey] = useState("");
  const [banner, setBanner] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const canMutate = user ? user.role === "admin" || user.role === "developer" : false;

  const loadData = useCallback(async () => {
    const [meRes, bRes] = await Promise.all([
      fetch("/api/auth/me", { cache: "no-store" }),
      fetch("/api/brands", { cache: "no-store" }),
    ]);
    if (meRes.ok) setUser((await meRes.json()).user ?? null);
    if (bRes.ok) {
      const data = await bRes.json();
      setBrands((data.brands ?? []) as BrandOverviewItem[]);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch("/api/auth/me", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/brands", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([me, b]) => {
        if (!active) return;
        if (me?.user) setUser(me.user);
        if (b?.brands) setBrands(b.brands);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const allRows = useMemo<FlatSocialRow[]>(() => {
    const rows: FlatSocialRow[] = [];
    for (const b of brands) {
      const domain = b.websites[0]?.canonicalDomain || b.resolvedTrustpilotDomain || "";
      for (const link of b.socialLinks) {
        rows.push({
          brandId: b.id,
          brandName: b.name,
          brandType: b.recordType,
          brandDomain: domain,
          link,
        });
      }
    }
    // Broken first, then stale, then brand name
    return rows.sort((a, b) => {
      const rank = (r: FlatSocialRow) =>
        r.link.linkStatus === "broken" ? 0 : r.link.activityStatus === "stale" ? 1 : 2;
      return rank(a) - rank(b) || a.brandName.localeCompare(b.brandName);
    });
  }, [brands]);

  const counts = useMemo(
    () => ({
      total: allRows.length,
      broken: allRows.filter((r) => r.link.linkStatus === "broken").length,
      stale: allRows.filter((r) => r.link.activityStatus === "stale").length,
      live: allRows.filter(
        (r) => r.link.linkStatus === "active" || r.link.linkStatus === "restricted"
      ).length,
    }),
    [allRows]
  );

  const visibleRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allRows.filter((r) => {
      if (platformFilter !== "all" && r.link.platform !== platformFilter) return false;
      if (brandFilter !== "all" && String(r.brandId) !== brandFilter) return false;
      if (healthFilter === "broken" && r.link.linkStatus !== "broken") return false;
      if (healthFilter === "stale" && r.link.activityStatus !== "stale") return false;
      if (
        healthFilter === "active" &&
        r.link.linkStatus !== "active" &&
        r.link.linkStatus !== "restricted"
      ) {
        return false;
      }
      if (!q) return true;
      return `${r.brandName} ${r.brandDomain} ${r.link.platform} ${r.link.handle} ${r.link.url} ${r.link.activitySummary}`
        .toLowerCase()
        .includes(q);
    });
  }, [allRows, platformFilter, brandFilter, healthFilter, searchQuery]);

  async function scrapeBrand(brandId: number, brandName: string) {
    setBusyKey(`brand-${brandId}`);
    setBanner("");
    setErrorMsg("");
    try {
      const res = await fetch(`/api/brands/${brandId}/social-scrape`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ deepMode: "auto", maxPagesPerSite: 4 }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || `Scrape failed for ${brandName}`);
      } else {
        const r = data.result;
        setBanner(
          `Re-scraped ${brandName}: ${r.linksChecked} links verified (${r.activeCount} live, ${r.brokenCount} broken).`
        );
        await loadData();
      }
    } finally {
      setBusyKey("");
    }
  }

  async function queueAllSocialScrapes() {
    setBusyKey("all");
    setBanner("");
    setErrorMsg("");
    try {
      const res = await fetch("/api/brands/run-daily", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "social", recordType: "all" }),
      });
      const data = await res.json();
      if (!res.ok) setErrorMsg(data.error || "Failed queuing scrapes");
      else setBanner(`Queued social link scrapes for ${data.queuedSocial} brand(s).`);
    } finally {
      setBusyKey("");
    }
  }

  return (
    <AppShell breadcrumbRoot="Brand Intelligence" breadcrumbPage="Social Media Audit">
      <div className="mx-auto max-w-[1480px] space-y-5 px-4 py-6 lg:px-7">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1f2433] pb-5">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white">Social Media Audit</h1>
            <p className="mt-1 text-[13px] text-slate-400">
              All scraped &amp; tracked social profiles across every brand — broken links and stale
              channels surface at the top.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/brands"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#2a2f42] bg-[#141826] px-3.5 text-[12px] font-medium text-slate-200 hover:border-indigo-500/50 hover:text-white"
            >
              <span>Brand Directory</span>
            </Link>
            {canMutate && (
              <button
                type="button"
                disabled={Boolean(busyKey)}
                onClick={() => void queueAllSocialScrapes()}
                className="btn-primary-violet inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-[12.5px] font-semibold disabled:opacity-50"
              >
                <Share2 className={`size-3.5 ${busyKey === "all" ? "animate-spin" : ""}`} />
                <span>Scrape All Brands</span>
              </button>
            )}
          </div>
        </div>

        {banner && (
          <div className="flex items-center justify-between rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-[12.5px] text-emerald-200">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="size-4 shrink-0" />
              {banner}
            </span>
            <button type="button" onClick={() => setBanner("")} className="text-xs hover:text-white">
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
            <button type="button" onClick={() => setErrorMsg("")} className="text-xs hover:text-white">
              Dismiss
            </button>
          </div>
        )}

        {/* 4 Interactive Health KPIs */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {(
            [
              ["all", "Total Social Profiles", counts.total, "text-white", "border-indigo-500/60"],
              ["active", "Live / Reachable", counts.live, "text-emerald-300", "border-emerald-500/60"],
              ["stale", "Stale (>30d Inactive)", counts.stale, "text-amber-300", "border-amber-500/60"],
              ["broken", "Broken Links (404 / Dead)", counts.broken, "text-rose-300", "border-rose-500/60"],
            ] as const
          ).map(([key, label, value, color, activeBorder]) => (
            <button
              key={key}
              type="button"
              onClick={() => setHealthFilter(healthFilter === key ? "all" : key)}
              className={`rounded-2xl border p-4 text-left transition ${
                healthFilter === key
                  ? `${activeBorder} bg-[#171c2e]`
                  : "border-[#232838] bg-[#121624] hover:border-[#343b52]"
              }`}
            >
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {label}
              </div>
              <div className={`mt-2 text-2xl font-bold ${color}`}>{value}</div>
            </button>
          ))}
        </div>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#1f2433] bg-[#121624] p-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={platformFilter}
              onChange={(e) => setPlatformFilter(e.target.value)}
              aria-label="Filter by platform"
              className="h-9 rounded-xl border border-[#232838] bg-[#0c101b] px-3 text-[12px] text-slate-200 focus:border-indigo-500 focus:outline-none"
            >
              <option value="all">All Platforms</option>
              {Object.entries(PLATFORM_LABEL).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>

            <select
              value={brandFilter}
              onChange={(e) => setBrandFilter(e.target.value)}
              aria-label="Filter by brand"
              className="h-9 rounded-xl border border-[#232838] bg-[#0c101b] px-3 text-[12px] text-slate-200 focus:border-indigo-500 focus:outline-none"
            >
              <option value="all">All Brands</option>
              {brands
                .filter((b) => b.socialLinks.length > 0)
                .map((b) => (
                  <option key={b.id} value={String(b.id)}>
                    {b.name} ({b.socialLinks.length})
                  </option>
                ))}
            </select>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search brand, handle, or URL..."
              className="h-9 w-full rounded-xl border border-[#232838] bg-[#0c101b] pl-8 pr-3 text-[12px] text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>

        {/* All Social Links Table */}
        <div className="overflow-x-auto rounded-2xl border border-[#1f2433] bg-[#121624]">
          <table className="w-full text-left text-[12.5px]">
            <thead className="border-b border-[#1f2433] bg-[#0d111c] text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-4 py-3.5">Brand</th>
                <th className="px-4 py-3.5">Platform &amp; Profile</th>
                <th className="px-4 py-3.5">Health &amp; Activity</th>
                <th className="px-4 py-3.5">Followers / Last Post</th>
                <th className="px-4 py-3.5">Checked</th>
                <th className="px-4 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1b2030]">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                    Loading social media channels...
                  </td>
                </tr>
              ) : visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                    No social media links match your current filter.
                  </td>
                </tr>
              ) : (
                visibleRows.map(({ brandId, brandName, brandDomain, link }) => {
                  const badge = activityBadge(link.activityStatus);
                  const isBusy = busyKey === `brand-${brandId}`;
                  return (
                    <tr key={link.id} className="hover:bg-[#171c2e]">
                      <td className="px-4 py-3">
                        <Link
                          href={`/brands?brandId=${brandId}`}
                          className="font-semibold text-white hover:text-indigo-300"
                        >
                          {brandName}
                        </Link>
                        <div className="text-[11px] text-slate-400">{brandDomain || "—"}</div>
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          {link.linkStatus === "broken" ? (
                            <XCircle className="size-4 shrink-0 text-rose-400" />
                          ) : (
                            <CheckCircle2 className="size-4 shrink-0 text-emerald-400" />
                          )}
                          <span className="font-semibold text-indigo-200">
                            {PLATFORM_LABEL[link.platform] ?? link.platform}
                          </span>
                        </div>
                        <a
                          href={link.url}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-0.5 inline-flex items-center gap-1 text-[11.5px] text-slate-300 hover:text-indigo-300 hover:underline"
                        >
                          <span>{link.handle || link.url}</span>
                          <ExternalLink className="size-3" />
                        </a>
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            HTTP {link.httpStatus ?? "—"}
                          </span>
                        </div>
                        <div className="mt-1 max-w-[280px] truncate text-[11.5px] text-slate-400">
                          {link.activitySummary}
                        </div>
                      </td>

                      <td className="whitespace-nowrap px-4 py-3">
                        {link.followerHint ? (
                          <div className="font-semibold text-emerald-300">{link.followerHint}</div>
                        ) : (
                          <div className="text-slate-500">—</div>
                        )}
                        {link.lastActivityAt && (
                          <div className="text-[11px] text-slate-400">
                            Post: {fmtShortDate(link.lastActivityAt)}
                          </div>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-4 py-3 text-[11.5px] text-slate-400">
                        {fmtDate(link.lastCheckedAt)}
                      </td>

                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        {canMutate && (
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() => void scrapeBrand(brandId, brandName)}
                            className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#2a2f42] bg-[#161a29] px-2.5 text-[11px] font-medium text-slate-200 hover:border-indigo-500/60 hover:text-white disabled:opacity-50"
                          >
                            <RefreshCw className={`size-3 ${isBusy ? "animate-spin" : ""}`} />
                            <span>Re-Scrape</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
