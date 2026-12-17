import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import { getWorkspaceSecurityConfig } from "@/server/security/workspaceConfig";
import { importTrustpilotSnapshotForBrand } from "@/server/brands/trustpilot";

/**
 * Daily Trustpilot Snapshot Webhook (for Zapier, Make, n8n, or Trustpilot Business webhooks).
 * Auth header: x-trustpilot-webhook-secret
 */
export async function POST(req: Request) {
  try {
    const cfg = await getWorkspaceSecurityConfig();
    const provided = req.headers.get("x-trustpilot-webhook-secret")?.trim() || "";
    if (!provided || provided !== cfg.trustpilotWebhookSecret) {
      return NextResponse.json({ error: "Invalid Trustpilot webhook secret" }, { status: 401 });
    }

    const body = (await req.json()) as {
      clientId?: number;
      domain?: string;
      trustScore?: string | number;
      totalReviews?: number;
      reviews?: Array<Record<string, unknown>>;
      html?: string;
      csv?: string;
    };

    const db = getDb();
    let clientId = body.clientId ? Number(body.clientId) : null;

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
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Trustpilot webhook failed" },
      { status: 400 }
    );
  }
}
