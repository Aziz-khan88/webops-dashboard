"use client";

import React, { useState } from "react";
import { CheckCircle2, ExternalLink, RefreshCw, ShieldAlert, X } from "lucide-react";
import { StatusBadge } from "@/components/shell/StatusBadge";

export interface ReviewTaskItem {
  id: number;
  websiteId: number;
  title: string;
  brief: string;
  actionType: string;
  lane: string;
  workflowStatus: string;
  targetRemotePostId: string;
  targetPostType: string;
  remoteDraftPostId: string;
  baseRevisionId: string;
  baseTitle: string;
  baseContent: string;
  proposedTitle: string;
  proposedContent: string;
  diffSummary: Array<{ type: "unchanged" | "added" | "removed"; line: string }>;
  previewUrl: string;
  appliedRevisionId: string;
  liveVerifiedUrl: string;
  verificationReport: Record<string, unknown>;
  errorMessage: string;
  website?: { id: number; name: string; canonicalDomain: string; wpConnectorStatus?: string } | null;
  assignee?: { name: string; initials: string } | null;
}

export function TaskReviewDrawer({
  task,
  onClose,
  onUpdated,
}: {
  task: ReviewTaskItem | null;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  if (!task) return null;

  const canApprove =
    task.workflowStatus === "needs_review" ||
    task.workflowStatus === "conflict_reapproval_required";

  async function handleApprove() {
    if (!task) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/tasks/${task.id}/approve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reviewedRevisionId: task.baseRevisionId }),
      });
      const data = await res.json();
      if (res.status === 409) {
        setFeedback({
          type: "err",
          text:
            data.task?.errorMessage ||
            "Live WordPress revision changed during review. Diff refreshed — please review and re-approve.",
        });
        onUpdated();
        return;
      }
      if (!res.ok) {
        setFeedback({ type: "err", text: data.error || "Approval failed" });
        return;
      }
      setFeedback({ type: "ok", text: "Approved, applied to WordPress, and verified live." });
      onUpdated();
    } finally {
      setBusy(false);
    }
  }

  async function handleRetry() {
    if (!task) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/tasks/${task.id}/retry`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "err", text: data.error || "Retry failed" });
        return;
      }
      setFeedback({ type: "ok", text: "Task re-run completed safely (no duplicate draft created)." });
      onUpdated();
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulateConflict() {
    if (!task) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/tasks/${task.id}/simulate-conflict`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "err", text: data.error || "Failed simulating live edit" });
        return;
      }
      setFeedback({
        type: "ok",
        text: `Live WP post updated independently to ${data.newLiveRevisionId}. Clicking Approve now will trigger re-approval guard.`,
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleLaneUpdate(nextLane: "todo" | "in_progress" | "done") {
    if (!task) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/tasks", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ taskId: task.id, lane: nextLane }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "err", text: data.error || "Failed updating task status" });
        return;
      }
      setFeedback({
        type: "ok",
        text:
          nextLane === "done"
            ? "Task marked completed and recorded on website work history."
            : `Task moved to ${nextLane.replace("_", " ")}.`,
      });
      onUpdated();
    } finally {
      setBusy(false);
    }
  }

  const isOpsTask = task.actionType === "ops_maintenance";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={task.title}
      className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-xs"
    >
      <div className="flex h-full w-full max-w-[620px] flex-col border-l border-[#2a2a33] bg-[#141824] shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#222533] px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge
                label={
                  isOpsTask
                    ? task.lane === "done"
                      ? "Completed"
                      : task.lane === "in_progress"
                      ? "In progress"
                      : "To do"
                    : task.workflowStatus === "needs_review"
                    ? "Needs review"
                    : task.workflowStatus === "conflict_reapproval_required"
                    ? "Re-approval required"
                    : task.workflowStatus
                }
                tone={
                  task.workflowStatus === "completed" || task.lane === "done"
                    ? "emerald"
                    : task.workflowStatus === "conflict_reapproval_required" ||
                      task.workflowStatus === "failed"
                    ? "crimson"
                    : isOpsTask
                    ? "violet"
                    : "amber"
                }
              />
              <span className="font-mono text-[11px] text-slate-400">
                {task.website?.canonicalDomain} · {isOpsTask ? "DevOps / Maintenance" : task.actionType}
              </span>
            </div>
            <h2 className="mt-2 text-[16px] font-semibold text-white">{task.title}</h2>
            <p className="mt-1 text-[12px] text-slate-400">{task.brief}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-[#0e1017] hover:text-white"
            aria-label="Close drawer"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-6 text-[13px]">
          {task.errorMessage && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-[12px] text-rose-300">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" />
              <span>{task.errorMessage}</span>
            </div>
          )}

          {feedback && (
            <div
              className={`rounded-xl border p-3 text-[12px] ${
                feedback.type === "ok"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : "border-rose-500/30 bg-rose-500/10 text-rose-300"
              }`}
            >
              {feedback.text}
            </div>
          )}

          {isOpsTask ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 rounded-2xl border border-[#2a2a33] bg-[#0e1017] p-4 text-[12px]">
                <div>
                  <div className="text-[11px] text-slate-500">Target Website</div>
                  <div className="mt-0.5 font-mono font-semibold text-white">
                    {task.website?.canonicalDomain}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Assignee</div>
                  <div className="mt-0.5 font-medium text-indigo-300">
                    {task.assignee?.name ?? "Unassigned"}
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-[#2a2a33] bg-[#161822] p-4">
                <div className="mb-2 text-[12px] font-semibold text-white">Checklist / Scope</div>
                <p className="whitespace-pre-wrap text-[12px] leading-relaxed text-slate-300">
                  {task.brief}
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 rounded-2xl border border-[#2a2a33] bg-[#0e1017] p-4 text-[12px]">
                <div>
                  <div className="text-slate-500">Target / Draft ID</div>
                  <div className="mt-0.5 font-mono text-slate-100">
                    {task.targetRemotePostId
                      ? `Post #${task.targetRemotePostId} (${task.targetPostType})`
                      : task.remoteDraftPostId
                      ? `Draft #${task.remoteDraftPostId}`
                      : "Pending"}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Reviewed Base Revision</div>
                  <div className="mt-0.5 font-mono text-slate-100">{task.baseRevisionId || "—"}</div>
                </div>
              </div>

              {task.previewUrl && (
                <div className="flex items-center justify-between rounded-2xl border border-[#2a2a33] bg-[#0e1017] px-4 py-3">
                  <div>
                    <div className="text-[12px] font-medium text-white">WordPress Preview</div>
                    <div className="font-mono text-[11px] text-slate-400">{task.previewUrl}</div>
                  </div>
                  <a
                    href={task.previewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-primary-violet inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-[12px] font-medium"
                  >
                    <span>Open Preview</span>
                    <ExternalLink className="size-3.5" />
                  </a>
                </div>
              )}

              {task.proposedTitle && (
                <div>
                  <div className="mb-1 text-[12px] text-slate-400">Proposed Title</div>
                  <div className="rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 py-2 text-[13px] font-medium text-white">
                    {task.proposedTitle}
                  </div>
                </div>
              )}

              <div>
                <div className="mb-1.5 flex items-center justify-between text-[12px] text-slate-400">
                  <span>Proposed Diff / Draft Changes</span>
                  <span className="font-mono text-[11px]">Live content stays intact until approved</span>
                </div>
                <div className="max-h-[260px] overflow-y-auto rounded-xl border border-[#2a2a33] bg-[#0e1017] p-3 font-mono text-[11px] leading-[1.6]">
                  {(task.diffSummary ?? []).length === 0 ? (
                    <div className="text-slate-500">No diff generated yet.</div>
                  ) : (
                    task.diffSummary.map((d, i) => (
                      <div
                        key={i}
                        className={
                          d.type === "added"
                            ? "bg-emerald-500/10 px-1.5 text-emerald-300"
                            : d.type === "removed"
                            ? "bg-rose-500/10 px-1.5 text-rose-300"
                            : "px-1.5 text-slate-400"
                        }
                      >
                        {d.type === "added" ? "+ " : d.type === "removed" ? "- " : "  "}
                        {d.line}
                      </div>
                    ))
                  )}
                </div>
              </div>

              {task.workflowStatus === "completed" && (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-[12px]">
                  <div className="flex items-center gap-1.5 font-medium text-emerald-300">
                    <CheckCircle2 className="size-4" />
                    <span>Applied &amp; Verified Live</span>
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-slate-200">
                    Applied Revision: {task.appliedRevisionId || "—"}
                  </div>
                  {task.liveVerifiedUrl && (
                    <a
                      href={task.liveVerifiedUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1.5 inline-flex items-center gap-1 text-[12px] text-indigo-300 hover:underline"
                    >
                      <span>Verify Live Page</span>
                      <ExternalLink className="size-3" />
                    </a>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#222533] px-6 py-4">
          {isOpsTask ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy || task.lane === "todo"}
                  onClick={() => handleLaneUpdate("todo")}
                  className="h-9 rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-[12px] font-medium text-slate-300 hover:text-white disabled:opacity-40"
                >
                  To Do
                </button>
                <button
                  type="button"
                  disabled={busy || task.lane === "in_progress"}
                  onClick={() => handleLaneUpdate("in_progress")}
                  className="h-9 rounded-xl border border-indigo-500/40 bg-indigo-500/10 px-3 text-[12px] font-medium text-indigo-300 hover:bg-indigo-500/20 disabled:opacity-40"
                >
                  In Progress
                </button>
              </div>
              <button
                type="button"
                disabled={busy || task.lane === "done"}
                onClick={() => handleLaneUpdate("done")}
                className="btn-primary-violet inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-[12px] font-semibold disabled:opacity-50"
              >
                <CheckCircle2 className="size-4" />
                <span>{task.lane === "done" ? "Completed" : "Mark Completed"}</span>
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleRetry}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3 text-[12px] font-medium text-slate-200 hover:text-white"
                >
                  <RefreshCw className="size-3.5" />
                  <span>Re-run (Safe)</span>
                </button>
                {task.actionType === "wp_update_existing_post" &&
                  task.website?.wpConnectorStatus === "sandbox" &&
                  canApprove && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleSimulateConflict}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 text-[11px] font-medium text-amber-300"
                    >
                      Simulate Live WP Edit
                    </button>
                  )}
              </div>

              {canApprove && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleApprove}
                  className="btn-primary-violet inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-[13px] font-semibold"
                >
                  <CheckCircle2 className="size-4" />
                  <span>
                    {task.actionType === "wp_create_draft_post"
                      ? "Approve & Publish Draft"
                      : "Approve & Apply Diff"}
                  </span>
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
