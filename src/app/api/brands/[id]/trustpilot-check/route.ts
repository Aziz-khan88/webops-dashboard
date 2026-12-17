import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import { getDb, schema } from "@/server/db";
import { assertClientAccess, assertRole, requireUser } from "@/server/security/auth";
import { runTrustpilotCheckForBrand } from "@/server/brands/trustpilot";
import type { DeepScrapeMode } from "@/server/brands/scraperEngine";

export async function POST(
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

    let maxPages = 6;
    let deepMode: DeepScrapeMode = "auto";
    try {
      const body = (await req.json()) as { maxPages?: number; deepMode?: DeepScrapeMode };
      if (typeof body.maxPages === "number" && body.maxPages >= 1 && body.maxPages <= 10) {
        maxPages = body.maxPages;
      }
      if (body.deepMode === "http" || body.deepMode === "auto" || body.deepMode === "browser") {
        deepMode = body.deepMode;
      }
    } catch {
      // empty body is fine
    }

    const result = await runTrustpilotCheckForBrand(clientId, {
      maxPages,
      deepMode,
      actorLabel: `${user.name} (Deep Check)`,
    });

    return NextResponse.json({ result });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
