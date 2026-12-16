"use client";

import React, { useState } from "react";
import { GitBranch, Globe, Server, X } from "lucide-react";

export interface HostingAccountOption {
  id: number;
  displayName: string;
  provider: string;
}

export interface EditableEnvSpec {
  id?: number;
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
}

export interface EnvEditorSiteTarget {
  websiteId: number;
  domain: string;
  canonicalUrl: string;
  hostingAccountId?: number | null;
  publicEndpointIp?: string;
  originIp?: string;
  dnsProvider?: string;
  env?: EditableEnvSpec | null;
}

interface EnvEditorModalProps {
  target: EnvEditorSiteTarget;
  hostingAccounts: HostingAccountOption[];
  showHostAndIpFields?: boolean;
  onClose: () => void;
  onSaved: (message: string) => Promise<void> | void;
}

export function EnvEditorModal({
  target,
  hostingAccounts,
  showHostAndIpFields = true,
  onClose,
  onSaved,
}: EnvEditorModalProps) {
  const initialEnv = target.env;
  const [hostingAccountId, setHostingAccountId] = useState<string>(
    target.hostingAccountId ? String(target.hostingAccountId) : ""
  );
  const [publicEndpointIp, setPublicEndpointIp] = useState(target.publicEndpointIp ?? "");
  const [originIp, setOriginIp] = useState(target.originIp ?? "");
  const [dnsProvider, setDnsProvider] = useState(target.dnsProvider ?? "");

  const [envType, setEnvType] = useState<"production" | "staging" | "preview">(
    initialEnv?.envType ?? "production"
  );
  const [providerType, setProviderType] = useState<"github" | "vercel" | "aws_amplify" | "manual">(
    initialEnv?.providerType ?? "github"
  );
  const [repoUrl, setRepoUrl] = useState(initialEnv?.repoUrl ?? "");
  const [declaredBranch, setDeclaredBranch] = useState(initialEnv?.declaredBranch || "main");
  const [url, setUrl] = useState(initialEnv?.url || target.canonicalUrl);
  const [awsService, setAwsService] = useState(initialEnv?.awsService ?? "");
  const [awsRegion, setAwsRegion] = useState(initialEnv?.awsRegion ?? "");
  const [providerProjectId, setProviderProjectId] = useState(initialEnv?.providerProjectId ?? "");
  const [accountOrTeam, setAccountOrTeam] = useState(initialEnv?.accountOrTeam ?? "");
  const [deploymentPortalUrl, setDeploymentPortalUrl] = useState(
    initialEnv?.deploymentPortalUrl ?? ""
  );

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (showHostAndIpFields) {
        const patchRes = await fetch(`/api/websites/${target.websiteId}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            hostingAccountId: hostingAccountId ? Number.parseInt(hostingAccountId, 10) : null,
            publicEndpointIp,
            originIp,
            dnsProvider,
            workUpdateSummary: `Updated Git/Cloud infra metadata (${providerType}, ${awsRegion || "region unchanged"})`,
          }),
        });
        const patchData = await patchRes.json().catch(() => ({}));
        if (!patchRes.ok) {
          setError(patchData.error || "Failed updating host & IP metadata");
          setBusy(false);
          return;
        }
      }

      const envRes = await fetch(`/api/websites/${target.websiteId}/sync-deployments`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "upsert_env",
          environment: {
            id: initialEnv?.id,
            envType,
            url: url.trim() || target.canonicalUrl,
            repoUrl: repoUrl.trim(),
            providerType,
            providerProjectId: providerProjectId.trim(),
            accountOrTeam: accountOrTeam.trim(),
            awsService: awsService.trim(),
            awsRegion: awsRegion.trim(),
            declaredBranch: declaredBranch.trim() || "main",
            deploymentPortalUrl: deploymentPortalUrl.trim(),
          },
        }),
      });
      const envData = await envRes.json().catch(() => ({}));
      if (!envRes.ok) {
        setError(envData.error || "Failed saving Git/Cloud environment");
        setBusy(false);
        return;
      }

      await onSaved(
        initialEnv?.id
          ? `Updated Git & cloud configuration for ${target.domain}`
          : `Saved Git & cloud configuration for ${target.domain}`
      );
      onClose();
    } catch {
      setError("Network error while saving infrastructure settings");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Edit Git & Cloud Infrastructure for ${target.domain}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="max-h-[90vh] w-full max-w-[680px] overflow-y-auto rounded-2xl border border-[#2a2a33] bg-[#161822] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#222533] pb-4">
          <div>
            <h2 className="text-[16px] font-bold text-white">
              {initialEnv?.id ? "Edit Git Repo & Cloud Environment" : "Link Git Repo & Cloud Infra"}
            </h2>
            <p className="mt-0.5 font-mono text-[12px] text-indigo-300">{target.domain}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-[#0e1017] hover:text-white"
          >
            <X className="size-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4 text-[12px]">
          {showHostAndIpFields && (
            <div className="space-y-3 rounded-xl border border-[#252836] bg-[#0e1017] p-3.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <Server className="size-3.5 text-indigo-400" />
                <span>Hosting Provider, DNS &amp; Server IPs</span>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-300">
                    Hosting Provider / Account
                  </label>
                  <select
                    value={hostingAccountId}
                    onChange={(e) => setHostingAccountId(e.target.value)}
                    className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#161822] px-3 text-xs text-white outline-none focus:border-indigo-500"
                  >
                    <option value="">Unlinked / External</option>
                    {hostingAccounts.map((h) => (
                      <option key={h.id} value={String(h.id)}>
                        {h.displayName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-300">
                    DNS Provider
                  </label>
                  <input
                    value={dnsProvider}
                    onChange={(e) => setDnsProvider(e.target.value)}
                    placeholder="e.g. AWS Route 53, Cloudflare"
                    className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#161822] px-3 text-xs text-white placeholder-slate-500 outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-300">
                    Public Endpoint IP
                  </label>
                  <input
                    value={publicEndpointIp}
                    onChange={(e) => setPublicEndpointIp(e.target.value)}
                    placeholder="e.g. 76.76.21.21"
                    className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#161822] px-3 font-mono text-xs text-white placeholder-slate-500 outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-300">
                    Origin Server IP
                  </label>
                  <input
                    value={originIp}
                    onChange={(e) => setOriginIp(e.target.value)}
                    placeholder="e.g. 35.170.62.33 or 192.154.224.16"
                    className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#161822] px-3 font-mono text-xs text-white placeholder-slate-500 outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
            </div>
          )}

          <div className="space-y-3 rounded-xl border border-[#252836] bg-[#0e1017] p-3.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <GitBranch className="size-3.5 text-indigo-400" />
              <span>Git Repository &amp; Cloud Deployment</span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-300">
                  Environment Type
                </label>
                <select
                  value={envType}
                  onChange={(e) =>
                    setEnvType(e.target.value as "production" | "staging" | "preview")
                  }
                  className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#161822] px-3 text-xs text-white outline-none focus:border-indigo-500"
                >
                  <option value="production">Production</option>
                  <option value="staging">Staging</option>
                  <option value="preview">Preview / Backup</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-300">
                  Deployment Provider
                </label>
                <select
                  value={providerType}
                  onChange={(e) =>
                    setProviderType(
                      e.target.value as "github" | "vercel" | "aws_amplify" | "manual"
                    )
                  }
                  className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#161822] px-3 text-xs text-white outline-none focus:border-indigo-500"
                >
                  <option value="aws_amplify">AWS Amplify</option>
                  <option value="vercel">Vercel</option>
                  <option value="github">GitHub Pages / Actions</option>
                  <option value="manual">EC2 / Lightsail / WHM / Manual</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-slate-300">
                  Git Repository URL
                </label>
                <input
                  value={repoUrl}
                  onChange={(e) => setRepoUrl(e.target.value)}
                  placeholder="https://github.com/QuentisDevelopmentRepo/repo-name"
                  className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#161822] px-3 font-mono text-xs text-white placeholder-slate-500 outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-300">
                  Branch
                </label>
                <input
                  value={declaredBranch}
                  onChange={(e) => setDeclaredBranch(e.target.value)}
                  placeholder="main / master"
                  className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#161822] px-3 font-mono text-xs text-white placeholder-slate-500 outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-300">
                  Cloud Service
                </label>
                <input
                  list="opspulse-cloud-services"
                  value={awsService}
                  onChange={(e) => setAwsService(e.target.value)}
                  placeholder="e.g. AWS Amplify, AWS EC2, Vercel Edge"
                  className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#161822] px-3 text-xs text-white placeholder-slate-500 outline-none focus:border-indigo-500"
                />
                <datalist id="opspulse-cloud-services">
                  <option value="AWS Amplify" />
                  <option value="AWS EC2" />
                  <option value="AWS Lightsail" />
                  <option value="Vercel Edge" />
                  <option value="WHM / cPanel Cluster" />
                  <option value="Hostinger hPanel" />
                </datalist>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-300">
                  Cloud Region
                </label>
                <input
                  list="opspulse-cloud-regions"
                  value={awsRegion}
                  onChange={(e) => setAwsRegion(e.target.value)}
                  placeholder="e.g. us-east-1, us-east-1a, iad1 (Global Edge)"
                  className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#161822] px-3 font-mono text-xs text-white placeholder-slate-500 outline-none focus:border-indigo-500"
                />
                <datalist id="opspulse-cloud-regions">
                  <option value="us-east-1" />
                  <option value="us-east-1a" />
                  <option value="iad1 (Global Edge)" />
                  <option value="us-west-2" />
                  <option value="eu-west-1" />
                  <option value="US Dedicated (192.154.224.16)" />
                </datalist>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-300">
                  Project / App / Instance ID
                </label>
                <input
                  value={providerProjectId}
                  onChange={(e) => setProviderProjectId(e.target.value)}
                  placeholder="e.g. BitAziz, Ubuntu-1"
                  className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#161822] px-3 text-xs text-white placeholder-slate-500 outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-300">
                  Cloud Account / Team
                </label>
                <input
                  value={accountOrTeam}
                  onChange={(e) => setAccountOrTeam(e.target.value)}
                  placeholder="e.g. aws-inhouse-529088278614"
                  className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#161822] px-3 font-mono text-xs text-white placeholder-slate-500 outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-300">
                  Environment Live URL
                </label>
                <div className="relative">
                  <Globe className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://example.com"
                    className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#161822] pl-8 pr-3 font-mono text-xs text-white placeholder-slate-500 outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-300">
                  Deployment Console URL
                </label>
                <input
                  value={deploymentPortalUrl}
                  onChange={(e) => setDeploymentPortalUrl(e.target.value)}
                  placeholder="https://console.aws.amazon.com/amplify/apps"
                  className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#161822] px-3 font-mono text-xs text-white placeholder-slate-500 outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 px-3.5 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 border-t border-[#222533] pt-3">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-xl border border-[#2a2a33] bg-[#0e1017] px-4 text-xs font-medium text-slate-300 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="btn-primary-violet h-9 rounded-xl px-5 text-xs font-semibold disabled:opacity-50"
            >
              {busy ? "Saving..." : "Save Git & Infra"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
