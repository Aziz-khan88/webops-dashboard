import { and, asc, eq, isNotNull, lt, lte, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import { runWebsiteDiscovery, matchCompanyHosting } from "@/server/onboarding/discovery";
import {
  runAllEnabledUptimeProbes,
  runPerformanceCheckForWebsite,
  runUptimeProbeForWebsite,
  scanRenewalsForWebsite,
} from "@/server/monitoring/engine";
import { syncEnvironmentDeployment } from "@/server/integrations/deployments";
import { executeWpAiTask } from "@/server/integrations/wordpress";
import { scrapeAndCheckBrandSocials } from "@/server/brands/socialScraper";
import { runTrustpilotCheckForBrand } from "@/server/brands/trustpilot";
import { pruneExpiredRateLimits } from "@/server/security/rateLimit";
import { redactSecrets } from "@/server/security/redaction";

export type JobType = typeof schema.backgroundJobs.$inferInsert["jobType"];

export async function enqueueJob(input: {
  jobType: JobType;
  payload: Record<string, unknown>;
  dedupeKey?: string;
  runAfter?: Date;
}): Promise<typeof schema.backgroundJobs.$inferSelect> {
  const db = getDb();
  const sanitizedPayload = redactSecrets(input.payload);

  if (input.dedupeKey) {
    const existing = await db
      .select()
      .from(schema.backgroundJobs)
      .where(
        and(
          eq(schema.backgroundJobs.dedupeKey, input.dedupeKey),
          or(
            eq(schema.backgroundJobs.status, "queued"),
            eq(schema.backgroundJobs.status, "running")
          )
        )
      )
      .limit(1);

    if (existing[0]) {
      return existing[0];
    }
  }

  const inserted = await db
    .insert(schema.backgroundJobs)
    .values({
      jobType: input.jobType,
      payload: sanitizedPayload,
      dedupeKey: input.dedupeKey ?? "",
      status: "queued",
      runAfter: input.runAfter ?? new Date(),
    })
    .returning();

  return inserted[0];
}

async function executeJobRecord(job: typeof schema.backgroundJobs.$inferSelect): Promise<Record<string, unknown>> {
  const payload = job.payload as Record<string, unknown>;

  switch (job.jobType) {
    case "website_discovery": {
      const websiteId = Number(payload.websiteId);
      return await runWebsiteDiscovery(websiteId);
    }
    case "hosting_match": {
      const websiteId = Number(payload.websiteId);
      return await matchCompanyHosting(websiteId);
    }
    case "uptime_probe": {
      if (payload.websiteId) {
        return await runUptimeProbeForWebsite(Number(payload.websiteId));
      }
      const results = await runAllEnabledUptimeProbes();
      return { probed: results.length, results };
    }
    case "daily_performance": {
      const websiteId = Number(payload.websiteId);
      return await runPerformanceCheckForWebsite(websiteId);
    }
    case "deployment_sync": {
      const environmentId = Number(payload.environmentId);
      return await syncEnvironmentDeployment(environmentId);
    }
    case "renewal_scan": {
      const websiteId = Number(payload.websiteId);
      return await scanRenewalsForWebsite(websiteId);
    }
    case "wp_ai_task_execute": {
      const taskId = Number(payload.taskId);
      const updated = await executeWpAiTask(taskId);
      return { taskId: updated.id, workflowStatus: updated.workflowStatus };
    }
    case "brand_social_scrape": {
      const clientId = Number(payload.clientId);
      return await scrapeAndCheckBrandSocials(clientId);
    }
    case "brand_trustpilot_check": {
      const clientId = Number(payload.clientId);
      const res = await runTrustpilotCheckForBrand(clientId);
      return { ...res };
    }
    default:
      throw new Error(`Unsupported job type: ${job.jobType}`);
  }
}

export async function processQueuedJobs(limit = 25): Promise<{
  processed: number;
  succeeded: number;
  failed: number;
}> {
  const db = getDb();
  const now = new Date();
  const dueJobs = await db
    .select()
    .from(schema.backgroundJobs)
    .where(and(eq(schema.backgroundJobs.status, "queued"), lte(schema.backgroundJobs.runAfter, now)))
    .orderBy(asc(schema.backgroundJobs.runAfter), asc(schema.backgroundJobs.id))
    .limit(limit);

  let processed = 0;
  let succeeded = 0;
  let failed = 0;

  const claimedJobs: Array<typeof schema.backgroundJobs.$inferSelect> = [];
  for (const job of dueJobs) {
    const claimed = await db
      .update(schema.backgroundJobs)
      .set({
        status: "running",
        attempts: job.attempts + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(schema.backgroundJobs.id, job.id), eq(schema.backgroundJobs.status, "queued")))
      .returning();

    if (claimed[0]) {
      claimedJobs.push(claimed[0]);
      processed++;
    }
  }

  // Execute in bounded parallel batches of 6 so 25 fleet probes complete in ~3-4s per tick
  for (let i = 0; i < claimedJobs.length; i += 6) {
    const batch = claimedJobs.slice(i, i + 6);
    await Promise.all(
      batch.map(async (job) => {
        try {
          const result = await executeJobRecord(job);
          await db
            .update(schema.backgroundJobs)
            .set({
              status: "completed",
              result: redactSecrets(result),
              lastError: "",
              updatedAt: new Date(),
            })
            .where(eq(schema.backgroundJobs.id, job.id));
          succeeded++;
        } catch (err) {
          const message = err instanceof Error ? err.message : "Job execution error";
          const nextAttempts = job.attempts;
          const shouldRetry = nextAttempts < job.maxAttempts;
          await db
            .update(schema.backgroundJobs)
            .set({
              status: shouldRetry ? "queued" : "failed",
              runAfter: shouldRetry ? new Date(Date.now() + 15000 * nextAttempts) : job.runAfter,
              lastError: message,
              updatedAt: new Date(),
            })
            .where(eq(schema.backgroundJobs.id, job.id));
          failed++;
        }
      })
    );
  }

  return { processed, succeeded, failed };
}

export async function runSchedulerTick(): Promise<{
  jobsProcessed: number;
  scheduledDueChecks: number;
}> {
  const db = getDb();
  const now = new Date();
  let scheduledDueChecks = 0;

  // Check if any enabled site's monitoring interval is due (capped per tick to avoid probe storms)
  const configs = await db
    .select({
      config: schema.monitoringConfigs,
      site: schema.websites,
    })
    .from(schema.monitoringConfigs)
    .innerJoin(schema.websites, eq(schema.monitoringConfigs.websiteId, schema.websites.id))
    .where(eq(schema.monitoringConfigs.isEnabled, true))
    .orderBy(sql`${schema.monitoringConfigs.lastCheckAt} ASC NULLS FIRST`, asc(schema.websites.id));

  let enqueuedPerfChecks = 0;
  for (const row of configs) {
    // Skip synthetic demo domains and departed/paused/archived client websites
    if (row.site.isDemo || row.site.lifecycleStatus !== "active") continue;

    const intervalMs = row.config.uptimeIntervalMinutes * 60 * 1000;
    const lastCheck = row.config.lastCheckAt?.getTime() ?? 0;
    if (scheduledDueChecks < 25 && now.getTime() - lastCheck >= intervalMs) {
      await enqueueJob({
        jobType: "uptime_probe",
        payload: { websiteId: row.site.id },
        dedupeKey: `uptime-${row.site.id}`,
      });
      scheduledDueChecks++;
    }

    const perfIntervalMs =
      row.config.performanceSchedule === "weekly" ? 7 * 86400000 : 86400000;
    if (
      enqueuedPerfChecks < 5 &&
      row.config.performanceSchedule !== "manual" &&
      now.getTime() - (row.config.lastPerformanceAt?.getTime() ?? 0) >= perfIntervalMs
    ) {
      await enqueueJob({
        jobType: "daily_performance",
        payload: { websiteId: row.site.id },
        dedupeKey: `perf-${row.site.id}`,
      });
      enqueuedPerfChecks++;
    }

    if (scheduledDueChecks >= 25 && enqueuedPerfChecks >= 5) {
      break;
    }
  }

  // Run renewal scan at most once every 6 hours, skipping rows without expiry dates
  const renewalState = await db
    .select()
    .from(schema.schedulerState)
    .where(eq(schema.schedulerState.key, "renewal_scan"))
    .limit(1);

  const lastRenewalAt = renewalState[0]?.lastRunAt?.getTime() ?? 0;
  if (now.getTime() - lastRenewalAt >= 6 * 60 * 60 * 1000) {
    const allSites = await db
      .select({ id: schema.websites.id })
      .from(schema.websites)
      .where(
        and(
          eq(schema.websites.lifecycleStatus, "active"),
          or(
            isNotNull(schema.websites.domainExpiryDate),
            isNotNull(schema.websites.sslExpiryDate),
            isNotNull(schema.websites.hostingExpiryDate)
          )
        )
      );
    for (const s of allSites) {
      await scanRenewalsForWebsite(s.id, now);
    }
    if (renewalState[0]) {
      await db
        .update(schema.schedulerState)
        .set({ lastRunAt: now })
        .where(eq(schema.schedulerState.id, renewalState[0].id));
    } else {
      await db.insert(schema.schedulerState).values({ key: "renewal_scan", lastRunAt: now });
    }
  }

  // Run daily Trustpilot review diff check (once every 24h)
  const tpState = await db
    .select()
    .from(schema.schedulerState)
    .where(eq(schema.schedulerState.key, "brand_daily_trustpilot"))
    .limit(1);

  const lastTpAt = tpState[0]?.lastRunAt?.getTime() ?? 0;
  if (now.getTime() - lastTpAt >= 24 * 60 * 60 * 1000) {
    const dayKey = now.toISOString().slice(0, 10);
    const activeNonDemoSites = await db
      .select({ clientId: schema.websites.clientId })
      .from(schema.websites)
      .where(and(eq(schema.websites.lifecycleStatus, "active"), eq(schema.websites.isDemo, false)));
    const activeClientIds = new Set(activeNonDemoSites.map((s) => s.clientId));

    const brands = await db
      .select()
      .from(schema.clients)
      .where(eq(schema.clients.trustpilotEnabled, true));

    let enqueuedTp = 0;
    for (const brand of brands) {
      const hasTarget =
        Boolean(brand.trustpilotUrl || brand.trustpilotDomain) || activeClientIds.has(brand.id);
      if (!hasTarget) continue;
      if (!brand.trustpilotUrl && !brand.trustpilotDomain && !activeClientIds.has(brand.id)) continue;
      await enqueueJob({
        jobType: "brand_trustpilot_check",
        payload: { clientId: brand.id },
        dedupeKey: `tp-daily-${brand.id}-${dayKey}`,
      });
      enqueuedTp++;
      if (enqueuedTp >= 30) break;
    }

    await db
      .insert(schema.schedulerState)
      .values({ key: "brand_daily_trustpilot", lastRunAt: now, metadata: { enqueued: enqueuedTp } })
      .onConflictDoUpdate({
        target: schema.schedulerState.key,
        set: { lastRunAt: now, metadata: { enqueued: enqueuedTp } },
      });
  }

  // Run daily Brand social link scrape & activity check (once every 24h)
  const socialState = await db
    .select()
    .from(schema.schedulerState)
    .where(eq(schema.schedulerState.key, "brand_daily_social"))
    .limit(1);

  const lastSocialAt = socialState[0]?.lastRunAt?.getTime() ?? 0;
  if (now.getTime() - lastSocialAt >= 24 * 60 * 60 * 1000) {
    const dayKey = now.toISOString().slice(0, 10);
    const activeNonDemoSites = await db
      .select({ clientId: schema.websites.clientId })
      .from(schema.websites)
      .where(and(eq(schema.websites.lifecycleStatus, "active"), eq(schema.websites.isDemo, false)));
    const activeClientIds = new Set(activeNonDemoSites.map((s) => s.clientId));

    const brands = await db
      .select()
      .from(schema.clients)
      .where(eq(schema.clients.socialScrapeEnabled, true));

    let enqueuedSocial = 0;
    for (const brand of brands) {
      if (!activeClientIds.has(brand.id)) continue;
      await enqueueJob({
        jobType: "brand_social_scrape",
        payload: { clientId: brand.id },
        dedupeKey: `social-daily-${brand.id}-${dayKey}`,
      });
      enqueuedSocial++;
      if (enqueuedSocial >= 30) break;
    }

    await db
      .insert(schema.schedulerState)
      .values({ key: "brand_daily_social", lastRunAt: now, metadata: { enqueued: enqueuedSocial } })
      .onConflictDoUpdate({
        target: schema.schedulerState.key,
        set: { lastRunAt: now, metadata: { enqueued: enqueuedSocial } },
      });
  }

  const processed = await processQueuedJobs(25);

  // Prune old monitoring history (>14d) & expired sessions once every 24h
  const pruneState = await db
    .select()
    .from(schema.schedulerState)
    .where(eq(schema.schedulerState.key, "retention_prune"))
    .limit(1);
  const lastPrunedAt = pruneState[0]?.lastRunAt?.getTime() ?? 0;
  if (now.getTime() - lastPrunedAt >= 24 * 60 * 60 * 1000) {
    const cutoff14d = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
    await Promise.all([
      db.delete(schema.uptimeChecks).where(lt(schema.uptimeChecks.checkedAt, cutoff14d)),
      db.delete(schema.performanceRuns).where(lt(schema.performanceRuns.checkedAt, cutoff14d)),
      db
        .delete(schema.backgroundJobs)
        .where(
          and(
            lt(schema.backgroundJobs.updatedAt, cutoff14d),
            or(
              eq(schema.backgroundJobs.status, "completed"),
              eq(schema.backgroundJobs.status, "failed")
            )
          )
        ),
      db.delete(schema.sessions).where(lt(schema.sessions.expiresAt, now)),
      pruneExpiredRateLimits(now),
    ]);
    await db
      .insert(schema.schedulerState)
      .values({ key: "retention_prune", lastRunAt: now, metadata: { cutoff: cutoff14d.toISOString() } })
      .onConflictDoUpdate({
        target: schema.schedulerState.key,
        set: { lastRunAt: now, metadata: { cutoff: cutoff14d.toISOString() } },
      });
  }

  await db
    .insert(schema.schedulerState)
    .values({ key: "heartbeat", lastRunAt: now, metadata: processed })
    .onConflictDoUpdate({
      target: schema.schedulerState.key,
      set: { lastRunAt: now, metadata: processed },
    });

  return {
    jobsProcessed: processed.processed,
    scheduledDueChecks,
  };
}
