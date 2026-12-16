import { NextResponse } from "next/server";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import { getDb, schema } from "@/server/db";
import { runUptimeProbeForWebsite } from "@/server/monitoring/engine";
import { getAccessibleWebsites } from "@/server/queries/dashboard";
import { assertRole, requireUser } from "@/server/security/auth";

export async function GET() {
  try {
    const user = await requireUser();
    const sites = await getAccessibleWebsites(user);
    const siteIds = sites.map((s) => s.id);

    if (!siteIds.length) {
      return NextResponse.json({
        sites: [],
        incidents: [],
        recentChecks: [],
        performanceRuns: [],
        notifications: [],
      });
    }

    const db = getDb();
    const [incidents, recentChecks, performanceRuns, notifications, heartbeatRows] =
      await Promise.all([
        db
          .select()
          .from(schema.incidents)
          .where(inArray(schema.incidents.websiteId, siteIds))
          .orderBy(desc(schema.incidents.confirmedAt))
          .limit(30),
        db
          .select()
          .from(schema.uptimeChecks)
          .where(inArray(schema.uptimeChecks.websiteId, siteIds))
          .orderBy(desc(schema.uptimeChecks.checkedAt))
          .limit(40),
        db
          .select()
          .from(schema.performanceRuns)
          .where(inArray(schema.performanceRuns.websiteId, siteIds))
          .orderBy(desc(schema.performanceRuns.checkedAt))
          .limit(30),
        db.select().from(schema.notifications).orderBy(desc(schema.notifications.createdAt)).limit(30),
        db
          .select()
          .from(schema.schedulerState)
          .where(eq(schema.schedulerState.key, "heartbeat"))
          .limit(1),
      ]);

    const siteMap = new Map(sites.map((s) => [s.id, s]));
    const activeSites = sites.filter((s) => s.lifecycleStatus === "active");
    const visibleNotifs = notifications.filter((n) => !n.websiteId || siteMap.has(n.websiteId));

    return NextResponse.json({
      sites,
      activeSitesCount: activeSites.length,
      lifecycleCounts: {
        active: activeSites.length,
        clientLeft: sites.filter((s) => s.lifecycleStatus === "client_left").length,
        paused: sites.filter((s) => s.lifecycleStatus === "paused").length,
        archived: sites.filter((s) => s.lifecycleStatus === "archived").length,
        likelyLeft: activeSites.filter((s) => s.likelyClientLeft).length,
      },
      lastWorkerTick: heartbeatRows[0]?.lastRunAt ?? null,
      incidents: incidents.map((inc) => ({ ...inc, website: siteMap.get(inc.websiteId) ?? null })),
      recentChecks: recentChecks.map((c) => ({ ...c, website: siteMap.get(c.websiteId) ?? null })),
      performanceRuns: performanceRuns.map((p) => ({ ...p, website: siteMap.get(p.websiteId) ?? null })),
      notifications: visibleNotifs,
      recentAlerts: visibleNotifs
        .filter((n) => n.category === "incident" || n.category === "recovery")
        .slice(0, 12),
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer"]);
    const sites = await getAccessibleWebsites(user);
    const accessibleMap = new Map(sites.map((s) => [s.id, s]));

    let requestedIds: number[] = [];
    try {
      const body = (await req.json()) as { websiteIds?: unknown };
      if (Array.isArray(body?.websiteIds)) {
        requestedIds = body.websiteIds
          .map((v) => Number.parseInt(String(v), 10))
          .filter((n) => Number.isInteger(n) && accessibleMap.has(n))
          .slice(0, 25);
      }
    } catch {
      requestedIds = [];
    }

    let ids: number[] = requestedIds;
    if (ids.length === 0) {
      const siteIds = sites
        .filter((s) => !s.isDemo && s.lifecycleStatus === "active")
        .map((s) => s.id);
      if (!siteIds.length) {
        return NextResponse.json({ scanned: 0, up: 0, failed: 0 });
      }

      const db = getDb();
      const dueRows = await db
        .select({ websiteId: schema.monitoringConfigs.websiteId })
        .from(schema.monitoringConfigs)
        .where(
          and(
            inArray(schema.monitoringConfigs.websiteId, siteIds),
            eq(schema.monitoringConfigs.isEnabled, true)
          )
        )
        .orderBy(sql`${schema.monitoringConfigs.lastCheckAt} ASC NULLS FIRST`)
        .limit(20);
      ids = dueRows.map((r) => r.websiteId);
    }

    let up = 0;
    let failed = 0;

    for (let i = 0; i < ids.length; i += 6) {
      const batch = ids.slice(i, i + 6);
      const results = await Promise.all(
        batch.map(async (id) => {
          try {
            return await runUptimeProbeForWebsite(id);
          } catch {
            return null;
          }
        })
      );
      for (const r of results) {
        if (!r) {
          failed++;
        } else if (r.outcome === "up") {
          up++;
        } else {
          failed++;
        }
      }
    }

    return NextResponse.json({ scanned: ids.length, up, failed });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
