"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Briefcase,
  Building2,
  CalendarClock,
  Check,
  CheckSquare,
  ExternalLink,
  FileSpreadsheet,
  GitBranch,
  Globe,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import { AppShell, type QuickSearchSite, type ShellNotification } from "@/components/shell/AppShell";
import { AvatarBadge } from "@/components/shell/AvatarBadge";
import { StatusBadge } from "@/components/shell/StatusBadge";
import { AssignTaskModal } from "@/components/tasks/AssignTaskModal";
import { TaskReviewDrawer, type ReviewTaskItem } from "@/components/tasks/TaskReviewDrawer";
import {
  ErrorCategoriesChart,
  FleetHealthDonut,
  LatencyDistributionChart,
  type ErrorBreakdownData,
  type ErrorFilterKey,
  type LatencyBucketsData,
  type StatusBreakdownData,
  type StatusFilterKey,
} from "@/components/charts/OpsCharts";

interface OverviewSite {
  id: number;
  name: string;
  canonicalUrl: string;
  canonicalDomain: string;
  platform: "wordpress" | "shopify" | "custom" | "other";
  platformDetail: string;
  ownershipType: string;
  healthStatus: "healthy" | "degraded" | "down" | "unknown";
  hostMatchStatus: string;
  adminUrl: string;
  wpConnectorStatus: string;
  nearestExpiryDays: number | null;
  billingDataAvailable: boolean;
  monitoringEnabled?: boolean;
  lastCheckAt?: string | Date | null;
  fieldProvenance?: Record<string, { source: string; checkedAt: string; status: string }>;
  latestCheck?: {
    checkedAt: string | Date;
    statusCode: number | null;
    responseTimeMs: number | null;
    outcome: string;
    failureCategory: string;
    observedFailure: string;
  } | null;
  statusSummary: {
    state: "up" | "degraded" | "down" | "pending";
    label: string;
    detail: string;
  };
  client: { id: number; name: string; recordType?: "client" | "in_house" };
  owner: { id: number; name: string; initials: string; avatarColor: string } | null;
  hostingAccount: { id: number; displayName: string; provider: string } | null;
  environments: Array<{
    id: number;
    envType: string;
    url: string;
    repoUrl: string;
    declaredBranch: string;
    liveCommitSha: string;
    liveCommitVerified: boolean;
  }>;
  prodEnv: {
    id: number;
    repoUrl: string;
    declaredBranch: string;
    liveCommitSha: string;
    liveCommitVerified: boolean;
  } | null;
  latestPerf: { performanceScore: number | null; ttfbMs: number | null; measurementSource: string } | null;
  openIncident: { id: number; observedFailure: string } | null;
}

interface AttentionItem {
  id: string;
  websiteId: number;
  domain: string;
  title: string;
  subtitle: string;
  badge: string;
  severity: "critical" | "warning" | "info";
  initials: string;
  avatarColor: string;
  href: string;
}

export interface OverviewData {
  metrics: {
    totalSites: number;
    openIncidents: number;
    renewalsDue: number;
    tasksAwaitingReview: number;
  };
  lifecycleCounts?: {
    active: number;
    clientLeft: number;
    paused: number;
    archived: number;
    likelyLeft: number;
    recentlyUpdated: number;
  };
  recentAlerts?: ShellNotification[];
  platformCounts: {
    all: number;
    wordpress: number;
    shopify: number;
    custom: number;
    other: number;
  };
  analytics: {
    statusBreakdown: StatusBreakdownData;
    latencyBuckets: LatencyBucketsData;
    errorBreakdown: ErrorBreakdownData;
  };
  sites: OverviewSite[];
  attentionItems: AttentionItem[];
  tasks: ReviewTaskItem[];
  notifications: ShellNotification[];
  users: Array<{ id: number; name: string; initials: string; role: string }>;
  lastWorkerTick: string | Date | null;
  hasDemoData: boolean;
}

function heatClassForScore(score: number | null): string {
  if (score === null) return "bg-[#232323] border border-[#2e2e2e] text-[#8a8a8a]";
  if (score >= 80) return "heat-violet-high";
  if (score >= 55) return "heat-violet-mid";
  return "heat-rose-alert";
}

function heatClassForExpiry(days: number | null): string {
  if (days === null) return "bg-[#232323] border border-[#2e2e2e] text-[#8a8a8a]";
  if (days <= 14) return "heat-rose-alert";
  if (days <= 30) return "heat-violet-mid";
  return "heat-violet-high";
}

function formatRelativeCheck(value?: string | Date | null): string {
  if (!value) return "Pending";
  const ts = new Date(value).getTime();
  if (Number.isNaN(ts)) return "Pending";
  const mins = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function PillMeter({ filled }: { filled: number }) {
  return (
    <div className="flex items-center gap-[2px]" aria-hidden="true">
      {Array.from({ length: 14 }).map((_, i) => (
        <span
          key={i}
          className={`h-[12px] w-[3px] rounded-[1.5px] ${
            i < filled
              ? "bg-gradient-to-b from-[#e6bc58] to-[#e3b341]"
              : "bg-[rgba(227,179,65,0.16)]"
          }`}
        />
      ))}
    </div>
  );
}

export function OverviewClient({ initialData }: { initialData: OverviewData }) {
  const router = useRouter();
  const [data, setData] = useState<OverviewData>(initialData);
  const [platformTab, setPlatformTab] = useState<
    "all" | "wordpress" | "shopify" | "custom" | "other"
  >("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilterKey>("all");
  const [errorFilter, setErrorFilter] = useState<ErrorFilterKey>("all");
  const [healthSearch, setHealthSearch] = useState("");
  const [healthPage, setHealthPage] = useState(1);
  const [scanningLive, setScanningLive] = useState(false);

  const [taskSiteFilter, setTaskSiteFilter] = useState<string>("all");
  const [taskAssigneeFilter, setTaskAssigneeFilter] = useState<string>("all");
  const [taskActionFilter, setTaskActionFilter] = useState<string>("all");
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignLane, setAssignLane] = useState<string | undefined>(undefined);
  const [selectedTask, setSelectedTask] = useState<ReviewTaskItem | null>(null);

  useEffect(() => {
    const timer = setInterval(() => {
      fetch("/api/overview", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((next: OverviewData | null) => {
          if (next) setData(next);
        })
        .catch(() => {});
    }, 15000);
    return () => clearInterval(timer);
  }, []);

  async function refreshOverview() {
    const res = await fetch("/api/overview", { cache: "no-store" });
    if (res.ok) {
      const next = (await res.json()) as OverviewData;
      setData(next);
      if (selectedTask) {
        const updated = next.tasks.find((t) => t.id === selectedTask.id) ?? null;
        setSelectedTask(updated);
      }
    }
    router.refresh();
  }

  async function handleScanLiveNow() {
    setScanningLive(true);
    try {
      await fetch("/api/monitoring", { method: "POST" });
      await refreshOverview();
    } finally {
      setScanningLive(false);
    }
  }

  async function handleRecheckAlertSite(websiteId: number) {
    setScanningLive(true);
    try {
      await fetch(`/api/websites/${websiteId}/probe`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ runPerformance: true }),
      });
      await refreshOverview();
    } finally {
      setScanningLive(false);
    }
  }

  async function handleMarkAllAlertsRead() {
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ markAllRead: true }),
    });
    await refreshOverview();
  }

  async function handleQuickLaunch(websiteId: number, target: "site" | "admin", url: string) {
    window.open(url, "_blank", "noopener,noreferrer");
    await fetch(`/api/websites/${websiteId}/launch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ target }),
    }).catch(() => {});
  }

  const filteredSites = useMemo(() => {
    const q = healthSearch.trim().toLowerCase();
    return data.sites.filter((s) => {
      if (platformTab !== "all" && s.platform !== platformTab) return false;
      if (statusFilter !== "all" && s.statusSummary.state !== statusFilter) return false;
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
      if (q) {
        const hay = `${s.canonicalDomain} ${s.name} ${s.client.name} ${s.statusSummary.label} ${s.statusSummary.detail}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data.sites, platformTab, statusFilter, errorFilter, healthSearch]);

  const HEALTH_PAGE_SIZE = 10;
  const totalHealthPages = Math.max(1, Math.ceil(filteredSites.length / HEALTH_PAGE_SIZE));
  const safeHealthPage = Math.min(healthPage, totalHealthPages);
  const pagedSites = useMemo(() => {
    const start = (safeHealthPage - 1) * HEALTH_PAGE_SIZE;
    return filteredSites.slice(start, start + HEALTH_PAGE_SIZE);
  }, [filteredSites, safeHealthPage]);

  const filteredTasks = useMemo(() => {
    return data.tasks.filter((t) => {
      if (taskSiteFilter !== "all" && String(t.websiteId) !== taskSiteFilter) return false;
      if (taskAssigneeFilter !== "all" && (t.assignee?.name ?? "") !== taskAssigneeFilter) {
        return false;
      }
      if (taskActionFilter !== "all" && t.actionType !== taskActionFilter) return false;
      return true;
    });
  }, [data.tasks, taskSiteFilter, taskAssigneeFilter, taskActionFilter]);

  const portfolioSplit = useMemo(() => {
    const inHouse = data.sites.filter((s) => s.client?.recordType === "in_house");
    const client = data.sites.filter((s) => s.client?.recordType !== "in_house");
    const inHouseUp = inHouse.filter(
      (s) => s.statusSummary.state === "up" || s.healthStatus === "healthy"
    ).length;
    const inHouseRepos = inHouse.filter((s) =>
      (s.environments ?? []).some((e) => Boolean(e.repoUrl))
    ).length;
    const clientUp = client.filter(
      (s) => s.statusSummary.state === "up" || s.healthStatus === "healthy"
    ).length;
    return {
      inHouseTotal: inHouse.length,
      inHouseUp,
      inHouseRepos,
      clientTotal: client.length,
      clientUp,
    };
  }, [data.sites]);

  const todoTasks = filteredTasks.filter((t) => t.lane === "todo");
  const inProgressTasks = filteredTasks.filter((t) => t.lane === "in_progress");
  const doneTasks = filteredTasks.filter((t) => t.lane === "done");

  const quickSites: QuickSearchSite[] = data.sites;

  const platformTabs: Array<{
    key: "all" | "wordpress" | "shopify" | "custom" | "other";
    label: string;
    count: number;
  }> = [
    { key: "all", label: "All sites", count: data.platformCounts.all },
    { key: "wordpress", label: "WordPress", count: data.platformCounts.wordpress },
    { key: "shopify", label: "Shopify", count: data.platformCounts.shopify },
    { key: "custom", label: "Custom", count: data.platformCounts.custom },
    { key: "other", label: "Other", count: data.platformCounts.other },
  ];

  return (
    <AppShell
      breadcrumbRoot="Operations"
      breadcrumbPage="Overview"
      counts={{
        totalSites: data.metrics.totalSites,
        openIncidents: data.metrics.openIncidents,
        tasksAwaitingReview: data.metrics.tasksAwaitingReview,
      }}
      hasDemoData={data.hasDemoData}
      lastWorkerTick={data.lastWorkerTick}
      notifications={data.notifications}
      quickSites={quickSites}
    >
      {/* Page Heading & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-[14px] py-[16px] lg:px-[22px]">
        <div>
          <h1 className="text-[22px] font-bold tracking-[-0.4px] text-white">Overview</h1>
          <p className="mt-0.5 text-[13px] text-[#8a8a99]">
            Developer operations · live health, hosting ownership, renewals, and scoped content tasks
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={scanningLive}
            onClick={handleScanLiveNow}
            className="surface-control inline-flex h-[34px] items-center gap-1.5 rounded-xl px-3 text-[13px] font-medium text-emerald-400 hover:text-white disabled:opacity-60"
          >
            <RefreshCw className={`size-[14px] ${scanningLive ? "animate-spin" : ""}`} />
            <span>{scanningLive ? "Scanning..." : "Scan Live Now"}</span>
          </button>
          <Link
            href="/websites/import"
            className="surface-control inline-flex h-[34px] items-center gap-1.5 rounded-xl px-3 text-[13px] text-[#dadada] hover:text-white"
          >
            <FileSpreadsheet className="size-[15px] text-[#8a8a99]" />
            <span>Import Sheet</span>
          </Link>
          <Link
            href="/websites/new"
            className="surface-control inline-flex h-[34px] items-center gap-1.5 rounded-xl px-3 text-[13px] text-[#dadada] hover:text-white"
          >
            <Plus className="size-[15px] text-[#8a8a99]" />
            <span>Add Website</span>
          </Link>
          <button
            type="button"
            onClick={() => {
              setAssignLane(undefined);
              setAssignOpen(true);
            }}
            className="btn-primary-violet inline-flex h-[34px] items-center gap-1.5 rounded-xl px-3.5 text-[13px] font-semibold"
          >
            <CheckSquare className="size-[15px]" />
            <span>Assign Task</span>
          </button>
        </div>
      </div>

      <div className="bevel-h" />

      <div className="space-y-5 px-[14px] py-[16px] lg:px-[22px]">
        {/* In-House Brands vs. Client Websites Split Banner */}
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-500/30 bg-[#161826] p-4">
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-indigo-500/35 bg-indigo-500/15 text-indigo-300">
                <Building2 className="size-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[14px] font-bold text-white">In-House Brands</span>
                  <span className="rounded-md bg-indigo-500/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-indigo-200">
                    Company Owned
                  </span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px] text-[#9ea3b4]">
                  <span className="font-semibold text-white">{portfolioSplit.inHouseTotal} sites</span>
                  <span>·</span>
                  <span className="text-emerald-400">{portfolioSplit.inHouseUp} up</span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1 text-indigo-300">
                    <GitBranch className="size-3" />
                    {portfolioSplit.inHouseRepos} Git repos
                  </span>
                </div>
              </div>
            </div>
            <Link
              href="/inhouse"
              className="btn-primary-violet inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
            >
              <span>Open In-House Brands</span>
              <span>&rarr;</span>
            </Link>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#2a2a33] bg-[#161822] p-4">
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-[#323648] bg-[#1d2130] text-slate-300">
                <Briefcase className="size-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[14px] font-bold text-white">Client Websites</span>
                  <span className="rounded-md bg-slate-700/40 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-300">
                    Client Portfolios
                  </span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px] text-[#9ea3b4]">
                  <span className="font-semibold text-white">{portfolioSplit.clientTotal} sites</span>
                  <span>·</span>
                  <span className="text-emerald-400">{portfolioSplit.clientUp} up</span>
                  <span>·</span>
                  <span>Isolated from brands</span>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Link
                href="/clients"
                className="rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 py-2 text-xs font-medium text-slate-300 hover:border-indigo-500/40 hover:text-white"
              >
                Client Portfolios
              </Link>
              <Link
                href="/websites"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-3.5 text-xs font-semibold text-indigo-300 hover:bg-indigo-600 hover:text-white"
              >
                <span>Open Client Websites</span>
                <span>&rarr;</span>
              </Link>
            </div>
          </div>
        </div>

        {/* Segmented Platform Filters + Live Indicator */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="segmented-track inline-flex flex-wrap items-center gap-[2px]">
            {platformTabs.map((tab) => {
              const active = platformTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setPlatformTab(tab.key);
                    setHealthPage(1);
                  }}
                  className={`inline-flex items-center gap-[6px] px-[11px] py-[5px] text-[13px] transition-colors ${
                    active ? "segmented-active" : "text-[#8a8a99] hover:text-white"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className="rounded-full bg-[#1a1f2e] px-[6px] py-[2px] text-[11px] font-medium leading-none text-[#cfcfcf]">
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-[8px] text-[12px] text-[#8a8a99]">
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-medium text-emerald-400">
              <span className="relative flex h-2 w-2">
                <span className="status-pulse rounded-full bg-emerald-400" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
              </span>
              <span>
                Auto-Check · {data.analytics.statusBreakdown.monitoredCount} active · Last sweep{" "}
                {formatRelativeCheck(data.lastWorkerTick)}
              </span>
            </span>
            {data.lifecycleCounts &&
              data.lifecycleCounts.clientLeft + data.lifecycleCounts.archived > 0 && (
                <Link
                  href="/websites?scope=client_left"
                  className="rounded-full border border-[#2a2a33] bg-[#161822] px-2.5 py-1 text-[11px] text-slate-300 hover:border-indigo-500/40 hover:text-white"
                >
                  {data.lifecycleCounts.clientLeft + data.lifecycleCounts.archived} client left /
                  archived excluded
                </Link>
              )}
          </div>
        </div>

        {/* 4-Card Interactive KPI Summary Grid */}
        <section
          aria-label="Key Operational Metrics"
          className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4"
        >
          <button
            type="button"
            onClick={() => {
              setStatusFilter("all");
              setErrorFilter("all");
              setHealthPage(1);
            }}
            className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4 text-left transition hover:bg-[#1b1f2e]"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a99]">
                Total sites
              </span>
              <span className="rounded-lg bg-indigo-500/10 p-2 text-indigo-400">
                <Globe className="size-4" />
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2.5">
              <span className="text-3xl font-bold text-white">{data.metrics.totalSites}</span>
              <span className="text-xs font-medium text-emerald-400">
                {data.analytics.statusBreakdown.uptimePercent}% up
              </span>
            </div>
            <div className="mt-2 text-[11px] text-[#8a8a99]">
              {data.analytics.statusBreakdown.up} Up · {data.analytics.statusBreakdown.degraded} Warn ·{" "}
              {data.analytics.statusBreakdown.down} Down
            </div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#242736]">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all"
                style={{ width: `${data.analytics.statusBreakdown.uptimePercent}%` }}
              />
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter("down");
              setErrorFilter("all");
              setHealthPage(1);
            }}
            className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4 text-left transition hover:bg-[#1b1f2e]"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a99]">
                Open incidents
              </span>
              <span className="rounded-lg bg-rose-500/10 p-2 text-rose-400">
                <AlertTriangle className="size-4" />
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2.5">
              <span className="text-3xl font-bold text-rose-400">{data.metrics.openIncidents}</span>
              <span className="rounded-full bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-300">
                Live Outages
              </span>
            </div>
            <div className="mt-2 text-[11px] text-[#6f7285]">
              {data.metrics.openIncidents > 0
                ? "Confirmed after 2 failed checks · click to filter"
                : "All monitored sites operational"}
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter("all");
              setErrorFilter("ssl_issue");
              setHealthPage(1);
            }}
            className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4 text-left transition hover:bg-[#1b1f2e]"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a99]">
                Renewals due
              </span>
              <span className="rounded-lg bg-amber-500/10 p-2 text-amber-400">
                <CalendarClock className="size-4" />
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2.5">
              <span className="text-3xl font-bold text-amber-400">{data.metrics.renewalsDue}</span>
              <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                &le; 30d / Expired
              </span>
            </div>
            <div className="mt-2 text-[11px] text-[#6f7285]">
              Domain &amp; SSL expiry alerts · click to filter
            </div>
          </button>

          <Link
            href="/tasks"
            className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4 text-left transition hover:bg-[#1b1f2e]"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a99]">
                Tasks awaiting review
              </span>
              <span className="rounded-lg bg-indigo-500/10 p-2 text-indigo-400">
                <CheckSquare className="size-4" />
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2.5">
              <span className="text-3xl font-bold text-indigo-300">
                {data.metrics.tasksAwaitingReview}
              </span>
              <span className="rounded-full bg-indigo-500/10 px-2 py-0.5 text-[11px] font-medium text-indigo-300">
                Pending Editor
              </span>
            </div>
            <div className="mt-2 text-[11px] text-[#6f7285]">
              WordPress drafts &amp; revision diffs awaiting approval &rarr;
            </div>
          </Link>
        </section>

        {/* Live Status Alerts (UP -> DOWN drops & recoveries with reason) */}
        {(data.recentAlerts?.length ?? 0) > 0 && (
          <section
            aria-label="Live Status Transition Alerts"
            className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4"
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="size-4 text-rose-400" />
                <h2 className="text-[14px] font-semibold text-white">
                  Live Status Alerts (UP &rarr; DOWN &amp; Recoveries)
                </h2>
                <span className="rounded-full bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-300">
                  {data.recentAlerts?.filter((a) => !a.isRead).length ?? 0} unread
                </span>
              </div>
              <button
                type="button"
                onClick={handleMarkAllAlertsRead}
                className="rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2.5 py-1 text-[11px] text-slate-300 hover:text-white"
              >
                Mark all read
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {(data.recentAlerts ?? []).slice(0, 6).map((alert) => {
                const isDrop = alert.severity === "critical";
                const matchSiteId = Number(alert.actionUrl?.split("/").pop());
                return (
                  <div
                    key={alert.id}
                    className={`flex items-start justify-between gap-3 rounded-xl border p-3 text-xs ${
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
                      <p className="mt-1 line-clamp-2 text-[11px] text-slate-300">{alert.body}</p>
                    </div>
                    {Number.isInteger(matchSiteId) && matchSiteId > 0 && (
                      <button
                        type="button"
                        disabled={scanningLive}
                        onClick={() => handleRecheckAlertSite(matchSiteId)}
                        className="shrink-0 rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-indigo-500/50 hover:text-white disabled:opacity-50"
                      >
                        Re-check
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Interactive Fleet Health, Performance Speed & Error Analytics Graphs */}
        <section aria-label="Visual Fleet Analytics" className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <FleetHealthDonut
            data={data.analytics.statusBreakdown}
            activeFilter={statusFilter}
            onSelectFilter={(f) => {
              setStatusFilter(f);
              setHealthPage(1);
            }}
          />
          <LatencyDistributionChart data={data.analytics.latencyBuckets} />
          <ErrorCategoriesChart
            data={data.analytics.errorBreakdown}
            activeErrorFilter={errorFilter}
            onSelectErrorFilter={(f) => {
              setErrorFilter(f);
              setHealthPage(1);
            }}
          />
        </section>

        {/* Middle Split: Website health & live status (wide) + Needs attention (narrow) */}
        <section className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.85fr)_minmax(320px,1fr)]">
          {/* Left: Website health */}
          <div className="min-w-0 rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
            <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[17px] font-semibold tracking-[-0.25px] text-white">
                  Website health &amp; live status
                </h2>
                <p className="text-[12px] text-[#8a8a99]">
                  Real HTTP status, specific errors, pure server TTFB speed, SSL expiry, and fast launches
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { key: "all", label: "All" },
                    { key: "up", label: "Up" },
                    { key: "degraded", label: "Warn" },
                    { key: "down", label: "Down" },
                  ] as const
                ).map((pill) => (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => {
                      setStatusFilter(pill.key);
                      setHealthPage(1);
                    }}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      statusFilter === pill.key
                        ? "bg-indigo-600 text-white"
                        : "border border-[#2a2a33] bg-[#0e1017] text-[#9ea3b4] hover:text-white"
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
                <div className="flex h-[28px] items-center gap-1.5 rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2.5">
                  <Search className="size-3 text-[#8a8a99]" />
                  <input
                    value={healthSearch}
                    onChange={(e) => {
                      setHealthSearch(e.target.value);
                      setHealthPage(1);
                    }}
                    placeholder="Filter domain or error..."
                    className="w-[140px] bg-transparent text-[11px] text-[#ededed] placeholder-[#6f7285] outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Desktop compact table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-[#252836] text-[11px] font-semibold uppercase tracking-wider text-[#7c8299]">
                    <th className="py-2 pr-3">Website</th>
                    <th className="w-[154px] py-2">Status / Error</th>
                    <th className="w-[116px] py-2 text-center">Speed &amp; Perf</th>
                    <th className="w-[78px] py-2 text-center">SSL / Exp</th>
                    <th className="w-[74px] py-2 text-center">Checked</th>
                    <th className="w-[96px] py-2 text-right">Launch</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#222532]">
                  {pagedSites.map((site) => {
                    const perfScore =
                      site.healthStatus === "healthy" ? site.latestPerf?.performanceScore ?? null : null;
                    const ttfbMs =
                      site.healthStatus === "healthy"
                        ? site.latestPerf?.ttfbMs ?? site.latestCheck?.responseTimeMs ?? null
                        : null;
                    const dotColor =
                      site.statusSummary.state === "up"
                        ? "bg-emerald-400"
                        : site.statusSummary.state === "down"
                        ? "bg-rose-400"
                        : site.statusSummary.state === "degraded"
                        ? "bg-amber-400"
                        : "bg-[#6f7285]";

                    return (
                      <tr
                        key={site.id}
                        className="h-[44px] transition-colors hover:bg-[#1c2132]"
                      >
                        <td className="py-1.5 pr-3">
                          <div className="flex items-center gap-2.5">
                            <span className={`size-2 shrink-0 rounded-full ${dotColor}`} />
                            <div className="min-w-0">
                              <Link
                                href={`/websites/${site.id}`}
                                className="block truncate font-mono text-[13px] font-medium text-white hover:text-indigo-300"
                              >
                                {site.canonicalDomain}
                              </Link>
                              <div className="truncate text-[10.5px] text-[#7c8299]">
                                {site.client.name}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-1.5 pr-2" title={site.statusSummary.detail}>
                          <StatusBadge
                            label={site.statusSummary.label}
                            tone={
                              site.statusSummary.state === "up"
                                ? "emerald"
                                : site.statusSummary.state === "down"
                                ? "crimson"
                                : site.statusSummary.state === "degraded"
                                ? "amber"
                                : "neutral"
                            }
                          />
                          {site.statusSummary.state !== "up" && (
                            <div className="mt-0.5 max-w-[148px] truncate text-[10px] text-[#8a8a99]">
                              {site.statusSummary.detail}
                            </div>
                          )}
                        </td>
                        <td className="py-1.5 text-center">
                          {perfScore !== null ? (
                            <span
                              className={`inline-flex h-[24px] items-center justify-center rounded-md px-2 font-mono text-[11px] font-medium ${heatClassForScore(
                                perfScore
                              )}`}
                            >
                              {ttfbMs ? `${ttfbMs}ms · ${perfScore}%` : `${perfScore}%`}
                            </span>
                          ) : (
                            <span className="inline-flex h-[24px] w-[72px] items-center justify-center rounded-md border border-[#252836] bg-[#0e1017] text-[11px] text-[#6f7285]">
                              —
                            </span>
                          )}
                        </td>
                        <td className="py-1.5 text-center">
                          <span
                            className={`inline-flex h-[24px] w-[70px] items-center justify-center rounded-md text-[11px] font-medium ${heatClassForExpiry(
                              site.nearestExpiryDays
                            )}`}
                          >
                            {site.nearestExpiryDays === null
                              ? "—"
                              : site.nearestExpiryDays < 0
                              ? "Expired"
                              : `${site.nearestExpiryDays}d`}
                          </span>
                        </td>
                        <td className="py-1.5 text-center font-mono text-[10.5px] text-[#8a8a99]">
                          {formatRelativeCheck(site.lastCheckAt)}
                        </td>
                        <td className="text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleQuickLaunch(site.id, "site", site.canonicalUrl)}
                              className="rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2 py-0.5 text-[11px] text-[#dadada] hover:text-white"
                              title="Open live website in new tab"
                            >
                              Site
                            </button>
                            {site.adminUrl && (
                              <button
                                type="button"
                                onClick={() => handleQuickLaunch(site.id, "admin", site.adminUrl)}
                                className="rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2 py-0.5 text-[11px] text-[#dadada] hover:text-white"
                                title="Open admin portal in new tab"
                              >
                                Admin
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile prioritized summary cards */}
            <div className="space-y-2 md:hidden">
              {pagedSites.slice(0, 6).map((site) => (
                <div
                  key={site.id}
                  className="rounded-xl border border-[#252836] bg-[#0e1017] p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Link
                      href={`/websites/${site.id}`}
                      className="truncate font-mono text-[13px] font-medium text-white"
                    >
                      {site.canonicalDomain}
                    </Link>
                    <StatusBadge
                      label={site.statusSummary.label}
                      tone={
                        site.statusSummary.state === "up"
                          ? "emerald"
                          : site.statusSummary.state === "down"
                          ? "crimson"
                          : "amber"
                      }
                    />
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-[#8a8a99]">
                    <span className="truncate">{site.statusSummary.detail}</span>
                    <span>
                      {site.nearestExpiryDays === null
                        ? "SSL —"
                        : site.nearestExpiryDays < 0
                        ? "SSL Expired"
                        : `SSL ${site.nearestExpiryDays}d`}
                    </span>
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleQuickLaunch(site.id, "site", site.canonicalUrl)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#2a2a33] bg-[#161822] px-2.5 py-1 text-[11px] text-[#dadada]"
                    >
                      <span>Open Site</span>
                      <ExternalLink className="size-3" />
                    </button>
                    <Link
                      href={`/websites/${site.id}`}
                      className="text-[11px] text-indigo-400 hover:underline"
                    >
                      Inspect details &rarr;
                    </Link>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#252836] pt-3 text-[12px] text-[#8a8a99]">
              <span>
                Showing {filteredSites.length === 0 ? 0 : (safeHealthPage - 1) * HEALTH_PAGE_SIZE + 1}–
                {Math.min(safeHealthPage * HEALTH_PAGE_SIZE, filteredSites.length)} of{" "}
                {filteredSites.length} websites
              </span>
              <div className="flex items-center gap-2">
                {totalHealthPages > 1 && (
                  <>
                    <button
                      type="button"
                      disabled={safeHealthPage <= 1}
                      onClick={() => setHealthPage((p) => Math.max(1, p - 1))}
                      className="rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2.5 py-1 text-[11px] text-[#dadada] disabled:opacity-40"
                    >
                      Prev
                    </button>
                    <span className="text-[11px] text-[#8a8a99]">
                      {safeHealthPage}/{totalHealthPages}
                    </span>
                    <button
                      type="button"
                      disabled={safeHealthPage >= totalHealthPages}
                      onClick={() => setHealthPage((p) => Math.min(totalHealthPages, p + 1))}
                      className="rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2.5 py-1 text-[11px] text-[#dadada] disabled:opacity-40"
                    >
                      Next
                    </button>
                  </>
                )}
                <Link href="/websites" className="text-indigo-400 hover:underline">
                  Full registry &rarr;
                </Link>
              </div>
            </div>
          </div>

          {/* Right: Needs attention */}
          <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="text-[17px] font-semibold tracking-[-0.25px] text-white">
                  Needs attention
                </h2>
                <p className="text-[12px] text-[#8a8a99]">
                  Incidents, renewals, onboarding &amp; pending approvals
                </p>
              </div>
              <Link href="/monitoring" className="text-[12px] font-medium text-indigo-400 hover:underline">
                View all
              </Link>
            </div>

            <div className="space-y-2">
              {data.attentionItems.length === 0 ? (
                <div className="rounded-xl border border-[#252836] bg-[#0e1017] py-8 text-center text-[13px] text-[#8a8a99]">
                  No pending attention items.
                </div>
              ) : (
                data.attentionItems.slice(0, 6).map((item) => (
                  <Link
                    key={item.id}
                    href={item.href}
                    className="flex items-center gap-[10px] rounded-xl border border-[#252836] bg-[#0e1017] px-3 py-2.5 transition hover:border-[#3c3f52] hover:bg-[#1a1f2e]"
                  >
                    <span
                      className={`size-[14px] shrink-0 rounded-full border-[1.5px] ${
                        item.severity === "critical"
                          ? "border-rose-400 bg-rose-500/20"
                          : "border-amber-400/70 bg-amber-500/15"
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium text-[#ededed]">
                        {item.title}
                      </div>
                      <div className="truncate text-[11px] text-[#8a8a99]">{item.subtitle}</div>
                    </div>
                    <StatusBadge
                      label={item.badge}
                      tone={
                        item.severity === "critical"
                          ? "crimson"
                          : item.severity === "warning"
                          ? "amber"
                          : "neutral"
                      }
                      uppercase
                    />
                    <AvatarBadge initials={item.initials} color={item.avatarColor} />
                  </Link>
                ))
              )}
            </div>
          </div>
        </section>

        {/* Bottom: Website tasks Board */}
        <section className="space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[17px] font-semibold tracking-[-0.25px] text-white">
                Website tasks
              </h2>
              <p className="text-[12px] text-[#8a8a99]">
                {doneTasks.length} of {filteredTasks.length} done · {data.metrics.tasksAwaitingReview}{" "}
                awaiting review
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter tasks by site"
                value={taskSiteFilter}
                onChange={(e) => setTaskSiteFilter(e.target.value)}
                className="rounded-lg border border-[#2a2a33] bg-[#161822] px-2.5 py-1.5 text-[12px] text-[#dadada] outline-none"
              >
                <option value="all">Site: All</option>
                {data.sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.canonicalDomain}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter tasks by assignee"
                value={taskAssigneeFilter}
                onChange={(e) => setTaskAssigneeFilter(e.target.value)}
                className="rounded-lg border border-[#2a2a33] bg-[#161822] px-2.5 py-1.5 text-[12px] text-[#dadada] outline-none"
              >
                <option value="all">Assignee: All</option>
                {data.users.map((u) => (
                  <option key={u.id} value={u.name}>
                    {u.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter tasks by action"
                value={taskActionFilter}
                onChange={(e) => setTaskActionFilter(e.target.value)}
                className="rounded-lg border border-[#2a2a33] bg-[#161822] px-2.5 py-1.5 text-[12px] text-[#dadada] outline-none"
              >
                <option value="all">Action: All</option>
                <option value="wp_create_draft_post">WP New Draft</option>
                <option value="wp_update_existing_post">WP Edit Diff</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {/* To do */}
            <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="size-2 rounded-full bg-[#8a8a99]" />
                  <span className="text-[14px] font-semibold text-white">To do</span>
                  <span className="rounded-full bg-[#242736] px-2 py-0.5 text-[11px] font-medium text-[#dadada]">
                    {todoTasks.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAssignLane("todo");
                    setAssignOpen(true);
                  }}
                  className="rounded-lg p-1 text-[#8a8a99] hover:bg-[#232736] hover:text-white"
                  aria-label="Add task to To do"
                >
                  <Plus className="size-3.5" />
                </button>
              </div>
              <div className="space-y-2.5">
                {todoTasks.slice(0, 3).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedTask(t)}
                    className="block w-full rounded-xl border border-[#252836] bg-[#0e1017] p-3 text-left transition hover:border-[#3c3f52] hover:bg-[#1a1f2e]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13px] font-medium text-white">{t.title}</span>
                      <span className="shrink-0 text-[11px] text-amber-300">Queued</span>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded-md border border-[#2a2a33] bg-[#161822] px-2 py-0.5 font-mono text-[11px] text-[#dadada]">
                          {t.website?.canonicalDomain}
                        </span>
                        <span className="rounded-md border border-[#2a2a33] bg-[#161822] px-2 py-0.5 text-[11px] text-[#8a8a99]">
                          {t.actionType === "wp_create_draft_post" ? "Draft" : "Edit diff"}
                        </span>
                      </div>
                      <AvatarBadge initials={t.assignee?.initials ?? "OP"} color="violet" />
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* In progress */}
            <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="size-2 rounded-full bg-amber-400" />
                  <span className="text-[14px] font-semibold text-white">In progress</span>
                  <span className="rounded-full bg-[#242736] px-2 py-0.5 text-[11px] font-medium text-[#dadada]">
                    {inProgressTasks.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAssignLane("in_progress");
                    setAssignOpen(true);
                  }}
                  className="rounded-lg p-1 text-[#8a8a99] hover:bg-[#232736] hover:text-white"
                  aria-label="Add task to In progress"
                >
                  <Plus className="size-3.5" />
                </button>
              </div>
              <div className="space-y-2.5">
                {inProgressTasks.slice(0, 3).map((t) => {
                  const needsReview =
                    t.workflowStatus === "needs_review" ||
                    t.workflowStatus === "conflict_reapproval_required";
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSelectedTask(t)}
                      className="block w-full rounded-xl border border-[#252836] bg-[#0e1017] p-3 text-left transition hover:border-[#3c3f52] hover:bg-[#1a1f2e]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-medium text-white">
                          {t.title}
                        </span>
                        {needsReview && (
                          <StatusBadge
                            label={
                              t.workflowStatus === "conflict_reapproval_required"
                                ? "Re-approval"
                                : "Needs review"
                            }
                            tone={
                              t.workflowStatus === "conflict_reapproval_required"
                                ? "crimson"
                                : "amber"
                            }
                          />
                        )}
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded-md border border-[#2a2a33] bg-[#161822] px-2 py-0.5 font-mono text-[11px] text-[#dadada]">
                            {t.website?.canonicalDomain}
                          </span>
                          <PillMeter filled={needsReview ? 10 : 6} />
                        </div>
                        <AvatarBadge initials={t.assignee?.initials ?? "ED"} color="emerald" />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Done */}
            <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="size-2 rounded-full bg-emerald-400" />
                  <span className="text-[14px] font-semibold text-white">Done</span>
                  <span className="rounded-full bg-[#242736] px-2 py-0.5 text-[11px] font-medium text-[#dadada]">
                    {doneTasks.length}
                  </span>
                </div>
                <Link
                  href="/tasks"
                  className="text-[11px] font-medium text-indigo-400 hover:underline"
                >
                  All tasks &rarr;
                </Link>
              </div>
              <div className="space-y-2.5">
                {doneTasks.slice(0, 3).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedTask(t)}
                    className="block w-full rounded-xl border border-[#252836] bg-[#0e1017] p-3 text-left transition hover:border-[#3c3f52] hover:bg-[#1a1f2e]"
                  >
                    <div className="flex items-center gap-2">
                      <Check className="size-3.5 shrink-0 text-emerald-400" />
                      <span className="truncate text-[13px] font-medium text-[#c8ccd8]">
                        {t.title}
                      </span>
                      <span className="ml-auto shrink-0 font-mono text-[11px] text-[#7c8299]">
                        {t.appliedRevisionId || "Verified"}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded-md border border-[#2a2a33] bg-[#161822] px-2 py-0.5 font-mono text-[11px] text-[#dadada]">
                          {t.website?.canonicalDomain}
                        </span>
                        <StatusBadge label="Live verified" tone="emerald" />
                      </div>
                      <AvatarBadge initials={t.assignee?.initials ?? "ED"} color="violet" />
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>
      </div>

      <AssignTaskModal
        open={assignOpen}
        onClose={() => setAssignOpen(false)}
        sites={data.sites}
        users={data.users}
        defaultLane={assignLane}
        onCreated={refreshOverview}
      />

      <TaskReviewDrawer
        task={selectedTask}
        onClose={() => setSelectedTask(null)}
        onUpdated={refreshOverview}
      />
    </AppShell>
  );
}
