import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/server/api/http";
import { createClientBodySchema, parseJsonBody } from "@/server/api/validation";
import { logActivity } from "@/server/activity";
import { getDb, schema } from "@/server/db";
import { getAccessibleClients } from "@/server/queries/dashboard";
import { assertRole, requireUser } from "@/server/security/auth";

export async function GET() {
  try {
    const user = await requireUser();
    const clients = await getAccessibleClients(user);
    return NextResponse.json({ clients });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer"]);
    const body = await parseJsonBody(req, createClientBodySchema);

    const accessGroup = body.accessGroup || user.accessGroups[0] || "core_engineering";
    if (user.role !== "admin" && !user.accessGroups.includes(accessGroup)) {
      return NextResponse.json({ error: "Forbidden access group" }, { status: 403 });
    }

    const slug = `${body.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")}-${Math.floor(Math.random() * 1000)}`;

    const db = getDb();
    const inserted = await db
      .insert(schema.clients)
      .values({
        name: body.name,
        slug,
        recordType: body.recordType,
        niche: body.niche,
        audience: body.audience,
        internalOwnerId: body.internalOwnerId ?? user.id,
        accessGroup,
        isRestricted: body.isRestricted,
      })
      .returning();

    await logActivity({
      clientId: inserted[0].id,
      actorUserId: user.id,
      actorLabel: user.name,
      eventType: "field_change",
      summary: `Created client/brand record "${inserted[0].name}"`,
      metadata: { recordType: inserted[0].recordType, accessGroup },
    });

    return NextResponse.json({ client: inserted[0] }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
