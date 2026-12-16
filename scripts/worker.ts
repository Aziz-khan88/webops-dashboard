import { isPostgresUrl } from "../src/server/db";
import { runMigrations } from "../src/server/db/migrate";
import { runSchedulerTick } from "../src/server/jobs/queue";

async function tickViaHttp(appUrl: string, secret: string) {
  const res = await fetch(`${appUrl.replace(/\/+$/, "")}/api/internal/worker/tick`, {
    method: "POST",
    headers: { "x-worker-secret": secret },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    throw new Error(`HTTP worker tick returned ${res.status}`);
  }
  return res.json();
}

async function main() {
  const once = process.argv.includes("--once");
  const dbUrl = process.env.DATABASE_URL?.trim();
  const appUrl = process.env.APP_URL?.trim() || "http://localhost:3000";
  const secret = process.env.WORKER_SECRET?.trim() || "opspulse-dev-worker-secret";

  if (isPostgresUrl(dbUrl) || once) {
    await runMigrations();
    const res = await runSchedulerTick();
    console.log("[OpsPulse Worker] Direct tick:", JSON.stringify(res));
    if (once) process.exit(0);

    setInterval(async () => {
      try {
        const tickRes = await runSchedulerTick();
        console.log("[OpsPulse Worker] Tick:", JSON.stringify(tickRes));
      } catch (err) {
        console.error("[OpsPulse Worker] Tick error:", err);
      }
    }, 15000);
    return;
  }

  // In local PGlite mode, drive the running Next.js process over HTTP to avoid PGlite multi-process file locking
  console.log(`[OpsPulse Worker] Polling ${appUrl}/api/internal/worker/tick every 15s (PGlite mode)`);
  const runHttpLoop = async () => {
    try {
      const data = await tickViaHttp(appUrl, secret);
      console.log("[OpsPulse Worker] HTTP tick:", JSON.stringify(data));
    } catch (err) {
      console.error("[OpsPulse Worker] HTTP tick waiting for server:", err instanceof Error ? err.message : err);
    }
  };
  await runHttpLoop();
  setInterval(runHttpLoop, 15000);
}

main().catch((err) => {
  console.error("[OpsPulse Worker] Fatal:", err);
  process.exit(1);
});
