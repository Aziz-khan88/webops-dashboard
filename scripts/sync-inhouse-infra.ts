import http from "node:http";
import https from "node:https";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "../src/server/db";
import { runMigrations } from "../src/server/db/migrate";

function requestJsonOnce(urlStr: string, timeoutMs = 3500): Promise<unknown | null> {
  return new Promise((resolve) => {
    const parsed = new URL(urlStr);
    const mod = parsed.protocol === "http:" ? http : https;
    const req = mod.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === "http:" ? 80 : 443),
        path: `${parsed.pathname}${parsed.search}`,
        method: "GET",
        timeout: timeoutMs,
        headers: { accept: "application/dns-json" },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          if (res.statusCode !== 200) {
            resolve(null);
            return;
          }
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch {
            resolve(null);
          }
        });
      }
    );
    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
    req.on("error", () => resolve(null));
    req.end();
  });
}

async function resolveDnsA(domain: string): Promise<string> {
  const cleanHost = domain.replace(/\/.*$/, "").trim();
  if (!cleanHost || cleanHost.includes(" ")) return "";
  const encoded = encodeURIComponent(cleanHost);
  for (const url of [
    `https://1.1.1.1/dns-query?name=${encoded}&type=A`,
    `https://8.8.8.8/resolve?name=${encoded}&type=A`,
  ]) {
    const data = (await requestJsonOnce(url, 3500)) as {
      Answer?: Array<{ type?: number; data?: string }>;
    } | null;
    const ip = (data?.Answer ?? []).find(
      (a) => a.type === 1 && typeof a.data === "string" && /^\d{1,3}(\.\d{1,3}){3}$/.test(a.data)
    )?.data;
    if (ip) return ip;
  }
  return "";
}

async function runPool<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const cur = idx++;
      results[cur] = await fn(items[cur]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, worker));
  return results;
}

async function main() {
  await runMigrations();
  const db = getDb();
  const now = new Date();

  let mergedDuplicates = 0;
  let normalizedWww = 0;
  let envsCreated = 0;
  let envsUpdated = 0;
  let hostsLinked = 0;
  let ipsBackfilled = 0;

  // 1. Merge duplicate www. Vercel sites into canonical apex domains
  const mergePairs: Array<[string, string]> = [
    ["www.bookwritingexperts.com", "bookwritingexperts.com"],
    ["www.ichibaanlogic.com", "ichibaanlogic.com"],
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

        const hasAmplifyProd = apexEnvs.some(
          (e) => e.providerType === "aws_amplify" && e.envType === "production"
        );

        for (const wEnv of wwwEnvs) {
          const dup = apexEnvs.some(
            (e) => e.providerType === wEnv.providerType && e.repoUrl === wEnv.repoUrl
          );
          if (!dup) {
            const targetEnvType: "production" | "staging" | "preview" =
              hasAmplifyProd && wEnv.envType === "production" ? "preview" : wEnv.envType;
            await tx.insert(schema.websiteEnvironments).values({
              websiteId: apexSite.id,
              envType: targetEnvType,
              url: wEnv.url,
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
            envsCreated++;
          }
        }

        const apexPatch: Partial<typeof schema.websites.$inferInsert> = { updatedAt: now };
        if (!apexSite.hostingAccountId && wwwSite.hostingAccountId) {
          apexPatch.hostingAccountId = wwwSite.hostingAccountId;
          apexPatch.hostMatchStatus = "matched";
          apexPatch.platform = "custom";
        }
        if (!apexSite.publicEndpointIp && wwwSite.publicEndpointIp) {
          apexPatch.publicEndpointIp = wwwSite.publicEndpointIp;
        }
        await tx.update(schema.websites).set(apexPatch).where(eq(schema.websites.id, apexSite.id));

        // Repoint tasks, incidents, activity logs so zero history is lost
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
        await tx.delete(schema.websiteEnvironments).where(eq(schema.websiteEnvironments.websiteId, wwwSite.id));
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

  // Normalize standalone www. Vercel sites to canonical apex domains
  const normalizePairs: Array<[string, string]> = [
    ["www.explainervideosllc.com", "explainervideosllc.com"],
    ["www.faisalyousufiportfolio.com", "faisalyousufiportfolio.com"],
  ];

  for (const [wwwDomain, apexDomain] of normalizePairs) {
    const [wwwSite] = await db
      .select()
      .from(schema.websites)
      .where(eq(schema.websites.canonicalDomain, wwwDomain))
      .limit(1);
    const [existingApex] = await db
      .select()
      .from(schema.websites)
      .where(eq(schema.websites.canonicalDomain, apexDomain))
      .limit(1);

    if (wwwSite && !existingApex) {
      await db.transaction(async (tx) => {
        await tx
          .update(schema.websites)
          .set({
            canonicalDomain: apexDomain,
            canonicalUrl: `https://${apexDomain}`,
            updatedAt: now,
          })
          .where(eq(schema.websites.id, wwwSite.id));

        await tx
          .update(schema.websiteDomains)
          .set({ isCanonical: false, isConfirmedAlias: true })
          .where(
            and(
              eq(schema.websiteDomains.websiteId, wwwSite.id),
              eq(schema.websiteDomains.domain, wwwDomain)
            )
          );

        await tx
          .insert(schema.websiteDomains)
          .values({
            websiteId: wwwSite.id,
            domain: apexDomain,
            isCanonical: true,
            isConfirmedAlias: false,
          })
          .onConflictDoNothing();
      });
      normalizedWww++;
    }
  }

  // 2. Lookup hosting accounts cleanly
  const allHosts = await db.select().from(schema.hostingAccounts);
  const findHost = (needle: string) =>
    allHosts.find(
      (h) =>
        h.displayName.toLowerCase().includes(needle) ||
        h.accountIdentifier.toLowerCase().includes(needle)
    );

  const awsAmplifyHost = findHost("amplify");
  const awsEc2Host = findHost("ec2");
  const vercelHost = findHost("vercel");
  const whmHost = findHost("pulse force whm");

  // Backfill seoresultspro.com EC2 environment & IP
  const [seoSite] = await db
    .select()
    .from(schema.websites)
    .where(eq(schema.websites.canonicalDomain, "seoresultspro.com"))
    .limit(1);
  if (seoSite) {
    await db
      .update(schema.websites)
      .set({
        publicEndpointIp: seoSite.publicEndpointIp || "35.170.62.33",
        originIp: "35.170.62.33",
        ...(awsEc2Host ? { hostingAccountId: awsEc2Host.id, hostMatchStatus: "matched" } : {}),
        updatedAt: now,
      })
      .where(eq(schema.websites.id, seoSite.id));

    const existing = await db
      .select()
      .from(schema.websiteEnvironments)
      .where(eq(schema.websiteEnvironments.websiteId, seoSite.id));
    if (!existing.some((e) => e.awsService === "AWS EC2")) {
      await db.insert(schema.websiteEnvironments).values({
        websiteId: seoSite.id,
        envType: "production",
        url: seoSite.canonicalUrl,
        repoUrl: "",
        providerType: "manual",
        providerProjectId: "Ubuntu-1 (2GB RAM · 2 vCPUs · 60GB SSD)",
        accountOrTeam: "aws-inhouse-529088278614",
        awsService: "AWS EC2",
        awsRegion: "us-east-1a",
        declaredBranch: "main",
        deploymentStatus: "ready",
        deploymentPortalUrl: "https://console.aws.amazon.com/ec2/",
        connectionStatus: "connected",
        lastSyncedAt: now,
      });
      envsCreated++;
    }
  }

  // Backfill bambuspamassage.com EC2 environment
  const [bambuSite] = await db
    .select()
    .from(schema.websites)
    .where(eq(schema.websites.canonicalDomain, "bambuspamassage.com"))
    .limit(1);
  if (bambuSite) {
    await db
      .update(schema.websites)
      .set({
        originIp: "52.55.158.243",
        updatedAt: now,
      })
      .where(eq(schema.websites.id, bambuSite.id));

    const existing = await db
      .select()
      .from(schema.websiteEnvironments)
      .where(eq(schema.websiteEnvironments.websiteId, bambuSite.id));
    if (!existing.some((e) => e.awsService === "AWS EC2")) {
      await db.insert(schema.websiteEnvironments).values({
        websiteId: bambuSite.id,
        envType: "production",
        url: bambuSite.canonicalUrl,
        repoUrl: "",
        providerType: "manual",
        providerProjectId: "Client-Bambu (4GB RAM · 2 vCPUs · 80GB SSD)",
        accountOrTeam: "aws-inhouse-529088278614",
        awsService: "AWS EC2",
        awsRegion: "us-east-1a",
        declaredBranch: "main",
        deploymentStatus: "ready",
        deploymentPortalUrl: "https://console.aws.amazon.com/ec2/",
        connectionStatus: "connected",
        lastSyncedAt: now,
      });
      envsCreated++;
    }
  }

  // Normalize parraid.com Lightsail env & IP
  const [parraidSite] = await db
    .select()
    .from(schema.websites)
    .where(eq(schema.websites.canonicalDomain, "parraid.com"))
    .limit(1);
  if (parraidSite) {
    await db
      .update(schema.websites)
      .set({
        publicEndpointIp: parraidSite.publicEndpointIp || "44.198.196.46",
        originIp: "44.198.196.46",
        ...(awsEc2Host ? { hostingAccountId: awsEc2Host.id, hostMatchStatus: "matched" } : {}),
        updatedAt: now,
      })
      .where(eq(schema.websites.id, parraidSite.id));

    const parraidEnvs = await db
      .select()
      .from(schema.websiteEnvironments)
      .where(eq(schema.websiteEnvironments.websiteId, parraidSite.id));
    for (const pe of parraidEnvs) {
      await db
        .update(schema.websiteEnvironments)
        .set({
          awsService: "AWS Lightsail",
          awsRegion: "us-east-1a (Virginia, Zone A)",
          accountOrTeam: "aws-inhouse-529088278614",
          connectionStatus: "connected",
          deploymentStatus: "ready",
          lastSyncedAt: now,
        })
        .where(eq(schema.websiteEnvironments.id, pe.id));
      envsUpdated++;
    }
  }

  // Enrich all existing Vercel & Direct HTML Upload Amplify environments
  const allEnvs = await db.select().from(schema.websiteEnvironments);
  for (const env of allEnvs) {
    const updates: Partial<typeof schema.websiteEnvironments.$inferInsert> = {};
    if (env.providerType === "vercel") {
      if (!env.awsService) updates.awsService = "Vercel Edge";
      if (!env.awsRegion) updates.awsRegion = "iad1 (Global Edge)";
      if (env.connectionStatus !== "connected") updates.connectionStatus = "connected";
    }
    if (env.providerType === "aws_amplify" && !env.repoUrl && !env.declaredBranch) {
      updates.declaredBranch = "direct-upload";
    }
    if (Object.keys(updates).length > 0) {
      await db
        .update(schema.websiteEnvironments)
        .set(updates)
        .where(eq(schema.websiteEnvironments.id, env.id));
      envsUpdated++;
    }
  }

  // Ensure form.pulse-force.com has Vercel Edge env
  const [formSite] = await db
    .select()
    .from(schema.websites)
    .where(eq(schema.websites.canonicalDomain, "form.pulse-force.com"))
    .limit(1);
  if (formSite) {
    const existing = await db
      .select()
      .from(schema.websiteEnvironments)
      .where(eq(schema.websiteEnvironments.websiteId, formSite.id));
    if (existing.length === 0) {
      await db.insert(schema.websiteEnvironments).values({
        websiteId: formSite.id,
        envType: "production",
        url: formSite.canonicalUrl,
        repoUrl: "",
        providerType: "vercel",
        providerProjectId: "form.pulse-force.com",
        accountOrTeam: "dev.hk@inhousedept.com",
        awsService: "Vercel Edge",
        awsRegion: "iad1 (Global Edge)",
        declaredBranch: "main",
        deploymentStatus: "ready",
        deploymentPortalUrl: "https://vercel.com/crystallite-pro",
        connectionStatus: "connected",
        lastSyncedAt: now,
      });
      envsCreated++;
    }
    if (!formSite.hostingAccountId && vercelHost) {
      await db
        .update(schema.websites)
        .set({ hostingAccountId: vercelHost.id, hostMatchStatus: "matched" })
        .where(eq(schema.websites.id, formSite.id));
      hostsLinked++;
    }
  }

  // 3. Enrich Pulse Force WHM/cPanel & Route 53-only sites
  const allSites = await db.select().from(schema.websites);
  const envSiteIds = new Set(
    (await db.select({ websiteId: schema.websiteEnvironments.websiteId }).from(schema.websiteEnvironments)).map(
      (r) => r.websiteId
    )
  );

  for (const s of allSites) {
    const isWhmSubdomain =
      s.canonicalDomain.endsWith(".pulse-force.com") &&
      !s.canonicalDomain.includes("/") &&
      s.canonicalDomain !== "form.pulse-force.com";

    if (isWhmSubdomain) {
      const sitePatch: Partial<typeof schema.websites.$inferInsert> = {};
      if (!s.originIp) sitePatch.originIp = "192.154.224.16";
      if (!s.hostingAccountId && whmHost) {
        sitePatch.hostingAccountId = whmHost.id;
        sitePatch.hostMatchStatus = "matched";
        hostsLinked++;
      }
      if (Object.keys(sitePatch).length > 0) {
        await db.update(schema.websites).set(sitePatch).where(eq(schema.websites.id, s.id));
      }

      if (!envSiteIds.has(s.id)) {
        const isStaging = /^(staging|qa|wp|crojungle|dev360|laravel)/i.test(s.canonicalDomain);
        await db.insert(schema.websiteEnvironments).values({
          websiteId: s.id,
          envType: isStaging ? "staging" : "production",
          url: s.canonicalUrl,
          repoUrl: "",
          providerType: "manual",
          providerProjectId: s.canonicalDomain,
          accountOrTeam: "pulse-force-whm",
          awsService: "WHM / cPanel Cluster",
          awsRegion: "US Dedicated (192.154.224.16)",
          declaredBranch: isStaging ? "staging" : "production",
          deploymentStatus: "manual",
          deploymentPortalUrl: "https://staging2.pulse-force.com:2087/",
          connectionStatus: "connected",
          lastSyncedAt: now,
        });
        envSiteIds.add(s.id);
        envsCreated++;
      }
    } else if (s.dnsProvider === "AWS Route 53" && !s.hostingAccountId && awsAmplifyHost) {
      await db
        .update(schema.websites)
        .set({
          hostingAccountId: awsAmplifyHost.id,
          hostMatchStatus: "matched",
          updatedAt: now,
        })
        .where(eq(schema.websites.id, s.id));
      hostsLinked++;
    }
  }

  // 4. Live DNS A-record IP backfill for in-house or Sheet 2 sites missing publicEndpointIp
  const allClients = await db.select().from(schema.clients);
  const inHouseClientIds = new Set(allClients.filter((c) => c.recordType === "in_house").map((c) => c.id));
  const refreshedSites = await db.select().from(schema.websites);
  const missingIpTargets = refreshedSites.filter((s) => {
    if (s.publicEndpointIp || s.canonicalDomain.includes("/")) return false;
    const importSrc = s.fieldProvenance?.importSource?.source ?? "";
    return inHouseClientIds.has(s.clientId) || importSrc.includes("Sheet 2");
  });

  await runPool(missingIpTargets, 12, async (site) => {
    const ip = await resolveDnsA(site.canonicalDomain);
    if (ip) {
      await db
        .update(schema.websites)
        .set({ publicEndpointIp: ip, updatedAt: new Date() })
        .where(eq(schema.websites.id, site.id));
      ipsBackfilled++;
    }
  });

  console.log(
    `[OpsPulse In-House Infra Sync] Done! mergedDuplicates=${mergedDuplicates} | normalizedWww=${normalizedWww} | envsCreated=${envsCreated} | envsUpdated=${envsUpdated} | hostsLinked=${hostsLinked} | ipsBackfilled=${ipsBackfilled} (checked ${missingIpTargets.length} domains)`
  );

  const g = globalThis as typeof globalThis & { __opsPulsePglite?: { close?: () => Promise<void> } };
  await g.__opsPulsePglite?.close?.();
  process.exit(0);
}

main().catch(async (err) => {
  console.error("[OpsPulse In-House Infra Sync] Failed:", err);
  const g = globalThis as typeof globalThis & { __opsPulsePglite?: { close?: () => Promise<void> } };
  await g.__opsPulsePglite?.close?.().catch(() => {});
  process.exit(1);
});
