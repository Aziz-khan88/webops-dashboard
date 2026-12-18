import Link from "next/link";
import { Compass, Home, Globe } from "lucide-react";

export default function NotFoundPage() {
  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0D1322] p-8 text-center shadow-2xl">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-500/30 bg-blue-500/10 text-blue-400">
          <Compass className="h-6 w-6" />
        </div>
        <p className="text-xs font-semibold uppercase tracking-widest text-blue-400 mb-1">
          HTTP 404
        </p>
        <h1 className="text-xl font-semibold text-white mb-2">Page Not Found</h1>
        <p className="text-sm text-slate-400 mb-6">
          The OpsPulse page or resource you requested does not exist or may have been moved.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 px-4 py-2 text-sm font-medium text-white transition"
          >
            <Home className="h-4 w-4" />
            Overview
          </Link>
          <Link
            href="/brands"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 transition"
          >
            <Globe className="h-4 w-4" />
            Brand Intelligence
          </Link>
        </div>
      </div>
    </div>
  );
}
