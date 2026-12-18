"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  MinusCircle,
  PlusCircle,
  RefreshCw,
  Star,
  Upload,
} from "lucide-react";
import { AppShell, type ShellUser } from "@/components/shell/AppShell";
import {
  fmtDate,
  fmtShortDate,
  type BrandOverviewItem,
  type BrandSummaryStats,
  type ScraperEngineInfo,
  type TrustpilotEventItem,
} from "@/components/brands/types";

interface CrossBrandEvent extends TrustpilotEventItem {
  brandId: number;
  brandName: string;
}

function renderStars(rating: number) {
  return (
    <span className="inline-flex items-center gap-0.5">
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

export default function TrustpilotDiffsPage() {
  const [user, setUser] = useState<ShellUser | null>(null);
  const [brands, setBrands] = useState<BrandOverviewItem[]>([]);
  const [summary, setSummary] = useState<BrandSummaryStats | null>(null);
  const [engine, setEngine] = useState<ScraperEngineInfo | null>(null);
  const [loading, setLoading] = useState(true);

  const [eventFilter, setEventFilter] = useState<"all" | "added" | "removed" | "low_star">("all");
  const [importBrandId, setImportBrandId] = useState<number | null>(null);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importText, setImportText] = useState("");
  const [importScore, setImportScore] = useState("");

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
      setSummary(data.summary ?? null);
      if (data.scraperEngine) setEngine(data.scraperEngine);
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
        if (b?.brands) {
          setBrands(b.brands);
          setSummary(b.summary ?? null);
          if (b.scraperEngine) setEngine(b.scraperEngine);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const orderedBrands = useMemo(() => {
    return [...brands].sort((a, b) => {
      const aHas = (a.trustpilot.latestRun ? 10 : 0) + (a.socialSummary.total > 0 ? 5 : 0);
      const bHas = (b.trustpilot.latestRun ? 10 : 0) + (b.socialSummary.total > 0 ? 5 : 0);
      return bHas - aHas || a.name.localeCompare(b.name);
    });
  }, [brands]);

  const allEvents = useMemo<CrossBrandEvent[]>(() => {
    const list: CrossBrandEvent[] = [];
    for (const b of brands) {
      for (const ev of b.trustpilot.recentEvents ?? []) {
        list.push({ ...ev, brandId: b.id, brandName: b.name });
      }
    }
    return list.sort(
      (a, b) => new Date(b.detectedAt).getTime() - new Date(a.detectedAt).getTime()
    );
  }, [brands]);

  const filteredEvents = useMemo(() => {
    return allEvents.filter((ev) => {
      if (eventFilter === "added") return ev.eventType === "added" || ev.eventType === "reappeared";
      if (eventFilter === "removed") return ev.eventType === "removed";
      if (eventFilter === "low_star") return ev.rating <= 2;
      return true;
    });
  }, [allEvents, eventFilter]);

  async function checkBrandNow(brandId: number, brandName: string) {
    setBusyKey(`tp-${brandId}`);
    setBanner("");
    setErrorMsg("");
    try {
      const res = await fetch(`/api/brands/${brandId}/trustpilot-check`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ maxPages: 6, deepMode: "auto" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || `Trustpilot check failed for ${brandName}`);
      } else {
        const r = data.result;
        if (r.scrapeStatus === "ok") {
          setBanner(
            r.isBaseline
              ? `${brandName}: Baseline indexed (${r.scrapedReviewCount} reviews, ${r.trustScore || "N/A"}★).`
              : `${brandName}: +${r.addedCount} new added, -${r.removedCount} old removed (${r.trustScore || "N/A"}★).`
          );
        } else {
          setErrorMsg(`${brandName}: ${r.errorMessage || r.scrapeStatus}`);
        }
        await loadData();
      }
    } finally {
      setBusyKey("");
    }
  }

  async function runDailyAll() {
    setBusyKey("all");
    setBanner("");
    setErrorMsg("");
    try {
      const res = await fetch("/api/brands/run-daily", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "trustpilot", recordType: "all" }),
      });
      const data = await res.json();
      if (!res.ok) setErrorMsg(data.error || "Failed queuing daily Trustpilot checks");
      else setBanner(`Queued daily Trustpilot diff checks for ${data.queuedTrustpilot} brand(s).`);
    } finally {
      setBusyKey("");
    }
  }

  async function handleQuickImport(e: React.FormEvent) {
    e.preventDefault();
    if (!importBrandId) return;
    if (!importFile && !importText.trim()) {
      setErrorMsg("Upload a CSV/XLSX/JSON/HTML file or paste Trustpilot reviews.");
      return;
    }
    setBusyKey(`import-${importBrandId}`);
    setBanner("");
    setErrorMsg("");
    try {
      let res: Response;
      if (importFile) {
        const form = new FormData();
        form.append("file", importFile);
        if (importScore.trim()) form.append("trustScore", importScore.trim());
        res = await fetch(`/api/brands/${importBrandId}/trustpilot-import`, {
          method: "POST",
          body: form,
        });
      } else {
        res = await fetch(`/api/brands/${importBrandId}/trustpilot-import`, {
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
        setErrorMsg(data.error || "Import failed");
      } else {
        const r = data.result;
        setBanner(
          r.isBaseline
            ? `Imported baseline: ${r.scrapedReviewCount} reviews indexed (${r.trustScore || "N/A"}★).`
            : `Diff imported: +${r.addedCount} new added, -${r.removedCount} old removed (${r.trustScore || "N/A"}★).`
        );
        setImportBrandId(null);
        setImportFile(null);
        setImportText("");
        setImportScore("");
        await loadData();
      }
    } finally {
      setBusyKey("");
    }
  }

  const importBrandName = brands.find((b) => b.id === importBrandId)?.name ?? "";

  return (
    <AppShell breadcrumbRoot="Brand Intelligence" breadcrumbPage="Trustpilot Daily Diffs">
      <div className="mx-auto max-w-[1480px] space-y-5 px-4 py-6 lg:px-7">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1f2433] pb-5">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white">
              Trustpilot Daily Review Diffs
            </h1>
            <p className="mt-1 text-[13px] text-slate-400">
              Dedicated daily tracker for every{" "}
              <span className="font-semibold text-emerald-300">+ New Added</span> and{" "}
              <span className="font-semibold text-rose-300">− Old Removed</span> Trustpilot review
              across all brands.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/settings"
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-[12px] font-medium ${
                engine?.trustpilotApiConfigured
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                  : "border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
              }`}
            >
              <span>
                {engine?.trustpilotApiConfigured ? "Official API Active" : "Configure API Key →"}
              </span>
            </Link>
            {canMutate && (
              <button
                type="button"
                disabled={Boolean(busyKey)}
                onClick={() => void runDailyAll()}
                className="btn-primary-violet inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-[12.5px] font-semibold disabled:opacity-50"
              >
                <RefreshCw className={`size-3.5 ${busyKey === "all" ? "animate-spin" : ""}`} />
                <span>Run Daily Check (All)</span>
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

        {/* 4 KPI Strip */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-2xl border border-[#232838] bg-[#121624] p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Avg TrustScore
            </div>
            <div className="mt-2 flex items-center gap-1.5 text-2xl font-bold text-white">
              <Star className="size-5 fill-emerald-400 text-emerald-400" />
              <span>{summary?.avgTrustScore ?? "—"}</span>
            </div>
          </div>

          <div className="rounded-2xl border border-[#232838] bg-[#121624] p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Reviews Indexed
            </div>
            <div className="mt-2 text-2xl font-bold text-white">
              {summary?.totalTrustpilotReviews ?? 0}
            </div>
          </div>

          <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300/80">
              New Added (7 Days)
            </div>
            <div className="mt-2 flex items-center gap-1.5 text-2xl font-bold text-emerald-300">
              <PlusCircle className="size-5" />+{summary?.addedReviews7d ?? 0}
            </div>
          </div>

          <div className="rounded-2xl border border-rose-500/30 bg-rose-500/5 p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-rose-300/80">
              Old Removed (7 Days)
            </div>
            <div className="mt-2 flex items-center gap-1.5 text-2xl font-bold text-rose-300">
              <MinusCircle className="size-5" />-{summary?.removedReviews7d ?? 0}
            </div>
          </div>
        </div>

        {/* Inline Snapshot Import Box when opened for a brand */}
        {importBrandId && canMutate && (
          <form
            onSubmit={handleQuickImport}
            className="space-y-3 rounded-2xl border border-emerald-500/40 bg-[#101826] p-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-[14px] font-semibold text-white">
                  Import Trustpilot Snapshot for {importBrandName}
                </h3>
                <p className="text-[12px] text-slate-400">
                  Upload Colab `reviews.csv`, Trustpilot Business CSV/XLSX, JSON, or saved `.html`
                  page to run instant `+New Added` / `−Old Removed` diffing.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportBrandId(null)}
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
                className="rounded-lg border border-[#2a2f42] bg-[#0c101b] px-3 py-1.5 text-[12px] text-slate-200 file:mr-3 file:rounded file:border-0 file:bg-indigo-600 file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-white"
              />
              <input
                value={importScore}
                onChange={(e) => setImportScore(e.target.value)}
                placeholder="Score (e.g. 4.6)"
                className="h-9 rounded-lg border border-[#2a2f42] bg-[#0c101b] px-3 text-[12px] text-white"
              />
            </div>
            <textarea
              rows={3}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder="Or paste CSV / JSON / HTML directly..."
              className="w-full rounded-lg border border-[#2a2f42] bg-[#0c101b] p-2.5 font-mono text-[11.5px] text-slate-200"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={Boolean(busyKey)}
                className="btn-primary-violet inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-[12px] font-semibold"
              >
                <Upload className="size-3.5" />
                <span>Run Diff Import</span>
              </button>
            </div>
          </form>
        )}

        {/* Two-Column Clean Workspace: Brand Board + Live Diff Timeline */}
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* Left: Brands Trustpilot Status Board */}
          <div className="overflow-x-auto rounded-2xl border border-[#1f2433] bg-[#121624] xl:col-span-7">
            <div className="border-b border-[#1f2433] px-4 py-3">
              <h2 className="text-[14px] font-semibold text-white">Brands Trustpilot Board</h2>
            </div>
            <table className="w-full text-left text-[12.5px]">
              <thead className="border-b border-[#1f2433] bg-[#0d111c] text-[10.5px] uppercase text-slate-400">
                <tr>
                  <th className="px-4 py-2.5">Brand</th>
                  <th className="px-4 py-2.5">Status / Score</th>
                  <th className="px-4 py-2.5">7d Diff</th>
                  <th className="px-4 py-2.5">Checked</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1b2030]">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                      Loading Trustpilot status...
                    </td>
                  </tr>
                ) : (
                  orderedBrands.map((b) => {
                    const tp = b.trustpilot.latestRun;
                    return (
                      <tr key={b.id} className="hover:bg-[#171c2e]">
                        <td className="px-4 py-3">
                          <Link
                            href={`/brands?brandId=${b.id}`}
                            className="font-semibold text-white hover:text-indigo-300"
                          >
                            {b.name}
                          </Link>
                          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                            <span>{b.resolvedTrustpilotDomain || "No domain"}</span>
                            {b.resolvedTrustpilotUrl && (
                              <a
                                href={b.resolvedTrustpilotUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="text-indigo-300 hover:underline"
                              >
                                <ExternalLink className="size-3" />
                              </a>
                            )}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          {tp?.scrapeStatus === "ok" ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-emerald-300">
                              <Star className="size-3.5 fill-emerald-400 text-emerald-400" />
                              {tp.trustScore || "—"} ({tp.totalReviews ?? tp.scrapedReviewCount})
                            </span>
                          ) : tp?.scrapeStatus === "blocked" ? (
                            <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-200">
                              403 · Use Import / API
                            </span>
                          ) : (
                            <span className="text-slate-500">Pending</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 font-semibold">
                          <span className="text-emerald-300">+{b.trustpilot.recentAdded7d}</span>
                          {" / "}
                          <span className="text-rose-300">-{b.trustpilot.recentRemoved7d}</span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-[11px] text-slate-400">
                          {fmtDate(b.lastTrustpilotCheckedAt)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          {canMutate && (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setImportBrandId(b.id)}
                                className="inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/20"
                              >
                                <Upload className="size-3" />
                                <span>Import</span>
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(busyKey)}
                                onClick={() => void checkBrandNow(b.id, b.name)}
                                className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#2a2f42] bg-[#161a29] px-2 text-[11px] font-medium text-slate-200 hover:border-indigo-500/60"
                              >
                                <RefreshCw
                                  className={`size-3 ${busyKey === `tp-${b.id}` ? "animate-spin" : ""}`}
                                />
                                <span>Check</span>
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Right: Live Cross-Brand Added / Removed Diff Feed */}
          <div className="rounded-2xl border border-[#1f2433] bg-[#121624] p-4 xl:col-span-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1f2433] pb-3">
              <h2 className="text-[14px] font-semibold text-white">
                All-Brand Added &amp; Removed Feed
              </h2>
              <div className="flex items-center gap-1">
                {(
                  [
                    ["all", "All"],
                    ["added", "+ Added"],
                    ["removed", "− Removed"],
                    ["low_star", "1–2★"],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setEventFilter(k)}
                    className={`rounded-lg px-2 py-1 text-[11px] font-medium ${
                      eventFilter === k
                        ? "bg-indigo-600 text-white"
                        : "text-slate-400 hover:bg-[#1a1f2e] hover:text-white"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-3 max-h-[560px] space-y-2.5 overflow-y-auto pr-1">
              {filteredEvents.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#2a2f42] p-8 text-center text-[12.5px] text-slate-400">
                  No review additions or removals yet. Click <strong>Import</strong> on any brand to
                  upload a CSV/HTML snapshot or connect your Trustpilot API key.
                </div>
              ) : (
                filteredEvents.map((ev) => {
                  const isRemoved = ev.eventType === "removed";
                  return (
                    <div
                      key={`${ev.brandId}-${ev.id}`}
                      className={`rounded-xl border p-3 ${
                        isRemoved
                          ? "border-rose-500/35 bg-rose-500/8"
                          : "border-emerald-500/35 bg-emerald-500/8"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                              isRemoved
                                ? "bg-rose-500/25 text-rose-200"
                                : "bg-emerald-500/25 text-emerald-200"
                            }`}
                          >
                            {isRemoved ? "− Removed" : "+ Added"}
                          </span>
                          <Link
                            href={`/brands?brandId=${ev.brandId}`}
                            className="text-[12px] font-bold text-indigo-200 hover:underline"
                          >
                            {ev.brandName}
                          </Link>
                          {renderStars(ev.rating)}
                        </div>
                        <span className="text-[10.5px] text-slate-400">
                          {fmtShortDate(ev.detectedAt)}
                        </span>
                      </div>
                      <div className="mt-1 text-[12.5px] font-semibold text-white">
                        {ev.authorName} {ev.title ? `— ${ev.title}` : ""}
                      </div>
                      {ev.bodySnippet && (
                        <p className="mt-0.5 line-clamp-2 text-[11.5px] text-slate-300">
                          {ev.bodySnippet}
                        </p>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
