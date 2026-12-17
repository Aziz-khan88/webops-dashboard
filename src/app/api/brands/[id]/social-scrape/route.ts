import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import { getDb, schema } from "@/server/db";
import { assertClientAccess, assertRole, requireUser } from "@/server/security/auth";
import { scrapeAndCheckBrandSocials } from "@/server/brands/socialScraper";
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

    let deepMode: DeepScrapeMode = "auto";
    let maxPagesPerSite = 4;
    try {
      const body = (await req.json()) as {
        deepMode?: DeepScrapeMode;
        maxPagesPerSite?: number;
      };
      if (body.deepMode === "http" || body.deepMode === "auto" || body.deepMode === "browser") {
        deepMode = body.deepMode;
      }
      if (typeof body.maxPagesPerSite === "number" && body.maxPagesPerSite >= 1 && body.maxPagesPerSite <= 6) {
        maxPagesPerSite = body.maxPagesPerSite;
      }
    } catch {
      // empty body uses defaults
    }

    const result = await scrapeAndCheckBrandSocials(clientId, {
      actorLabel: `${user.name} (Deep Scrape)`,
      deepMode,
      maxPagesPerSite,
    });

    return NextResponse.json({ result });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
