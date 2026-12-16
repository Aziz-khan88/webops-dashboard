import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/server/api/http";
import { getAccessibleWebsites } from "@/server/queries/dashboard";
import { requireUser } from "@/server/security/auth";

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const { searchParams } = new URL(req.url);
    const rtRaw = searchParams.get("recordType");
    const recordType =
      rtRaw === "in_house" || rtRaw === "client" || rtRaw === "all" ? rtRaw : undefined;
    const sites = await getAccessibleWebsites(user, {
      q: searchParams.get("q") ?? undefined,
      platform: searchParams.get("platform") ?? undefined,
      health: searchParams.get("health") ?? undefined,
      ownership: searchParams.get("ownership") ?? undefined,
      recordType,
      renewalWindow: searchParams.get("renewalWindow") ?? undefined,
      audit: searchParams.get("audit") ?? undefined,
      lifecycle: searchParams.get("lifecycle") ?? undefined,
      clientId: searchParams.get("clientId")
        ? Number.parseInt(searchParams.get("clientId")!, 10)
        : undefined,
    });
    return NextResponse.json({ websites: sites });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
