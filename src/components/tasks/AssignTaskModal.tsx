"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Search, Sparkles, X } from "lucide-react";
import { StatusBadge } from "@/components/shell/StatusBadge";

interface SiteOption {
  id: number;
  name: string;
  canonicalDomain: string;
  platform: string;
  wpConnectorStatus: string;
  environments?: Array<{ id: number; envType: string; url: string }>;
}

interface UserOption {
  id: number;
  name: string;
  role: string;
}

interface SandboxPostOption {
  id: number;
  postType: string;
  title: string;
  revisionId: string;
  status: string;
}

export function AssignTaskModal({
  open,
  onClose,
  sites,
  users,
  defaultWebsiteId,
  defaultLane,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  sites: SiteOption[];
  users: UserOption[];
  defaultWebsiteId?: number;
  defaultLane?: string;
  onCreated?: () => void;
}) {
  const initialSiteId = defaultWebsiteId ?? sites[0]?.id ?? 0;

  const [siteQuery, setSiteQuery] = useState("");
  const [websiteId, setWebsiteId] = useState<number>(initialSiteId);
  const [environmentId, setEnvironmentId] = useState<string>("");
  const [actionType, setActionType] = useState<
    | "ops_maintenance"
    | "wp_create_draft_post"
    | "wp_update_existing_post"
    | "shopify_page_draft"
    | "git_content_pr"
  >("ops_maintenance");
  const [targetPostType, setTargetPostType] = useState<"posts" | "pages">("posts");
  const [targetRemotePostId, setTargetRemotePostId] = useState<string>("");
  const [sandboxPosts, setSandboxPosts] = useState<SandboxPostOption[]>([]);
  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [assigneeId, setAssigneeId] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const filteredSites = useMemo(() => {
    const q = siteQuery.trim().toLowerCase();
    if (!q) return sites.slice(0, 120);
    return sites
      .filter((s) => `${s.canonicalDomain} ${s.name} ${s.platform}`.toLowerCase().includes(q))
      .slice(0, 80);
  }, [sites, siteQuery]);

  const activeWebsiteId = defaultWebsiteId ?? (websiteId || filteredSites[0]?.id || initialSiteId);
  const selectedSite = sites.find((s) => s.id === activeWebsiteId);
  const effectiveEnvId =
    environmentId || (selectedSite?.environments?.[0]?.id ? String(selectedSite.environments[0].id) : "");

  useEffect(() => {
    if (!open || !activeWebsiteId) return;
    if (selectedSite?.platform === "wordpress" && selectedSite.wpConnectorStatus === "sandbox") {
      fetch(`/api/websites/${activeWebsiteId}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          const posts = Array.isArray(d?.sandboxPosts) ? (d.sandboxPosts as SandboxPostOption[]) : [];
          setSandboxPosts(posts);
          if (posts[0]) {
            setTargetRemotePostId(String(posts[0].id));
            setTargetPostType(posts[0].postType === "pages" ? "pages" : "posts");
          } else {
            setTargetRemotePostId("");
          }
        })
        .catch(() => setSandboxPosts([]));
    }
  }, [open, activeWebsiteId, selectedSite?.platform, selectedSite?.wpConnectorStatus]);

  if (!open) return null;

  const isOpsTask = actionType === "ops_maintenance";
  const isFutureAction =
    actionType === "shopify_page_draft" || actionType === "git_content_pr";
  const wpReady =
    selectedSite?.platform === "wordpress" && selectedSite?.wpConnectorStatus !== "disconnected";

  const canSubmit =
    !submitting &&
    !isFutureAction &&
    Boolean(selectedSite) &&
    title.trim().length > 0 &&
    brief.trim().length > 0 &&
    (isOpsTask || wpReady) &&
    (actionType !== "wp_update_existing_post" || targetRemotePostId.trim().length > 0);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          websiteId: activeWebsiteId,
          environmentId: effectiveEnvId ? Number(effectiveEnvId) : null,
          actionType,
          lane: defaultLane === "in_progress" ? "in_progress" : "todo",
          targetPostType,
          targetRemotePostId: actionType === "wp_update_existing_post" ? targetRemotePostId : "",
          title: title.trim(),
          brief: brief.trim(),
          assigneeId: assigneeId ? Number(assigneeId) : null,
          runImmediately: defaultLane !== "todo",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to assign task");
        return;
      }
      setTitle("");
      setBrief("");
      onCreated?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Assign Operations or AI Task"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-[600px] rounded-2xl border border-[#2a2a33] bg-[#161822] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#222533] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span className="rounded-lg bg-indigo-500/15 p-1.5 text-indigo-400">
              <Sparkles className="size-4" />
            </span>
            <h2 className="text-[15px] font-semibold text-white">Assign Website Task</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-[#0e1017] hover:text-white"
            aria-label="Close modal"
          >
            <X className="size-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6 text-[13px]">
          {!defaultWebsiteId && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-slate-500" />
              <input
                value={siteQuery}
                onChange={(e) => setSiteQuery(e.target.value)}
                placeholder="Quick search any of 581 domains..."
                className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] pl-9 pr-3 text-[12px] text-white placeholder-slate-500 outline-none focus:border-indigo-500/60"
              />
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-slate-300">Website</label>
              <select
                value={activeWebsiteId}
                disabled={Boolean(defaultWebsiteId)}
                onChange={(e) => {
                  setWebsiteId(Number(e.target.value));
                  setEnvironmentId("");
                }}
                className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-[12px] text-slate-100 outline-none focus:border-indigo-500/60"
              >
                {filteredSites.map((s) => (
                  <option key={s.id} value={s.id} className="bg-[#161822]">
                    {s.canonicalDomain} ({s.platform})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-slate-300">Environment</label>
              <select
                value={effectiveEnvId}
                onChange={(e) => setEnvironmentId(e.target.value)}
                className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-[12px] text-slate-100 outline-none focus:border-indigo-500/60"
              >
                <option value="" className="bg-[#161822]">
                  Canonical Production
                </option>
                {(selectedSite?.environments ?? []).map((env) => (
                  <option key={env.id} value={env.id} className="bg-[#161822]">
                    {env.envType} · {env.url}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-[12px] font-medium text-slate-300">Task Type</label>
            <select
              value={actionType}
              onChange={(e) => setActionType(e.target.value as typeof actionType)}
              className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-[12px] text-slate-100 outline-none focus:border-indigo-500/60"
            >
              <option value="ops_maintenance" className="bg-[#161822]">
                General DevOps / Maintenance Task (All 581 websites)
              </option>
              <option value="wp_create_draft_post" className="bg-[#161822]">
                WordPress AI: Create unpublished draft article (preview + approval)
              </option>
              <option value="wp_update_existing_post" className="bg-[#161822]">
                WordPress AI: Revision-checked edit to existing post/page
              </option>
              <option value="shopify_page_draft" className="bg-[#161822]">
                Shopify: Page content draft (Connector pending)
              </option>
              <option value="git_content_pr" className="bg-[#161822]">
                Git: Content Pull Request (Connector pending)
              </option>
            </select>
          </div>

          {!isOpsTask && selectedSite && !wpReady && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-[12px] text-amber-300">
              <AlertTriangle className="size-4 shrink-0" />
              <span>
                {selectedSite.canonicalDomain} has no active WordPress API connector. Switch Task Type
                to <strong>General DevOps / Maintenance Task</strong> to assign work on this site.
              </span>
            </div>
          )}

          {actionType === "wp_update_existing_post" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-slate-300">
                  Target Post / Page
                </label>
                {sandboxPosts.length > 0 ? (
                  <select
                    value={targetRemotePostId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTargetRemotePostId(val);
                      const found = sandboxPosts.find((p) => String(p.id) === val);
                      if (found) setTargetPostType(found.postType === "pages" ? "pages" : "posts");
                    }}
                    className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-[12px] text-slate-100 outline-none"
                  >
                    {sandboxPosts.map((p) => (
                      <option key={p.id} value={p.id} className="bg-[#161822]">
                        #{p.id} ({p.postType}) · {p.title.slice(0, 32)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={targetRemotePostId}
                    onChange={(e) => setTargetRemotePostId(e.target.value)}
                    placeholder="Remote WP Post ID (e.g. 1)"
                    className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-[12px] text-slate-100 outline-none"
                  />
                )}
              </div>
              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-slate-300">
                  Content Type
                </label>
                <select
                  value={targetPostType}
                  onChange={(e) => setTargetPostType(e.target.value as "posts" | "pages")}
                  className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-[12px] text-slate-100 outline-none"
                >
                  <option value="posts" className="bg-[#161822]">Posts</option>
                  <option value="pages" className="bg-[#161822]">Pages</option>
                </select>
              </div>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-[12px] font-medium text-slate-300">Task Title</label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                isOpsTask
                  ? "e.g. Fix WordPress plugin fatal & verify HTTP 200"
                  : "e.g. Add Q1 carrier transit update to Cold-Chain article"
              }
              className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-[13px] text-white placeholder-slate-500 outline-none focus:border-indigo-500/60"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-[12px] font-medium text-slate-300">
              {isOpsTask ? "Instructions / Checklist" : "Content Brief"}
            </label>
            <textarea
              required
              rows={3}
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
              placeholder="Describe exact steps, fixes, or sections needed..."
              className="w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 py-2 text-[13px] text-white placeholder-slate-500 outline-none focus:border-indigo-500/60"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-slate-300">Assignee</label>
              <select
                value={assigneeId}
                onChange={(e) => setAssigneeId(e.target.value)}
                className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-[12px] text-slate-100 outline-none"
              >
                <option value="" className="bg-[#161822]">Current User (Default)</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id} className="bg-[#161822]">
                    {u.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end justify-start pb-1.5">
              {selectedSite && (
                <StatusBadge
                  label={
                    isOpsTask
                      ? `Ops Ready · ${selectedSite.canonicalDomain}`
                      : `WP Connector: ${selectedSite.wpConnectorStatus}`
                  }
                  tone={isOpsTask ? "violet" : wpReady ? "emerald" : "amber"}
                />
              )}
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-[12px] text-rose-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-[#222533] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-xl border border-[#2a2a33] bg-[#0e1017] px-4 text-[12px] font-medium text-slate-300 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="btn-primary-violet h-9 rounded-xl px-4 text-[12px] font-semibold disabled:opacity-50"
            >
              {submitting
                ? "Assigning..."
                : isOpsTask
                ? "Assign Task"
                : "Assign & Generate Preview"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
