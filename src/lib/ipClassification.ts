export type EndpointIpKind = "cdn_rotating" | "static_origin" | "direct_host" | "unresolved";

export interface EndpointIpClassification {
  kind: EndpointIpKind;
  badge: string;
  shortBadge: string;
  providerHint: string;
  hasStaticOrigin: boolean;
  tooltip: string;
}

const CLOUDFLARE_REGEX = /^(104\.(1[6-9]|2[0-9]|3[01])\.|172\.(6[4-9]|7[01])\.|162\.15[89]\.|188\.114\.)/;
const CLOUDFRONT_REGEX =
  /^(13\.(3[2-5]|22[4-7]|249)\.|18\.(6[4-7]|15[45]|16[0-5]|17[23]|23[89]|24[45])\.|52\.(8[45]|222)\.|54\.(192|230|239)\.|99\.(8[46]|181)\.|108\.(15[6-9]|160)\.|3\.(16[0-9]|17[0-5])\.)/;
const VERCEL_REGEX = /^(76\.76\.21\.|216\.198\.79\.)/;

export function extractResolvedIps(input: {
  provenanceSource?: string;
  checkEvidence?: Record<string, unknown> | null;
  fallbackIp?: string;
}): string[] {
  const seen = new Set<string>();
  const evidenceIps = input.checkEvidence?.resolvedIps;
  if (Array.isArray(evidenceIps)) {
    for (const raw of evidenceIps) {
      if (typeof raw === "string" && raw.trim()) seen.add(raw.trim());
    }
  }
  if (input.provenanceSource) {
    const matches = input.provenanceSource.match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g) ?? [];
    for (const ip of matches) seen.add(ip);
  }
  if (input.fallbackIp?.trim()) {
    seen.add(input.fallbackIp.trim());
  }
  return Array.from(seen);
}

export function classifyEndpointIp(input: {
  publicEndpointIp?: string;
  originIp?: string;
  dnsProvider?: string;
  hostingProvider?: string;
  environments?: Array<{ providerType?: string; awsService?: string }>;
  resolvedIps?: string[];
}): EndpointIpClassification {
  const pubIp = (input.publicEndpointIp ?? "").trim();
  const originIp = (input.originIp ?? "").trim();
  const dns = (input.dnsProvider ?? "").trim();
  const envs = input.environments ?? [];
  const allIps = input.resolvedIps?.length ? input.resolvedIps : pubIp ? [pubIp] : [];
  const hasStaticOrigin = Boolean(originIp);

  const isCloudflare =
    dns.toLowerCase().includes("cloudflare") || CLOUDFLARE_REGEX.test(pubIp);
  if (isCloudflare) {
    return {
      kind: "cdn_rotating",
      badge: "CDN Edge (Rotating)",
      shortBadge: "CDN Edge",
      providerHint: "Cloudflare Anycast",
      hasStaticOrigin,
      tooltip:
        "Cloudflare proxies traffic through rotating Anycast edge IPs. Ping IP may differ from snapshot or origin IP.",
    };
  }

  const isAmplify =
    envs.some((e) => e.providerType === "aws_amplify") || CLOUDFRONT_REGEX.test(pubIp);
  if (isAmplify) {
    return {
      kind: "cdn_rotating",
      badge: "CDN Edge (Rotating)",
      shortBadge: "CDN Edge",
      providerHint: "AWS CloudFront / Amplify",
      hasStaticOrigin,
      tooltip:
        "AWS Amplify / CloudFront returns multiple rotating CDN edge IPs per DNS query. Ping IP changes regularly; Route 53 + Amplify app is authoritative.",
    };
  }

  const isVercel =
    input.hostingProvider === "vercel" ||
    envs.some((e) => e.providerType === "vercel") ||
    VERCEL_REGEX.test(pubIp);
  if (isVercel) {
    return {
      kind: "cdn_rotating",
      badge: "CDN Edge (Rotating)",
      shortBadge: "CDN Edge",
      providerHint: "Vercel Edge",
      hasStaticOrigin,
      tooltip:
        "Vercel serves via global Anycast edge IPs; Ping IP varies by DNS resolver and region.",
    };
  }

  const staticSvc = envs.find(
    (e) =>
      e.awsService === "AWS EC2" ||
      e.awsService === "AWS Lightsail" ||
      e.awsService === "WHM / cPanel Cluster"
  )?.awsService;

  if (allIps.length > 1 && !staticSvc) {
    return {
      kind: "cdn_rotating",
      badge: "CDN / Multi-IP (Rotating)",
      shortBadge: "Rotating IP",
      providerHint: "Multi-IP DNS",
      hasStaticOrigin,
      tooltip: `Domain resolves to ${allIps.length} public IPs (${allIps.join(", ")}). Ping may hit any IP in the pool.`,
    };
  }

  if (hasStaticOrigin && (!pubIp || pubIp === originIp || Boolean(staticSvc))) {
    return {
      kind: "static_origin",
      badge: "Static Origin IP",
      shortBadge: "Static Origin",
      providerHint: staticSvc || "Static Server",
      hasStaticOrigin: true,
      tooltip: "Static origin IP on EC2/Lightsail/WHM server — stays fixed unless Elastic/Static IP changes.",
    };
  }

  if (staticSvc && pubIp) {
    return {
      kind: "static_origin",
      badge: "Static Origin IP",
      shortBadge: "Static Origin",
      providerHint: staticSvc,
      hasStaticOrigin,
      tooltip: `${staticSvc} host IP — Ping IP matches server IP unless proxied behind a CDN.`,
    };
  }

  if (pubIp) {
    return {
      kind: "direct_host",
      badge: "Direct Server IP",
      shortBadge: "Direct IP",
      providerHint: "Shared / Direct Host",
      hasStaticOrigin,
      tooltip: "Public DNS A-record pointing directly to the hosting server.",
    };
  }

  return {
    kind: "unresolved",
    badge: "DNS Unresolved",
    shortBadge: "Unresolved",
    providerHint: dns || "No A Record",
    hasStaticOrigin,
    tooltip: "No public IP resolved during last DNS check; click Check to probe live DNS.",
  };
}
