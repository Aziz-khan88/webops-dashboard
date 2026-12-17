import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/server/api/http";
import { getAccessibleClients } from "@/server/queries/dashboard";
import { assertRole, requireUser } from "@/server/security/auth";
import { enqueueJob } from "@/server/jobs/queue";

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer"]);

    const body = (await req.json().catch(() => ({}))) as {
      mode?: "trustpilot" | "social" | "both";
      recordType?: "all" | "in_house" | "client";
    };

    const mode = body.mode ?? "both";
    const recordType = body.recordType ?? "all";

    const clients = await getAccessibleClients(user);
    const filtered =
      recordType === "all" ? clients : clients.filter((c) => c.recordType === recordType);

    let queuedTrustpilot = 0;
    let queuedSocial = 0;
    const stamp = Math.floor(Date.now() / 60000);

    for (const brand of filtered) {
      if ((mode === "trustpilot" || mode === "both") && brand.trustpilotEnabled) {
        await enqueueJob({
          jobType: "brand_trustpilot_check",
          payload: { clientId: brand.id },
          dedupeKey: `tp-manual-${brand.id}-${stamp}`,
        });
        queuedTrustpilot++;
      }
      if ((mode === "social" || mode === "both") && brand.socialScrapeEnabled) {
        await enqueueJob({
          jobType: "brand_social_scrape",
          payload: { clientId: brand.id },
          dedupeKey: `social-manual-${brand.id}-${stamp}`,
        });
        queuedSocial++;
      }
    }

    return NextResponse.json({
      queued: true,
      mode,
      brandsMatched: filtered.length,
      queuedTrustpilot,
      queuedSocial,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
