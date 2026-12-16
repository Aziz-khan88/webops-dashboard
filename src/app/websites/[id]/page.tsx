"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  ExternalLink,
  GitBranch,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { AppShell, type ShellUser } from "@/components/shell/AppShell";
import { StatusBadge } from "@/components/shell/StatusBadge";
import { AssignTaskModal } from "@/components/tasks/AssignTaskModal";
import { TaskReviewDrawer, type ReviewTaskItem } from "@/components/tasks/TaskReviewDrawer";
import {
  EnvEditorModal,
  type EnvEditorSiteTarget,
} from "@/components/infra/EnvEditorModal";
import { classifyEndpointIp, extractResolvedIps } from "@/lib/ipClassification";
import {
  CheckLatencySparkline,
  LatencyTrendCard,
  PerformanceGaugeCard,
} from "@/components/charts/OpsCharts";

interface WebsiteDetailPayload {
  website: {
    id: number;
    clientId: number;
    name: string;
    canonicalUrl: string;
    canonicalDomain: string;
    platform: "wordpress" | "shopify" | "custom" | "other";
    platformDetail: string;
    ownershipType: "company_managed" | "client_owned" | "shared";
    onboardingStatus: string;
    healthStatus: "healthy" | "degraded" | "down" | "unknown";
    previousHealthStatus?: string;
    lastStatusChangeAt?: string | null;
    lifecycleStatus?: "active" | "client_left" | "paused" | "archived";
    lifecycleNote?: string;
    lastWorkUpdateAt?: string | null;
    lastWorkSummary?: string;
    adminUrl: string;
    humanVaultRef: string;
    serviceVaultRef: string;
    delegatedAdminEnabled: boolean;
    wpConnectorStatus: "connected" | "disconnected" | "sandbox" | "error";
    wpApiBaseUrl: string;
    hostingAccountId: number | null;
    hostMatchStatus: string;
    hostMatchCandidates: Array<{
      hostingAccountId: number;
      displayName: string;
      provider: string;
      matchedDomain: string;
    }>;
    missingAccessInstruction: string;
    registrarName: string;
    registrarPortalUrl: string;
    dnsProvider: string;
    publicEndpointIp: string;
    originIp: string;
    domainExpiryDate: string | null;
    domainAutoRenew: string;
    sslExpiryDate: string | null;
    sslIssuer: string;
    sslAutoRenew: string;
    hostingExpiryDate: string | null;
    hostingAutoRenew: string;
    billingDataAvailable: boolean;
    fieldProvenance: Record<
      string,
      { source: string; checkedAt: string; status: "verified" | "suggested" | "needs_input"; manualLocked?: boolean }
    >;
    needsVaultLink: boolean;
    isDemo: boolean;
  };
  client: {
    id: number;
    name: string;
    recordType: string;
    niche: string;
    audience: string;
    accessGroup: string;
  };
  hostingAccount: {
    id: number;
    provider: string;
    displayName: string;
    ownership: string;
    accountIdentifier: string;
    serverName: string;
    portalUrl: string;
    vaultCredentialRef: string;
    delegatedSignInSupported: boolean;
    delegatedProviderType: string;
    connectionStatus: string;
  } | null;
  allHostingAccounts: Array<{ id: number; displayName: string; provider: string; ownership: string }>;
  domains: Array<{ id: number; domain: string; isCanonical: boolean; isConfirmedAlias: boolean }>;
  environments: Array<{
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
    lastDeployedAt: string | null;
    deploymentStatus: string;
    deploymentPortalUrl: string;
    connectionStatus: string;
    lastSyncedAt: string | null;
  }>;
  monitoringConfig: {
    isEnabled: boolean;
    uptimeIntervalMinutes: number;
    failureThreshold: number;
    performanceSchedule: "daily" | "weekly" | "manual";
    consecutiveFailures: number;
    lastCheckAt: string | null;
    lastSuccessAt: string | null;
    lastPerformanceAt: string | null;
  } | null;
  uptimeChecks: Array<{
    id: number;
    checkedAt: string;
    statusCode: number | null;
    responseTimeMs: number | null;
    outcome: string;
    failureCategory?: string;
    observedFailure: string;
    rootCause: string;
  }>;
  incidents: Array<{
    id: number;
    status: "open" | "resolved";
    severity: string;
    title: string;
    observedFailure: string;
    rootCause: string;
    timeline: Array<{ at: string; event: string; detail: string; statusCode?: number | null }>;
    startedAt: string;
    confirmedAt: string;
    resolvedAt: string | null;
  }>;
  performanceRuns: Array<{
    id: number;
    checkedAt: string;
    measurementSource: string;
    performanceScore: number | null;
    ttfbMs: number | null;
    lcpMs: number | null;
    clsScore: string | null;
  }>;
  activityLogs: Array<{
    id: number;
    actorLabel: string;
    eventType: string;
    summary: string;
    createdAt: string;
  }>;
  aiTasks: ReviewTaskItem[];
  users: Array<{ id: number; name: string; initials: string; role: string }>;
  vaultStatus: {
    human: { hasRef: boolean; isValidRefFormat: boolean; envKeyHint: string; runtimeSecretConfigured: boolean };
    service: { hasRef: boolean; isValidRefFormat: boolean; envKeyHint: string; runtimeSecretConfigured: boolean };
  };
}

type DetailTab = "overview" | "access" | "infra" | "monitoring" | "activity" | "tasks";

const PROVENANCE_LABELS: Record<string, { label: string; glyph: string; sub: string }> = {
  accountUser: { label: "Admin Login Account", glyph: "U", sub: "Portal Username" },
  credentialAudit: { label: "Credential Hygiene Audit", glyph: "K", sub: "Vault & Password Audit" },
  dnsProvider: { label: "DNS Zone Provider", glyph: "D", sub: "NS Lookup" },
  hostingStatus: { label: "Hosting Plan & Status", glyph: "H", sub: "Hosting Inventory" },
  importSource: { label: "Inventory Import Source", glyph: "S", sub: "Portfolio Sync" },
  sslExpiryDate: { label: "SSL / TLS Certificate", glyph: "🔒", sub: "TLS Handshake" },
  route53Zone: { label: "AWS Route 53 Zone", glyph: "R", sub: "Cloud DNS Zone" },
  cloudSpec: { label: "Cloud / Server Specs", glyph: "C", sub: "Compute Spec" },
  inventoryHistory: { label: "Inventory History", glyph: "I", sub: "Audit Timeline" },
  platform: { label: "Platform Fingerprint", glyph: "P", sub: "HTTP Discovery" },
  publicEndpointIp: { label: "Public Endpoint IP", glyph: "IP", sub: "A Record" },
  originIp: { label: "Origin Server IP", glyph: "O", sub: "Origin Verification" },
};

function getDomainInitials(domain: string): string {
  const clean = domain.replace(/^www\./, "").replace(/[^a-z0-9]/gi, "");
  return (clean.slice(0, 2) || "WS").toUpperCase();
}

export default function WebsiteDetailPage() {
  const params = useParams<{ id: string }>();
  const websiteId = Number(params.id);

  const [detail, setDetail] = useState<WebsiteDetailPayload | null>(null);
  const [user, setUser] = useState<ShellUser | null>(null);
  const [tab, setTab] = useState<DetailTab>("overview");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [bannerMsg, setBannerMsg] = useState("");
  const [toast, setToast] = useState<{ msg: string; tone: "success" | "info" | "error" } | null>(
    null
  );
  const [busy, setBusy] = useState(false);
  const [nowTs] = useState(() => Date.now());

  const [assignOpen, setAssignOpen] = useState(false);
  const [vaultModalOpen, setVaultModalOpen] = useState(false);
  const [workPanelOpen, setWorkPanelOpen] = useState(false);
  const [workNote, setWorkNote] = useState("");
  const [selectedTask, setSelectedTask] = useState<ReviewTaskItem | null>(null);
  const [resumeVaultRef, setResumeVaultRef] = useState("");
  const [envEditorTarget, setEnvEditorTarget] = useState<EnvEditorSiteTarget | null>(null);

  // Editable overview/infra fields
  const [platform, setPlatform] = useState("wordpress");
  const [platformDetail, setPlatformDetail] = useState("");
  const [adminUrl, setAdminUrl] = useState("");
  const [humanVaultRef, setHumanVaultRef] = useState("");
  const [serviceVaultRef, setServiceVaultRef] = useState("");
  const [registrarName, setRegistrarName] = useState("");
  const [dnsProvider, setDnsProvider] = useState("");
  const [publicEndpointIp, setPublicEndpointIp] = useState("");
  const [originIp, setOriginIp] = useState("");
  const [hostingAccountId, setHostingAccountId] = useState("");

  function showToast(msg: string, tone: "success" | "info" | "error" = "success") {
    setToast({ msg, tone });
    setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 3000);
  }

  const syncFormState = useCallback((w: WebsiteDetailPayload["website"]) => {
    setPlatform(w.platform);
    setPlatformDetail(w.platformDetail || "");
    setAdminUrl(w.adminUrl || "");
    setHumanVaultRef(w.humanVaultRef || "");
    setServiceVaultRef(w.serviceVaultRef || "");
    setRegistrarName(w.registrarName || "");
    setDnsProvider(w.dnsProvider || "");
    setPublicEndpointIp(w.publicEndpointIp || "");
    setOriginIp(w.originIp || "");
    setHostingAccountId(w.hostingAccountId ? String(w.hostingAccountId) : "");
  }, []);

  const loadDetail = useCallback(async () => {
    try {
      const [meRes, res] = await Promise.all([
        fetch("/api/auth/me"),
        fetch(`/api/websites/${websiteId}`, { cache: "no-store" }),
      ]);
      if (meRes.ok) {
        const me = await meRes.json();
        setUser(me.user ?? null);
      }
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to load website");
        setLoading(false);
        return;
      }
      setDetail(data);
      syncFormState(data.website);
      if (selectedTask) {
        const refreshedTask = (data.aiTasks ?? []).find(
          (t: ReviewTaskItem) => t.id === selectedTask.id
        );
        if (refreshedTask) setSelectedTask(refreshedTask);
      }
      setLoading(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error");
      setLoading(false);
    }
  }, [websiteId, selectedTask, syncFormState]);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch("/api/auth/me").then((r) => (r.ok ? r.json() : null)),
      fetch(`/api/websites/${websiteId}`, { cache: "no-store" }).then(async (r) => ({
        ok: r.ok,
        data: await r.json(),
      })),
    ])
      .then(([me, res]) => {
        if (!active) return;
        if (me?.user) setUser(me.user);
        if (!res.ok) {
          setError(res.data?.error || "Failed to load website");
          setLoading(false);
          return;
        }
        const data = res.data as WebsiteDetailPayload;
        setDetail(data);
        syncFormState(data.website);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Network error");
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [websiteId, syncFormState]);

  async function launchPortal(
    target: "site" | "admin" | "hosting" | "registrar" | "repo" | "deployment",
    url: string
  ) {
    if (!url) return;
    window.open(url, "_blank", "noopener,noreferrer");
    await fetch(`/api/websites/${websiteId}/launch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ target }),
    });
    await loadDetail();
  }

  async function delegatedSignIn(targetType: "admin" | "hosting") {
    setBusy(true);
    setBannerMsg("");
    try {
      const res = await fetch(`/api/websites/${websiteId}/delegated-signin`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targetType }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Delegated sign-in failed");
        return;
      }
      window.open(data.portalLaunchPath, "_blank", "noopener,noreferrer");
      const msg = `Issued 60s single-use delegated ${targetType} sign-in ticket via ${data.providerLabel}.`;
      setBannerMsg(msg);
      showToast(msg, "success");
      await loadDetail();
    } finally {
      setBusy(false);
    }
  }

  async function saveWebsitePatch(patch: Record<string, unknown>, msg: string): Promise<boolean> {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/websites/${websiteId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Update failed");
        showToast(data.error || "Update failed", "error");
        return false;
      }
      setBannerMsg(msg);
      showToast(msg, "success");
      await loadDetail();
      return true;
    } finally {
      setBusy(false);
    }
  }

  async function resolveHost(hostingAccountId: number) {
    setBusy(true);
    try {
      const res = await fetch(`/api/websites/${websiteId}/resolve-host`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "select_host", hostingAccountId }),
      });
      if (res.ok) {
        setBannerMsg("Authoritative hosting account linked.");
        showToast("Hosting account linked", "success");
        await loadDetail();
      }
    } finally {
      setBusy(false);
    }
  }

  async function resumeClientOnboarding() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/websites/${websiteId}/resolve-host`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "resume_client_access",
          humanVaultRef: resumeVaultRef.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed resuming onboarding");
        return;
      }
      setBannerMsg("Client access confirmed and onboarding resumed.");
      showToast("Client access confirmed", "success");
      await loadDetail();
    } finally {
      setBusy(false);
    }
  }

  async function runProbe(simulatedOutcome?: "fail" | "ok") {
    setBusy(true);
    setError("");
    try {
      const simulatedProbe =
        simulatedOutcome === "fail"
          ? {
              ok: false,
              statusCode: 503,
              responseTimeMs: 420,
              outcome: "http_error",
              failureCategory: "HTTP 503 Service Unavailable",
              observedFailure: "Simulated probe returned HTTP 503",
            }
          : simulatedOutcome === "ok"
          ? {
              ok: true,
              statusCode: 200,
              responseTimeMs: 142,
              outcome: "up",
            }
          : undefined;

      const res = await fetch(`/api/websites/${websiteId}/probe`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          runPerformance: !simulatedOutcome,
          runRenewalScan: true,
          simulatedProbe,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Probe failed");
        return;
      }
      const msg = `Probe: ${data.probe.outcome} · consecutive failures: ${data.probe.consecutiveFailures}`;
      setBannerMsg(msg);
      showToast(msg, "info");
      await loadDetail();
    } finally {
      setBusy(false);
    }
  }

  async function syncDeployments() {
    setBusy(true);
    try {
      const res = await fetch(`/api/websites/${websiteId}/sync-deployments`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "sync_all" }),
      });
      if (res.ok) {
        setBannerMsg("Deployment status sync completed.");
        showToast("Deployment status synced", "success");
        await loadDetail();
      }
    } finally {
      setBusy(false);
    }
  }

  function openEnvEditor(env?: WebsiteDetailPayload["environments"][0] | null) {
    if (!detail) return;
    setEnvEditorTarget({
      websiteId: detail.website.id,
      domain: detail.website.canonicalDomain,
      canonicalUrl: detail.website.canonicalUrl,
      hostingAccountId: detail.website.hostingAccountId,
      publicEndpointIp: detail.website.publicEndpointIp,
      originIp: detail.website.originIp,
      dnsProvider: detail.website.dnsProvider,
      env: env
        ? {
            id: env.id,
            envType: env.envType,
            url: env.url,
            repoUrl: env.repoUrl,
            providerType: env.providerType,
            providerProjectId: env.providerProjectId,
            accountOrTeam: env.accountOrTeam,
            awsService: env.awsService,
            awsRegion: env.awsRegion,
            declaredBranch: env.declaredBranch,
            deploymentPortalUrl: env.deploymentPortalUrl,
          }
        : null,
    });
  }

  async function deleteEnv(envId: number) {
    setBusy(true);
    try {
      const res = await fetch(`/api/websites/${websiteId}/sync-deployments`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "delete_env", envId }),
      });
      if (res.ok) {
        setBannerMsg("Removed deployment environment record.");
        showToast("Environment removed", "info");
        await loadDetail();
      } else {
        const data = await res.json().catch(() => ({}));
        showToast(data.error || "Failed removing environment", "error");
      }
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <AppShell breadcrumbRoot="Websites" breadcrumbPage="Loading...">
        <div className="p-8 text-[13px] text-[#8a8a99]">Loading website details...</div>
      </AppShell>
    );
  }

  if (!detail) {
    return (
      <AppShell breadcrumbRoot="Websites" breadcrumbPage="Restricted / Not Found">
        <div className="p-8">
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-4 text-[13px] text-rose-300">
            {error || "Website unavailable."}
          </div>
          <Link href="/websites" className="mt-4 inline-block text-[13px] text-indigo-400">
            &larr; Back to Websites
          </Link>
        </div>
      </AppShell>
    );
  }

  const { website, client, hostingAccount, environments } = detail;
  const prodEnv = environments.find((e) => e.envType === "production") ?? environments[0] ?? null;
  const latestChk = detail.uptimeChecks[0] ?? null;
  const latestPerfRun = detail.performanceRuns[0] ?? null;
  const isViewer = user?.role === "viewer";
  const canEdit = user ? user.role === "admin" || user.role === "developer" : false;
  const canAssignTasks = user ? user.role !== "viewer" : false;
  const openIncidentsCount = detail.incidents.filter((i) => i.status === "open").length;

  const accountUser = website.fieldProvenance?.accountUser?.source ?? "";
  const credAuditText = website.fieldProvenance?.credentialAudit?.source ?? "";
  const isUp = website.healthStatus === "healthy";
  const isDown = website.healthStatus === "down";
  const statusPillLabel = isUp
    ? `UP · HTTP ${latestChk?.statusCode ?? 200}`
    : isDown
    ? latestChk?.failureCategory
      ? `DOWN · ${latestChk.failureCategory}`
      : `DOWN · ${latestChk?.outcome?.toUpperCase() ?? "OFFLINE"}`
    : website.healthStatus === "degraded"
    ? latestChk?.failureCategory
      ? `WARN · ${latestChk.failureCategory}`
      : `WARN · HTTP ${latestChk?.statusCode ?? "DEGRADED"}`
    : "CHECKING...";

  const sslDaysLeft = website.sslExpiryDate
    ? Math.ceil((new Date(website.sslExpiryDate).getTime() - nowTs) / 86400000)
    : null;
  const sslOk =
    latestChk?.outcome !== "tls_error" && (sslDaysLeft === null || sslDaysLeft > 0);
  const dnsOk = latestChk?.outcome !== "dns_error" && Boolean(website.dnsProvider || website.publicEndpointIp);
  const hasVaultAlert =
    (!website.humanVaultRef && website.needsVaultLink) ||
    credAuditText.includes("Rotation Required") ||
    credAuditText.includes("Reused");

  const auditActionCount = (sslOk ? 0 : 1) + (hasVaultAlert ? 1 : 0);

  return (
    <AppShell breadcrumbRoot="Websites" breadcrumbPage={website.canonicalDomain}>
      <div className="space-y-5 px-[14px] py-[16px] lg:px-[22px]">
        {/* Top Breadcrumb & Utility Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/websites"
            className="group inline-flex items-center gap-2 text-sm font-medium text-[#8a8a99] transition hover:text-white"
          >
            <span className="rounded-lg border border-[#2a2a33] bg-[#161822] p-1.5 transition group-hover:border-[#3c3f52]">
              <ArrowLeft className="size-4" />
            </span>
            <span>Back to Websites Registry</span>
          </Link>

          <div className="flex items-center gap-2 text-xs text-[#8a8a99]">
            <span
              className={`inline-block h-2 w-2 rounded-full ${
                isUp ? "bg-emerald-400" : isDown ? "bg-rose-400" : "bg-amber-400"
              }`}
            />
            <span>
              Last telemetry check:{" "}
              <strong className="font-medium text-[#ededed]">
                {latestChk?.checkedAt
                  ? new Date(latestChk.checkedAt).toLocaleString()
                  : "Pending"}
              </strong>
            </span>
          </div>
        </div>

        {/* HERO HEADER CARD */}
        <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-5 shadow-xl sm:p-6">
          <div className="flex flex-col justify-between gap-5 xl:flex-row xl:items-center">
            {/* Left Identity */}
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-indigo-500/30 bg-gradient-to-br from-indigo-500/20 to-violet-500/20 text-lg font-bold text-indigo-300 sm:h-14 sm:w-14">
                {getDomainInitials(website.canonicalDomain)}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="truncate font-mono text-xl font-bold tracking-tight text-white sm:text-2xl">
                    {website.canonicalDomain}
                  </h1>
                  <span
                    className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-semibold ${
                      isUp
                        ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-400"
                        : isDown
                        ? "border-rose-500/25 bg-rose-500/10 text-rose-400"
                        : "border-amber-500/25 bg-amber-500/10 text-amber-300"
                    }`}
                  >
                    <span className="relative flex h-2 w-2">
                      {isUp && <span className="status-pulse rounded-full bg-emerald-400" />}
                      <span
                        className={`relative inline-flex h-2 w-2 rounded-full ${
                          isUp ? "bg-emerald-400" : isDown ? "bg-rose-400" : "bg-amber-400"
                        }`}
                      />
                    </span>
                    <span>{statusPillLabel}</span>
                  </span>
                  <span className="rounded-md border border-[#323648] bg-[#1f2230] px-2.5 py-0.5 text-xs font-medium capitalize text-[#dadada]">
                    {website.platformDetail || website.platform}
                  </span>
                </div>
                <p className="mt-1.5 text-sm text-[#8a8a99]">
                  {client.name} ({client.recordType}) ·{" "}
                  <span className="capitalize">{website.ownershipType.replace("_", " ")}</span> ·{" "}
                  {hostingAccount?.displayName ?? "Unlinked Hosting"}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {website.lifecycleStatus && website.lifecycleStatus !== "active" && (
                    <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold capitalize text-amber-300">
                      Lifecycle: {website.lifecycleStatus.replace("_", " ")}
                    </span>
                  )}
                  {website.previousHealthStatus &&
                    website.previousHealthStatus !== "unknown" &&
                    website.previousHealthStatus !== website.healthStatus && (
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                          isDown
                            ? "border-rose-500/30 bg-rose-500/10 text-rose-300"
                            : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                        }`}
                      >
                        {website.previousHealthStatus === "healthy" && isDown
                          ? "Alert: Was UP → Now DOWN"
                          : isUp
                          ? "Recovered: Was DOWN → Now UP"
                          : `Transition: ${website.previousHealthStatus} → ${website.healthStatus}`}
                      </span>
                    )}
                  {website.lastWorkSummary && (
                    <span className="rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[11px] text-indigo-200">
                      Last Update: {website.lastWorkSummary}
                      {website.lastWorkUpdateAt
                        ? ` (${new Date(website.lastWorkUpdateAt).toLocaleDateString()})`
                        : ""}
                    </span>
                  )}
                </div>
                {!isUp && latestChk?.observedFailure && (
                  <p className="mt-1.5 text-xs text-rose-300">{latestChk.observedFailure}</p>
                )}
              </div>
            </div>

            {/* Right Quick Action Bar */}
            <div className="flex flex-wrap items-center gap-2">
              {!isViewer && website.adminUrl && (
                <div className="flex max-w-full flex-wrap items-center gap-1 rounded-xl border border-[#2a2a33] bg-[#0e1017] p-1">
                  <div className="min-w-0 max-w-full truncate px-2.5 py-1 text-xs">
                    <span className="text-[#6f7285]">Admin:</span>
                    <code className="ml-1 font-mono font-semibold text-[#ededed]">
                      {accountUser || "Portal"}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (accountUser) {
                        navigator.clipboard?.writeText(accountUser);
                        showToast(`Copied "${accountUser}" & launching Admin portal...`, "success");
                      } else {
                        showToast("Opening Admin portal — use password manager for autofill", "info");
                      }
                      launchPortal("admin", website.adminUrl);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#232736] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#2d3245]"
                  >
                    <Copy className="size-3.5 text-indigo-400" />
                    <span>{accountUser ? "Copy & Open Admin" : "Open Admin"}</span>
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => launchPortal("site", website.canonicalUrl)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3.5 py-2.5 text-xs font-medium text-[#dadada] transition hover:bg-[#1e2230] hover:text-white"
              >
                <span>Open Site</span>
                <ExternalLink className="size-3.5 text-[#8a8a99]" />
              </button>

              {!isViewer && hostingAccount?.portalUrl && (
                <button
                  type="button"
                  onClick={() => {
                    const copyVal =
                      hostingAccount.accountIdentifier || hostingAccount.vaultCredentialRef;
                    if (copyVal) {
                      navigator.clipboard?.writeText(copyVal);
                      showToast(
                        `Copied "${copyVal}" & opening ${hostingAccount.displayName}...`,
                        "success"
                      );
                    }
                    launchPortal("hosting", hostingAccount.portalUrl);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3.5 py-2.5 text-xs font-medium text-[#dadada] transition hover:bg-[#1e2230] hover:text-white"
                >
                  <span>Hosting</span>
                  <ExternalLink className="size-3.5 text-[#6fc69f]" />
                </button>
              )}

              {!isViewer && website.registrarPortalUrl && (
                <button
                  type="button"
                  onClick={() => launchPortal("registrar", website.registrarPortalUrl)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3.5 py-2.5 text-xs font-medium text-[#dadada] transition hover:bg-[#1e2230] hover:text-white"
                >
                  <span>Registrar</span>
                  <ExternalLink className="size-3.5 text-[#8a8a99]" />
                </button>
              )}

              {!isViewer && prodEnv?.repoUrl && (
                <button
                  type="button"
                  onClick={() => launchPortal("repo", prodEnv.repoUrl)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3.5 py-2.5 text-xs font-medium text-[#dadada] transition hover:bg-[#1e2230] hover:text-white"
                >
                  <span>Repo</span>
                  <ExternalLink className="size-3.5 text-[#8a8a99]" />
                </button>
              )}

              {canAssignTasks && website.delegatedAdminEnabled && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => delegatedSignIn("admin")}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/50 bg-[#1a1829] px-3 py-2.5 text-xs font-medium text-indigo-300 transition hover:text-white"
                >
                  <KeyRound className="size-3.5" />
                  <span>Sign In Admin</span>
                </button>
              )}

              {canEdit &&
                hostingAccount?.delegatedSignInSupported &&
                hostingAccount.connectionStatus === "connected" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => delegatedSignIn("hosting")}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/50 bg-[#1a1829] px-3 py-2.5 text-xs font-medium text-indigo-300 transition hover:text-white"
                  >
                    <KeyRound className="size-3.5" />
                    <span>Sign In Hosting</span>
                  </button>
                )}

              {canEdit && (
                <select
                  aria-label="Client lifecycle status"
                  disabled={busy}
                  value={website.lifecycleStatus ?? "active"}
                  onChange={(e) =>
                    saveWebsitePatch(
                      { lifecycleStatus: e.target.value },
                      `Marked ${website.canonicalDomain} as ${e.target.value.replace("_", " ")}.`
                    )
                  }
                  className="h-9 rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-xs font-medium text-slate-200 outline-none focus:border-indigo-500"
                >
                  <option value="active">Active Working</option>
                  <option value="client_left">Client Left</option>
                  <option value="paused">Paused</option>
                  <option value="archived">Archived</option>
                </select>
              )}

              {canEdit && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => runProbe()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
                >
                  <RefreshCw className={`size-3.5 ${busy ? "animate-spin" : ""}`} />
                  <span>Re-Check Live</span>
                </button>
              )}

              {canEdit && (
                <button
                  type="button"
                  onClick={() => setWorkPanelOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-3 py-2 text-xs font-medium text-indigo-300 transition hover:bg-indigo-500/20"
                >
                  <CheckCircle2 className="size-3.5" />
                  <span>Log Fix &amp; Re-Check</span>
                </button>
              )}

              {canAssignTasks && (
                <button
                  type="button"
                  onClick={() => setAssignOpen(true)}
                  className="btn-primary-violet inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold"
                >
                  <Sparkles className="size-4" />
                  <span>Assign Task</span>
                </button>
              )}
            </div>
          </div>

          {workPanelOpen && canEdit && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!workNote.trim()) return;
                const ok = await saveWebsitePatch(
                  { workUpdateSummary: workNote.trim(), triggerProbe: true },
                  `Logged work update & re-probed ${website.canonicalDomain}.`
                );
                if (ok) {
                  setWorkNote("");
                  setWorkPanelOpen(false);
                }
              }}
              className="mt-4 flex flex-wrap items-center gap-2.5 border-t border-[#222533] pt-4"
            >
              <input
                required
                value={workNote}
                onChange={(e) => setWorkNote(e.target.value)}
                placeholder="What did you fix or update? (e.g. Updated SSL, fixed WP plugin fatal, cleared cache)"
                className="h-9 min-w-[260px] flex-1 rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3.5 text-xs text-white placeholder-slate-500 outline-none focus:border-indigo-500"
              />
              <button
                type="submit"
                disabled={busy}
                className="btn-primary-violet h-9 rounded-xl px-4 text-xs font-semibold disabled:opacity-50"
              >
                {busy ? "Checking Live..." : "Save Update & Probe Live"}
              </button>
            </form>
          )}
        </div>

        {/* Status Feedback / Errors / Onboarding Alerts */}
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 px-4 py-2.5 text-xs text-rose-300">
            {error}
          </div>
        )}
        {bannerMsg && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/25 px-4 py-2.5 text-xs text-emerald-300">
            {bannerMsg}
          </div>
        )}

        {website.hostMatchStatus === "ambiguous_review" && canEdit && (
          <div className="rounded-2xl border border-amber-500/30 bg-amber-950/20 p-4 text-xs">
            <div className="flex items-center gap-2 font-semibold text-amber-300">
              <AlertTriangle className="size-4" />
              <span>Ambiguous Company Hosting Match — Review Required</span>
            </div>
            <p className="mt-1 text-[#dadada]">
              Multiple hosting accounts include {website.canonicalDomain}. Choose the authoritative
              account:
            </p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {website.hostMatchCandidates.map((cand) => (
                <button
                  key={cand.hostingAccountId}
                  type="button"
                  disabled={busy}
                  onClick={() => resolveHost(cand.hostingAccountId)}
                  className="surface-control px-3 py-1.5 text-xs text-[#ededed] hover:border-indigo-500"
                >
                  Select {cand.displayName} ({cand.provider})
                </button>
              ))}
            </div>
          </div>
        )}

        {website.hostMatchStatus === "client_invite_required" && canEdit && (
          <div className="rounded-2xl border border-amber-500/30 bg-amber-950/20 p-4 text-xs">
            <div className="font-semibold text-amber-300">
              Client-Owned Hosting — Missing Access Step
            </div>
            <p className="mt-1 text-[#dadada]">{website.missingAccessInstruction}</p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <input
                value={resumeVaultRef}
                onChange={(e) => setResumeVaultRef(e.target.value)}
                placeholder="Opaque vault ref (e.g. vault://client/vela-shopify)"
                className="h-[32px] w-[280px] rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-xs text-white outline-none"
              />
              <button
                type="button"
                disabled={busy}
                onClick={resumeClientOnboarding}
                className="btn-primary-violet h-[32px] rounded-xl px-3.5 text-xs font-medium"
              >
                Access Granted — Resume Onboarding
              </button>
            </div>
          </div>
        )}

        {/* VISUAL ANALYTICS & HEALTH ROW (3 CARDS) */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {/* Card 1: Performance Score Donut & Core Web Vitals */}
          <PerformanceGaugeCard
            healthStatus={website.healthStatus}
            performanceScore={latestPerfRun?.performanceScore ?? null}
            ttfbMs={latestPerfRun?.ttfbMs ?? latestChk?.responseTimeMs ?? null}
            lcpMs={latestPerfRun?.lcpMs ?? null}
            clsScore={latestPerfRun?.clsScore ?? null}
            measurementSource={latestPerfRun?.measurementSource}
          />

          {/* Card 2: Response Time & Uptime Trend */}
          <LatencyTrendCard
            checks={detail.uptimeChecks}
            openIncidentsCount={openIncidentsCount}
          />

          {/* Card 3: Security, SSL & Credential Audit */}
          <div className="flex flex-col justify-between rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#ededed]">
                  Security &amp; Credential Audit
                </h3>
                <p className="text-xs text-[#8a8a99]">SSL, DNS &amp; Vault Compliance</p>
              </div>
              <span
                className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                  !sslOk
                    ? "border-rose-500/25 bg-rose-500/10 text-rose-300"
                    : auditActionCount > 0
                    ? "border-amber-500/25 bg-amber-500/10 text-amber-300"
                    : "border-emerald-500/25 bg-emerald-500/10 text-emerald-400"
                }`}
              >
                {auditActionCount === 0 && sslOk
                  ? "100% Compliant"
                  : `${Math.max(1, auditActionCount)} Action Needed`}
              </span>
            </div>

            <div className="my-auto space-y-2.5">
              {/* SSL Check */}
              <div className="flex items-center justify-between rounded-xl border border-[#252836] bg-[#0e1017] px-3 py-2">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`flex h-6 w-6 items-center justify-center rounded-lg ${
                      sslOk
                        ? "bg-emerald-500/10 text-emerald-400"
                        : "bg-rose-500/10 text-rose-400"
                    }`}
                  >
                    {sslOk ? (
                      <Check className="size-3.5" />
                    ) : (
                      <AlertTriangle className="size-3.5" />
                    )}
                  </span>
                  <div>
                    <div className="text-xs font-medium text-[#ededed]">
                      SSL Certificate ({website.sslIssuer || "TLS Check"})
                    </div>
                    <div className="text-[11px] text-[#6f7285]">
                      {sslDaysLeft === null
                        ? latestChk?.outcome === "tls_error"
                          ? latestChk.failureCategory || "TLS Handshake Failed"
                          : "TLS Handshake Verified"
                        : sslDaysLeft < 0
                        ? `Expired ${Math.abs(sslDaysLeft)}d ago`
                        : `Expires in ${sslDaysLeft}d`}
                    </div>
                  </div>
                </div>
                <span
                  className={`text-[11px] font-semibold ${
                    !sslOk
                      ? "text-rose-400"
                      : sslDaysLeft !== null && sslDaysLeft <= 30
                      ? "text-amber-300"
                      : "text-emerald-400"
                  }`}
                >
                  {!sslOk
                    ? "Invalid"
                    : sslDaysLeft !== null && sslDaysLeft <= 30
                    ? "Expiring"
                    : "Valid"}
                </span>
              </div>

              {/* DNS Check */}
              <div className="flex items-center justify-between rounded-xl border border-[#252836] bg-[#0e1017] px-3 py-2">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`flex h-6 w-6 items-center justify-center rounded-lg ${
                      dnsOk
                        ? "bg-emerald-500/10 text-emerald-400"
                        : "bg-rose-500/10 text-rose-400"
                    }`}
                  >
                    {dnsOk ? (
                      <Check className="size-3.5" />
                    ) : (
                      <AlertTriangle className="size-3.5" />
                    )}
                  </span>
                  <div>
                    <div className="text-xs font-medium text-[#ededed]">DNS Resolution</div>
                    <div className="text-[11px] text-[#6f7285]">
                      {website.dnsProvider || website.publicEndpointIp || "Unverified DNS"}
                    </div>
                  </div>
                </div>
                <span
                  className={`text-[11px] font-semibold ${
                    dnsOk ? "text-emerald-400" : "text-rose-400"
                  }`}
                >
                  {dnsOk ? "Active" : "DNS Error"}
                </span>
              </div>

              {/* Vault Compliance Row */}
              {hasVaultAlert ? (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
                  <div className="flex items-start gap-2.5">
                    <Lock className="mt-0.5 size-4 shrink-0 text-amber-400" />
                    <div>
                      <div className="text-xs font-semibold text-amber-300">
                        {website.humanVaultRef
                          ? "Password Rotation Flagged"
                          : "Vault Reference Missing"}
                      </div>
                      <div className="text-[11px] text-amber-200/70">
                        {credAuditText || "No plaintext password stored — link opaque vault ref"}
                      </div>
                    </div>
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => setVaultModalOpen(true)}
                      className="shrink-0 rounded-lg bg-amber-500 px-2.5 py-1.5 text-xs font-semibold text-gray-950 transition hover:bg-amber-400"
                    >
                      Fix Now
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex items-center justify-between rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-400">
                      <Check className="size-3.5" />
                    </span>
                    <div>
                      <div className="text-xs font-semibold text-emerald-300">
                        Opaque Vault Linked
                      </div>
                      <div className="font-mono text-[11px] text-emerald-200/70">
                        {website.humanVaultRef || "Autofill & SSO ready"}
                      </div>
                    </div>
                  </div>
                  <span className="text-[11px] font-semibold text-emerald-400">Verified</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Underline Sub-Navigation Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto border-b border-[#252836] pb-px">
          {(
            [
              { id: "overview", label: "Overview & Metadata" },
              { id: "access", label: "Access & Vault" },
              { id: "infra", label: "Infrastructure & Deployments" },
              { id: "monitoring", label: "Monitoring Logs" },
              { id: "activity", label: `Activity (${detail.activityLogs.length})` },
              { id: "tasks", label: `AI Tasks (${detail.aiTasks.length})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`whitespace-nowrap border-b-2 px-4 py-2.5 text-sm transition ${
                tab === item.id
                  ? "border-indigo-500 font-semibold text-indigo-400"
                  : "border-transparent font-medium text-[#8a8a99] hover:text-white"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* TAB 1: OVERVIEW & METADATA */}
        {tab === "overview" && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Left Column (7 cols): Human-Readable Registry & Discovery Provenance */}
            <div className="space-y-5 rounded-2xl border border-[#2a2a33] bg-[#161822] p-5 sm:p-6 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-white">
                    Registry &amp; Discovery Provenance
                  </h2>
                  <p className="mt-0.5 text-xs text-[#8a8a99]">
                    Automated network fingerprinting and spreadsheet import verification
                  </p>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      showToast("Running live DNS, SSL & HTTP discovery...", "info");
                      await fetch(`/api/websites/${websiteId}/discover`, { method: "POST" });
                      setBusy(false);
                      showToast("Discovery completed & endpoints updated!", "success");
                      await loadDetail();
                    }}
                    className="inline-flex items-center gap-2 rounded-xl border border-[#323648] bg-[#0e1017] px-3.5 py-2 text-xs font-medium text-[#dadada] transition hover:bg-[#1e2230] hover:text-white"
                  >
                    <RefreshCw className={`size-3.5 text-indigo-400 ${busy ? "animate-spin" : ""}`} />
                    <span>Re-run Discovery</span>
                  </button>
                )}
              </div>

              {/* Top Highlight Mini-Cards */}
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div className="rounded-xl border border-[#252836] bg-[#0e1017] p-3.5">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-[#6f7285]">
                    Client Niche &amp; Domains
                  </span>
                  <div className="mt-1 text-sm font-semibold text-white">
                    {client.niche || client.name}
                  </div>
                  <div className="mt-0.5 text-xs text-[#8a8a99]">
                    Target: {client.audience || "Managed Portfolio"}
                  </div>
                  {detail.domains.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {detail.domains.slice(0, 4).map((d) => (
                        <StatusBadge
                          key={d.id}
                          label={d.isCanonical ? `${d.domain} (canonical)` : d.domain}
                          tone={d.isCanonical ? "violet" : "neutral"}
                        />
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-[#252836] bg-[#0e1017] p-3.5">
                  {(() => {
                    const resolvedIps = extractResolvedIps({
                      provenanceSource: website.fieldProvenance?.publicEndpointIp?.source,
                      checkEvidence: (latestChk as { evidence?: Record<string, unknown> } | null)?.evidence,
                      fallbackIp: website.publicEndpointIp,
                    });
                    const ipInfo = classifyEndpointIp({
                      publicEndpointIp: website.publicEndpointIp,
                      originIp: website.originIp,
                      dnsProvider: website.dnsProvider,
                      hostingProvider: hostingAccount?.provider,
                      environments,
                      resolvedIps,
                    });

                    return (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-medium uppercase tracking-wider text-[#6f7285]">
                            Network Endpoints
                          </span>
                          <span
                            title={ipInfo.tooltip}
                            className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                              ipInfo.kind === "cdn_rotating"
                                ? "border-sky-500/30 bg-sky-500/15 text-sky-300"
                                : ipInfo.kind === "static_origin"
                                ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
                                : ipInfo.kind === "direct_host"
                                ? "border-[#2a2a33] bg-[#161822] text-slate-300"
                                : "border-amber-500/30 bg-amber-500/10 text-amber-300"
                            }`}
                          >
                            {ipInfo.badge} · {ipInfo.providerHint}
                          </span>
                        </div>

                        <div className="mt-1.5 flex items-center justify-between">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs text-[#8a8a99]">Public / Ping IP:</span>
                            <code className="font-mono text-xs font-semibold text-indigo-300">
                              {website.publicEndpointIp || "Unresolved"}
                            </code>
                          </div>
                          {website.publicEndpointIp && (
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(website.publicEndpointIp);
                                showToast("Public IP copied to clipboard", "success");
                              }}
                              className="p-1 text-[#8a8a99] transition hover:text-white"
                              title="Copy Public IP"
                            >
                              <Copy className="size-3.5" />
                            </button>
                          )}
                        </div>

                        {resolvedIps.length > 1 && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1">
                            <span className="text-[10.5px] text-[#6f7285]">Live A-Records:</span>
                            {resolvedIps.map((edgeIp) => (
                              <code
                                key={edgeIp}
                                className="rounded border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] text-sky-300"
                              >
                                {edgeIp}
                              </code>
                            ))}
                          </div>
                        )}

                        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#6f7285]">
                          <div className="flex items-center gap-1.5">
                            <span>Origin IP:</span>
                            {website.originIp ? (
                              <>
                                <code className="font-mono text-emerald-300">{website.originIp}</code>
                                <span className="rounded border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.2 text-[9.5px] font-semibold text-emerald-300">
                                  Static Origin IP
                                </span>
                              </>
                            ) : (
                              <span className="font-mono text-[#9ea3b4]">
                                {ipInfo.kind === "cdn_rotating"
                                  ? "Serverless / CDN-managed"
                                  : "Not configured (Manual only)"}
                              </span>
                            )}
                          </div>
                          {website.originIp && (
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(website.originIp);
                                showToast("Static Origin IP copied to clipboard", "success");
                              }}
                              className="p-1 text-[#8a8a99] transition hover:text-white"
                              title="Copy Static Origin IP"
                            >
                              <Copy className="size-3.5" />
                            </button>
                          )}
                        </div>

                        {ipInfo.kind === "cdn_rotating" && (
                          <p className="mt-1.5 text-[10.5px] leading-snug text-[#7c8094]">
                            CDN rotates edge IPs across DNS lookups — Ping IP may differ from last snapshot; Check Now updates live DNS.
                          </p>
                        )}
                      </>
                    );
                  })()}
                </div>

                <div className="rounded-xl border border-[#252836] bg-[#0e1017] p-3.5 sm:col-span-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-medium uppercase tracking-wider text-[#6f7285]">
                      Git Repository, Host &amp; Cloud Region
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => openEnvEditor(prodEnv)}
                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/20"
                      >
                        <Pencil className="size-3" />
                        <span>{prodEnv ? "Edit Git / Cloud" : "+ Link Git Repo"}</span>
                      </button>
                    )}
                  </div>
                  <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <div>
                      <div className="text-[11px] text-[#6f7285]">Hosting Provider</div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-[#ededed]">
                        <Server className="size-3.5 shrink-0 text-indigo-400" />
                        <span className="truncate">
                          {hostingAccount?.displayName ?? "Unlinked"}
                        </span>
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[#6f7285]">Git Repository &amp; Branch</div>
                      {(() => {
                        const repoEnv = environments.find((e) => Boolean(e.repoUrl)) ?? prodEnv;
                        if (repoEnv?.repoUrl) {
                          return (
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                              <a
                                href={repoEnv.repoUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex max-w-[220px] items-center gap-1 truncate font-mono text-xs font-medium text-indigo-300 hover:text-white"
                              >
                                <span className="truncate">
                                  {repoEnv.repoUrl.replace(/^https?:\/\/(github\.com|gitlab\.com)\//i, "")}
                                </span>
                                <ExternalLink className="size-3 shrink-0" />
                              </a>
                              <span className="inline-flex items-center gap-0.5 rounded bg-[#161822] px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                                <GitBranch className="size-2.5" />
                                {repoEnv.declaredBranch || "main"}
                              </span>
                            </div>
                          );
                        }
                        if (repoEnv?.providerType === "aws_amplify") {
                          return (
                            <div className="mt-0.5 text-xs text-amber-300">
                              Direct HTML Upload (AWS Amplify)
                            </div>
                          );
                        }
                        return <div className="mt-0.5 text-xs text-[#7c8094]">Not linked yet</div>;
                      })()}
                    </div>
                    <div>
                      <div className="text-[11px] text-[#6f7285]">Cloud Service &amp; Region</div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-[#ededed]">
                        <Cloud className="size-3.5 shrink-0 text-emerald-400" />
                        <span>
                          {prodEnv?.awsService || prodEnv?.awsRegion
                            ? [prodEnv.awsService, prodEnv.awsRegion].filter(Boolean).join(" · ")
                            : website.dnsProvider === "AWS Route 53"
                            ? "AWS Route 53"
                            : hostingAccount?.serverName || "—"}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Human-Readable Verified Discovery Attributes */}
              <div>
                <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-[#8a8a99]">
                  Verified Discovery Attributes
                </h3>
                {Object.keys(website.fieldProvenance ?? {}).length === 0 ? (
                  <div className="rounded-xl border border-[#252836] bg-[#0e1017] p-4 text-xs text-[#7c7c8c]">
                    No discovery provenance recorded yet.
                  </div>
                ) : (
                  <div className="divide-y divide-[#222532] overflow-hidden rounded-xl border border-[#252836] bg-[#0e1017]">
                    {Object.entries(website.fieldProvenance).map(([field, info]) => {
                      const meta = PROVENANCE_LABELS[field] ?? {
                        label: field.replace(/([A-Z])/g, " $1").trim(),
                        glyph: field.slice(0, 1).toUpperCase(),
                        sub: "Metadata Sync",
                      };
                      return (
                        <div
                          key={field}
                          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                        >
                          <div className="flex items-center gap-3">
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#1d2130] text-xs font-bold text-[#c8ccd8]">
                              {meta.glyph}
                            </span>
                            <div>
                              <div className="text-xs font-medium text-[#ededed]">{meta.label}</div>
                              <div className="text-[11px] text-[#6f7285]">
                                {meta.sub} · {new Date(info.checkedAt).toLocaleDateString()}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            {field === "accountUser" ? (
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard?.writeText(info.source);
                                  showToast(`Copied username "${info.source}"`, "success");
                                }}
                                className="inline-flex items-center gap-1 rounded bg-[#1d2130] px-2 py-0.5 font-mono text-xs text-[#ededed] hover:text-indigo-300"
                              >
                                <span>{info.source}</span>
                                <Copy className="size-3 text-[#8a8a99]" />
                              </button>
                            ) : (
                              <span className="max-w-[260px] truncate text-xs font-medium text-[#dadada]">
                                {info.source}
                              </span>
                            )}
                            <StatusBadge
                              label={info.manualLocked ? `${info.status} (locked)` : info.status}
                              tone={
                                info.status === "verified"
                                  ? "emerald"
                                  : info.status === "suggested"
                                  ? "violet"
                                  : "amber"
                              }
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Right Column (5 cols): Editable Site Metadata */}
            <div className="flex flex-col justify-between rounded-2xl border border-[#2a2a33] bg-[#161822] p-5 sm:p-6 lg:col-span-5">
              <div className="space-y-4">
                <div>
                  <h2 className="text-base font-bold text-white">Editable Site Metadata</h2>
                  <p className="mt-0.5 text-xs text-[#8a8a99]">
                    Manual overrides preserved across automated rediscovery runs
                  </p>
                </div>

                <div className="space-y-3.5 pt-1">
                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[#dadada]">
                        CMS / Platform
                      </label>
                      <select
                        disabled={!canEdit}
                        value={platform}
                        onChange={(e) => setPlatform(e.target.value)}
                        className="w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 py-2.5 text-sm text-white outline-none focus:border-indigo-500"
                      >
                        <option value="wordpress">WordPress</option>
                        <option value="shopify">Shopify</option>
                        <option value="custom">Custom / Next.js</option>
                        <option value="other">Other</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[#dadada]">
                        Platform Version / Detail
                      </label>
                      <input
                        disabled={!canEdit}
                        value={platformDetail}
                        onChange={(e) => setPlatformDetail(e.target.value)}
                        placeholder="e.g. WordPress 6.7"
                        className="w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 py-2.5 text-sm text-white placeholder-[#6f7285] outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[#dadada]">
                        Domain Registrar
                      </label>
                      <input
                        disabled={!canEdit}
                        value={registrarName}
                        onChange={(e) => setRegistrarName(e.target.value)}
                        className="w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 py-2.5 text-sm text-white outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[#dadada]">
                        DNS Provider
                      </label>
                      <input
                        disabled={!canEdit}
                        value={dnsProvider}
                        onChange={(e) => setDnsProvider(e.target.value)}
                        className="w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 py-2.5 text-sm text-white outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[#dadada]">
                        Public Endpoint IP
                      </label>
                      <input
                        disabled={!canEdit}
                        value={publicEndpointIp}
                        onChange={(e) => setPublicEndpointIp(e.target.value)}
                        placeholder="e.g. 76.76.21.21"
                        className="w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 py-2.5 font-mono text-sm text-white placeholder-[#6f7285] outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[#dadada]">
                        Confirmed Origin IP{" "}
                        <span className="font-normal text-[#6f7285]">(EC2 / WHM)</span>
                      </label>
                      <input
                        disabled={!canEdit}
                        value={originIp}
                        onChange={(e) => setOriginIp(e.target.value)}
                        placeholder="e.g. 192.0.2.14"
                        className="w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 py-2.5 font-mono text-sm text-white placeholder-[#6f7285] outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-[#dadada]">
                      Hosting Provider / Account
                    </label>
                    <select
                      disabled={!canEdit}
                      value={hostingAccountId}
                      onChange={(e) => setHostingAccountId(e.target.value)}
                      className="w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 py-2.5 text-sm text-white outline-none focus:border-indigo-500"
                    >
                      <option value="">Unlinked / External Hosting</option>
                      {detail.allHostingAccounts.map((h) => (
                        <option key={h.id} value={String(h.id)}>
                          {h.displayName} ({h.provider})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-[#dadada]">
                      Portfolio Group
                    </label>
                    <input
                      readOnly
                      value={`${client.name} (${website.ownershipType.replace("_", " ")})`}
                      className="w-full rounded-xl border border-[#252836] bg-[#10121b] px-3 py-2.5 text-sm text-[#9ea3b4] outline-none"
                    />
                  </div>
                </div>
              </div>

              {canEdit && (
                <div className="mt-5 flex items-center justify-end gap-3 border-t border-[#252836] pt-4">
                  <button
                    type="button"
                    onClick={() => {
                      syncFormState(website);
                      showToast("Reverted unsaved metadata changes", "info");
                    }}
                    className="rounded-xl px-4 py-2 text-xs font-medium text-[#8a8a99] transition hover:text-white"
                  >
                    Reset
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      saveWebsitePatch(
                        {
                          platform,
                          platformDetail,
                          registrarName,
                          dnsProvider,
                          publicEndpointIp,
                          originIp,
                          hostingAccountId: hostingAccountId
                            ? Number.parseInt(hostingAccountId, 10)
                            : null,
                        },
                        "Metadata saved & locked against rediscovery!"
                      )
                    }
                    className="btn-primary-violet rounded-xl px-5 py-2.5 text-xs font-semibold"
                  >
                    Save Metadata
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: ACCESS & VAULT */}
        {tab === "access" && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <div className="space-y-3 rounded-2xl border border-[#2a2a33] bg-[#161822] p-5 text-[13px]">
              <h2 className="text-[15px] font-semibold text-[#ededed]">
                Scoped Opaque Vault References
              </h2>
              <p className="text-[12px] text-[#8a8a99]">
                Human interactive autofill credentials and service/API tokens are scoped
                independently. Plaintext secrets are never stored in app data or logs.
              </p>

              <div>
                <label className="mb-1 block text-[11px] text-[#8a8a99]">Admin Portal URL</label>
                <input
                  disabled={!canEdit}
                  value={adminUrl}
                  onChange={(e) => setAdminUrl(e.target.value)}
                  className="w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 py-2 text-[12px] text-[#ededed] outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[#8a8a99]">
                  Human Interactive Vault Ref (for autofill)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    disabled={!canEdit}
                    value={humanVaultRef}
                    onChange={(e) => setHumanVaultRef(e.target.value)}
                    placeholder="1pw://WebOps/site-admin"
                    className="flex-1 rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 py-2 font-mono text-[12px] text-[#ededed] outline-none focus:border-indigo-500"
                  />
                  {humanVaultRef && (
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(humanVaultRef);
                        showToast("Copied opaque human vault reference", "success");
                      }}
                      className="surface-control inline-flex h-[34px] items-center gap-1 px-2.5 text-[11px]"
                    >
                      <Copy className="size-3.5" />
                      <span>Copy Ref</span>
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[#8a8a99]">
                  Service / API Vault Ref (independent connector scope)
                </label>
                <input
                  disabled={!canEdit}
                  value={serviceVaultRef}
                  onChange={(e) => setServiceVaultRef(e.target.value)}
                  placeholder="vault://company/wp/site-api"
                  className="w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 py-2 font-mono text-[12px] text-[#ededed] outline-none focus:border-indigo-500"
                />
                {detail.vaultStatus.service.envKeyHint && (
                  <div className="mt-1 font-mono text-[10px] text-[#7c7c8c]">
                    Runtime env key: {detail.vaultStatus.service.envKeyHint} (
                    {detail.vaultStatus.service.runtimeSecretConfigured
                      ? "configured"
                      : "not set in .env"}
                    )
                  </div>
                )}
              </div>

              {canEdit && (
                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      saveWebsitePatch(
                        { adminUrl, humanVaultRef, serviceVaultRef },
                        "Updated scoped portal & opaque vault references."
                      )
                    }
                    className="btn-primary-violet h-[34px] rounded-xl px-4 text-[12px] font-medium"
                  >
                    Save Access Refs
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-3 rounded-2xl border border-[#2a2a33] bg-[#161822] p-5 text-[13px]">
              <h2 className="text-[15px] font-semibold text-[#ededed]">
                Spreadsheet Inventory &amp; Credential Audit
              </h2>
              <div className="space-y-2 rounded-xl border border-[#252836] bg-[#0e1017] p-3.5 text-[12px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8a8a99]">Account / Login Username</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[#ededed]">
                      {accountUser || "Not listed in sheets"}
                    </span>
                    {accountUser && (
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(accountUser);
                          showToast("Copied non-secret login username", "success");
                        }}
                        className="surface-control inline-flex items-center gap-1 px-2 py-0.5 text-[10px]"
                      >
                        <Copy className="size-3" />
                        <span>Copy</span>
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8a8a99]">Credential Hygiene</span>
                  <span className="text-[#dadada]">{credAuditText || "Link opaque vault ref"}</span>
                </div>
                {website.fieldProvenance?.hostingStatus?.source && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#8a8a99]">Hosting / Package Status</span>
                    <span className="text-[#dadada]">
                      {website.fieldProvenance.hostingStatus.source}
                    </span>
                  </div>
                )}
                {website.fieldProvenance?.cloudSpec?.source && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#8a8a99]">Cloud / Server Specs</span>
                    <span className="font-mono text-[11px] text-[#dadada]">
                      {website.fieldProvenance.cloudSpec.source}
                    </span>
                  </div>
                )}
                {website.fieldProvenance?.route53Zone?.source && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#8a8a99]">AWS Route 53 Zone</span>
                    <span className="font-mono text-[11px] text-[#dadada]">
                      {website.fieldProvenance.route53Zone.source}
                    </span>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-[#2a2a36] bg-[#111320] p-3.5 text-[11.5px] text-[#b7b7c4]">
                <div className="font-medium text-[#ededed]">
                  How Browser Autofill &amp; Passwordless SSO Work
                </div>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[#9e9eae]">
                  <li>
                    Browsers isolate external login tabs (
                    <span className="font-mono">portal.cloud-hosting.us</span>,{" "}
                    <span className="font-mono">/wp-admin</span>) via Same-Origin Policy, so the
                    dashboard never injects passwords directly. Import all URLs &amp; usernames once
                    from{" "}
                    <Link href="/settings" className="text-indigo-400 underline">
                      Settings &rarr; Export Vault Autofill CSV
                    </Link>{" "}
                    for 1Password / Bitwarden / Chrome autofill.
                  </li>
                  <li>
                    For zero-password 1-click <span className="text-[#ededed]">Sign In</span>,
                    connect a scoped WHM <span className="font-mono">create_user_session</span> API
                    token or WordPress Delegated Sign-In connector in <span className="font-mono">.env</span>.
                  </li>
                </ul>
              </div>

              <div className="rounded-xl border border-[#252836] bg-[#0e1017] p-3.5 text-[12px]">
                <div className="flex items-center justify-between">
                  <span className="text-[#dadada]">Delegated Admin Sign-In</span>
                  <StatusBadge
                    label={website.delegatedAdminEnabled ? "Configured" : "Portal + Vault Only"}
                    tone={website.delegatedAdminEnabled ? "emerald" : "neutral"}
                  />
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-[#dadada]">Delegated Hosting Sign-In</span>
                  <StatusBadge
                    label={
                      hostingAccount?.delegatedSignInSupported
                        ? hostingAccount.delegatedProviderType
                        : "Unsupported"
                    }
                    tone={hostingAccount?.delegatedSignInSupported ? "emerald" : "neutral"}
                  />
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-[#dadada]">WordPress REST Connector</span>
                  <StatusBadge
                    label={website.wpConnectorStatus}
                    tone={website.wpConnectorStatus === "disconnected" ? "neutral" : "emerald"}
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: INFRASTRUCTURE & DEPLOYMENTS */}
        {tab === "infra" && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
              {[
                {
                  title: "Domain Registration",
                  provider: website.registrarName || "Unknown",
                  expiry: website.domainExpiryDate,
                  autoRenew: website.domainAutoRenew,
                },
                {
                  title: "TLS / SSL Certificate",
                  provider: website.sslIssuer || "Unknown",
                  expiry: website.sslExpiryDate,
                  autoRenew: website.sslAutoRenew,
                },
                {
                  title: "Hosting Plan",
                  provider: hostingAccount?.displayName ?? "Unlinked",
                  expiry: website.hostingExpiryDate,
                  autoRenew: website.hostingAutoRenew,
                  unavailableNote: !website.billingDataAvailable ? "Billing data unavailable" : "",
                },
              ].map((card) => (
                <div
                  key={card.title}
                  className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4 text-[12px]"
                >
                  <div className="text-[#8a8a99]">{card.title}</div>
                  <div className="mt-1 text-[14px] font-semibold text-[#ededed]">
                    {card.provider}
                  </div>
                  <div className="mt-2.5 flex items-center justify-between">
                    <span className="text-[#dadada]">
                      Expiry:{" "}
                      {card.expiry
                        ? new Date(card.expiry).toLocaleDateString()
                        : card.unavailableNote || "Unknown"}
                    </span>
                    <StatusBadge
                      label={`Auto-renew: ${card.autoRenew}`}
                      tone={
                        card.autoRenew === "enabled"
                          ? "emerald"
                          : card.autoRenew === "disabled"
                          ? "amber"
                          : "neutral"
                      }
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[15px] font-semibold text-[#ededed]">
                    Deployments &amp; Repositories
                  </h2>
                  <p className="text-[12px] text-[#8a8a99]">
                    Production and staging are tracked separately with Git repo, branch, cloud
                    service, region, and deployment portal links.
                  </p>
                </div>
                {canEdit && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => openEnvEditor(null)}
                      className="btn-primary-violet inline-flex h-[32px] items-center gap-1.5 rounded-xl px-3.5 text-[12px] font-semibold"
                    >
                      <Plus className="size-3.5" />
                      <span>Add Git Repo / Cloud Env</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={syncDeployments}
                      className="surface-control inline-flex h-[32px] items-center gap-1.5 rounded-xl px-3 text-[12px] text-[#dadada]"
                    >
                      <RefreshCw className="size-3.5" />
                      <span>Sync Providers</span>
                    </button>
                  </div>
                )}
              </div>

              {environments.length === 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#252836] bg-[#0e1017] p-4 text-[12px] text-[#7c7c8c]">
                  <span>No deployment environments or Git repositories linked yet.</span>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => openEnvEditor(null)}
                      className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-3 py-1.5 text-xs font-medium text-indigo-300 hover:bg-indigo-500/20"
                    >
                      <Plus className="size-3.5" />
                      <span>Link Git Repo / Cloud Env</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {environments.map((env) => (
                    <div
                      key={env.id}
                      className="rounded-xl border border-[#252836] bg-[#0e1017] p-4 text-[12px]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge
                            label={env.envType.toUpperCase()}
                            tone={env.envType === "production" ? "violet" : "neutral"}
                          />
                          <a
                            href={env.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-mono font-medium text-[#ededed] hover:text-indigo-300"
                          >
                            <span>{env.url}</span>
                            <ExternalLink className="size-3" />
                          </a>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge label={env.providerType} />
                          <StatusBadge
                            label={env.connectionStatus}
                            tone={env.connectionStatus === "connected" ? "emerald" : "amber"}
                          />
                          {canEdit && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => openEnvEditor(env)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#2a2a33] bg-[#161822] px-2.5 py-1 text-[11px] text-slate-200 hover:border-indigo-500/50 hover:text-white"
                              >
                                <Pencil className="size-3" />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => deleteEnv(env.id)}
                                title="Remove environment"
                                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/25 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20"
                              >
                                <Trash2 className="size-3" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Git Repository Row */}
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#222533] bg-[#161822] px-3 py-2 text-[11px]">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold uppercase tracking-wider text-[#6f7285]">
                            Git Repo:
                          </span>
                          {env.repoUrl ? (
                            <a
                              href={env.repoUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 font-mono font-medium text-indigo-300 hover:text-white"
                            >
                              <span>{env.repoUrl}</span>
                              <ExternalLink className="size-3 shrink-0" />
                            </a>
                          ) : env.providerType === "aws_amplify" ? (
                            <span className="text-amber-300">Direct HTML Upload (No Git repo)</span>
                          ) : (
                            <span className="text-[#7c8094]">Not Linked</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          {env.repoUrl && (
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(env.repoUrl);
                                showToast("Git repository URL copied", "success");
                              }}
                              className="inline-flex items-center gap-1 rounded border border-[#2a2a33] bg-[#0e1017] px-2 py-0.5 text-[10px] text-slate-300 hover:text-white"
                            >
                              <Copy className="size-3" />
                              <span>Copy URL</span>
                            </button>
                          )}
                          {env.deploymentPortalUrl && (
                            <a
                              href={env.deploymentPortalUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[10px] text-indigo-300 hover:text-white"
                            >
                              <span>Console</span>
                              <ExternalLink className="size-3" />
                            </a>
                          )}
                        </div>
                      </div>

                      <div className="mt-3 grid grid-cols-2 gap-3 text-[11px] sm:grid-cols-4">
                        <div>
                          <div className="text-[#6f7285]">Declared Branch</div>
                          <div className="mt-0.5 flex items-center gap-1 font-mono text-[#ededed]">
                            <GitBranch className="size-3 text-[#8a8a99]" />
                            <span>{env.declaredBranch || "—"}</span>
                          </div>
                        </div>
                        <div>
                          <div className="text-[#6f7285]">Cloud Service &amp; Region</div>
                          <div className="mt-0.5 flex items-center gap-1 text-[#dadada]">
                            <Cloud className="size-3 shrink-0 text-emerald-400" />
                            <span>
                              {[env.awsService, env.awsRegion].filter(Boolean).join(" · ") || "—"}
                            </span>
                          </div>
                        </div>
                        <div>
                          <div className="text-[#6f7285]">Project / Account</div>
                          <div className="mt-0.5 truncate text-[#dadada]">
                            {env.providerProjectId || "Manual"}{" "}
                            {env.accountOrTeam ? `· ${env.accountOrTeam}` : ""}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#6f7285]">Live Commit / Deployed</div>
                          <div className="mt-0.5 font-mono">
                            {env.liveCommitVerified && env.liveCommitSha ? (
                              <span className="inline-flex items-center gap-1 text-emerald-400">
                                <ShieldCheck className="size-3" />
                                <span>{env.liveCommitSha}</span>
                              </span>
                            ) : env.lastDeployedAt ? (
                              <span className="text-[#dadada]">
                                {new Date(env.lastDeployedAt).toLocaleDateString()}
                              </span>
                            ) : (
                              <span className="text-[#8a8a99]">
                                Unverified ({env.connectionStatus})
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: MONITORING LOGS */}
        {tab === "monitoring" && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#2a2a33] bg-[#161822] p-4 text-[12px]">
              <div>
                <div className="text-[14px] font-semibold text-[#ededed]">
                  Schedule &amp; Probe Controls
                </div>
                <div className="mt-0.5 text-[#8a8a99]">
                  Interval: every {detail.monitoringConfig?.uptimeIntervalMinutes ?? 5}m · Incident
                  threshold: {detail.monitoringConfig?.failureThreshold ?? 2} consecutive failures ·
                  Consecutive failures: {detail.monitoringConfig?.consecutiveFailures ?? 0}
                </div>
              </div>
              {canEdit && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runProbe()}
                    className="btn-primary-violet inline-flex h-[32px] items-center gap-1.5 rounded-xl px-3.5 text-[12px]"
                  >
                    <Activity className="size-3.5" />
                    <span>Run Live Probe + Perf</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runProbe("fail")}
                    className="surface-control h-[32px] rounded-xl px-2.5 text-[11px] text-rose-300"
                  >
                    Simulate Failed Probe
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runProbe("ok")}
                    className="surface-control h-[32px] rounded-xl px-2.5 text-[11px] text-emerald-300"
                  >
                    Simulate Recovery Probe
                  </button>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4">
              <h3 className="mb-2 text-[14px] font-semibold text-[#ededed]">Incidents</h3>
              {detail.incidents.length === 0 ? (
                <div className="text-[12px] text-[#7c7c8c]">No incidents recorded.</div>
              ) : (
                <div className="space-y-3">
                  {detail.incidents.map((inc) => (
                    <div
                      key={inc.id}
                      className="rounded-xl border border-[#252836] bg-[#0e1017] p-3 text-[12px]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-[#ededed]">{inc.title}</span>
                        <div className="flex items-center gap-2">
                          <StatusBadge label={`Root cause: ${inc.rootCause}`} />
                          <StatusBadge
                            label={inc.status}
                            tone={inc.status === "open" ? "crimson" : "emerald"}
                          />
                        </div>
                      </div>
                      <div className="mt-1 text-[#8a8a99]">{inc.observedFailure}</div>
                      <div className="mt-2 space-y-1 border-t border-[#222532] pt-2 font-mono text-[11px] text-[#9ea3b4]">
                        {inc.timeline.map((ev, i) => (
                          <div key={i}>
                            [{new Date(ev.at).toLocaleString()}] {ev.event}: {ev.detail}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-[14px] font-semibold text-[#ededed]">
                  Latency &amp; Uptime Probe History
                </h3>
                <span className="text-[11px] text-[#8a8a99]">
                  Last {Math.min(32, detail.uptimeChecks.length)} checks
                </span>
              </div>
              <CheckLatencySparkline
                checks={detail.uptimeChecks.map((c) => ({
                  checkedAt: c.checkedAt,
                  outcome: c.outcome,
                  responseTimeMs: c.responseTimeMs,
                  statusCode: c.statusCode,
                }))}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4">
                <h3 className="mb-2 text-[14px] font-semibold text-[#ededed]">
                  Recent Uptime Checks
                </h3>
                <div className="space-y-1.5 text-[11px]">
                  {detail.uptimeChecks.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between rounded-lg bg-[#0e1017] px-3 py-2"
                    >
                      <span className="font-mono text-[#8a8a99]">
                        {new Date(c.checkedAt).toLocaleString()}
                      </span>
                      <span className="text-[#dadada]">
                        {c.statusCode ? `HTTP ${c.statusCode}` : c.outcome} · {c.responseTimeMs ?? 0}ms
                      </span>
                      <StatusBadge
                        label={c.outcome}
                        tone={c.outcome === "up" ? "emerald" : "crimson"}
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4">
                <h3 className="mb-2 text-[14px] font-semibold text-[#ededed]">
                  Daily Performance Runs
                </h3>
                <div className="space-y-1.5 text-[11px]">
                  {detail.performanceRuns.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between rounded-lg bg-[#0e1017] px-3 py-2"
                    >
                      <span className="font-mono text-[#8a8a99]">
                        {new Date(p.checkedAt).toLocaleDateString()}
                      </span>
                      <StatusBadge label={p.measurementSource} />
                      <span className="font-medium text-[#ededed]">
                        Score: {p.performanceScore ?? "—"}% · TTFB: {p.ttfbMs ?? "—"}ms
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: ACTIVITY */}
        {tab === "activity" && (
          <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
            <h2 className="mb-3 text-[15px] font-semibold text-[#ededed]">
              Audit &amp; Activity Log
            </h2>
            <div className="divide-y divide-[#222532] text-[12px]">
              {detail.activityLogs.map((log) => (
                <div
                  key={log.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                >
                  <div>
                    <div className="text-[#ededed]">{log.summary}</div>
                    <div className="text-[11px] text-[#7c7c8c]">
                      Actor: {log.actorLabel} · Event:{" "}
                      <span className="font-mono">{log.eventType}</span>
                    </div>
                  </div>
                  <span className="font-mono text-[11px] text-[#7c7c8c]">
                    {new Date(log.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 6: AI TASKS */}
        {tab === "tasks" && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-[#ededed]">Website AI Tasks</h2>
              {canAssignTasks && (
                <button
                  type="button"
                  onClick={() => setAssignOpen(true)}
                  className="btn-primary-violet h-[32px] rounded-xl px-3.5 text-[12px]"
                >
                  Assign Task
                </button>
              )}
            </div>
            {detail.aiTasks.length === 0 ? (
              <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-6 text-center text-[13px] text-[#8a8a99]">
                No tasks assigned to this website yet.
              </div>
            ) : (
              <div className="divide-y divide-[#222532] rounded-2xl border border-[#2a2a33] bg-[#161822]">
                {detail.aiTasks.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedTask({ ...t, website })}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-[#1c2132]"
                  >
                    <div>
                      <div className="text-[13px] font-medium text-[#ededed]">{t.title}</div>
                      <div className="text-[11px] text-[#8a8a99]">
                        {t.actionType} · {t.brief}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge
                        label={
                          t.workflowStatus === "needs_review"
                            ? "Needs review"
                            : t.workflowStatus
                        }
                        tone={
                          t.workflowStatus === "completed"
                            ? "emerald"
                            : t.workflowStatus === "conflict_reapproval_required"
                            ? "crimson"
                            : "amber"
                        }
                      />
                      {t.workflowStatus === "completed" && (
                        <CheckCircle2 className="size-4 text-emerald-400" />
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* OPAQUE VAULT LINK MODAL (Zero-Secret Architecture) */}
      {vaultModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-[#2a2a33] bg-[#161822] p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Link Opaque Vault Reference</h3>
              <button
                type="button"
                onClick={() => setVaultModalOpen(false)}
                className="text-[#8a8a99] hover:text-white"
              >
                <X className="size-5" />
              </button>
            </div>
            <p className="text-xs text-[#8a8a99]">
              Save the team&apos;s opaque password-manager reference for{" "}
              <strong className="font-mono text-white">{website.canonicalDomain}</strong> (passwords
              stay inside 1Password/Bitwarden — zero plaintext secrets in OpsPulse).
            </p>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#dadada]">
                  Admin Portal URL
                </label>
                <input
                  value={adminUrl}
                  onChange={(e) => setAdminUrl(e.target.value)}
                  placeholder="https://example.com/wp-admin"
                  className="w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#dadada]">
                  Non-Secret Account Username
                </label>
                <input
                  readOnly
                  value={accountUser || "Not recorded"}
                  className="w-full rounded-xl border border-[#252836] bg-[#10121b] px-3 py-2 font-mono text-xs text-[#9ea3b4]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#dadada]">
                  Opaque Vault Reference
                </label>
                <input
                  value={humanVaultRef}
                  onChange={(e) => setHumanVaultRef(e.target.value)}
                  placeholder="1pw://WebOps/site-admin or vault://company/..."
                  className="w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 py-2 font-mono text-xs text-white outline-none focus:border-indigo-500"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setVaultModalOpen(false)}
                className="px-4 py-2 text-xs font-medium text-[#8a8a99] hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const ok = await saveWebsitePatch(
                    { adminUrl, humanVaultRef },
                    "Linked opaque vault reference & portal URL!"
                  );
                  if (ok) setVaultModalOpen(false);
                }}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500"
              >
                Save Vault Link
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FLOATING TOAST NOTIFICATION */}
      {toast && (
        <div className="pointer-events-none fixed bottom-5 right-5 z-50">
          <div className="flex items-center gap-3 rounded-xl border border-[#323648] bg-[#161822] px-4 py-3 text-xs font-medium text-white shadow-2xl">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                toast.tone === "success"
                  ? "bg-emerald-400"
                  : toast.tone === "error"
                  ? "bg-rose-400"
                  : "bg-indigo-400"
              }`}
            />
            <span>{toast.msg}</span>
          </div>
        </div>
      )}

      <AssignTaskModal
        open={assignOpen}
        onClose={() => setAssignOpen(false)}
        sites={[{ ...website, environments }]}
        users={detail.users}
        defaultWebsiteId={website.id}
        onCreated={loadDetail}
      />

      <TaskReviewDrawer
        task={selectedTask}
        onClose={() => setSelectedTask(null)}
        onUpdated={loadDetail}
      />

      {envEditorTarget && (
        <EnvEditorModal
          key={`${envEditorTarget.websiteId}-${envEditorTarget.env?.id ?? "new"}`}
          target={envEditorTarget}
          hostingAccounts={detail.allHostingAccounts}
          showHostAndIpFields
          onClose={() => setEnvEditorTarget(null)}
          onSaved={async (msg) => {
            setBannerMsg(msg);
            showToast(msg, "success");
            await loadDetail();
          }}
        />
      )}
    </AppShell>
  );
}
