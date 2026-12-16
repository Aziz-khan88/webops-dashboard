"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  RefreshCw,
  Search,
  ShieldAlert,
} from "lucide-react";
import { AppShell } from "@/components/shell/AppShell";
import { StatusBadge } from "@/components/shell/StatusBadge";
import {
  CheckLatencySparkline,
  ErrorCategoriesChart,
  FleetHealthDonut,
  type ErrorFilterKey,
  type StatusFilterKey,
} from "@/components/charts/OpsCharts";

interface MonitoringData {
  lastWorkerTick?: string | null;
  lifecycleCounts?: {
    active: number;
    clientLeft: number;
    paused: number;
    archived: number;
    likelyLeft: number;
  };
  recentAlerts?: Array<{
    id: number;
    websiteId: number | null;
    category: string;
    severity: string;
    title: string;
    body: string;
    actionUrl: string;
    isRead: boolean;
    createdAt: string;
  }>;
  sites: Array<{
    id: number;
    canonicalDomain: string;
    healthStatus: string;
    lifecycleStatus?: string;
    hostMatchStatus: string;
    monitoringEnabled?: boolean;
    nearestExpiryDays: number | null;
    domainExpiryDate: string | null;
    sslExpiryDate: string | null;
    hostingExpiryDate: string | null;
    billingDataAvailable: boolean;
    fieldProvenance?: Record<string, { source: string }>;
    latestCheck?: {
      checkedAt: string;
      statusCode: number | null;
      responseTimeMs: number | null;
      outcome: string;
    } | null;
    latestPerf?: {
      performanceScore: number | null;
      ttfbMs: number | null;
    } | null;
    statusSummary: {
      state: "up" | "degraded" | "down" | "pending";
      label: string;
      detail: string;
    };
    renewalOwner: { name: string } | null;
  }>;
  incidents: Array<{
    id: number;
    websiteId: number;
    status: "open" | "resolved";
    title: string;
    observedFailure: string;
    rootCause: string;
    startedAt: string;
    confirmedAt: string;
    resolvedAt: string | null;
    website: { canonicalDomain: string } | null;
  }>;
  performanceRuns: Array<{
    id: number;
    websiteId: number;
    checkedAt: string;
    measurementSource: string;
    performanceScore: number | null;
    ttfbMs: number | null;
    lcpMs: number | null;
    website: { canonicalDomain: string } | null;
  }>;
  recentChecks: Array<{
    id: number;
    websiteId: number;
    checkedAt: string;
    statusCode: number | null;
    responseTimeMs: number | null;
    outcome: string;
    website: { canonicalDomain: string } | null;
  }>;
}

export default function MonitoringPage() {
  const [data, setData] = useState<MonitoringData | null>(null);
  const [scanning, setScanning] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilterKey>("all");
  const [errorFilter, setErrorFilter] = useState<ErrorFilterKey>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [page, setPage] = useState(1);

  const loadMonitoring = useCallback(async () => {
    const r = await fetch("/api/monitoring", { cache: "no-store" });
    if (r.ok) {
      setData(await r.json());
    }
  }, []);

  useEffect(() => {
    fetch("/api/monitoring", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setData(d))
      .catch(() => {});

    const timer = setInterval(() => {
      fetch("/api/monitoring", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d) setData(d);
        })
        .catch(() => {});
    }, 15000);
    return () => clearInterval(timer);
  }, []);

  async function scanBatchNow() {
    setScanning(true);
    try {
      await fetch("/api/monitoring", { method: "POST" });
      await loadMonitoring();
    } finally {
      setScanning(false);
    }
  }

  async function recheckAlertSite(websiteId: number) {
    setScanning(true);
    try {
      await fetch(`/api/websites/${websiteId}/probe`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ runPerformance: true }),
      });
      await loadMonitoring();
    } finally {
      setScanning(false);
    }
  }

  async function markAlertsRead() {
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ markAllRead: true }),
    });
    await loadMonitoring();
  }

  const activeMonitoringSites = useMemo(
    () =>
      (data?.sites ?? []).filter((s) =>
        showInactive
          ? true
          : (s.lifecycleStatus ?? "active") === "active"
      ),
    [data, showInactive]
  );

  const openCount = data?.incidents.filter((i) => i.status === "open").length ?? 0;

  const analytics = useMemo(() => {
    const sites = activeMonitoringSites;
    const up = sites.filter((s) => s.statusSummary?.state === "up").length;
    const degraded = sites.filter((s) => s.statusSummary?.state === "degraded").length;
    const down = sites.filter((s) => s.statusSummary?.state === "down").length;
    const pending = sites.filter((s) => s.statusSummary?.state === "pending").length;
    const checked = up + degraded + down;
    return {
      statusBreakdown: {
        up,
        degraded,
        down,
        pending,
        uptimePercent: checked > 0 ? Math.round((up / checked) * 100) : 0,
        monitoredCount: sites.filter((s) => s.monitoringEnabled).length,
      },
      errorBreakdown: {
        dns_error: sites.filter((s) => s.latestCheck?.outcome === "dns_error").length,
        ssl_issue: sites.filter(
          (s) =>
            s.latestCheck?.outcome === "tls_error" ||
            (s.nearestExpiryDays !== null && s.nearestExpiryDays <= 30)
        ).length,
        http_error: sites.filter(
          (s) => s.healthStatus !== "healthy" && s.latestCheck?.outcome === "http_error"
        ).length,
        timeout: sites.filter((s) => s.latestCheck?.outcome === "timeout").length,
        access_flag: sites.filter(
          (s) =>
            (s.fieldProvenance?.hostingStatus?.source ?? "").includes("Support issue") ||
            s.hostMatchStatus === "client_invite_required"
        ).length,
      },
    };
  }, [activeMonitoringSites]);

  const filteredSites = useMemo(() => {
    const sites = activeMonitoringSites;
    return sites.filter((s) => {
      if (statusFilter !== "all" && s.statusSummary?.state !== statusFilter) return false;
      if (errorFilter !== "all") {
        if (errorFilter === "dns_error" && s.latestCheck?.outcome !== "dns_error") return false;
        if (
          errorFilter === "ssl_issue" &&
          s.latestCheck?.outcome !== "tls_error" &&
          (s.nearestExpiryDays === null || s.nearestExpiryDays > 30)
        ) {
          return false;
        }
        if (
          errorFilter === "http_error" &&
          !(s.healthStatus !== "healthy" && s.latestCheck?.outcome === "http_error")
        ) {
          return false;
        }
        if (errorFilter === "timeout" && s.latestCheck?.outcome !== "timeout") {
          return false;
        }
        if (
          errorFilter === "access_flag" &&
          !(
            (s.fieldProvenance?.hostingStatus?.source ?? "").includes("Support issue") ||
            s.hostMatchStatus === "client_invite_required"
          )
        ) {
          return false;
        }
      }
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hay = `${s.canonicalDomain} ${s.statusSummary?.label ?? ""} ${s.statusSummary?.detail ?? ""} ${s.renewalOwner?.name ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
    return true;
    });
  }, [activeMonitoringSites, statusFilter, errorFilter, searchQuery]);

  const PAGE_SIZE = 50;
  const totalPages = Math.max(1, Math.ceil(filteredSites.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedSites = useMemo(
    () => filteredSites.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredSites, safePage]
  );

  return (
    <AppShell
      breadcrumbRoot="Reliability"
      breadcrumbPage="Monitoring"
      counts={{ openIncidents: openCount }}
    >
      <div className="flex flex-wrap items-center justify-between gap-4 px-[14px] py-[16px] lg:px-[22px]">
        <div>
          <h1 className="text-[22px] font-bold tracking-[-0.4px] text-white">
            Monitoring, Incidents &amp; Renewals
          </h1>
          <p className="mt-0.5 text-[13px] text-[#8a8a99]">
            Live fleet health, error diagnostics, pure-TTFB performance runs, and independent
            30/14/7d domain &amp; SSL expiry tracking.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {data?.lifecycleCounts && (
            <button
              type="button"
              onClick={() => {
                setShowInactive((v) => !v);
                setPage(1);
              }}
              className={`rounded-xl border px-3 py-2 text-xs font-medium transition ${
                showInactive
                  ? "border-indigo-500/50 bg-indigo-500/15 text-indigo-200"
                  : "border-[#2a2a33] bg-[#161822] text-slate-300 hover:text-white"
              }`}
            >
              {showInactive
                ? "Showing All Lifecycles"
                : `Active Only (${data.lifecycleCounts.clientLeft + data.lifecycleCounts.archived} left/archived hidden)`}
            </button>
          )}
          <button
            type="button"
            disabled={scanning}
            onClick={scanBatchNow}
            className="btn-primary-violet inline-flex h-[36px] items-center gap-2 rounded-xl px-4 text-[13px] font-semibold disabled:opacity-60"
          >
            <RefreshCw className={`size-4 ${scanning ? "animate-spin" : ""}`} />
            <span>{scanning ? "Scanning 20 sites..." : "Scan Next 20 Sites Live"}</span>
          </button>
        </div>
      </div>

      <div className="bevel-h" />

      {!data ? (
        <div className="p-8 text-[13px] text-[#8a8a99]">Loading monitoring telemetry...</div>
      ) : (
        <div className="space-y-5 px-[14px] py-[16px] lg:px-[22px]">
          {/* 4-Card Interactive KPI Summary Strip */}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            <button
              type="button"
              onClick={() => {
                setStatusFilter(statusFilter === "up" ? "all" : "up");
                setErrorFilter("all");
                setPage(1);
              }}
              className={`rounded-2xl p-4 text-left transition ${
                statusFilter === "up"
                  ? "border-2 border-emerald-500/70 bg-[#16211e]"
                  : "border border-[#2a2a33] bg-[#161822] hover:bg-[#1b1f2e]"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a99]">
                  Online (UP)
                </span>
                <span className="rounded-lg bg-emerald-500/10 p-2 text-emerald-400">
                  <CheckCircle2 className="size-4" />
                </span>
              </div>
              <div className="mt-2.5 flex items-baseline gap-2.5">
                <span className="text-3xl font-bold text-emerald-400">
                  {analytics.statusBreakdown.up}
                </span>
                <span className="text-xs font-medium text-[#8a8a99]">
                  {analytics.statusBreakdown.uptimePercent}% online
                </span>
              </div>
              <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#242736]">
                <div
                  className="h-full rounded-full bg-emerald-500"
                  style={{ width: `${analytics.statusBreakdown.uptimePercent}%` }}
                />
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setStatusFilter(statusFilter === "down" ? "all" : "down");
                setErrorFilter("all");
                setPage(1);
              }}
              className={`rounded-2xl p-4 text-left transition ${
                statusFilter === "down"
                  ? "border-2 border-rose-500/70 bg-[#22161b]"
                  : "border border-[#2a2a33] bg-[#161822] hover:bg-[#1b1f2e]"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a99]">
                  Down / Failing
                </span>
                <span className="rounded-lg bg-rose-500/10 p-2 text-rose-400">
                  <AlertTriangle className="size-4" />
                </span>
              </div>
              <div className="mt-2.5 flex items-baseline gap-2.5">
                <span className="text-3xl font-bold text-rose-400">
                  {analytics.statusBreakdown.down}
                </span>
                <span className="rounded-full bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-300">
                  + {analytics.statusBreakdown.degraded} Warn
                </span>
              </div>
              <p className="mt-2 text-xs text-[#6f7285]">Click to isolate down hosts</p>
            </button>

            <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a99]">
                  Open Incidents
                </span>
                <span className="rounded-lg bg-rose-500/10 p-2 text-rose-400">
                  <ShieldAlert className="size-4" />
                </span>
              </div>
              <div className="mt-2.5 flex items-baseline gap-2.5">
                <span className="text-3xl font-bold text-white">{openCount}</span>
                <span className="rounded-full bg-[#242736] px-2 py-0.5 text-[11px] font-medium text-[#dadada]">
                  Confirmed
                </span>
              </div>
              <p className="mt-2 text-xs text-[#6f7285]">Confirmed after 2 failed probes</p>
            </div>

            <button
              type="button"
              onClick={() => {
                setErrorFilter(errorFilter === "ssl_issue" ? "all" : "ssl_issue");
                setStatusFilter("all");
                setPage(1);
              }}
              className={`rounded-2xl p-4 text-left transition ${
                errorFilter === "ssl_issue"
                  ? "border-2 border-amber-500/70 bg-[#231f16]"
                  : "border border-[#2a2a33] bg-[#161822] hover:bg-[#1b1f2e]"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a99]">
                  SSL / Renewals &le;30d
                </span>
                <span className="rounded-lg bg-amber-500/10 p-2 text-amber-400">
                  <CalendarClock className="size-4" />
                </span>
              </div>
              <div className="mt-2.5 flex items-baseline gap-2.5">
                <span className="text-3xl font-bold text-amber-400">
                  {analytics.errorBreakdown.ssl_issue}
                </span>
                <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                  Action Needed
                </span>
              </div>
              <p className="mt-2 text-xs text-[#6f7285]">Invalid TLS or expiring cert</p>
            </button>
          </div>

          {/* Visual Fleet Analytics & Probe Timeline */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <FleetHealthDonut
              data={analytics.statusBreakdown}
              activeFilter={statusFilter}
              onSelectFilter={(f) => {
                setStatusFilter(f);
                setPage(1);
              }}
            />
            <div className="flex flex-col justify-between rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
              <div className="mb-2">
                <h3 className="text-[14px] font-semibold text-[#ededed]">
                  Recent Live Probe Latency
                </h3>
                <p className="text-[11px] text-[#8a8a99]">
                  Last {Math.min(32, data.recentChecks.length)} probes (green = fast, indigo = good,
                  crimson = down/error)
                </p>
              </div>
              <CheckLatencySparkline
                checks={data.recentChecks.map((c) => ({
                  checkedAt: c.checkedAt,
                  outcome: c.outcome,
                  responseTimeMs: c.responseTimeMs,
                  statusCode: c.statusCode,
                  label: c.website?.canonicalDomain,
                }))}
              />
              <div className="mt-2 flex items-center justify-between text-[11px] text-[#8a8a99]">
                <span>Auto-refreshing every 15s</span>
                <span>{data.recentChecks.length} latest probe records</span>
              </div>
            </div>
            <ErrorCategoriesChart
              data={analytics.errorBreakdown}
              activeErrorFilter={errorFilter}
              onSelectErrorFilter={(f) => {
                setErrorFilter(f);
                setPage(1);
              }}
            />
          </div>

          {/* Live UP -> DOWN Alerts & Recoveries */}
          {(data.recentAlerts?.length ?? 0) > 0 && (
            <section className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="size-4 text-rose-400" />
                  <h2 className="text-[15px] font-semibold text-white">
                    Live Status Alerts (UP &rarr; DOWN &amp; Recoveries)
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={markAlertsRead}
                  className="rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2.5 py-1 text-[11px] text-slate-300 hover:text-white"
                >
                  Mark all read
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {(data.recentAlerts ?? []).slice(0, 8).map((alert) => {
                  const isDrop = alert.severity === "critical";
                  return (
                    <div
                      key={alert.id}
                      className={`flex items-start justify-between gap-3 rounded-xl border p-3.5 text-xs ${
                        isDrop
                          ? "border-rose-500/25 bg-[#1b141a]"
                          : "border-emerald-500/25 bg-[#111c19]"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                              isDrop
                                ? "bg-rose-500/20 text-rose-300"
                                : "bg-emerald-500/20 text-emerald-300"
                            }`}
                          >
                            {isDrop ? "UP → DOWN" : "RECOVERED"}
                          </span>
                          <Link
                            href={alert.actionUrl || "/monitoring"}
                            className="truncate font-semibold text-white hover:text-indigo-300"
                          >
                            {alert.title}
                          </Link>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-300">{alert.body}</p>
                        <div className="mt-1 font-mono text-[10px] text-slate-500">
                          {new Date(alert.createdAt).toLocaleString()}
                        </div>
                      </div>
                      {alert.websiteId && (
                        <button
                          type="button"
                          disabled={scanning}
                          onClick={() => recheckAlertSite(alert.websiteId!)}
                          className="shrink-0 rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-indigo-500/50 hover:text-white disabled:opacity-50"
                        >
                          Re-check Now
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Incidents */}
          <section className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert className="size-4 text-rose-400" />
                <h2 className="text-[15px] font-semibold text-white">Incident Timeline</h2>
              </div>
              <span className="text-xs text-[#8a8a99]">{data.incidents.length} latest incidents</span>
            </div>
            {data.incidents.length === 0 ? (
              <div className="rounded-xl border border-[#252836] bg-[#0e1017] p-5 text-[12px] text-[#8a8a99]">
                No incidents recorded.
              </div>
            ) : (
              <div className="space-y-2.5">
                {data.incidents.map((inc) => (
                  <div
                    key={inc.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#252836] bg-[#0e1017] p-3.5 text-[12px]"
                  >
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`/websites/${inc.websiteId}`}
                        className="font-mono font-semibold text-white hover:text-indigo-400"
                      >
                        {inc.title}
                      </Link>
                      <div className="mt-0.5 text-[#8a8a99]">{inc.observedFailure}</div>
                      <div className="mt-1 font-mono text-[11px] text-[#6f7285]">
                        Started: {new Date(inc.startedAt).toLocaleString()} · Confirmed:{" "}
                        {new Date(inc.confirmedAt).toLocaleString()}
                        {inc.resolvedAt
                          ? ` · Resolved: ${new Date(inc.resolvedAt).toLocaleString()}`
                          : ""}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge label={`Root cause: ${inc.rootCause}`} />
                      <StatusBadge
                        label={inc.status}
                        tone={inc.status === "open" ? "crimson" : "emerald"}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Independent Status & Renewal Matrix */}
          <section className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
            <div className="mb-3.5 flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
              <div className="flex items-center gap-2">
                <CalendarClock className="size-4 text-amber-400" />
                <h2 className="text-[15px] font-semibold text-white">
                  Live Site Status, Errors &amp; SSL / Domain Renewals ({filteredSites.length})
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5 rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 py-1.5">
                  <Search className="size-3.5 text-[#8a8a99]" />
                  <input
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Filter domain or error..."
                    className="w-[170px] bg-transparent text-xs text-white placeholder-[#6f7285] outline-none"
                  />
                </div>
                {(
                  [
                    { id: "all", label: "All" },
                    { id: "up", label: "Up" },
                    { id: "degraded", label: "Warn" },
                    { id: "down", label: "Down" },
                  ] as const
                ).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => {
                      setStatusFilter(chip.id);
                      setPage(1);
                    }}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                      statusFilter === chip.id
                        ? "bg-indigo-600 text-white"
                        : "border border-[#2a2a33] bg-[#0e1017] text-[#9ea3b4] hover:text-white"
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
                <span className="text-[11px] text-[#8a8a99]">
                  {filteredSites.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1}–
                  {Math.min(safePage * PAGE_SIZE, filteredSites.length)} of {filteredSites.length}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[12px]">
                <thead>
                  <tr className="border-b border-[#252836] bg-[#10121b] text-[11px] font-semibold uppercase tracking-wider text-[#7c8299]">
                    <th className="py-2.5 pl-3 pr-3">Website</th>
                    <th className="py-2.5 pr-3">Live Status / Error</th>
                    <th className="py-2.5 pr-3">Perf &amp; Speed</th>
                    <th className="py-2.5 pr-3">SSL Expiry</th>
                    <th className="py-2.5 pr-3">Renewal Owner</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#222532]">
                  {pagedSites.map((s) => (
                    <tr key={s.id} className="transition hover:bg-[#1c2132]">
                      <td className="py-2.5 pl-3 pr-3 font-mono font-medium">
                        <Link href={`/websites/${s.id}`} className="text-white hover:text-indigo-400">
                          {s.canonicalDomain}
                        </Link>
                      </td>
                      <td className="py-2.5 pr-3">
                        <StatusBadge
                          label={s.statusSummary?.label ?? s.healthStatus}
                          tone={
                            s.statusSummary?.state === "up"
                              ? "emerald"
                              : s.statusSummary?.state === "down"
                              ? "crimson"
                              : s.statusSummary?.state === "degraded"
                              ? "amber"
                              : "neutral"
                          }
                        />
                        {s.statusSummary?.state !== "up" && (
                          <div className="mt-0.5 max-w-[260px] truncate text-[10.5px] text-[#8a8a99]">
                            {s.statusSummary?.detail}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-[#dadada]">
                        {s.healthStatus === "healthy" && s.latestPerf?.performanceScore != null
                          ? `${s.latestPerf.ttfbMs ?? "—"}ms · ${s.latestPerf.performanceScore}%`
                          : "—"}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[11px]">
                        {s.sslExpiryDate ? (
                          s.nearestExpiryDays !== null && s.nearestExpiryDays < 0 ? (
                            <StatusBadge
                              label={`EXPIRED (${Math.abs(s.nearestExpiryDays)}d ago)`}
                              tone="crimson"
                            />
                          ) : (
                            <span>{new Date(s.sslExpiryDate).toLocaleDateString()}</span>
                          )
                        ) : (
                          "Unknown"
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-[#dadada]">
                        {s.renewalOwner?.name ?? "Unassigned"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {totalPages > 1 && (
              <div className="mt-3 flex items-center justify-end gap-2 border-t border-[#252836] pt-3 text-[11px]">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded-lg border border-[#2a2a33] bg-[#0e1017] px-3 py-1 text-[#dadada] disabled:opacity-40"
                >
                  Previous
                </button>
                <span className="text-[#8a8a99]">
                  Page {safePage} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="rounded-lg border border-[#2a2a33] bg-[#0e1017] px-3 py-1 text-[#dadada] disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}
          </section>

          {/* Performance Runs */}
          <section className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
            <div className="mb-3 flex items-center gap-2">
              <Activity className="size-4 text-indigo-400" />
              <h2 className="text-[15px] font-semibold text-white">
                Daily Performance Runs (Labeled Source)
              </h2>
            </div>
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:grid-cols-3">
              {data.performanceRuns.slice(0, 12).map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded-xl border border-[#252836] bg-[#0e1017] px-3.5 py-2.5 text-[12px]"
                >
                  <div>
                    <div className="font-mono font-medium text-white">
                      {p.website?.canonicalDomain ?? `Site #${p.websiteId}`}
                    </div>
                    <div className="mt-0.5 text-[10.5px] text-[#7c8299]">
                      {p.measurementSource} · TTFB {p.ttfbMs ?? "—"}ms
                    </div>
                  </div>
                  <StatusBadge
                    label={p.performanceScore !== null ? `${p.performanceScore}/100` : "N/A"}
                    tone={
                      (p.performanceScore ?? 0) >= 80
                        ? "emerald"
                        : (p.performanceScore ?? 0) >= 55
                        ? "amber"
                        : "crimson"
                    }
                  />
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </AppShell>
  );
}
