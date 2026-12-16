import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import { logActivity } from "@/server/activity";
import { getDb, schema } from "@/server/db";
import type { FieldProvenanceEntry } from "@/server/db/schema";
import { assertRole, assertWebsiteAccess, requireUser } from "@/server/security/auth";
import { describeVaultStatus, isOpaqueVaultRef } from "@/server/security/vault";
import { runUptimeProbeForWebsite } from "@/server/monitoring/engine";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const websiteId = Number.parseInt(id, 10);
    if (Number.isNaN(websiteId)) {
      return NextResponse.json({ error: "Invalid website id" }, { status: 400 });
    }

    const { website, client } = await assertWebsiteAccess(user, websiteId);
    const db = getDb();

    const [
      domains,
      environments,
      hostingAccounts,
      monitoringCfg,
      uptimeChecks,
      incidents,
      performanceRuns,
      activityLogs,
      aiTasks,
      users,
    ] = await Promise.all([
      db.select().from(schema.websiteDomains).where(eq(schema.websiteDomains.websiteId, websiteId)),
      db
        .select()
        .from(schema.websiteEnvironments)
        .where(eq(schema.websiteEnvironments.websiteId, websiteId)),
      db.select().from(schema.hostingAccounts),
      db
        .select()
        .from(schema.monitoringConfigs)
        .where(eq(schema.monitoringConfigs.websiteId, websiteId))
        .limit(1),
      db
        .select()
        .from(schema.uptimeChecks)
        .where(eq(schema.uptimeChecks.websiteId, websiteId))
        .orderBy(desc(schema.uptimeChecks.checkedAt))
        .limit(20),
      db
        .select()
        .from(schema.incidents)
        .where(eq(schema.incidents.websiteId, websiteId))
        .orderBy(desc(schema.incidents.confirmedAt))
        .limit(15),
      db
        .select()
        .from(schema.performanceRuns)
        .where(eq(schema.performanceRuns.websiteId, websiteId))
        .orderBy(desc(schema.performanceRuns.checkedAt))
        .limit(10),
      db
        .select()
        .from(schema.activityLogs)
        .where(eq(schema.activityLogs.websiteId, websiteId))
        .orderBy(desc(schema.activityLogs.createdAt))
        .limit(40),
      db
        .select()
        .from(schema.aiTasks)
        .where(eq(schema.aiTasks.websiteId, websiteId))
        .orderBy(desc(schema.aiTasks.updatedAt)),
      db
        .select({
          id: schema.users.id,
          name: schema.users.name,
          initials: schema.users.initials,
          avatarColor: schema.users.avatarColor,
          role: schema.users.role,
        })
        .from(schema.users),
    ]);

    const hostingAccount = website.hostingAccountId
      ? hostingAccounts.find((h) => h.id === website.hostingAccountId) ?? null
      : null;

    let sandboxPosts: Array<typeof schema.sandboxWpPosts.$inferSelect> = [];
    if (website.wpConnectorStatus === "sandbox" && website.wpApiBaseUrl) {
      const slugMatch = website.wpApiBaseUrl.match(/\/api\/sandbox\/wp\/([^/]+)\//);
      if (slugMatch?.[1]) {
        sandboxPosts = await db
          .select()
          .from(schema.sandboxWpPosts)
          .where(eq(schema.sandboxWpPosts.siteSlug, slugMatch[1]));
      }
    }

    return NextResponse.json({
      website,
      client,
      hostingAccount,
      allHostingAccounts: hostingAccounts,
      domains,
      environments,
      monitoringConfig: monitoringCfg[0] ?? null,
      uptimeChecks,
      incidents,
      performanceRuns,
      activityLogs,
      aiTasks,
      users,
      sandboxPosts,
      vaultStatus: {
        human: describeVaultStatus(website.humanVaultRef),
        service: describeVaultStatus(website.serviceVaultRef),
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer"]);
    const { id } = await context.params;
    const websiteId = Number.parseInt(id, 10);

    const { website, client } = await assertWebsiteAccess(user, websiteId);
    const body = (await req.json()) as Record<string, unknown>;
    const db = getDb();

    const patch: Partial<typeof schema.websites.$inferInsert> = {
      updatedAt: new Date(),
    };
    const prov: Record<string, FieldProvenanceEntry> = { ...website.fieldProvenance };
    const nowIso = new Date().toISOString();

    const markManual = (field: string) => {
      prov[field] = {
        source: `Manual (${user.name})`,
        checkedAt: nowIso,
        status: "verified",
        manualLocked: true,
      };
    };

    if (typeof body.name === "string" && body.name.trim()) patch.name = body.name.trim();
    if (typeof body.platform === "string") {
      patch.platform = body.platform as typeof schema.websites.$inferInsert["platform"];
      markManual("platform");
    }
    if (typeof body.platformDetail === "string") {
      patch.platformDetail = body.platformDetail.trim();
      markManual("platformDetail");
    }
    if (typeof body.ownershipType === "string") {
      patch.ownershipType = body.ownershipType as typeof schema.websites.$inferInsert["ownershipType"];
    }
    if (body.hostingAccountId === null) {
      patch.hostingAccountId = null;
      patch.hostMatchStatus = "unmatched";
      markManual("hostingAccount");
    } else if (typeof body.hostingAccountId === "number" && Number.isFinite(body.hostingAccountId)) {
      const hostRows = await db
        .select({ id: schema.hostingAccounts.id })
        .from(schema.hostingAccounts)
        .where(eq(schema.hostingAccounts.id, body.hostingAccountId))
        .limit(1);
      if (!hostRows[0]) {
        return NextResponse.json({ error: "Selected hosting account does not exist" }, { status: 400 });
      }
      patch.hostingAccountId = body.hostingAccountId;
      patch.hostMatchStatus = "manual_verified";
      markManual("hostingAccount");
    }
    if (typeof body.adminUrl === "string") {
      patch.adminUrl = body.adminUrl.trim();
      markManual("adminUrl");
    }
    if (typeof body.registrarName === "string") {
      patch.registrarName = body.registrarName.trim();
      markManual("registrarName");
    }
    if (typeof body.registrarPortalUrl === "string") {
      patch.registrarPortalUrl = body.registrarPortalUrl.trim();
    }
    if (typeof body.dnsProvider === "string") {
      patch.dnsProvider = body.dnsProvider.trim();
      markManual("dnsProvider");
    }
    if (typeof body.publicEndpointIp === "string") {
      patch.publicEndpointIp = body.publicEndpointIp.trim();
      markManual("publicEndpointIp");
    }
    if (typeof body.originIp === "string") {
      patch.originIp = body.originIp.trim();
      markManual("originIp");
    }
    if (typeof body.humanVaultRef === "string") {
      const ref = body.humanVaultRef.trim();
      if (ref && !isOpaqueVaultRef(ref)) {
        return NextResponse.json(
          { error: "humanVaultRef must be an opaque reference (e.g. vault://... or 1pw://...)" },
          { status: 400 }
        );
      }
      patch.humanVaultRef = ref;
      patch.needsVaultLink = !ref;
    }
    if (typeof body.serviceVaultRef === "string") {
      const ref = body.serviceVaultRef.trim();
      if (ref && !isOpaqueVaultRef(ref)) {
        return NextResponse.json(
          { error: "serviceVaultRef must be an opaque reference (e.g. vault://... or 1pw://...)" },
          { status: 400 }
        );
      }
      patch.serviceVaultRef = ref;
    }
    if (typeof body.domainExpiryDate === "string") {
      patch.domainExpiryDate = body.domainExpiryDate ? new Date(body.domainExpiryDate) : null;
      markManual("domainExpiryDate");
    }
    if (typeof body.sslExpiryDate === "string") {
      patch.sslExpiryDate = body.sslExpiryDate ? new Date(body.sslExpiryDate) : null;
      markManual("sslExpiryDate");
    }
    if (typeof body.hostingExpiryDate === "string") {
      patch.hostingExpiryDate = body.hostingExpiryDate ? new Date(body.hostingExpiryDate) : null;
      patch.billingDataAvailable = Boolean(body.hostingExpiryDate);
      markManual("hostingExpiryDate");
    }
    if (typeof body.renewalOwnerId === "number") {
      patch.renewalOwnerId = body.renewalOwnerId;
    }
    if (typeof body.internalOwnerId === "number") {
      patch.internalOwnerId = body.internalOwnerId;
    }
    if (typeof body.wpApiBaseUrl === "string") {
      patch.wpApiBaseUrl = body.wpApiBaseUrl.trim();
    }
    if (typeof body.wpConnectorStatus === "string") {
      patch.wpConnectorStatus =
        body.wpConnectorStatus as typeof schema.websites.$inferInsert["wpConnectorStatus"];
    }

    const validLifecycles = new Set(["active", "client_left", "paused", "archived"]);
    const nextLifecycle =
      typeof body.lifecycleStatus === "string" && validLifecycles.has(body.lifecycleStatus)
        ? (body.lifecycleStatus as "active" | "client_left" | "paused" | "archived")
        : null;
    if (nextLifecycle) {
      patch.lifecycleStatus = nextLifecycle;
    }
    if (typeof body.lifecycleNote === "string") {
      patch.lifecycleNote = body.lifecycleNote.trim();
    }

    const workUpdateSummary =
      typeof body.workUpdateSummary === "string" ? body.workUpdateSummary.trim() : "";
    const hasSubstantiveWorkEdit =
      Boolean(workUpdateSummary) ||
      body.hostingAccountId !== undefined ||
      typeof body.adminUrl === "string" ||
      typeof body.dnsProvider === "string" ||
      typeof body.publicEndpointIp === "string" ||
      typeof body.originIp === "string" ||
      typeof body.humanVaultRef === "string" ||
      typeof body.domainExpiryDate === "string" ||
      typeof body.sslExpiryDate === "string" ||
      typeof body.hostingExpiryDate === "string";

    if (hasSubstantiveWorkEdit) {
      patch.lastWorkUpdateAt = new Date();
      if (workUpdateSummary) {
        patch.lastWorkSummary = workUpdateSummary;
      } else if (!website.lastWorkSummary) {
        patch.lastWorkSummary = `Updated site details (${user.name})`;
      }
    }

    patch.fieldProvenance = prov;

    const updated = await db
      .update(schema.websites)
      .set(patch)
      .where(eq(schema.websites.id, websiteId))
      .returning();

    if (nextLifecycle) {
      await db
        .update(schema.monitoringConfigs)
        .set({ isEnabled: nextLifecycle === "active" })
        .where(eq(schema.monitoringConfigs.websiteId, websiteId));
    }

    // Optionally update monitoring config if supplied
    if (body.monitoring && typeof body.monitoring === "object") {
      const mon = body.monitoring as {
        isEnabled?: boolean;
        uptimeIntervalMinutes?: number;
        failureThreshold?: number;
        performanceSchedule?: "daily" | "weekly" | "manual";
      };
      await db
        .update(schema.monitoringConfigs)
        .set({
          ...(typeof mon.isEnabled === "boolean" ? { isEnabled: mon.isEnabled } : {}),
          ...(typeof mon.uptimeIntervalMinutes === "number"
            ? { uptimeIntervalMinutes: Math.max(1, Math.min(1440, mon.uptimeIntervalMinutes)) }
            : {}),
          ...(typeof mon.failureThreshold === "number"
            ? { failureThreshold: Math.max(1, Math.min(10, mon.failureThreshold)) }
            : {}),
          ...(mon.performanceSchedule ? { performanceSchedule: mon.performanceSchedule } : {}),
        })
        .where(eq(schema.monitoringConfigs.websiteId, websiteId));
    }

    await logActivity({
      websiteId,
      clientId: client.id,
      actorUserId: user.id,
      actorLabel: user.name,
      eventType: nextLifecycle
        ? "lifecycle_change"
        : workUpdateSummary
        ? "work_update"
        : "field_change",
      summary: workUpdateSummary
        ? `Work update on ${website.canonicalDomain}: ${workUpdateSummary}`
        : nextLifecycle
        ? `Marked ${website.canonicalDomain} as ${nextLifecycle}`
        : `Updated website configuration for ${website.canonicalDomain}`,
      metadata: { updatedKeys: Object.keys(body) },
    });

    const probe = body.triggerProbe === true ? await runUptimeProbeForWebsite(websiteId) : null;
    const latestWebsite =
      probe !== null
        ? (
            await db
              .select()
              .from(schema.websites)
              .where(eq(schema.websites.id, websiteId))
              .limit(1)
          )[0] ?? updated[0]
        : updated[0];

    return NextResponse.json({ website: latestWebsite, probe });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin"]);
    const { id } = await context.params;
    const websiteId = Number.parseInt(id, 10);
    await assertWebsiteAccess(user, websiteId);

    const db = getDb();
    await db.delete(schema.websites).where(eq(schema.websites.id, websiteId));
    return NextResponse.json({ deleted: true });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
