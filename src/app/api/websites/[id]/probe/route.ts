import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/server/api/http";
import {
  runPerformanceCheckForWebsite,
  runUptimeProbeForWebsite,
  scanRenewalsForWebsite,
  type ProbeOverrideResult,
} from "@/server/monitoring/engine";
import { assertRole, assertWebsiteAccess, requireUser } from "@/server/security/auth";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer"]);
    const { id } = await context.params;
    const websiteId = Number.parseInt(id, 10);
    await assertWebsiteAccess(user, websiteId);

    let body: {
      runPerformance?: boolean;
      runRenewalScan?: boolean;
      simulatedProbe?: ProbeOverrideResult;
    } = {};
    try {
      body = (await req.json()) as typeof body;
    } catch {
      body = {};
    }

    const probeResult = await runUptimeProbeForWebsite(websiteId, body.simulatedProbe);
    const perfResult = body.runPerformance
      ? await runPerformanceCheckForWebsite(websiteId)
      : null;
    const renewalResult = body.runRenewalScan
      ? await scanRenewalsForWebsite(websiteId)
      : null;

    return NextResponse.json({
      probe: probeResult,
      performance: perfResult,
      renewals: renewalResult,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
