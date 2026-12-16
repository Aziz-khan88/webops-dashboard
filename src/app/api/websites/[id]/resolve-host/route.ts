import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import { logActivity } from "@/server/activity";
import { getDb, schema } from "@/server/db";
import { matchCompanyHosting } from "@/server/onboarding/discovery";
import { assertRole, assertWebsiteAccess, requireUser } from "@/server/security/auth";
import { isOpaqueVaultRef } from "@/server/security/vault";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer"]);
    const { id } = await context.params;
    const websiteId = Number.parseInt(id, 10);
    const { website, client } = await assertWebsiteAccess(user, websiteId);

    const body = (await req.json()) as {
      action?: "select_host" | "resume_client_access" | "rematch";
      hostingAccountId?: number;
      humanVaultRef?: string;
    };

    const db = getDb();

    if (body.action === "select_host" && body.hostingAccountId) {
      const hostRows = await db
        .select()
        .from(schema.hostingAccounts)
        .where(eq(schema.hostingAccounts.id, body.hostingAccountId))
        .limit(1);

      const host = hostRows[0];
      if (!host) {
        return NextResponse.json({ error: "Hosting account not found" }, { status: 404 });
      }

      await db
        .update(schema.websites)
        .set({
          hostingAccountId: host.id,
          hostMatchStatus: "manual_verified",
          hostMatchCandidates: [],
          onboardingStatus: "active",
          humanVaultRef: website.humanVaultRef || host.vaultCredentialRef,
          hostingExpiryDate: website.hostingExpiryDate ?? host.hostingExpiryDate,
          hostingAutoRenew:
            website.hostingAutoRenew === "unknown" ? host.autoRenew : website.hostingAutoRenew,
          billingDataAvailable: host.billingDataAvailable || website.billingDataAvailable,
          needsVaultLink: !(website.humanVaultRef || host.vaultCredentialRef),
          missingAccessInstruction: "",
          updatedAt: new Date(),
        })
        .where(eq(schema.websites.id, websiteId));

      await logActivity({
        websiteId,
        clientId: client.id,
        actorUserId: user.id,
        actorLabel: user.name,
        eventType: "field_change",
        summary: `Resolved host match for ${website.canonicalDomain} -> ${host.displayName}`,
        metadata: { hostingAccountId: host.id },
      });

      return NextResponse.json({ resolved: true, hostingAccountId: host.id });
    }

    if (body.action === "resume_client_access") {
      if (body.humanVaultRef && !isOpaqueVaultRef(body.humanVaultRef)) {
        return NextResponse.json(
          { error: "Provide a valid opaque vault reference (e.g. vault://...)" },
          { status: 400 }
        );
      }

      if (website.hostingAccountId) {
        await db
          .update(schema.hostingAccounts)
          .set({
            connectionStatus: "connected",
            vaultCredentialRef: body.humanVaultRef || "vault://client/delegated-invite",
            lastSyncedAt: new Date(),
          })
          .where(eq(schema.hostingAccounts.id, website.hostingAccountId));
      }

      await db
        .update(schema.websites)
        .set({
          humanVaultRef: body.humanVaultRef || website.humanVaultRef || "vault://client/delegated-invite",
          needsVaultLink: false,
          hostMatchStatus: "matched",
          onboardingStatus: "active",
          missingAccessInstruction: "",
          updatedAt: new Date(),
        })
        .where(eq(schema.websites.id, websiteId));

      await logActivity({
        websiteId,
        clientId: client.id,
        actorUserId: user.id,
        actorLabel: user.name,
        eventType: "field_change",
        summary: `Resumed client-owned onboarding for ${website.canonicalDomain} after access grant`,
      });

      return NextResponse.json({ resumed: true });
    }

    const matchRes = await matchCompanyHosting(websiteId);
    return NextResponse.json(matchRes);
  } catch (err) {
    return apiErrorResponse(err);
  }
}
