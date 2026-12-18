export default function RootLoading() {
  return (
    <div className="min-h-screen bg-[#070B14] text-slate-200 flex items-center justify-center p-6">
      <div className="flex flex-col items-center gap-3">
        <div className="h-9 w-9 animate-spin rounded-full border-2 border-blue-500/30 border-t-blue-500" />
        <p className="text-xs font-medium tracking-wide text-slate-400">
          Loading OpsPulse workspace...
        </p>
      </div>
    </div>
  );
}
