import fs from "node:fs";
import * as cheerio from "cheerio";
import { XMLParser } from "fast-xml-parser";
import {
  isBlockedHostname,
  isPrivateOrLocalIp,
  safePublicFetch,
  validatePublicDestination,
  type SafeFetchResult,
} from "@/server/security/ssrf";
import { resolvePythonTrustpilotRuntime } from "@/server/brands/trustpilotPython";

export type DeepScrapeMode = "http" | "auto" | "browser";

export interface DeepFetchResult extends SafeFetchResult {
  usedBrowser: boolean;
  challengeDetected: boolean;
}

export type DeepFetchOverrideFn = (
  url: string,
  options?: { timeoutMs?: number; maxBodyBytes?: number; headers?: Record<string, string> }
) => Promise<SafeFetchResult>;

const BROWSER_CANDIDATES: Array<{ path: string; name: string }> = [
  // Windows
  { path: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", name: "Google Chrome" },
  { path: "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe", name: "Google Chrome" },
  { path: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", name: "Microsoft Edge" },
  { path: "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe", name: "Microsoft Edge" },
  // macOS
  { path: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", name: "Google Chrome" },
  { path: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", name: "Microsoft Edge" },
  // Linux
  { path: "/usr/bin/google-chrome", name: "Google Chrome" },
  { path: "/usr/bin/google-chrome-stable", name: "Google Chrome" },
  { path: "/usr/bin/chromium", name: "Chromium" },
  { path: "/usr/bin/chromium-browser", name: "Chromium" },
];

export function findLocalBrowserExecutable(): {
  available: boolean;
  executablePath: string | null;
  engineName: string;
} {
  if (process.env.DISABLE_PLAYWRIGHT_SCRAPER === "true") {
    return { available: false, executablePath: null, engineName: "Disabled by env" };
  }

  const envPath = process.env.PLAYWRIGHT_EXECUTABLE_PATH?.trim();
  if (envPath && fs.existsSync(/*turbopackIgnore: true*/ envPath)) {
    return { available: true, executablePath: envPath, engineName: "Custom Chromium" };
  }

  for (const cand of BROWSER_CANDIDATES) {
    try {
      if (fs.existsSync(/*turbopackIgnore: true*/ cand.path)) {
        return { available: true, executablePath: cand.path, engineName: cand.name };
      }
    } catch {
      // ignore fs access errors
    }
  }

  return { available: false, executablePath: null, engineName: "Unavailable" };
}

export function getScraperEngineInfo() {
  const browser = findLocalBrowserExecutable();
  const pyTrustpilot = resolvePythonTrustpilotRuntime();
  return {
    domParser: "cheerio",
    xmlParser: "fast-xml-parser",
    multiPageCrawler: true,
    pythonTrustpilot: {
      library: "trustpilot-scraper",
      available: pyTrustpilot.available,
    },
    headlessBrowser: {
      library: "playwright-core",
      available: browser.available,
      engineName: browser.engineName,
    },
  };
}

export function detectAntiBotChallenge(status: number, html: string): boolean {
  const head = html.slice(0, 24000);
  if (status === 403 || status === 429 || status === 503) {
    if (
      /<title>\s*just a moment\.\.\.\s*<\/title>|cf-browser-verification|__cf_chl_opt|cdn-cgi\/challenge-platform|verifying connection|awswaf\.com|challenge\.js|awswafintegration|captcha|hcaptcha|recaptcha|turnstile|verify you are human/i.test(
        head
      )
    ) {
      return true;
    }
  }
  return /<title>\s*just a moment\.\.\.\s*<\/title>|cf-browser-verification|__cf_chl_opt|verifying connection|awswaf\.com|awswafintegration|verify you are human/i.test(
    head.slice(0, 16000)
  );
}

/**
 * Uses Cheerio DOM inspection to identify thin JS SPA shells that benefit
 * from Playwright headless rendering.
 */
export function looksLikeJsRenderedShell(html: string): boolean {
  if (!html || html.trim().length < 200) return true;
  const $ = cheerio.load(html);

  const linkCount = $("a[href]").length;
  const bodyClone = $("body").clone();
  bodyClone.find("script, style, noscript, svg").remove();
  const visibleText = bodyClone.text().replace(/\s+/g, " ").trim();

  const noscriptText = $("noscript").text().toLowerCase();
  const hasEnableJsPrompt =
    noscriptText.includes("enable javascript") ||
    noscriptText.includes("requires javascript") ||
    visibleText.toLowerCase().includes("you need to enable javascript");

  const hasEmptySpaMount =
    ($("#root").length > 0 && $("#root").children().length === 0) ||
    ($("#app").length > 0 && $("#app").children().length === 0) ||
    ($("#__next").length > 0 && $("#__next").text().trim().length < 40);

  return hasEnableJsPrompt || hasEmptySpaMount || (linkCount < 3 && visibleText.length < 180);
}

export async function fetchWithPlaywright(
  rawUrl: string,
  options?: {
    timeoutMs?: number;
    scrollToBottom?: boolean;
    waitSelector?: string;
    headers?: Record<string, string>;
  }
): Promise<DeepFetchResult> {
  const validated = await validatePublicDestination(rawUrl);
  const browserInfo = findLocalBrowserExecutable();
  if (!browserInfo.available || !browserInfo.executablePath) {
    throw new Error("Headless Chromium/Edge binary is not available for Playwright rendering.");
  }

  const { chromium } = await import("playwright-core");
  const started = Date.now();
  const timeoutMs = options?.timeoutMs ?? 20000;

  const browser = await chromium.launch({
    executablePath: browserInfo.executablePath,
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      userAgent:
        options?.headers?.["user-agent"] ||
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
      locale: "en-US",
      extraHTTPHeaders: options?.headers,
    });

    const page = await context.newPage();

    // SSRF & resource guard on all subrequests
    await page.route("**/*", async (route) => {
      const req = route.request();
      const rType = req.resourceType();
      if (rType === "image" || rType === "media" || rType === "font") {
        await route.abort();
        return;
      }
      try {
        const parsed = new URL(req.url());
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          await route.abort();
          return;
        }
        const host = parsed.hostname.replace(/^\[|\]$/g, "");
        if (isBlockedHostname(host) || isPrivateOrLocalIp(host)) {
          await route.abort();
          return;
        }
      } catch {
        await route.abort();
        return;
      }
      await route.continue();
    });

    const response = await page.goto(validated.url.toString(), {
      waitUntil: "domcontentloaded",
      timeout: timeoutMs,
    });

    const status = response?.status() ?? 0;
    const ttfbMs = Math.max(1, Date.now() - started);

    // Inspect immediately for CAPTCHA/WAF challenges — never attempt to bypass or wait out
    const initialHtml = await page.content();
    if (detectAntiBotChallenge(status, initialHtml)) {
      return {
        finalUrl: page.url(),
        status,
        headers: response?.headers() ?? {},
        bodyText: initialHtml,
        redirectChain: [],
        resolvedIps: validated.resolvedIps,
        elapsedMs: Date.now() - started,
        ttfbMs,
        usedBrowser: true,
        challengeDetected: true,
      };
    }

    // Wait briefly for dynamic hydration & optional selector
    if (options?.waitSelector) {
      await page.waitForSelector(options.waitSelector, { timeout: 4500 }).catch(() => {});
    } else {
      await page.waitForLoadState("networkidle", { timeout: 4500 }).catch(() => {});
    }

    // Scroll to bottom to hydrate lazy-loaded footers or review lists
    if (options?.scrollToBottom !== false) {
      await page
        .evaluate(async () => {
          window.scrollTo(0, document.body.scrollHeight);
        })
        .catch(() => {});
      await page.waitForTimeout(500);
    }

    const renderedHtml = await page.content();
    const challengeDetected = detectAntiBotChallenge(status, renderedHtml);

    return {
      finalUrl: page.url(),
      status,
      headers: response?.headers() ?? {},
      bodyText: renderedHtml,
      redirectChain: [],
      resolvedIps: validated.resolvedIps,
      elapsedMs: Date.now() - started,
      ttfbMs,
      usedBrowser: true,
      challengeDetected,
    };
  } finally {
    await browser.close().catch(() => {});
  }
}

export async function fetchPageDeep(
  rawUrl: string,
  options?: {
    mode?: DeepScrapeMode;
    timeoutMs?: number;
    maxBodyBytes?: number;
    headers?: Record<string, string>;
    waitSelector?: string;
    upgradeToBrowserIf?: (res: SafeFetchResult) => boolean;
    customFetchFn?: DeepFetchOverrideFn;
  }
): Promise<DeepFetchResult> {
  const mode = options?.mode ?? "auto";

  if (options?.customFetchFn) {
    const res = await options.customFetchFn(rawUrl, {
      timeoutMs: options.timeoutMs ?? 15000,
      maxBodyBytes: options.maxBodyBytes ?? 1_000_000,
      headers: options.headers,
    });
    return {
      ...res,
      usedBrowser: false,
      challengeDetected: detectAntiBotChallenge(res.status, res.bodyText),
    };
  }

  const browserAvailable = findLocalBrowserExecutable().available;

  if (mode === "browser" && browserAvailable) {
    return await fetchWithPlaywright(rawUrl, {
      timeoutMs: options?.timeoutMs ?? 20000,
      waitSelector: options?.waitSelector,
      headers: options?.headers,
    });
  }

  const httpRes = await safePublicFetch(rawUrl, {
    timeoutMs: options?.timeoutMs ?? 15000,
    maxBodyBytes: options?.maxBodyBytes ?? 1_000_000,
    headers: options?.headers,
  });

  const challenge = detectAntiBotChallenge(httpRes.status, httpRes.bodyText);
  if (challenge) {
    return {
      ...httpRes,
      usedBrowser: false,
      challengeDetected: true,
    };
  }

  const shouldUpgrade =
    mode === "auto" &&
    browserAvailable &&
    httpRes.status >= 200 &&
    httpRes.status < 400 &&
    (looksLikeJsRenderedShell(httpRes.bodyText) ||
      Boolean(options?.upgradeToBrowserIf?.(httpRes)));

  if (shouldUpgrade) {
    try {
      return await fetchWithPlaywright(httpRes.finalUrl || rawUrl, {
        timeoutMs: options?.timeoutMs ?? 20000,
        waitSelector: options?.waitSelector,
        headers: options?.headers,
      });
    } catch {
      // Fall back safely to HTTP response if Playwright launch fails
    }
  }

  return {
    ...httpRes,
    usedBrowser: false,
    challengeDetected: false,
  };
}

const HIGH_VALUE_PATH_SCORES: Array<{ pattern: RegExp; score: number }> = [
  { pattern: /^\/(contact|contact-us|get-in-touch|connect)(\/|$)/i, score: 100 },
  { pattern: /^\/(about|about-us|company|who-we-are|our-story)(\/|$)/i, score: 90 },
  { pattern: /^\/(reviews|testimonials|trust|feedback)(\/|$)/i, score: 85 },
  { pattern: /^\/(social|links|follow|community|press|media)(\/|$)/i, score: 80 },
  { pattern: /^\/(support|help|locations|stores)(\/|$)/i, score: 60 },
];

/**
 * Uses Cheerio to discover high-value internal pages on the same origin
 * (Contact, About, Reviews, Links, Press) for deep multi-page social scraping.
 */
export function discoverInternalPages(
  html: string,
  baseUrl: string,
  maxPages = 3
): string[] {
  let baseParsed: URL;
  try {
    baseParsed = new URL(baseUrl);
  } catch {
    return [];
  }

  const $ = cheerio.load(html);
  const scored = new Map<string, number>();

  $("header a[href], nav a[href], footer a[href], a[href]").each((_, el) => {
    const href = ($(el).attr("href") || "").trim();
    if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) {
      return;
    }
    let resolved: URL;
    try {
      resolved = new URL(href, baseParsed);
    } catch {
      return;
    }
    if (resolved.origin !== baseParsed.origin) return;
    if (resolved.pathname === "/" || resolved.pathname === baseParsed.pathname) return;
    if (/\.(pdf|jpg|jpeg|png|gif|svg|webp|zip|xml|json|css|js)$/i.test(resolved.pathname)) {
      return;
    }

    const cleanUrl = `${resolved.origin}${resolved.pathname.replace(/\/+$/, "")}`;
    const anchorText = $(el).text().trim().toLowerCase();

    let bestScore = 0;
    for (const rule of HIGH_VALUE_PATH_SCORES) {
      if (rule.pattern.test(resolved.pathname)) {
        bestScore = Math.max(bestScore, rule.score);
      }
    }
    if (bestScore === 0) {
      if (/\b(contact|about|review|social|connect|press)\b/i.test(anchorText)) {
        bestScore = 50;
      }
    }

    if (bestScore > 0) {
      const prev = scored.get(cleanUrl) ?? 0;
      if (bestScore > prev) scored.set(cleanUrl, bestScore);
    }
  });

  return Array.from(scored.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxPages)
    .map(([u]) => u);
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  trimValues: true,
});

export function parseXmlDocument<T = Record<string, unknown>>(xmlText: string): T | null {
  try {
    return xmlParser.parse(xmlText) as T;
  } catch {
    return null;
  }
}

export async function discoverSitemapHighValueUrls(
  origin: string,
  customFetchFn?: DeepFetchOverrideFn,
  maxUrls = 2
): Promise<string[]> {
  try {
    const res = await fetchPageDeep(`${origin.replace(/\/+$/, "")}/sitemap.xml`, {
      mode: "http",
      timeoutMs: 6000,
      maxBodyBytes: 256_000,
      customFetchFn,
    });
    if (res.status !== 200 || !res.bodyText.includes("<")) return [];
    const parsed = parseXmlDocument<{
      urlset?: { url?: Array<{ loc?: string }> | { loc?: string } };
    }>(res.bodyText);
    const rawUrls = parsed?.urlset?.url;
    const list = Array.isArray(rawUrls) ? rawUrls : rawUrls ? [rawUrls] : [];

    const matches: Array<{ url: string; score: number }> = [];
    for (const entry of list) {
      const loc = typeof entry?.loc === "string" ? entry.loc.trim() : "";
      if (!loc) continue;
      try {
        const u = new URL(loc);
        for (const rule of HIGH_VALUE_PATH_SCORES) {
          if (rule.pattern.test(u.pathname)) {
            matches.push({ url: loc, score: rule.score });
            break;
          }
        }
      } catch {
        // ignore invalid loc
      }
    }

    return matches
      .sort((a, b) => b.score - a.score)
      .slice(0, maxUrls)
      .map((m) => m.url);
  } catch {
    return [];
  }
}
