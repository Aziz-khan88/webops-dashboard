import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/server/api/http";
import { logActivity } from "@/server/activity";
import { assertWebsiteAccess, requireUser } from "@/server/security/auth";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const websiteId = Number.parseInt(id, 10);
    const { website, client } = await assertWebsiteAccess(user, websiteId);

    const body = (await req.json()) as {
      target?: "site" | "admin" | "hosting" | "registrar" | "repo" | "deployment";
    };
    const target = body.target ?? "site";

    // Viewers may open the public site only; restricted admin/hosting/repo launches require dev/editor/admin
    if (user.role === "viewer" && target !== "site") {
      return NextResponse.json(
        { error: "Forbidden: Viewers cannot launch privileged management portals" },
        { status: 403 }
      );
    }

    await logActivity({
      websiteId,
      clientId: client.id,
      actorUserId: user.id,
      actorLabel: user.name,
      eventType: "portal_launch",
      summary: `Opened ${target} portal for ${website.canonicalDomain} in new tab (launch only)`,
      metadata: { target },
    });

    return NextResponse.json({ logged: true, eventType: "portal_launch", target });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
