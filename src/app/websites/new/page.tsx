"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowLeft, Globe, Plus } from "lucide-react";
import { AppShell } from "@/components/shell/AppShell";

interface ClientOption {
  id: number;
  name: string;
  recordType: string;
  accessGroup: string;
}

export default function AddWebsitePage() {
  const router = useRouter();
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [createInlineClient, setCreateInlineClient] = useState(false);
  const [clientId, setClientId] = useState<string>("");
  const [newClientName, setNewClientName] = useState("");
  const [newClientNiche, setNewClientNiche] = useState("");
  const [newClientAudience, setNewClientAudience] = useState("");
  const [newClientType, setNewClientType] = useState<"client" | "in_house">("client");
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [ownershipType, setOwnershipType] = useState<"company_managed" | "client_owned" | "shared">(
    "company_managed"
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [duplicateInfo, setDuplicateInfo] = useState<{
    duplicateWebsiteId: number;
    matchedDomain: string;
    websiteName: string;
  } | null>(null);

  useEffect(() => {
    const wantInHouse =
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("type") === "in_house";
    fetch("/api/clients")
      .then((r) => (r.ok ? r.json() : { clients: [] }))
      .then((d) => {
        if (wantInHouse) {
          setNewClientType("in_house");
        }
        const list = (d.clients ?? []) as ClientOption[];
        setClients(list);
        const preferred = wantInHouse
          ? list.find((c) => c.recordType === "in_house") ?? list[0]
          : list.find((c) => c.recordType === "client") ?? list[0];
        if (preferred) setClientId(String(preferred.id));
      })
      .catch(() => {});
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError("");
    setDuplicateInfo(null);
    try {
      const payload = {
        url: url.trim(),
        name: name.trim() || undefined,
        ownershipType,
        ...(createInlineClient
          ? {
              newClient: {
                name: newClientName.trim(),
                recordType: newClientType,
                niche: newClientNiche.trim(),
                audience: newClientAudience.trim(),
              },
            }
          : { clientId: Number(clientId) }),
      };

      const res = await fetch("/api/websites/onboard", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.status === 409 && data.duplicate) {
        setDuplicateInfo(data.duplicate);
        setError(data.error);
        return;
      }
      if (!res.ok) {
        setError(data.error || "Onboarding failed");
        return;
      }
      router.push(`/websites/${data.website.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmAlias() {
    if (!duplicateInfo) return;
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch("/api/websites/onboard", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          url: url.trim(),
          confirmAliasForWebsiteId: duplicateInfo.duplicateWebsiteId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed adding alias");
        return;
      }
      router.push(`/websites/${duplicateInfo.duplicateWebsiteId}`);
    } finally {
      setSubmitting(false);
    }
  }

  const selectedClient = clients.find((c) => String(c.id) === clientId);
  const isInHouseMode = createInlineClient
    ? newClientType === "in_house"
    : selectedClient?.recordType === "in_house";
  const inHouseOptions = clients.filter((c) => c.recordType === "in_house");
  const clientOptions = clients.filter((c) => c.recordType !== "in_house");

  return (
    <AppShell
      breadcrumbRoot={isInHouseMode ? "In-House Brands" : "Client Websites"}
      breadcrumbPage={isInHouseMode ? "Add Brand Website" : "Add Client Website"}
    >
      <div className="mx-auto max-w-[780px] px-4 py-6 lg:px-7">
        <Link
          href={isInHouseMode ? "/inhouse" : "/websites"}
          className="inline-flex items-center gap-1.5 text-[12px] font-medium text-slate-400 hover:text-white"
        >
          <ArrowLeft className="size-3.5" />
          <span>{isInHouseMode ? "Back to In-House Brands" : "Back to Client Websites"}</span>
        </Link>

        <div className="mt-3 border-b border-[#1f2433] pb-4">
          <h1 className="text-2xl font-bold tracking-tight text-white">
            {isInHouseMode ? "Add In-House Brand Website" : "Add Client Website"}
          </h1>
          <p className="mt-1 text-[13px] text-slate-400">
            Validates public destination (SSRF-guarded), detects duplicates/aliases, runs HTTP/DNS/TLS/RDAP
            discovery, and matches company hosting inventory.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 text-[13px]">
          {/* Client / Brand selector or inline creator */}
          <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[#222533] pb-3">
              <div>
                <h2 className="text-[14px] font-semibold text-white">Client, Website &amp; Hosting Details</h2>
                <p className="text-[11px] text-slate-400">Attach to an existing brand or create one inline, then run live discovery.</p>
              </div>
              <button
                type="button"
                onClick={() => setCreateInlineClient((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3 py-1.5 text-[12px] font-medium text-indigo-300 hover:bg-indigo-500/20 hover:text-white"
              >
                <Plus className="size-3.5" />
                <span>{createInlineClient ? "Select existing client" : "Create new client inline"}</span>
              </button>
            </div>

            {!createInlineClient ? (
              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-slate-300">Client or In-House Brand</label>
                <select
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  required
                  className="h-10 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-[13px] text-slate-100 outline-none focus:border-indigo-500/60"
                >
                  {inHouseOptions.length > 0 && (
                    <optgroup label="In-House Brands" className="bg-[#161822]">
                      {inHouseOptions.map((c) => (
                        <option key={c.id} value={c.id} className="bg-[#161822]">
                          {c.name} (In-House · {c.accessGroup})
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {clientOptions.length > 0 && (
                    <optgroup label="Client Portfolios" className="bg-[#161822]">
                      {clientOptions.map((c) => (
                        <option key={c.id} value={c.id} className="bg-[#161822]">
                          {c.name} (Client · {c.accessGroup})
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>
            ) : (
              <div className="space-y-3 rounded-xl border border-[#2a2a33] bg-[#0e1017] p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-400">Client / Brand Name</label>
                    <input
                      required
                      value={newClientName}
                      onChange={(e) => setNewClientName(e.target.value)}
                      placeholder="e.g. Horizon Bio"
                      className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#161822] px-3 text-[13px] text-slate-100 outline-none focus:border-indigo-500/60"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-400">Record Type</label>
                    <select
                      value={newClientType}
                      onChange={(e) => setNewClientType(e.target.value as "client" | "in_house")}
                      className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#161822] px-3 text-[13px] text-slate-100 outline-none focus:border-indigo-500/60"
                    >
                      <option value="client" className="bg-[#161822]">Client</option>
                      <option value="in_house" className="bg-[#161822]">In-house Business</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-400">Niche (stored once)</label>
                    <input
                      value={newClientNiche}
                      onChange={(e) => setNewClientNiche(e.target.value)}
                      placeholder="e.g. Biotech Diagnostics"
                      className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#161822] px-3 text-[13px] text-slate-100 outline-none focus:border-indigo-500/60"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-400">Target Audience</label>
                    <input
                      value={newClientAudience}
                      onChange={(e) => setNewClientAudience(e.target.value)}
                      placeholder="e.g. Clinical lab buyers"
                      className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#161822] px-3 text-[13px] text-slate-100 outline-none focus:border-indigo-500/60"
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-slate-300">Live Website URL</label>
                <div className="flex h-10 items-center gap-2 rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 focus-within:border-indigo-500/60">
                  <Globe className="size-4 text-indigo-400" />
                  <input
                    required
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://example.com"
                    className="flex-1 bg-transparent text-[13px] text-slate-100 placeholder-slate-500 outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-slate-300">Website Display Name</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Optional (defaults to domain)"
                  className="h-10 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-[13px] text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500/60"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-slate-300">Hosting Ownership</label>
              <select
                value={ownershipType}
                onChange={(e) =>
                  setOwnershipType(
                    e.target.value as "company_managed" | "client_owned" | "shared"
                  )
                }
                className="h-10 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-[13px] text-slate-100 outline-none focus:border-indigo-500/60"
              >
                <option value="company_managed" className="bg-[#161822]">
                  Company-managed hosting (match against company inventory)
                </option>
                <option value="client_owned" className="bg-[#161822]">
                  Client-owned hosting (tracks invite/delegated access step)
                </option>
                <option value="shared" className="bg-[#161822]">
                  Shared / Hybrid environment
                </option>
              </select>
            </div>

            {error && (
              <div className="space-y-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-[12px] text-rose-300">
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" />
                  <span>{error}</span>
                </div>
                {duplicateInfo && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Link
                      href={`/websites/${duplicateInfo.duplicateWebsiteId}`}
                      className="rounded-lg border border-[#2a2a33] bg-[#0e1017] px-3 py-1 text-[12px] text-slate-200 hover:text-white"
                    >
                      Open {duplicateInfo.websiteName}
                    </Link>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleConfirmAlias}
                      className="btn-primary-violet rounded-lg px-3 py-1 text-[12px] font-medium"
                    >
                      Confirm &amp; Add as Domain Alias
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 border-t border-[#222533] pt-4">
              <Link
                href="/websites"
                className="inline-flex h-9 items-center rounded-xl border border-[#2a2a33] bg-[#0e1017] px-4 text-[13px] font-medium text-slate-300 hover:text-white"
              >
                Cancel
              </Link>
              <button
                type="submit"
                disabled={submitting}
                className="btn-primary-violet h-9 rounded-xl px-4 text-[13px] font-medium"
              >
                {submitting ? "Discovering & Matching..." : "Register & Run Discovery"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </AppShell>
  );
}
