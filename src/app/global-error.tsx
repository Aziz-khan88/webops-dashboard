"use client";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#070B14] text-slate-100 flex items-center justify-center p-6 font-sans">
        <div className="w-full max-w-md rounded-2xl border border-rose-500/30 bg-[#0D1322] p-8 shadow-2xl">
          <h1 className="text-lg font-semibold text-white mb-2">Application Recovery</h1>
          <p className="text-sm text-slate-300 mb-4">
            A critical rendering error occurred. Click below to reload OpsPulse cleanly.
          </p>
          {error?.digest && (
            <p className="text-xs font-mono text-slate-400 mb-5">Error ID: {error.digest}</p>
          )}
          <button
            type="button"
            onClick={() => reset()}
            className="rounded-xl bg-blue-600 hover:bg-blue-500 px-4 py-2 text-sm font-medium text-white"
          >
            Reload Dashboard
          </button>
        </div>
      </body>
    </html>
  );
}
