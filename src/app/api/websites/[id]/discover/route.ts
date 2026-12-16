import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/server/api/http";
import { runWebsiteDiscovery } from "@/server/onboarding/discovery";
import { assertRole, assertWebsiteAccess, requireUser } from "@/server/security/auth";

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer"]);
    const { id } = await context.params;
    const websiteId = Number.parseInt(id, 10);
    await assertWebsiteAccess(user, websiteId);

    const result = await runWebsiteDiscovery(websiteId);
    return NextResponse.json(result);
  } catch (err) {
    return apiErrorResponse(err);
  }
}
