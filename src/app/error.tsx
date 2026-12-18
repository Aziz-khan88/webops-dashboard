"use client";

import Link from "next/link";
import { AlertTriangle, RotateCcw, Home } from "lucide-react";

export default function AppErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex items-center justify-center p-6">
      <div className="w-full max-w-lg rounded-2xl border border-rose-500/30 bg-[#0D1322] p-8 shadow-2xl">
        <div className="flex items-center gap-3 text-rose-400 mb-4">
          <div className="rounded-xl bg-rose-500/15 p-2.5 border border-rose-500/30">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-rose-300/90">
              OpsPulse Runtime Guard
            </p>
            <h1 className="text-lg font-semibold text-white">Something went wrong</h1>
          </div>
        </div>
        <p className="text-sm text-slate-300 leading-relaxed mb-4">
          An unexpected error occurred while rendering this view. Your data and background jobs
          remain unaffected.
        </p>
        {error?.message && (
          <div className="mb-6 rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 font-mono text-xs text-rose-300 break-words">
            {error.message}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 px-4 py-2 text-sm font-medium text-white transition"
          >
            <RotateCcw className="h-4 w-4" />
            Try again
          </button>
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 transition"
          >
            <Home className="h-4 w-4" />
            Back to Overview
          </Link>
        </div>
      </div>
    </div>
  );
}
