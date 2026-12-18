import { isPostgresUrl } from "../src/server/db";
import { runMigrations } from "../src/server/db/migrate";
import { runSchedulerTick } from "../src/server/jobs/queue";
import { createLogger } from "../src/server/logging/logger";

const log = createLogger("worker");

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
    log.info({ tick: res }, "Direct worker tick completed");
    if (once) process.exit(0);

    setInterval(async () => {
      try {
        const tickRes = await runSchedulerTick();
        log.info({ tick: tickRes }, "Scheduled worker tick completed");
      } catch (err) {
        log.error({ err }, "Scheduled worker tick error");
      }
    }, 15000);
    return;
  }

  // In local PGlite mode, drive the running Next.js process over HTTP to avoid PGlite multi-process file locking
  log.info({ appUrl }, "Polling /api/internal/worker/tick every 15s (PGlite mode)");
  const runHttpLoop = async () => {
    try {
      const data = await tickViaHttp(appUrl, secret);
      log.info({ tick: data }, "HTTP worker tick completed");
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err) }, "HTTP tick waiting for server");
    }
  };
  await runHttpLoop();
  setInterval(runHttpLoop, 15000);
}

main().catch((err) => {
  log.fatal({ err }, "Worker process crashed");
  process.exit(1);
});
