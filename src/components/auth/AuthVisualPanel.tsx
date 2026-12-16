"use client";

import React from "react";
import { Activity, ShieldCheck, TimerReset, Users } from "lucide-react";

interface AuthVisualPanelProps {
  variant: "login" | "signup";
}

export function AuthVisualPanel({ variant }: AuthVisualPanelProps) {
  const isLogin = variant === "login";

  return (
    <div className="relative hidden flex-col justify-between overflow-hidden border-l border-[#1a1d2b] bg-[#0e1019] p-10 lg:flex xl:p-14">
      {/* Subtle Grid & Ambient Violet Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-25"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(124,92,255,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(124,92,255,0.08) 1px, transparent 1px)",
          backgroundSize: "56px 56px",
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 top-12 h-80 w-80 rounded-full bg-[#7c5cff]/12 blur-3xl"
      />

      {/* Editorial Heading */}
      <div className="relative z-10 max-w-xl">
        <div className="text-[12px] font-medium tracking-wide text-[#8b72ff]">
          {isLogin ? "Performance overview" : "Live fleet telemetry"}
        </div>
        <h2 className="mt-2 text-[32px] font-semibold leading-[1.15] tracking-tight text-white xl:text-[36px]">
          {isLogin
            ? "581 properties watched every 15 seconds."
            : "See which site needs you before clients notice."}
        </h2>
        <p className="mt-3 text-[13px] leading-relaxed text-slate-400">
          {isLogin
            ? "Live uptime probes, UP → DOWN alerts with root-cause reasons, SSL renewal tracking, and team operations in one dark workspace."
            : "Monitors WordPress, Shopify, and custom deployments continuously while keeping vault credentials and client lifecycles cleanly separated."}
        </p>
      </div>

      {/* Floating Telemetry Chart & Glass Stat Cards */}
      <div className="relative z-10 mt-8 flex-1">
        <div className="relative h-full min-h-[380px] w-full rounded-2xl border border-[#1f2334] bg-[#0b0e17]/80 p-5 backdrop-blur-sm">
          {/* Top-Left Card */}
          <div className="absolute left-7 top-7 z-20 w-[195px] rounded-xl border border-[#262b3f] bg-[#131724]/95 p-3.5 shadow-2xl">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>{isLogin ? "Active portfolio" : "Monitored checks"}</span>
              <span className="rounded-md bg-[#1d2236] p-1 text-indigo-300">
                <Activity className="size-3.5" />
              </span>
            </div>
            <div className="mt-1.5 text-2xl font-bold tracking-tight text-white">
              {isLogin ? "581" : "15s"}
            </div>
            <div className="mt-1 text-[11px] font-medium text-emerald-400">
              {isLogin ? "+Auto-Check · Real TTFB" : "Zero-overlap live probes"}
            </div>
          </div>

          {/* Top-Right Card */}
          <div className="absolute right-7 top-10 z-20 w-[195px] rounded-xl border border-[#262b3f] bg-[#131724]/95 p-3.5 shadow-2xl">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>{isLogin ? "Alert precision" : "Core team"}</span>
              <span className="rounded-md bg-[#1d2236] p-1 text-emerald-400">
                {isLogin ? <ShieldCheck className="size-3.5" /> : <Users className="size-3.5" />}
              </span>
            </div>
            <div className="mt-1.5 text-2xl font-bold tracking-tight text-white">
              {isLogin ? "99.5%" : "4 Members"}
            </div>
            <div className="mt-1 text-[11px] font-medium text-emerald-400">
              {isLogin ? "UP → DOWN instant alerts" : "Head of Dev + Prod + Team"}
            </div>
          </div>

          {/* Mid-Left Card */}
          <div className="absolute bottom-24 left-10 z-20 w-[190px] rounded-xl border border-[#262b3f] bg-[#131724]/95 p-3.5 shadow-2xl">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>{isLogin ? "Vault secrets" : "Renewals due"}</span>
              <span className="rounded-md bg-[#1d2236] p-1 text-amber-300">
                <TimerReset className="size-3.5" />
              </span>
            </div>
            <div className="mt-1.5 text-2xl font-bold tracking-tight text-white">
              {isLogin ? "0 stored" : "30/14/7d"}
            </div>
            <div className="mt-1 text-[11px] font-medium text-indigo-300">
              {isLogin ? "Opaque references only" : "SSL & domain tracking"}
            </div>
          </div>

          {/* Floating Tooltip Card (Bottom Right) */}
          <div className="absolute bottom-8 right-7 z-20 w-[195px] rounded-xl border border-[#2a2f45] bg-[#141826]/95 p-3 text-[11px] shadow-2xl">
            <div className="flex items-center justify-between text-slate-400">
              <span>Live Telemetry</span>
              <span className="font-mono text-[10px] text-emerald-400">Active</span>
            </div>
            <div className="mt-2 space-y-1">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-slate-300">
                  <span className="size-1.5 rounded-full bg-rose-400" />
                  UP → DOWN
                </span>
                <span className="font-mono font-semibold text-white">Reason logged</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-slate-300">
                  <span className="size-1.5 rounded-full bg-[#7c5cff]" />
                  Avg Probe
                </span>
                <span className="font-mono font-semibold text-white">~340ms</span>
              </div>
              <div className="mt-1 flex items-center justify-between border-t border-[#23283b] pt-1">
                <span className="text-slate-400">Auth Mode</span>
                <span className="font-mono font-semibold text-emerald-400">Session Verified</span>
              </div>
            </div>
          </div>

          {/* Crisp SVG Telemetry Curve */}
          <svg
            viewBox="0 0 680 340"
            className="h-full w-full"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="authAreaFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#7c5cff" stopOpacity="0.34" />
                <stop offset="100%" stopColor="#7c5cff" stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {/* Horizontal Grid */}
            {[80, 145, 210, 275].map((y) => (
              <line
                key={y}
                x1="28"
                y1={y}
                x2="660"
                y2={y}
                stroke="#1d2133"
                strokeDasharray="3 4"
                strokeWidth="1"
              />
            ))}

            {/* Amber SLA Target Dashed Line */}
            <line
              x1="28"
              y1="138"
              x2="660"
              y2="138"
              stroke="#eab308"
              strokeOpacity="0.55"
              strokeDasharray="4 4"
              strokeWidth="1.2"
            />
            <rect x="34" y="126" width="96" height="20" rx="5" fill="#2b2412" />
            <text x="42" y="139" fill="#facc15" fontSize="10" fontFamily="monospace">
              SLA Target 99.5%
            </text>

            {/* Area & Solid Curve up to Today Marker */}
            <path
              d="M 28 295 L 95 278 L 165 270 L 235 248 L 305 242 L 375 212 L 455 182 L 505 162 L 505 312 L 28 312 Z"
              fill="url(#authAreaFill)"
            />
            <path
              d="M 28 295 L 95 278 L 165 270 L 235 248 L 305 242 L 375 212 L 455 182 L 505 162"
              fill="none"
              stroke="#7c5cff"
              strokeWidth="2.5"
            />

            {/* Projection Dashed Lines */}
            <path
              d="M 505 162 L 575 135 L 650 108"
              fill="none"
              stroke="#f472b6"
              strokeDasharray="4 4"
              strokeWidth="2"
            />
            <path
              d="M 505 162 L 575 148 L 650 130"
              fill="none"
              stroke="#7c5cff"
              strokeDasharray="4 4"
              strokeWidth="2"
            />

            {/* Vertical Live Line + Badge */}
            <line x1="505" y1="36" x2="505" y2="312" stroke="#7c5cff" strokeOpacity="0.55" strokeWidth="1.2" />
            <rect x="467" y="20" width="76" height="20" rx="6" fill="#4f46e5" />
            <text x="477" y="34" fill="#ffffff" fontSize="10" fontWeight="600">
              Live · Auto
            </text>
            <circle cx="505" cy="162" r="6" fill="#7c5cff" fillOpacity="0.3" />
            <circle cx="505" cy="162" r="3.5" fill="#ffffff" />
          </svg>
        </div>
      </div>
    </div>
  );
}
