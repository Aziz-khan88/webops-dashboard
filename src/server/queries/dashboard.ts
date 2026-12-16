import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import { canAccessClient, type AuthenticatedUser } from "@/server/security/auth";

export async function getAccessibleClients(user: AuthenticatedUser) {
  const db = getDb();
  const all = await db.select().from(schema.clients).orderBy(schema.clients.name);
  return all.filter((c) => canAccessClient(user, c));
}

export async function getAccessibleWebsites(
  user: AuthenticatedUser,
  filters?: {
    q?: string;
    platform?: string;
    health?: string;
    ownership?: string;
    recordType?: "in_house" | "client" | "all";
    renewalWindow?: string;
    audit?: string;
    lifecycle?: string;
    clientId?: number;
  }
) {
  const db = getDb();
  const accessibleClients = await getAccessibleClients(user);
  const clientMap = new Map(accessibleClients.map((c) => [c.id, c]));
  const clientIds = accessibleClients.map((c) => c.id);

  if (clientIds.length === 0) {
    return [];
  }

  const allSites = await db
    .select()
    .from(schema.websites)
    .where(inArray(schema.websites.clientId, clientIds))
    .orderBy(schema.websites.canonicalDomain);

  const siteIds = allSites.map((s) => s.id);
  const [allEnvs, allDomains, allHosting, allUsers, allPerf, allIncidents, allChecks, allConfigs] =
    await Promise.all([
      siteIds.length
        ? db
            .select()
            .from(schema.websiteEnvironments)
            .where(inArray(schema.websiteEnvironments.websiteId, siteIds))
        : [],
      siteIds.length
        ? db
            .select()
            .from(schema.websiteDomains)
            .where(inArray(schema.websiteDomains.websiteId, siteIds))
        : [],
      db.select().from(schema.hostingAccounts),
      db
        .select({
          id: schema.users.id,
          name: schema.users.name,
          initials: schema.users.initials,
          avatarColor: schema.users.avatarColor,
          jobTitle: schema.users.jobTitle,
          role: schema.users.role,
        })
        .from(schema.users),
      siteIds.length
        ? db
            .selectDistinctOn([schema.performanceRuns.websiteId])
            .from(schema.performanceRuns)
            .where(inArray(schema.performanceRuns.websiteId, siteIds))
            .orderBy(asc(schema.performanceRuns.websiteId), desc(schema.performanceRuns.checkedAt))
        : [],
      siteIds.length
        ? db
            .select()
            .from(schema.incidents)
            .where(and(inArray(schema.incidents.websiteId, siteIds), eq(schema.incidents.status, "open")))
            .orderBy(desc(schema.incidents.confirmedAt))
        : [],
      siteIds.length
        ? db
            .selectDistinctOn([schema.uptimeChecks.websiteId])
            .from(schema.uptimeChecks)
            .where(inArray(schema.uptimeChecks.websiteId, siteIds))
            .orderBy(asc(schema.uptimeChecks.websiteId), desc(schema.uptimeChecks.checkedAt))
        : [],
      siteIds.length
        ? db
            .select()
            .from(schema.monitoringConfigs)
            .where(inArray(schema.monitoringConfigs.websiteId, siteIds))
        : [],
    ]);

  const hostingMap = new Map(allHosting.map((h) => [h.id, h]));
  const userMap = new Map(allUsers.map((u) => [u.id, u]));

  const envsBySite = new Map<number, typeof allEnvs>();
  for (const e of allEnvs) {
    const arr = envsBySite.get(e.websiteId) ?? [];
    arr.push(e);
    envsBySite.set(e.websiteId, arr);
  }

  const domainsBySite = new Map<number, typeof allDomains>();
  for (const d of allDomains) {
    const arr = domainsBySite.get(d.websiteId) ?? [];
    arr.push(d);
    domainsBySite.set(d.websiteId, arr);
  }

  const latestPerfBySite = new Map<number, (typeof allPerf)[0]>();
  for (const p of allPerf) {
    if (!latestPerfBySite.has(p.websiteId)) {
      latestPerfBySite.set(p.websiteId, p);
    }
  }

  const openIncidentBySite = new Map<number, (typeof allIncidents)[0]>();
  for (const inc of allIncidents) {
    if (inc.status === "open" && !openIncidentBySite.has(inc.websiteId)) {
      openIncidentBySite.set(inc.websiteId, inc);
    }
  }

  const latestCheckBySite = new Map<number, (typeof allChecks)[0]>();
  for (const chk of allChecks) {
    if (!latestCheckBySite.has(chk.websiteId)) {
      latestCheckBySite.set(chk.websiteId, chk);
    }
  }

  const configBySite = new Map(allConfigs.map((c) => [c.websiteId, c]));

  const now = Date.now();
  const enriched = allSites.map((site) => {
    const client = clientMap.get(site.clientId)!;
    const hostingAccount = site.hostingAccountId ? hostingMap.get(site.hostingAccountId) ?? null : null;
    const owner = site.internalOwnerId ? userMap.get(site.internalOwnerId) ?? null : null;
    const renewalOwner = site.renewalOwnerId ? userMap.get(site.renewalOwnerId) ?? null : null;
    const environments = envsBySite.get(site.id) ?? [];
    const prodEnv = environments.find((e) => e.envType === "production") ?? environments[0] ?? null;
    const domains = domainsBySite.get(site.id) ?? [];
    const latestPerf = latestPerfBySite.get(site.id) ?? null;
    const openIncident = openIncidentBySite.get(site.id) ?? null;
    const latestCheck = latestCheckBySite.get(site.id) ?? null;
    const monitoringConfig = configBySite.get(site.id) ?? null;

    const expiryCandidates = [site.domainExpiryDate, site.sslExpiryDate, site.hostingExpiryDate]
      .filter((d): d is Date => Boolean(d))
      .map((d) => Math.ceil((d.getTime() - now) / (24 * 60 * 60 * 1000)));
    const nearestExpiryDays =
      expiryCandidates.length > 0 ? Math.min(...expiryCandidates) : null;

    let statusSummary: {
      state: "up" | "degraded" | "down" | "pending";
      label: string;
      detail: string;
    };

    if (site.healthStatus === "down") {
      const label = latestCheck?.failureCategory
        ? `DOWN · ${latestCheck.failureCategory}`
        : latestCheck?.outcome === "dns_error"
        ? "DOWN · DNS Error"
        : latestCheck?.outcome === "timeout"
        ? "DOWN · Timeout"
        : latestCheck?.outcome === "tls_error"
        ? "DOWN · SSL / TLS Error"
        : latestCheck?.statusCode && latestCheck.statusCode >= 400
        ? `DOWN · HTTP ${latestCheck.statusCode}`
        : "DOWN · Unreachable";
      statusSummary = {
        state: "down",
        label,
        detail:
          latestCheck?.observedFailure ||
          openIncident?.observedFailure ||
          "Endpoint unreachable during live check",
      };
    } else if (site.healthStatus === "degraded") {
      statusSummary = {
        state: "degraded",
        label: latestCheck?.failureCategory
          ? `WARN · ${latestCheck.failureCategory}`
          : latestCheck?.statusCode
          ? `ERROR · HTTP ${latestCheck.statusCode}`
          : "DEGRADED",
        detail:
          latestCheck?.observedFailure || "Endpoint returned error or partial failure",
      };
    } else if (site.healthStatus === "healthy") {
      if (nearestExpiryDays !== null && nearestExpiryDays < 0) {
        statusSummary = {
          state: "down",
          label: "DOWN · SSL Expired",
          detail: `Certificate expired ${Math.abs(nearestExpiryDays)}d ago`,
        };
      } else {
        const wafProtected = Boolean(
          (latestCheck?.evidence as Record<string, unknown> | undefined)?.wafProtected
        );
        statusSummary = {
          state: "up",
          label: wafProtected
            ? "UP · WAF Protected"
            : `UP · HTTP ${latestCheck?.statusCode ?? 200}`,
          detail: latestCheck?.responseTimeMs
            ? `Responded in ${latestCheck.responseTimeMs}ms`
            : "Online",
        };
      }
    } else {
      statusSummary = {
        state: "pending",
        label: "CHECKING...",
        detail: "Queued for live probe",
      };
    }

    const hostStatusSource = site.fieldProvenance?.hostingStatus?.source ?? "";
    const failCat = latestCheck?.failureCategory ?? "";
    const likelyLeftCategories = new Set([
      "DNS Error",
      "Parked / For Sale",
      "Parked / Expired",
      "cPanel / Unconfigured",
      "Hijacked / Spam",
    ]);
    let likelyClientLeftReason = "";
    if (site.lifecycleStatus === "active") {
      if (hostStatusSource.includes("Close/remove")) {
        likelyClientLeftReason = hostStatusSource;
      } else if (likelyLeftCategories.has(failCat)) {
        likelyClientLeftReason = latestCheck?.observedFailure || failCat;
      }
    }
    const likelyClientLeft = Boolean(likelyClientLeftReason);

    return {
      ...site,
      client,
      hostingAccount,
      owner,
      renewalOwner,
      environments,
      prodEnv,
      domains,
      latestPerf,
      openIncident,
      latestCheck,
      monitoringEnabled: Boolean(monitoringConfig?.isEnabled),
      lastCheckAt: monitoringConfig?.lastCheckAt ?? latestCheck?.checkedAt ?? null,
      statusSummary,
      nearestExpiryDays,
      likelyClientLeft,
      likelyClientLeftReason,
    };
  });

  return enriched.filter((item) => {
    if (filters?.clientId && item.clientId !== filters.clientId) return false;
    if (filters?.recordType === "in_house" && item.client.recordType !== "in_house") return false;
    if (filters?.recordType === "client" && item.client.recordType !== "client") return false;
    if (filters?.lifecycle && filters.lifecycle !== "all") {
      if (filters.lifecycle === "likely_left") {
        if (!item.likelyClientLeft) return false;
      } else if (filters.lifecycle === "recently_updated") {
        if (!item.lastWorkUpdateAt && !item.lastWorkSummary) return false;
      } else if (item.lifecycleStatus !== filters.lifecycle) {
        return false;
      }
    }
    if (filters?.platform && filters.platform !== "all" && item.platform !== filters.platform) {
      return false;
    }
    if (filters?.health && filters.health !== "all" && item.healthStatus !== filters.health) {
      return false;
    }
    if (filters?.ownership && filters.ownership !== "all" && item.ownershipType !== filters.ownership) {
      return false;
    }
    if (filters?.renewalWindow && filters.renewalWindow !== "all") {
      if (filters.renewalWindow === "missing") {
        if (item.domainExpiryDate && item.sslExpiryDate && item.hostingExpiryDate) return false;
      } else {
        const maxDays = Number.parseInt(filters.renewalWindow, 10);
        if (item.nearestExpiryDays === null || item.nearestExpiryDays > maxDays) return false;
      }
    }
    if (filters?.audit && filters.audit !== "all") {
      const credSource = item.fieldProvenance?.credentialAudit?.source ?? "";
      const hostStatusSource = item.fieldProvenance?.hostingStatus?.source ?? "";
      if (filters.audit === "rotation_needed" && !credSource.includes("Rotation Required")) {
        return false;
      }
      if (filters.audit === "password_reused" && !credSource.includes("Reused")) {
        return false;
      }
      if (filters.audit === "password_updated" && !credSource.includes("Password Updated")) {
        return false;
      }
      if (filters.audit === "support_issue" && !hostStatusSource.includes("Support issue")) {
        return false;
      }
      if (filters.audit === "close_hosting" && !hostStatusSource.includes("Close/remove")) {
        return false;
      }
      if (
        filters.audit === "staging" &&
        !item.canonicalDomain.includes("/") &&
        !item.environments.some((e) => e.envType === "staging")
      ) {
        return false;
      }
      if (
        filters.audit === "cloud_git" &&
        !item.prodEnv &&
        item.dnsProvider !== "AWS Route 53"
      ) {
        return false;
      }
    }
    if (filters?.q && filters.q.trim()) {
      const q = filters.q.trim().toLowerCase();
      const provenanceValues = Object.values(item.fieldProvenance ?? {})
        .map((p) => p?.source ?? "")
        .join(" ");
      const haystack = [
        item.name,
        item.canonicalDomain,
        item.canonicalUrl,
        item.platformDetail,
        item.missingAccessInstruction,
        item.publicEndpointIp,
        item.originIp,
        item.sslIssuer,
        item.client.name,
        item.owner?.name ?? "",
        item.renewalOwner?.name ?? "",
        item.hostingAccount?.displayName ?? "",
        item.hostingAccount?.provider ?? "",
        item.hostingAccount?.serverName ?? "",
        item.hostingAccount?.accountIdentifier ?? "",
        item.registrarName,
        item.dnsProvider,
        item.statusSummary.label,
        item.statusSummary.detail,
        provenanceValues,
        ...item.domains.map((d) => d.domain),
        ...item.environments.map((e) => e.repoUrl),
        ...item.environments.map((e) => e.providerProjectId),
        ...item.environments.map((e) => e.url),
        ...item.environments.map((e) => e.declaredBranch),
        ...item.environments.map((e) => e.awsService),
        ...item.environments.map((e) => e.awsRegion),
        ...item.environments.map((e) => e.accountOrTeam),
        ...item.environments.map((e) => e.providerType),
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export async function getOverviewPayload(user: AuthenticatedUser) {
  const db = getDb();
  const sites = await getAccessibleWebsites(user);
  const siteIds = sites.map((s) => s.id);

  const [allTasks, allNotifications, allUsers, schedulerRows, allIntegrations] = await Promise.all([
    siteIds.length
      ? db
          .select()
          .from(schema.aiTasks)
          .where(inArray(schema.aiTasks.websiteId, siteIds))
          .orderBy(desc(schema.aiTasks.updatedAt))
      : [],
    db.select().from(schema.notifications).orderBy(desc(schema.notifications.createdAt)).limit(30),
    db
      .select({
        id: schema.users.id,
        name: schema.users.name,
        initials: schema.users.initials,
        avatarColor: schema.users.avatarColor,
        jobTitle: schema.users.jobTitle,
        role: schema.users.role,
      })
      .from(schema.users),
    db.select().from(schema.schedulerState).where(eq(schema.schedulerState.key, "heartbeat")).limit(1),
    db.select().from(schema.providerIntegrations),
  ]);

  const siteMap = new Map(sites.map((s) => [s.id, s]));
  const userMap = new Map(allUsers.map((u) => [u.id, u]));

  const accessibleNotifications = allNotifications.filter(
    (n) => !n.websiteId || siteMap.has(n.websiteId)
  );

  const activeSites = sites.filter((s) => s.lifecycleStatus === "active");
  const lifecycleCounts = {
    active: activeSites.length,
    clientLeft: sites.filter((s) => s.lifecycleStatus === "client_left").length,
    paused: sites.filter((s) => s.lifecycleStatus === "paused").length,
    archived: sites.filter((s) => s.lifecycleStatus === "archived").length,
    likelyLeft: activeSites.filter((s) => s.likelyClientLeft).length,
    recentlyUpdated: sites.filter((s) => Boolean(s.lastWorkUpdateAt || s.lastWorkSummary)).length,
  };

  const openIncidentsCount = activeSites.filter((s) => Boolean(s.openIncident)).length;
  const renewalsDueCount = activeSites.filter(
    (s) => s.nearestExpiryDays !== null && s.nearestExpiryDays <= 30
  ).length;
  const tasksAwaitingReview = allTasks.filter(
    (t) =>
      t.workflowStatus === "needs_review" ||
      t.workflowStatus === "conflict_reapproval_required"
  );

  // Build Needs Attention Queue
  const attentionItems: Array<{
    id: string;
    websiteId: number;
    domain: string;
    title: string;
    subtitle: string;
    badge: string;
    severity: "critical" | "warning" | "info";
    priority: number;
    initials: string;
    avatarColor: string;
    href: string;
  }> = [];

  for (const t of tasksAwaitingReview) {
    const s = siteMap.get(t.websiteId);
    const assignee = t.assigneeId ? userMap.get(t.assigneeId) : null;
    if (s) {
      const isConflict = t.workflowStatus === "conflict_reapproval_required";
      attentionItems.push({
        id: `task-${t.id}`,
        websiteId: s.id,
        domain: s.canonicalDomain,
        title: t.title,
        subtitle: `${s.canonicalDomain} · ${t.actionType === "wp_create_draft_post" ? "Draft preview" : "Diff review"}`,
        badge: isConflict ? "RE-APPROVAL" : "NEEDS REVIEW",
        severity: isConflict ? "critical" : "warning",
        priority: isConflict ? 0 : 1,
        initials: assignee?.initials ?? "ED",
        avatarColor: assignee?.avatarColor ?? "emerald",
        href: `/tasks?taskId=${t.id}`,
      });
    }
  }

  for (const s of activeSites) {
    const initials = s.owner?.initials ?? "OP";
    const avatarColor = s.owner?.avatarColor ?? "violet";
    const hostStatusSource = s.fieldProvenance?.hostingStatus?.source ?? "";
    const credSource = s.fieldProvenance?.credentialAudit?.source ?? "";

    if (s.openIncident) {
      attentionItems.push({
        id: `inc-${s.openIncident.id}`,
        websiteId: s.id,
        domain: s.canonicalDomain,
        title: `Outage: ${s.canonicalDomain}`,
        subtitle: `${s.client.name} · ${s.openIncident.observedFailure}`,
        badge: "OUTAGE",
        severity: "critical",
        priority: 2,
        initials,
        avatarColor,
        href: `/websites/${s.id}`,
      });
    }
    if (s.nearestExpiryDays !== null && s.nearestExpiryDays <= 30) {
      const isExpired = s.nearestExpiryDays < 0;
      attentionItems.push({
        id: `ren-${s.id}`,
        websiteId: s.id,
        domain: s.canonicalDomain,
        title: isExpired
          ? `SSL / Domain expired · ${s.canonicalDomain}`
          : `Renewal due · ${s.canonicalDomain}`,
        subtitle: isExpired
          ? `${s.client.name} · Expired ${Math.abs(s.nearestExpiryDays)}d ago`
          : `${s.client.name} · Expires in ${s.nearestExpiryDays}d`,
        badge: isExpired ? "SSL EXPIRED" : `${s.nearestExpiryDays}D DUE`,
        severity: isExpired || s.nearestExpiryDays <= 7 ? "critical" : "warning",
        priority: isExpired || s.nearestExpiryDays <= 7 ? 3 : 4,
        initials,
        avatarColor,
        href: `/websites/${s.id}`,
      });
    }
    if (hostStatusSource.includes("Support issue")) {
      attentionItems.push({
        id: `support-${s.id}`,
        websiteId: s.id,
        domain: s.canonicalDomain,
        title: `Support issue · ${s.canonicalDomain}`,
        subtitle: `${s.client.name} · ${hostStatusSource}`,
        badge: "SUPPORT ISSUE",
        severity: "warning",
        priority: 5,
        initials,
        avatarColor,
        href: `/websites/${s.id}`,
      });
    }
    if (hostStatusSource.includes("Close/remove")) {
      attentionItems.push({
        id: `close-${s.id}`,
        websiteId: s.id,
        domain: s.canonicalDomain,
        title: `Close hosting · ${s.canonicalDomain}`,
        subtitle: `${s.client.name} · ${hostStatusSource}`,
        badge: "CLOSE HOSTING",
        severity: "warning",
        priority: 6,
        initials,
        avatarColor,
        href: `/websites/${s.id}`,
      });
    }
    if (s.hostMatchStatus === "ambiguous_review") {
      attentionItems.push({
        id: `host-${s.id}`,
        websiteId: s.id,
        domain: s.canonicalDomain,
        title: `Confirm host match · ${s.canonicalDomain}`,
        subtitle: `${s.hostMatchCandidates.length} company hosts matched`,
        badge: "REVIEW HOST",
        severity: "warning",
        priority: 7,
        initials,
        avatarColor,
        href: `/websites/${s.id}`,
      });
    }
    if (s.hostMatchStatus === "client_invite_required") {
      attentionItems.push({
        id: `invite-${s.id}`,
        websiteId: s.id,
        domain: s.canonicalDomain,
        title: `Client access needed · ${s.canonicalDomain}`,
        subtitle: `${s.client.name} · Awaiting invite`,
        badge: "CLIENT INVITE",
        severity: "warning",
        priority: 8,
        initials,
        avatarColor,
        href: `/websites/${s.id}`,
      });
    }
    if (credSource.includes("Rotation Required")) {
      attentionItems.push({
        id: `rotate-${s.id}`,
        websiteId: s.id,
        domain: s.canonicalDomain,
        title: `Rotate password & link vault · ${s.canonicalDomain}`,
        subtitle: `${s.client.name} · ${credSource}`,
        badge: credSource.includes("Reused") ? "REUSED PW" : "ROTATE PW",
        severity: "info",
        priority: credSource.includes("Reused") ? 9 : 10,
        initials,
        avatarColor,
        href: `/websites/${s.id}`,
      });
    } else if (s.needsVaultLink && s.hostMatchStatus !== "client_invite_required") {
      attentionItems.push({
        id: `vault-${s.id}`,
        websiteId: s.id,
        domain: s.canonicalDomain,
        title: `Missing vault ref · ${s.canonicalDomain}`,
        subtitle: `${s.client.name} · Add opaque vault reference`,
        badge: "NO VAULT",
        severity: "info",
        priority: 11,
        initials,
        avatarColor,
        href: `/websites/${s.id}`,
      });
    }
  }

  attentionItems.sort((a, b) => a.priority - b.priority || a.domain.localeCompare(b.domain));

  const enrichedTasks = allTasks.map((t) => ({
    ...t,
    website: siteMap.get(t.websiteId) ?? null,
    assignee: t.assigneeId ? userMap.get(t.assigneeId) ?? null : null,
    requester: t.requesterId ? userMap.get(t.requesterId) ?? null : null,
  }));

  const platformCounts = {
    all: activeSites.length,
    wordpress: activeSites.filter((s) => s.platform === "wordpress").length,
    shopify: activeSites.filter((s) => s.platform === "shopify").length,
    custom: activeSites.filter((s) => s.platform === "custom").length,
    other: activeSites.filter((s) => s.platform === "other").length,
  };

  const richnessScore = (s: (typeof sites)[number]) => {
    let score = 0;
    if (s.lastWorkUpdateAt) score += 20;
    if (s.healthStatus === "healthy") score += 30;
    else if (s.healthStatus !== "unknown") score += 15;
    if (s.latestPerf?.performanceScore !== null && s.latestPerf?.performanceScore !== undefined) score += 18;
    if (s.nearestExpiryDays !== null) score += 12;
    if (s.prodEnv?.repoUrl) score += 12;
    if (s.dnsProvider) score += 6;
    if (s.hostingAccount) score += 5;
    if (s.adminUrl) score += 4;
    if (s.openIncident) score += 10;
    return score;
  };

  const overviewSites = [...activeSites].sort((a, b) => {
    const diff = richnessScore(b) - richnessScore(a);
    return diff !== 0 ? diff : a.canonicalDomain.localeCompare(b.canonicalDomain);
  });

  const upCount = activeSites.filter((s) => s.statusSummary.state === "up").length;
  const degradedCount = activeSites.filter((s) => s.statusSummary.state === "degraded").length;
  const downCount = activeSites.filter((s) => s.statusSummary.state === "down").length;
  const pendingCount = activeSites.filter((s) => s.statusSummary.state === "pending").length;
  const checkedTotal = upCount + degradedCount + downCount;
  const uptimePercent = checkedTotal > 0 ? Math.round((upCount / checkedTotal) * 100) : 0;
  const monitoredCount = activeSites.filter((s) => s.monitoringEnabled).length;

  const perfSites = activeSites.filter(
    (s) =>
      s.healthStatus === "healthy" &&
      s.latestPerf?.ttfbMs !== null &&
      s.latestPerf?.ttfbMs !== undefined
  );
  const latencyBuckets = {
    fast: perfSites.filter((s) => (s.latestPerf?.ttfbMs ?? 9999) < 250).length,
    good: perfSites.filter((s) => {
      const t = s.latestPerf?.ttfbMs ?? 9999;
      return t >= 250 && t < 600;
    }).length,
    moderate: perfSites.filter((s) => {
      const t = s.latestPerf?.ttfbMs ?? 9999;
      return t >= 600 && t < 1200;
    }).length,
    slow: perfSites.filter((s) => (s.latestPerf?.ttfbMs ?? 0) >= 1200).length,
    avgTtfbMs:
      perfSites.length > 0
        ? Math.round(
            perfSites.reduce((acc, s) => acc + (s.latestPerf?.ttfbMs ?? 0), 0) / perfSites.length
          )
        : 0,
    avgPerfScore:
      perfSites.length > 0
        ? Math.round(
            perfSites.reduce((acc, s) => acc + (s.latestPerf?.performanceScore ?? 0), 0) /
              perfSites.length
          )
        : 0,
  };

  const errorBreakdown = {
    dns_error: activeSites.filter((s) => s.latestCheck?.outcome === "dns_error").length,
    ssl_issue: activeSites.filter(
      (s) =>
        s.latestCheck?.outcome === "tls_error" ||
        (s.nearestExpiryDays !== null && s.nearestExpiryDays <= 30)
    ).length,
    http_error: activeSites.filter(
      (s) => s.healthStatus !== "healthy" && s.latestCheck?.outcome === "http_error"
    ).length,
    timeout: activeSites.filter((s) => s.latestCheck?.outcome === "timeout").length,
    access_flag: activeSites.filter(
      (s) =>
        (s.fieldProvenance?.hostingStatus?.source ?? "").includes("Support issue") ||
        s.hostMatchStatus === "client_invite_required"
    ).length,
  };

  const recentAlerts = accessibleNotifications
    .filter((n) => n.category === "incident" || n.category === "recovery")
    .slice(0, 12);

  return {
    user,
    metrics: {
      totalSites: activeSites.length,
      openIncidents: openIncidentsCount,
      renewalsDue: renewalsDueCount,
      tasksAwaitingReview: tasksAwaitingReview.length,
    },
    lifecycleCounts,
    platformCounts,
    analytics: {
      statusBreakdown: {
        up: upCount,
        degraded: degradedCount,
        down: downCount,
        pending: pendingCount,
        uptimePercent,
        monitoredCount,
      },
      latencyBuckets,
      errorBreakdown,
    },
    sites: overviewSites,
    attentionItems: attentionItems.slice(0, 8),
    tasks: enrichedTasks,
    notifications: accessibleNotifications,
    recentAlerts,
    unreadNotificationsCount: accessibleNotifications.filter((n) => !n.isRead).length,
    users: allUsers,
    integrations: allIntegrations,
    lastWorkerTick: schedulerRows[0]?.lastRunAt ?? null,
    hasDemoData: sites.some((s) => s.isDemo),
  };
}
