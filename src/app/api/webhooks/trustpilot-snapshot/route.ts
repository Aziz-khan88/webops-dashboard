import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import { parseJsonBody, trustpilotWebhookBodySchema } from "@/server/api/validation";
import { getDb, schema } from "@/server/db";
import { timingSafeEqualStrings } from "@/server/security/secrets";
import { getWorkspaceSecurityConfig } from "@/server/security/workspaceConfig";
import { importTrustpilotSnapshotForBrand } from "@/server/brands/trustpilot";

/**
 * Daily Trustpilot Snapshot Webhook (for Zapier, Make, n8n, or Trustpilot Business webhooks).
 * Auth header: x-trustpilot-webhook-secret (constant-time comparison).
 */
export async function POST(req: Request) {
  try {
    const cfg = await getWorkspaceSecurityConfig();
    const provided = req.headers.get("x-trustpilot-webhook-secret")?.trim() || "";
    if (!provided || !timingSafeEqualStrings(provided, cfg.trustpilotWebhookSecret)) {
      return NextResponse.json({ error: "Invalid Trustpilot webhook secret" }, { status: 401 });
    }

    const body = await parseJsonBody(req, trustpilotWebhookBodySchema);

    const db = getDb();
    let clientId = body.clientId ?? null;

    if (!clientId && body.domain) {
      const cleanDomain = body.domain
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, "")
        .replace(/^www\./, "")
        .split("/")[0];

      const clients = await db.select().from(schema.clients);
      const matched = clients.find(
        (c) =>
          c.trustpilotDomain.toLowerCase() === cleanDomain ||
          c.trustpilotUrl.toLowerCase().includes(`/review/${cleanDomain}`)
      );

      if (matched) {
        clientId = matched.id;
      } else {
        const siteRows = await db
          .select({ clientId: schema.websites.clientId })
          .from(schema.websites)
          .where(eq(schema.websites.canonicalDomain, cleanDomain))
          .limit(1);
        clientId = siteRows[0]?.clientId ?? null;
      }
    }

    if (!clientId) {
      return NextResponse.json(
        { error: "Brand not found. Pass a valid clientId or configured Trustpilot domain." },
        { status: 404 }
      );
    }

    const result = await importTrustpilotSnapshotForBrand(clientId, {
      format: body.html ? "html" : body.csv ? "csv" : "json",
      textContent: body.html || body.csv || undefined,
      reviewsJson: body.reviews,
      trustScore: body.trustScore,
      totalReviews: body.totalReviews,
      source: "webhook",
      actorLabel: "Trustpilot Daily Webhook",
    });

    return NextResponse.json({ ok: true, result });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
