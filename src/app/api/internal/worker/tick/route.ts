import { NextResponse } from "next/server";
import { runSchedulerTick } from "@/server/jobs/queue";
import { resolveRuntimeSecret, timingSafeEqualStrings } from "@/server/security/secrets";

export async function POST(req: Request) {
  try {
    const expected = resolveRuntimeSecret("WORKER_SECRET", "opspulse-dev-worker-secret");
    const provided = req.headers.get("x-worker-secret")?.trim() || "";
    if (!provided || !timingSafeEqualStrings(provided, expected)) {
      return NextResponse.json({ error: "Unauthorized worker secret" }, { status: 401 });
    }

    const result = await runSchedulerTick();
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Worker tick failed" },
      { status: 500 }
    );
  }
}
