import { NextResponse } from "next/server";
import { eq, sql } from "drizzle-orm";
import { getDb, getDbDriver, schema } from "@/server/db";
import { createLogger } from "@/server/logging/logger";

export const dynamic = "force-dynamic";
const log = createLogger("health");

export async function GET() {
  const started = Date.now();
  try {
    const db = getDb();
    await db.execute(sql`SELECT 1`);

    const hb = await db
      .select({ lastRunAt: schema.schedulerState.lastRunAt })
      .from(schema.schedulerState)
      .where(eq(schema.schedulerState.key, "heartbeat"))
      .limit(1);

    return NextResponse.json(
      {
        ok: true,
        service: "opspulse-webops",
        dbDriver: getDbDriver(),
        dbLatencyMs: Math.max(1, Date.now() - started),
        workerHeartbeatAt: hb[0]?.lastRunAt?.toISOString() ?? null,
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      },
      { status: 200 }
    );
  } catch (err) {
    log.error({ err }, "Health check failed");
    return NextResponse.json(
      {
        ok: false,
        service: "opspulse-webops",
        error: err instanceof Error ? err.message : "Database unavailable",
        timestamp: new Date().toISOString(),
      },
      { status: 503 }
    );
  }
}
