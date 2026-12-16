export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.EMBEDDED_WORKER === "false") return;

  const g = globalThis as typeof globalThis & {
    __opsPulseWorkerStarted?: boolean;
    __opsPulseTickRunning?: boolean;
  };
  if (g.__opsPulseWorkerStarted) return;
  g.__opsPulseWorkerStarted = true;

  const { runMigrations } = await import("@/server/db/migrate");
  const { seedDemoData } = await import("@/server/db/seed");
  const { syncCoreTeamMembers } = await import("@/server/db/teamSync");
  const { runSchedulerTick } = await import("@/server/jobs/queue");

  try {
    await runMigrations();
    await seedDemoData();
    await syncCoreTeamMembers();
  } catch (err) {
    console.error("[OpsPulse] Startup DB init failed:", err);
  }

  const safeTick = async () => {
    if (g.__opsPulseTickRunning) return;
    g.__opsPulseTickRunning = true;
    try {
      await runSchedulerTick();
    } catch (err) {
      console.error("[OpsPulse] Embedded worker tick error:", err);
    } finally {
      g.__opsPulseTickRunning = false;
    }
  };

  setTimeout(() => void safeTick(), 3000);
  const interval = setInterval(() => void safeTick(), 15000);

  if (typeof interval.unref === "function") {
    interval.unref();
  }
}
