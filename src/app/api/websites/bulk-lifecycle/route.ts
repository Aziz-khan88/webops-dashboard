import { NextResponse } from "next/server";
import { inArray } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import { logActivity } from "@/server/activity";
import { getDb, schema } from "@/server/db";
import type { LifecycleStatus } from "@/server/db/schema";
import { runUptimeProbeForWebsite } from "@/server/monitoring/engine";
import { assertRole, assertWebsiteAccess, requireUser } from "@/server/security/auth";

const VALID_LIFECYCLES = new Set<LifecycleStatus>(["active", "client_left", "paused", "archived"]);

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer"]);

    const body = (await req.json()) as {
      action?: "set_lifecycle" | "probe_selected";
      websiteIds?: unknown;
      lifecycleStatus?: unknown;
      lifecycleNote?: unknown;
    };

    const rawIds = Array.isArray(body.websiteIds) ? body.websiteIds : [];
    const websiteIds = Array.from(
      new Set(
        rawIds
          .map((v) => Number.parseInt(String(v), 10))
          .filter((n) => Number.isInteger(n) && n > 0)
      )
    );

    if (websiteIds.length === 0) {
      return NextResponse.json({ error: "Select at least one website." }, { status: 400 });
    }

    const db = getDb();

    if (body.action === "probe_selected") {
      const targetIds = websiteIds.slice(0, 25);
      for (const id of targetIds) {
        await assertWebsiteAccess(user, id);
      }

      let up = 0;
      let failed = 0;
      const results: Array<{ websiteId: number; outcome: string }> = [];

      for (let i = 0; i < targetIds.length; i += 5) {
        const batch = targetIds.slice(i, i + 5);
        const batchRes = await Promise.all(
          batch.map(async (id) => {
            try {
              const r = await runUptimeProbeForWebsite(id);
              return { websiteId: id, outcome: r.outcome };
            } catch {
              return { websiteId: id, outcome: "error" };
            }
          })
        );
        for (const r of batchRes) {
          results.push(r);
          if (r.outcome === "up") up++;
          else failed++;
        }
      }

      return NextResponse.json({
        probedCount: results.length,
        up,
        failed,
        results,
      });
    }

    const lifecycleStatus =
      typeof body.lifecycleStatus === "string" &&
      VALID_LIFECYCLES.has(body.lifecycleStatus as LifecycleStatus)
        ? (body.lifecycleStatus as LifecycleStatus)
        : null;

    if (!lifecycleStatus) {
      return NextResponse.json({ error: "Invalid lifecycleStatus value." }, { status: 400 });
    }

    const accessibleSites: Array<{ id: number; clientId: number; canonicalDomain: string }> = [];
    for (const id of websiteIds) {
      const { website } = await assertWebsiteAccess(user, id);
      accessibleSites.push({
        id: website.id,
        clientId: website.clientId,
        canonicalDomain: website.canonicalDomain,
      });
    }

    const now = new Date();
    const note = typeof body.lifecycleNote === "string" ? body.lifecycleNote.trim() : undefined;

    await db
      .update(schema.websites)
      .set({
        lifecycleStatus,
        ...(note !== undefined ? { lifecycleNote: note } : {}),
        updatedAt: now,
      })
      .where(inArray(schema.websites.id, accessibleSites.map((s) => s.id)));

    await db
      .update(schema.monitoringConfigs)
      .set({ isEnabled: lifecycleStatus === "active" })
      .where(inArray(schema.monitoringConfigs.websiteId, accessibleSites.map((s) => s.id)));

    for (const site of accessibleSites.slice(0, 20)) {
      await logActivity({
        websiteId: site.id,
        clientId: site.clientId,
        actorUserId: user.id,
        actorLabel: user.name,
        eventType: "lifecycle_change",
        summary: `Bulk marked ${site.canonicalDomain} as ${lifecycleStatus}`,
        metadata: { lifecycleStatus, bulkCount: accessibleSites.length },
      });
    }

    return NextResponse.json({
      updatedCount: accessibleSites.length,
      lifecycleStatus,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
