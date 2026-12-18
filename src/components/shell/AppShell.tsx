"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  Bell,
  Briefcase,
  Building2,
  CheckSquare,
  ChevronRight,
  Globe,
  Home,
  LogOut,
  Menu,
  Search,
  Settings,
  Share2,
  Star,
  X,
} from "lucide-react";
import { AvatarBadge } from "./AvatarBadge";
import { StatusBadge } from "./StatusBadge";

export interface ShellUser {
  id: number;
  name: string;
  email: string;
  initials: string;
  avatarColor?: string;
  jobTitle?: string;
  role: "admin" | "developer" | "content_editor" | "viewer";
  accessGroups: string[];
}

export interface ShellNotification {
  id: number;
  title: string;
  body: string;
  severity: "info" | "warning" | "critical";
  actionUrl: string;
  isRead: boolean;
  createdAt: string | Date;
}

export interface QuickSearchSite {
  id: number;
  name: string;
  canonicalDomain: string;
  platform: string;
  adminUrl?: string;
  client?: { name: string };
  owner?: { name: string } | null;
  hostingAccount?: { displayName: string; provider: string } | null;
  prodEnv?: { repoUrl?: string; declaredBranch?: string; liveCommitSha?: string; liveCommitVerified?: boolean } | null;
}

interface AppShellProps {
  children: React.ReactNode;
  breadcrumbRoot?: string;
  breadcrumbPage: string;
  counts?: {
    totalSites?: number;
    openIncidents?: number;
    tasksAwaitingReview?: number;
  };
  hasDemoData?: boolean;
  lastWorkerTick?: string | Date | null;
  notifications?: ShellNotification[];
  quickSites?: QuickSearchSite[];
}

export function AppShell({
  children,
  breadcrumbRoot = "Operations",
  breadcrumbPage,
  counts,
  hasDemoData = false,
  lastWorkerTick,
  notifications: initialNotifications = [],
  quickSites = [],
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [currentUser, setCurrentUser] = useState<ShellUser | null>(null);
  const [readIds, setReadIds] = useState<Set<number>>(new Set());
  const [allMarkedRead, setAllMarkedRead] = useState(false);
  const [clockText, setClockText] = useState("UTC");

  const notifications = useMemo(
    () =>
      initialNotifications.map((n) =>
        allMarkedRead || readIds.has(n.id) ? { ...n, isRead: true } : n
      ),
    [initialNotifications, allMarkedRead, readIds]
  );

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active) return;
        if (data?.user) {
          setCurrentUser(data.user);
        } else {
          router.replace("/login");
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [router]);

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setClockText(
        now.toLocaleTimeString("en-US", {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }) + " LOC"
      );
    };
    updateClock();
    const t = setInterval(updateClock, 30000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setSearchOpen(false);
        setInboxOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const filteredQuickSites = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return quickSites.slice(0, 7);
    return quickSites
      .filter((s) =>
        [
          s.name,
          s.canonicalDomain,
          s.client?.name ?? "",
          s.owner?.name ?? "",
          s.hostingAccount?.displayName ?? "",
          s.prodEnv?.repoUrl ?? "",
        ]
          .join(" ")
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 8);
  }, [quickSites, searchQuery]);

  async function handleSignOut() {
    await fetch("/api/auth/login", { method: "DELETE" }).catch(() => {});
    router.replace("/login");
    router.refresh();
  }

  async function markAllRead() {
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ markAllRead: true }),
    });
    setAllMarkedRead(true);
    setReadIds(new Set(initialNotifications.map((n) => n.id)));
  }

  const navGroups = [
    {
      label: "DASHBOARD",
      items: [{ href: "/", label: "Overview", icon: Home, count: counts?.totalSites }],
    },
    {
      label: "BRAND INTELLIGENCE",
      items: [
        { href: "/brands", label: "Brand Directory", icon: Building2 },
        { href: "/brands/socials", label: "Social Media Audit", icon: Share2 },
        { href: "/brands/trustpilot", label: "Trustpilot Diffs", icon: Star },
      ],
    },
    {
      label: "WEBSITES & INFRA",
      items: [
        { href: "/inhouse", label: "In-House Infra", icon: Building2 },
        { href: "/websites", label: "Client Websites", icon: Globe },
        { href: "/clients", label: "Client Portfolios", icon: Briefcase },
      ],
    },
    {
      label: "OPERATIONS & SYSTEM",
      items: [
        {
          href: "/monitoring",
          label: "Uptime & Incidents",
          icon: Activity,
          count: counts?.openIncidents,
        },
        { href: "/tasks", label: "Tasks & Content", icon: CheckSquare, count: counts?.tasksAwaitingReview },
        { href: "/settings", label: "Settings", icon: Settings },
      ],
    },
  ];

  const isNavActive = (href: string) => {
    if (href === "/" || href === "/brands") return pathname === href;
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  const SidebarContent = (
    <div className="flex h-full flex-col bg-[#0d111c]">
      {/* Brand header */}
      <div className="flex h-[62px] items-center justify-between px-[14px]">
        <Link href="/" className="flex items-center gap-[10px]">
          <div className="relative flex size-[38px] shrink-0 items-end justify-center gap-[2.5px] rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 pb-[9px] shadow-lg shadow-indigo-500/20">
            <span className="h-[8px] w-[4.5px] rounded-full bg-white/85" />
            <span className="h-[13px] w-[4.5px] rounded-full bg-white/95" />
            <span className="h-[18px] w-[4.5px] rounded-full bg-white" />
          </div>
          <div className="flex flex-col">
            <span className="text-[16px] font-bold leading-[1.2] tracking-[-0.32px] text-white">
              OpsPulse
            </span>
            <span className="text-[11px] leading-[1.3] text-[#7c8299]">
              Web Operations
            </span>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="rounded-lg p-1 text-[#8a8a99] hover:text-white lg:hidden"
          aria-label="Close sidebar"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="bevel-h" />

      {/* Nav Groups */}
      <nav className="flex-1 space-y-[16px] overflow-y-auto py-[14px]" aria-label="Primary Navigation">
        {navGroups.map((group, idx) => (
          <div key={group.label}>
            <div className="px-[18px] py-[6px]">
              <span className="text-[10.5px] font-semibold tracking-[0.6px] text-[#61667a]">
                {group.label}
              </span>
            </div>
            <div className="space-y-[3px] pr-[10px]">
              {group.items.map((item) => {
                const active = isNavActive(item.href);
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileNavOpen(false)}
                    className="flex h-[34px] items-center gap-[7px]"
                  >
                    <span
                      className={`h-[24px] w-[4px] shrink-0 rounded-r-full bg-indigo-500 shadow-[0_0_8px_rgba(99,102,241,0.7)] transition-opacity ${
                        active ? "opacity-100" : "opacity-0"
                      }`}
                    />
                    <span
                      className={`flex h-full flex-1 items-center justify-between rounded-[10px] px-[10px] text-[13.5px] transition-colors ${
                        active
                          ? "nav-row-active font-medium text-white"
                          : "text-[#9ea3b4] hover:bg-[#151a28] hover:text-white"
                      }`}
                    >
                      <span className="flex items-center gap-[8px]">
                        <Icon className={`size-[15px] ${active ? "text-indigo-400" : "text-[#7c8299]"}`} />
                        <span>{item.label}</span>
                      </span>
                      {typeof item.count === "number" && (
                        <span className="rounded-full bg-[#1a1f2e] px-[7px] py-[2px] text-[11px] font-medium leading-none text-[#c8ccd8]">
                          {item.count}
                        </span>
                      )}
                    </span>
                  </Link>
                );
              })}
            </div>
            {idx < navGroups.length - 1 && <div className="bevel-h mt-[16px]" />}
          </div>
        ))}
      </nav>

      {/* Bottom Worker & User Footer */}
      <div className="bevel-h" />
      <div className="p-[14px] text-[11px] text-[#7c8299]">
        <div className="flex items-center justify-between">
          <span>DevOps Module</span>
          <span className="font-mono text-[#9ea3b4]">v1.0</span>
        </div>
        {lastWorkerTick && (
          <div className="mt-1 truncate text-[10px] text-[#61667a]">
            Worker tick: {new Date(lastWorkerTick).toLocaleTimeString()}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#0b0f19] text-[#f3f4f6]">
      {/* Desktop Sidebar */}
      <aside className="hidden w-[240px] shrink-0 border-r border-[#1f2433] lg:block">
        {SidebarContent}
      </aside>

      {/* Mobile Collapsible Sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[250px] border-r border-[#262b3d] bg-[#0d111c]">
            {SidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Breadcrumb Toolbar */}
        <header className="sticky top-0 z-30 flex h-[62px] shrink-0 items-center justify-between gap-2 border-b border-[#1f2433] bg-[#0b0f19]/90 px-[14px] backdrop-blur-md lg:px-[22px]">
          <div className="flex min-w-0 flex-1 items-center gap-[8px]">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="surface-control flex size-[32px] shrink-0 items-center justify-center text-[#dadada] lg:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="size-4" />
            </button>

            <div className="flex min-w-0 items-center gap-[6px] text-[12px] font-medium">
              <Link
                href="/"
                className="hidden items-center gap-[4px] text-[#8a8a8a] hover:text-[#ededed] sm:flex"
              >
                <Home className="size-[13px]" />
                <span>{breadcrumbRoot}</span>
              </Link>
              <ChevronRight className="hidden size-[13px] shrink-0 text-[#5f5f5f] sm:block" />
              <span className="truncate text-[#ededed]">{breadcrumbPage}</span>
            </div>

            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="surface-control ml-2 hidden h-[28px] shrink-0 items-center gap-2 px-2.5 text-[12px] text-[#8a8a8a] hover:text-[#ededed] sm:flex"
            >
              <Search className="size-3.5" />
              <span>Quick find site...</span>
              <kbd className="rounded bg-[#191919] px-1.5 py-0.5 font-mono text-[10px] text-[#6f6f6f]">
                Ctrl K
              </kbd>
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-[8px] sm:gap-[10px]">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="surface-control flex size-[32px] items-center justify-center text-[#dadada] sm:hidden"
              aria-label="Quick find site"
            >
              <Search className="size-4" />
            </button>

            {hasDemoData && (
              <span className="hidden sm:inline-flex">
                <StatusBadge label="Demo Data" tone="violet" />
              </span>
            )}

            {currentUser && (
              <div className="flex items-center gap-2 rounded-xl border border-[#252836] bg-[#141824] px-2.5 py-1">
                <AvatarBadge
                  initials={currentUser.initials}
                  color={currentUser.avatarColor || "violet"}
                />
                <div className="hidden leading-tight sm:block">
                  <div className="text-[12px] font-semibold text-white">{currentUser.name}</div>
                  <div className="text-[10px] font-medium text-indigo-300">
                    {currentUser.jobTitle ||
                      (currentUser.role === "admin" ? "Head of Development" : "Team Member")}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleSignOut}
                  title="Sign out"
                  aria-label="Sign out"
                  className="ml-1 inline-flex items-center gap-1 rounded-lg border border-[#2a2e3f] bg-[#0e1017] px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:border-rose-500/40 hover:text-rose-300"
                >
                  <LogOut className="size-3.5" />
                  <span className="hidden md:inline">Sign out</span>
                </button>
              </div>
            )}

            <span className="hidden font-mono text-[11px] text-[#8a8a8a] md:inline">
              {clockText}
            </span>

            <button
              type="button"
              onClick={() => setInboxOpen((v) => !v)}
              className="surface-control relative flex size-[32px] items-center justify-center text-[#dadada] hover:text-white"
              aria-label="Open notifications inbox"
            >
              <Bell className="size-[16px]" />
              {unreadCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-[15px] min-w-[15px] items-center justify-center rounded-full bg-[#7b5bff] px-1 text-[9px] font-semibold text-white">
                  {unreadCount}
                </span>
              )}
            </button>
          </div>
        </header>

        <div className="hidden border-b border-[#1f2433]" />

        <main className="flex-1 overflow-x-hidden">{children}</main>
      </div>

      {/* Quick Search Modal (Ctrl+K for <30s site lookup) */}
      {searchOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/75 px-4 pt-[10vh] backdrop-blur-sm">
          <div className="w-full max-w-[620px] rounded-2xl border border-[#2a2e3f] bg-[#141824] shadow-2xl">
            <div className="flex items-center gap-2 border-b border-[#252836] px-4 py-3">
              <Search className="size-4 text-[#8a8a99]" />
              <input
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search domain, client/brand, owner, hosting provider, or repo..."
                className="flex-1 bg-transparent text-[13px] text-[#ededed] placeholder-[#6f7285] outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="text-[11px] text-[#8a8a99] hover:text-white"
              >
                ESC
              </button>
            </div>
            <div className="max-h-[360px] divide-y divide-[#222532] overflow-y-auto">
              {filteredQuickSites.length === 0 ? (
                <div className="px-4 py-6 text-center text-[13px] text-[#8a8a99]">
                  No matching websites in your accessible groups.
                </div>
              ) : (
                filteredQuickSites.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setSearchOpen(false);
                      router.push(`/websites/${s.id}`);
                    }}
                    className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition hover:bg-[#1c2132]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-mono text-[13px] font-medium text-white">
                          {s.canonicalDomain}
                        </span>
                        <StatusBadge label={s.platform} />
                      </div>
                      <div className="truncate text-[11px] text-[#8a8a99]">
                        {s.client?.name} · {s.hostingAccount?.displayName ?? "No host linked"} ·{" "}
                        {s.owner?.name ?? "Unassigned"}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-indigo-400">
                      {s.prodEnv?.liveCommitVerified && s.prodEnv.liveCommitSha
                        ? s.prodEnv.liveCommitSha
                        : s.prodEnv?.declaredBranch || "Open"}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Notifications Inbox Drawer */}
      {inboxOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-xs">
          <div className="flex h-full w-full max-w-[380px] flex-col border-l border-[#252836] bg-[#121623] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#252836] px-4 py-3.5">
              <div>
                <h2 className="text-[14px] font-semibold text-white">Alert Inbox</h2>
                <p className="text-[11px] text-[#8a8a99]">
                  Deduplicated incidents & 30/14/7d renewal reminders
                </p>
              </div>
              <div className="flex items-center gap-2">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={markAllRead}
                    className="text-[11px] text-indigo-400 hover:underline"
                  >
                    Mark all read
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setInboxOpen(false)}
                  className="rounded-lg p-1 text-[#8a8a99] hover:text-white"
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 divide-y divide-[#222532] overflow-y-auto">
              {notifications.length === 0 ? (
                <div className="p-6 text-center text-[13px] text-[#8a8a99]">No notifications yet.</div>
              ) : (
                notifications.map((n) => (
                  <Link
                    key={n.id}
                    href={n.actionUrl || "/"}
                    onClick={() => setInboxOpen(false)}
                    className={`block px-4 py-3 transition hover:bg-[#191f30] ${
                      !n.isRead ? "bg-indigo-500/8" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <StatusBadge
                        label={n.severity}
                        tone={
                          n.severity === "critical"
                            ? "crimson"
                            : n.severity === "warning"
                            ? "amber"
                            : "neutral"
                        }
                        uppercase
                      />
                      <span className="text-[10px] text-[#6f6f6f]">
                        {new Date(n.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                    <div className="mt-1.5 text-[13px] font-medium text-[#ededed]">{n.title}</div>
                    <div className="mt-0.5 text-[12px] text-[#8a8a8a]">{n.body}</div>
                  </Link>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
