import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/server/api/http";
import { parseJsonBody, runDailyBrandsBodySchema } from "@/server/api/validation";
import { getAccessibleClients } from "@/server/queries/dashboard";
import { assertRole, requireUser } from "@/server/security/auth";
import { enqueueJob } from "@/server/jobs/queue";

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer"]);

    const body = await parseJsonBody(req, runDailyBrandsBodySchema, { allowEmpty: true });
    const clients = await getAccessibleClients(user);
    const filtered =
      body.recordType === "all"
        ? clients
        : clients.filter((c) => c.recordType === body.recordType);

    let queuedTrustpilot = 0;
    let queuedSocial = 0;
    const stamp = Math.floor(Date.now() / 60000);

    for (const brand of filtered) {
      if ((body.mode === "trustpilot" || body.mode === "both") && brand.trustpilotEnabled) {
        await enqueueJob({
          jobType: "brand_trustpilot_check",
          payload: { clientId: brand.id },
          dedupeKey: `tp-manual-${brand.id}-${stamp}`,
        });
        queuedTrustpilot++;
      }
      if ((body.mode === "social" || body.mode === "both") && brand.socialScrapeEnabled) {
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
      mode: body.mode,
      brandsMatched: filtered.length,
      queuedTrustpilot,
      queuedSocial,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
