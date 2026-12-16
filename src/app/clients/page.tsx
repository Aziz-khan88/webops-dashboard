"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Building2, Plus, Search, X } from "lucide-react";
import { AppShell, type ShellUser } from "@/components/shell/AppShell";
import { StatusBadge } from "@/components/shell/StatusBadge";

interface ClientItem {
  id: number;
  name: string;
  slug: string;
  recordType: "client" | "in_house";
  niche: string;
  audience: string;
  accessGroup: string;
  isRestricted: boolean;
}

interface WebsiteLinkItem {
  id: number;
  clientId: number;
  name: string;
  canonicalDomain: string;
  platform: string;
  healthStatus: string;
  lifecycleStatus?: string;
  publicEndpointIp?: string;
  originIp?: string;
  hostingAccount?: { displayName: string; provider: string } | null;
  statusSummary?: { state?: string };
}

function isSiteUp(w: WebsiteLinkItem): boolean {
  return w.statusSummary?.state === "up" || w.healthStatus === "healthy";
}

function isSiteDown(w: WebsiteLinkItem): boolean {
  return w.statusSummary?.state === "down" || w.healthStatus === "down";
}

function isSiteWarn(w: WebsiteLinkItem): boolean {
  return w.statusSummary?.state === "degraded" || w.healthStatus === "degraded";
}

export default function ClientsPage() {
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [websites, setWebsites] = useState<WebsiteLinkItem[]>([]);
  const [user, setUser] = useState<ShellUser | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [name, setName] = useState("");
  const [niche, setNiche] = useState("");
  const [audience, setAudience] = useState("");
  const [accessGroup, setAccessGroup] = useState("core_engineering");
  const [error, setError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "outages" | "staging">("all");
  const [activeOnly, setActiveOnly] = useState(true);

  async function load() {
    const [meRes, cRes, wRes] = await Promise.all([
      fetch("/api/auth/me"),
      fetch("/api/clients", { cache: "no-store" }),
      fetch("/api/websites?recordType=client", { cache: "no-store" }),
    ]);
    if (meRes.ok) setUser((await meRes.json()).user ?? null);
    if (cRes.ok) {
      const list = ((await cRes.json()).clients ?? []) as ClientItem[];
      setClients(list.filter((c) => c.recordType === "client"));
    }
    if (wRes.ok) setWebsites((await wRes.json()).websites ?? []);
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch("/api/auth/me").then((r) => (r.ok ? r.json() : null)),
      fetch("/api/clients", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/websites?recordType=client", { cache: "no-store" }).then((r) =>
        r.ok ? r.json() : null
      ),
    ])
      .then(([me, c, w]) => {
        if (!active) return;
        if (me?.user) setUser(me.user);
        if (c?.clients) {
          setClients((c.clients as ClientItem[]).filter((item) => item.recordType === "client"));
        }
        if (w?.websites) setWebsites(w.websites);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const canMutate = user ? user.role === "admin" || user.role === "developer" : false;

  async function createClient(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/clients", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name,
        recordType: "client",
        niche,
        audience,
        accessGroup,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Failed creating client portfolio");
      return;
    }
    setName("");
    setNiche("");
    setAudience("");
    setShowNew(false);
    await load();
  }

  const visibleWebsites = useMemo(
    () =>
      activeOnly
        ? websites.filter((w) => (w.lifecycleStatus ?? "active") === "active")
        : websites,
    [websites, activeOnly]
  );

  const sitesByClient = useMemo(
    () =>
      visibleWebsites.reduce<Record<number, WebsiteLinkItem[]>>((acc, w) => {
        if (!acc[w.clientId]) acc[w.clientId] = [];
        acc[w.clientId].push(w);
        return acc;
      }, {}),
    [visibleWebsites]
  );

  const totalSitesCount = visibleWebsites.length;
  const totalUpSites = visibleWebsites.filter(isSiteUp).length;
  const portfoliosWithOutages = clients.filter((c) =>
    (sitesByClient[c.id] ?? []).some(isSiteDown)
  ).length;
  const stagingPortfoliosCount = clients.filter((c) =>
    (sitesByClient[c.id] ?? []).some((w) => w.canonicalDomain.includes("/"))
  ).length;
  const uptimePct = totalSitesCount > 0 ? Math.round((totalUpSites / totalSitesCount) * 100) : 100;

  const filteredClients = [...clients]
    .sort((a, b) => (sitesByClient[b.id]?.length ?? 0) - (sitesByClient[a.id]?.length ?? 0))
    .filter((c) => {
      const cSites = sitesByClient[c.id] ?? [];
      if (filterMode === "outages" && !cSites.some(isSiteDown)) return false;
      if (filterMode === "staging" && !cSites.some((w) => w.canonicalDomain.includes("/"))) {
        return false;
      }
      const q = searchQuery.trim().toLowerCase();
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.niche.toLowerCase().includes(q) ||
        c.audience.toLowerCase().includes(q) ||
        c.accessGroup.toLowerCase().includes(q) ||
        cSites.some((w) =>
          `${w.canonicalDomain} ${w.publicEndpointIp ?? ""} ${w.hostingAccount?.displayName ?? ""}`
            .toLowerCase()
            .includes(q)
        )
      );
    });

  return (
    <AppShell breadcrumbRoot="Operations" breadcrumbPage="Client Portfolios" quickSites={websites}>
      <div className="mx-auto max-w-[1440px] space-y-6 px-4 py-6 lg:px-7">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1f2433] pb-5">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight text-white">Client Portfolios</h1>
              <span className="rounded-lg border border-[#2a2a33] bg-[#161822] px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-300">
                External Clients Only
              </span>
            </div>
            <p className="mt-1 text-[13px] text-slate-400">
              External client accounts and WordPress staging installs across{" "}
              <span className="font-semibold text-slate-200">{totalSitesCount}</span> client websites — kept cleanly separate from In-House Brands.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/inhouse"
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-3.5 text-[12px] font-medium text-indigo-200 hover:bg-indigo-500/20 hover:text-white"
            >
              <Building2 className="size-3.5" />
              <span>Open In-House Brands &rarr;</span>
            </Link>

            {canMutate && (
              <>
                <button
                  type="button"
                  onClick={() => setActiveOnly((v) => !v)}
                  className={`h-10 rounded-xl border px-3.5 text-[12px] font-medium transition ${
                    activeOnly
                      ? "border-indigo-500/40 bg-indigo-500/10 text-indigo-200"
                      : "border-[#2a2a33] bg-[#161822] text-slate-300 hover:text-white"
                  }`}
                >
                  {activeOnly ? "Active Only" : "All Lifecycles"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowNew(true)}
                  className="btn-primary-violet inline-flex h-10 items-center gap-2 rounded-xl px-4 text-[13px] font-medium shadow-sm"
                >
                  <Plus className="size-4" />
                  <span>New Client Portfolio</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Interactive 4-Card KPI Strip */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => setFilterMode("all")}
            className={`rounded-2xl border p-4 text-left transition-all ${
              filterMode === "all"
                ? "border-indigo-500/60 bg-[#1a1d2b] ring-1 ring-indigo-500/30"
                : "border-[#2a2a33] bg-[#161822] hover:border-[#3c3f52]"
            }`}
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Client Portfolios
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="text-2xl font-bold text-white">{clients.length}</span>
              <span className="text-[11px] text-slate-400">0 in-house brands mixed</span>
            </div>
          </button>

          <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Client Websites
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="text-2xl font-bold text-white">{totalSitesCount}</span>
              <span className="text-[12px] font-semibold text-emerald-400">{uptimePct}% up</span>
            </div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#0e1017]">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all"
                style={{ width: `${uptimePct}%` }}
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => setFilterMode((m) => (m === "staging" ? "all" : "staging"))}
            className={`rounded-2xl border p-4 text-left transition-all ${
              filterMode === "staging"
                ? "border-indigo-500/60 bg-[#1a1d2b] ring-1 ring-indigo-500/30"
                : "border-[#2a2a33] bg-[#161822] hover:border-[#3c3f52]"
            }`}
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Staging Portfolios
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="text-2xl font-bold text-indigo-300">{stagingPortfoliosCount}</span>
              <span className="text-[11px] text-slate-400">WHM /wp-staging installs</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setFilterMode((m) => (m === "outages" ? "all" : "outages"))}
            className={`rounded-2xl border p-4 text-left transition-all ${
              filterMode === "outages"
                ? "border-rose-500/60 bg-[#1a1d2b] ring-1 ring-rose-500/30"
                : "border-[#2a2a33] bg-[#161822] hover:border-[#3c3f52]"
            }`}
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Portfolios w/ Outages
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span
                className={`text-2xl font-bold ${
                  portfoliosWithOutages > 0 ? "text-rose-400" : "text-emerald-400"
                }`}
              >
                {portfoliosWithOutages}
              </span>
              <span className="text-[11px] text-slate-400">
                {portfoliosWithOutages > 0 ? "Down sites present" : "All operational"}
              </span>
            </div>
          </button>
        </div>

        {/* Search & Filter Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#2a2a33] bg-[#161822] p-3">
          <div className="relative min-w-[240px] flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-500" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search client portfolio, niche, domain, IP, or host..."
              className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] pl-10 pr-3.5 text-[13px] text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500/60"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: "all", label: `All Clients (${clients.length})` },
                { key: "staging", label: `Has Staging (${stagingPortfoliosCount})` },
                { key: "outages", label: `Has Outages (${portfoliosWithOutages})` },
              ] as const
            ).map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={() => setFilterMode(chip.key)}
                className={`rounded-xl px-3 py-1.5 text-[12px] font-medium transition-colors ${
                  filterMode === chip.key
                    ? "bg-[#6366f1] text-white"
                    : "border border-[#2a2a33] bg-[#0e1017] text-slate-300 hover:border-[#3c3f52] hover:text-white"
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>

        {/* Client Portfolio Cards Grid */}
        {filteredClients.length === 0 ? (
          <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-10 text-center text-[13px] text-slate-400">
            No client portfolios match your current filter.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {filteredClients.map((c) => {
              const linked = sitesByClient[c.id] ?? [];
              const upCount = linked.filter(isSiteUp).length;
              const warnCount = linked.filter(isSiteWarn).length;
              const downCount = linked.filter(isSiteDown).length;
              const healthPct = linked.length > 0 ? Math.round((upCount / linked.length) * 100) : 100;
              const visibleLinked = linked.slice(0, 10);
              const remainingCount = linked.length - visibleLinked.length;

              return (
                <div
                  key={c.id}
                  className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-5 text-[13px] transition-colors hover:border-[#3c3f52]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-[#323648] bg-[#1d2130] text-sm font-bold text-slate-200">
                        {c.name.slice(0, 2).toUpperCase()}
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-[15px] font-semibold text-white">{c.name}</h2>
                          <span className="rounded-md bg-slate-700/40 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-300">
                            Client Portfolio
                          </span>
                          {c.isRestricted && <StatusBadge label="Restricted" tone="crimson" />}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          Group: <span className="font-mono text-slate-300">{c.accessGroup}</span>
                        </div>
                      </div>
                    </div>

                    <Link
                      href={`/websites?q=${encodeURIComponent(c.name)}`}
                      className="shrink-0 rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2.5 py-1 text-[11px] font-medium text-indigo-300 hover:border-indigo-500/50 hover:text-white"
                    >
                      View all ({linked.length}) &rarr;
                    </Link>
                  </div>

                  {/* Health & Counts Bar */}
                  <div className="mt-4 rounded-xl border border-[#2a2a33] bg-[#0e1017] p-3">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-slate-300">
                        Fleet Health ({linked.length} {linked.length === 1 ? "site" : "sites"})
                      </span>
                      <div className="flex items-center gap-2.5 font-mono">
                        <span className="text-emerald-400">{upCount} up</span>
                        {warnCount > 0 && <span className="text-amber-400">{warnCount} warn</span>}
                        {downCount > 0 && <span className="text-rose-400">{downCount} down</span>}
                      </div>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#1a1d2b]">
                      <div
                        className={`h-full rounded-full transition-all ${
                          downCount > 0 ? "bg-amber-400" : "bg-emerald-500"
                        }`}
                        style={{ width: `${healthPct}%` }}
                      />
                    </div>
                  </div>

                  {/* Niche & Audience */}
                  <div className="mt-3 grid grid-cols-2 gap-2.5 text-[12px]">
                    <div className="rounded-xl border border-[#2a2a33] bg-[#0e1017] p-2.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        Niche
                      </div>
                      <div className="mt-0.5 truncate text-slate-200">{c.niche || "—"}</div>
                    </div>
                    <div className="rounded-xl border border-[#2a2a33] bg-[#0e1017] p-2.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        Audience
                      </div>
                      <div className="mt-0.5 truncate text-slate-200">{c.audience || "—"}</div>
                    </div>
                  </div>

                  {/* Linked Client Website Pills */}
                  <div className="mt-3 border-t border-[#222533] pt-3">
                    <div className="mb-2 text-[11px] font-medium text-slate-400">
                      Client Properties ({linked.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {visibleLinked.map((w) => {
                        const dot = isSiteUp(w)
                          ? "bg-emerald-400"
                          : isSiteDown(w)
                          ? "bg-rose-400"
                          : "bg-amber-400";
                        const ip = w.publicEndpointIp || w.originIp;
                        return (
                          <Link
                            key={w.id}
                            href={`/websites/${w.id}`}
                            title={`${w.canonicalDomain} | Host: ${w.hostingAccount?.displayName ?? "Unlinked"} | IP: ${ip || "—"}`}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2.5 py-1 text-[11px] text-slate-300 transition-colors hover:border-indigo-500/50 hover:text-white"
                          >
                            <span className={`size-1.5 rounded-full ${dot}`} />
                            <span className="font-mono">{w.canonicalDomain}</span>
                            {ip && <span className="text-[9px] text-slate-500">{ip}</span>}
                          </Link>
                        );
                      })}
                      {remainingCount > 0 && (
                        <Link
                          href={`/websites?q=${encodeURIComponent(c.name)}`}
                          className="inline-flex items-center rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/20 hover:text-white"
                        >
                          +{remainingCount} more &rarr;
                        </Link>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {showNew && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Create Client Portfolio"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-[460px] rounded-2xl border border-[#2a2a33] bg-[#161822] p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#222533] pb-3.5">
              <h2 className="text-[16px] font-semibold text-white">Create Client Portfolio</h2>
              <button
                type="button"
                onClick={() => setShowNew(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-[#0e1017] hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>
            <form onSubmit={createClient} className="mt-4 space-y-3.5 text-[13px]">
              <div>
                <label className="mb-1 block text-[12px] font-medium text-slate-300">
                  Client Name
                </label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-slate-100 outline-none focus:border-indigo-500/60"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-slate-300">
                  Access Group
                </label>
                <input
                  value={accessGroup}
                  onChange={(e) => setAccessGroup(e.target.value)}
                  className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-slate-100 outline-none focus:border-indigo-500/60"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-slate-300">Niche</label>
                <input
                  value={niche}
                  onChange={(e) => setNiche(e.target.value)}
                  className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-slate-100 outline-none focus:border-indigo-500/60"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-slate-300">
                  Target Audience
                </label>
                <input
                  value={audience}
                  onChange={(e) => setAudience(e.target.value)}
                  className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-slate-100 outline-none focus:border-indigo-500/60"
                />
              </div>
              {error && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-300">
                  {error}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNew(false)}
                  className="h-9 rounded-xl border border-[#2a2a33] bg-[#0e1017] px-4 text-[12px] font-medium text-slate-300 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary-violet h-9 rounded-xl px-4 text-[12px] font-medium"
                >
                  Create Portfolio
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
