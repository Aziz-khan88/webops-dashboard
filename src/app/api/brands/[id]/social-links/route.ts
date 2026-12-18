import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import {
  addSocialLinkBodySchema,
  parseJsonBody,
  parsePositiveIntId,
} from "@/server/api/validation";
import { getDb, schema } from "@/server/db";
import type { SocialPlatform } from "@/server/db/schema";
import { assertClientAccess, assertRole, requireUser } from "@/server/security/auth";
import { checkSocialLinkActivity, classifySocialUrl } from "@/server/brands/socialScraper";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer"]);
    const { id } = await context.params;
    const clientId = parsePositiveIntId(id, "brand ID");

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

    const body = await parseJsonBody(req, addSocialLinkBodySchema);
    const withScheme = /^https?:\/\//i.test(body.url) ? body.url : `https://${body.url}`;
    const classified = classifySocialUrl(withScheme);

    const platform: SocialPlatform = classified?.platform ?? body.platform ?? "other";
    const normalizedUrl = classified?.url ?? withScheme;
    const handle = body.handle || classified?.handle || "";

    const outcome = await checkSocialLinkActivity({ platform, url: normalizedUrl, handle });
    const now = new Date();

    const [saved] = await db
      .insert(schema.brandSocialLinks)
      .values({
        clientId,
        platform,
        url: normalizedUrl,
        handle,
        source: "manual",
        linkStatus: outcome.linkStatus,
        activityStatus: outcome.activityStatus,
        httpStatus: outcome.httpStatus,
        finalUrl: outcome.finalUrl,
        profileTitle: outcome.profileTitle,
        activitySummary: outcome.activitySummary,
        followerHint: outcome.followerHint,
        lastActivityAt: outcome.lastActivityAt,
        lastCheckedAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [schema.brandSocialLinks.clientId, schema.brandSocialLinks.url],
        set: {
          platform,
          handle,
          linkStatus: outcome.linkStatus,
          activityStatus: outcome.activityStatus,
          httpStatus: outcome.httpStatus,
          finalUrl: outcome.finalUrl,
          profileTitle: outcome.profileTitle,
          activitySummary: outcome.activitySummary,
          followerHint: outcome.followerHint,
          lastActivityAt: outcome.lastActivityAt,
          lastCheckedAt: now,
          updatedAt: now,
        },
      })
      .returning();

    return NextResponse.json({ link: saved }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer"]);
    const { id } = await context.params;
    const clientId = parsePositiveIntId(id, "brand ID");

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

    const urlObj = new URL(req.url);
    const linkId = parsePositiveIntId(urlObj.searchParams.get("linkId") ?? "", "linkId");

    await db
      .delete(schema.brandSocialLinks)
      .where(
        and(
          eq(schema.brandSocialLinks.id, linkId),
          eq(schema.brandSocialLinks.clientId, clientId)
        )
      );

    return NextResponse.json({ deleted: true, linkId });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
