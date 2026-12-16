import { NextResponse } from "next/server";
import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import { getDb, schema } from "@/server/db";
import { getAccessibleWebsites } from "@/server/queries/dashboard";
import { requireUser } from "@/server/security/auth";

export async function GET() {
  try {
    const user = await requireUser();
    const sites = await getAccessibleWebsites(user);
    const siteIds = new Set(sites.map((s) => s.id));
    const db = getDb();

    const rows = await db
      .select()
      .from(schema.notifications)
      .orderBy(desc(schema.notifications.createdAt))
      .limit(50);

    const visible = rows.filter((n) => !n.websiteId || siteIds.has(n.websiteId));
    return NextResponse.json({ notifications: visible });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const user = await requireUser();
    const sites = await getAccessibleWebsites(user);
    const siteIds = sites.map((s) => s.id);
    const scopeFilter =
      siteIds.length > 0
        ? or(isNull(schema.notifications.websiteId), inArray(schema.notifications.websiteId, siteIds))
        : isNull(schema.notifications.websiteId);

    const body = (await req.json()) as { id?: number; markAllRead?: boolean };
    const db = getDb();

    if (body.markAllRead) {
      await db.update(schema.notifications).set({ isRead: true }).where(scopeFilter);
      return NextResponse.json({ ok: true });
    }

    if (body.id) {
      await db
        .update(schema.notifications)
        .set({ isRead: true })
        .where(and(eq(schema.notifications.id, Number(body.id)), scopeFilter));
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
