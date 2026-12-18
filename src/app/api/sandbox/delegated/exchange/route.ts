import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { logActivity } from "@/server/activity";
import { getDb, schema } from "@/server/db";
import { isSandboxEnabled } from "@/server/security/secrets";

export async function POST(req: Request) {
  if (!isSandboxEnabled()) {
    return NextResponse.json(
      { error: "Sandbox delegated portal is disabled in production." },
      { status: 403 }
    );
  }

  const body = (await req.json().catch(() => ({}))) as { ticket?: string };
  const rawTicket = (body.ticket ?? "").trim();
  if (!rawTicket) {
    return NextResponse.json({ error: "Delegated ticket is required" }, { status: 400 });
  }

  const ticketHash = crypto.createHash("sha256").update(rawTicket).digest("hex");
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.sandboxDelegatedTickets)
    .where(eq(schema.sandboxDelegatedTickets.ticketHash, ticketHash))
    .limit(1);

  const ticket = rows[0];
  if (!ticket) {
    return NextResponse.json({ error: "Invalid delegated ticket" }, { status: 404 });
  }

  if (ticket.consumedAt) {
    return NextResponse.json({ error: "Delegated ticket already consumed" }, { status: 409 });
  }

  if (ticket.expiresAt.getTime() < Date.now()) {
    return NextResponse.json({ error: "Delegated ticket expired" }, { status: 410 });
  }

  const now = new Date();
  // Atomic compare-and-set prevents concurrent double-redemption race conditions
  const claimed = await db
    .update(schema.sandboxDelegatedTickets)
    .set({ consumedAt: now })
    .where(
      and(
        eq(schema.sandboxDelegatedTickets.id, ticket.id),
        isNull(schema.sandboxDelegatedTickets.consumedAt)
      )
    )
    .returning();

  if (!claimed[0]) {
    return NextResponse.json({ error: "Delegated ticket already consumed" }, { status: 409 });
  }

  const [siteRows, userRows] = await Promise.all([
    db.select().from(schema.websites).where(eq(schema.websites.id, ticket.websiteId)).limit(1),
    db
      .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email })
      .from(schema.users)
      .where(eq(schema.users.id, ticket.userId))
      .limit(1),
  ]);

  const site = siteRows[0];
  const actor = userRows[0];

  if (site) {
    await logActivity({
      websiteId: site.id,
      clientId: site.clientId,
      actorUserId: actor?.id ?? null,
      actorLabel: actor?.name ?? "Authorized Operator",
      eventType: "provider_confirmed_signin",
      summary: `Provider confirmed delegated ${ticket.targetType} sign-in on ${site.canonicalDomain}`,
      metadata: { targetType: ticket.targetType, providerLabel: ticket.providerLabel },
    });
  }

  return NextResponse.json({
    confirmed: true,
    websiteName: site?.name ?? "Website",
    canonicalDomain: site?.canonicalDomain ?? "",
    targetType: ticket.targetType,
    providerLabel: ticket.providerLabel,
    operatorName: actor?.name ?? "Operator",
    confirmedAt: now.toISOString(),
  });
}
