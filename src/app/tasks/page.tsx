"use client";

import React, { useEffect, useState } from "react";
import { Check, CheckSquare, Plus } from "lucide-react";
import { AppShell, type ShellUser } from "@/components/shell/AppShell";
import { AvatarBadge } from "@/components/shell/AvatarBadge";
import { StatusBadge } from "@/components/shell/StatusBadge";
import { AssignTaskModal } from "@/components/tasks/AssignTaskModal";
import { TaskReviewDrawer, type ReviewTaskItem } from "@/components/tasks/TaskReviewDrawer";

export default function TasksPage() {
  const [tasks, setTasks] = useState<ReviewTaskItem[]>([]);
  const [sites, setSites] = useState<
    Array<{
      id: number;
      name: string;
      canonicalDomain: string;
      platform: string;
      wpConnectorStatus: string;
    }>
  >([]);
  const [users, setUsers] = useState<Array<{ id: number; name: string; role: string }>>([]);
  const [user, setUser] = useState<ShellUser | null>(null);
  const [selectedTask, setSelectedTask] = useState<ReviewTaskItem | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);

  async function load() {
    const [meRes, tRes, wRes, sRes] = await Promise.all([
      fetch("/api/auth/me"),
      fetch("/api/tasks", { cache: "no-store" }),
      fetch("/api/websites", { cache: "no-store" }),
      fetch("/api/settings"),
    ]);
    if (meRes.ok) setUser((await meRes.json()).user ?? null);
    if (tRes.ok) {
      const td = await tRes.json();
      setTasks(td.tasks ?? []);
      if (selectedTask) {
        const refreshed = (td.tasks ?? []).find((x: ReviewTaskItem) => x.id === selectedTask.id);
        if (refreshed) setSelectedTask(refreshed);
      }
    }
    if (wRes.ok) setSites((await wRes.json()).websites ?? []);
    if (sRes.ok) setUsers((await sRes.json()).users ?? []);
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch("/api/auth/me").then((r) => (r.ok ? r.json() : null)),
      fetch("/api/tasks", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/websites", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/settings").then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([me, t, w, s]) => {
        if (!active) return;
        if (me?.user) setUser(me.user);
        if (t?.tasks) setTasks(t.tasks);
        if (w?.websites) setSites(w.websites);
        if (s?.users) setUsers(s.users);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const canAssign = user ? user.role !== "viewer" : false;
  const [searchQuery, setSearchQuery] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "review" | "todo" | "in_progress" | "done">("all");
  const awaitingCount = tasks.filter(
    (t) =>
      t.workflowStatus === "needs_review" || t.workflowStatus === "conflict_reapproval_required"
  ).length;

  const lanes: Array<{ key: "todo" | "in_progress" | "done"; label: string; dot: string }> = [
    { key: "todo", label: "To do", dot: "bg-[#8a8a8a]" },
    { key: "in_progress", label: "In progress", dot: "bg-[#e3b341]" },
    { key: "done", label: "Done", dot: "bg-[#3fb37f]" },
  ];

  const totalTasks = tasks.length;
  const completedCount = tasks.filter((t) => t.lane === "done").length;
  const inProgressCount = tasks.filter((t) => t.lane === "in_progress").length;
  const todoCount = tasks.filter((t) => t.lane === "todo").length;
  const completionPct = totalTasks > 0 ? Math.round((completedCount / totalTasks) * 100) : 0;

  const filteredTasks = tasks.filter((t) => {
    const isReview =
      t.workflowStatus === "needs_review" || t.workflowStatus === "conflict_reapproval_required";
    if (filterMode === "review" && !isReview) return false;
    if (filterMode === "todo" && t.lane !== "todo") return false;
    if (filterMode === "in_progress" && t.lane !== "in_progress") return false;
    if (filterMode === "done" && t.lane !== "done") return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      t.title.toLowerCase().includes(q) ||
      t.brief.toLowerCase().includes(q) ||
      (t.website?.canonicalDomain ?? "").toLowerCase().includes(q) ||
      (t.assignee?.name ?? "").toLowerCase().includes(q)
    );
  });

  return (
    <AppShell
      breadcrumbRoot="Reliability & Work"
      breadcrumbPage="Tasks"
      counts={{ tasksAwaitingReview: awaitingCount }}
    >
      <div className="mx-auto max-w-[1440px] space-y-6 px-4 py-6 lg:px-7">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1f2433] pb-5">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white">
              AI Content &amp; Operations Tasks
            </h1>
            <p className="mt-1 text-[13px] text-slate-400">
              Persistent WordPress draft and revision-checked diff approval queue (
              <span className="font-semibold text-amber-300">{awaitingCount}</span> awaiting review)
            </p>
          </div>

          {canAssign && (
            <button
              type="button"
              onClick={() => setAssignOpen(true)}
              className="btn-primary-violet inline-flex h-10 items-center gap-2 rounded-xl px-4 text-[13px] font-medium shadow-sm"
            >
              <CheckSquare className="size-4" />
              <span>Assign task</span>
            </button>
          )}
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
              Total Tasks
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="text-2xl font-bold text-white">{totalTasks}</span>
              <span className="text-[11px] text-slate-400">{todoCount} to do</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setFilterMode((m) => (m === "review" ? "all" : "review"))}
            className={`rounded-2xl border p-4 text-left transition-all ${
              filterMode === "review"
                ? "border-amber-500/60 bg-[#1a1d2b] ring-1 ring-amber-500/30"
                : "border-[#2a2a33] bg-[#161822] hover:border-[#3c3f52]"
            }`}
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Awaiting Review
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span
                className={`text-2xl font-bold ${
                  awaitingCount > 0 ? "text-amber-400" : "text-emerald-400"
                }`}
              >
                {awaitingCount}
              </span>
              <span className="text-[11px] text-slate-400">Diff approval needed</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setFilterMode((m) => (m === "in_progress" ? "all" : "in_progress"))}
            className={`rounded-2xl border p-4 text-left transition-all ${
              filterMode === "in_progress"
                ? "border-indigo-500/60 bg-[#1a1d2b] ring-1 ring-indigo-500/30"
                : "border-[#2a2a33] bg-[#161822] hover:border-[#3c3f52]"
            }`}
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              In Progress
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="text-2xl font-bold text-indigo-300">{inProgressCount}</span>
              <span className="text-[11px] text-slate-400">Active drafting</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setFilterMode((m) => (m === "done" ? "all" : "done"))}
            className={`rounded-2xl border p-4 text-left transition-all ${
              filterMode === "done"
                ? "border-emerald-500/60 bg-[#1a1d2b] ring-1 ring-emerald-500/30"
                : "border-[#2a2a33] bg-[#161822] hover:border-[#3c3f52]"
            }`}
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Completed
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="text-2xl font-bold text-emerald-400">{completedCount}</span>
              <span className="text-[12px] font-semibold text-emerald-400">{completionPct}%</span>
            </div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#0e1017]">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all"
                style={{ width: `${completionPct}%` }}
              />
            </div>
          </button>
        </div>

        {/* Search & Quick Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#2a2a33] bg-[#161822] p-3">
          <div className="min-w-[240px] flex-1">
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter tasks by title, brief, domain, or assignee..."
              className="h-9 w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] px-3.5 text-[13px] text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500/60"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: "all", label: `All (${totalTasks})` },
                { key: "review", label: `Needs Review (${awaitingCount})` },
                { key: "todo", label: `To Do (${todoCount})` },
                { key: "in_progress", label: `In Progress (${inProgressCount})` },
                { key: "done", label: `Done (${completedCount})` },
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

        {/* 3-Lane Kanban Board */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {lanes.map((lane) => {
            const laneTasks = filteredTasks.filter((t) => t.lane === lane.key);
            return (
              <div
                key={lane.key}
                className="flex flex-col rounded-2xl border border-[#2a2a33] bg-[#161822] p-4"
              >
                <div className="mb-3 flex items-center justify-between border-b border-[#222533] pb-3">
                  <div className="flex items-center gap-2">
                    <span className={`size-2.5 rounded-full ${lane.dot}`} />
                    <span className="text-[14px] font-semibold text-white">{lane.label}</span>
                    <span className="rounded-full border border-[#2a2a33] bg-[#0e1017] px-2 py-0.5 text-[11px] font-medium text-slate-300">
                      {laneTasks.length}
                    </span>
                  </div>
                  {canAssign && lane.key !== "done" && (
                    <button
                      type="button"
                      onClick={() => setAssignOpen(true)}
                      className="rounded-lg border border-[#2a2a33] bg-[#0e1017] p-1.5 text-slate-400 hover:border-indigo-500/50 hover:text-white"
                      aria-label={`Add task to ${lane.label}`}
                    >
                      <Plus className="size-3.5" />
                    </button>
                  )}
                </div>

                <div className="space-y-2.5">
                  {laneTasks.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[#2a2a33] bg-[#0e1017]/50 py-8 text-center text-[12px] text-slate-500">
                      No tasks in {lane.label}
                    </div>
                  ) : (
                    laneTasks.map((t) => {
                      const needsReview =
                        t.workflowStatus === "needs_review" ||
                        t.workflowStatus === "conflict_reapproval_required";
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setSelectedTask(t)}
                          className="block w-full rounded-xl border border-[#2a2a33] bg-[#0e1017] p-3.5 text-left transition-all hover:border-indigo-500/50 hover:bg-[#121520]"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              {t.workflowStatus === "completed" && (
                                <Check className="size-3.5 shrink-0 text-emerald-400" />
                              )}
                              <span className="text-[13px] font-semibold text-white">{t.title}</span>
                            </div>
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
                          <div className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-slate-400">
                            {t.brief}
                          </div>
                          <div className="mt-3 flex items-center justify-between gap-2">
                            <span className="rounded-lg border border-[#2a2a33] bg-[#161822] px-2.5 py-0.5 font-mono text-[11px] text-slate-300">
                              {t.website?.canonicalDomain}
                            </span>
                            <AvatarBadge initials={t.assignee?.initials ?? "OP"} />
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <AssignTaskModal
          open={assignOpen}
          onClose={() => setAssignOpen(false)}
          sites={sites}
          users={users}
          onCreated={load}
        />

        <TaskReviewDrawer
          task={selectedTask}
          onClose={() => setSelectedTask(null)}
          onUpdated={load}
        />
      </div>
    </AppShell>
  );
}
