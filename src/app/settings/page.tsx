"use client";

import React, { useEffect, useState } from "react";
import { Download, ExternalLink, KeyRound, Plus, Server, Shield, Trash2, Wrench } from "lucide-react";
import { AppShell } from "@/components/shell/AppShell";
import { StatusBadge } from "@/components/shell/StatusBadge";

interface SettingsPayload {
  user: { id?: number; role: string };
  dbDriver: string;
  hostingAccounts: Array<{
    id: number;
    provider: string;
    displayName: string;
    ownership: string;
    accountIdentifier: string;
    portalUrl: string;
    vaultCredentialRef: string;
    connectionStatus: string;
    delegatedSignInSupported: boolean;
    vaultStatus: { envKeyHint: string; runtimeSecretConfigured: boolean };
  }>;
  integrations: Array<{
    id: number;
    providerKey: string;
    displayName: string;
    status: string;
    coverageCount: number;
    lastSuccessfulSyncAt: string | null;
    lastError: string;
  }>;
  importBatches?: Array<{
    id: number;
    fileName: string;
    totalRows: number;
    createdCount: number;
    updatedCount: number;
    skippedCount: number;
    skippedSecretColumns: string[];
    summary: Record<string, unknown>;
    createdAt: string;
  }>;
  users: Array<{
    id: number;
    name: string;
    email: string;
    jobTitle?: string;
    role: string;
    accessGroups: string[];
  }>;
  workspaceSecurity?: {
    signupInviteCode: string;
    alertWebhookUrl: string;
    alertChannelType: "auto" | "slack" | "discord" | "generic";
    webhookConfigured: boolean;
    trustpilotApiConfigured?: boolean;
    trustpilotApiKeyHint?: string;
    trustpilotWebhookSecret?: string;
  };
  recentJobs: Array<{
    id: number;
    jobType: string;
    status: string;
    attempts: number;
    lastError: string;
    updatedAt: string;
  }>;
}

export default function SettingsPage() {
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [editingHostId, setEditingHostId] = useState<number | null>(null);
  const [vaultInput, setVaultInput] = useState("");
  const [portalUrlInput, setPortalUrlInput] = useState("");
  const [exportingCsv, setExportingCsv] = useState(false);
  const [activeTab, setActiveTab] = useState<"hosting" | "integrations" | "imports" | "users">("hosting");
  const [showAddMember, setShowAddMember] = useState(false);
  const [memberName, setMemberName] = useState("");
  const [memberEmail, setMemberEmail] = useState("");
  const [memberJobTitle, setMemberJobTitle] = useState("Team Member");
  const [memberRole, setMemberRole] = useState<"developer" | "admin">("developer");
  const [memberPassword, setMemberPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newOwnPassword, setNewOwnPassword] = useState("");
  const [resetUserId, setResetUserId] = useState<number | null>(null);
  const [resetPasswordInput, setResetPasswordInput] = useState("");
  const [webhookUrlInput, setWebhookUrlInput] = useState("");
  const [webhookTypeInput, setWebhookTypeInput] = useState<"auto" | "slack" | "discord" | "generic">("auto");
  const [tpApiKeyInput, setTpApiKeyInput] = useState("");
  const [tpWebhookSecretInput, setTpWebhookSecretInput] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  async function load() {
    const res = await fetch("/api/settings", { cache: "no-store" });
    if (res.ok) {
      const next = (await res.json()) as SettingsPayload;
      setData(next);
      if (next.workspaceSecurity) {
        setWebhookUrlInput(next.workspaceSecurity.alertWebhookUrl || "");
        setWebhookTypeInput(next.workspaceSecurity.alertChannelType || "auto");
        setTpWebhookSecretInput(next.workspaceSecurity.trustpilotWebhookSecret || "");
      }
    }
  }

  useEffect(() => {
    let active = true;
    fetch("/api/settings", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: SettingsPayload | null) => {
        if (active && d) {
          setData(d);
          if (d.workspaceSecurity) {
            setWebhookUrlInput(d.workspaceSecurity.alertWebhookUrl || "");
            setWebhookTypeInput(d.workspaceSecurity.alertChannelType || "auto");
            setTpWebhookSecretInput(d.workspaceSecurity.trustpilotWebhookSecret || "");
          }
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function saveVaultRef(hostingAccountId: number) {
    setMsg("");
    setErr("");
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "update_hosting_vault",
        hostingAccountId,
        vaultCredentialRef: vaultInput,
        portalUrl: portalUrlInput,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      setErr(d.error || "Failed saving portal & vault settings");
      return;
    }
    setEditingHostId(null);
    setMsg("Updated hosting portal URL & opaque vault reference.");
    await load();
  }

  async function handleAddMember(e: React.FormEvent) {
    e.preventDefault();
    setMsg("");
    setErr("");
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "create_user",
        newUser: {
          name: memberName,
          email: memberEmail,
          password: memberPassword,
          jobTitle: memberJobTitle,
          role: memberRole,
        },
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      setErr(d.error || "Failed adding team member");
      return;
    }
    setMemberName("");
    setMemberEmail("");
    setMemberPassword("");
    setMemberJobTitle("Team Member");
    setShowAddMember(false);
    setMsg(`Added team member ${d.createdUser?.name}.`);
    await load();
  }

  async function handleRemoveMember(userId: number, name: string) {
    setMsg("");
    setErr("");
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "delete_user", userId }),
    });
    const d = await res.json();
    if (!res.ok) {
      setErr(d.error || "Failed removing team member");
      return;
    }
    setMsg(`Removed ${name} from active team.`);
    await load();
  }

  async function handleChangeOwnPassword(e: React.FormEvent) {
    e.preventDefault();
    setMsg("");
    setErr("");
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "change_own_password",
        currentPassword,
        newPassword: newOwnPassword,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      setErr(d.error || "Password update failed");
      return;
    }
    setCurrentPassword("");
    setNewOwnPassword("");
    setMsg("Your password has been updated securely.");
  }

  async function handleResetUserPassword(userId: number, name: string) {
    setMsg("");
    setErr("");
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "reset_user_password",
        userId,
        newPassword: resetPasswordInput,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      setErr(d.error || "Failed resetting password");
      return;
    }
    setResetUserId(null);
    setResetPasswordInput("");
    setMsg(`Reset password for ${name} and revoked old sessions.`);
  }

  async function handleRegenerateInviteCode() {
    setMsg("");
    setErr("");
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "update_workspace_security", regenerateInviteCode: true }),
    });
    const d = await res.json();
    if (!res.ok) {
      setErr(d.error || "Failed regenerating invite code");
      return;
    }
    setMsg(`Generated new Workspace Invite Code: ${d.workspaceSecurity?.signupInviteCode}`);
    await load();
  }

  async function handleSaveAlertWebhook(e: React.FormEvent) {
    e.preventDefault();
    setMsg("");
    setErr("");
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "update_workspace_security",
        alertWebhookUrl: webhookUrlInput,
        alertChannelType: webhookTypeInput,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      setErr(d.error || "Failed saving alert webhook");
      return;
    }
    setMsg("Saved external alert webhook configuration.");
    await load();
  }

  async function handleSaveTrustpilotConfig(e: React.FormEvent) {
    e.preventDefault();
    setMsg("");
    setErr("");
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "update_workspace_security",
        ...(tpApiKeyInput.trim() ? { trustpilotApiKey: tpApiKeyInput.trim() } : {}),
        ...(tpWebhookSecretInput.trim()
          ? { trustpilotWebhookSecret: tpWebhookSecretInput.trim() }
          : {}),
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      setErr(d.error || "Failed saving Trustpilot API settings");
      return;
    }
    setTpApiKeyInput("");
    setMsg("Saved Trustpilot Business API & daily webhook settings.");
    await load();
  }

  async function handleSendTestAlert() {
    setMsg("");
    setErr("");
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "send_test_alert" }),
    });
    const d = await res.json();
    if (!res.ok) {
      setErr(d.error || "Test alert failed");
      return;
    }
    setMsg("Test UP → DOWN alert delivered to webhook successfully!");
  }

  async function handleExportVaultCsv() {
    if (!data) return;
    setExportingCsv(true);
    setMsg("");
    setErr("");
    try {
      const res = await fetch("/api/websites?limit=600", { cache: "no-store" });
      if (!res.ok) throw new Error("Failed loading websites for autofill export");
      const payload = (await res.json()) as {
        websites: Array<{
          name: string;
          canonicalDomain: string;
          adminUrl: string;
          humanVaultRef: string;
          fieldProvenance?: { accountUser?: { source?: string } };
          hostingAccount?: { displayName?: string; portalUrl?: string } | null;
        }>;
      };

      const escapeCsv = (val: string) => `"${String(val ?? "").replace(/"/g, '""')}"`;
      const rows: string[] = ["name,login_uri,login_username,notes"];

      for (const h of data.hostingAccounts) {
        if (!h.portalUrl) continue;
        rows.push(
          [
            escapeCsv(`Hosting: ${h.displayName}`),
            escapeCsv(h.portalUrl),
            escapeCsv(h.accountIdentifier),
            escapeCsv(`Provider: ${h.provider} | VaultRef: ${h.vaultCredentialRef || "Add password in vault"}`),
          ].join(",")
        );
      }

      for (const w of payload.websites ?? []) {
        const uri = w.adminUrl || `https://${w.canonicalDomain}`;
        const username = w.fieldProvenance?.accountUser?.source || "";
        rows.push(
          [
            escapeCsv(`Site Admin: ${w.canonicalDomain}`),
            escapeCsv(uri),
            escapeCsv(username),
            escapeCsv(
              `Host: ${w.hostingAccount?.displayName || "Unlinked"} | VaultRef: ${w.humanVaultRef || "Add password in vault"}`
            ),
          ].join(",")
        );
      }

      const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "opspulse-vault-autofill-urls-usernames.csv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setMsg(
        `Exported ${rows.length - 1} portal URLs & usernames (0 passwords included) for 1Password/Bitwarden/Chrome autofill import.`
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Export failed");
    } finally {
      setExportingCsv(false);
    }
  }

  return (
    <AppShell breadcrumbRoot="System" breadcrumbPage="Settings">
      <div className="mx-auto max-w-[1440px] space-y-6 px-4 py-6 lg:px-7">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1f2433] pb-5">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white">
              Integrations, Vault &amp; Access Settings
            </h1>
            <p className="mt-1 text-[13px] text-slate-400">
              Hosting portal autofill URLs, opaque vault references, server-enforced RBAC roles, and sync coverage.
            </p>
          </div>
          {data && (
            <button
              type="button"
              disabled={exportingCsv}
              onClick={handleExportVaultCsv}
              className="btn-primary-violet inline-flex h-10 items-center gap-2 rounded-xl px-4 text-[12px] font-medium shadow-sm"
            >
              <Download className="size-4" />
              <span>
                {exportingCsv
                  ? "Exporting..."
                  : "Export Vault Autofill CSV (URLs & Usernames Only)"}
              </span>
            </button>
          )}
        </div>

        {!data ? (
          <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-8 text-[13px] text-slate-400">
            Loading system configuration...
          </div>
        ) : (
          <div className="space-y-6">
            {msg && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-[12px] text-emerald-300">
                {msg}
              </div>
            )}
            {err && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-[12px] text-rose-300">
                {err}
              </div>
            )}

            {/* 4-Card System Overview Strip */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <button
                type="button"
                onClick={() => setActiveTab("hosting")}
                className={`rounded-2xl border p-4 text-left transition-all ${
                  activeTab === "hosting"
                    ? "border-indigo-500/60 bg-[#1a1d2b] ring-1 ring-indigo-500/30"
                    : "border-[#2a2a33] bg-[#161822] hover:border-[#3c3f52]"
                }`}
              >
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Hosting Accounts
                </div>
                <div className="mt-2 flex items-baseline justify-between">
                  <span className="text-2xl font-bold text-white">
                    {data.hostingAccounts.length}
                  </span>
                  <span className="text-[11px] text-indigo-300">
                    {data.hostingAccounts.filter((h) => Boolean(h.portalUrl)).length} portals mapped
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("integrations")}
                className={`rounded-2xl border p-4 text-left transition-all ${
                  activeTab === "integrations"
                    ? "border-indigo-500/60 bg-[#1a1d2b] ring-1 ring-indigo-500/30"
                    : "border-[#2a2a33] bg-[#161822] hover:border-[#3c3f52]"
                }`}
              >
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Integrations
                </div>
                <div className="mt-2 flex items-baseline justify-between">
                  <span className="text-2xl font-bold text-white">{data.integrations.length}</span>
                  <span className="text-[11px] text-emerald-400">
                    {data.integrations.filter((i) => i.status === "connected").length} connected
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("users")}
                className={`rounded-2xl border p-4 text-left transition-all ${
                  activeTab === "users"
                    ? "border-indigo-500/60 bg-[#1a1d2b] ring-1 ring-indigo-500/30"
                    : "border-[#2a2a33] bg-[#161822] hover:border-[#3c3f52]"
                }`}
              >
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Team &amp; RBAC
                </div>
                <div className="mt-2 flex items-baseline justify-between">
                  <span className="text-2xl font-bold text-white">{data.users.length}</span>
                  <span className="text-[11px] text-slate-400">DB: {data.dbDriver}</span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("imports")}
                className={`rounded-2xl border p-4 text-left transition-all ${
                  activeTab === "imports"
                    ? "border-emerald-500/60 bg-[#1a1d2b] ring-1 ring-emerald-500/30"
                    : "border-[#2a2a33] bg-[#161822] hover:border-[#3c3f52]"
                }`}
              >
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Plaintext Secrets
                </div>
                <div className="mt-2 flex items-baseline justify-between">
                  <span className="text-2xl font-bold text-emerald-400">0</span>
                  <span className="text-[11px] text-emerald-300">
                    {data.importBatches?.length ?? 0} audited imports
                  </span>
                </div>
              </button>
            </div>

            {/* Underline Navigation Tabs */}
            <div className="flex flex-wrap gap-6 border-b border-[#1f2433] text-[13px] font-medium">
              {(
                [
                  { id: "hosting", label: `Hosting & Vault (${data.hostingAccounts.length})` },
                  { id: "integrations", label: `Integrations (${data.integrations.length})` },
                  { id: "imports", label: `Imports Audit (${data.importBatches?.length ?? 0})` },
                  { id: "users", label: `Team & RBAC (${data.users.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`border-b-2 pb-3 transition-colors ${
                    activeTab === tab.id
                      ? "border-[#6366f1] text-white"
                      : "border-transparent text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Integrations */}
            {activeTab === "integrations" && (
            <section className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
              <div className="mb-4 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <Wrench className="size-4 text-indigo-400" />
                  <h2 className="text-[15px] font-semibold text-white">
                    Provider Integrations &amp; Coverage
                  </h2>
                </div>
                <StatusBadge label={`DB Driver: ${data.dbDriver}`} tone="violet" />
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {data.integrations.map((intg) => (
                  <div
                    key={intg.id}
                    className="rounded-xl border border-[#2a2a33] bg-[#0e1017] p-3.5 text-[12px]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-white">{intg.displayName}</span>
                      <StatusBadge
                        label={intg.status}
                        tone={
                          intg.status === "connected"
                            ? "emerald"
                            : intg.status === "sandbox"
                            ? "violet"
                            : intg.status === "error"
                            ? "crimson"
                            : "amber"
                        }
                      />
                    </div>
                    <div className="mt-1.5 text-[11px] text-slate-400">
                      Coverage: {intg.coverageCount} sites · Last sync:{" "}
                      {intg.lastSuccessfulSyncAt
                        ? new Date(intg.lastSuccessfulSyncAt).toLocaleString()
                        : "Never"}
                    </div>
                    {intg.lastError && (
                      <div className="mt-1.5 text-[11px] text-amber-300">{intg.lastError}</div>
                    )}
                  </div>
                ))}
              </div>

              {/* External Alert Channels (Slack / Discord / Webhook) */}
              <div className="mt-5 rounded-2xl border border-[#2a2a33] bg-[#0e1017] p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[14px] font-semibold text-white">
                      External Alert Channels (Slack / Discord / Webhook)
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Automatically pushes UP &rarr; DOWN outages and recovery alerts even when the browser tab is closed.
                    </p>
                  </div>
                  <StatusBadge
                    label={data.workspaceSecurity?.webhookConfigured ? "Webhook Active" : "Not Configured"}
                    tone={data.workspaceSecurity?.webhookConfigured ? "emerald" : "amber"}
                  />
                </div>
                {data.user.role === "admin" ? (
                  <form
                    onSubmit={handleSaveAlertWebhook}
                    className="grid grid-cols-1 gap-2.5 md:grid-cols-[1fr_160px_auto_auto]"
                  >
                    <input
                      value={webhookUrlInput}
                      onChange={(e) => setWebhookUrlInput(e.target.value)}
                      placeholder="https://hooks.slack.com/services/... or Discord webhook URL"
                      className="h-9 rounded-xl border border-[#2a2a33] bg-[#161822] px-3 font-mono text-[12px] text-slate-100 outline-none focus:border-indigo-500/60"
                    />
                    <select
                      value={webhookTypeInput}
                      onChange={(e) =>
                        setWebhookTypeInput(e.target.value as "auto" | "slack" | "discord" | "generic")
                      }
                      className="h-9 rounded-xl border border-[#2a2a33] bg-[#161822] px-3 text-[12px] text-slate-100 outline-none"
                    >
                      <option value="auto">Auto-detect</option>
                      <option value="slack">Slack Format</option>
                      <option value="discord">Discord Format</option>
                      <option value="generic">Generic JSON</option>
                    </select>
                    <button
                      type="submit"
                      className="btn-primary-violet h-9 rounded-xl px-4 text-[12px] font-semibold"
                    >
                      Save Webhook
                    </button>
                    <button
                      type="button"
                      onClick={handleSendTestAlert}
                      className="h-9 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 text-[12px] font-medium text-emerald-300 hover:bg-emerald-500/20"
                    >
                      Send Test Alert
                    </button>
                  </form>
                ) : (
                  <div className="text-[12px] text-slate-400">
                    Managed by Head of Development (Ahsan Sahal).
                  </div>
                )}
              </div>

              {/* Official Trustpilot Business API & Daily Snapshot Webhook */}
              <div className="mt-4 rounded-2xl border border-[#2a2a33] bg-[#0e1017] p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[14px] font-semibold text-white">
                      Trustpilot Daily Review Sync (Official Business API &amp; Webhook)
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Add your official Trustpilot Business API Key to run automated daily New Added &amp; Old Removed diffs with zero HTTP 403 blocks, or push snapshots to{" "}
                      <code className="text-indigo-300">POST /api/webhooks/trustpilot-snapshot</code>.
                    </p>
                  </div>
                  <StatusBadge
                    label={
                      data.workspaceSecurity?.trustpilotApiConfigured
                        ? `API Connected (${data.workspaceSecurity.trustpilotApiKeyHint || "active"})`
                        : "API Key Not Set"
                    }
                    tone={data.workspaceSecurity?.trustpilotApiConfigured ? "emerald" : "amber"}
                  />
                </div>
                {data.user.role === "admin" ? (
                  <form
                    onSubmit={handleSaveTrustpilotConfig}
                    className="grid grid-cols-1 gap-2.5 md:grid-cols-[1fr_1fr_auto]"
                  >
                    <input
                      type="password"
                      value={tpApiKeyInput}
                      onChange={(e) => setTpApiKeyInput(e.target.value)}
                      placeholder={
                        data.workspaceSecurity?.trustpilotApiConfigured
                          ? "Enter new Trustpilot API Key to replace..."
                          : "Trustpilot Business API Key (from developers.trustpilot.com)"
                      }
                      className="h-9 rounded-xl border border-[#2a2a33] bg-[#161822] px-3 font-mono text-[12px] text-slate-100 outline-none focus:border-indigo-500/60"
                    />
                    <input
                      value={tpWebhookSecretInput}
                      onChange={(e) => setTpWebhookSecretInput(e.target.value)}
                      placeholder="x-trustpilot-webhook-secret"
                      className="h-9 rounded-xl border border-[#2a2a33] bg-[#161822] px-3 font-mono text-[12px] text-slate-100 outline-none focus:border-indigo-500/60"
                    />
                    <button
                      type="submit"
                      className="btn-primary-violet h-9 rounded-xl px-4 text-[12px] font-semibold"
                    >
                      Save Trustpilot Config
                    </button>
                  </form>
                ) : (
                  <div className="text-[12px] text-slate-400">
                    Managed by workspace administrators.
                  </div>
                )}
              </div>
            </section>
            )}

            {/* Hosting Accounts & Vault */}
            {activeTab === "hosting" && (
            <section className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <Server className="size-4 text-indigo-400" />
                  <div>
                    <h2 className="text-[15px] font-semibold text-white">
                      Hosting Inventory &amp; Opaque Vault References
                    </h2>
                    <p className="text-[11px] text-slate-400">
                      Browser password-manager links only — zero raw passwords stored on server.
                    </p>
                  </div>
                </div>
              </div>
              <div className="space-y-3">
                {data.hostingAccounts.map((h) => (
                  <div
                    key={h.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#2a2a33] bg-[#0e1017] p-4 text-[12px]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-white">
                        {h.displayName} <span className="text-slate-400">({h.provider})</span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-slate-400">
                        Vault Ref: {h.vaultCredentialRef || "Missing"} · Ownership: {h.ownership}
                        {h.accountIdentifier ? ` · Account: ${h.accountIdentifier}` : ""}
                      </div>
                      {h.portalUrl && (
                        <div className="mt-1.5 flex items-center gap-1.5 text-[11px]">
                          <span className="text-slate-500">Portal URL:</span>
                          <a
                            href={h.portalUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 truncate font-mono text-indigo-300 hover:text-indigo-200 hover:underline"
                          >
                            <span className="truncate">{h.portalUrl}</span>
                            <ExternalLink className="size-3 shrink-0" />
                          </a>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge
                        label={h.connectionStatus}
                        tone={h.connectionStatus === "connected" ? "emerald" : "amber"}
                      />
                      {data.user.role === "admin" && (
                        <button
                          type="button"
                          onClick={() => {
                            if (editingHostId === h.id) {
                              setEditingHostId(null);
                              return;
                            }
                            setEditingHostId(h.id);
                            setVaultInput(h.vaultCredentialRef);
                            setPortalUrlInput(h.portalUrl);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#2a2a33] bg-[#161822] px-3 py-1.5 text-[11px] font-medium text-slate-200 hover:border-indigo-500/50 hover:text-white"
                        >
                          <KeyRound className="size-3" />
                          <span>Edit Portal &amp; Vault</span>
                        </button>
                      )}
                    </div>

                    {editingHostId === h.id && (
                      <div className="mt-2 grid w-full grid-cols-1 gap-2.5 border-t border-[#222533] pt-3 md:grid-cols-[1.2fr_1fr_auto]">
                        <input
                          value={portalUrlInput}
                          onChange={(e) => setPortalUrlInput(e.target.value)}
                          placeholder="https://portal.cloud-hosting.us/billing/index.php?rp=/login"
                          className="h-9 rounded-xl border border-[#2a2a33] bg-[#161822] px-3 font-mono text-[12px] text-slate-100 outline-none focus:border-indigo-500/60"
                        />
                        <input
                          value={vaultInput}
                          onChange={(e) => setVaultInput(e.target.value)}
                          placeholder="vault://company/hosting/..."
                          className="h-9 rounded-xl border border-[#2a2a33] bg-[#161822] px-3 font-mono text-[12px] text-slate-100 outline-none focus:border-indigo-500/60"
                        />
                        <button
                          type="button"
                          onClick={() => saveVaultRef(h.id)}
                          className="btn-primary-violet h-9 rounded-xl px-4 text-[12px] font-medium"
                        >
                          Save
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
            )}

            {/* Imported Spreadsheets & Secret-Stripping Audit */}
            {activeTab === "imports" && (
              <section className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
                <div className="mb-4 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <Shield className="size-4 text-emerald-400" />
                    <h2 className="text-[15px] font-semibold text-white">
                      Imported Spreadsheets &amp; Secret-Stripping Audit
                    </h2>
                  </div>
                  <StatusBadge label="0 Plaintext Secrets Stored" tone="emerald" />
                </div>
                {!data.importBatches || data.importBatches.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#2a2a33] bg-[#0e1017]/50 py-8 text-center text-[12px] text-slate-500">
                    No spreadsheet imports recorded yet.
                  </div>
                ) : (
                  <div className="space-y-2.5 text-[12px]">
                    {data.importBatches.map((b) => (
                      <div
                        key={b.id}
                        className="rounded-xl border border-[#2a2a33] bg-[#0e1017] p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-white">{b.fileName}</span>
                          <span className="font-mono text-[11px] text-slate-400">
                            Rows: {b.totalRows} · Sites Created/Merged: {b.createdCount} · Skipped:{" "}
                            {b.skippedCount}
                          </span>
                        </div>
                        {b.skippedSecretColumns?.length > 0 && (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                            <span>Stripped columns/fields:</span>
                            {b.skippedSecretColumns.map((col) => (
                              <StatusBadge key={col} label={col} tone="amber" />
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* Users & RBAC */}
            {activeTab === "users" && (
            <section className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Shield className="size-4 text-emerald-400" />
                  <div>
                    <h2 className="text-[15px] font-semibold text-white">
                      Core Team &amp; Access Control
                    </h2>
                    <p className="text-[11px] text-slate-400">
                      Only authenticated members on this roster can sign in and access Operations.
                    </p>
                  </div>
                </div>
                {data.user.role === "admin" && (
                  <button
                    type="button"
                    onClick={() => setShowAddMember((v) => !v)}
                    className="btn-primary-violet inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-[12px] font-medium"
                  >
                    <Plus className="size-3.5" />
                    <span>Add Team Member</span>
                  </button>
                )}
              </div>

              {showAddMember && data.user.role === "admin" && (
                <form
                  onSubmit={handleAddMember}
                  className="mb-4 grid grid-cols-1 gap-2.5 rounded-xl border border-[#2a2a33] bg-[#0e1017] p-4 text-[12px] md:grid-cols-5"
                >
                  <input
                    required
                    value={memberName}
                    onChange={(e) => setMemberName(e.target.value)}
                    placeholder="Full Name"
                    className="h-9 rounded-xl border border-[#2a2a33] bg-[#161822] px-3 text-slate-100 outline-none"
                  />
                  <input
                    required
                    type="email"
                    value={memberEmail}
                    onChange={(e) => setMemberEmail(e.target.value)}
                    placeholder="Email"
                    className="h-9 rounded-xl border border-[#2a2a33] bg-[#161822] px-3 text-slate-100 outline-none"
                  />
                  <input
                    required
                    value={memberJobTitle}
                    onChange={(e) => setMemberJobTitle(e.target.value)}
                    placeholder="Designation"
                    className="h-9 rounded-xl border border-[#2a2a33] bg-[#161822] px-3 text-slate-100 outline-none"
                  />
                  <input
                    required
                    type="password"
                    minLength={8}
                    value={memberPassword}
                    onChange={(e) => setMemberPassword(e.target.value)}
                    placeholder="Password (8+ chars)"
                    className="h-9 rounded-xl border border-[#2a2a33] bg-[#161822] px-3 text-slate-100 outline-none"
                  />
                  <div className="flex gap-2">
                    <select
                      value={memberRole}
                      onChange={(e) => setMemberRole(e.target.value as "developer" | "admin")}
                      className="h-9 flex-1 rounded-xl border border-[#2a2a33] bg-[#161822] px-2.5 text-slate-100 outline-none"
                    >
                      <option value="developer">Member / Dev</option>
                      <option value="admin">Admin</option>
                    </select>
                    <button
                      type="submit"
                      className="btn-primary-violet h-9 rounded-xl px-4 font-semibold"
                    >
                      Save
                    </button>
                  </div>
                </form>
              )}

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[12px]">
                <thead>
                  <tr className="border-b border-[#2a2a33] text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <th className="py-2.5 pr-3">Name</th>
                    <th className="py-2.5 pr-3">Designation</th>
                    <th className="py-2.5 pr-3">Email</th>
                    <th className="py-2.5 pr-3">Role</th>
                    <th className="py-2.5 pr-3">Access Groups</th>
                    {data.user.role === "admin" && <th className="py-2.5 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#222533]">
                  {data.users.map((u) => (
                    <tr key={u.id} className="transition-colors hover:bg-[#0e1017]/80">
                      <td className="py-2.5 pr-3 font-semibold text-white">{u.name}</td>
                      <td className="py-2.5 pr-3 text-indigo-300">
                        {u.jobTitle || (u.role === "admin" ? "Head of Development" : "Team Member")}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-400">{u.email}</td>
                      <td className="py-2.5 pr-3">
                        <StatusBadge
                          label={u.role === "admin" ? "Admin / Orchestrator" : "Member"}
                          tone={u.role === "admin" ? "violet" : "emerald"}
                        />
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-300">
                        {u.accessGroups.join(", ")}
                      </td>
                      {data.user.role === "admin" && (
                        <td className="py-2.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setResetUserId(resetUserId === u.id ? null : u.id);
                                setResetPasswordInput("");
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2 py-1 text-[11px] text-indigo-300 hover:border-indigo-500/50 hover:text-white"
                            >
                              <KeyRound className="size-3" />
                              <span>Reset PW</span>
                            </button>
                            {u.id !== data.user.id ? (
                              <button
                                type="button"
                                onClick={() => handleRemoveMember(u.id, u.name)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#2a2a33] bg-[#0e1017] px-2 py-1 text-[11px] text-slate-400 hover:border-rose-500/40 hover:text-rose-300"
                              >
                                <Trash2 className="size-3" />
                                <span>Remove</span>
                              </button>
                            ) : (
                              <span className="px-1.5 text-[11px] text-slate-500">Current</span>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {resetUserId !== null && data.user.role === "admin" && (
              <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-indigo-500/30 bg-[#0e1017] p-3 text-[12px]">
                <span className="font-medium text-indigo-300">
                  Reset password for{" "}
                  {data.users.find((u) => u.id === resetUserId)?.name ?? `#${resetUserId}`}:
                </span>
                <input
                  type="password"
                  minLength={8}
                  value={resetPasswordInput}
                  onChange={(e) => setResetPasswordInput(e.target.value)}
                  placeholder="New password (8+ chars)"
                  className="h-8 w-56 rounded-xl border border-[#2a2a33] bg-[#161822] px-3 text-white outline-none"
                />
                <button
                  type="button"
                  onClick={() =>
                    handleResetUserPassword(
                      resetUserId,
                      data.users.find((u) => u.id === resetUserId)?.name ?? "member"
                    )
                  }
                  className="btn-primary-violet h-8 rounded-xl px-3.5 text-[12px] font-semibold"
                >
                  Confirm Reset
                </button>
                <button
                  type="button"
                  onClick={() => setResetUserId(null)}
                  className="h-8 rounded-xl border border-[#2a2a33] px-3 text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
              </div>
            )}

            <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
              {data.user.role === "admin" && (
                <div className="rounded-2xl border border-[#2a2a33] bg-[#0e1017] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-[13px] font-semibold text-white">
                        Workspace Signup Invite Code
                      </h3>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        Required for anyone registering on /signup. Prevents unauthorized public access.
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <code className="rounded-xl border border-[#2a2a33] bg-[#161822] px-3 py-1.5 font-mono text-[12px] font-semibold text-indigo-300">
                      {data.workspaceSecurity?.signupInviteCode || "OPS-TEAM-2026"}
                    </code>
                    <button
                      type="button"
                      onClick={handleRegenerateInviteCode}
                      className="rounded-xl border border-[#2a2a33] bg-[#161822] px-3 py-1.5 text-[11px] font-medium text-slate-200 hover:border-indigo-500/50 hover:text-white"
                    >
                      Regenerate Code
                    </button>
                  </div>
                </div>
              )}

              <form
                onSubmit={handleChangeOwnPassword}
                className="rounded-2xl border border-[#2a2a33] bg-[#0e1017] p-4"
              >
                <h3 className="text-[13px] font-semibold text-white">Change My Password</h3>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto]">
                  <input
                    required
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Current password"
                    className="h-9 rounded-xl border border-[#2a2a33] bg-[#161822] px-3 text-[12px] text-white outline-none"
                  />
                  <input
                    required
                    type="password"
                    minLength={8}
                    value={newOwnPassword}
                    onChange={(e) => setNewOwnPassword(e.target.value)}
                    placeholder="New password (8+ chars)"
                    className="h-9 rounded-xl border border-[#2a2a33] bg-[#161822] px-3 text-[12px] text-white outline-none"
                  />
                  <button
                    type="submit"
                    className="btn-primary-violet h-9 rounded-xl px-4 text-[12px] font-semibold"
                  >
                    Update
                  </button>
                </div>
              </form>
            </div>
            <p className="mt-4 text-[11px] text-slate-500">
              Future SEO, SMM, and Sales modules share the underlying Client &amp; Website tables and
              remain hidden from active navigation until implemented.
            </p>
          </section>
          )}
        </div>
      )}
      </div>
    </AppShell>
  );
}
