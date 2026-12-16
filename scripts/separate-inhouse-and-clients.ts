import { eq, inArray } from "drizzle-orm";
import { getDb, schema } from "../src/server/db";
import { runMigrations } from "../src/server/db/migrate";

const CONFIRMED_BRAND_DOMAINS = new Set([
  "cloudstudiosinc.com",
  "explainervideosinc.com",
  "explainervideosllc.com",
  "app.creativelogodesigns.io",
]);

function isTrueInHouseSite(site: typeof schema.websites.$inferSelect): boolean {
  if (site.canonicalDomain.includes("/")) return false;
  if (CONFIRMED_BRAND_DOMAINS.has(site.canonicalDomain)) return true;
  const importSrc = site.fieldProvenance?.importSource?.source ?? "";
  const cloudSpec = site.fieldProvenance?.cloudSpec?.source ?? "";
  if (
    /Sheet 2:\s*(Website On Amplify|Vercel|Domain On Aws|SSL|Extra Resources)/i.test(importSrc)
  ) {
    return true;
  }
  if (/Sheet 2:\s*Private Instance/i.test(importSrc) && /Use:\s*Brand/i.test(cloudSpec)) {
    return true;
  }
  return false;
}

async function main() {
  await runMigrations();
  const db = getDb();
  const now = new Date();

  let mergedDuplicates = 0;
  let promotedBrands = 0;
  let movedStagingSites = 0;
  let movedClientSites = 0;
  let companyManagedNormalized = 0;

  // A. Merge remaining www. duplicate brand sites into their canonical apex records
  const mergePairs: Array<[string, string]> = [
    ["www.explainervideosllc.com", "explainervideosllc.com"],
    ["www.parraid.com", "parraid.com"],
  ];

  for (const [wwwDomain, apexDomain] of mergePairs) {
    const [wwwSite] = await db
      .select()
      .from(schema.websites)
      .where(eq(schema.websites.canonicalDomain, wwwDomain))
      .limit(1);
    const [apexSite] = await db
      .select()
      .from(schema.websites)
      .where(eq(schema.websites.canonicalDomain, apexDomain))
      .limit(1);

    if (wwwSite && apexSite) {
      await db.transaction(async (tx) => {
        const wwwEnvs = await tx
          .select()
          .from(schema.websiteEnvironments)
          .where(eq(schema.websiteEnvironments.websiteId, wwwSite.id));
        const apexEnvs = await tx
          .select()
          .from(schema.websiteEnvironments)
          .where(eq(schema.websiteEnvironments.websiteId, apexSite.id));

        for (const wEnv of wwwEnvs) {
          const dup = apexEnvs.some(
            (e) => e.providerType === wEnv.providerType && e.repoUrl === wEnv.repoUrl
          );
          if (!dup) {
            await tx.insert(schema.websiteEnvironments).values({
              websiteId: apexSite.id,
              envType: apexEnvs.some((e) => e.envType === "production") ? "preview" : wEnv.envType,
              url: apexSite.canonicalUrl,
              repoUrl: wEnv.repoUrl,
              providerType: wEnv.providerType,
              providerProjectId: wEnv.providerProjectId,
              accountOrTeam: wEnv.accountOrTeam,
              awsService: wEnv.awsService || (wEnv.providerType === "vercel" ? "Vercel Edge" : ""),
              awsRegion: wEnv.awsRegion || (wEnv.providerType === "vercel" ? "iad1 (Global Edge)" : ""),
              declaredBranch: wEnv.declaredBranch || "main",
              liveCommitSha: wEnv.liveCommitSha,
              liveCommitVerified: wEnv.liveCommitVerified,
              lastDeployedAt: wEnv.lastDeployedAt,
              deploymentStatus: wEnv.deploymentStatus,
              deploymentPortalUrl: wEnv.deploymentPortalUrl,
              connectionStatus: wEnv.connectionStatus,
              lastSyncedAt: now,
            });
          }
        }

        const apexPatch: Partial<typeof schema.websites.$inferInsert> = { updatedAt: now };
        if ((!apexSite.hostingAccountId || wwwSite.hostingAccountId) && wwwDomain === "www.explainervideosllc.com") {
          if (wwwSite.hostingAccountId) {
            apexPatch.hostingAccountId = wwwSite.hostingAccountId;
            apexPatch.hostMatchStatus = "matched";
            apexPatch.platform = "custom";
          }
        } else if (!apexSite.hostingAccountId && wwwSite.hostingAccountId) {
          apexPatch.hostingAccountId = wwwSite.hostingAccountId;
          apexPatch.hostMatchStatus = "matched";
        }
        if (!apexSite.publicEndpointIp && wwwSite.publicEndpointIp) {
          apexPatch.publicEndpointIp = wwwSite.publicEndpointIp;
        }
        await tx.update(schema.websites).set(apexPatch).where(eq(schema.websites.id, apexSite.id));

        await tx
          .update(schema.aiTasks)
          .set({ websiteId: apexSite.id })
          .where(eq(schema.aiTasks.websiteId, wwwSite.id));
        await tx
          .update(schema.incidents)
          .set({ websiteId: apexSite.id })
          .where(eq(schema.incidents.websiteId, wwwSite.id));
        await tx
          .update(schema.activityLogs)
          .set({ websiteId: apexSite.id })
          .where(eq(schema.activityLogs.websiteId, wwwSite.id));

        await tx.delete(schema.websiteDomains).where(eq(schema.websiteDomains.websiteId, wwwSite.id));
        await tx
          .delete(schema.websiteEnvironments)
          .where(eq(schema.websiteEnvironments.websiteId, wwwSite.id));
        await tx.delete(schema.uptimeChecks).where(eq(schema.uptimeChecks.websiteId, wwwSite.id));
        await tx.delete(schema.performanceRuns).where(eq(schema.performanceRuns.websiteId, wwwSite.id));
        await tx.delete(schema.monitoringConfigs).where(eq(schema.monitoringConfigs.websiteId, wwwSite.id));
        await tx.delete(schema.notifications).where(eq(schema.notifications.websiteId, wwwSite.id));
        await tx.delete(schema.websites).where(eq(schema.websites.id, wwwSite.id));

        await tx
          .insert(schema.websiteDomains)
          .values({
            websiteId: apexSite.id,
            domain: wwwDomain,
            isCanonical: false,
            isConfirmedAlias: true,
          })
          .onConflictDoNothing();
      });
      mergedDuplicates++;
    }
  }

  // B. Promote genuine AWS Route 53 company brand records to in_house
  const promoteSlugs = ["leadzexperts", "nft-nftk"];
  const promoRows = await db
    .select()
    .from(schema.clients)
    .where(inArray(schema.clients.slug, promoteSlugs));
  for (const row of promoRows) {
    if (row.recordType !== "in_house" || row.accessGroup !== "inhouse_brands") {
      await db
        .update(schema.clients)
        .set({
          recordType: "in_house",
          accessGroup: "inhouse_brands",
          updatedAt: now,
        })
        .where(eq(schema.clients.id, row.id));
      promotedBrands++;
    }
  }

  // C. Separate mixed client sites & client staging subpaths out of in_house brands
  const allClients = await db.select().from(schema.clients);
  const clientById = new Map(allClients.map((c) => [c.id, c]));
  const clientBySlug = new Map(allClients.map((c) => [c.slug, c]));

  async function ensureClientPortfolio(spec: {
    slug: string;
    name: string;
    niche: string;
    audience: string;
    internalOwnerId: number | null;
  }): Promise<number> {
    const existing = clientBySlug.get(spec.slug);
    if (existing) {
      if (existing.recordType !== "client") {
        await db
          .update(schema.clients)
          .set({ recordType: "client", accessGroup: "core_engineering", updatedAt: now })
          .where(eq(schema.clients.id, existing.id));
      }
      return existing.id;
    }
    const inserted = await db
      .insert(schema.clients)
      .values({
        name: spec.name,
        slug: spec.slug,
        recordType: "client",
        niche: spec.niche,
        audience: spec.audience,
        internalOwnerId: spec.internalOwnerId,
        accessGroup: "core_engineering",
        isRestricted: false,
      })
      .returning();
    clientBySlug.set(spec.slug, inserted[0]);
    clientById.set(inserted[0].id, inserted[0]);
    return inserted[0].id;
  }

  const allSites = await db.select().from(schema.websites);

  const stagingMoves: number[] = [];
  const clientMovesByBrand = new Map<number, number[]>();
  const remainingInHouseIds: number[] = [];

  for (const site of allSites) {
    const parentBrand = clientById.get(site.clientId);
    if (!parentBrand || parentBrand.recordType !== "in_house") continue;

    if (site.canonicalDomain.includes("/")) {
      stagingMoves.push(site.id);
    } else if (!isTrueInHouseSite(site)) {
      const list = clientMovesByBrand.get(parentBrand.id) ?? [];
      list.push(site.id);
      clientMovesByBrand.set(parentBrand.id, list);
    } else {
      remainingInHouseIds.push(site.id);
    }
  }

  if (stagingMoves.length > 0) {
    const stagingPortfolioId = await ensureClientPortfolio({
      slug: "client-staging-pulse-force",
      name: "Client Staging Sites (Pulse Force WHM)",
      niche: "Client WordPress Staging Installs",
      audience: "Agency Client Reviews",
      internalOwnerId: allClients[0]?.internalOwnerId ?? null,
    });
    await db
      .update(schema.websites)
      .set({ clientId: stagingPortfolioId, updatedAt: now })
      .where(inArray(schema.websites.id, stagingMoves));
    movedStagingSites = stagingMoves.length;
  }

  for (const [brandId, siteIds] of clientMovesByBrand.entries()) {
    const brand = clientById.get(brandId)!;
    const clientPortfolioId = await ensureClientPortfolio({
      slug: `clients-${brand.slug}`,
      name: `${brand.name} — Client Sites`,
      niche: `Client Websites (${brand.name})`,
      audience: "External Client Customers",
      internalOwnerId: brand.internalOwnerId,
    });
    await db
      .update(schema.websites)
      .set({ clientId: clientPortfolioId, updatedAt: now })
      .where(inArray(schema.websites.id, siteIds));
    movedClientSites += siteIds.length;
  }

  if (remainingInHouseIds.length > 0) {
    const remainingSites = await db
      .select()
      .from(schema.websites)
      .where(inArray(schema.websites.id, remainingInHouseIds));
    const toNormalize = remainingSites
      .filter((s) => s.ownershipType !== "company_managed")
      .map((s) => s.id);
    if (toNormalize.length > 0) {
      await db
        .update(schema.websites)
        .set({ ownershipType: "company_managed", updatedAt: now })
        .where(inArray(schema.websites.id, toNormalize));
      companyManagedNormalized = toNormalize.length;
    }
  }

  // Final verification summary
  const finalClients = await db.select().from(schema.clients);
  const finalInHouseClientIds = new Set(
    finalClients.filter((c) => c.recordType === "in_house").map((c) => c.id)
  );
  const finalSites = await db.select().from(schema.websites);
  const inHouseSitesCount = finalSites.filter((s) => finalInHouseClientIds.has(s.clientId)).length;
  const clientSitesCount = finalSites.length - inHouseSitesCount;
  const inHouseBrandsCount = finalInHouseClientIds.size;
  const clientPortfoliosCount = finalClients.length - inHouseBrandsCount;

  console.log(
    `[OpsPulse Separate] Complete! inHouseBrandsCount=${inHouseBrandsCount} | inHouseSitesCount=${inHouseSitesCount} | clientPortfoliosCount=${clientPortfoliosCount} | clientSitesCount=${clientSitesCount} | movedClientSites=${movedClientSites} | movedStagingSites=${movedStagingSites} | mergedDuplicates=${mergedDuplicates} | promotedBrands=${promotedBrands} | companyManagedNormalized=${companyManagedNormalized}`
  );

  const g = globalThis as typeof globalThis & { __opsPulsePglite?: { close?: () => Promise<void> } };
  await g.__opsPulsePglite?.close?.();
  process.exit(0);
}

main().catch(async (err) => {
  console.error("[OpsPulse Separate] Failed:", err);
  const g = globalThis as typeof globalThis & { __opsPulsePglite?: { close?: () => Promise<void> } };
  await g.__opsPulsePglite?.close?.().catch(() => {});
  process.exit(1);
});
