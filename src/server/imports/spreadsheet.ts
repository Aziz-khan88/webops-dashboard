import * as XLSX from "xlsx";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import type { OwnershipType, PlatformType } from "@/server/db/schema";
import { logActivity } from "@/server/activity";
import { normalizeWebsiteUrl } from "@/server/onboarding/discovery";
import { isSecretColumnName } from "@/server/security/redaction";

export type TargetFieldKey =
  | "clientName"
  | "name"
  | "url"
  | "platform"
  | "platformDetail"
  | "ownershipType"
  | "adminUrl"
  | "humanVaultRef"
  | "serviceVaultRef"
  | "registrarName"
  | "dnsProvider"
  | "repoUrl"
  | "declaredBranch"
  | "domainExpiryDate"
  | "sslExpiryDate"
  | "hostingExpiryDate";

export type ColumnMapping = Partial<Record<TargetFieldKey, string>>;

export type ConflictStrategy = "skip" | "fill_empty" | "update";

export interface ParsedSheetData {
  headers: string[];
  keptHeaders: string[];
  skippedSecretColumns: string[];
  rows: Record<string, string>[];
  suggestedMapping: ColumnMapping;
}

export interface PreviewRowResult {
  rowIndex: number;
  canonicalDomain: string;
  canonicalUrl: string;
  clientName: string;
  siteName: string;
  platform: PlatformType;
  ownershipType: OwnershipType;
  needsVaultLink: boolean;
  status: "new" | "conflict" | "invalid";
  existingWebsiteId?: number;
  conflictFields: string[];
  error?: string;
  mappedValues: Record<string, string>;
}

const AUTO_MAP_ALIASES: Record<TargetFieldKey, RegExp> = {
  clientName: /^(client|brand|client_name|brand_name|company|account)$/i,
  name: /^(site_name|website_name|name|title)$/i,
  url: /^(url|live_url|domain|canonical_url|website|site_url)$/i,
  platform: /^(platform|cms|stack)$/i,
  platformDetail: /^(platform_detail|version|cms_version)$/i,
  ownershipType: /^(ownership|ownership_type|managed_by)$/i,
  adminUrl: /^(admin_url|wp_admin|admin|login_url)$/i,
  humanVaultRef: /^(vault_ref|human_vault_ref|credential_ref|1password_ref)$/i,
  serviceVaultRef: /^(service_vault_ref|api_vault_ref)$/i,
  registrarName: /^(registrar|registrar_name)$/i,
  dnsProvider: /^(dns|dns_provider)$/i,
  repoUrl: /^(repo|repo_url|repository|git_url)$/i,
  declaredBranch: /^(branch|production_branch|declared_branch)$/i,
  domainExpiryDate: /^(domain_expiry|domain_expiry_date|domain_renewal)$/i,
  sslExpiryDate: /^(ssl_expiry|ssl_expiry_date)$/i,
  hostingExpiryDate: /^(hosting_expiry|hosting_expiry_date)$/i,
};

export function parseSpreadsheetBuffer(buffer: Buffer, fileName: string): ParsedSheetData {
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error(`No worksheet found in ${fileName}`);
  }
  const sheet = workbook.Sheets[sheetName];
  const rawObjects = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: "",
    raw: false,
  });

  if (rawObjects.length === 0) {
    return {
      headers: [],
      keptHeaders: [],
      skippedSecretColumns: [],
      rows: [],
      suggestedMapping: {},
    };
  }

  const allHeaders = Array.from(
    new Set(rawObjects.flatMap((row) => Object.keys(row).map((k) => k.trim())))
  ).filter(Boolean);

  const skippedSecretColumns = allHeaders.filter((h) => isSecretColumnName(h));
  const keptHeaders = allHeaders.filter((h) => !isSecretColumnName(h));

  // Immediately drop any secret column values so they never leave the parser
  const sanitizedRows = rawObjects.map((raw) => {
    const clean: Record<string, string> = {};
    for (const h of keptHeaders) {
      const val = raw[h];
      clean[h] = val === null || val === undefined ? "" : String(val).trim();
    }
    return clean;
  });

  const suggestedMapping: ColumnMapping = {};
  for (const [field, regex] of Object.entries(AUTO_MAP_ALIASES) as Array<[TargetFieldKey, RegExp]>) {
    const match = keptHeaders.find((h) => regex.test(h.replace(/\s+/g, "_")));
    if (match) {
      suggestedMapping[field] = match;
    }
  }

  return {
    headers: allHeaders,
    keptHeaders,
    skippedSecretColumns,
    rows: sanitizedRows,
    suggestedMapping,
  };
}

function parsePlatform(val: string): PlatformType {
  const low = val.toLowerCase();
  if (low.includes("word") || low === "wp") return "wordpress";
  if (low.includes("shop")) return "shopify";
  if (low.includes("custom") || low.includes("next") || low.includes("react") || low.includes("node")) {
    return "custom";
  }
  return "other";
}

function parseOwnership(val: string): OwnershipType {
  const low = val.toLowerCase();
  if (low.includes("client")) return "client_owned";
  if (low.includes("shared")) return "shared";
  return "company_managed";
}

function parseOptionalDate(val: string): Date | null {
  if (!val) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function previewSpreadsheetImport(
  parsed: ParsedSheetData,
  mapping: ColumnMapping
): Promise<{
  rows: PreviewRowResult[];
  skippedSecretColumns: string[];
  missingVaultCount: number;
}> {
  const db = getDb();
  const existingSites = await db.select().from(schema.websites);
  const byDomain = new Map(existingSites.map((s) => [s.canonicalDomain.toLowerCase(), s]));
  const seenInBatch = new Set<string>();

  const rows: PreviewRowResult[] = [];
  let missingVaultCount = 0;

  parsed.rows.forEach((rawRow, idx) => {
    const readCol = (field: TargetFieldKey) => {
      const header = mapping[field];
      return header ? (rawRow[header] ?? "").trim() : "";
    };

    const rawUrl = readCol("url");
    const clientName = readCol("clientName") || "Unassigned Client";
    const platformRaw = readCol("platform");
    const platform = parsePlatform(platformRaw);
    const ownershipType = parseOwnership(readCol("ownershipType"));
    const humanVaultRef = readCol("humanVaultRef");
    const needsVaultLink = !humanVaultRef;

    const mappedValues: Record<string, string> = {
      clientName,
      name: readCol("name"),
      url: rawUrl,
      platform: platformRaw || platform,
      platformDetail: readCol("platformDetail"),
      ownershipType,
      adminUrl: readCol("adminUrl"),
      humanVaultRef,
      serviceVaultRef: readCol("serviceVaultRef"),
      registrarName: readCol("registrarName"),
      dnsProvider: readCol("dnsProvider"),
      repoUrl: readCol("repoUrl"),
      declaredBranch: readCol("declaredBranch"),
      domainExpiryDate: readCol("domainExpiryDate"),
      sslExpiryDate: readCol("sslExpiryDate"),
      hostingExpiryDate: readCol("hostingExpiryDate"),
    };

    let norm: { canonicalUrl: string; canonicalDomain: string };
    try {
      norm = normalizeWebsiteUrl(rawUrl);
    } catch (err) {
      rows.push({
        rowIndex: idx + 1,
        canonicalDomain: rawUrl,
        canonicalUrl: rawUrl,
        clientName,
        siteName: mappedValues.name || rawUrl,
        platform,
        ownershipType,
        needsVaultLink,
        status: "invalid",
        conflictFields: [],
        error: err instanceof Error ? err.message : "Invalid URL",
        mappedValues,
      });
      return;
    }

    if (needsVaultLink) missingVaultCount++;

    const siteName = mappedValues.name || norm.canonicalDomain;
    const existing = byDomain.get(norm.canonicalDomain);
    const isDuplicateInBatch = seenInBatch.has(norm.canonicalDomain);
    seenInBatch.add(norm.canonicalDomain);

    if (existing || isDuplicateInBatch) {
      const conflictFields: string[] = [];
      if (existing) {
        if (mappedValues.adminUrl && mappedValues.adminUrl !== existing.adminUrl) conflictFields.push("adminUrl");
        if (mappedValues.registrarName && mappedValues.registrarName !== existing.registrarName) {
          conflictFields.push("registrarName");
        }
        if (mappedValues.dnsProvider && mappedValues.dnsProvider !== existing.dnsProvider) {
          conflictFields.push("dnsProvider");
        }
        if (mappedValues.humanVaultRef && mappedValues.humanVaultRef !== existing.humanVaultRef) {
          conflictFields.push("humanVaultRef");
        }
      } else {
        conflictFields.push("duplicate_in_file");
      }

      rows.push({
        rowIndex: idx + 1,
        canonicalDomain: norm.canonicalDomain,
        canonicalUrl: norm.canonicalUrl,
        clientName,
        siteName,
        platform,
        ownershipType,
        needsVaultLink,
        status: "conflict",
        existingWebsiteId: existing?.id,
        conflictFields,
        mappedValues,
      });
      return;
    }

    rows.push({
      rowIndex: idx + 1,
      canonicalDomain: norm.canonicalDomain,
      canonicalUrl: norm.canonicalUrl,
      clientName,
      siteName,
      platform,
      ownershipType,
      needsVaultLink,
      status: "new",
      conflictFields: [],
      mappedValues,
    });
  });

  return {
    rows,
    skippedSecretColumns: parsed.skippedSecretColumns,
    missingVaultCount,
  };
}

function slugifyClient(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "imported-client"
  );
}

export async function commitSpreadsheetImport(input: {
  fileName: string;
  uploadedById: number;
  uploadedByName: string;
  accessGroup?: string;
  allowedAccessGroups?: string[] | null;
  previewRows: PreviewRowResult[];
  skippedSecretColumns: string[];
  defaultConflictStrategy: ConflictStrategy;
  rowOverrides?: Record<number, ConflictStrategy>;
}): Promise<{
  batchId: number;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  conflictCount: number;
  missingVaultRecords: string[];
}> {
  const db = getDb();
  let createdCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  let conflictCount = 0;
  const missingVaultRecords: string[] = [];

  for (const row of input.previewRows) {
    if (row.status === "invalid") {
      skippedCount++;
      continue;
    }

    // Ensure client exists
    const clientSlug = slugifyClient(row.clientName);
    let clientRows = await db
      .select()
      .from(schema.clients)
      .where(eq(schema.clients.slug, clientSlug))
      .limit(1);

    if (!clientRows[0]) {
      clientRows = await db
        .insert(schema.clients)
        .values({
          name: row.clientName,
          slug: clientSlug,
          recordType: "client",
          accessGroup: input.accessGroup || "core_engineering",
          internalOwnerId: input.uploadedById,
        })
        .returning();
    }
    const client = clientRows[0];

    if (
      input.allowedAccessGroups &&
      !input.allowedAccessGroups.includes(client.accessGroup)
    ) {
      skippedCount++;
      continue;
    }

    const existingRows = await db
      .select()
      .from(schema.websites)
      .where(eq(schema.websites.canonicalDomain, row.canonicalDomain))
      .limit(1);

    const existing = existingRows[0];

    if (existing) {
      conflictCount++;
      const strategy = input.rowOverrides?.[row.rowIndex] ?? input.defaultConflictStrategy;
      if (strategy === "skip") {
        skippedCount++;
        if (existing.needsVaultLink) missingVaultRecords.push(existing.canonicalDomain);
        continue;
      }

      const patch: Partial<typeof schema.websites.$inferInsert> = {
        updatedAt: new Date(),
      };
      const mv = row.mappedValues;
      const shouldSet = (current: string | null | undefined, incoming: string) =>
        Boolean(incoming) && (strategy === "update" || !current);

      if (shouldSet(existing.adminUrl, mv.adminUrl)) patch.adminUrl = mv.adminUrl;
      if (shouldSet(existing.humanVaultRef, mv.humanVaultRef)) {
        patch.humanVaultRef = mv.humanVaultRef;
        patch.needsVaultLink = false;
      }
      if (shouldSet(existing.serviceVaultRef, mv.serviceVaultRef)) patch.serviceVaultRef = mv.serviceVaultRef;
      if (shouldSet(existing.registrarName, mv.registrarName)) patch.registrarName = mv.registrarName;
      if (shouldSet(existing.dnsProvider, mv.dnsProvider)) patch.dnsProvider = mv.dnsProvider;
      if (shouldSet(existing.platformDetail, mv.platformDetail)) patch.platformDetail = mv.platformDetail;

      const parsedDomExp = parseOptionalDate(mv.domainExpiryDate);
      if (parsedDomExp && (strategy === "update" || !existing.domainExpiryDate)) {
        patch.domainExpiryDate = parsedDomExp;
      }
      const parsedSslExp = parseOptionalDate(mv.sslExpiryDate);
      if (parsedSslExp && (strategy === "update" || !existing.sslExpiryDate)) {
        patch.sslExpiryDate = parsedSslExp;
      }
      const parsedHostExp = parseOptionalDate(mv.hostingExpiryDate);
      if (parsedHostExp && (strategy === "update" || !existing.hostingExpiryDate)) {
        patch.hostingExpiryDate = parsedHostExp;
        patch.billingDataAvailable = true;
      }

      await db.update(schema.websites).set(patch).where(eq(schema.websites.id, existing.id));
      updatedCount++;
      if (!patch.humanVaultRef && existing.needsVaultLink) {
        missingVaultRecords.push(existing.canonicalDomain);
      }
      continue;
    }

    const mv = row.mappedValues;
    const insertedSites = await db
      .insert(schema.websites)
      .values({
        clientId: client.id,
        name: row.siteName,
        canonicalUrl: row.canonicalUrl,
        canonicalDomain: row.canonicalDomain,
        platform: row.platform,
        platformDetail: mv.platformDetail || "",
        ownershipType: row.ownershipType,
        onboardingStatus: "active",
        healthStatus: "unknown",
        internalOwnerId: input.uploadedById,
        adminUrl: mv.adminUrl || "",
        humanVaultRef: mv.humanVaultRef || "",
        serviceVaultRef: mv.serviceVaultRef || "",
        registrarName: mv.registrarName || "",
        dnsProvider: mv.dnsProvider || "",
        domainExpiryDate: parseOptionalDate(mv.domainExpiryDate),
        sslExpiryDate: parseOptionalDate(mv.sslExpiryDate),
        hostingExpiryDate: parseOptionalDate(mv.hostingExpiryDate),
        billingDataAvailable: Boolean(parseOptionalDate(mv.hostingExpiryDate)),
        needsVaultLink: row.needsVaultLink,
        isDemo: false,
      })
      .returning();

    const createdSite = insertedSites[0];
    await db
      .insert(schema.websiteDomains)
      .values({
        websiteId: createdSite.id,
        domain: row.canonicalDomain,
        isCanonical: true,
        isConfirmedAlias: false,
      })
      .onConflictDoNothing();

    await db
      .insert(schema.monitoringConfigs)
      .values({
        websiteId: createdSite.id,
        isEnabled: true,
      })
      .onConflictDoNothing();

    if (mv.repoUrl) {
      await db.insert(schema.websiteEnvironments).values({
        websiteId: createdSite.id,
        envType: "production",
        url: row.canonicalUrl,
        repoUrl: mv.repoUrl,
        providerType: mv.repoUrl.includes("github.com") ? "github" : "manual",
        declaredBranch: mv.declaredBranch || "main",
        liveCommitVerified: false,
        deploymentStatus: "disconnected",
        connectionStatus: "disconnected",
      });
    }

    if (row.needsVaultLink) {
      missingVaultRecords.push(row.canonicalDomain);
    }
    createdCount++;
  }

  const batchRows = await db
    .insert(schema.importBatches)
    .values({
      uploadedById: input.uploadedById,
      fileName: input.fileName,
      totalRows: input.previewRows.length,
      createdCount,
      updatedCount,
      skippedCount,
      conflictCount,
      skippedSecretColumns: input.skippedSecretColumns,
      missingVaultRecords,
      summary: {
        strategy: input.defaultConflictStrategy,
      },
    })
    .returning();

  await logActivity({
    actorUserId: input.uploadedById,
    actorLabel: input.uploadedByName,
    eventType: "import",
    summary: `Imported ${input.fileName}: ${createdCount} created, ${updatedCount} updated, ${skippedCount} skipped`,
    metadata: {
      batchId: batchRows[0].id,
      skippedSecretColumns: input.skippedSecretColumns,
      missingVaultCount: missingVaultRecords.length,
    },
  });

  return {
    batchId: batchRows[0].id,
    createdCount,
    updatedCount,
    skippedCount,
    conflictCount,
    missingVaultRecords,
  };
}
