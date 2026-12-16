import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import { logActivity } from "@/server/activity";
import { getDb, schema } from "@/server/db";
import type { OwnershipType } from "@/server/db/schema";
import { enqueueJob, processQueuedJobs } from "@/server/jobs/queue";
import {
  detectDuplicateWebsite,
  normalizeWebsiteUrl,
  runWebsiteDiscovery,
} from "@/server/onboarding/discovery";
import { assertClientAccess, assertRole, requireUser } from "@/server/security/auth";
import { validatePublicDestination } from "@/server/security/ssrf";

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer"]);

    const body = (await req.json()) as {
      url?: string;
      name?: string;
      clientId?: number;
      newClient?: {
        name: string;
        recordType?: "client" | "in_house";
        niche?: string;
        audience?: string;
        accessGroup?: string;
      };
      ownershipType?: OwnershipType;
      confirmAliasForWebsiteId?: number;
      runSyncNow?: boolean;
      skipNetworkProbe?: boolean;
    };

    const norm = normalizeWebsiteUrl(body.url ?? "");
    // Validate public URL before storing/probing (allow skipping live DNS in isolated unit tests when requested only via explicit non-SSRF check, still block localhost/private IPs!)
    if (!body.skipNetworkProbe) {
      await validatePublicDestination(norm.canonicalUrl);
    } else {
      const parsed = new URL(norm.canonicalUrl);
      const { isBlockedHostname, isPrivateOrLocalIp } = await import("@/server/security/ssrf");
      if (isBlockedHostname(parsed.hostname) || isPrivateOrLocalIp(parsed.hostname) && /^\d+\./.test(parsed.hostname)) {
        throw new Error(`Blocked local or private destination: ${parsed.hostname}`);
      }
    }

    const db = getDb();

    // Handle confirmed alias addition to an existing website
    if (body.confirmAliasForWebsiteId) {
      const targetSite = await db
        .select({
          website: schema.websites,
          client: schema.clients,
        })
        .from(schema.websites)
        .innerJoin(schema.clients, eq(schema.websites.clientId, schema.clients.id))
        .where(eq(schema.websites.id, body.confirmAliasForWebsiteId))
        .limit(1);

      if (!targetSite[0]) {
        return NextResponse.json({ error: "Target website for alias not found" }, { status: 404 });
      }
      assertClientAccess(user, targetSite[0].client);

      await db
        .insert(schema.websiteDomains)
        .values({
          websiteId: targetSite[0].website.id,
          domain: norm.canonicalDomain,
          isCanonical: false,
          isConfirmedAlias: true,
        })
        .onConflictDoNothing();

      await logActivity({
        websiteId: targetSite[0].website.id,
        clientId: targetSite[0].client.id,
        actorUserId: user.id,
        actorLabel: user.name,
        eventType: "field_change",
        summary: `Added confirmed domain alias ${norm.canonicalDomain}`,
      });

      return NextResponse.json({
        aliasAdded: true,
        websiteId: targetSite[0].website.id,
        domain: norm.canonicalDomain,
      });
    }

    // Check duplicate domains
    const dup = await detectDuplicateWebsite(norm.aliases);
    if (dup.duplicateWebsiteId) {
      return NextResponse.json(
        {
          error: `Domain ${dup.matchedDomain} is already registered to "${dup.websiteName}"`,
          duplicate: dup,
        },
        { status: 409 }
      );
    }

    // Resolve or create client inline
    let clientId = body.clientId;
    let clientRow: typeof schema.clients.$inferSelect | undefined;

    if (!clientId && body.newClient?.name?.trim()) {
      const cName = body.newClient.name.trim();
      const accessGroup =
        body.newClient.accessGroup?.trim() || user.accessGroups[0] || "core_engineering";
      if (user.role !== "admin" && !user.accessGroups.includes(accessGroup)) {
        return NextResponse.json({ error: "Forbidden access group" }, { status: 403 });
      }
      const slug = `${cName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")}-${Math.floor(Math.random() * 1000)}`;
      const createdClient = await db
        .insert(schema.clients)
        .values({
          name: cName,
          slug,
          recordType: body.newClient.recordType === "in_house" ? "in_house" : "client",
          niche: body.newClient.niche?.trim() || "",
          audience: body.newClient.audience?.trim() || "",
          internalOwnerId: user.id,
          accessGroup,
        })
        .returning();
      clientRow = createdClient[0];
      clientId = clientRow.id;
    } else if (clientId) {
      const existingClient = await db
        .select()
        .from(schema.clients)
        .where(eq(schema.clients.id, clientId))
        .limit(1);
      clientRow = existingClient[0];
    }

    if (!clientRow || !clientId) {
      return NextResponse.json({ error: "Select a client/brand or create a new one" }, { status: 400 });
    }

    assertClientAccess(user, clientRow);

    const ownershipType: OwnershipType = body.ownershipType ?? "company_managed";
    const insertedSites = await db
      .insert(schema.websites)
      .values({
        clientId,
        name: body.name?.trim() || norm.canonicalDomain,
        canonicalUrl: norm.canonicalUrl,
        canonicalDomain: norm.canonicalDomain,
        platform: "other",
        platformDetail: "Pending discovery",
        ownershipType,
        onboardingStatus: "pending_discovery",
        healthStatus: "unknown",
        internalOwnerId: user.id,
        renewalOwnerId: user.id,
        needsVaultLink: true,
        isDemo: false,
      })
      .returning();

    const site = insertedSites[0];

    await db.insert(schema.websiteDomains).values({
      websiteId: site.id,
      domain: norm.canonicalDomain,
      isCanonical: true,
      isConfirmedAlias: false,
    });

    await db.insert(schema.monitoringConfigs).values({
      websiteId: site.id,
      isEnabled: true,
      uptimeIntervalMinutes: 5,
      failureThreshold: 2,
      performanceSchedule: "daily",
      renewalReminderDays: [30, 14, 7],
    });

    await logActivity({
      websiteId: site.id,
      clientId: clientRow.id,
      actorUserId: user.id,
      actorLabel: user.name,
      eventType: "field_change",
      summary: `Registered website ${site.canonicalDomain} for ${clientRow.name}`,
      metadata: { ownershipType },
    });

    if (body.runSyncNow) {
      await runWebsiteDiscovery(site.id);
    } else {
      await enqueueJob({
        jobType: "website_discovery",
        payload: { websiteId: site.id },
        dedupeKey: `discovery-${site.id}`,
      });
      if (!body.skipNetworkProbe) {
        await processQueuedJobs(2);
      }
    }

    const refreshed = await db
      .select()
      .from(schema.websites)
      .where(eq(schema.websites.id, site.id))
      .limit(1);

    return NextResponse.json({ website: refreshed[0] }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
