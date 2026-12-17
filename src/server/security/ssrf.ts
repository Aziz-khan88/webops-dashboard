import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import type { Readable } from "node:stream";
import zlib from "node:zlib";

const MAX_REDIRECTS = 4;
const DEFAULT_TIMEOUT_MS = 15000;
const MAX_BODY_BYTES = 65_536;

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SsrfBlockedError";
  }
}

export function isPrivateOrLocalIp(ip: string): boolean {
  const cleaned = ip.trim().toLowerCase();
  if (!cleaned) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (cleaned.startsWith("::ffff:")) {
    const v4 = cleaned.slice("::ffff:".length);
    if (net.isIPv4(v4)) {
      return isPrivateOrLocalIp(v4);
    }
  }

  if (net.isIPv4(cleaned)) {
    const parts = cleaned.split(".").map((n) => Number.parseInt(n, 10));
    if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / IMDS
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
    if (a >= 224) return true; // Multicast / reserved
    return false;
  }

  if (net.isIPv6(cleaned)) {
    if (cleaned === "::" || cleaned === "::1") return true;
    if (cleaned.startsWith("fc") || cleaned.startsWith("fd")) return true; // ULA fc00::/7
    if (cleaned.startsWith("fe8") || cleaned.startsWith("fe9") || cleaned.startsWith("fea") || cleaned.startsWith("feb")) {
      return true; // Link-local fe80::/10
    }
    if (cleaned.startsWith("ff")) return true; // Multicast
    return false;
  }

  return true;
}

export function isBlockedHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa") ||
    host === "metadata.google.internal"
  ) {
    return true;
  }
  return false;
}

export function getLocalSandboxOrigin(): string {
  return (process.env.APP_URL || "http://localhost:3000").replace(/\/+$/, "");
}

export function isAllowedSandboxUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const sandboxOrigin = new URL(getLocalSandboxOrigin());
    return (
      parsed.origin === sandboxOrigin.origin &&
      (parsed.pathname.startsWith("/api/sandbox/") || parsed.pathname.startsWith("/sandbox/"))
    );
  } catch {
    return false;
  }
}

const DOH_CACHE_TTL_MS = 60_000;
const dohIpv4Cache = new Map<string, { ips: string[]; expiresAt: number }>();

function queryDohEndpoint(url: string, timeoutMs: number): Promise<string[]> {
  return new Promise((resolve) => {
    const req = https.get(
      url,
      {
        agent: false,
        timeout: timeoutMs,
        headers: { accept: "application/dns-json" },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          if (res.statusCode !== 200) {
            resolve([]);
            return;
          }
          try {
            const json = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
              Answer?: Array<{ type?: number; data?: string }>;
            };
            const ips = (json.Answer ?? [])
              .filter((a) => a.type === 1 && typeof a.data === "string" && net.isIPv4(a.data))
              .map((a) => String(a.data));
            resolve(ips);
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

async function resolvePublicIpv4ViaDoh(hostname: string, timeoutMs = 4000): Promise<string[]> {
  const key = hostname.toLowerCase();
  const cached = dohIpv4Cache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.ips;
  }

  const encoded = encodeURIComponent(hostname);
  // Use IP-literal DoH endpoints with agent: false so resolution never stalls in Node's DNS threadpool.
  let ips = await queryDohEndpoint(`https://1.1.1.1/dns-query?name=${encoded}&type=A`, timeoutMs);
  if (!ips.length) {
    ips = await queryDohEndpoint(`https://8.8.8.8/resolve?name=${encoded}&type=A`, timeoutMs);
  }
  if (ips.length) {
    dohIpv4Cache.set(key, { ips, expiresAt: Date.now() + DOH_CACHE_TTL_MS });
  }
  return ips;
}

export async function validatePublicDestination(
  rawUrl: string,
  options?: { allowLocalSandbox?: boolean }
): Promise<{ url: URL; resolvedIps: string[] }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SsrfBlockedError("Invalid destination URL");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new SsrfBlockedError(`Blocked protocol: ${parsed.protocol}`);
  }

  if (options?.allowLocalSandbox && isAllowedSandboxUrl(parsed.toString())) {
    return { url: parsed, resolvedIps: ["127.0.0.1"] };
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
  if (isBlockedHostname(hostname)) {
    throw new SsrfBlockedError(`Blocked local or internal hostname: ${hostname}`);
  }

  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrLocalIp(hostname)) {
      throw new SsrfBlockedError(`Blocked private or local IP: ${hostname}`);
    }
    return { url: parsed, resolvedIps: [hostname] };
  }

  let ips = await resolvePublicIpv4ViaDoh(hostname, 4000);
  if (!ips.length) {
    try {
      const records = await Promise.race([
        dns.lookup(hostname, { all: true }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("DNS lookup timeout")), 4000)),
      ]);
      ips = records.map((r) => r.address);
    } catch {
      ips = [];
    }
  }

  if (!ips.length) {
    throw new Error(`DNS resolution failed (NXDOMAIN) for ${hostname}`);
  }
  for (const ip of ips) {
    if (isPrivateOrLocalIp(ip)) {
      throw new SsrfBlockedError(`Blocked DNS resolution to private/local IP ${ip} for ${hostname}`);
    }
  }

  return { url: parsed, resolvedIps: ips };
}

export interface SafeFetchResult {
  finalUrl: string;
  status: number;
  headers: Record<string, string>;
  bodyText: string;
  redirectChain: string[];
  resolvedIps: string[];
  elapsedMs: number;
  ttfbMs: number;
}

function singleHopHttpRequest(
  targetUrl: URL,
  resolvedIp: string,
  options: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    timeoutMs: number;
    rejectUnauthorized?: boolean;
    maxBodyBytes?: number;
  }
): Promise<{
  status: number;
  headers: Record<string, string>;
  bodyText: string;
  ttfbMs: number;
}> {
  return new Promise((resolve, reject) => {
    const isHttp = targetUrl.protocol === "http:";
    const mod = isHttp ? http : https;
    const reqStartedAt = Date.now();
    let ttfbAnchorAt = reqStartedAt;
    let settled = false;

    const req = mod.request(
      {
        hostname: targetUrl.hostname,
        port: targetUrl.port || (isHttp ? 80 : 443),
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method: options.method,
        agent: false,
        family: net.isIPv6(resolvedIp) ? 6 : 4,
        ...(!isHttp && net.isIP(targetUrl.hostname) === 0
          ? { servername: targetUrl.hostname }
          : {}),
        lookup: (
          _h: string,
          opts: unknown,
          cb?: (
            err: NodeJS.ErrnoException | null,
            addr: string | Array<{ address: string; family: number }>,
            fam?: number
          ) => void
        ) => {
          const fn = typeof opts === "function" ? (opts as typeof cb) : cb;
          const all = typeof opts === "object" && opts !== null && (opts as { all?: boolean }).all;
          const fam = net.isIPv6(resolvedIp) ? 6 : 4;
          if (fn) {
            if (all) fn(null, [{ address: resolvedIp, family: fam }]);
            else fn(null, resolvedIp, fam);
          }
        },
        timeout: options.timeoutMs,
        rejectUnauthorized: options.rejectUnauthorized ?? true,
        headers: {
          "user-agent": "Mozilla/5.0 (compatible; OpsPulseMonitor/2.0)",
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "accept-encoding": "gzip, deflate, br",
          ...options.headers,
        },
      },
      (res) => {
        const ttfbMs = Math.max(1, Date.now() - ttfbAnchorAt);
        const headersObj: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers)) {
          if (typeof v === "string") headersObj[k.toLowerCase()] = v;
          else if (Array.isArray(v)) headersObj[k.toLowerCase()] = v.join(", ");
        }

        const encoding = (headersObj["content-encoding"] ?? "").toLowerCase();
        let bodyStream: Readable = res;
        if (encoding.includes("br")) {
          const brotli = zlib.createBrotliDecompress();
          res.pipe(brotli);
          bodyStream = brotli;
        } else if (encoding.includes("gzip") || encoding.includes("x-gzip")) {
          const gunzip = zlib.createGunzip();
          res.pipe(gunzip);
          bodyStream = gunzip;
        } else if (encoding.includes("deflate")) {
          const inflate = zlib.createInflate();
          res.pipe(inflate);
          bodyStream = inflate;
        }

        const chunks: Buffer[] = [];
        let totalBytes = 0;
        const maxBytes = options.maxBodyBytes ?? MAX_BODY_BYTES;

        const finish = () => {
          if (settled) return;
          settled = true;
          resolve({
            status: res.statusCode ?? 0,
            headers: headersObj,
            bodyText: Buffer.concat(chunks).toString("utf8"),
            ttfbMs,
          });
        };

        bodyStream.on("data", (chunk: Buffer) => {
          const remaining = maxBytes - totalBytes;
          if (remaining <= 0) {
            res.destroy();
            finish();
            return;
          }
          chunks.push(chunk.length > remaining ? chunk.subarray(0, remaining) : chunk);
          totalBytes += Math.min(chunk.length, remaining);
          if (totalBytes >= maxBytes) {
            res.destroy();
            finish();
          }
        });

        bodyStream.on("end", finish);
        bodyStream.on("close", finish);
        bodyStream.on("error", finish);
        res.on("error", finish);
      }
    );

    req.on("socket", (socket) => {
      if (isHttp) {
        socket.on("connect", () => {
          ttfbAnchorAt = Date.now();
        });
      } else {
        socket.on("secureConnect", () => {
          ttfbAnchorAt = Date.now();
        });
      }
    });

    req.on("timeout", () => {
      req.destroy(new Error(`Request timeout after ${options.timeoutMs}ms`));
    });
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

export async function safePublicFetch(
  rawUrl: string,
  options?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
    allowLocalSandbox?: boolean;
    maxBodyBytes?: number;
  }
): Promise<SafeFetchResult> {
  let currentUrl = rawUrl;
  const redirectChain: string[] = [];
  let lastIps: string[] = [];
  const started = Date.now();
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const validated = await validatePublicDestination(currentUrl, {
      allowLocalSandbox: options?.allowLocalSandbox,
    });
    lastIps = validated.resolvedIps;
    const chosenIp = lastIps.find((ip) => net.isIPv4(ip)) ?? lastIps[0];

    const reqOpts = {
      method: hop === 0 ? options?.method ?? "GET" : "GET",
      headers: options?.headers ?? {},
      body: hop === 0 ? options?.body : undefined,
      timeoutMs,
      rejectUnauthorized: !options?.allowLocalSandbox,
      maxBodyBytes: options?.maxBodyBytes,
    };

    let res: Awaited<ReturnType<typeof singleHopHttpRequest>>;
    try {
      res = await singleHopHttpRequest(validated.url, chosenIp, reqOpts);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code ?? "";
      const msg = err instanceof Error ? err.message : "";
      if (code === "ECONNRESET" || /socket hang up/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 350));
        res = await singleHopHttpRequest(validated.url, chosenIp, reqOpts);
      } else {
        throw err;
      }
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers["location"];
      if (!location) {
        throw new SsrfBlockedError(`Redirect response (${res.status}) missing Location header`);
      }
      const nextUrl = new URL(location, validated.url).toString();
      redirectChain.push(nextUrl);
      if (hop === MAX_REDIRECTS) {
        throw new SsrfBlockedError(`Exceeded maximum redirect limit (${MAX_REDIRECTS})`);
      }
      currentUrl = nextUrl;
      continue;
    }

    return {
      finalUrl: validated.url.toString(),
      status: res.status,
      headers: res.headers,
      bodyText: res.bodyText,
      redirectChain,
      resolvedIps: lastIps,
      elapsedMs: Date.now() - started,
      ttfbMs: res.ttfbMs,
    };
  }

  throw new SsrfBlockedError("Unexpected redirect termination");
}
