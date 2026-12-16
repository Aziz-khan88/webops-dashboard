import { and, desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import type { IncidentTimelineEntry } from "@/server/db/schema";
import { logActivity } from "@/server/activity";
import { safePublicFetch, SsrfBlockedError, type SafeFetchResult } from "@/server/security/ssrf";
import {
  getWorkspaceSecurityConfig,
  type AlertChannelType,
} from "@/server/security/workspaceConfig";

export interface ProbeOverrideResult {
  ok: boolean;
  healthHint?: "healthy" | "degraded" | "down";
  statusCode: number | null;
  responseTimeMs: number;
  outcome: "up" | "dns_error" | "tls_error" | "http_error" | "timeout";
  failureCategory?: string;
  observedFailure?: string;
  evidence?: Record<string, unknown>;
}

function formatWebhookPayload(
  channel: AlertChannelType,
  webhookUrl: string,
  notification: { title: string; body: string; severity: string; actionUrl: string }
): Record<string, unknown> {
  const resolvedChannel: AlertChannelType =
    channel === "auto"
      ? webhookUrl.includes("hooks.slack.com")
        ? "slack"
        : webhookUrl.includes("discord.com/api/webhooks") || webhookUrl.includes("discordapp.com/api/webhooks")
        ? "discord"
        : "generic"
      : channel;

  const emoji =
    notification.severity === "critical"
      ? "🚨"
      : notification.severity === "warning"
      ? "⚠️"
      : "✅";
  const appUrl = (process.env.APP_URL || "http://localhost:3000").replace(/\/+$/, "");
  const fullLink = notification.actionUrl.startsWith("http")
    ? notification.actionUrl
    : `${appUrl}${notification.actionUrl}`;

  if (resolvedChannel === "slack") {
    return {
      text: `${emoji} *${notification.title}*\n${notification.body}\n<${fullLink}|Open in OpsPulse>`,
    };
  }
  if (resolvedChannel === "discord") {
    return {
      content: `${emoji} **${notification.title}**\n${notification.body}\n${fullLink}`,
    };
  }
  return {
    source: "OpsPulse WebOps",
    severity: notification.severity,
    title: notification.title,
    body: notification.body,
    actionUrl: fullLink,
    sentAt: new Date().toISOString(),
  };
}

export async function dispatchInternalAlertWithResult(notification: {
  title: string;
  body: string;
  severity: string;
  actionUrl: string;
}): Promise<{ ok: boolean; status?: number; error?: string }> {
  let webhookUrl = process.env.ALERT_WEBHOOK_URL?.trim() || "";
  let channel: AlertChannelType = "auto";
  try {
    const cfg = await getWorkspaceSecurityConfig();
    if (cfg.alertWebhookUrl) {
      webhookUrl = cfg.alertWebhookUrl;
    }
    channel = cfg.alertChannelType;
  } catch {
    // fall back to env var during isolated unit tests
  }

  if (!webhookUrl) {
    return { ok: false, error: "No alert webhook URL configured." };
  }

  try {
    const payload = formatWebhookPayload(channel, webhookUrl, notification);
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      return { ok: false, status: res.status, error: `Webhook returned HTTP ${res.status}` };
    }
    return { ok: true, status: res.status };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Webhook delivery failed" };
  }
}

export async function dispatchInternalAlert(notification: {
  title: string;
  body: string;
  severity: string;
  actionUrl: string;
}): Promise<boolean> {
  const res = await dispatchInternalAlertWithResult(notification);
  return res.ok;
}

async function createDeduplicatedNotification(input: {
  websiteId: number | null;
  category: typeof schema.notifications.$inferInsert["category"];
  severity: "info" | "warning" | "critical";
  title: string;
  body: string;
  actionUrl: string;
  dedupeKey: string;
}): Promise<void> {
  const db = getDb();
  const existing = await db
    .select({ id: schema.notifications.id })
    .from(schema.notifications)
    .where(eq(schema.notifications.dedupeKey, input.dedupeKey))
    .limit(1);

  if (existing[0]) {
    return;
  }

  const dispatched = await dispatchInternalAlert(input);
  await db.insert(schema.notifications).values({
    websiteId: input.websiteId,
    category: input.category,
    severity: input.severity,
    title: input.title,
    body: input.body,
    actionUrl: input.actionUrl,
    dedupeKey: input.dedupeKey,
    isRead: false,
    alertDispatched: dispatched,
  });
}

export function computeCalibratedPerfScore(ttfbMs: number): number {
  const ms = Math.max(10, ttfbMs);
  if (ms <= 120) return Math.round(99 - (ms / 120) * 3);
  if (ms <= 300) return Math.round(96 - ((ms - 120) / 180) * 8);
  if (ms <= 600) return Math.round(88 - ((ms - 300) / 300) * 13);
  if (ms <= 1200) return Math.round(75 - ((ms - 600) / 600) * 20);
  if (ms <= 2500) return Math.round(55 - ((ms - 1200) / 1300) * 25);
  return Math.max(12, Math.round(30 - ((ms - 2500) / 2500) * 18));
}

export function classifyLiveHttpResponse(
  originalUrl: string,
  res: SafeFetchResult
): ProbeOverrideResult {
  let finalHost = "";
  let finalPath = "/";
  try {
    const finalUrlObj = new URL(res.finalUrl);
    finalHost = finalUrlObj.hostname.toLowerCase();
    finalPath = finalUrlObj.pathname;
  } catch {
    // ignore malformed finalUrl fallback
  }

  const body = res.bodyText;
  const low = body.toLowerCase();
  const titleMatch = body.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, " ").trim() : "";
  const titleLow = title.toLowerCase();

  const baseEvidence: Record<string, unknown> = {
    originalUrl,
    statusCode: res.status,
    ttfbMs: res.ttfbMs,
    finalUrl: res.finalUrl,
    resolvedIps: res.resolvedIps,
    ip: res.resolvedIps[0] ?? "",
    title: title.slice(0, 120),
    wafProtected: false,
  };

  // Rule A — Marketplace / Parking Domain Redirect
  if (
    /(^|\.)(hugedomains\.com|sedoparking\.com|afternic\.com|dan\.com|bodis\.com|parkingcrew\.net|expireddomains\.com|above\.com|undeveloped\.com)$/i.test(
      finalHost
    ) ||
    /^ww\d+\./i.test(finalHost)
  ) {
    return {
      ok: false,
      healthHint: "down",
      statusCode: res.status,
      responseTimeMs: res.ttfbMs,
      outcome: "http_error",
      failureCategory: "Parked / For Sale",
      observedFailure: `Domain redirects to marketplace/parking (${finalHost})`,
      evidence: baseEvidence,
    };
  }

  // Rule B — Registrar Parked / Expired Lander (even HTTP 200)
  if (
    /window\.location\.(href|replace)\s*=\s*["']\/lander["']|wsimg\.com\/parking-lander|lander\.parity\.domains|utm_source=parkingpage|domain registration has\s+expired|this domain name has\s+expired|this domain is parked free|parked free,\s*courtesy of godaddy/i.test(
      `${res.finalUrl} ${body}`
    ) ||
    (/^\/lander(\/|$)/i.test(finalPath) && body.length < 5000)
  ) {
    return {
      ok: false,
      healthHint: "down",
      statusCode: res.status,
      responseTimeMs: res.ttfbMs,
      outcome: "http_error",
      failureCategory: "Parked / Expired",
      observedFailure: "Registrar parked or expired domain lander detected (site is offline)",
      evidence: baseEvidence,
    };
  }

  // Rule C — cPanel / Hosting Unconfigured, Suspended, or Empty Directory (even HTTP 200)
  if (
    /cgi-sys\/defaultwebpage\.cgi|cgi-sys\/suspendedpage\.cgi/i.test(`${res.finalUrl} ${body}`) ||
    /this account has been suspended|if you are the owner of this website,\s*please contact your hosting provider/i.test(
      low
    ) ||
    /^(account suspended|apache2 ubuntu default page|welcome to nginx!?|test page for the (apache|nginx|http) server|index of \/)/i.test(
      titleLow
    ) ||
    /<h1>\s*index of \//i.test(low)
  ) {
    return {
      ok: false,
      healthHint: "down",
      statusCode: res.status,
      responseTimeMs: res.ttfbMs,
      outcome: "http_error",
      failureCategory: "cPanel / Unconfigured",
      observedFailure:
        "Server returned unconfigured hosting default page, suspended notice, or empty directory",
      evidence: baseEvidence,
    };
  }

  // Rule D — Domain Hijacked / Gambling or Squatter Spam (even HTTP 200)
  if (
    /\b(slot gacor|agen slot|situs slot|bandar togel|toto togel|togel 4d|situs toto|rtp slot|panen jackpot|depo qris|ratutogel|humastogel|tomatbet|cleogaming|w11poker)\b/i.test(
      `${titleLow} ${low.slice(0, 4000)}`
    ) ||
    /j9\.com\(中国区\)|抖漫motion|神墓小说免费阅读/i.test(`${titleLow} ${low.slice(0, 4000)}`)
  ) {
    return {
      ok: false,
      healthHint: "down",
      statusCode: res.status,
      responseTimeMs: res.ttfbMs,
      outcome: "http_error",
      failureCategory: "Hijacked / Spam",
      observedFailure: `Domain is serving unauthorized squatter/spam content ("${title.slice(0, 55)}")`,
      evidence: baseEvidence,
    };
  }

  // Rule E — WordPress / PHP Fatal Crash or DB Error (even HTTP 200)
  if (
    /error establishing a database connection|there has been a critical error on this website|briefly unavailable for scheduled maintenance/i.test(
      low
    ) ||
    /(fatal error|parse error|uncaught error):\s*[^\n<]{3,180}\s+in\s+\/[a-z0-9_./-]+\.php/i.test(
      low
    ) ||
    /failed to open stream:\s*no such file or directory\s+in\s+\/[a-z0-9_./-]+\.php/i.test(low)
  ) {
    return {
      ok: false,
      healthHint: "down",
      statusCode: res.status,
      responseTimeMs: res.ttfbMs,
      outcome: "http_error",
      failureCategory: "App / PHP Crash",
      observedFailure: "Website returned a PHP/WordPress fatal error or database connection failure",
      evidence: baseEvidence,
    };
  }

  // Rule F — HTTP >= 400 Responses
  if (res.status >= 400) {
    const isCfChallenge =
      (res.status === 403 || res.status === 503) &&
      (res.headers["cf-mitigated"] === "challenge" ||
        /<title>\s*just a moment\.\.\.\s*<\/title>|__cf_chl_opt|cdn-cgi\/challenge-platform/i.test(
          body
        ));
    if (isCfChallenge) {
      return {
        ok: false,
        healthHint: "degraded",
        statusCode: res.status,
        responseTimeMs: res.ttfbMs,
        outcome: "http_error",
        failureCategory: "WAF Challenge",
        observedFailure: `Cloudflare anti-bot challenge (HTTP ${res.status}) — automated check blocked at edge`,
        evidence: { ...baseEvidence, wafProtected: true },
      };
    }
    return {
      ok: false,
      healthHint: "down",
      statusCode: res.status,
      responseTimeMs: res.ttfbMs,
      outcome: "http_error",
      failureCategory: `HTTP ${res.status}`,
      observedFailure: title
        ? `Endpoint returned HTTP ${res.status} (${title.slice(0, 60)})`
        : `Endpoint returned HTTP ${res.status}`,
      evidence: baseEvidence,
    };
  }

  // Rule G — Storefront Password Lock, Unresolved Redirect, or Empty HTML
  if (/^\/password\/?$/i.test(finalPath)) {
    return {
      ok: false,
      healthHint: "degraded",
      statusCode: res.status,
      responseTimeMs: res.ttfbMs,
      outcome: "http_error",
      failureCategory: "Password Locked",
      observedFailure: "Storefront redirects visitors to /password (locked/unpublished)",
      evidence: baseEvidence,
    };
  }
  if (res.status >= 300) {
    return {
      ok: false,
      healthHint: "down",
      statusCode: res.status,
      responseTimeMs: res.ttfbMs,
      outcome: "http_error",
      failureCategory: `HTTP ${res.status} Redirect`,
      observedFailure: `Unresolved HTTP ${res.status} redirect`,
      evidence: baseEvidence,
    };
  }
  if ((res.headers["content-type"] ?? "").includes("text/html") && body.trim().length < 40) {
    return {
      ok: false,
      healthHint: "down",
      statusCode: res.status,
      responseTimeMs: res.ttfbMs,
      outcome: "http_error",
      failureCategory: "Empty Page",
      observedFailure: "Server returned an empty HTML response",
      evidence: baseEvidence,
    };
  }

  // Rule H — Verified Live (200..299)
  return {
    ok: true,
    healthHint: "healthy",
    statusCode: res.status,
    responseTimeMs: res.ttfbMs,
    outcome: "up",
    failureCategory: "",
    observedFailure: "",
    evidence: baseEvidence,
  };
}

export async function executeLivePublicProbe(url: string): Promise<ProbeOverrideResult> {
  try {
    const res = await safePublicFetch(url, { timeoutMs: 15000 });
    return classifyLiveHttpResponse(url, res);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Probe error";
    if (
      err instanceof SsrfBlockedError &&
      !/exceeded maximum redirect limit|missing location header/i.test(msg)
    ) {
      throw err;
    }
    const code = (err as NodeJS.ErrnoException | undefined)?.code ?? "";
    const lower = msg.toLowerCase();

    let outcome: ProbeOverrideResult["outcome"] = "http_error";
    let category = "Unreachable";
    let observed = msg.slice(0, 140);

    if (code === "CERT_HAS_EXPIRED" || /certificate has expired/i.test(msg)) {
      outcome = "tls_error";
      category = "SSL Expired";
      observed = "Browser blocks access: SSL certificate has expired";
    } else if (
      code === "ERR_TLS_CERT_ALTNAME_INVALID" ||
      /does not match certificate's altnames/i.test(msg)
    ) {
      outcome = "tls_error";
      category = "SSL Mismatch";
      observed = "Browser blocks access: SSL certificate domain mismatch";
    } else if (
      code === "DEPTH_ZERO_SELF_SIGNED_CERT" ||
      code === "SELF_SIGNED_CERT_IN_CHAIN" ||
      /self-signed certificate/i.test(msg)
    ) {
      outcome = "tls_error";
      category = "Self-Signed SSL";
      observed = "Browser blocks access: Untrusted self-signed SSL certificate";
    } else if (
      code === "EPROTO" ||
      code.startsWith("ERR_SSL") ||
      code.startsWith("ERR_TLS") ||
      code.includes("CERT") ||
      lower.includes("cert") ||
      lower.includes("tls") ||
      lower.includes("ssl")
    ) {
      outcome = "tls_error";
      category = "SSL / TLS Error";
      observed = `Browser blocks access: TLS handshake/certificate error (${code || msg.slice(0, 80)})`;
    } else if (/exceeded maximum redirect limit/i.test(msg)) {
      outcome = "http_error";
      category = "Redirect Loop";
      observed = "Website failed with an excessive/infinite redirect loop";
    } else if (/timeout|abort/i.test(msg)) {
      outcome = "timeout";
      category = "Timeout";
      observed = "Server timed out responding to HTTP probe";
    } else if (/enotfound|dns|nxdomain/i.test(msg)) {
      outcome = "dns_error";
      category = "DNS Error";
      observed = "No DNS A record found (domain expired or unconfigured)";
    }

    return {
      ok: false,
      healthHint: "down",
      statusCode: null,
      responseTimeMs: 0,
      outcome,
      failureCategory: category,
      observedFailure: observed,
      evidence: { error: msg, code, endpoint: url },
    };
  }
}

export async function runUptimeProbeForWebsite(
  websiteId: number,
  overrideProbe?: ProbeOverrideResult
): Promise<{
  websiteId: number;
  outcome: string;
  consecutiveFailures: number;
  incidentAction: "none" | "opened" | "updated" | "resolved";
  incidentId?: number;
}> {
  const db = getDb();
  const siteRows = await db
    .select()
    .from(schema.websites)
    .where(eq(schema.websites.id, websiteId))
    .limit(1);

  const site = siteRows[0];
  if (!site) {
    throw new Error(`Website ${websiteId} not found`);
  }

  let cfgRows = await db
    .select()
    .from(schema.monitoringConfigs)
    .where(eq(schema.monitoringConfigs.websiteId, websiteId))
    .limit(1);

  if (!cfgRows[0]) {
    cfgRows = await db
      .insert(schema.monitoringConfigs)
      .values({ websiteId, isEnabled: true })
      .returning();
  }
  const cfg = cfgRows[0];
  const now = new Date();
  const prevHealth = site.healthStatus;

  const probe = overrideProbe ?? (await executeLivePublicProbe(site.canonicalUrl));
  const rawEvidenceIps = !overrideProbe ? probe.evidence?.resolvedIps : undefined;
  const liveIps = Array.isArray(rawEvidenceIps)
    ? rawEvidenceIps.filter((ip): ip is string => typeof ip === "string" && ip.trim().length > 0)
    : [];
  const canAutoUpdateIp =
    !overrideProbe &&
    liveIps.length > 0 &&
    !site.fieldProvenance?.publicEndpointIp?.manualLocked;
  const liveIpPatch: Partial<typeof schema.websites.$inferInsert> = canAutoUpdateIp
    ? {
        publicEndpointIp: liveIps[0],
        fieldProvenance: {
          ...(site.fieldProvenance ?? {}),
          publicEndpointIp: {
            source:
              liveIps.length > 1
                ? `Live DNS (${liveIps.join(", ")})`
                : `Live DNS (${liveIps[0]})`,
            checkedAt: now.toISOString(),
            status: "verified" as const,
          },
        },
      }
    : {};
  const reasonCategory =
    probe.failureCategory ||
    (probe.outcome === "dns_error"
      ? "DNS Error"
      : probe.outcome === "tls_error"
      ? "SSL / TLS Error"
      : probe.outcome === "timeout"
      ? "Timeout (>15s)"
      : probe.statusCode
      ? `HTTP ${probe.statusCode}`
      : "Unreachable");
  const reasonDetail = probe.observedFailure || reasonCategory;

  await db.insert(schema.uptimeChecks).values({
    websiteId,
    checkedAt: now,
    statusCode: probe.statusCode,
    responseTimeMs: probe.responseTimeMs,
    outcome: probe.outcome,
    failureCategory: probe.failureCategory ?? "",
    observedFailure: probe.observedFailure ?? "",
    evidence: probe.evidence ?? {},
    rootCause: "unknown",
  });

  const openIncidentRows = await db
    .select()
    .from(schema.incidents)
    .where(and(eq(schema.incidents.websiteId, websiteId), eq(schema.incidents.status, "open")))
    .orderBy(desc(schema.incidents.id))
    .limit(1);

  const openIncident = openIncidentRows[0];

  if (probe.ok) {
    let incidentAction: "none" | "resolved" = "none";
    let incidentId: number | undefined;

    if (openIncident) {
      const timeline: IncidentTimelineEntry[] = [
        ...(openIncident.timeline ?? []),
        {
          at: now.toISOString(),
          event: "recovered",
          detail: `Probe succeeded with HTTP ${probe.statusCode ?? 200} (${probe.responseTimeMs} ms)`,
          statusCode: probe.statusCode,
        },
      ];
      await db
        .update(schema.incidents)
        .set({
          status: "resolved",
          resolvedAt: now,
          timeline,
        })
        .where(eq(schema.incidents.id, openIncident.id));

      await createDeduplicatedNotification({
        websiteId,
        category: "recovery",
        severity: "info",
        title: `Recovered: ${site.canonicalDomain}`,
        body: `Endpoint responded HTTP ${probe.statusCode ?? 200} after outage.`,
        actionUrl: `/websites/${websiteId}`,
        dedupeKey: `incident-recovered-${openIncident.id}`,
      });

      await logActivity({
        websiteId,
        clientId: site.clientId,
        actorLabel: "Monitoring Worker",
        eventType: "incident_resolved",
        summary: `Resolved outage incident on ${site.canonicalDomain}`,
        metadata: { incidentId: openIncident.id, statusCode: probe.statusCode },
      });

      incidentAction = "resolved";
      incidentId = openIncident.id;
    } else if ((prevHealth === "down" || prevHealth === "degraded") && !overrideProbe) {
      await createDeduplicatedNotification({
        websiteId,
        category: "recovery",
        severity: "info",
        title: `DOWN → UP Recovered: ${site.canonicalDomain}`,
        body: `Site is back online (HTTP ${probe.statusCode ?? 200}, ${probe.responseTimeMs}ms).`,
        actionUrl: `/websites/${websiteId}`,
        dedupeKey: `recovered-${websiteId}-${Math.floor(now.getTime() / 60000)}`,
      });
    }

    await db
      .update(schema.monitoringConfigs)
      .set({
        consecutiveFailures: 0,
        lastCheckAt: now,
        lastSuccessAt: now,
        ...(!overrideProbe && probe.responseTimeMs > 0 ? { lastPerformanceAt: now } : {}),
      })
      .where(eq(schema.monitoringConfigs.id, cfg.id));

    await db
      .update(schema.websites)
      .set({
        healthStatus: "healthy",
        ...liveIpPatch,
        ...(prevHealth !== "healthy"
          ? { previousHealthStatus: prevHealth, lastStatusChangeAt: now }
          : {}),
        updatedAt: now,
      })
      .where(eq(schema.websites.id, websiteId));

    if (!overrideProbe && probe.responseTimeMs > 0) {
      const perfScore = computeCalibratedPerfScore(probe.responseTimeMs);
      await db.insert(schema.performanceRuns).values({
        websiteId,
        checkedAt: now,
        measurementSource: "synthetic_http_probe",
        performanceScore: perfScore,
        ttfbMs: probe.responseTimeMs,
        lcpMs: Math.round(probe.responseTimeMs * 1.6),
        clsScore: "0.03",
        rawSummary: {
          note: "Calibrated pure-TTFB HTTP timing score",
          statusCode: probe.statusCode,
        },
      });
    }

    return {
      websiteId,
      outcome: probe.outcome,
      consecutiveFailures: 0,
      incidentAction,
      incidentId,
    };
  }

  // Soft-degraded states (WAF challenge, password lock) shouldn't escalate into outage incidents
  if (probe.healthHint === "degraded") {
    await db
      .update(schema.monitoringConfigs)
      .set({
        consecutiveFailures: 0,
        lastCheckAt: now,
      })
      .where(eq(schema.monitoringConfigs.id, cfg.id));

    await db
      .update(schema.websites)
      .set({ healthStatus: "degraded", ...liveIpPatch, updatedAt: now })
      .where(eq(schema.websites.id, websiteId));

    return {
      websiteId,
      outcome: probe.outcome,
      consecutiveFailures: 0,
      incidentAction: "none",
    };
  }

  // Probe failed
  const nextFailures = cfg.consecutiveFailures + 1;
  await db
    .update(schema.monitoringConfigs)
    .set({
      consecutiveFailures: nextFailures,
      lastCheckAt: now,
    })
    .where(eq(schema.monitoringConfigs.id, cfg.id));

  if (openIncident) {
    const timeline: IncidentTimelineEntry[] = [
      ...(openIncident.timeline ?? []),
      {
        at: now.toISOString(),
        event: "probe_failed",
        detail: probe.observedFailure || probe.failureCategory || "Probe failed",
        statusCode: probe.statusCode,
      },
    ];
    await db
      .update(schema.incidents)
      .set({
        failureCount: openIncident.failureCount + 1,
        timeline,
        observedFailure: probe.observedFailure || openIncident.observedFailure,
      })
      .where(eq(schema.incidents.id, openIncident.id));

    if (canAutoUpdateIp) {
      await db
        .update(schema.websites)
        .set({ ...liveIpPatch, updatedAt: now })
        .where(eq(schema.websites.id, websiteId));
    }

    return {
      websiteId,
      outcome: probe.outcome,
      consecutiveFailures: nextFailures,
      incidentAction: "updated",
      incidentId: openIncident.id,
    };
  }

  if (nextFailures >= cfg.failureThreshold) {
    // Find earliest consecutive failure timestamp for accurate startedAt
    const recentChecks = await db
      .select()
      .from(schema.uptimeChecks)
      .where(eq(schema.uptimeChecks.websiteId, websiteId))
      .orderBy(desc(schema.uptimeChecks.id))
      .limit(cfg.failureThreshold);

    const firstFailed = recentChecks[recentChecks.length - 1];
    const startedAt = firstFailed?.checkedAt ?? now;

    const timeline: IncidentTimelineEntry[] = [
      {
        at: startedAt.toISOString(),
        event: "probe_failed",
        detail: firstFailed?.observedFailure || "Initial failed probe detected",
        statusCode: firstFailed?.statusCode ?? probe.statusCode,
      },
      {
        at: now.toISOString(),
        event: "incident_confirmed",
        detail: `Confirmed outage after ${nextFailures} consecutive failed checks: ${probe.observedFailure || probe.failureCategory}`,
        statusCode: probe.statusCode,
      },
    ];

    const wasUp =
      prevHealth === "healthy" ||
      site.previousHealthStatus === "healthy" ||
      cfg.lastSuccessAt !== null;

    const createdIncidents = await db
      .insert(schema.incidents)
      .values({
        websiteId,
        status: "open",
        severity: "critical",
        title: `${site.canonicalDomain} ${reasonCategory}`,
        observedFailure: reasonDetail || "Consecutive monitoring probes failed",
        rootCause: "unknown",
        evidence: probe.evidence ?? {},
        timeline,
        startedAt,
        confirmedAt: now,
        resolvedAt: null,
        failureCount: nextFailures,
      })
      .returning();

    const incident = createdIncidents[0];

    await db
      .update(schema.websites)
      .set({
        healthStatus: "down",
        ...liveIpPatch,
        ...(prevHealth !== "down"
          ? { previousHealthStatus: prevHealth, lastStatusChangeAt: now }
          : {}),
        updatedAt: now,
      })
      .where(eq(schema.websites.id, websiteId));

    await createDeduplicatedNotification({
      websiteId,
      category: "incident",
      severity: "critical",
      title: wasUp
        ? `UP → DOWN Outage: ${site.canonicalDomain} (${reasonCategory})`
        : `Outage confirmed: ${site.canonicalDomain} (${reasonCategory})`,
      body: wasUp
        ? `Was UP, confirmed DOWN after ${nextFailures} failed checks. Reason: ${reasonDetail}.`
        : `${reasonDetail} (${reasonCategory}). Root cause unknown until verified.`,
      actionUrl: `/websites/${websiteId}`,
      dedupeKey: `incident-open-${incident.id}`,
    });

    await logActivity({
      websiteId,
      clientId: site.clientId,
      actorLabel: "Monitoring Worker",
      eventType: "incident_opened",
      summary: `${wasUp ? "UP → DOWN outage" : "Confirmed outage incident"} on ${site.canonicalDomain} (${reasonCategory})`,
      metadata: { incidentId: incident.id, statusCode: probe.statusCode, reason: reasonDetail },
    });

    return {
      websiteId,
      outcome: probe.outcome,
      consecutiveFailures: nextFailures,
      incidentAction: "opened",
      incidentId: incident.id,
    };
  }

  const nextSoftHealth = probe.healthHint === "down" ? "down" : "degraded";
  await db
    .update(schema.websites)
    .set({
      healthStatus: nextSoftHealth,
      ...liveIpPatch,
      ...(prevHealth !== nextSoftHealth
        ? { previousHealthStatus: prevHealth, lastStatusChangeAt: now }
        : {}),
      updatedAt: now,
    })
    .where(eq(schema.websites.id, websiteId));

  if (prevHealth === "healthy") {
    await createDeduplicatedNotification({
      websiteId,
      category: "incident",
      severity: "critical",
      title: `UP → DOWN: ${site.canonicalDomain} (${reasonCategory})`,
      body: `Was UP, just went DOWN. Reason: ${reasonDetail}.`,
      actionUrl: `/websites/${websiteId}`,
      dedupeKey: `up-to-down-${websiteId}-${Math.floor(now.getTime() / 300000)}`,
    });
  }

  return {
    websiteId,
    outcome: probe.outcome,
    consecutiveFailures: nextFailures,
    incidentAction: "none",
  };
}

export async function runAllEnabledUptimeProbes(): Promise<
  Array<{ websiteId: number; ok: boolean; error?: string }>
> {
  const db = getDb();
  const configs = await db
    .select()
    .from(schema.monitoringConfigs)
    .where(eq(schema.monitoringConfigs.isEnabled, true));

  const results: Array<{ websiteId: number; ok: boolean; error?: string }> = [];

  for (const cfg of configs) {
    try {
      await runUptimeProbeForWebsite(cfg.websiteId);
      results.push({ websiteId: cfg.websiteId, ok: true });
    } catch (err) {
      // Fault isolation: one failing probe or SSRF block must never stop sibling sites
      results.push({
        websiteId: cfg.websiteId,
        ok: false,
        error: err instanceof Error ? err.message : "Probe error",
      });
    }
  }

  return results;
}

export async function runPerformanceCheckForWebsite(websiteId: number): Promise<{
  websiteId: number;
  measurementSource: string;
  performanceScore: number | null;
  ttfbMs: number | null;
}> {
  const db = getDb();
  const siteRows = await db
    .select()
    .from(schema.websites)
    .where(eq(schema.websites.id, websiteId))
    .limit(1);

  const site = siteRows[0];
  if (!site) throw new Error(`Website ${websiteId} not found`);

  const now = new Date();
  const psiKey = process.env.PAGESPEED_API_KEY?.trim();

  if (psiKey) {
    try {
      const apiUrl = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(
        site.canonicalUrl
      )}&strategy=mobile&key=${encodeURIComponent(psiKey)}`;
      const res = await fetch(apiUrl, { signal: AbortSignal.timeout(10000) });
      if (res.ok) {
        const json = (await res.json()) as {
          lighthouseResult?: {
            categories?: { performance?: { score?: number } };
            audits?: {
              "server-response-time"?: { numericValue?: number };
              "largest-contentful-paint"?: { numericValue?: number };
              "cumulative-layout-shift"?: { displayValue?: string };
            };
          };
        };
        const scoreRaw = json.lighthouseResult?.categories?.performance?.score;
        const score = typeof scoreRaw === "number" ? Math.round(scoreRaw * 100) : null;
        const ttfbMs = Math.round(
          json.lighthouseResult?.audits?.["server-response-time"]?.numericValue ?? 0
        );
        const lcpMs = Math.round(
          json.lighthouseResult?.audits?.["largest-contentful-paint"]?.numericValue ?? 0
        );
        const clsScore =
          json.lighthouseResult?.audits?.["cumulative-layout-shift"]?.displayValue ?? null;

        await db.insert(schema.performanceRuns).values({
          websiteId,
          checkedAt: now,
          measurementSource: "lighthouse_psi",
          performanceScore: score,
          ttfbMs,
          lcpMs,
          clsScore,
          rawSummary: { provider: "Google PageSpeed Insights v5" },
        });
        await db
          .update(schema.monitoringConfigs)
          .set({ lastPerformanceAt: now })
          .where(eq(schema.monitoringConfigs.websiteId, websiteId));

        return { websiteId, measurementSource: "lighthouse_psi", performanceScore: score, ttfbMs };
      }
    } catch {
      // fall through to synthetic HTTP probe
    }
  }

  // Fallback labeled synthetic HTTP pure-TTFB probe
  let ttfbMs: number | null = null;
  let score: number | null = null;
  try {
    const probe = await safePublicFetch(site.canonicalUrl, { timeoutMs: 15000 });
    ttfbMs = probe.ttfbMs;
    score = computeCalibratedPerfScore(ttfbMs);
  } catch {
    ttfbMs = null;
    score = null;
  }

  await db.insert(schema.performanceRuns).values({
    websiteId,
    checkedAt: now,
    measurementSource: "synthetic_http_probe",
    performanceScore: score,
    ttfbMs,
    lcpMs: ttfbMs ? Math.round(ttfbMs * 1.6) : null,
    clsScore: ttfbMs ? "0.03" : null,
    rawSummary: {
      note: "Measured via pure final-hop HTTP TTFB probe (configure PAGESPEED_API_KEY for full Lighthouse PSI)",
    },
  });

  await db
    .update(schema.monitoringConfigs)
    .set({ lastPerformanceAt: now })
    .where(eq(schema.monitoringConfigs.websiteId, websiteId));

  return { websiteId, measurementSource: "synthetic_http_probe", performanceScore: score, ttfbMs };
}

export async function scanRenewalsForWebsite(
  websiteId: number,
  nowDate = new Date()
): Promise<{
  remindersTriggered: number;
  missingDates: string[];
}> {
  const db = getDb();
  const siteRows = await db
    .select()
    .from(schema.websites)
    .where(eq(schema.websites.id, websiteId))
    .limit(1);

  const site = siteRows[0];
  if (!site) throw new Error(`Website ${websiteId} not found`);

  const cfgRows = await db
    .select()
    .from(schema.monitoringConfigs)
    .where(eq(schema.monitoringConfigs.websiteId, websiteId))
    .limit(1);

  const thresholds = (cfgRows[0]?.renewalReminderDays ?? [30, 14, 7]).slice().sort((a, b) => a - b);

  const checks: Array<{
    key: "domain" | "ssl" | "hosting";
    category: "renewal_domain" | "renewal_ssl" | "renewal_hosting";
    label: string;
    date: Date | null;
  }> = [
    { key: "domain", category: "renewal_domain", label: "Domain", date: site.domainExpiryDate },
    { key: "ssl", category: "renewal_ssl", label: "SSL Certificate", date: site.sslExpiryDate },
    { key: "hosting", category: "renewal_hosting", label: "Hosting Plan", date: site.hostingExpiryDate },
  ];

  let remindersTriggered = 0;
  const missingDates: string[] = [];

  for (const item of checks) {
    if (!item.date) {
      missingDates.push(item.key);
      continue;
    }

    const daysRemaining = Math.ceil((item.date.getTime() - nowDate.getTime()) / (24 * 60 * 60 * 1000));
    if (daysRemaining < 0) continue;

    // Pick tightest matching reminder bucket (e.g. 7, 14, 30)
    const matchedBucket = thresholds.find((t) => daysRemaining <= t);
    if (matchedBucket !== undefined) {
      const dateStr = item.date.toISOString().slice(0, 10);
      const dedupeKey = `renewal-${item.key}-${websiteId}-${dateStr}-${matchedBucket}d`;
      await createDeduplicatedNotification({
        websiteId,
        category: item.category,
        severity: matchedBucket <= 7 ? "critical" : "warning",
        title: `${item.label} expires in ${daysRemaining} days: ${site.canonicalDomain}`,
        body: `${item.label} expiry on ${dateStr} matched ${matchedBucket}-day renewal threshold.`,
        actionUrl: `/websites/${websiteId}`,
        dedupeKey,
      });
      remindersTriggered++;
    }
  }

  return { remindersTriggered, missingDates };
}
