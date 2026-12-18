import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import {
  parseJsonBody,
  parsePositiveIntId,
  trustpilotCheckBodySchema,
} from "@/server/api/validation";
import { getDb, schema } from "@/server/db";
import { assertClientAccess, assertRole, requireUser } from "@/server/security/auth";
import { runTrustpilotCheckForBrand } from "@/server/brands/trustpilot";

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

    const body = await parseJsonBody(req, trustpilotCheckBodySchema, { allowEmpty: true });

    const result = await runTrustpilotCheckForBrand(clientId, {
      maxPages: body.maxPages,
      deepMode: body.deepMode,
      actorLabel: `${user.name} (Deep Check)`,
    });

    return NextResponse.json({ result });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
