"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Building2,
  Check,
  Cloud,
  Copy,
  ExternalLink,
  GitBranch,
  LayoutGrid,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Server,
  Table2,
  X,
} from "lucide-react";
import { AppShell, type ShellUser } from "@/components/shell/AppShell";
import { classifyEndpointIp, extractResolvedIps } from "@/lib/ipClassification";
import {
  EnvEditorModal,
  type EnvEditorSiteTarget,
  type HostingAccountOption,
} from "@/components/infra/EnvEditorModal";

interface BrandClientItem {
  id: number;
  name: string;
  slug: string;
  recordType: "client" | "in_house";
  niche: string;
  audience: string;
  accessGroup: string;
  isRestricted: boolean;
}

interface EnvItem {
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
  deploymentPortalUrl: string;
  connectionStatus: string;
}

interface InHouseSiteItem {
  id: number;
  clientId: number;
  name: string;
  canonicalDomain: string;
  canonicalUrl: string;
  platform: string;
  platformDetail: string;
  ownershipType: string;
  healthStatus: string;
  lifecycleStatus?: string;
  dnsProvider: string;
  registrarName: string;
  publicEndpointIp: string;
  originIp: string;
  hostingAccountId: number | null;
  statusSummary?: { state?: string; label?: string; detail?: string };
  latestCheck?: { evidence?: Record<string, unknown> } | null;
  fieldProvenance?: Record<string, { source: string; checkedAt: string; status: string }>;
  client?: { id: number; name: string; recordType: "client" | "in_house" };
  hostingAccount?: {
    id: number;
    displayName: string;
    provider: string;
    serverName?: string;
    accountIdentifier?: string;
    portalUrl?: string;
  } | null;
  prodEnv?: EnvItem | null;
  environments?: EnvItem[];
}

function isSiteUp(w: InHouseSiteItem): boolean {
  return w.statusSummary?.state === "up" || w.healthStatus === "healthy";
}

function isSiteDown(w: InHouseSiteItem): boolean {
  return w.statusSummary?.state === "down" || w.healthStatus === "down";
}

function isSiteWarn(w: InHouseSiteItem): boolean {
  return w.statusSummary?.state === "degraded" || w.healthStatus === "degraded";
}

function shortRepoLabel(repoUrl: string): string {
  return (
    repoUrl.replace(/^https?:\/\/(github\.com|gitlab\.com|bitbucket\.org)\//i, "").replace(/\/+$/, "") ||
    repoUrl
  );
}

function isWhmInfraServer(w: InHouseSiteItem): boolean {
  return (
    w.canonicalDomain.endsWith(".pulse-force.com") &&
    w.canonicalDomain !== "form.pulse-force.com"
  );
}

function getSiteRegionLabel(w: InHouseSiteItem): string {
  const envs = w.environments ?? [];
  const envWithRegion = envs.find((e) => e.awsRegion);
  const envWithSvc = envs.find((e) => e.awsService);
  if (envWithSvc && envWithRegion) return `${envWithSvc.awsService} · ${envWithRegion.awsRegion}`;
  if (envWithRegion) return envWithRegion.awsRegion;
  if (envWithSvc) return envWithSvc.awsService;
  if (w.hostingAccount?.provider === "vercel") return "Vercel Edge · iad1";
  if (w.dnsProvider === "AWS Route 53") return "AWS Route 53 (Global DNS)";
  if (w.hostingAccount?.serverName) return w.hostingAccount.serverName;
  return w.dnsProvider || "Custom Infra";
}

export default function InHouseBrandsPage() {
  const [brands, setBrands] = useState<BrandClientItem[]>([]);
  const [sites, setSites] = useState<InHouseSiteItem[]>([]);
  const [hostingAccounts, setHostingAccounts] = useState<HostingAccountOption[]>([]);
  const [user, setUser] = useState<ShellUser | null>(null);
  const [loading, setLoading] = useState(true);

  const [viewMode, setViewMode] = useState<"brands" | "matrix">("brands");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeOnly, setActiveOnly] = useState(true);

  const [brandFilter, setBrandFilter] = useState<
    "all" | "has_git" | "aws_vercel" | "outages" | "hide_whm"
  >("all");
  const [matrixFilter, setMatrixFilter] = useState<
    | "brand_sites"
    | "all"
    | "has_git"
    | "aws_amplify"
    | "vercel"
    | "ec2_lightsail"
    | "route53_only"
    | "whm_servers"
    | "missing_git"
  >("brand_sites");
  const [selectedBrandId, setSelectedBrandId] = useState<string>("all");

  const [showNewBrand, setShowNewBrand] = useState(false);
  const [newName, setNewName] = useState("");
  const [newNiche, setNewNiche] = useState("");
  const [newAudience, setNewAudience] = useState("Internal Brand Customers");
  const [formError, setFormError] = useState("");

  const [banner, setBanner] = useState("");
  const [copiedKey, setCopiedKey] = useState("");
  const [probingId, setProbingId] = useState<number | null>(null);
  const [editorTarget, setEditorTarget] = useState<EnvEditorSiteTarget | null>(null);

  async function load() {
    const [meRes, cRes, wRes, sRes] = await Promise.all([
      fetch("/api/auth/me"),
      fetch("/api/clients", { cache: "no-store" }),
      fetch("/api/websites?recordType=in_house", { cache: "no-store" }),
      fetch("/api/settings", { cache: "no-store" }),
    ]);
    if (meRes.ok) setUser((await meRes.json()).user ?? null);
    if (cRes.ok) {
      const allClients = ((await cRes.json()).clients ?? []) as BrandClientItem[];
      setBrands(allClients.filter((c) => c.recordType === "in_house"));
    }
    if (wRes.ok) setSites((await wRes.json()).websites ?? []);
    if (sRes.ok) setHostingAccounts((await sRes.json()).hostingAccounts ?? []);
    setLoading(false);
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch("/api/auth/me").then((r) => (r.ok ? r.json() : null)),
      fetch("/api/clients", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/websites?recordType=in_house", { cache: "no-store" }).then((r) =>
        r.ok ? r.json() : null
      ),
      fetch("/api/settings", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([me, c, w, s]) => {
        if (!active) return;
        if (me?.user) setUser(me.user);
        if (c?.clients) {
          setBrands(
            (c.clients as BrandClientItem[]).filter((item) => item.recordType === "in_house")
          );
        }
        if (w?.websites) setSites(w.websites);
        if (s?.hostingAccounts) setHostingAccounts(s.hostingAccounts);
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const canMutate = user ? user.role === "admin" || user.role === "developer" : false;

  async function createBrand(e: React.FormEvent) {
    e.preventDefault();
    setFormError("");
    const res = await fetch("/api/clients", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: newName,
        recordType: "in_house",
        niche: newNiche,
        audience: newAudience,
        accessGroup: "inhouse_brands",
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFormError(data.error || "Failed creating In-House Brand");
      return;
    }
    setBanner(`Created new In-House Brand "${newName}".`);
    setNewName("");
    setNewNiche("");
    setShowNewBrand(false);
    await load();
  }

  async function probeSite(siteId: number, domain: string) {
    setProbingId(siteId);
    setBanner("");
    try {
      const res = await fetch(`/api/websites/${siteId}/probe`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ runPerformance: true }),
      });
      const payload = await res.json().catch(() => ({}));
      if (res.ok) {
        const outcome = payload?.probe?.outcome ?? "checked";
        setBanner(
          `Live check complete for ${domain}: ${outcome === "up" ? "UP (Online)" : outcome.toUpperCase()}.`
        );
      } else {
        setBanner(payload?.error || `Failed checking ${domain}`);
      }
      await load();
    } finally {
      setProbingId(null);
    }
  }

  function copyValue(key: string, val: string) {
    navigator.clipboard?.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(""), 1600);
  }

  function openEditorForSite(w: InHouseSiteItem, preferredEnv?: EnvItem | null) {
    const targetEnv = preferredEnv ?? w.prodEnv ?? w.environments?.[0] ?? null;
    setEditorTarget({
      websiteId: w.id,
      domain: w.canonicalDomain,
      canonicalUrl: w.canonicalUrl,
      hostingAccountId: w.hostingAccountId ?? w.hostingAccount?.id ?? null,
      publicEndpointIp: w.publicEndpointIp,
      originIp: w.originIp,
      dnsProvider: w.dnsProvider,
      env: targetEnv
        ? {
            id: targetEnv.id,
            envType: targetEnv.envType,
            url: targetEnv.url,
            repoUrl: targetEnv.repoUrl,
            providerType: targetEnv.providerType,
            providerProjectId: targetEnv.providerProjectId,
            accountOrTeam: targetEnv.accountOrTeam,
            awsService: targetEnv.awsService,
            awsRegion: targetEnv.awsRegion,
            declaredBranch: targetEnv.declaredBranch,
            deploymentPortalUrl: targetEnv.deploymentPortalUrl,
          }
        : null,
    });
  }

  const visibleSites = useMemo(
    () =>
      activeOnly ? sites.filter((s) => (s.lifecycleStatus ?? "active") === "active") : sites,
    [sites, activeOnly]
  );

  const brandById = useMemo(() => new Map(brands.map((b) => [b.id, b])), [brands]);

  const sitesByBrand = useMemo(
    () =>
      visibleSites.reduce<Record<number, InHouseSiteItem[]>>((acc, w) => {
        if (!acc[w.clientId]) acc[w.clientId] = [];
        acc[w.clientId].push(w);
        return acc;
      }, {}),
    [visibleSites]
  );

  const stats = useMemo(() => {
    const totalSites = visibleSites.length;
    const upSites = visibleSites.filter(isSiteUp).length;
    const uptimePct = totalSites > 0 ? Math.round((upSites / totalSites) * 100) : 100;
    const hasGit = visibleSites.filter((w) => (w.environments ?? []).some((e) => Boolean(e.repoUrl))).length;
    const amplify = visibleSites.filter((w) =>
      (w.environments ?? []).some((e) => e.providerType === "aws_amplify")
    ).length;
    const vercel = visibleSites.filter((w) =>
      (w.environments ?? []).some((e) => e.providerType === "vercel")
    ).length;
    const ec2Lightsail = visibleSites.filter((w) =>
      (w.environments ?? []).some(
        (e) => e.awsService === "AWS EC2" || e.awsService === "AWS Lightsail"
      )
    ).length;
    const whm = visibleSites.filter(isWhmInfraServer).length;
    const brandSites = totalSites - whm;
    const route53Only = visibleSites.filter(
      (w) => w.dnsProvider === "AWS Route 53" && (w.environments?.length ?? 0) === 0
    ).length;
    const missingGit = visibleSites.filter(
      (w) => !isWhmInfraServer(w) && !(w.environments ?? []).some((e) => Boolean(e.repoUrl))
    ).length;
    return {
      totalSites,
      upSites,
      uptimePct,
      hasGit,
      amplify,
      vercel,
      ec2Lightsail,
      whm,
      brandSites,
      route53Only,
      missingGit,
    };
  }, [visibleSites]);

  const filteredBrands = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...brands]
      .filter((b) => {
        const bSites = sitesByBrand[b.id] ?? [];
        if (brandFilter === "has_git" && !bSites.some((w) => (w.environments ?? []).some((e) => Boolean(e.repoUrl)))) {
          return false;
        }
        if (
          brandFilter === "aws_vercel" &&
          !bSites.some((w) =>
            (w.environments ?? []).some(
              (e) =>
                e.providerType === "aws_amplify" ||
                e.providerType === "vercel" ||
                e.awsService === "AWS EC2" ||
                e.awsService === "AWS Lightsail"
            )
          )
        ) {
          return false;
        }
        if (brandFilter === "outages" && !bSites.some(isSiteDown)) return false;
        if (brandFilter === "hide_whm" && bSites.length > 0 && bSites.every(isWhmInfraServer)) {
          return false;
        }
        if (!q) return true;
        return (
          b.name.toLowerCase().includes(q) ||
          b.niche.toLowerCase().includes(q) ||
          bSites.some((w) =>
            [
              w.canonicalDomain,
              w.publicEndpointIp,
              w.originIp,
              w.hostingAccount?.displayName ?? "",
              w.fieldProvenance?.route53Zone?.source ?? "",
              ...(w.environments ?? []).map(
                (e) => `${e.repoUrl} ${e.declaredBranch} ${e.awsService} ${e.awsRegion}`
              ),
            ]
              .join(" ")
              .toLowerCase()
              .includes(q)
          )
        );
      })
      .sort((a, b) => {
        const aRepos = (sitesByBrand[a.id] ?? []).filter((w) =>
          (w.environments ?? []).some((e) => Boolean(e.repoUrl))
        ).length;
        const bRepos = (sitesByBrand[b.id] ?? []).filter((w) =>
          (w.environments ?? []).some((e) => Boolean(e.repoUrl))
        ).length;
        if (bRepos !== aRepos) return bRepos - aRepos;
        return (sitesByBrand[b.id]?.length ?? 0) - (sitesByBrand[a.id]?.length ?? 0);
      });
  }, [brands, sitesByBrand, brandFilter, searchQuery]);

  const filteredMatrixSites = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleSites
      .filter((w) => {
        if (selectedBrandId !== "all" && String(w.clientId) !== selectedBrandId) return false;
        const envs = w.environments ?? [];
        if (matrixFilter === "brand_sites" && isWhmInfraServer(w)) return false;
        if (matrixFilter === "has_git" && !envs.some((e) => Boolean(e.repoUrl))) return false;
        if (matrixFilter === "aws_amplify" && !envs.some((e) => e.providerType === "aws_amplify")) {
          return false;
        }
        if (matrixFilter === "vercel" && !envs.some((e) => e.providerType === "vercel")) return false;
        if (
          matrixFilter === "ec2_lightsail" &&
          !envs.some((e) => e.awsService === "AWS EC2" || e.awsService === "AWS Lightsail")
        ) {
          return false;
        }
        if (
          matrixFilter === "route53_only" &&
          !(w.dnsProvider === "AWS Route 53" && envs.length === 0)
        ) {
          return false;
        }
        if (matrixFilter === "whm_servers" && !isWhmInfraServer(w)) return false;
        if (
          matrixFilter === "missing_git" &&
          (isWhmInfraServer(w) || envs.some((e) => Boolean(e.repoUrl)))
        ) {
          return false;
        }
        if (!q) return true;
        const brandName = w.client?.name ?? brandById.get(w.clientId)?.name ?? "";
        return [
          w.canonicalDomain,
          w.name,
          brandName,
          w.publicEndpointIp,
          w.originIp,
          w.dnsProvider,
          w.hostingAccount?.displayName ?? "",
          w.fieldProvenance?.route53Zone?.source ?? "",
          w.fieldProvenance?.cloudSpec?.source ?? "",
          ...envs.map(
            (e) =>
              `${e.repoUrl} ${e.declaredBranch} ${e.awsService} ${e.awsRegion} ${e.providerProjectId} ${e.accountOrTeam}`
          ),
        ]
          .join(" ")
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        const aGit = (a.environments ?? []).some((e) => Boolean(e.repoUrl)) ? 1 : 0;
        const bGit = (b.environments ?? []).some((e) => Boolean(e.repoUrl)) ? 1 : 0;
        if (bGit !== aGit) return bGit - aGit;
        return a.canonicalDomain.localeCompare(b.canonicalDomain);
      });
  }, [visibleSites, selectedBrandId, matrixFilter, searchQuery, brandById]);

  return (
    <AppShell breadcrumbRoot="Operations" breadcrumbPage="In-House Brands" quickSites={sites}>
      <div className="mx-auto max-w-[1440px] space-y-6 px-4 py-6 lg:px-7">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1f2433] pb-5">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight text-white">
                In-House Brand Websites
              </h1>
              <span className="rounded-lg border border-indigo-500/35 bg-indigo-500/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-indigo-200">
                Company Brands Only
              </span>
            </div>
            <p className="mt-1 text-[13px] text-slate-400">
              Dedicated workspace for company-owned brands, GitHub repositories, AWS Amplify/EC2/Lightsail/Vercel hosts, regions, and IPs — separated from client portfolios.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-xl border border-[#2a2a33] bg-[#0e1017] p-1">
              <button
                type="button"
                onClick={() => setViewMode("brands")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium transition ${
                  viewMode === "brands"
                    ? "bg-[#6366f1] text-white shadow-sm"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <LayoutGrid className="size-3.5" />
                <span>By Brand ({brands.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("matrix")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium transition ${
                  viewMode === "matrix"
                    ? "bg-[#6366f1] text-white shadow-sm"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Table2 className="size-3.5" />
                <span>Git &amp; Cloud Matrix ({visibleSites.length})</span>
              </button>
            </div>

            {canMutate && (
              <>
                <button
                  type="button"
                  onClick={() => setActiveOnly((v) => !v)}
                  className={`h-10 rounded-xl border px-3 text-[12px] font-medium transition ${
                    activeOnly
                      ? "border-indigo-500/40 bg-indigo-500/10 text-indigo-200"
                      : "border-[#2a2a33] bg-[#161822] text-slate-300 hover:text-white"
                  }`}
                >
                  {activeOnly ? "Active Only" : "All Lifecycles"}
                </button>
                <Link
                  href="/websites/new?type=in_house"
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#2a2a33] bg-[#161822] px-3.5 text-[12px] font-medium text-slate-200 hover:border-indigo-500/40 hover:text-white"
                >
                  <Plus className="size-3.5" />
                  <span>Add Brand Site</span>
                </Link>
                <button
                  type="button"
                  onClick={() => setShowNewBrand(true)}
                  className="btn-primary-violet inline-flex h-10 items-center gap-1.5 rounded-xl px-4 text-[12px] font-semibold"
                >
                  <Building2 className="size-3.5" />
                  <span>New Brand</span>
                </button>
              </>
            )}
          </div>
        </div>

        {banner && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/25 px-4 py-2.5 text-xs text-emerald-300">
            {banner}
          </div>
        )}

        {/* Interactive 4-Card KPI Strip */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => {
              setViewMode("brands");
              setBrandFilter("all");
            }}
            className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4 text-left transition hover:border-indigo-500/50"
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              In-House Brands
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="text-2xl font-bold text-white">{brands.length}</span>
              <span className="text-[11px] text-indigo-300">Zero client sites mixed</span>
            </div>
          </button>

          <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Brand Websites
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="text-2xl font-bold text-white">{stats.totalSites}</span>
              <span className="text-[12px] font-semibold text-emerald-400">
                {stats.uptimePct}% online
              </span>
            </div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#0e1017]">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all"
                style={{ width: `${stats.uptimePct}%` }}
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setViewMode("matrix");
              setMatrixFilter("has_git");
            }}
            className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4 text-left transition hover:border-indigo-500/50"
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Git Repos Linked
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="text-2xl font-bold text-indigo-300">{stats.hasGit}</span>
              <span className="text-[11px] text-slate-400">Click for Git Matrix</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setViewMode("matrix");
              setMatrixFilter("brand_sites");
            }}
            className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4 text-left transition hover:border-indigo-500/50"
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Cloud &amp; Infra Breakdown
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
              <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-indigo-300">
                {stats.amplify} Amplify
              </span>
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300">
                {stats.vercel} Vercel
              </span>
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">
                {stats.ec2Lightsail} EC2/LS
              </span>
              <span className="rounded bg-slate-700/40 px-1.5 py-0.5 text-slate-300">
                {stats.whm} WHM
              </span>
            </div>
          </button>
        </div>

        {/* Search & Filters */}
        <div className="flex flex-col gap-3 rounded-2xl border border-[#2a2a33] bg-[#161822] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-[240px] flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-500" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search in-house brand, domain, GitHub repo, branch, IP, host, or AWS region..."
                className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] pl-10 pr-3.5 text-[13px] text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500/60"
              />
            </div>

            {viewMode === "matrix" && (
              <select
                aria-label="Filter by In-House Brand"
                value={selectedBrandId}
                onChange={(e) => setSelectedBrandId(e.target.value)}
                className="h-9 rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-[12px] text-slate-200 outline-none focus:border-indigo-500"
              >
                <option value="all">All In-House Brands ({brands.length})</option>
                {brands.map((b) => (
                  <option key={b.id} value={String(b.id)}>
                    {b.name} ({(sitesByBrand[b.id] ?? []).length})
                  </option>
                ))}
              </select>
            )}
          </div>

          {viewMode === "brands" ? (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-[#222533] pt-2.5">
              {(
                [
                  { id: "all", label: `All Brands (${brands.length})` },
                  { id: "has_git", label: "Has Git Repo" },
                  { id: "aws_vercel", label: "AWS / Vercel Hosted" },
                  { id: "hide_whm", label: "Hide WHM Servers" },
                  { id: "outages", label: "Has Outages" },
                ] as const
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setBrandFilter(chip.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                    brandFilter === chip.id
                      ? "bg-indigo-600 text-white"
                      : "border border-[#2a2a33] bg-[#0e1017] text-slate-300 hover:text-white"
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-[#222533] pt-2.5">
              {(
                [
                  { id: "brand_sites", label: `Brand Sites excl. WHM (${stats.brandSites})` },
                  { id: "all", label: `All In-House (${stats.totalSites})` },
                  { id: "has_git", label: `Has Git Repo (${stats.hasGit})` },
                  { id: "aws_amplify", label: `AWS Amplify (${stats.amplify})` },
                  { id: "vercel", label: `Vercel (${stats.vercel})` },
                  { id: "ec2_lightsail", label: `EC2 / Lightsail (${stats.ec2Lightsail})` },
                  { id: "route53_only", label: `Route 53 Only (${stats.route53Only})` },
                  { id: "whm_servers", label: `WHM Servers (${stats.whm})` },
                  { id: "missing_git", label: `Missing Git Repo (${stats.missingGit})` },
                ] as const
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setMatrixFilter(chip.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                    matrixFilter === chip.id
                      ? "bg-indigo-600 text-white"
                      : "border border-[#2a2a33] bg-[#0e1017] text-slate-300 hover:text-white"
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Content */}
        {loading ? (
          <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] py-12 text-center text-[13px] text-slate-400">
            Loading In-House Brands...
          </div>
        ) : viewMode === "brands" ? (
          filteredBrands.length === 0 ? (
            <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-10 text-center text-[13px] text-slate-400">
              No In-House Brands match your current search or filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {filteredBrands.map((b) => {
                const rawLinked = sitesByBrand[b.id] ?? [];
                const linked =
                  brandFilter === "hide_whm"
                    ? rawLinked.filter((w) => !isWhmInfraServer(w))
                    : rawLinked;
                const sorted = [...linked].sort((a, c) => {
                  const score = (w: InHouseSiteItem) =>
                    ((w.environments ?? []).some((e) => Boolean(e.repoUrl)) ? 4 : 0) +
                    ((w.environments?.length ?? 0) > 0 && !isWhmInfraServer(w) ? 2 : 0) +
                    (w.publicEndpointIp ? 1 : 0);
                  return score(c) - score(a);
                });
                const upCount = sorted.filter(isSiteUp).length;
                const warnCount = sorted.filter(isSiteWarn).length;
                const downCount = sorted.filter(isSiteDown).length;
                const healthPct =
                  sorted.length > 0 ? Math.round((upCount / sorted.length) * 100) : 100;

                return (
                  <div
                    key={b.id}
                    className="flex flex-col justify-between rounded-2xl border border-[#2a2a33] bg-[#161822] p-5 text-[13px] transition hover:border-indigo-500/40"
                  >
                    <div>
                      {/* Card Header */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-indigo-500/35 bg-indigo-500/15 text-sm font-bold text-indigo-300">
                            {b.name.slice(0, 2).toUpperCase()}
                          </div>
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <h2 className="text-[15px] font-bold text-white">{b.name}</h2>
                              <span className="rounded-md bg-indigo-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-indigo-300">
                                In-House Brand
                              </span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-400">
                              {b.niche || "Company Brand"}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setSelectedBrandId(String(b.id));
                            setMatrixFilter("all");
                            setViewMode("matrix");
                          }}
                          className="shrink-0 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/20 hover:text-white"
                        >
                          Matrix ({sorted.length}) &rarr;
                        </button>
                      </div>

                      {/* Fleet Health */}
                      <div className="mt-3.5 rounded-xl border border-[#252836] bg-[#0e1017] px-3 py-2.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-medium text-slate-300">
                            Brand Fleet Health ({sorted.length}{" "}
                            {sorted.length === 1 ? "property" : "properties"})
                          </span>
                          <div className="flex items-center gap-2.5 font-mono">
                            <span className="text-emerald-400">{upCount} up</span>
                            {warnCount > 0 && <span className="text-amber-400">{warnCount} warn</span>}
                            {downCount > 0 && <span className="text-rose-400">{downCount} down</span>}
                          </div>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#1a1d2b]">
                          <div
                            className={`h-full rounded-full transition-all ${
                              downCount > 0 ? "bg-amber-400" : "bg-emerald-500"
                            }`}
                            style={{ width: `${healthPct}%` }}
                          />
                        </div>
                      </div>

                      {/* Structured Property Rows */}
                      <div className="mt-3 space-y-2">
                        {sorted.slice(0, 8).map((w) => {
                          const envs = w.environments ?? [];
                          const gitEnv = envs.find((e) => Boolean(e.repoUrl));
                          const isDirect = envs.some(
                            (e) => e.providerType === "aws_amplify" && !e.repoUrl
                          );
                          const ip = w.publicEndpointIp || w.originIp || "";
                          const r53Zone = w.fieldProvenance?.route53Zone?.source ?? "";
                          const zoneId = r53Zone.match(/Zone\s+([A-Z0-9]+)/)?.[1] ?? "";
                          const dot = isSiteUp(w)
                            ? "bg-emerald-400"
                            : isSiteDown(w)
                            ? "bg-rose-400"
                            : "bg-amber-400";

                          return (
                            <div
                              key={w.id}
                              className="rounded-xl border border-[#252836] bg-[#0e1017] p-2.5 text-[11.5px] transition hover:border-indigo-500/40"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex min-w-0 items-center gap-2">
                                  <span className={`size-2 shrink-0 rounded-full ${dot}`} />
                                  <Link
                                    href={`/websites/${w.id}`}
                                    className="truncate font-mono text-[12.5px] font-semibold text-white hover:text-indigo-300"
                                  >
                                    {w.canonicalDomain}
                                  </Link>
                                  {zoneId && (
                                    <span className="rounded border border-[#2a2a33] bg-[#161822] px-1.5 py-0.5 font-mono text-[9.5px] text-slate-400">
                                      R53:{zoneId}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span className="inline-flex items-center gap-1 rounded border border-[#2a2a33] bg-[#161822] px-1.5 py-0.5 text-[10px] text-slate-300">
                                    <Cloud className="size-2.5 text-emerald-400" />
                                    <span>{getSiteRegionLabel(w)}</span>
                                  </span>
                                  {canMutate && (
                                    <button
                                      type="button"
                                      onClick={() => openEditorForSite(w)}
                                      title="Edit Git, Host, IP & Region"
                                      className="rounded border border-[#2a2a33] bg-[#161822] p-1 text-slate-300 hover:border-indigo-500/50 hover:text-white"
                                    >
                                      <Pencil className="size-3" />
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 pl-4 text-[11px]">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {gitEnv ? (
                                    <>
                                      <a
                                        href={gitEnv.repoUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex max-w-[230px] items-center gap-1 truncate rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10.5px] text-indigo-200 hover:bg-indigo-500/25 hover:text-white"
                                      >
                                        <span className="truncate">{shortRepoLabel(gitEnv.repoUrl)}</span>
                                        <ExternalLink className="size-2.5 shrink-0" />
                                      </a>
                                      <span className="inline-flex items-center gap-0.5 rounded border border-[#2a2a33] bg-[#161822] px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                                        <GitBranch className="size-2.5" />
                                        {gitEnv.declaredBranch || "main"}
                                      </span>
                                    </>
                                  ) : isDirect ? (
                                    <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300">
                                      Direct HTML Upload
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => canMutate && openEditorForSite(w)}
                                      className="text-[10.5px] text-slate-400 hover:text-indigo-300"
                                    >
                                      {canMutate ? "+ Link Git Repo" : "No Git repo"}
                                    </button>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] text-slate-400">
                                  {(() => {
                                    const resolvedIps = extractResolvedIps({
                                      provenanceSource: w.fieldProvenance?.publicEndpointIp?.source,
                                      checkEvidence: w.latestCheck?.evidence,
                                      fallbackIp: ip,
                                    });
                                    const ipInfo = classifyEndpointIp({
                                      publicEndpointIp: w.publicEndpointIp,
                                      originIp: w.originIp,
                                      dnsProvider: w.dnsProvider,
                                      hostingProvider: w.hostingAccount?.provider,
                                      environments: w.environments,
                                      resolvedIps,
                                    });
                                    return (
                                      <>
                                        {ip ? (
                                          <button
                                            type="button"
                                            onClick={() => copyValue(`card-${w.id}`, ip)}
                                            title="Copy IP address"
                                            className="inline-flex items-center gap-1 text-indigo-300 hover:text-white"
                                          >
                                            <span>{ip}</span>
                                            {copiedKey === `card-${w.id}` ? (
                                              <Check className="size-2.5 text-emerald-400" />
                                            ) : (
                                              <Copy className="size-2.5 text-slate-500" />
                                            )}
                                          </button>
                                        ) : (
                                          <span>IP unresolved</span>
                                        )}
                                        {ipInfo.kind !== "unresolved" && (
                                          <span
                                            title={ipInfo.tooltip}
                                            className={`rounded border px-1.5 py-0.2 font-sans text-[9.5px] font-semibold ${
                                              ipInfo.kind === "cdn_rotating"
                                                ? "border-sky-500/30 bg-sky-500/15 text-sky-300"
                                                : ipInfo.kind === "static_origin"
                                                ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
                                                : "border-[#2a2a33] bg-[#161822] text-slate-400"
                                            }`}
                                          >
                                            {ipInfo.shortBadge}
                                          </span>
                                        )}
                                      </>
                                    );
                                  })()}
                                </div>
                              </div>
                            </div>
                          );
                        })}

                        {sorted.length > 8 && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedBrandId(String(b.id));
                              setMatrixFilter("all");
                              setViewMode("matrix");
                            }}
                            className="w-full rounded-xl border border-indigo-500/30 bg-indigo-500/10 py-1.5 text-center text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/20"
                          >
                            View all {sorted.length} properties in Matrix &rarr;
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : (
          /* VIEW 2: FULL GIT & CLOUD MATRIX */
          <div className="overflow-hidden rounded-2xl border border-[#2a2a33] bg-[#161822] shadow-xl">
            {filteredMatrixSites.length === 0 ? (
              <div className="p-10 text-center text-[13px] text-slate-400">
                No in-house properties match your filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b border-[#252836] bg-[#10121b] text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      <th className="py-3.5 pl-5 pr-3">Brand &amp; Domain</th>
                      <th className="px-3 py-3.5">Git Repository &amp; Branch</th>
                      <th className="px-3 py-3.5">IP Address (Public / Origin)</th>
                      <th className="px-3 py-3.5">Host &amp; Account</th>
                      <th className="px-3 py-3.5">Cloud Service &amp; Region</th>
                      <th className="py-3.5 pl-3 pr-5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#222532] text-[12px]">
                    {filteredMatrixSites.map((w) => {
                      const envs = w.environments ?? [];
                      const gitEnvs = envs.filter((e) => Boolean(e.repoUrl));
                      const isDirectUpload = envs.some(
                        (e) => e.providerType === "aws_amplify" && !e.repoUrl
                      );
                      const brandName =
                        w.client?.name ?? brandById.get(w.clientId)?.name ?? "In-House";
                      const r53Zone = w.fieldProvenance?.route53Zone?.source ?? "";
                      const zoneMatch = r53Zone.match(/Zone\s+([A-Z0-9]+)/);
                      const primaryIp = w.publicEndpointIp || w.originIp || "";
                      const hasDistinctOrigin =
                        Boolean(w.originIp) && w.originIp !== w.publicEndpointIp;
                      const dotClass = isSiteUp(w)
                        ? "bg-emerald-400"
                        : isSiteDown(w)
                        ? "bg-rose-400"
                        : "bg-amber-400";

                      return (
                        <tr key={w.id} className="transition hover:bg-[#1c2132]">
                          <td className="py-3.5 pl-5 pr-3">
                            <div className="flex items-center gap-2">
                              <span className={`size-2 shrink-0 rounded-full ${dotClass}`} />
                              <Link
                                href={`/websites/${w.id}`}
                                className="font-mono text-[13px] font-semibold text-white hover:text-indigo-300"
                              >
                                {w.canonicalDomain}
                              </Link>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 pl-4">
                              <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
                                {brandName}
                              </span>
                              {zoneMatch && (
                                <span
                                  title={r53Zone}
                                  className="rounded border border-[#2a2a33] bg-[#0e1017] px-1.5 py-0.5 font-mono text-[10px] text-slate-400"
                                >
                                  R53: {zoneMatch[1]}
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="px-3 py-3.5">
                            {gitEnvs.length > 0 ? (
                              <div className="space-y-1.5">
                                {gitEnvs.map((env) => (
                                  <div key={env.id} className="flex flex-wrap items-center gap-1.5">
                                    <a
                                      href={env.repoUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex max-w-[260px] items-center gap-1 truncate rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/20 hover:text-white"
                                      title={env.repoUrl}
                                    >
                                      <span className="truncate">{shortRepoLabel(env.repoUrl)}</span>
                                      <ExternalLink className="size-3 shrink-0" />
                                    </a>
                                    <span className="inline-flex items-center gap-1 rounded-md border border-[#2a2a33] bg-[#0e1017] px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                                      <GitBranch className="size-2.5" />
                                      <span>{env.declaredBranch || "main"}</span>
                                    </span>
                                  </div>
                                ))}
                              </div>
                            ) : isDirectUpload ? (
                              <span className="inline-flex items-center rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                                Direct HTML Upload (Amplify)
                              </span>
                            ) : (
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] text-slate-500">No Git repo linked</span>
                                {canMutate && (
                                  <button
                                    type="button"
                                    onClick={() => openEditorForSite(w)}
                                    className="rounded-md border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-semibold text-indigo-300 hover:bg-indigo-500/20"
                                  >
                                    + Link Git
                                  </button>
                                )}
                              </div>
                            )}
                          </td>

                          <td className="px-3 py-3.5">
                            {(() => {
                              const resolvedIps = extractResolvedIps({
                                provenanceSource: w.fieldProvenance?.publicEndpointIp?.source,
                                checkEvidence: w.latestCheck?.evidence,
                                fallbackIp: primaryIp,
                              });
                              const ipInfo = classifyEndpointIp({
                                publicEndpointIp: w.publicEndpointIp,
                                originIp: w.originIp,
                                dnsProvider: w.dnsProvider,
                                hostingProvider: w.hostingAccount?.provider,
                                environments: w.environments,
                                resolvedIps,
                              });
                              if (!primaryIp) {
                                return <span className="text-[11px] text-slate-500">DNS Unresolved</span>;
                              }
                              return (
                                <div className="space-y-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <code className="font-mono text-[12px] font-semibold text-indigo-300">
                                      {primaryIp}
                                    </code>
                                    <button
                                      type="button"
                                      onClick={() => copyValue(`m-ip-${w.id}`, primaryIp)}
                                      title="Copy IP"
                                      className="rounded p-0.5 text-slate-500 hover:text-white"
                                    >
                                      {copiedKey === `m-ip-${w.id}` ? (
                                        <Check className="size-3 text-emerald-400" />
                                      ) : (
                                        <Copy className="size-3" />
                                      )}
                                    </button>
                                    <span
                                      title={ipInfo.tooltip}
                                      className={`rounded border px-1.5 py-0.5 text-[9.5px] font-semibold ${
                                        ipInfo.kind === "cdn_rotating"
                                          ? "border-sky-500/30 bg-sky-500/15 text-sky-300"
                                          : ipInfo.kind === "static_origin"
                                          ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
                                          : "border-[#2a2a33] bg-[#0e1017] text-slate-400"
                                      }`}
                                    >
                                      {ipInfo.shortBadge}
                                    </span>
                                  </div>
                                  {resolvedIps.length > 1 && (
                                    <div
                                      title={`All current live DNS A records: ${resolvedIps.join(", ")}`}
                                      className="font-mono text-[10px] text-sky-300/80"
                                    >
                                      +{resolvedIps.length - 1} edge IP{resolvedIps.length > 2 ? "s" : ""} ({resolvedIps.slice(1, 3).join(", ")})
                                    </div>
                                  )}
                                  {hasDistinctOrigin && (
                                    <div className="flex items-center gap-1 font-mono text-[10px] text-emerald-300">
                                      <span>Static Origin: {w.originIp}</span>
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                          </td>

                          <td className="px-3 py-3.5">
                            <div className="flex items-center gap-1.5 font-medium text-slate-200">
                              <Server className="size-3.5 shrink-0 text-slate-400" />
                              <span className="max-w-[210px] truncate">
                                {w.hostingAccount?.displayName ?? "Unlinked"}
                              </span>
                            </div>
                            <div className="mt-0.5 max-w-[220px] truncate pl-5 font-mono text-[10px] text-slate-400">
                              {w.prodEnv?.accountOrTeam ||
                                w.prodEnv?.providerProjectId ||
                                w.dnsProvider ||
                                "—"}
                            </div>
                          </td>

                          <td className="px-3 py-3.5">
                            <div className="inline-flex items-center gap-1.5 rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2.5 py-1 text-[11px] font-medium text-slate-200">
                              <Cloud className="size-3 text-indigo-400" />
                              <span>{getSiteRegionLabel(w)}</span>
                            </div>
                            {w.fieldProvenance?.cloudSpec?.source && (
                              <div className="mt-1 max-w-[210px] truncate text-[10px] text-slate-400">
                                {w.fieldProvenance.cloudSpec.source}
                              </div>
                            )}
                          </td>

                          <td className="py-3.5 pl-3 pr-5 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {canMutate && (
                                <>
                                  <button
                                    type="button"
                                    disabled={probingId === w.id}
                                    onClick={() => probeSite(w.id, w.canonicalDomain)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                                  >
                                    <RefreshCw
                                      className={`size-3 ${probingId === w.id ? "animate-spin" : ""}`}
                                    />
                                    <span>Check</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openEditorForSite(w)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-indigo-500/50 hover:text-white"
                                  >
                                    <Pencil className="size-3" />
                                    <span>Edit</span>
                                  </button>
                                </>
                              )}
                              <Link
                                href={`/websites/${w.id}`}
                                className="rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-semibold text-indigo-300 hover:bg-indigo-600 hover:text-white"
                              >
                                Inspect &rarr;
                              </Link>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {editorTarget && (
        <EnvEditorModal
          key={`${editorTarget.websiteId}-${editorTarget.env?.id ?? "new"}`}
          target={editorTarget}
          hostingAccounts={hostingAccounts}
          showHostAndIpFields
          onClose={() => setEditorTarget(null)}
          onSaved={async (msg) => {
            setBanner(msg);
            await load();
          }}
        />
      )}

      {showNewBrand && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Create In-House Brand"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-[460px] rounded-2xl border border-[#2a2a33] bg-[#161822] p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#222533] pb-3.5">
              <h2 className="text-[16px] font-semibold text-white">Create In-House Brand</h2>
              <button
                type="button"
                onClick={() => setShowNewBrand(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-[#0e1017] hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>
            <form onSubmit={createBrand} className="mt-4 space-y-3.5 text-[13px]">
              <div>
                <label className="mb-1 block text-[12px] font-medium text-slate-300">
                  Brand Name
                </label>
                <input
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. BitsWits, Jumpto1 (JT1)"
                  className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-slate-100 outline-none focus:border-indigo-500/60"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-slate-300">
                  Niche / Industry
                </label>
                <input
                  value={newNiche}
                  onChange={(e) => setNewNiche(e.target.value)}
                  placeholder="e.g. Mobile App & Software Engineering"
                  className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-slate-100 outline-none focus:border-indigo-500/60"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-slate-300">
                  Target Audience
                </label>
                <input
                  value={newAudience}
                  onChange={(e) => setNewAudience(e.target.value)}
                  className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-slate-100 outline-none focus:border-indigo-500/60"
                />
              </div>
              {formError && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-300">
                  {formError}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewBrand(false)}
                  className="h-9 rounded-xl border border-[#2a2a33] bg-[#0e1017] px-4 text-[12px] font-medium text-slate-300 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary-violet h-9 rounded-xl px-4 text-[12px] font-semibold"
                >
                  Create Brand
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
