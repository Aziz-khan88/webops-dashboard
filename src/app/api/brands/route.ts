import { NextResponse } from "next/server";
import { inArray } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import { getDb, schema } from "@/server/db";
import { getAccessibleClients } from "@/server/queries/dashboard";
import { requireUser } from "@/server/security/auth";
import { getBrandMonitorOverview, normalizeTrustpilotTarget } from "@/server/brands/trustpilot";
import { getScraperEngineInfo } from "@/server/brands/scraperEngine";
import { getWorkspaceSecurityConfig } from "@/server/security/workspaceConfig";

export async function GET() {
  try {
    const user = await requireUser();
    const clients = await getAccessibleClients(user);
    const clientIds = clients.map((c) => c.id);

    const db = getDb();
    const [websites, monitor, schedulerRows] = await Promise.all([
      clientIds.length
        ? db
            .select({
              id: schema.websites.id,
              clientId: schema.websites.clientId,
              name: schema.websites.name,
              canonicalDomain: schema.websites.canonicalDomain,
              canonicalUrl: schema.websites.canonicalUrl,
              healthStatus: schema.websites.healthStatus,
              lifecycleStatus: schema.websites.lifecycleStatus,
              isDemo: schema.websites.isDemo,
            })
            .from(schema.websites)
            .where(inArray(schema.websites.clientId, clientIds))
        : [],
      getBrandMonitorOverview(clientIds),
      db
        .select()
        .from(schema.schedulerState)
        .where(
          inArray(schema.schedulerState.key, ["brand_daily_trustpilot", "brand_daily_social"])
        ),
    ]);

    const sitesByClient = new Map<number, typeof websites>();
    for (const s of websites) {
      const arr = sitesByClient.get(s.clientId) ?? [];
      arr.push(s);
      sitesByClient.set(s.clientId, arr);
    }

    const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;

    const brands = clients.map((c) => {
      const brandSites = (sitesByClient.get(c.id) ?? []).filter(
        (s) => (s.lifecycleStatus ?? "active") === "active"
      );
      const primarySite =
        brandSites.find((s) => !s.canonicalDomain.includes("/")) ?? brandSites[0] ?? null;

      const resolvedTp = normalizeTrustpilotTarget({
        trustpilotUrl: c.trustpilotUrl,
        trustpilotDomain: c.trustpilotDomain,
        fallbackDomain: primarySite?.canonicalDomain ?? "",
      });

      const socialLinks = monitor.socialByClient.get(c.id) ?? [];
      const latestRun = monitor.latestRunByClient.get(c.id) ?? null;
      const recentEvents = monitor.recentEventsByClient.get(c.id) ?? [];
      const reviewCounts = monitor.reviewCountsByClient.get(c.id) ?? { active: 0, removed: 0 };

      const recentAdded7d = recentEvents.filter(
        (e) =>
          (e.eventType === "added" || e.eventType === "reappeared") &&
          new Date(e.detectedAt).getTime() >= sevenDaysAgo
      ).length;
      const recentRemoved7d = recentEvents.filter(
        (e) => e.eventType === "removed" && new Date(e.detectedAt).getTime() >= sevenDaysAgo
      ).length;

      return {
        ...c,
        resolvedTrustpilotUrl: resolvedTp?.url ?? "",
        resolvedTrustpilotDomain: resolvedTp?.domain ?? "",
        websites: brandSites,
        socialLinks,
        socialSummary: {
          total: socialLinks.length,
          active: socialLinks.filter((l) => l.linkStatus === "active").length,
          restricted: socialLinks.filter((l) => l.linkStatus === "restricted").length,
          broken: socialLinks.filter((l) => l.linkStatus === "broken").length,
          activeRecent: socialLinks.filter((l) => l.activityStatus === "active_recent").length,
          stale: socialLinks.filter((l) => l.activityStatus === "stale").length,
        },
        trustpilot: {
          latestRun,
          reviewCounts,
          recentAdded7d,
          recentRemoved7d,
          recentEvents: recentEvents.slice(0, 6),
        },
      };
    });

    const scoredBrands = brands
      .map((b) => Number.parseFloat(b.trustpilot.latestRun?.trustScore ?? ""))
      .filter((n) => !Number.isNaN(n) && n > 0);
    const avgTrustScore =
      scoredBrands.length > 0
        ? (scoredBrands.reduce((a, b) => a + b, 0) / scoredBrands.length).toFixed(2)
        : null;

    const summary = {
      totalBrands: brands.length,
      inHouseCount: brands.filter((b) => b.recordType === "in_house").length,
      clientCount: brands.filter((b) => b.recordType === "client").length,
      totalSocialLinks: brands.reduce((acc, b) => acc + b.socialSummary.total, 0),
      brokenSocialLinks: brands.reduce((acc, b) => acc + b.socialSummary.broken, 0),
      activeRecentSocials: brands.reduce((acc, b) => acc + b.socialSummary.activeRecent, 0),
      avgTrustScore,
      totalTrustpilotReviews: brands.reduce(
        (acc, b) => acc + (b.trustpilot.latestRun?.totalReviews ?? b.trustpilot.reviewCounts.active),
        0
      ),
      addedReviews7d: brands.reduce((acc, b) => acc + b.trustpilot.recentAdded7d, 0),
      removedReviews7d: brands.reduce((acc, b) => acc + b.trustpilot.recentRemoved7d, 0),
      lastDailyTrustpilotAt:
        schedulerRows.find((r) => r.key === "brand_daily_trustpilot")?.lastRunAt ?? null,
      lastDailySocialAt:
        schedulerRows.find((r) => r.key === "brand_daily_social")?.lastRunAt ?? null,
    };

    const workspaceSec = await getWorkspaceSecurityConfig();

    return NextResponse.json({
      brands,
      summary,
      scraperEngine: {
        ...getScraperEngineInfo(),
        trustpilotApiConfigured: Boolean(workspaceSec.trustpilotApiKey),
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
