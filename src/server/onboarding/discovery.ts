import dns from "node:dns/promises";
import tls from "node:tls";
import { eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import type { FieldProvenanceEntry, PlatformType } from "@/server/db/schema";
import { logActivity } from "@/server/activity";
import { safePublicFetch, SsrfBlockedError, validatePublicDestination } from "@/server/security/ssrf";

export interface NormalizedUrlInfo {
  canonicalUrl: string;
  canonicalDomain: string;
  bareDomain: string;
  aliases: string[];
}

export function normalizeWebsiteUrl(rawInput: string): NormalizedUrlInfo {
  let trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error("URL is required");
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = `https://${trimmed}`;
  }
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only HTTP and HTTPS URLs are supported");
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (!host || !host.includes(".")) {
    throw new Error("Enter a valid public domain name (e.g. https://example.com)");
  }
  const bareDomain = host.startsWith("www.") ? host.slice(4) : host;
  const canonicalDomain = host;
  const canonicalUrl = `${parsed.protocol}//${canonicalDomain}${parsed.port ? `:${parsed.port}` : ""}`;
  const aliases = Array.from(new Set([canonicalDomain, bareDomain, `www.${bareDomain}`]));
  return {
    canonicalUrl,
    canonicalDomain,
    bareDomain,
    aliases,
  };
}

function detectPlatformFromHttp(
  headers: Record<string, string>,
  html: string
): { platform: PlatformType; detail: string; source: string } | null {
  const lowerHtml = html.toLowerCase();
  if (
    headers["x-shopid"] ||
    headers["x-shopify-stage"] ||
    lowerHtml.includes("cdn.shopify.com") ||
    lowerHtml.includes("shopify.theme")
  ) {
    return { platform: "shopify", detail: "Shopify Storefront", source: "HTTP Headers / HTML" };
  }

  if (
    headers["x-pingback"] ||
    (headers["link"] && headers["link"].includes("wp-json")) ||
    lowerHtml.includes("wp-content/") ||
    lowerHtml.includes('name="generator" content="wordpress')
  ) {
    const match = html.match(/content=["']WordPress\s*([\d.]+)?["']/i);
    return {
      platform: "wordpress",
      detail: match?.[1] ? `WordPress ${match[1]}` : "WordPress",
      source: "HTTP Headers / HTML",
    };
  }

  if (
    headers["x-powered-by"]?.toLowerCase().includes("next.js") ||
    headers["x-vercel-id"] ||
    lowerHtml.includes("__next")
  ) {
    return {
      platform: "custom",
      detail: headers["x-powered-by"] || "Next.js / Custom Web App",
      source: "HTTP Headers",
    };
  }

  if (lowerHtml.includes("ghost")) {
    return { platform: "other", detail: "Ghost CMS", source: "HTML Meta" };
  }

  return null;
}

function detectDnsProvider(nsRecords: string[]): string {
  const joined = nsRecords.join(" ").toLowerCase();
  if (joined.includes("cloudflare")) return "Cloudflare";
  if (joined.includes("awsdns")) return "AWS Route 53";
  if (joined.includes("domaincontrol")) return "GoDaddy DNS";
  if (joined.includes("registrar-servers") || joined.includes("namecheaphosting")) return "Namecheap DNS";
  if (joined.includes("digitalocean")) return "DigitalOcean DNS";
  if (joined.includes("vercel-dns")) return "Vercel DNS";
  return nsRecords[0] ? `Custom NS (${nsRecords[0]})` : "";
}

async function probeTlsCertificate(
  hostname: string,
  port = 443
): Promise<{ sslExpiryDate: Date | null; sslIssuer: string }> {
  return new Promise((resolve) => {
    const socket = tls.connect(
      {
        host: hostname,
        port,
        servername: hostname,
        rejectUnauthorized: false,
        timeout: 4500,
      },
      () => {
        try {
          const cert = socket.getPeerCertificate();
          socket.end();
          if (cert && cert.valid_to) {
            const parsedDate = new Date(cert.valid_to);
            const issuer =
              typeof cert.issuer?.O === "string"
                ? cert.issuer.O
                : typeof cert.issuer?.CN === "string"
                ? cert.issuer.CN
                : "";
            resolve({
              sslExpiryDate: Number.isNaN(parsedDate.getTime()) ? null : parsedDate,
              sslIssuer: issuer,
            });
            return;
          }
        } catch {
          // ignore parse error
        }
        resolve({ sslExpiryDate: null, sslIssuer: "" });
      }
    );
    socket.on("error", () => resolve({ sslExpiryDate: null, sslIssuer: "" }));
    socket.on("timeout", () => {
      socket.destroy();
      resolve({ sslExpiryDate: null, sslIssuer: "" });
    });
  });
}

async function lookupRdap(domain: string): Promise<{
  registrarName: string;
  domainExpiryDate: Date | null;
}> {
  try {
    const res = await safePublicFetch(`https://rdap.org/domain/${encodeURIComponent(domain)}`, {
      timeoutMs: 5000,
      headers: { accept: "application/rdap+json, application/json" },
    });
    if (res.status !== 200) {
      return { registrarName: "", domainExpiryDate: null };
    }
    const data = JSON.parse(res.bodyText) as {
      events?: Array<{ eventAction?: string; eventDate?: string }>;
      entities?: Array<{
        roles?: string[];
        vcardArray?: [string, Array<[string, Record<string, unknown>, string, string]>];
      }>;
    };

    let domainExpiryDate: Date | null = null;
    for (const ev of data.events ?? []) {
      if (ev.eventAction === "expiration" && ev.eventDate) {
        const d = new Date(ev.eventDate);
        if (!Number.isNaN(d.getTime())) {
          domainExpiryDate = d;
        }
      }
    }

    let registrarName = "";
    for (const ent of data.entities ?? []) {
      if (ent.roles?.includes("registrar") && Array.isArray(ent.vcardArray?.[1])) {
        const fnField = ent.vcardArray[1].find((item) => item[0] === "fn");
        if (fnField && typeof fnField[3] === "string") {
          registrarName = fnField[3];
          break;
        }
      }
    }

    return { registrarName, domainExpiryDate };
  } catch {
    return { registrarName: "", domainExpiryDate: null };
  }
}

export async function runWebsiteDiscovery(websiteId: number): Promise<{
  websiteId: number;
  provenance: Record<string, FieldProvenanceEntry>;
}> {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.websites)
    .where(eq(schema.websites.id, websiteId))
    .limit(1);

  const site = rows[0];
  if (!site) {
    throw new Error(`Website ${websiteId} not found`);
  }

  const nowIso = new Date().toISOString();
  const existingProv: Record<string, FieldProvenanceEntry> = { ...site.fieldProvenance };
  const updates: Partial<typeof schema.websites.$inferInsert> = {
    updatedAt: new Date(),
  };

  const isLocked = (field: string) => Boolean(existingProv[field]?.manualLocked);

  // 1. Validate public destination & resolve public IP
  try {
    const dest = await validatePublicDestination(site.canonicalUrl);
    if (!isLocked("publicEndpointIp") && dest.resolvedIps[0]) {
      updates.publicEndpointIp = dest.resolvedIps[0];
      existingProv.publicEndpointIp = {
        source:
          dest.resolvedIps.length > 1
            ? `Live DNS (${dest.resolvedIps.join(", ")})`
            : `Live DNS (${dest.resolvedIps[0]})`,
        checkedAt: nowIso,
        status: "verified",
      };
    }

    // 2. DNS NS Lookup
    try {
      const ns = await dns.resolveNs(site.canonicalDomain);
      const detectedDns = detectDnsProvider(ns);
      if (!isLocked("dnsProvider")) {
        if (detectedDns) {
          updates.dnsProvider = detectedDns;
          existingProv.dnsProvider = {
            source: "DNS NS Lookup",
            checkedAt: nowIso,
            status: "verified",
          };
        } else {
          existingProv.dnsProvider = {
            source: "DNS NS Lookup",
            checkedAt: nowIso,
            status: "needs_input",
          };
        }
      }
    } catch {
      if (!isLocked("dnsProvider")) {
        existingProv.dnsProvider = {
          source: "DNS NS Lookup",
          checkedAt: nowIso,
          status: "needs_input",
        };
      }
    }

    // 3. HTTP Probe & Platform Suggestion
    try {
      const httpRes = await safePublicFetch(site.canonicalUrl, { timeoutMs: 6000 });
      const detected = detectPlatformFromHttp(httpRes.headers, httpRes.bodyText);
      if (!isLocked("platform")) {
        if (detected) {
          updates.platform = detected.platform;
          updates.platformDetail = detected.detail;
          existingProv.platform = {
            source: detected.source,
            checkedAt: nowIso,
            status: "suggested",
          };
        } else {
          existingProv.platform = {
            source: "HTTP Probe (inconclusive)",
            checkedAt: nowIso,
            status: "needs_input",
          };
        }
      }
    } catch {
      if (!isLocked("platform")) {
        existingProv.platform = {
          source: "HTTP Probe (unreachable)",
          checkedAt: nowIso,
          status: "needs_input",
        };
      }
    }

    // 4. TLS Certificate Inspection
    const tlsInfo = await probeTlsCertificate(site.canonicalDomain);
    if (!isLocked("sslExpiryDate")) {
      if (tlsInfo.sslExpiryDate) {
        updates.sslExpiryDate = tlsInfo.sslExpiryDate;
        updates.sslIssuer = tlsInfo.sslIssuer;
        existingProv.sslExpiryDate = {
          source: "TLS Handshake",
          checkedAt: nowIso,
          status: "verified",
        };
      } else {
        existingProv.sslExpiryDate = {
          source: "TLS Handshake",
          checkedAt: nowIso,
          status: "needs_input",
        };
      }
    }

    // 5. RDAP Registrar & Domain Expiry
    const rdap = await lookupRdap(site.canonicalDomain.replace(/^www\./, ""));
    if (!isLocked("registrarName")) {
      if (rdap.registrarName) {
        updates.registrarName = rdap.registrarName;
        existingProv.registrarName = {
          source: "RDAP Registry",
          checkedAt: nowIso,
          status: "verified",
        };
      } else {
        existingProv.registrarName = {
          source: "RDAP Registry",
          checkedAt: nowIso,
          status: "needs_input",
        };
      }
    }
    if (!isLocked("domainExpiryDate")) {
      if (rdap.domainExpiryDate) {
        updates.domainExpiryDate = rdap.domainExpiryDate;
        existingProv.domainExpiryDate = {
          source: "RDAP Registry",
          checkedAt: nowIso,
          status: "verified",
        };
      } else {
        existingProv.domainExpiryDate = {
          source: "RDAP Registry",
          checkedAt: nowIso,
          status: "needs_input",
        };
      }
    }
  } catch (err) {
    if (err instanceof SsrfBlockedError) {
      throw err;
    }
    existingProv.discovery = {
      source: "Discovery Worker",
      checkedAt: nowIso,
      status: "needs_input",
    };
  }

  // Note: originIp is NEVER populated from public DNS/HTTP discovery — only from authorized hosting match or confirmed manual entry.
  updates.fieldProvenance = existingProv;

  await db.update(schema.websites).set(updates).where(eq(schema.websites.id, websiteId));

  // Run hosting inventory match automatically right after discovery
  await matchCompanyHosting(websiteId);

  await logActivity({
    websiteId,
    clientId: site.clientId,
    actorLabel: "Discovery Worker",
    eventType: "provider_sync",
    summary: `Completed public discovery for ${site.canonicalDomain}`,
    metadata: { checkedAt: nowIso },
  });

  return { websiteId, provenance: existingProv };
}

export async function matchCompanyHosting(websiteId: number): Promise<{
  status: typeof schema.websites.$inferSelect["hostMatchStatus"];
  matchedAccountId: number | null;
  candidateCount: number;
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

  // Preserve verified manual hosting entries during rediscovery
  if (site.hostMatchStatus === "manual_verified" && site.hostingAccountId) {
    return {
      status: "manual_verified",
      matchedAccountId: site.hostingAccountId,
      candidateCount: 1,
    };
  }

  const domainRows = await db
    .select()
    .from(schema.websiteDomains)
    .where(eq(schema.websiteDomains.websiteId, websiteId));

  const candidateDomains = new Set<string>([
    site.canonicalDomain.toLowerCase(),
    site.canonicalDomain.toLowerCase().replace(/^www\./, ""),
    ...domainRows.map((d) => d.domain.toLowerCase()),
  ]);

  const accounts = await db.select().from(schema.hostingAccounts);
  const matches: Array<{
    account: typeof schema.hostingAccounts.$inferSelect;
    matchedDomain: string;
  }> = [];

  for (const acc of accounts) {
    const inv = (acc.inventoryDomains ?? []).map((d) => d.toLowerCase());
    const found = inv.find((d) => candidateDomains.has(d));
    if (found) {
      matches.push({ account: acc, matchedDomain: found });
    }
  }

  // Client-owned hosting explicit path
  if (site.ownershipType === "client_owned") {
    const clientMatch = matches.find((m) => m.account.ownership === "client");
    if (clientMatch && clientMatch.account.connectionStatus === "connected" && clientMatch.account.vaultCredentialRef) {
      await db
        .update(schema.websites)
        .set({
          hostingAccountId: clientMatch.account.id,
          hostMatchStatus: "matched",
          onboardingStatus: "active",
          humanVaultRef: site.humanVaultRef || clientMatch.account.vaultCredentialRef,
          needsVaultLink: false,
          missingAccessInstruction: "",
          updatedAt: new Date(),
        })
        .where(eq(schema.websites.id, websiteId));
      return { status: "matched", matchedAccountId: clientMatch.account.id, candidateCount: 1 };
    }

    const instruction =
      site.missingAccessInstruction ||
      `Client-owned hosting for ${site.canonicalDomain}: request collaborator invite or delegated access from client owner, then add opaque vault ref and click Resume Onboarding.`;
    await db
      .update(schema.websites)
      .set({
        hostingAccountId: clientMatch?.account.id ?? null,
        hostMatchStatus: "client_invite_required",
        onboardingStatus: "waiting_client_access",
        missingAccessInstruction: instruction,
        needsVaultLink: !site.humanVaultRef,
        updatedAt: new Date(),
      })
      .where(eq(schema.websites.id, websiteId));
    return {
      status: "client_invite_required",
      matchedAccountId: clientMatch?.account.id ?? null,
      candidateCount: matches.length,
    };
  }

  const companyMatches = matches.filter((m) => m.account.ownership === "company");

  if (companyMatches.length === 1) {
    const chosen = companyMatches[0].account;
    if (chosen.connectionStatus !== "connected" || !chosen.vaultCredentialRef) {
      await db
        .update(schema.websites)
        .set({
          hostingAccountId: chosen.id,
          hostMatchStatus: "missing_credential",
          onboardingStatus: "needs_review",
          missingAccessInstruction: `Connect ${chosen.displayName} credential in Company Vault before finalizing.`,
          needsVaultLink: true,
          updatedAt: new Date(),
        })
        .where(eq(schema.websites.id, websiteId));
      return { status: "missing_credential", matchedAccountId: chosen.id, candidateCount: 1 };
    }

    const prov = { ...site.fieldProvenance };
    prov.hostingAccount = {
      source: `${chosen.displayName} Inventory`,
      checkedAt: new Date().toISOString(),
      status: "verified",
    };

    await db
      .update(schema.websites)
      .set({
        hostingAccountId: chosen.id,
        hostMatchStatus: "matched",
        hostMatchCandidates: [],
        onboardingStatus: "active",
        humanVaultRef: site.humanVaultRef || chosen.vaultCredentialRef,
        hostingExpiryDate: site.hostingExpiryDate ?? chosen.hostingExpiryDate,
        hostingAutoRenew:
          site.hostingAutoRenew === "unknown" ? chosen.autoRenew : site.hostingAutoRenew,
        billingDataAvailable: chosen.billingDataAvailable || site.billingDataAvailable,
        needsVaultLink: false,
        missingAccessInstruction: "",
        fieldProvenance: prov,
        updatedAt: new Date(),
      })
      .where(eq(schema.websites.id, websiteId));

    return { status: "matched", matchedAccountId: chosen.id, candidateCount: 1 };
  }

  if (companyMatches.length > 1) {
    const candidates = companyMatches.map((m) => ({
      hostingAccountId: m.account.id,
      displayName: m.account.displayName,
      provider: m.account.provider,
      matchedDomain: m.matchedDomain,
    }));

    await db
      .update(schema.websites)
      .set({
        hostingAccountId: null,
        hostMatchStatus: "ambiguous_review",
        hostMatchCandidates: candidates,
        onboardingStatus: "needs_review",
        missingAccessInstruction: `Multiple company hosting accounts list ${site.canonicalDomain}. Select the authoritative host.`,
        updatedAt: new Date(),
      })
      .where(eq(schema.websites.id, websiteId));

    return {
      status: "ambiguous_review",
      matchedAccountId: null,
      candidateCount: companyMatches.length,
    };
  }

  await db
    .update(schema.websites)
    .set({
      hostMatchStatus: "unmatched",
      onboardingStatus: "needs_review",
      missingAccessInstruction:
        "No authorized company hosting account matched this domain. Link an existing hosting account or mark client-owned.",
      needsVaultLink: !site.humanVaultRef,
      updatedAt: new Date(),
    })
    .where(eq(schema.websites.id, websiteId));

  return { status: "unmatched", matchedAccountId: null, candidateCount: 0 };
}

export async function detectDuplicateWebsite(
  aliases: string[]
): Promise<{
  duplicateWebsiteId: number | null;
  matchedDomain: string | null;
  websiteName: string | null;
}> {
  const db = getDb();
  const domainMatches = await db
    .select({
      websiteId: schema.websiteDomains.websiteId,
      domain: schema.websiteDomains.domain,
    })
    .from(schema.websiteDomains)
    .where(inArray(schema.websiteDomains.domain, aliases))
    .limit(1);

  if (domainMatches[0]) {
    const site = await db
      .select({ id: schema.websites.id, name: schema.websites.name })
      .from(schema.websites)
      .where(eq(schema.websites.id, domainMatches[0].websiteId))
      .limit(1);
    return {
      duplicateWebsiteId: domainMatches[0].websiteId,
      matchedDomain: domainMatches[0].domain,
      websiteName: site[0]?.name ?? null,
    };
  }

  return { duplicateWebsiteId: null, matchedDomain: null, websiteName: null };
}
