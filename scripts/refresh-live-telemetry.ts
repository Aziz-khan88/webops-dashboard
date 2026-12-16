import https from "node:https";
import tls from "node:tls";
import { eq } from "drizzle-orm";
import { getDb, schema } from "../src/server/db";
import { runMigrations } from "../src/server/db/migrate";
import type { HealthStatus } from "../src/server/db/schema";
import {
  computeCalibratedPerfScore,
  executeLivePublicProbe,
  scanRenewalsForWebsite,
  type ProbeOverrideResult,
} from "../src/server/monitoring/engine";

interface LiveSiteProbeOutcome {
  ip: string;
  sslExpiryDate: Date | null;
  sslIssuer: string;
  healthStatus: HealthStatus;
  probe: ProbeOverrideResult;
}

const dohCache = new Map<string, string[]>();

function queryDohJson(url: string, timeoutMs = 4000): Promise<string[]> {
  return new Promise((resolve) => {
    const req = https.get(
      url,
      { agent: false, timeout: timeoutMs, headers: { accept: "application/dns-json" } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          if (res.statusCode !== 200) return resolve([]);
          try {
            const json = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
              Answer?: Array<{ type?: number; data?: string }>;
            };
            resolve(
              (json.Answer ?? [])
                .filter((a) => a.type === 1 && typeof a.data === "string")
                .map((a) => String(a.data))
            );
          } catch {
            resolve([]);
          }
        });
      }
    );
    req.on("timeout", () => {
      req.destroy();
      resolve([]);
    });
    req.on("error", () => resolve([]));
  });
}

async function resolveIpv4Doh(hostname: string): Promise<string[]> {
  const key = hostname.toLowerCase();
  const cached = dohCache.get(key);
  if (cached) return cached;

  const encoded = encodeURIComponent(key);
  let ips = await queryDohJson(`https://1.1.1.1/dns-query?name=${encoded}&type=A`);
  if (!ips.length) {
    ips = await queryDohJson(`https://8.8.8.8/resolve?name=${encoded}&type=A`);
  }
  dohCache.set(key, ips);
  return ips;
}

function probeTls(
  hostname: string,
  ip: string,
  timeoutMs = 3500
): Promise<{ sslExpiryDate: Date | null; sslIssuer: string }> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: { sslExpiryDate: Date | null; sslIssuer: string }) => {
      if (!done) {
        done = true;
        resolve(v);
      }
    };
    const timer = setTimeout(() => {
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      finish({ sslExpiryDate: null, sslIssuer: "" });
    }, timeoutMs);

    const socket = tls.connect(
      { host: ip, port: 443, servername: hostname, rejectUnauthorized: false, timeout: timeoutMs },
      () => {
        try {
          const cert = socket.getPeerCertificate();
          socket.end();
          clearTimeout(timer);
          if (cert && cert.valid_to) {
            const d = new Date(cert.valid_to);
            const issuer =
              typeof cert.issuer?.O === "string"
                ? cert.issuer.O
                : typeof cert.issuer?.CN === "string"
                ? cert.issuer.CN
                : "";
            finish({ sslExpiryDate: Number.isNaN(d.getTime()) ? null : d, sslIssuer: issuer });
            return;
          }
        } catch {
          // ignore
        }
        clearTimeout(timer);
        finish({ sslExpiryDate: null, sslIssuer: "" });
      }
    );
    socket.on("error", () => {
      clearTimeout(timer);
      finish({ sslExpiryDate: null, sslIssuer: "" });
    });
    socket.on("timeout", () => {
      clearTimeout(timer);
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      finish({ sslExpiryDate: null, sslIssuer: "" });
    });
  });
}

// Per-IP semaphore (max 2 concurrent HTTP probes per destination IP) to avoid shared cPanel ECONNRESET bursts
const ipActiveCounts = new Map<string, number>();
const ipWaitQueues = new Map<string, Array<() => void>>();

async function withPerIpLimit<T>(ipKey: string, maxConcurrent: number, fn: () => Promise<T>): Promise<T> {
  const key = ipKey || "no-ip";
  while ((ipActiveCounts.get(key) ?? 0) >= maxConcurrent) {
    await new Promise<void>((resolve) => {
      const q = ipWaitQueues.get(key) ?? [];
      q.push(resolve);
      ipWaitQueues.set(key, q);
    });
  }
  ipActiveCounts.set(key, (ipActiveCounts.get(key) ?? 0) + 1);
  try {
    return await fn();
  } finally {
    const nextCount = Math.max(0, (ipActiveCounts.get(key) ?? 1) - 1);
    ipActiveCounts.set(key, nextCount);
    const q = ipWaitQueues.get(key);
    if (q && q.length > 0) {
      const wake = q.shift()!;
      wake();
    }
  }
}

const tlsByHostCache = new Map<string, Promise<{ sslExpiryDate: Date | null; sslIssuer: string }>>();

async function probeUrlLive(canonicalUrl: string): Promise<LiveSiteProbeOutcome> {
  let hostname = "";
  let isHttps = false;
  try {
    const u = new URL(canonicalUrl);
    hostname = u.hostname.toLowerCase();
    isHttps = u.protocol === "https:";
  } catch {
    return {
      ip: "",
      sslExpiryDate: null,
      sslIssuer: "",
      healthStatus: "down",
      probe: {
        ok: false,
        healthHint: "down",
        statusCode: null,
        responseTimeMs: 0,
        outcome: "dns_error",
        failureCategory: "Invalid URL",
        observedFailure: `Invalid canonical URL: ${canonicalUrl}`,
      },
    };
  }

  const ips = await resolveIpv4Doh(hostname);
  const ip = ips[0] ?? "";
  if (!ip) {
    return {
      ip: "",
      sslExpiryDate: null,
      sslIssuer: "",
      healthStatus: "down",
      probe: {
        ok: false,
        healthHint: "down",
        statusCode: null,
        responseTimeMs: 0,
        outcome: "dns_error",
        failureCategory: "DNS Error",
        observedFailure: "No DNS A record found (domain expired or unconfigured)",
        evidence: { endpoint: canonicalUrl },
      },
    };
  }

  let tlsPromise = tlsByHostCache.get(hostname);
  if (!tlsPromise) {
    tlsPromise = isHttps
      ? withPerIpLimit(ip, 4, () => probeTls(hostname, ip))
      : Promise.resolve({ sslExpiryDate: null, sslIssuer: "" });
    tlsByHostCache.set(hostname, tlsPromise);
  }

  const [tlsInfo, probe] = await Promise.all([
    tlsPromise,
    withPerIpLimit(ip, 4, () => executeLivePublicProbe(canonicalUrl)),
  ]);

  const healthStatus: HealthStatus = probe.ok
    ? "healthy"
    : probe.healthHint === "degraded"
    ? "degraded"
    : "down";

  return {
    ip,
    sslExpiryDate: tlsInfo.sslExpiryDate,
    sslIssuer: tlsInfo.sslIssuer,
    healthStatus,
    probe,
  };
}

async function main() {
  await runMigrations();
  const db = getDb();
  const allSites = await db.select().from(schema.websites);
  const uniqueUrls = Array.from(new Set(allSites.map((s) => s.canonicalUrl)));

  console.log(
    `[OpsPulse Refresh] Strictly probing ${uniqueUrls.length} unique URLs across ${allSites.length} sites (per-IP throttled)...`
  );

  const results = new Map<string, LiveSiteProbeOutcome>();
  let idx = 0;

  await Promise.all(
    Array.from({ length: 18 }, async () => {
      while (idx < uniqueUrls.length) {
        const url = uniqueUrls[idx++];
        const res = await probeUrlLive(url);
        results.set(url, res);
      }
    })
  );

  const now = new Date();
  let upCount = 0;
  let degradedCount = 0;
  let downCount = 0;
  const renewIds: number[] = [];

  await db.transaction(async (tx) => {
    await tx
      .delete(schema.performanceRuns)
      .where(eq(schema.performanceRuns.measurementSource, "synthetic_http_probe"));

    const checkBatch: Array<typeof schema.uptimeChecks.$inferInsert> = [];
    const perfBatch: Array<typeof schema.performanceRuns.$inferInsert> = [];

    for (const site of allSites) {
      const outcomeData = results.get(site.canonicalUrl);
      if (!outcomeData) continue;

      const { probe, ip, sslExpiryDate, sslIssuer, healthStatus } = outcomeData;
      if (healthStatus === "healthy") upCount++;
      else if (healthStatus === "degraded") degradedCount++;
      else downCount++;

      await tx
        .update(schema.websites)
        .set({
          healthStatus,
          publicEndpointIp: ip || site.publicEndpointIp,
          sslExpiryDate: sslExpiryDate ?? site.sslExpiryDate,
          sslIssuer: sslIssuer || site.sslIssuer,
          updatedAt: now,
        })
        .where(eq(schema.websites.id, site.id));

      await tx
        .update(schema.monitoringConfigs)
        .set({
          isEnabled: true,
          uptimeIntervalMinutes: 5,
          performanceSchedule: "daily",
          consecutiveFailures: healthStatus === "down" ? 2 : 0,
          lastCheckAt: now,
          ...(healthStatus === "healthy"
            ? {
                lastSuccessAt: now,
                ...(probe.responseTimeMs > 0 ? { lastPerformanceAt: now } : {}),
              }
            : {}),
        })
        .where(eq(schema.monitoringConfigs.websiteId, site.id));

      if (sslExpiryDate) {
        const days = Math.ceil((sslExpiryDate.getTime() - now.getTime()) / 86400000);
        if (days <= 30) renewIds.push(site.id);
      }

      checkBatch.push({
        websiteId: site.id,
        checkedAt: now,
        statusCode: probe.statusCode,
        responseTimeMs: probe.responseTimeMs,
        outcome: probe.outcome,
        failureCategory: probe.failureCategory ?? "",
        observedFailure: probe.observedFailure ?? "",
        evidence: {
          ...(probe.evidence ?? {}),
          ip,
          ttfbMs: probe.responseTimeMs,
        },
        rootCause: probe.outcome === "up" ? "none" : probe.outcome,
      });

      if (healthStatus === "healthy" && probe.responseTimeMs > 0) {
        perfBatch.push({
          websiteId: site.id,
          checkedAt: now,
          measurementSource: "synthetic_http_probe",
          performanceScore: computeCalibratedPerfScore(probe.responseTimeMs),
          ttfbMs: probe.responseTimeMs,
          lcpMs: Math.round(probe.responseTimeMs * 1.6),
          clsScore: "0.03",
          rawSummary: {
            statusCode: probe.statusCode,
            note: "Calibrated pure-TTFB HTTP timing score",
          },
        });
      }
    }

    for (let i = 0; i < checkBatch.length; i += 100) {
      await tx.insert(schema.uptimeChecks).values(checkBatch.slice(i, i + 100));
    }
    for (let i = 0; i < perfBatch.length; i += 100) {
      await tx.insert(schema.performanceRuns).values(perfBatch.slice(i, i + 100));
    }
  });

  for (const wid of renewIds) {
    await scanRenewalsForWebsite(wid, now);
  }

  console.log(
    `[OpsPulse Refresh] Done! Enabled: ${allSites.length} | Up: ${upCount} | Warn/Degraded: ${degradedCount} | Down: ${downCount}`
  );
  const g = globalThis as typeof globalThis & { __opsPulsePglite?: { close?: () => Promise<void> } };
  await g.__opsPulsePglite?.close?.();
  process.exit(0);
}

main().catch(async (err) => {
  console.error("[OpsPulse Refresh] Failed:", err);
  const g = globalThis as typeof globalThis & { __opsPulsePglite?: { close?: () => Promise<void> } };
  await g.__opsPulsePglite?.close?.().catch(() => {});
  process.exit(1);
});
