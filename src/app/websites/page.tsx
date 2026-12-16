"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  FileSpreadsheet,
  GitBranch,
  KeyRound,
  LayoutGrid,
  Layers,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Table2,
  UserX,
} from "lucide-react";
import { AppShell, type ShellUser } from "@/components/shell/AppShell";
import { classifyEndpointIp, extractResolvedIps } from "@/lib/ipClassification";

interface EnvSummaryItem {
  id: number;
  envType: "production" | "staging" | "preview";
  url: string;
  repoUrl: string;
  providerType: "github" | "vercel" | "aws_amplify" | "manual";
  providerProjectId: string;
  accountOrTeam: string;
  awsService: string;
  awsRegion: string;
  declaredBranch: string;
  liveCommitSha: string;
  liveCommitVerified: boolean;
  deploymentPortalUrl: string;
}

interface WebsiteListItem {
  id: number;
  name: string;
  canonicalUrl: string;
  canonicalDomain: string;
  platform: string;
  platformDetail: string;
  ownershipType: string;
  onboardingStatus: string;
  healthStatus: string;
  adminUrl: string;
  humanVaultRef?: string;
  registrarName: string;
  registrarPortalUrl: string;
  dnsProvider: string;
  publicEndpointIp?: string;
  originIp?: string;
  hostMatchStatus: string;
  needsVaultLink: boolean;
  nearestExpiryDays: number | null;
  billingDataAvailable: boolean;
  latestPerf?: { performanceScore: number | null; ttfbMs: number | null } | null;
  statusSummary?: { state: "up" | "degraded" | "down" | "pending"; label: string; detail: string };
  latestCheck?: { evidence?: Record<string, unknown> } | null;
  lifecycleStatus?: "active" | "client_left" | "paused" | "archived";
  lifecycleNote?: string;
  lastWorkUpdateAt?: string | null;
  lastWorkSummary?: string;
  likelyClientLeft?: boolean;
  likelyClientLeftReason?: string;
  fieldProvenance?: Record<string, { source: string; checkedAt: string; status: string }>;
  client: { id: number; name: string; recordType?: "client" | "in_house" };
  owner: { name: string; initials: string; avatarColor: string } | null;
  renewalOwner: { name: string } | null;
  hostingAccount: { displayName: string; provider: string; portalUrl: string; serverName?: string } | null;
  prodEnv: EnvSummaryItem | null;
  environments?: EnvSummaryItem[];
}

type QuickFilterKey = "all" | "up" | "down" | "warn" | "security" | "renewals";
type LifecycleScopeKey =
  | "active"
  | "staging_clients"
  | "recently_updated"
  | "likely_left"
  | "client_left"
  | "all";

function shortRepoLabel(repoUrl: string): string {
  return repoUrl.replace(/^https?:\/\/(github\.com|gitlab\.com|bitbucket\.org)\//i, "").replace(/\/+$/, "");
}

function getDomainInitials(domain: string): string {
  const clean = domain.replace(/^www\./, "").replace(/[^a-z0-9]/gi, "");
  return (clean.slice(0, 2) || "WS").toUpperCase();
}

function getSecurityRisk(s: WebsiteListItem): {
  type: "danger" | "warning" | "ok";
  label: string;
} {
  const credSource = s.fieldProvenance?.credentialAudit?.source ?? "";
  if (credSource.includes("Reused")) {
    return { type: "danger", label: credSource.replace("Rotation Required · ", "") };
  }
  if (credSource.includes("Rotation Required")) {
    return { type: "danger", label: "Rotation Required" };
  }
  if (s.needsVaultLink && !s.humanVaultRef) {
    return { type: "warning", label: "Missing Vault Ref" };
  }
  return { type: "ok", label: "Audited" };
}

export default function WebsitesPage() {
  const router = useRouter();
  const PAGE_SIZE = 50;
  const [allWebsites, setAllWebsites] = useState<WebsiteListItem[]>([]);
  const [user, setUser] = useState<ShellUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [quickFilter, setQuickFilter] = useState<QuickFilterKey>("all");
  const [platform, setPlatform] = useState("all");
  const [ownership, setOwnership] = useState("all");
  const [audit, setAudit] = useState("all");
  const [portfolioScope, setPortfolioScope] = useState<"client" | "all">("client");
  const [scopeTab, setScopeTab] = useState<LifecycleScopeKey>("active");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [probingId, setProbingId] = useState<number | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [actionBanner, setActionBanner] = useState("");
  const [layoutMode, setLayoutMode] = useState<"table" | "grid">("table");
  const [page, setPage] = useState(1);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (active && d?.user) setUser(d.user);
      })
      .catch(() => {});

    fetch("/api/websites", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { websites: [] }))
      .then((d) => {
        if (!active) return;
        if (typeof window !== "undefined") {
          const sp = new URLSearchParams(window.location.search);
          const initialQ = sp.get("q");
          const initialAudit = sp.get("audit");
          const initialHealth = sp.get("health");
          const initialPortfolio = sp.get("portfolio");
          if (initialQ) setQ(initialQ);
          if (initialAudit) setAudit(initialAudit);
          if (initialPortfolio === "all") setPortfolioScope("all");
          if (initialHealth === "healthy") setQuickFilter("up");
          else if (initialHealth === "down") setQuickFilter("down");
          else if (initialHealth === "degraded") setQuickFilter("warn");
          const initialScope = sp.get("scope");
          if (
            initialScope === "active" ||
            initialScope === "staging_clients" ||
            initialScope === "recently_updated" ||
            initialScope === "likely_left" ||
            initialScope === "client_left" ||
            initialScope === "all"
          ) {
            setScopeTab(initialScope);
          }
        }
        setAllWebsites(d.websites ?? []);
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  async function refreshRegistry() {
    const res = await fetch("/api/websites", { cache: "no-store" });
    if (res.ok) {
      const d = await res.json();
      setAllWebsites(d.websites ?? []);
    }
  }

  async function probeSingleSite(siteId: number, domain: string) {
    setProbingId(siteId);
    setActionBanner("");
    try {
      const res = await fetch(`/api/websites/${siteId}/probe`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ runPerformance: true }),
      });
      const payload = await res.json();
      if (res.ok) {
        const outcome = payload?.probe?.outcome ?? "checked";
        setActionBanner(
          `Live check complete for ${domain}: ${outcome === "up" ? "UP (Online)" : outcome.toUpperCase()}.`
        );
      } else {
        setActionBanner(payload?.error || `Failed probing ${domain}`);
      }
      await refreshRegistry();
    } finally {
      setProbingId(null);
    }
  }

  async function runBulkLifecycle(
    lifecycleStatus: "active" | "client_left" | "paused" | "archived"
  ) {
    if (!selectedIds.length) return;
    setBulkBusy(true);
    setActionBanner("");
    try {
      const res = await fetch("/api/websites/bulk-lifecycle", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "set_lifecycle",
          websiteIds: selectedIds,
          lifecycleStatus,
        }),
      });
      const payload = await res.json();
      if (res.ok) {
        setActionBanner(
          `Updated ${payload.updatedCount ?? selectedIds.length} website(s) to "${lifecycleStatus.replace("_", " ")}".`
        );
        setSelectedIds([]);
        await refreshRegistry();
      } else {
        setActionBanner(payload?.error || "Bulk update failed");
      }
    } finally {
      setBulkBusy(false);
    }
  }

  async function runBulkProbe() {
    if (!selectedIds.length) return;
    setBulkBusy(true);
    setActionBanner("");
    try {
      const res = await fetch("/api/websites/bulk-lifecycle", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "probe_selected",
          websiteIds: selectedIds,
        }),
      });
      const payload = await res.json();
      if (res.ok) {
        setActionBanner(
          `Live checked ${payload.probedCount} selected site(s): ${payload.up} UP, ${payload.failed} failing.`
        );
        setSelectedIds([]);
        await refreshRegistry();
      } else {
        setActionBanner(payload?.error || "Bulk probe failed");
      }
    } finally {
      setBulkBusy(false);
    }
  }

  async function launch(websiteId: number, target: "site" | "admin" | "hosting" | "repo", url: string) {
    window.open(url, "_blank", "noopener,noreferrer");
    await fetch(`/api/websites/${websiteId}/launch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ target }),
    }).catch(() => {});
  }

  const canMutate = user ? user.role === "admin" || user.role === "developer" : true;
  const isViewer = user?.role === "viewer";

  const portfolioSites = useMemo(() => {
    if (portfolioScope === "client") {
      return allWebsites.filter((s) => s.client.recordType !== "in_house");
    }
    return allWebsites;
  }, [allWebsites, portfolioScope]);

  const scopeCounts = useMemo(() => {
    const active = portfolioSites.filter((s) => (s.lifecycleStatus ?? "active") === "active").length;
    const stagingClients = portfolioSites.filter((s) => s.canonicalDomain.includes("/")).length;
    const recentlyUpdated = portfolioSites.filter((s) =>
      Boolean(s.lastWorkUpdateAt || s.lastWorkSummary)
    ).length;
    const likelyLeft = portfolioSites.filter((s) => Boolean(s.likelyClientLeft)).length;
    const clientLeft = portfolioSites.filter(
      (s) =>
        s.lifecycleStatus === "client_left" ||
        s.lifecycleStatus === "archived" ||
        s.lifecycleStatus === "paused"
    ).length;
    return {
      active,
      stagingClients,
      recentlyUpdated,
      likelyLeft,
      clientLeft,
      all: portfolioSites.length,
    };
  }, [portfolioSites]);

  const scopedWebsites = useMemo(() => {
    if (scopeTab === "active") {
      return portfolioSites.filter((s) => (s.lifecycleStatus ?? "active") === "active");
    }
    if (scopeTab === "staging_clients") {
      return portfolioSites.filter((s) => s.canonicalDomain.includes("/"));
    }
    if (scopeTab === "recently_updated") {
      return portfolioSites
        .filter((s) => Boolean(s.lastWorkUpdateAt || s.lastWorkSummary))
        .sort((a, b) => {
          const tA = a.lastWorkUpdateAt ? new Date(a.lastWorkUpdateAt).getTime() : 0;
          const tB = b.lastWorkUpdateAt ? new Date(b.lastWorkUpdateAt).getTime() : 0;
          return tB - tA;
        });
    }
    if (scopeTab === "likely_left") {
      return portfolioSites.filter((s) => Boolean(s.likelyClientLeft));
    }
    if (scopeTab === "client_left") {
      return portfolioSites.filter(
        (s) =>
          s.lifecycleStatus === "client_left" ||
          s.lifecycleStatus === "archived" ||
          s.lifecycleStatus === "paused"
      );
    }
    return portfolioSites;
  }, [portfolioSites, scopeTab]);

  const kpiStats = useMemo(() => {
    const total = scopedWebsites.length;
    const up = scopedWebsites.filter((s) => s.statusSummary?.state === "up" || s.healthStatus === "healthy").length;
    const down = scopedWebsites.filter((s) => s.statusSummary?.state === "down" || s.healthStatus === "down").length;
    const securityOrRenewal = scopedWebsites.filter((s) => {
      const sec = getSecurityRisk(s);
      const renewalSoon = s.nearestExpiryDays !== null && s.nearestExpiryDays <= 35;
      return sec.type !== "ok" || renewalSoon;
    }).length;
    const upPct = total > 0 ? Math.round((up / total) * 100) : 0;
    return { total, up, down, securityOrRenewal, upPct };
  }, [scopedWebsites]);

  const filteredWebsites = useMemo(() => {
    const query = q.trim().toLowerCase();
    return scopedWebsites.filter((s) => {
      if (platform !== "all" && s.platform !== platform) return false;
      if (ownership !== "all" && s.ownershipType !== ownership) return false;

      if (quickFilter === "up" && s.statusSummary?.state !== "up" && s.healthStatus !== "healthy") {
        return false;
      }
      if (quickFilter === "down" && s.statusSummary?.state !== "down" && s.healthStatus !== "down") {
        return false;
      }
      if (quickFilter === "warn" && s.statusSummary?.state !== "degraded" && s.healthStatus !== "degraded") {
        return false;
      }
      if (quickFilter === "security") {
        const sec = getSecurityRisk(s);
        const renewalSoon = s.nearestExpiryDays !== null && s.nearestExpiryDays <= 35;
        if (sec.type === "ok" && !renewalSoon) return false;
      }
      if (quickFilter === "renewals") {
        if (s.nearestExpiryDays === null || s.nearestExpiryDays > 35) return false;
      }

      if (audit !== "all") {
        const credSource = s.fieldProvenance?.credentialAudit?.source ?? "";
        const hostStatusSource = s.fieldProvenance?.hostingStatus?.source ?? "";
        if (audit === "rotation_needed" && !credSource.includes("Rotation Required")) return false;
        if (audit === "password_reused" && !credSource.includes("Reused")) return false;
        if (audit === "password_updated" && !credSource.includes("Password Updated")) return false;
        if (audit === "support_issue" && !hostStatusSource.includes("Support issue")) return false;
        if (audit === "close_hosting" && !hostStatusSource.includes("Close/remove")) return false;
        if (audit === "staging" && !s.canonicalDomain.includes("/")) return false;
        if (audit === "cloud_git" && !s.prodEnv && s.dnsProvider !== "AWS Route 53") return false;
      }

      if (query) {
        const hay = [
          s.name,
          s.canonicalDomain,
          s.client.name,
          s.owner?.name ?? "",
          s.hostingAccount?.displayName ?? "",
          s.hostingAccount?.serverName ?? "",
          s.dnsProvider,
          s.registrarName,
          s.publicEndpointIp ?? "",
          s.originIp ?? "",
          s.fieldProvenance?.accountUser?.source ?? "",
          s.statusSummary?.label ?? "",
          s.statusSummary?.detail ?? "",
          s.prodEnv?.repoUrl ?? "",
          ...(s.environments ?? []).map(
            (e) =>
              `${e.repoUrl} ${e.declaredBranch} ${e.awsService} ${e.awsRegion} ${e.providerProjectId} ${e.accountOrTeam}`
          ),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }, [scopedWebsites, q, platform, ownership, quickFilter, audit]);

  const summaryCounts = useMemo(
    () => ({
      totalSites: allWebsites.length,
    }),
    [allWebsites.length]
  );

  const totalPages = Math.max(1, Math.ceil(filteredWebsites.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const pagedWebsites = useMemo(
    () => filteredWebsites.slice(pageStart, pageStart + PAGE_SIZE),
    [filteredWebsites, pageStart]
  );

  function selectQuickFilter(next: QuickFilterKey) {
    setQuickFilter(next);
    setPage(1);
  }

  return (
    <AppShell
      breadcrumbRoot="Operations"
      breadcrumbPage="Client Websites"
      counts={summaryCounts}
      quickSites={allWebsites}
    >
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-[14px] py-[16px] lg:px-[22px]">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[22px] font-bold tracking-[-0.4px] text-white">Client Websites</h1>
            <span className="rounded-lg border border-[#2a2a33] bg-[#161822] px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-300">
              {portfolioScope === "client" ? "Client Sites Only" : "All Websites"}
            </span>
          </div>
          <p className="mt-0.5 text-[13px] text-[#8a8a99]">
            External client websites &amp; WordPress staging installs — separated from company In-House Brands.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/inhouse"
            className="inline-flex h-[36px] items-center gap-1.5 rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-3.5 text-[12px] font-medium text-indigo-200 hover:bg-indigo-500/20 hover:text-white"
          >
            <span>In-House Brands &rarr;</span>
          </Link>
          {canMutate && (
            <>
              <Link
                href="/websites/import"
                className="surface-control inline-flex h-[36px] items-center gap-2 rounded-xl px-3.5 text-[13px] font-medium text-[#dadada] hover:text-white"
              >
                <FileSpreadsheet className="size-4 text-[#8a8a99]" />
                <span>Import CSV/XLSX</span>
              </Link>
              <Link
                href="/websites/new"
                className="btn-primary-violet inline-flex h-[36px] items-center gap-1.5 rounded-xl px-4 text-[13px] font-semibold"
              >
                <Plus className="size-4" />
                <span>Add Client Site</span>
              </Link>
            </>
          )}
        </div>
      </div>

      <div className="bevel-h" />

      <div className="space-y-5 px-[14px] py-[16px] lg:px-[22px]">
        {/* Portfolio Scope Tabs (Active Working vs. Staging vs. Recently Updated vs. Client Left) */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-[#2a2a33] bg-[#161822] p-1.5">
            {(
              [
                { id: "active", label: `Active Working (${scopeCounts.active})` },
                { id: "staging_clients", label: `Client Staging (${scopeCounts.stagingClients})` },
                { id: "recently_updated", label: `Recently Updated (${scopeCounts.recentlyUpdated})` },
                { id: "likely_left", label: `Likely Client Left (${scopeCounts.likelyLeft})` },
                { id: "client_left", label: `Client Left / Archived (${scopeCounts.clientLeft})` },
                {
                  id: "all",
                  label:
                    portfolioScope === "client"
                      ? `All Client Sites (${scopeCounts.all})`
                      : `All (${scopeCounts.all})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setScopeTab(tab.id);
                  setSelectedIds([]);
                  setPage(1);
                }}
                className={`rounded-xl px-3.5 py-1.5 text-xs font-medium transition ${
                  scopeTab === tab.id
                    ? "bg-[#6366f1] text-white shadow-sm"
                    : tab.id === "likely_left" && scopeCounts.likelyLeft > 0
                    ? "text-amber-300 hover:bg-[#0e1017]"
                    : "text-[#9ea3b4] hover:bg-[#0e1017] hover:text-white"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {actionBanner && (
            <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-1.5 text-xs text-indigo-200">
              {actionBanner}
            </div>
          )}
        </div>

        {/* Bulk Action Bar when rows are selected */}
        {canMutate && selectedIds.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-500/40 bg-[#1a1d2b] px-4 py-3 text-xs">
            <div className="flex items-center gap-2 font-semibold text-white">
              <UserX className="size-4 text-indigo-400" />
              <span>{selectedIds.length} website(s) selected</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => runBulkProbe()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
              >
                <RefreshCw className={`size-3.5 ${bulkBusy ? "animate-spin" : ""}`} />
                <span>Re-Check Live Now</span>
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => runBulkLifecycle("client_left")}
                className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 font-medium text-amber-300 hover:bg-amber-500/20 disabled:opacity-50"
              >
                Mark Client Left
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => runBulkLifecycle("archived")}
                className="rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 py-1.5 font-medium text-slate-300 hover:text-white disabled:opacity-50"
              >
                Archive
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => runBulkLifecycle("active")}
                className="rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-3 py-1.5 font-medium text-indigo-300 hover:bg-indigo-500/20 disabled:opacity-50"
              >
                Restore Active
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="px-2 py-1 text-slate-400 hover:text-white"
              >
                Clear
              </button>
            </div>
          </div>
        )}

        {/* 4-Card Interactive KPI Summary Bar */}
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => selectQuickFilter("all")}
            className={`group rounded-2xl p-4 text-left transition-all ${
              quickFilter === "all"
                ? "border-2 border-indigo-500/70 bg-[#181b28]"
                : "border border-[#2a2a33] bg-[#161822] hover:bg-[#1b1f2e]"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a99]">
                Total Portfolio
              </span>
              <span className="rounded-lg bg-indigo-500/10 p-2 text-indigo-400">
                <Layers className="size-4" />
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2.5">
              <span className="text-3xl font-bold text-white">{kpiStats.total}</span>
              <span className="rounded-full bg-indigo-500/10 px-2 py-0.5 text-[11px] font-medium text-indigo-300">
                All domains
              </span>
            </div>
            <p className="mt-2 text-xs text-[#6f7285]">Click to view all managed domains</p>
          </button>

          <button
            type="button"
            onClick={() => selectQuickFilter("up")}
            className={`group rounded-2xl p-4 text-left transition-all ${
              quickFilter === "up"
                ? "border-2 border-emerald-500/70 bg-[#16211e]"
                : "border border-[#2a2a33] bg-[#161822] hover:bg-[#1b1f2e]"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a99]">
                Healthy &amp; Online
              </span>
              <span className="rounded-lg bg-emerald-500/10 p-2 text-emerald-400">
                <CheckCircle2 className="size-4" />
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2.5">
              <span className="text-3xl font-bold text-emerald-400">{kpiStats.up}</span>
              <span className="text-xs font-medium text-[#8a8a99]">
                {kpiStats.upPct}% healthy rate
              </span>
            </div>
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#242736]">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all"
                style={{ width: `${kpiStats.upPct}%` }}
              />
            </div>
          </button>

          <button
            type="button"
            onClick={() => selectQuickFilter("down")}
            className={`group rounded-2xl p-4 text-left transition-all ${
              quickFilter === "down"
                ? "border-2 border-rose-500/70 bg-[#22161b]"
                : "border border-[#2a2a33] bg-[#161822] hover:bg-[#1b1f2e]"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a99]">
                Critical / Down
              </span>
              <span className="rounded-lg bg-rose-500/10 p-2 text-rose-400">
                <AlertTriangle className="size-4" />
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2.5">
              <span className="text-3xl font-bold text-rose-400">{kpiStats.down}</span>
              <span className="rounded-full bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-300">
                DNS · SSL · PHP
              </span>
            </div>
            <p className="mt-2 text-xs text-[#6f7285]">Filter sites requiring urgent recovery</p>
          </button>

          <button
            type="button"
            onClick={() => selectQuickFilter("security")}
            className={`group rounded-2xl p-4 text-left transition-all ${
              quickFilter === "security"
                ? "border-2 border-amber-500/70 bg-[#231f16]"
                : "border border-[#2a2a33] bg-[#161822] hover:bg-[#1b1f2e]"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a99]">
                Security &amp; Renewals
              </span>
              <span className="rounded-lg bg-amber-500/10 p-2 text-amber-400">
                <Lock className="size-4" />
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2.5">
              <span className="text-3xl font-bold text-amber-400">
                {kpiStats.securityOrRenewal}
              </span>
              <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                Action Needed
              </span>
            </div>
            <p className="mt-2 text-xs text-[#6f7285]">Password rotations &amp; &le;35d renewals</p>
          </button>
        </div>

        {/* Search, Filter Chips & Layout Toggle Toolbar */}
        <div className="flex flex-col gap-3 rounded-2xl border border-[#2a2a33] bg-[#161822] p-3.5">
          <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
            <div className="relative flex-1 lg:max-w-xl">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-[#8a8a99]" />
              <input
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
                placeholder="Search domain, Git repo, branch, region, IP, hosting provider, or client..."
                className="w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] py-2 pl-10 pr-4 text-[13px] text-white placeholder-[#6f7285] outline-none transition focus:border-indigo-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "all", label: "All Sites" },
                  { id: "up", label: "Online (UP)" },
                  { id: "down", label: "Down / Errors" },
                  { id: "warn", label: "Warn / WAF" },
                  { id: "security", label: "Security Risk" },
                  { id: "renewals", label: "Renewing Soon" },
                ] as const
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => selectQuickFilter(chip.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    quickFilter === chip.id
                      ? "bg-indigo-600 text-white"
                      : "border border-[#2a2a33] bg-[#0e1017] text-[#9ea3b4] hover:text-white"
                  }`}
                >
                  {chip.label}
                </button>
              ))}

              <div className="mx-1 hidden h-5 w-px bg-[#2a2a33] sm:block" />

              <div className="flex items-center rounded-lg border border-[#2a2a33] bg-[#0e1017] p-0.5">
                <button
                  type="button"
                  onClick={() => setLayoutMode("table")}
                  title="Table View"
                  aria-label="Table View"
                  className={`rounded-md p-1.5 transition ${
                    layoutMode === "table"
                      ? "bg-[#252836] text-white"
                      : "text-[#8a8a99] hover:text-white"
                  }`}
                >
                  <Table2 className="size-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setLayoutMode("grid")}
                  title="Card Grid View"
                  aria-label="Card Grid View"
                  className={`rounded-md p-1.5 transition ${
                    layoutMode === "grid"
                      ? "bg-[#252836] text-white"
                      : "text-[#8a8a99] hover:text-white"
                  }`}
                >
                  <LayoutGrid className="size-4" />
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-[#232632] pt-2.5">
            <select
              aria-label="Filter by platform"
              value={platform}
              onChange={(e) => {
                setPlatform(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2.5 py-1.5 text-xs text-[#dadada] outline-none"
            >
              <option value="all">Platform: All</option>
              <option value="wordpress">WordPress</option>
              <option value="shopify">Shopify</option>
              <option value="custom">Custom</option>
              <option value="other">Other</option>
            </select>

            <select
              aria-label="Filter by ownership"
              value={ownership}
              onChange={(e) => {
                setOwnership(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2.5 py-1.5 text-xs text-[#dadada] outline-none"
            >
              <option value="all">Ownership: All</option>
              <option value="company_managed">Company managed</option>
              <option value="client_owned">Client owned</option>
              <option value="shared">Shared</option>
            </select>

            <select
              aria-label="Filter by portfolio type"
              value={portfolioScope}
              onChange={(e) => {
                setPortfolioScope(e.target.value as "client" | "all");
                setSelectedIds([]);
                setPage(1);
              }}
              className="rounded-lg border border-indigo-500/35 bg-[#0e1017] px-2.5 py-1.5 text-xs font-medium text-indigo-200 outline-none"
            >
              <option value="client">Portfolio: Client Sites Only</option>
              <option value="all">Portfolio: All Websites (incl. In-House)</option>
            </select>

            <select
              aria-label="Filter by audit or source"
              value={audit}
              onChange={(e) => {
                setAudit(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2.5 py-1.5 text-xs text-[#dadada] outline-none"
            >
              <option value="all">Audit / Source: All</option>
              <option value="rotation_needed">Password Rotation Needed</option>
              <option value="password_reused">Reused Password Alert</option>
              <option value="password_updated">Password Updated (Sheet 1)</option>
              <option value="support_issue">Support Issues</option>
              <option value="close_hosting">Close / Remove Hosting</option>
              <option value="staging">Staging WordPress Sites</option>
              <option value="cloud_git">AWS / Vercel / Git Deployed</option>
            </select>

            {(q ||
              platform !== "all" ||
              ownership !== "all" ||
              quickFilter !== "all" ||
              audit !== "all" ||
              portfolioScope !== "client") && (
              <button
                type="button"
                onClick={() => {
                  setQ("");
                  setPlatform("all");
                  setOwnership("all");
                  setQuickFilter("all");
                  setAudit("all");
                  setPortfolioScope("client");
                  setPage(1);
                }}
                className="ml-auto text-xs text-indigo-400 hover:underline"
              >
                Reset filters ({filteredWebsites.length} matched)
              </button>
            )}
          </div>
        </div>

        {/* Content */}
        {loading ? (
          <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] py-12 text-center text-[13px] text-[#8a8a99]">
            Loading registry...
          </div>
        ) : filteredWebsites.length === 0 ? (
          <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-8 text-center text-[13px] text-[#8a8a99]">
            No websites matched your search filters.
          </div>
        ) : (
          <>
            {layoutMode === "table" ? (
              <>
                {/* Desktop Scannable 6-Col Table */}
                <div className="hidden overflow-hidden rounded-2xl border border-[#2a2a33] bg-[#161822] shadow-xl md:block">
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left">
                      <thead>
                        <tr className="border-b border-[#252836] bg-[#10121b] text-[11px] font-semibold uppercase tracking-wider text-[#8a8a99]">
                          {canMutate && (
                            <th className="w-10 py-3.5 pl-4 pr-1">
                              <input
                                type="checkbox"
                                aria-label="Select visible websites"
                                checked={
                                  pagedWebsites.length > 0 &&
                                  pagedWebsites.every((s) => selectedIds.includes(s.id))
                                }
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedIds((prev) =>
                                      Array.from(new Set([...prev, ...pagedWebsites.map((s) => s.id)]))
                                    );
                                  } else {
                                    const pageIds = new Set(pagedWebsites.map((s) => s.id));
                                    setSelectedIds((prev) => prev.filter((id) => !pageIds.has(id)));
                                  }
                                }}
                                className="size-3.5 rounded border-[#3c3f52] bg-[#0e1017] accent-indigo-500"
                              />
                            </th>
                          )}
                          <th className="py-3.5 pl-5 pr-3">Domain &amp; Portfolio</th>
                          <th className="px-3 py-3.5">Health &amp; Speed</th>
                          <th className="px-3 py-3.5">Platform &amp; Security</th>
                          <th className="px-3 py-3.5">Hosting &amp; Infra</th>
                          <th className="px-3 py-3.5">Renewal</th>
                          <th className="py-3.5 pl-3 pr-5 text-right">Quick Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#222532] text-sm">
                        {pagedWebsites.map((s) => {
                          const isUp = s.statusSummary?.state === "up" || s.healthStatus === "healthy";
                          const isWarn = s.statusSummary?.state === "degraded" || s.healthStatus === "degraded";
                          const sec = getSecurityRisk(s);
                          const accountUser = s.fieldProvenance?.accountUser?.source ?? "";
                          const perfScore = s.latestPerf?.performanceScore;
                          const ttfbMs = s.latestPerf?.ttfbMs;

                          return (
                              <tr
                              key={s.id}
                              onClick={() => router.push(`/websites/${s.id}`)}
                              className="group cursor-pointer transition hover:bg-[#1c2132]"
                            >
                              {canMutate && (
                                <td
                                  className="py-3.5 pl-4 pr-1"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <input
                                    type="checkbox"
                                    aria-label={`Select ${s.canonicalDomain}`}
                                    checked={selectedIds.includes(s.id)}
                                    onChange={(e) => {
                                      if (e.target.checked) {
                                        setSelectedIds((prev) => [...prev, s.id]);
                                      } else {
                                        setSelectedIds((prev) => prev.filter((id) => id !== s.id));
                                      }
                                    }}
                                    className="size-3.5 rounded border-[#3c3f52] bg-[#0e1017] accent-indigo-500"
                                  />
                                </td>
                              )}
                              <td className="py-3.5 pl-5 pr-3">
                                <div className="flex items-center gap-3">
                                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#323648] bg-[#1d2130] text-xs font-bold text-indigo-300 transition group-hover:border-indigo-500/50">
                                    {getDomainInitials(s.canonicalDomain)}
                                  </div>
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="truncate font-mono text-[13px] font-semibold text-white transition group-hover:text-indigo-300">
                                        {s.canonicalDomain}
                                      </span>
                                      {s.likelyClientLeft && (
                                        <span
                                          title={s.likelyClientLeftReason}
                                          className="rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300"
                                        >
                                          Likely Left
                                        </span>
                                      )}
                                      {s.lifecycleStatus && s.lifecycleStatus !== "active" && (
                                        <span className="rounded-md border border-slate-600/40 bg-slate-700/30 px-1.5 py-0.5 text-[10px] font-semibold capitalize text-slate-300">
                                          {s.lifecycleStatus.replace("_", " ")}
                                        </span>
                                      )}
                                    </div>
                                    <div className="mt-0.5 truncate text-xs text-[#8a8a99]">
                                      {s.client.name}{" "}
                                      <span className="text-[#565a6e]">·</span>{" "}
                                      <span className="capitalize text-[#7c8094]">
                                        {s.ownershipType.replace("_", " ")}
                                      </span>
                                    </div>
                                    {s.lastWorkSummary && (
                                      <div className="mt-0.5 max-w-[260px] truncate text-[11px] text-indigo-300">
                                        Updated: {s.lastWorkSummary}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </td>

                              <td className="px-3 py-3.5" title={s.statusSummary?.detail}>
                                <span
                                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                                    isUp
                                      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-400"
                                      : isWarn
                                      ? "border-amber-500/25 bg-amber-500/10 text-amber-300"
                                      : "border-rose-500/25 bg-rose-500/10 text-rose-400"
                                  }`}
                                >
                                  <span
                                    className={`h-1.5 w-1.5 rounded-full ${
                                      isUp ? "bg-emerald-400" : isWarn ? "bg-amber-400" : "bg-rose-400"
                                    }`}
                                  />
                                  {s.statusSummary?.label ?? s.healthStatus}
                                </span>
                                {isUp && perfScore != null ? (
                                  <div className="mt-1 flex items-center gap-2 font-mono text-[11px]">
                                    <span className="text-[#9ea3b4]">
                                      {ttfbMs ? `${ttfbMs}ms TTFB` : "Verified"}
                                    </span>
                                    <span
                                      className={`font-semibold ${
                                        perfScore >= 80
                                          ? "text-emerald-400"
                                          : perfScore >= 50
                                          ? "text-amber-300"
                                          : "text-rose-400"
                                      }`}
                                    >
                                      {perfScore}%
                                    </span>
                                  </div>
                                ) : s.statusSummary?.detail ? (
                                  <div className="mt-1 max-w-[200px] truncate text-[11px] text-rose-300/80">
                                    {s.statusSummary.detail}
                                  </div>
                                ) : null}
                              </td>

                              <td className="px-3 py-3.5">
                                <div className="text-xs font-medium capitalize text-[#ededed]">
                                  {s.platformDetail || s.platform}
                                </div>
                                {sec.type === "danger" ? (
                                  <span className="mt-1 inline-flex items-center gap-1 rounded-md border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                                    <AlertTriangle className="size-3" />
                                    {sec.label}
                                  </span>
                                ) : sec.type === "warning" ? (
                                  <span className="mt-1 inline-flex items-center gap-1 rounded-md border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                                    <KeyRound className="size-3" />
                                    {sec.label}
                                  </span>
                                ) : (
                                  <span className="mt-1 inline-flex items-center gap-1 text-[11px] text-emerald-400">
                                    <CheckCircle2 className="size-3" />
                                    Audited
                                  </span>
                                )}
                              </td>

                              <td className="px-3 py-3.5">
                                {(() => {
                                  const envWithRepo =
                                    (s.environments ?? []).find((e) => Boolean(e.repoUrl)) ?? null;
                                  const envWithRegion =
                                    (s.environments ?? []).find((e) => Boolean(e.awsRegion || e.awsService)) ??
                                    s.prodEnv;
                                  const regionText = envWithRegion?.awsRegion || "";
                                  const svcText = envWithRegion?.awsService || "";
                                  const ipText = s.publicEndpointIp || s.originIp || "";
                                  const ipInfo = classifyEndpointIp({
                                    publicEndpointIp: s.publicEndpointIp,
                                    originIp: s.originIp,
                                    dnsProvider: s.dnsProvider,
                                    hostingProvider: s.hostingAccount?.provider,
                                    environments: s.environments,
                                    resolvedIps: extractResolvedIps({
                                      provenanceSource: s.fieldProvenance?.publicEndpointIp?.source,
                                      checkEvidence: s.latestCheck?.evidence,
                                      fallbackIp: ipText,
                                    }),
                                  });
                                  const isDirectUpload =
                                    !envWithRepo &&
                                    (s.environments ?? []).some(
                                      (e) => e.providerType === "aws_amplify" && !e.repoUrl
                                    );
                                  return (
                                    <div className="space-y-1">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="max-w-[190px] truncate text-xs font-medium text-[#dadada]">
                                          {s.hostingAccount?.displayName ?? "Unlinked"}
                                        </span>
                                        {regionText && (
                                          <span className="rounded border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-300">
                                            {regionText}
                                          </span>
                                        )}
                                      </div>
                                      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-[#7c8094]">
                                        <span className="max-w-[200px] truncate">
                                          {ipText ? `${ipText} · ` : ""}
                                          {accountUser || s.dnsProvider || s.registrarName || "—"}
                                        </span>
                                        {ipText && ipInfo.kind !== "unresolved" && (
                                          <span
                                            title={ipInfo.tooltip}
                                            className={`rounded border px-1.5 py-0.2 font-sans text-[9.5px] font-semibold ${
                                              ipInfo.kind === "cdn_rotating"
                                                ? "border-sky-500/30 bg-sky-500/15 text-sky-300"
                                                : ipInfo.kind === "static_origin"
                                                ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
                                                : "border-[#2a2a33] bg-[#0e1017] text-slate-400"
                                            }`}
                                          >
                                            {ipInfo.shortBadge}
                                          </span>
                                        )}
                                      </div>
                                      {envWithRepo ? (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            launch(s.id, "repo", envWithRepo.repoUrl);
                                          }}
                                          title={envWithRepo.repoUrl}
                                          className="inline-flex max-w-[245px] items-center gap-1 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300 hover:bg-indigo-500/20 hover:text-white"
                                        >
                                          <GitBranch className="size-2.5 shrink-0" />
                                          <span className="truncate">
                                            {shortRepoLabel(envWithRepo.repoUrl)}
                                          </span>
                                          <span className="shrink-0 text-emerald-300">
                                            @{envWithRepo.declaredBranch || "main"}
                                          </span>
                                          <ExternalLink className="size-2.5 shrink-0" />
                                        </button>
                                      ) : isDirectUpload ? (
                                        <span className="inline-block rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300">
                                          Direct HTML Upload ({svcText || "Amplify"})
                                        </span>
                                      ) : svcText ? (
                                        <span className="inline-block rounded border border-[#2a2a33] bg-[#0e1017] px-1.5 py-0.5 text-[10px] text-[#9ea3b4]">
                                          {svcText}
                                        </span>
                                      ) : null}
                                    </div>
                                  );
                                })()}
                              </td>

                              <td className="px-3 py-3.5">
                                {s.nearestExpiryDays === null ? (
                                  <span className="text-xs text-[#6f7285]">Unknown</span>
                                ) : s.nearestExpiryDays < 0 ? (
                                  <span className="rounded-lg border border-rose-500/25 bg-rose-500/10 px-2 py-1 text-xs font-semibold text-rose-300">
                                    Expired ({Math.abs(s.nearestExpiryDays)}d ago)
                                  </span>
                                ) : s.nearestExpiryDays <= 35 ? (
                                  <span className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-2 py-1 text-xs font-semibold text-amber-300">
                                    {s.nearestExpiryDays}d left
                                  </span>
                                ) : (
                                  <span className="text-xs font-medium text-[#c8ccd8]">
                                    {s.nearestExpiryDays}d left
                                  </span>
                                )}
                              </td>

                              <td
                                className="py-3.5 pl-3 pr-5 text-right"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="inline-flex items-center gap-1.5">
                                  {canMutate && (
                                    <button
                                      type="button"
                                      disabled={probingId === s.id}
                                      title="Re-check live health & speed now"
                                      aria-label={`Re-check ${s.canonicalDomain}`}
                                      onClick={() => probeSingleSite(s.id, s.canonicalDomain)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2 py-1 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
                                    >
                                      <RefreshCw
                                        className={`size-3 ${probingId === s.id ? "animate-spin" : ""}`}
                                      />
                                      <span className="hidden xl:inline">Check</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => launch(s.id, "site", s.canonicalUrl)}
                                    className="rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2.5 py-1 text-xs font-medium text-[#dadada] transition hover:bg-[#232736] hover:text-white"
                                  >
                                    Site
                                  </button>
                                  {!isViewer && s.adminUrl && (
                                    <button
                                      type="button"
                                      onClick={() => launch(s.id, "admin", s.adminUrl)}
                                      className="rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2.5 py-1 text-xs font-medium text-[#dadada] transition hover:bg-[#232736] hover:text-white"
                                    >
                                      Admin
                                    </button>
                                  )}
                                  {!isViewer &&
                                    (() => {
                                      const repoUrl =
                                        s.prodEnv?.repoUrl ||
                                        (s.environments ?? []).find((e) => Boolean(e.repoUrl))
                                          ?.repoUrl;
                                      if (!repoUrl) return null;
                                      return (
                                        <button
                                          type="button"
                                          onClick={() => launch(s.id, "repo", repoUrl)}
                                          title={repoUrl}
                                          className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2 py-1 text-xs font-medium text-indigo-300 transition hover:bg-indigo-500/20 hover:text-white"
                                        >
                                          <GitBranch className="size-3" />
                                          <span>Git</span>
                                        </button>
                                      );
                                    })()}
                                  {!isViewer && s.hostingAccount?.portalUrl && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        launch(s.id, "hosting", s.hostingAccount!.portalUrl)
                                      }
                                      className="rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2.5 py-1 text-xs font-medium text-[#dadada] transition hover:bg-[#232736] hover:text-white"
                                    >
                                      Host
                                    </button>
                                  )}
                                  <Link
                                    href={`/websites/${s.id}`}
                                    aria-label={`Inspect ${s.canonicalDomain}`}
                                    className="rounded-lg border border-indigo-500/25 bg-indigo-500/10 p-1.5 text-indigo-400 transition hover:bg-indigo-600 hover:text-white"
                                  >
                                    <ChevronRight className="size-3.5" />
                                  </Link>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Mobile Cards when Table Mode active on < md screens */}
                <div className="space-y-3 md:hidden">
                  {pagedWebsites.map((s) => {
                    const isUp = s.statusSummary?.state === "up" || s.healthStatus === "healthy";
                    const isWarn = s.statusSummary?.state === "degraded" || s.healthStatus === "degraded";
                    const sec = getSecurityRisk(s);
                    return (
                      <div
                        key={s.id}
                        onClick={() => router.push(`/websites/${s.id}`)}
                        className="cursor-pointer rounded-2xl border border-[#2a2a33] bg-[#161822] p-4"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="truncate font-mono text-sm font-bold text-white">
                              {s.canonicalDomain}
                            </div>
                            <div className="text-xs text-[#8a8a99]">{s.client.name}</div>
                          </div>
                          <span
                            className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                              isUp
                                ? "bg-emerald-500/10 text-emerald-400"
                                : isWarn
                                ? "bg-amber-500/10 text-amber-300"
                                : "bg-rose-500/10 text-rose-400"
                            }`}
                          >
                            {s.statusSummary?.label ?? s.healthStatus}
                          </span>
                        </div>
                        <div className="mt-2.5 flex items-center justify-between text-xs text-[#9ea3b4]">
                          <span>{sec.label}</span>
                          <span className="text-indigo-400">Inspect &rarr;</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              /* Card Grid View */
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {pagedWebsites.map((s) => {
                  const isUp = s.statusSummary?.state === "up" || s.healthStatus === "healthy";
                  const isWarn = s.statusSummary?.state === "degraded" || s.healthStatus === "degraded";
                  const sec = getSecurityRisk(s);
                  const perfScore = s.latestPerf?.performanceScore;
                  const ttfbMs = s.latestPerf?.ttfbMs;

                  return (
                    <div
                      key={s.id}
                      onClick={() => router.push(`/websites/${s.id}`)}
                      className="flex cursor-pointer flex-col justify-between gap-4 rounded-2xl border border-[#2a2a33] bg-[#161822] p-5 transition hover:border-indigo-500/40 hover:bg-[#1b1f2e]"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#323648] bg-[#1d2130] text-xs font-bold text-indigo-300">
                            {getDomainInitials(s.canonicalDomain)}
                          </div>
                          <div className="min-w-0">
                            <div className="truncate font-mono text-sm font-bold text-white">
                              {s.canonicalDomain}
                            </div>
                            <div className="mt-0.5 truncate text-xs text-[#8a8a99]">
                              {s.client.name}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            isUp
                              ? "bg-emerald-500/10 text-emerald-400"
                              : isWarn
                              ? "bg-amber-500/10 text-amber-300"
                              : "bg-rose-500/10 text-rose-400"
                          }`}
                        >
                          {s.statusSummary?.label ?? s.healthStatus}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 rounded-xl border border-[#252836] bg-[#0e1017] p-3 text-xs">
                        <div>
                          <span className="block text-[11px] text-[#7c8094]">Performance</span>
                          <span className="font-semibold text-[#ededed]">
                            {isUp && perfScore != null
                              ? `${perfScore}% (${ttfbMs ?? "—"}ms)`
                              : s.statusSummary?.detail?.slice(0, 32) || "Offline"}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[11px] text-[#7c8094]">Renewal</span>
                          <span
                            className={`font-semibold ${
                              s.nearestExpiryDays === null
                                ? "text-[#7c8094]"
                                : s.nearestExpiryDays < 0
                                ? "text-rose-400"
                                : s.nearestExpiryDays <= 35
                                ? "text-amber-300"
                                : "text-[#ededed]"
                            }`}
                          >
                            {s.nearestExpiryDays === null
                              ? "Unknown"
                              : s.nearestExpiryDays < 0
                              ? `Expired (${Math.abs(s.nearestExpiryDays)}d ago)`
                              : `${s.nearestExpiryDays}d left`}
                          </span>
                        </div>
                        <div className="col-span-2 border-t border-[#1e212e] pt-2">
                          <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                            <span className="truncate text-[#9ea3b4]">
                              {s.hostingAccount?.displayName ?? "Unlinked"}
                            </span>
                            {(s.prodEnv?.awsRegion || s.publicEndpointIp || s.originIp) && (
                              <span className="font-mono text-indigo-300">
                                {s.publicEndpointIp || s.originIp}
                                {s.prodEnv?.awsRegion ? ` · ${s.prodEnv.awsRegion}` : ""}
                              </span>
                            )}
                          </div>
                          {(() => {
                            const repoEnv =
                              (s.environments ?? []).find((e) => Boolean(e.repoUrl)) ?? null;
                            if (!repoEnv) return null;
                            return (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  launch(s.id, "repo", repoEnv.repoUrl);
                                }}
                                className="mt-1.5 inline-flex max-w-full items-center gap-1 rounded bg-indigo-500/10 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300 hover:bg-indigo-500/20"
                              >
                                <GitBranch className="size-2.5 shrink-0" />
                                <span className="truncate">
                                  {shortRepoLabel(repoEnv.repoUrl)} @{repoEnv.declaredBranch || "main"}
                                </span>
                                <ExternalLink className="size-2.5 shrink-0" />
                              </button>
                            );
                          })()}
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-0.5 text-xs">
                        <span
                          className={`font-medium ${
                            sec.type === "ok" ? "text-emerald-400" : "text-amber-300"
                          }`}
                        >
                          {sec.label}
                        </span>
                        <span className="font-semibold text-indigo-400">Inspect &rarr;</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Pagination Bar */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#252836] pt-3 text-[12px] text-[#8a8a99]">
              <div>
                Showing {pageStart + 1}–{Math.min(pageStart + PAGE_SIZE, filteredWebsites.length)} of{" "}
                {filteredWebsites.length} websites
              </div>
              {totalPages > 1 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="rounded-lg border border-[#2a2a33] bg-[#161822] px-3 py-1 text-[11px] text-[#dadada] disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <span className="text-[11px] text-[#a0a0b0]">
                    Page {safePage} of {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="rounded-lg border border-[#2a2a33] bg-[#161822] px-3 py-1 text-[11px] text-[#dadada] disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
