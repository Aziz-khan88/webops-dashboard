import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import { logActivity } from "@/server/activity";
import { getDb, schema } from "@/server/db";
import { assertRole, assertWebsiteAccess, requireUser } from "@/server/security/auth";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer", "content_editor"]);
    const { id } = await context.params;
    const websiteId = Number.parseInt(id, 10);
    const { website, client } = await assertWebsiteAccess(user, websiteId);

    const body = (await req.json()) as { targetType?: "admin" | "hosting" };
    const targetType = body.targetType === "hosting" ? "hosting" : "admin";

    const db = getDb();
    let hostingAccount: typeof schema.hostingAccounts.$inferSelect | null = null;
    if (website.hostingAccountId) {
      const hRows = await db
        .select()
        .from(schema.hostingAccounts)
        .where(eq(schema.hostingAccounts.id, website.hostingAccountId))
        .limit(1);
      hostingAccount = hRows[0] ?? null;
    }

    const supported =
      targetType === "admin"
        ? website.delegatedAdminEnabled
        : Boolean(hostingAccount?.delegatedSignInSupported);

    if (!supported) {
      return NextResponse.json(
        {
          error: `Delegated sign-in is not configured for ${targetType}. Use the portal launch link and opaque vault reference.`,
        },
        { status: 400 }
      );
    }

    if (targetType === "admin" && user.role === "content_editor" && website.platform !== "wordpress") {
      return NextResponse.json(
        { error: "Content editors can only use delegated WordPress admin sign-in" },
        { status: 403 }
      );
    }

    const rawTicket = crypto.randomBytes(24).toString("hex");
    const ticketHash = crypto.createHash("sha256").update(rawTicket).digest("hex");
    const expiresAt = new Date(Date.now() + 60 * 1000);
    const providerLabel =
      targetType === "hosting"
        ? `${hostingAccount?.displayName ?? "Hosting"} (${hostingAccount?.delegatedProviderType ?? "delegated"})`
        : `${website.name} Delegated WP Admin`;

    await db.insert(schema.sandboxDelegatedTickets).values({
      ticketHash,
      websiteId,
      userId: user.id,
      targetType,
      providerLabel,
      expiresAt,
    });

    // Log ONLY the issuance metadata; NEVER store raw ticket or session URL in logs!
    await logActivity({
      websiteId,
      clientId: client.id,
      actorUserId: user.id,
      actorLabel: user.name,
      eventType: "delegated_signin_issued",
      summary: `Issued 60s single-use delegated ${targetType} sign-in ticket for ${website.canonicalDomain}`,
      metadata: { targetType, providerLabel },
    });

    return NextResponse.json({
      portalLaunchPath: `/sandbox/delegated-portal?ticket=${rawTicket}`,
      expiresInSeconds: 60,
      providerLabel,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
