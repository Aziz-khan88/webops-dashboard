"use client";

import React from "react";

export interface StatusBreakdownData {
  up: number;
  degraded: number;
  down: number;
  pending: number;
  uptimePercent: number;
  monitoredCount: number;
}

export interface LatencyBucketsData {
  fast: number;
  good: number;
  moderate: number;
  slow: number;
  avgTtfbMs: number;
  avgPerfScore: number;
}

export interface ErrorBreakdownData {
  dns_error: number;
  ssl_issue: number;
  http_error: number;
  timeout: number;
  access_flag: number;
}

export type StatusFilterKey = "all" | "up" | "down" | "degraded";
export type ErrorFilterKey =
  | "all"
  | "dns_error"
  | "ssl_issue"
  | "http_error"
  | "timeout"
  | "access_flag";

export function FleetHealthDonut({
  data,
  activeFilter = "all",
  onSelectFilter,
}: {
  data: StatusBreakdownData;
  activeFilter?: StatusFilterKey;
  onSelectFilter?: (filter: StatusFilterKey) => void;
}) {
  const total = Math.max(1, data.up + data.degraded + data.down + data.pending);
  const radius = 52;
  const circumference = 2 * Math.PI * radius;

  const segments: Array<{
    key: StatusFilterKey;
    label: string;
    count: number;
    color: string;
    dotClass: string;
  }> = [
    { key: "up", label: "Online (Up)", count: data.up, color: "#3fb37f", dotClass: "bg-[#3fb37f]" },
    {
      key: "degraded",
      label: "Warning / SSL",
      count: data.degraded,
      color: "#e3b341",
      dotClass: "bg-[#e3b341]",
    },
    { key: "down", label: "Down / Error", count: data.down, color: "#f07178", dotClass: "bg-[#f07178]" },
    {
      key: "all",
      label: "Pending",
      count: data.pending,
      color: "#4a4a4a",
      dotClass: "bg-[#5a5a5a]",
    },
  ];

  const visibleSegments = segments.filter((s) => s.count > 0);
  const arcSpecs = visibleSegments.reduce<
    Array<{
      key: StatusFilterKey;
      color: string;
      dashArray: string;
      dashOffset: number;
      nextOffset: number;
    }>
  >((acc, seg) => {
    const prevOffset = acc.length > 0 ? acc[acc.length - 1].nextOffset : 0;
    const len = (seg.count / total) * circumference;
    const gap = visibleSegments.length > 1 ? Math.min(3, len * 0.25) : 0;
    const strokeLen = Math.max(0, len - gap);
    acc.push({
      key: seg.key,
      color: seg.color,
      dashArray: `${strokeLen} ${circumference - strokeLen}`,
      dashOffset: -prevOffset,
      nextOffset: prevOffset + len,
    });
    return acc;
  }, []);

  return (
    <div className="flex flex-col justify-between rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold text-[#ededed]">Fleet Status Overview</h3>
          <p className="text-[11px] text-[#8a8a99]">
            {data.monitoredCount} websites actively monitored
          </p>
        </div>
        {activeFilter !== "all" && onSelectFilter && (
          <button
            type="button"
            onClick={() => onSelectFilter("all")}
            className="text-[11px] text-indigo-400 hover:underline"
          >
            Reset
          </button>
        )}
      </div>

      <div className="flex items-center gap-4">
        <div className="relative h-[132px] w-[132px] shrink-0">
          <svg viewBox="0 0 132 132" className="h-full w-full -rotate-90">
            <circle
              cx="66"
              cy="66"
              r={radius}
              fill="none"
              stroke="#242736"
              strokeWidth="12"
            />
            {arcSpecs.map((arc, idx) => (
              <circle
                key={`${arc.key}-${idx}`}
                cx="66"
                cy="66"
                r={radius}
                fill="none"
                stroke={arc.color}
                strokeWidth={activeFilter === arc.key ? "14" : "12"}
                strokeLinecap="round"
                strokeDasharray={arc.dashArray}
                strokeDashoffset={arc.dashOffset}
                className={onSelectFilter ? "cursor-pointer transition-all" : ""}
                onClick={() =>
                  onSelectFilter?.(activeFilter === arc.key ? "all" : arc.key)
                }
              />
            ))}
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="text-[22px] font-semibold leading-none text-[#ededed]">
              {data.uptimePercent}%
            </span>
            <span className="mt-1 text-[10px] uppercase tracking-wider text-[#8a8a8a]">
              Online rate
            </span>
          </div>
        </div>

        <div className="min-w-0 flex-1 space-y-1.5 text-[12px]">
          {segments
            .filter((s) => s.label !== "Pending" || s.count > 0)
            .map((seg) => {
              const pct = Math.round((seg.count / total) * 100);
              const isSelected = activeFilter === seg.key && seg.label !== "Pending";
              return (
                <button
                  key={seg.label}
                  type="button"
                  disabled={!onSelectFilter || seg.label === "Pending"}
                  onClick={() =>
                    onSelectFilter?.(activeFilter === seg.key ? "all" : seg.key)
                  }
                  className={`flex w-full items-center justify-between rounded-[5px] px-2 py-1 text-left transition-colors ${
                    isSelected
                      ? "border border-[#7b5bff]/60 bg-[#252136]"
                      : "hover:bg-[#232323]"
                  }`}
                >
                  <span className="flex items-center gap-2 truncate text-[#dadada]">
                    <span className={`size-2 shrink-0 rounded-full ${seg.dotClass}`} />
                    <span className="truncate">{seg.label}</span>
                  </span>
                  <span className="ml-2 shrink-0 font-mono text-[11px] text-[#a0a0a0]">
                    {seg.count} ({pct}%)
                  </span>
                </button>
              );
            })}
        </div>
      </div>
    </div>
  );
}

export function LatencyDistributionChart({ data }: { data: LatencyBucketsData }) {
  const buckets = [
    { label: "<250ms", sub: "Fast", count: data.fast, color: "#3fb37f" },
    { label: "250-600ms", sub: "Good", count: data.good, color: "#7b5bff" },
    { label: "0.6-1.2s", sub: "Moderate", count: data.moderate, color: "#e3b341" },
    { label: ">1.2s", sub: "Slow", count: data.slow, color: "#f07178" },
  ];
  const maxCount = Math.max(1, ...buckets.map((b) => b.count));

  return (
    <div className="flex flex-col justify-between rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
      <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold text-[#ededed]">Performance &amp; Server Speed</h3>
          <p className="text-[11px] text-[#8a8a99]">Live pure-TTFB distribution across online sites</p>
        </div>
        <div className="flex items-center gap-1.5 text-[11px]">
          <span className="rounded-lg border border-[#252836] bg-[#0e1017] px-2 py-0.5 font-mono text-[#dadada]">
            Avg {data.avgTtfbMs}ms
          </span>
          <span className="rounded-lg border border-indigo-500/25 bg-indigo-500/10 px-2 py-0.5 font-mono text-indigo-300">
            {data.avgPerfScore}% avg
          </span>
        </div>
      </div>

      <svg viewBox="0 0 280 120" className="mt-1 h-[126px] w-full">
        {/* Horizontal dashed reference guides */}
        {[24, 56, 88].map((y) => (
          <line
            key={y}
            x1="8"
            x2="272"
            y1={y}
            y2={y}
            stroke="#2a2a2a"
            strokeDasharray="3 3"
          />
        ))}
        {buckets.map((b, idx) => {
          const slotW = 66;
          const x = 14 + idx * slotW;
          const maxBarH = 68;
          const barH = b.count > 0 ? Math.max(8, Math.round((b.count / maxCount) * maxBarH)) : 3;
          const y = 92 - barH;
          return (
            <g key={b.label}>
              <text
                x={x + 22}
                y={Math.max(14, y - 5)}
                textAnchor="middle"
                fill="#dadada"
                fontSize="11"
                fontWeight="600"
              >
                {b.count}
              </text>
              <rect
                x={x + 6}
                y={y}
                width="32"
                height={barH}
                rx="4"
                fill={b.color}
                opacity={b.count > 0 ? 0.92 : 0.25}
              />
              <text x={x + 22} y="106" textAnchor="middle" fill="#a0a0a0" fontSize="9.5">
                {b.label}
              </text>
              <text x={x + 22} y="117" textAnchor="middle" fill="#6f6f6f" fontSize="8.5">
                {b.sub}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function ErrorCategoriesChart({
  data,
  activeErrorFilter = "all",
  onSelectErrorFilter,
}: {
  data: ErrorBreakdownData;
  activeErrorFilter?: ErrorFilterKey;
  onSelectErrorFilter?: (filter: ErrorFilterKey) => void;
}) {
  const rows: Array<{
    key: Exclude<ErrorFilterKey, "all">;
    label: string;
    count: number;
    colorClass: string;
  }> = [
    {
      key: "dns_error",
      label: "DNS Not Resolved",
      count: data.dns_error,
      colorClass: "bg-[#f07178]",
    },
    {
      key: "ssl_issue",
      label: "SSL Invalid / Expired / ≤30d",
      count: data.ssl_issue,
      colorClass: "bg-[#e3b341]",
    },
    {
      key: "http_error",
      label: "HTTP / Parked / App Errors",
      count: data.http_error,
      colorClass: "bg-[#e5559b]",
    },
    {
      key: "timeout",
      label: "Connection Timeouts",
      count: data.timeout,
      colorClass: "bg-[#9c84ff]",
    },
    {
      key: "access_flag",
      label: "Support / Access Flags",
      count: data.access_flag,
      colorClass: "bg-[#63b3ed]",
    },
  ];
  const maxVal = Math.max(1, ...rows.map((r) => r.count));

  return (
    <div className="flex flex-col justify-between rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold text-[#ededed]">Issues &amp; Error Breakdown</h3>
          <p className="text-[11px] text-[#8a8a99]">Click any category to filter failing websites</p>
        </div>
        {activeErrorFilter !== "all" && onSelectErrorFilter && (
          <button
            type="button"
            onClick={() => onSelectErrorFilter("all")}
            className="text-[11px] text-indigo-400 hover:underline"
          >
            Clear
          </button>
        )}
      </div>

      <div className="space-y-2 text-[11px]">
        {rows.map((r) => {
          const widthPct = r.count > 0 ? Math.max(6, Math.round((r.count / maxVal) * 100)) : 0;
          const selected = activeErrorFilter === r.key;
          return (
            <button
              key={r.key}
              type="button"
              disabled={!onSelectErrorFilter}
              onClick={() =>
                onSelectErrorFilter?.(activeErrorFilter === r.key ? "all" : r.key)
              }
              className={`block w-full rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                selected ? "border border-indigo-500/60 bg-indigo-500/10" : "hover:bg-[#1e2230]"
              }`}
            >
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[#dadada]">{r.label}</span>
                <span className="font-mono text-[#9ea3b4]">{r.count}</span>
              </div>
              <div className="h-[6px] w-full overflow-hidden rounded-full bg-[#0e1017]">
                <div
                  className={`h-full rounded-full ${r.colorClass}`}
                  style={{ width: `${widthPct}%` }}
                />
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function CheckLatencySparkline({
  checks,
}: {
  checks: Array<{
    checkedAt: string;
    outcome: string;
    responseTimeMs: number | null;
    statusCode: number | null;
    label?: string;
  }>;
}) {
  if (checks.length === 0) {
    return (
      <div className="flex h-[72px] items-center justify-center rounded border border-[#262626] bg-[#161616] text-[11px] text-[#7c7c7c]">
        No probe history recorded yet.
      </div>
    );
  }

  const ordered = [...checks].slice(0, 32).reverse();
  const maxMs = Math.max(
    400,
    ...ordered.map((c) => (c.outcome === "up" ? c.responseTimeMs ?? 200 : 0))
  );

  return (
    <svg viewBox="0 0 320 72" className="h-[72px] w-full rounded border border-[#262626] bg-[#161616] px-1">
      {ordered.map((c, idx) => {
        const step = 312 / Math.max(1, ordered.length);
        const barW = Math.max(3, Math.min(10, step - 2));
        const x = 4 + idx * step;
        const isUp = c.outcome === "up";
        const barH = isUp
          ? Math.max(10, Math.round(((c.responseTimeMs ?? 150) / maxMs) * 52))
          : 56;
        const y = 62 - barH;
        const color = !isUp
          ? "#f07178"
          : (c.responseTimeMs ?? 0) <= 500
          ? "#3fb37f"
          : (c.responseTimeMs ?? 0) <= 1200
          ? "#7b5bff"
          : "#e3b341";
        return (
          <g key={`${c.checkedAt}-${idx}`}>
            <rect x={x} y={y} width={barW} height={barH} rx="1.5" fill={color} opacity="0.9">
              <title>
                {`${c.label ? `${c.label} · ` : ""}${c.outcome.toUpperCase()}${
                  c.statusCode ? ` HTTP ${c.statusCode}` : ""
                }${c.responseTimeMs ? ` · ${c.responseTimeMs}ms` : ""} · ${new Date(
                  c.checkedAt
                ).toLocaleString()}`}
              </title>
            </rect>
          </g>
        );
      })}
    </svg>
  );
}

export function PerformanceGaugeCard({
  healthStatus,
  performanceScore,
  ttfbMs,
  lcpMs,
  clsScore,
  measurementSource,
}: {
  healthStatus: string;
  performanceScore: number | null;
  ttfbMs: number | null;
  lcpMs: number | null;
  clsScore: string | null;
  measurementSource?: string;
}) {
  const isHealthy = healthStatus === "healthy";
  const score = isHealthy ? performanceScore ?? 0 : 0;
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (Math.max(0, Math.min(100, score)) / 100) * circumference;

  const badge = !isHealthy
    ? {
        label: healthStatus === "degraded" ? "Warn / Edge" : "Offline",
        cls:
          healthStatus === "degraded"
            ? "bg-amber-500/10 text-amber-300 border-amber-500/25"
            : "bg-rose-500/10 text-rose-400 border-rose-500/25",
        stroke: healthStatus === "degraded" ? "#F59E0B" : "#F43F5E",
      }
    : score >= 80
    ? {
        label: "Optimal",
        cls: "bg-emerald-500/10 text-emerald-400 border-emerald-500/25",
        stroke: "#34D399",
      }
    : score >= 50
    ? {
        label: "Needs Tuning",
        cls: "bg-amber-500/10 text-amber-300 border-amber-500/25",
        stroke: "#F59E0B",
      }
    : {
        label: "Slow Origin",
        cls: "bg-rose-500/10 text-rose-400 border-rose-500/25",
        stroke: "#F43F5E",
      };

  const ttfbText = isHealthy && ttfbMs != null ? `${ttfbMs}ms` : "—";
  const lcpText = isHealthy && lcpMs != null ? `${(lcpMs / 1000).toFixed(1)}s` : "—";
  const clsText = isHealthy && clsScore ? clsScore : "—";

  const footerNote = !isHealthy
    ? "Live origin unreachable / error"
    : ttfbMs != null && ttfbMs <= 400
    ? "Fast origin response verified"
    : "Cache optimization recommended";

  return (
    <div className="flex flex-col justify-between rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#ededed]">Performance &amp; Web Vitals</h3>
          <p className="text-xs text-[#8a8a99]">
            {measurementSource === "lighthouse_psi"
              ? "PageSpeed Insights Telemetry"
              : "Pure-TTFB & Edge Telemetry"}
          </p>
        </div>
        <span className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${badge.cls}`}>
          {badge.label}
        </span>
      </div>

      <div className="my-3 flex items-center gap-5">
        <div className="relative h-28 w-28 shrink-0">
          <svg viewBox="0 0 112 112" className="h-full w-full -rotate-90">
            <circle
              cx="56"
              cy="56"
              r={radius}
              fill="transparent"
              stroke="#242736"
              strokeWidth="10"
            />
            <circle
              cx="56"
              cy="56"
              r={radius}
              fill="transparent"
              stroke={badge.stroke}
              strokeWidth="10"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
            />
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-2xl font-bold text-white">
              {isHealthy && performanceScore != null ? `${score}%` : "—"}
            </span>
            <span className="text-[10px] uppercase tracking-wider text-[#8a8a99]">Score</span>
          </div>
        </div>

        <div className="flex-1 space-y-2">
          <div className="flex items-center justify-between rounded-xl border border-[#252836] bg-[#0e1017] px-3 py-2">
            <span className="text-xs text-[#8a8a99]">Pure TTFB</span>
            <span
              className={`font-mono text-xs font-semibold ${
                !isHealthy
                  ? "text-[#8a8a99]"
                  : (ttfbMs ?? 0) <= 400
                  ? "text-emerald-400"
                  : (ttfbMs ?? 0) <= 900
                  ? "text-amber-300"
                  : "text-rose-400"
              }`}
            >
              {ttfbText}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-[#252836] bg-[#0e1017] px-3 py-2">
            <span className="text-xs text-[#8a8a99]">LCP (Est.)</span>
            <span className="font-mono text-xs font-semibold text-emerald-400">{lcpText}</span>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-[#252836] bg-[#0e1017] px-3 py-2">
            <span className="text-xs text-[#8a8a99]">CLS Shift</span>
            <span className="font-mono text-xs font-semibold text-emerald-400">{clsText}</span>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-[#252836] pt-2.5 text-[11px] text-[#8a8a99]">
        <span>Target TTFB: &lt; 400ms</span>
        <span className="font-medium text-[#b6a4ff]">{footerNote}</span>
      </div>
    </div>
  );
}

export function LatencyTrendCard({
  checks,
  openIncidentsCount,
}: {
  checks: Array<{
    checkedAt: string;
    responseTimeMs: number | null;
    outcome: string;
    statusCode: number | null;
  }>;
  openIncidentsCount: number;
}) {
  const ordered = [...checks].slice(0, 14).reverse();
  const upCount = checks.filter((c) => c.outcome === "up").length;
  const uptimeText = checks.length > 0 ? `${((upCount / checks.length) * 100).toFixed(2)}%` : "—";

  const maxMs = Math.max(
    400,
    ...ordered.map((c) => (c.responseTimeMs && c.responseTimeMs > 0 ? c.responseTimeMs : 0))
  );

  // Build normalized SVG coordinates in 300x100 box
  const chartPoints =
    ordered.length === 0
      ? []
      : ordered.length === 1
      ? [
          {
            x: 10,
            y:
              ordered[0].responseTimeMs && ordered[0].responseTimeMs > 0
                ? Math.max(12, Math.min(86, 86 - Math.round((ordered[0].responseTimeMs / maxMs) * 70)))
                : 86,
            c: ordered[0],
          },
          {
            x: 290,
            y:
              ordered[0].responseTimeMs && ordered[0].responseTimeMs > 0
                ? Math.max(12, Math.min(86, 86 - Math.round((ordered[0].responseTimeMs / maxMs) * 70)))
                : 86,
            c: ordered[0],
          },
        ]
      : ordered.map((c, idx) => {
          const x = 10 + Math.round((idx / (ordered.length - 1)) * 280);
          const ms = c.responseTimeMs && c.responseTimeMs > 0 ? c.responseTimeMs : 0;
          const y = ms > 0 ? Math.max(12, Math.min(86, 86 - Math.round((ms / maxMs) * 70))) : 86;
          return { x, y, c };
        });

  const linePath =
    chartPoints.length > 0
      ? chartPoints.map((pt, i) => `${i === 0 ? "M" : "L"} ${pt.x} ${pt.y}`).join(" ")
      : "";
  const areaPath =
    chartPoints.length > 0
      ? `${linePath} L ${chartPoints[chartPoints.length - 1].x} 92 L ${chartPoints[0].x} 92 Z`
      : "";

  return (
    <div className="flex flex-col justify-between rounded-2xl border border-[#2a2a33] bg-[#161822] p-5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#ededed]">Response Time &amp; Uptime</h3>
          <p className="text-xs text-[#8a8a99]">Recent live probe latency (ms)</p>
        </div>
        <div className="text-right">
          <span
            className={`text-sm font-bold ${
              checks.length === 0
                ? "text-[#8a8a99]"
                : upCount === checks.length
                ? "text-emerald-400"
                : upCount > 0
                ? "text-amber-300"
                : "text-rose-400"
            }`}
          >
            {uptimeText}
          </span>
          <span className="block text-[10px] uppercase tracking-wider text-[#6f7285]">Uptime</span>
        </div>
      </div>

      <div className="my-2 h-[116px] w-full">
        {chartPoints.length === 0 ? (
          <div className="flex h-full items-center justify-center rounded-xl border border-[#252836] bg-[#0e1017] text-xs text-[#7c7c8c]">
            No probe history recorded yet
          </div>
        ) : (
          <svg viewBox="0 0 300 100" className="h-full w-full overflow-visible">
            <defs>
              <linearGradient id="latencyAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#818CF8" stopOpacity="0.38" />
                <stop offset="100%" stopColor="#818CF8" stopOpacity="0.0" />
              </linearGradient>
            </defs>
            {[20, 50, 80].map((y) => (
              <line
                key={y}
                x1="8"
                x2="292"
                y1={y}
                y2={y}
                stroke="#252836"
                strokeDasharray="3 3"
              />
            ))}
            <path d={areaPath} fill="url(#latencyAreaGrad)" />
            <path
              d={linePath}
              fill="none"
              stroke="#818CF8"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {chartPoints.map((pt, idx) => (
              <circle
                key={`${pt.c.checkedAt}-${idx}`}
                cx={pt.x}
                cy={pt.y}
                r="3.2"
                fill={pt.c.outcome === "up" ? "#818CF8" : "#F43F5E"}
                stroke="#161822"
                strokeWidth="1.2"
              >
                <title>
                  {`${pt.c.outcome.toUpperCase()}${
                    pt.c.statusCode ? ` · HTTP ${pt.c.statusCode}` : ""
                  }${pt.c.responseTimeMs ? ` · ${pt.c.responseTimeMs}ms` : ""} · ${new Date(
                    pt.c.checkedAt
                  ).toLocaleString()}`}
                </title>
              </circle>
            ))}
          </svg>
        )}
      </div>

      <div className="border-t border-[#252836] pt-2.5">
        <div className="mb-1.5 flex items-center justify-between text-[11px] text-[#8a8a99]">
          <span>Recent Availability Pulse</span>
          <span className={openIncidentsCount > 0 ? "text-rose-400" : "text-emerald-400"}>
            {openIncidentsCount > 0 ? `${openIncidentsCount} Open Incident` : "0 Open Incidents"}
          </span>
        </div>
        <div className="grid grid-cols-[repeat(14,minmax(0,1fr))] gap-1">
          {Array.from({ length: 14 }).map((_, i) => {
            const chk = ordered[ordered.length - 14 + i];
            const barClass = !chk
              ? "bg-[#242736]"
              : chk.outcome === "up"
              ? "bg-emerald-500"
              : chk.outcome === "http_error" && chk.statusCode === 403
              ? "bg-amber-400"
              : "bg-rose-500";
            return (
              <div
                key={i}
                className={`h-2 rounded-sm ${barClass}`}
                title={
                  chk
                    ? `${chk.outcome.toUpperCase()} (${chk.responseTimeMs ?? 0}ms) · ${new Date(
                        chk.checkedAt
                      ).toLocaleString()}`
                    : "No data"
                }
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
