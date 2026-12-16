import { NextResponse } from "next/server";
import { runSchedulerTick } from "@/server/jobs/queue";

export async function POST(req: Request) {
  const expected = process.env.WORKER_SECRET?.trim() || "opspulse-dev-worker-secret";
  const provided = req.headers.get("x-worker-secret")?.trim();
  if (provided !== expected) {
    return NextResponse.json({ error: "Unauthorized worker secret" }, { status: 401 });
  }

  const result = await runSchedulerTick();
  return NextResponse.json({ ok: true, ...result });
}
