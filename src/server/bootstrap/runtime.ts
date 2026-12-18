import { closeDb } from "@/server/db";
import { runMigrations } from "@/server/db/migrate";
import { seedDemoData } from "@/server/db/seed";
import { syncCoreTeamMembers } from "@/server/db/teamSync";
import { runSchedulerTick } from "@/server/jobs/queue";
import { createLogger } from "@/server/logging/logger";

const log = createLogger("startup");

export async function startNodeRuntime(): Promise<void> {
  if (process.env.EMBEDDED_WORKER === "false") return;

  const g = globalThis as typeof globalThis & {
    __opsPulseWorkerStarted?: boolean;
    __opsPulseTickRunning?: boolean;
  };
  if (g.__opsPulseWorkerStarted) return;
  g.__opsPulseWorkerStarted = true;

  try {
    await runMigrations();
    await seedDemoData();
    await syncCoreTeamMembers();
    log.info("Startup database migrations, seed, and team sync completed");
  } catch (err) {
    log.error({ err }, "Startup database init failed");
  }

  const safeTick = async () => {
    if (g.__opsPulseTickRunning) return;
    g.__opsPulseTickRunning = true;
    try {
      await runSchedulerTick();
    } catch (err) {
      log.error({ err }, "Embedded worker tick error");
    } finally {
      g.__opsPulseTickRunning = false;
    }
  };

  setTimeout(() => void safeTick(), 3000);
  const interval = setInterval(() => void safeTick(), 15000);

  if (typeof interval.unref === "function") {
    interval.unref();
  }

  const handleShutdown = (signal: string) => {
    clearInterval(interval);
    log.info({ signal }, "Shutting down OpsPulse server and draining database connections");
    void closeDb().finally(() => process.exit(0));
  };
  process.once("SIGTERM", () => handleShutdown("SIGTERM"));
  process.once("SIGINT", () => handleShutdown("SIGINT"));
}
