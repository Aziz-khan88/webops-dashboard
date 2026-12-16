import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/server/api/http";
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
    const body = (await req.json()) as {
      name?: string;
      recordType?: "client" | "in_house";
      niche?: string;
      audience?: string;
      accessGroup?: string;
      isRestricted?: boolean;
      internalOwnerId?: number;
    };

    const name = (body.name ?? "").trim();
    if (!name) {
      return NextResponse.json({ error: "Client/Brand name is required" }, { status: 400 });
    }

    const accessGroup = body.accessGroup?.trim() || user.accessGroups[0] || "core_engineering";
    if (user.role !== "admin" && !user.accessGroups.includes(accessGroup)) {
      return NextResponse.json({ error: "Forbidden access group" }, { status: 403 });
    }

    const slug = `${name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")}-${Math.floor(Math.random() * 1000)}`;

    const db = getDb();
    const inserted = await db
      .insert(schema.clients)
      .values({
        name,
        slug,
        recordType: body.recordType === "in_house" ? "in_house" : "client",
        niche: body.niche?.trim() || "",
        audience: body.audience?.trim() || "",
        internalOwnerId: body.internalOwnerId ?? user.id,
        accessGroup,
        isRestricted: Boolean(body.isRestricted),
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
