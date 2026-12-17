import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import { logActivity } from "@/server/activity";
import { getDb, schema } from "@/server/db";
import { assertClientAccess, assertRole, requireUser } from "@/server/security/auth";
import { normalizeTrustpilotTarget } from "@/server/brands/trustpilot";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const clientId = Number.parseInt(id, 10);
    if (Number.isNaN(clientId)) {
      return NextResponse.json({ error: "Invalid brand ID" }, { status: 400 });
    }

    const db = getDb();
    const [client] = await db
      .select()
      .from(schema.clients)
      .where(eq(schema.clients.id, clientId))
      .limit(1);

    if (!client) {
      return NextResponse.json({ error: "Brand not found" }, { status: 404 });
    }
    assertClientAccess(user, client);

    const [websites, socialLinks, runs, reviews, events] = await Promise.all([
      db
        .select({
          id: schema.websites.id,
          name: schema.websites.name,
          canonicalDomain: schema.websites.canonicalDomain,
          canonicalUrl: schema.websites.canonicalUrl,
          healthStatus: schema.websites.healthStatus,
          lifecycleStatus: schema.websites.lifecycleStatus,
        })
        .from(schema.websites)
        .where(eq(schema.websites.clientId, clientId)),
      db
        .select()
        .from(schema.brandSocialLinks)
        .where(eq(schema.brandSocialLinks.clientId, clientId))
        .orderBy(schema.brandSocialLinks.platform, schema.brandSocialLinks.id),
      db
        .select()
        .from(schema.brandTrustpilotRuns)
        .where(eq(schema.brandTrustpilotRuns.clientId, clientId))
        .orderBy(desc(schema.brandTrustpilotRuns.checkedAt), desc(schema.brandTrustpilotRuns.id))
        .limit(30),
      db
        .select()
        .from(schema.brandTrustpilotReviews)
        .where(eq(schema.brandTrustpilotReviews.clientId, clientId))
        .orderBy(
          desc(schema.brandTrustpilotReviews.publishedAt),
          desc(schema.brandTrustpilotReviews.firstSeenAt)
        )
        .limit(200),
      db
        .select()
        .from(schema.brandTrustpilotEvents)
        .where(eq(schema.brandTrustpilotEvents.clientId, clientId))
        .orderBy(desc(schema.brandTrustpilotEvents.detectedAt), desc(schema.brandTrustpilotEvents.id))
        .limit(100),
    ]);

    const primarySite =
      websites.find((s) => (s.lifecycleStatus ?? "active") === "active" && !s.canonicalDomain.includes("/")) ??
      websites[0];
    const resolvedTp = normalizeTrustpilotTarget({
      trustpilotUrl: client.trustpilotUrl,
      trustpilotDomain: client.trustpilotDomain,
      fallbackDomain: primarySite?.canonicalDomain ?? "",
    });

    return NextResponse.json({
      brand: {
        ...client,
        resolvedTrustpilotUrl: resolvedTp?.url ?? "",
        resolvedTrustpilotDomain: resolvedTp?.domain ?? "",
      },
      websites,
      socialLinks,
      trustpilotRuns: runs,
      trustpilotReviews: reviews,
      trustpilotEvents: events,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer"]);
    const { id } = await context.params;
    const clientId = Number.parseInt(id, 10);
    if (Number.isNaN(clientId)) {
      return NextResponse.json({ error: "Invalid brand ID" }, { status: 400 });
    }

    const db = getDb();
    const [client] = await db
      .select()
      .from(schema.clients)
      .where(eq(schema.clients.id, clientId))
      .limit(1);

    if (!client) {
      return NextResponse.json({ error: "Brand not found" }, { status: 404 });
    }
    assertClientAccess(user, client);

    const body = (await req.json()) as {
      trustpilotDomain?: string;
      trustpilotUrl?: string;
      trustpilotBusinessUnitId?: string;
      trustpilotEnabled?: boolean;
      socialScrapeEnabled?: boolean;
    };

    const updates: Partial<typeof schema.clients.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (body.trustpilotUrl !== undefined || body.trustpilotDomain !== undefined) {
      const normalized = normalizeTrustpilotTarget({
        trustpilotUrl: body.trustpilotUrl,
        trustpilotDomain: body.trustpilotDomain,
      });
      updates.trustpilotDomain = normalized?.domain ?? "";
      updates.trustpilotUrl = normalized?.url ?? "";
    }

    if (typeof body.trustpilotBusinessUnitId === "string") {
      updates.trustpilotBusinessUnitId = body.trustpilotBusinessUnitId.trim();
    }
    if (typeof body.trustpilotEnabled === "boolean") {
      updates.trustpilotEnabled = body.trustpilotEnabled;
    }
    if (typeof body.socialScrapeEnabled === "boolean") {
      updates.socialScrapeEnabled = body.socialScrapeEnabled;
    }

    const [updated] = await db
      .update(schema.clients)
      .set(updates)
      .where(eq(schema.clients.id, clientId))
      .returning();

    await logActivity({
      clientId,
      actorUserId: user.id,
      actorLabel: user.name,
      eventType: "field_change",
      summary: `Updated social/Trustpilot monitoring settings for "${client.name}"`,
      metadata: {
        trustpilotDomain: updated.trustpilotDomain,
        trustpilotEnabled: updated.trustpilotEnabled,
        socialScrapeEnabled: updated.socialScrapeEnabled,
      },
    });

    return NextResponse.json({ brand: updated });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
