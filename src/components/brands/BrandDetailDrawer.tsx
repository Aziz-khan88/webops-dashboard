"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Globe,
  Plus,
  RefreshCw,
  Settings2,
  Share2,
  Star,
  Trash2,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import {
  activityBadge,
  fmtDate,
  fmtShortDate,
  PLATFORM_LABEL,
  type BrandDetailPayload,
} from "./types";

interface BrandDetailDrawerProps {
  detail: BrandDetailPayload | null;
  loading: boolean;
  canMutate: boolean;
  busyKey: string;
  onClose: () => void;
  onRunTrustpilot: (brandId: number) => Promise<void>;
  onRunSocialScrape: (brandId: number) => Promise<void>;
  onSaveConfig: (
    brandId: number,
    payload: {
      trustpilotDomain: string;
      trustpilotBusinessUnitId: string;
      trustpilotEnabled: boolean;
      socialScrapeEnabled: boolean;
    }
  ) => Promise<void>;
  onImportSnapshot: (
    brandId: number,
    payload: { file?: File | null; textContent?: string; trustScore?: string }
  ) => Promise<boolean>;
  onAddSocialLink: (brandId: number, url: string) => Promise<boolean>;
  onDeleteSocialLink: (brandId: number, linkId: number) => Promise<void>;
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

export function BrandDetailDrawer({
  detail,
  loading,
  canMutate,
  busyKey,
  onClose,
  onRunTrustpilot,
  onRunSocialScrape,
  onSaveConfig,
  onImportSnapshot,
  onAddSocialLink,
  onDeleteSocialLink,
}: BrandDetailDrawerProps) {
  const [activeTab, setActiveTab] = useState<"overview" | "social" | "trustpilot">("overview");
  const [tpSubTab, setTpSubTab] = useState<"events" | "active" | "removed" | "runs">("events");
  const [showSettings, setShowSettings] = useState(false);
  const [showImport, setShowImport] = useState(false);

  const [tpDomain, setTpDomain] = useState("");
  const [tpBuId, setTpBuId] = useState("");
  const [tpEnabled, setTpEnabled] = useState(true);
  const [socialEnabled, setSocialEnabled] = useState(true);

  const [newSocialUrl, setNewSocialUrl] = useState("");
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importText, setImportText] = useState("");
  const [importScore, setImportScore] = useState("");

  // Sync form inputs cleanly when opening Settings drawer
  const openSettingsPanel = () => {
    if (detail) {
      setTpDomain(detail.brand.trustpilotDomain || detail.brand.resolvedTrustpilotDomain || "");
      setTpBuId(detail.brand.trustpilotBusinessUnitId || "");
      setTpEnabled(detail.brand.trustpilotEnabled);
      setSocialEnabled(detail.brand.socialScrapeEnabled);
    }
    setShowSettings((prev) => !prev);
  };

  const activeReviews = useMemo(
    () => (detail?.trustpilotReviews ?? []).filter((r) => r.status === "active"),
    [detail]
  );
  const removedReviews = useMemo(
    () => (detail?.trustpilotReviews ?? []).filter((r) => r.status === "removed"),
    [detail]
  );

  if (!detail && !loading) return null;

  const brand = detail?.brand;
  const latestRun = detail?.trustpilotRuns[0] ?? null;
  const brokenLinks = (detail?.socialLinks ?? []).filter((l) => l.linkStatus === "broken");
  const staleLinks = (detail?.socialLinks ?? []).filter((l) => l.activityStatus === "stale");

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-4xl flex-col border-l border-[#232838] bg-[#0e121e] shadow-2xl">
        {/* Sticky Drawer Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1f2433] bg-[#121624] px-6 py-4">
          <div className="min-w-0 flex-1">
            {loading || !brand ? (
              <div className="h-6 w-48 animate-pulse rounded bg-[#1f2433]" />
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="truncate text-xl font-bold text-white">{brand.name}</h2>
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[10.5px] font-semibold uppercase ${
                      brand.recordType === "in_house"
                        ? "border-indigo-500/35 bg-indigo-500/10 text-indigo-300"
                        : "border-[#2a2f42] bg-[#1a1f2e] text-slate-300"
                    }`}
                  >
                    {brand.recordType === "in_house" ? "In-House Brand" : "Client Brand"}
                  </span>
                  {brand.resolvedTrustpilotUrl && (
                    <a
                      href={brand.resolvedTrustpilotUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/20"
                    >
                      <Star className="size-3 fill-emerald-400 text-emerald-400" />
                      <span>Trustpilot</span>
                      <ExternalLink className="size-3" />
                    </a>
                  )}
                </div>

                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12px] text-slate-400">
                  <Globe className="size-3.5 text-slate-500" />
                  {detail.websites.length > 0 ? (
                    detail.websites.map((w) => (
                      <Link
                        key={w.id}
                        href={`/websites/${w.id}`}
                        className="rounded-md bg-[#1a1f2e] px-2 py-0.5 text-slate-200 hover:text-indigo-300"
                      >
                        {w.canonicalDomain}
                      </Link>
                    ))
                  ) : (
                    <span>No website linked</span>
                  )}
                </div>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            {canMutate && brand && (
              <>
                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={() => void onRunSocialScrape(brand.id)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#2a2f42] bg-[#161a29] px-3 text-[12px] font-medium text-slate-200 hover:border-indigo-500/60 hover:text-white disabled:opacity-50"
                >
                  <Share2
                    className={`size-3.5 text-indigo-400 ${
                      busyKey === `social-${brand.id}` ? "animate-spin" : ""
                    }`}
                  />
                  <span>Scrape Socials</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={() => void onRunTrustpilot(brand.id)}
                  className="btn-primary-violet inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-[12px] font-medium disabled:opacity-50"
                >
                  <RefreshCw
                    className={`size-3.5 ${busyKey === `tp-${brand.id}` ? "animate-spin" : ""}`}
                  />
                  <span>Check Trustpilot</span>
                </button>
                <button
                  type="button"
                  onClick={openSettingsPanel}
                  title="Brand Monitor Settings"
                  className={`flex size-9 items-center justify-center rounded-xl border transition ${
                    showSettings
                      ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-200"
                      : "border-[#2a2f42] bg-[#161a29] text-slate-300 hover:text-white"
                  }`}
                >
                  <Settings2 className="size-4" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex size-9 items-center justify-center rounded-xl border border-[#2a2f42] bg-[#161a29] text-slate-400 hover:text-white"
              aria-label="Close panel"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs Bar */}
        {brand && (
          <div className="flex items-center gap-2 border-b border-[#1f2433] bg-[#111523] px-6 py-2.5">
            {(
              [
                ["overview", "Executive Summary"],
                ["social", `Social Media (${detail.socialLinks.length})`],
                [
                  "trustpilot",
                  `Trustpilot Reviews & Diffs (${detail.trustpilotEvents.length} changes)`,
                ],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium transition ${
                  activeTab === key
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "text-slate-400 hover:bg-[#1a1f2e] hover:text-white"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {/* Scrollable Content */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {loading || !brand || !detail ? (
            <div className="rounded-2xl border border-[#1f2433] bg-[#121624] p-12 text-center text-[13px] text-slate-400">
              Loading brand details...
            </div>
          ) : (
            <>
              {/* Collapsible Brand Config Panel */}
              {showSettings && canMutate && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await onSaveConfig(brand.id, {
                      trustpilotDomain: tpDomain,
                      trustpilotBusinessUnitId: tpBuId,
                      trustpilotEnabled: tpEnabled,
                      socialScrapeEnabled: socialEnabled,
                    });
                    setShowSettings(false);
                  }}
                  className="space-y-3 rounded-2xl border border-indigo-500/35 bg-[#14192b] p-4"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-[13.5px] font-semibold text-white">
                      Brand Monitoring Configuration
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowSettings(false)}
                      className="text-xs text-slate-400 hover:text-white"
                    >
                      Close
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] font-semibold uppercase text-slate-400">
                        Trustpilot Domain or Review URL
                      </label>
                      <input
                        value={tpDomain}
                        onChange={(e) => setTpDomain(e.target.value)}
                        placeholder="e.g. bookwriting.us"
                        className="mt-1 h-9 w-full rounded-lg border border-[#2a2f42] bg-[#0d111c] px-3 text-[12.5px] text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold uppercase text-slate-400">
                        Business Unit ID (Official API)
                      </label>
                      <input
                        value={tpBuId}
                        onChange={(e) => setTpBuId(e.target.value)}
                        placeholder="Auto-resolved when API key is set"
                        className="mt-1 h-9 w-full rounded-lg border border-[#2a2f42] bg-[#0d111c] px-3 font-mono text-[12px] text-white"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="flex flex-wrap items-center gap-4 text-[12px] text-slate-200">
                      <label className="inline-flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={tpEnabled}
                          onChange={(e) => setTpEnabled(e.target.checked)}
                          className="accent-indigo-500"
                        />
                        <span>Daily Trustpilot Check</span>
                      </label>
                      <label className="inline-flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={socialEnabled}
                          onChange={(e) => setSocialEnabled(e.target.checked)}
                          className="accent-indigo-500"
                        />
                        <span>Daily Social Scrape</span>
                      </label>
                    </div>
                    <button
                      type="submit"
                      disabled={Boolean(busyKey)}
                      className="btn-primary-violet h-9 rounded-lg px-4 text-[12px] font-semibold"
                    >
                      Save Settings
                    </button>
                  </div>
                </form>
              )}

              {/* TAB 1: EXECUTIVE SUMMARY (CLEAN PRESENTATION VIEW) */}
              {activeTab === "overview" && (
                <div className="space-y-5">
                  {/* Top 4 At-a-Glance Metrics */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-xl border border-[#1f2433] bg-[#131827] p-3.5">
                      <div className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">
                        Social Channels
                      </div>
                      <div className="mt-1.5 text-2xl font-bold text-white">
                        {detail.socialLinks.length}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        {brokenLinks.length > 0 ? (
                          <span className="text-rose-300">{brokenLinks.length} broken link</span>
                        ) : (
                          <span className="text-emerald-300">All links reachable</span>
                        )}
                      </div>
                    </div>

                    <div className="rounded-xl border border-[#1f2433] bg-[#131827] p-3.5">
                      <div className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">
                        Trustpilot Rating
                      </div>
                      <div className="mt-1.5 flex items-center gap-1.5 text-2xl font-bold text-white">
                        <Star className="size-5 fill-emerald-400 text-emerald-400" />
                        <span>{latestRun?.trustScore || "—"}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        {latestRun?.scrapeStatus === "blocked" ? (
                          <span className="text-amber-300">Needs API key or Import</span>
                        ) : latestRun ? (
                          `${latestRun.totalReviews ?? activeReviews.length} reviews`
                        ) : (
                          "Not checked yet"
                        )}
                      </div>
                    </div>

                    <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3.5">
                      <div className="text-[10.5px] font-semibold uppercase tracking-wide text-emerald-300/80">
                        New Added (Last Run)
                      </div>
                      <div className="mt-1.5 text-2xl font-bold text-emerald-300">
                        +{latestRun?.addedCount ?? 0}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        {activeReviews.length} active tracked
                      </div>
                    </div>

                    <div className="rounded-xl border border-rose-500/25 bg-rose-500/5 p-3.5">
                      <div className="text-[10.5px] font-semibold uppercase tracking-wide text-rose-300/80">
                        Old Removed (Last Run)
                      </div>
                      <div className="mt-1.5 text-2xl font-bold text-rose-300">
                        -{latestRun?.removedCount ?? 0}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        {removedReviews.length} removed total
                      </div>
                    </div>
                  </div>

                  {/* Action Needed Callout (Broken Socials / Stale Profiles / Trustpilot Setup) */}
                  {(brokenLinks.length > 0 ||
                    staleLinks.length > 0 ||
                    latestRun?.scrapeStatus === "blocked") && (
                    <div className="space-y-2 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4">
                      <div className="flex items-center gap-2 text-[13px] font-semibold text-amber-200">
                        <AlertTriangle className="size-4 shrink-0" />
                        <span>Attention Needed</span>
                      </div>
                      <ul className="space-y-1.5 text-[12.5px] text-slate-300">
                        {brokenLinks.map((b) => (
                          <li key={b.id} className="flex items-center justify-between gap-2">
                            <span>
                              <strong className="text-rose-300">Broken {PLATFORM_LABEL[b.platform]}:</strong>{" "}
                              {b.url} ({b.activitySummary})
                            </span>
                          </li>
                        ))}
                        {staleLinks.map((s) => (
                          <li key={s.id}>
                            <strong className="text-amber-300">Stale {PLATFORM_LABEL[s.platform]}:</strong>{" "}
                            {s.handle} — {s.activitySummary}
                          </li>
                        ))}
                        {latestRun?.scrapeStatus === "blocked" && (
                          <li className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <span>
                              <strong className="text-amber-300">Trustpilot HTTP 403 Gate:</strong>{" "}
                              Set Official Trustpilot API Key in Settings, or upload a saved HTML/CSV snapshot.
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveTab("trustpilot");
                                setShowImport(true);
                              }}
                              className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11.5px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                            >
                              Import Snapshot Now →
                            </button>
                          </li>
                        )}
                      </ul>
                    </div>
                  )}

                  {/* Clean Social Presence Grid */}
                  <div className="rounded-2xl border border-[#1f2433] bg-[#121624] p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <h3 className="text-[14px] font-semibold text-white">
                        Social Presence ({detail.socialLinks.length})
                      </h3>
                      <button
                        type="button"
                        onClick={() => setActiveTab("social")}
                        className="text-[12px] font-medium text-indigo-300 hover:underline"
                      >
                        Manage Social Links →
                      </button>
                    </div>
                    {detail.socialLinks.length === 0 ? (
                      <p className="text-[12.5px] text-slate-400">
                        No social links scraped yet. Click <strong>Scrape Socials</strong> above.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        {detail.socialLinks.map((l) => {
                          const badge = activityBadge(l.activityStatus);
                          return (
                            <a
                              key={l.id}
                              href={l.url}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center justify-between gap-3 rounded-xl border border-[#1f2433] bg-[#0e121e] px-3.5 py-2.5 transition hover:border-indigo-500/50"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="text-[12px] font-bold text-indigo-300">
                                    {PLATFORM_LABEL[l.platform] ?? l.platform}
                                  </span>
                                  <span className="truncate text-[12.5px] font-medium text-white">
                                    {l.handle || l.url}
                                  </span>
                                </div>
                                <div className="mt-0.5 truncate text-[11px] text-slate-400">
                                  {l.followerHint || l.activitySummary || `HTTP ${l.httpStatus ?? "—"}`}
                                </div>
                              </div>
                              <span
                                className={`shrink-0 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${badge.cls}`}
                              >
                                {badge.label}
                              </span>
                            </a>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Latest Trustpilot Changes Preview */}
                  <div className="rounded-2xl border border-[#1f2433] bg-[#121624] p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <h3 className="text-[14px] font-semibold text-white">
                        Recent Trustpilot Review Changes
                      </h3>
                      <button
                        type="button"
                        onClick={() => setActiveTab("trustpilot")}
                        className="text-[12px] font-medium text-indigo-300 hover:underline"
                      >
                        Open Full Diff Log →
                      </button>
                    </div>
                    {detail.trustpilotEvents.length === 0 ? (
                      <p className="text-[12.5px] text-slate-400">
                        No review additions or removals recorded yet.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {detail.trustpilotEvents.slice(0, 4).map((ev) => (
                          <div
                            key={ev.id}
                            className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-[12px] ${
                              ev.eventType === "removed"
                                ? "border-rose-500/30 bg-rose-500/8"
                                : "border-emerald-500/30 bg-emerald-500/8"
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span
                                className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                                  ev.eventType === "removed"
                                    ? "bg-rose-500/25 text-rose-200"
                                    : "bg-emerald-500/25 text-emerald-200"
                                }`}
                              >
                                {ev.eventType === "removed" ? "− Removed" : "+ Added"}
                              </span>
                              {renderStars(ev.rating)}
                              <span className="truncate font-medium text-white">
                                {ev.authorName}: {ev.title || ev.bodySnippet}
                              </span>
                            </div>
                            <span className="shrink-0 text-[11px] text-slate-400">
                              {fmtShortDate(ev.detectedAt)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 2: SOCIAL MEDIA LINKS & ACTIVITY */}
              {activeTab === "social" && (
                <div className="space-y-4">
                  {canMutate && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!newSocialUrl.trim()) return;
                        const ok = await onAddSocialLink(brand.id, newSocialUrl.trim());
                        if (ok) setNewSocialUrl("");
                      }}
                      className="flex flex-wrap items-center gap-2 rounded-xl border border-[#1f2433] bg-[#121624] p-3"
                    >
                      <input
                        value={newSocialUrl}
                        onChange={(e) => setNewSocialUrl(e.target.value)}
                        placeholder="Add social link manually (e.g. https://instagram.com/brand)"
                        className="h-9 min-w-[220px] flex-1 rounded-lg border border-[#2a2f42] bg-[#0d111c] px-3 text-[12.5px] text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={Boolean(busyKey) || !newSocialUrl.trim()}
                        className="btn-primary-violet inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-[12px] font-medium disabled:opacity-50"
                      >
                        <Plus className="size-3.5" />
                        <span>Add &amp; Verify</span>
                      </button>
                    </form>
                  )}

                  {detail.socialLinks.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[#2a2f42] p-8 text-center text-[13px] text-slate-400">
                      No social links found yet. Click <strong>Scrape Socials</strong> above or add
                      a profile URL manually.
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-xl border border-[#1f2433] bg-[#121624]">
                      <table className="w-full text-left text-[12.5px]">
                        <thead className="border-b border-[#1f2433] bg-[#0d111c] text-[10.5px] uppercase tracking-wider text-slate-400">
                          <tr>
                            <th className="px-4 py-3">Platform &amp; Handle</th>
                            <th className="px-4 py-3">Status</th>
                            <th className="px-4 py-3">Activity &amp; Followers</th>
                            <th className="px-4 py-3">Checked</th>
                            {canMutate && <th className="px-3 py-3 text-right">Action</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1f2433]">
                          {detail.socialLinks.map((link) => {
                            const badge = activityBadge(link.activityStatus);
                            return (
                              <tr key={link.id} className="hover:bg-[#161b2c]">
                                <td className="px-4 py-3">
                                  <div className="flex items-center gap-2">
                                    {link.linkStatus === "broken" ? (
                                      <XCircle className="size-4 shrink-0 text-rose-400" />
                                    ) : (
                                      <CheckCircle2 className="size-4 shrink-0 text-emerald-400" />
                                    )}
                                    <span className="font-semibold text-white">
                                      {PLATFORM_LABEL[link.platform] ?? link.platform}
                                    </span>
                                    <span className="rounded bg-[#1a1f2e] px-1.5 py-0.5 text-[10px] uppercase text-slate-400">
                                      {link.source}
                                    </span>
                                  </div>
                                  <a
                                    href={link.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="mt-1 inline-flex items-center gap-1 text-[11.5px] text-indigo-300 hover:underline"
                                  >
                                    <span>{link.handle || link.url}</span>
                                    <ExternalLink className="size-3" />
                                  </a>
                                </td>
                                <td className="whitespace-nowrap px-4 py-3">
                                  <span
                                    className={`inline-block rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${badge.cls}`}
                                  >
                                    {badge.label}
                                  </span>
                                  <div className="mt-1 text-[11px] text-slate-500">
                                    HTTP {link.httpStatus ?? "—"}
                                  </div>
                                </td>
                                <td className="max-w-[300px] px-4 py-3">
                                  {link.followerHint && (
                                    <div className="text-[12px] font-semibold text-emerald-300">
                                      {link.followerHint}
                                    </div>
                                  )}
                                  <div className="text-[11.5px] text-slate-300">
                                    {link.activitySummary || "Pending check"}
                                  </div>
                                  {link.lastActivityAt && (
                                    <div className="mt-0.5 text-[11px] text-slate-400">
                                      Last post: {fmtShortDate(link.lastActivityAt)}
                                    </div>
                                  )}
                                </td>
                                <td className="whitespace-nowrap px-4 py-3 text-[11.5px] text-slate-400">
                                  {fmtDate(link.lastCheckedAt)}
                                </td>
                                {canMutate && (
                                  <td className="px-3 py-3 text-right">
                                    <button
                                      type="button"
                                      onClick={() => void onDeleteSocialLink(brand.id, link.id)}
                                      title="Remove social link"
                                      className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/10 hover:text-rose-300"
                                    >
                                      <Trash2 className="size-3.5" />
                                    </button>
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: TRUSTPILOT REVIEWS & DAILY DIFFS */}
              {activeTab === "trustpilot" && (
                <div className="space-y-4">
                  {/* Action Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          ["events", `Added / Removed (${detail.trustpilotEvents.length})`],
                          ["active", `Active (${activeReviews.length})`],
                          ["removed", `Removed (${removedReviews.length})`],
                          ["runs", `Daily Runs (${detail.trustpilotRuns.length})`],
                        ] as const
                      ).map(([k, label]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setTpSubTab(k)}
                          className={`rounded-lg px-3 py-1.5 text-[12px] font-medium transition ${
                            tpSubTab === k
                              ? "bg-[#222840] text-white"
                              : "text-slate-400 hover:bg-[#161a29] hover:text-white"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {canMutate && (
                      <button
                        type="button"
                        onClick={() => setShowImport((v) => !v)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 text-[12px] font-medium text-emerald-200 hover:bg-emerald-500/20"
                      >
                        <Upload className="size-3.5" />
                        <span>Import CSV / JSON / HTML</span>
                      </button>
                    )}
                  </div>

                  {/* Collapsible Import Panel */}
                  {showImport && canMutate && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const ok = await onImportSnapshot(brand.id, {
                          file: importFile,
                          textContent: importText,
                          trustScore: importScore,
                        });
                        if (ok) {
                          setImportFile(null);
                          setImportText("");
                          setImportScore("");
                          setShowImport(false);
                        }
                      }}
                      className="space-y-3 rounded-2xl border border-emerald-500/35 bg-[#111924] p-4"
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <h4 className="text-[13px] font-semibold text-white">
                            Import Trustpilot Snapshot (Instant Diff)
                          </h4>
                          <p className="text-[11.5px] text-slate-400">
                            Upload a saved Trustpilot `.html` page, Trustpilot Business `.csv`/`.xlsx`, or paste JSON reviews.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowImport(false)}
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
                          className="rounded-lg border border-[#2a2f42] bg-[#0d111c] px-3 py-1.5 text-[12px] text-slate-200 file:mr-3 file:rounded file:border-0 file:bg-indigo-600 file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-white"
                        />
                        <input
                          value={importScore}
                          onChange={(e) => setImportScore(e.target.value)}
                          placeholder="Score (e.g. 4.6)"
                          className="h-9 rounded-lg border border-[#2a2f42] bg-[#0d111c] px-3 text-[12px] text-white"
                        />
                      </div>
                      <textarea
                        rows={3}
                        value={importText}
                        onChange={(e) => setImportText(e.target.value)}
                        placeholder="Or paste JSON / CSV / HTML directly..."
                        className="w-full rounded-lg border border-[#2a2f42] bg-[#0d111c] p-2.5 font-mono text-[11.5px] text-slate-200 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                      />
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={Boolean(busyKey)}
                          className="btn-primary-violet inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-[12px] font-semibold"
                        >
                          <Upload className="size-3.5" />
                          <span>Run Diff Import</span>
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Sub-tab: Added / Removed Events */}
                  {tpSubTab === "events" && (
                    <div className="space-y-2.5">
                      {detail.trustpilotEvents.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-[#2a2f42] p-8 text-center text-[12.5px] text-slate-400">
                          No added or removed reviews detected yet. Once a baseline snapshot is
                          indexed (via Official API or Import Snapshot), every new addition or
                          removal appears here.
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
                                </span>
                              </div>
                              {ev.title && (
                                <div className="mt-1.5 text-[13px] font-medium text-white">
                                  {ev.title}
                                </div>
                              )}
                              {ev.bodySnippet && (
                                <p className="mt-1 text-[12px] text-slate-300">{ev.bodySnippet}</p>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}

                  {/* Sub-tabs: Active / Removed Reviews */}
                  {(tpSubTab === "active" || tpSubTab === "removed") && (
                    <div className="space-y-2.5">
                      {(tpSubTab === "active" ? activeReviews : removedReviews).length === 0 ? (
                        <div className="rounded-xl border border-dashed border-[#2a2f42] p-8 text-center text-[12.5px] text-slate-400">
                          No {tpSubTab} Trustpilot reviews recorded yet.
                        </div>
                      ) : (
                        (tpSubTab === "active" ? activeReviews : removedReviews).map((rev) => (
                          <div
                            key={rev.id}
                            className={`rounded-xl border p-3.5 ${
                              rev.status === "removed"
                                ? "border-rose-500/30 bg-rose-500/5"
                                : "border-[#1f2433] bg-[#121624]"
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
                              <span className="text-[11px] text-slate-400">
                                Posted {fmtShortDate(rev.publishedAt)} · First seen{" "}
                                {fmtShortDate(rev.firstSeenAt)}
                              </span>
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
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {/* Sub-tab: Daily Runs */}
                  {tpSubTab === "runs" && (
                    <div className="overflow-x-auto rounded-xl border border-[#1f2433] bg-[#121624]">
                      <table className="w-full text-left text-[12px]">
                        <thead className="bg-[#0d111c] text-[10.5px] uppercase text-slate-400">
                          <tr>
                            <th className="px-3.5 py-2.5">Checked At</th>
                            <th className="px-3.5 py-2.5">Status</th>
                            <th className="px-3.5 py-2.5">Score</th>
                            <th className="px-3.5 py-2.5">Reviews</th>
                            <th className="px-3.5 py-2.5">Diff</th>
                            <th className="px-3.5 py-2.5">Notes</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1f2433]">
                          {detail.trustpilotRuns.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="px-3.5 py-6 text-center text-slate-400">
                                No Trustpilot runs recorded yet.
                              </td>
                            </tr>
                          ) : (
                            detail.trustpilotRuns.map((run) => (
                              <tr key={run.id} className="hover:bg-[#161b2c]">
                                <td className="whitespace-nowrap px-3.5 py-2.5 text-slate-200">
                                  {fmtDate(run.checkedAt)}
                                </td>
                                <td className="px-3.5 py-2.5">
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
                                <td className="px-3.5 py-2.5 font-semibold text-white">
                                  {run.trustScore ? `${run.trustScore} ★` : "—"}
                                </td>
                                <td className="px-3.5 py-2.5 text-slate-300">
                                  {run.scrapedReviewCount} / {run.totalReviews ?? "—"}
                                </td>
                                <td className="whitespace-nowrap px-3.5 py-2.5">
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
                                <td className="max-w-[260px] truncate px-3.5 py-2.5 text-slate-400">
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
            </>
          )}
        </div>
      </div>
    </div>
  );
}
