import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import { parseJsonBody, wpWebhookBodySchema } from "@/server/api/validation";
import { logActivity } from "@/server/activity";
import { getDb, schema } from "@/server/db";
import { resolveRuntimeSecret, timingSafeEqualStrings } from "@/server/security/secrets";

export async function POST(req: Request) {
  try {
    const expected = resolveRuntimeSecret(
      "WP_ACTIVITY_WEBHOOK_SECRET",
      "opspulse-wp-webhook-demo"
    );
    const provided = req.headers.get("x-wp-webhook-secret")?.trim() || "";
    if (!provided || !timingSafeEqualStrings(provided, expected)) {
      return NextResponse.json({ error: "Invalid webhook secret" }, { status: 401 });
    }

    const body = await parseJsonBody(req, wpWebhookBodySchema);

    const db = getDb();
    const sites = await db
      .select()
      .from(schema.websites)
      .where(eq(schema.websites.canonicalDomain, body.domain.toLowerCase()))
      .limit(1);

    const site = sites[0];
    if (!site) {
      return NextResponse.json({ error: "Website not found" }, { status: 404 });
    }

    await logActivity({
      websiteId: site.id,
      clientId: site.clientId,
      actorLabel: body.wpUser || "WordPress Site Connector",
      eventType: body.action === "wp_login" ? "provider_confirmed_signin" : "wp_site_activity",
      summary:
        body.detail ||
        `WordPress connector event (${body.action ?? "activity"}) on ${site.canonicalDomain}`,
      metadata: { action: body.action ?? "activity", wpUser: body.wpUser ?? "unknown" },
    });

    await db
      .update(schema.providerIntegrations)
      .set({ lastSuccessfulSyncAt: new Date() })
      .where(eq(schema.providerIntegrations.providerKey, "wordpress_activity"));

    return NextResponse.json({ recorded: true });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
