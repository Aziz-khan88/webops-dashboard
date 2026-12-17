import * as cheerio from "cheerio";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import type {
  SocialActivityStatus,
  SocialLinkStatus,
  SocialPlatform,
} from "@/server/db/schema";
import { logActivity } from "@/server/activity";
import { dispatchInternalAlert } from "@/server/monitoring/engine";
import {
  discoverInternalPages,
  discoverSitemapHighValueUrls,
  fetchPageDeep,
  parseXmlDocument,
  type DeepFetchOverrideFn,
  type DeepScrapeMode,
} from "@/server/brands/scraperEngine";

export interface ExtractedSocialLink {
  platform: SocialPlatform;
  url: string;
  handle: string;
}

export interface SocialCheckOutcome {
  linkStatus: SocialLinkStatus;
  activityStatus: SocialActivityStatus;
  httpStatus: number | null;
  finalUrl: string;
  profileTitle: string;
  activitySummary: string;
  followerHint: string;
  lastActivityAt: Date | null;
}

export type SocialFetchFn = DeepFetchOverrideFn;

const ACTIVE_RECENT_DAYS = 30;

export function classifySocialUrl(rawUrl: string): ExtractedSocialLink | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
  const path = parsed.pathname.replace(/\/+$/, "");
  const pathLow = path.toLowerCase();
  const segments = path.split("/").filter(Boolean);

  if (!segments.length) return null;

  const cleanOriginPath = (canonicalHost: string, cleanPath: string) =>
    `https://${canonicalHost}${cleanPath}`;

  if (host === "facebook.com" || host === "fb.com") {
    const first = segments[0].toLowerCase();
    if (
      [
        "sharer",
        "sharer.php",
        "share.php",
        "dialog",
        "plugins",
        "tr",
        "privacy",
        "policies",
        "help",
        "login",
        "login.php",
        "watch",
        "hashtag",
        "events",
        "legal",
        "business",
      ].includes(first)
    ) {
      return null;
    }
    if (first === "profile.php") {
      const id = parsed.searchParams.get("id");
      if (!id) return null;
      return {
        platform: "facebook",
        url: `https://www.facebook.com/profile.php?id=${encodeURIComponent(id)}`,
        handle: `id:${id}`,
      };
    }
    const handle = (segments[0] === "pages" && segments[1] ? segments[1] : segments[0]).toLowerCase();
    return {
      platform: "facebook",
      url: cleanOriginPath(
        "www.facebook.com",
        `/${segments
          .slice(0, 2)
          .map((s) => s.toLowerCase())
          .join("/")}`
      ),
      handle,
    };
  }

  if (host === "instagram.com") {
    const first = segments[0].toLowerCase();
    if (
      [
        "p",
        "reel",
        "reels",
        "tv",
        "stories",
        "explore",
        "accounts",
        "legal",
        "about",
        "developer",
      ].includes(first)
    ) {
      return null;
    }
    const handle = segments[0].replace(/^@/, "").toLowerCase();
    return {
      platform: "instagram",
      url: cleanOriginPath("www.instagram.com", `/${handle}`),
      handle: `@${handle}`,
    };
  }

  if (host === "linkedin.com" || host.endsWith(".linkedin.com")) {
    const first = segments[0].toLowerCase();
    if (!["company", "in", "school", "showcase"].includes(first) || !segments[1]) {
      return null;
    }
    const slug = segments[1].toLowerCase();
    return {
      platform: "linkedin",
      url: cleanOriginPath("www.linkedin.com", `/${first}/${slug}`),
      handle: slug,
    };
  }

  if (host === "x.com" || host === "twitter.com") {
    const first = segments[0].toLowerCase();
    if (
      [
        "intent",
        "share",
        "home",
        "search",
        "hashtag",
        "i",
        "login",
        "signup",
        "tos",
        "privacy",
        "explore",
        "messages",
      ].includes(first)
    ) {
      return null;
    }
    const handle = segments[0].replace(/^@/, "").toLowerCase();
    return {
      platform: "twitter_x",
      url: cleanOriginPath("x.com", `/${handle}`),
      handle: `@${handle}`,
    };
  }

  if (host === "youtube.com") {
    const first = segments[0].toLowerCase();
    if (
      [
        "watch",
        "embed",
        "shorts",
        "results",
        "feed",
        "playlist",
        "redirect",
        "t",
        "intl",
      ].includes(first)
    ) {
      return null;
    }
    if (segments[0].startsWith("@")) {
      return {
        platform: "youtube",
        url: cleanOriginPath("www.youtube.com", `/${segments[0]}`),
        handle: segments[0],
      };
    }
    if (["channel", "c", "user"].includes(first) && segments[1]) {
      return {
        platform: "youtube",
        url: cleanOriginPath("www.youtube.com", `/${first}/${segments[1]}`),
        handle: segments[1],
      };
    }
    return {
      platform: "youtube",
      url: cleanOriginPath("www.youtube.com", `/${segments[0]}`),
      handle: segments[0],
    };
  }

  if (host === "tiktok.com") {
    if (!segments[0].startsWith("@")) return null;
    return {
      platform: "tiktok",
      url: cleanOriginPath("www.tiktok.com", `/${segments[0]}`),
      handle: segments[0],
    };
  }

  if (host === "pinterest.com" || host.endsWith(".pinterest.com")) {
    const first = segments[0].toLowerCase();
    if (["pin", "ideas", "search", "login", "business", "_"].includes(first)) {
      return null;
    }
    const handle = segments[0].toLowerCase();
    return {
      platform: "pinterest",
      url: cleanOriginPath("www.pinterest.com", `/${handle}`),
      handle: `@${handle}`,
    };
  }

  if (host === "threads.net") {
    if (!segments[0].startsWith("@")) return null;
    return {
      platform: "threads",
      url: cleanOriginPath("www.threads.net", `/${segments[0]}`),
      handle: segments[0],
    };
  }

  if (host === "trustpilot.com" || host.endsWith(".trustpilot.com")) {
    if (pathLow.startsWith("/review/") && segments[1]) {
      const domain = segments[1].toLowerCase();
      return {
        platform: "trustpilot",
        url: `https://www.trustpilot.com/review/${domain}`,
        handle: domain,
      };
    }
    return null;
  }

  return null;
}

function collectJsonLdStrings(node: unknown, out: Set<string>, depth = 0): void {
  if (depth > 8 || node === null || node === undefined) return;
  if (typeof node === "string") {
    if (node.startsWith("http://") || node.startsWith("https://")) {
      out.add(node.trim());
    }
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdStrings(item, out, depth + 1);
    return;
  }
  if (typeof node === "object") {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === "sameAs" || k === "url" || k === "@graph" || typeof v === "object") {
        collectJsonLdStrings(v, out, depth + 1);
      }
    }
  }
}

/**
 * Deep DOM extraction using Cheerio:
 * - <a href>, <area href>, <link rel="me">
 * - [data-href], [data-url], [data-social-url] widgets
 * - JSON-LD <script type="application/ld+json"> sameAs / url graphs
 * - <meta> tags (twitter:site, twitter:creator, og:see_also)
 * - Fallback scan of hydrated JS/HTML string literals
 */
export function extractSocialLinksFromHtml(
  html: string,
  baseUrl: string
): ExtractedSocialLink[] {
  const $ = cheerio.load(html);
  const candidates = new Set<string>();

  const addCandidate = (raw?: string | null) => {
    const trimmed = (raw ?? "").trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("mailto:") || trimmed.startsWith("tel:")) {
      return;
    }
    try {
      const resolved = new URL(trimmed, baseUrl).toString();
      candidates.add(resolved);
    } catch {
      // ignore invalid url
    }
  };

  // 1. Anchors, areas, and rel="me" links
  $("a[href], area[href], link[rel~='me'][href]").each((_, el) => {
    addCandidate($(el).attr("href"));
  });

  // 2. Data attributes used by modern JS/Elementor/Webflow icon buttons
  $("[data-href], [data-url], [data-social-url]").each((_, el) => {
    addCandidate($(el).attr("data-href"));
    addCandidate($(el).attr("data-url"));
    addCandidate($(el).attr("data-social-url"));
  });

  // 3. Structured JSON-LD sameAs links
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).text();
    if (!raw.trim()) return;
    try {
      const parsed = JSON.parse(raw);
      collectJsonLdStrings(parsed, candidates);
    } catch {
      // ignore malformed JSON-LD
    }
  });

  // 4. Meta tags (twitter:site, twitter:creator, og:see_also)
  $('meta[name="twitter:site"], meta[name="twitter:creator"]').each((_, el) => {
    const content = ($(el).attr("content") || "").trim();
    if (/^@[a-zA-Z0-9_]{2,30}$/.test(content)) {
      candidates.add(`https://x.com/${content.slice(1)}`);
    } else if (content.startsWith("http")) {
      addCandidate(content);
    }
  });
  $('meta[property="og:see_also"]').each((_, el) => {
    addCandidate($(el).attr("content"));
  });

  // 5. Fallback scan for social URLs embedded inside hydrated Next.js/Nuxt/Wix script state
  const urlLiteralRegex =
    /https?:\/\/(?:www\.|m\.)?(?:facebook\.com|fb\.com|instagram\.com|linkedin\.com|x\.com|twitter\.com|youtube\.com|tiktok\.com|pinterest\.com|threads\.net|(?:[a-z]{2}\.)?trustpilot\.com)\/[^\s"'<>\\)]+/gi;
  let m: RegExpExecArray | null;
  while ((m = urlLiteralRegex.exec(html)) !== null) {
    candidates.add(m[0].replace(/[.,;]+$/, ""));
  }

  const deduped = new Map<string, ExtractedSocialLink>();
  for (const cand of candidates) {
    const classified = classifySocialUrl(cand);
    if (!classified) continue;
    const key = `${classified.platform}:${classified.url.toLowerCase()}`;
    if (!deduped.has(key)) {
      deduped.set(key, classified);
    }
  }

  return Array.from(deduped.values());
}

function extractFollowerHint($: cheerio.CheerioAPI, title: string, desc: string): string {
  // Check structured JSON-LD interactionStatistic first
  let jsonHint = "";
  $('script[type="application/ld+json"]').each((_, el) => {
    if (jsonHint) return;
    try {
      const parsed = JSON.parse($(el).text());
      const str = JSON.stringify(parsed);
      const countMatch = str.match(/"userInteractionCount"\s*:\s*"?(\d[\d.,]*)"?/i);
      if (countMatch?.[1]) {
        jsonHint = `${Number(countMatch[1]).toLocaleString("en-US")} followers`;
      }
    } catch {
      // ignore
    }
  });
  if (jsonHint) return jsonHint;

  const combined = `${title} ${desc}`;
  const match = combined.match(
    /\b(\d[\d.,]*\s*[KMBkmb]?\s*(?:followers|subscribers|likes|connections|reviews))\b/i
  );
  return match ? match[1].trim() : "";
}

function extractLatestPublicDate($: cheerio.CheerioAPI, rawHtml: string): Date | null {
  const candidates: Date[] = [];
  const now = Date.now();
  const minEpoch = Date.UTC(2010, 0, 1);

  const tryPush = (val?: string | null) => {
    if (!val) return;
    const d = new Date(val);
    const ts = d.getTime();
    if (!Number.isNaN(ts) && ts >= minEpoch && ts <= now + 86400000) {
      candidates.push(d);
    }
  };

  // Cheerio <time datetime> and article meta timestamps
  $("time[datetime]").each((_, el) => tryPush($(el).attr("datetime")));
  $(
    'meta[property="article:published_time"], meta[property="article:modified_time"], meta[property="og:updated_time"]'
  ).each((_, el) => tryPush($(el).attr("content")));

  // JSON-LD date fields
  const jsonDateRe =
    /"(?:datePublished|uploadDate|publishedTime|publishedAt|dateModified)"\s*:\s*"(\d{4}-\d{2}-\d{2}(?:T[\d:.+-Z]+)?)"/gi;
  let m: RegExpExecArray | null;
  while ((m = jsonDateRe.exec(rawHtml)) !== null) {
    tryPush(m[1]);
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => b.getTime() - a.getTime());
  return candidates[0];
}

function formatAgeDays(date: Date): string {
  const days = Math.max(0, Math.floor((Date.now() - date.getTime()) / 86400000));
  if (days === 0) return "today";
  if (days === 1) return "1 day ago";
  return `${days} days ago`;
}

async function fetchYoutubeAtomFeed(
  channelId: string,
  customFetchFn?: SocialFetchFn
): Promise<{ publishedAt: Date; title: string; recent30dCount: number } | null> {
  try {
    const rssUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(
      channelId
    )}`;
    const res = await fetchPageDeep(rssUrl, {
      mode: "http",
      timeoutMs: 8000,
      maxBodyBytes: 180_000,
      customFetchFn,
    });
    if (res.status !== 200 || !res.bodyText) return null;

    const parsed = parseXmlDocument<{
      feed?: {
        entry?:
          | Array<{ title?: string; published?: string }>
          | { title?: string; published?: string };
      };
    }>(res.bodyText);

    const rawEntries = parsed?.feed?.entry;
    const entries = Array.isArray(rawEntries)
      ? rawEntries
      : rawEntries
      ? [rawEntries]
      : [];

    if (!entries.length) return null;

    const cutoff30d = Date.now() - ACTIVE_RECENT_DAYS * 86400000;
    let latestDate: Date | null = null;
    let latestTitle = "Video";
    let recent30dCount = 0;

    for (const entry of entries) {
      if (!entry.published) continue;
      const d = new Date(entry.published);
      if (Number.isNaN(d.getTime())) continue;
      if (d.getTime() >= cutoff30d) recent30dCount++;
      if (!latestDate || d.getTime() > latestDate.getTime()) {
        latestDate = d;
        latestTitle = String(entry.title ?? "Video").trim().slice(0, 90);
      }
    }

    if (!latestDate) return null;
    return { publishedAt: latestDate, title: latestTitle, recent30dCount };
  } catch {
    return null;
  }
}

export async function checkSocialLinkActivity(
  link: { platform: SocialPlatform; url: string; handle?: string },
  options?: { fetchFn?: SocialFetchFn; deepMode?: DeepScrapeMode }
): Promise<SocialCheckOutcome> {
  try {
    const res = await fetchPageDeep(link.url, {
      mode: options?.deepMode ?? "http",
      timeoutMs: 12000,
      maxBodyBytes: 350_000,
      customFetchFn: options?.fetchFn,
    });

    const $ = cheerio.load(res.bodyText || "");
    const title = (
      $('meta[property="og:title"]').attr("content") ||
      $("title").first().text() ||
      ""
    )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 140);
    const desc = (
      $('meta[property="og:description"]').attr("content") ||
      $('meta[name="description"]').attr("content") ||
      ""
    )
      .replace(/\s+/g, " ")
      .trim();

    const followerHint = extractFollowerHint($, title, desc);
    const bodyLow = res.bodyText.toLowerCase();
    const titleLow = title.toLowerCase();
    const finalLow = res.finalUrl.toLowerCase();

    // 1. Broken / Removed / Suspended profile checks (exclude LinkedIn's 999 anti-bot status)
    if (res.status === 404 || res.status === 410 || (res.status >= 500 && res.status < 600)) {
      return {
        linkStatus: "broken",
        activityStatus: "broken",
        httpStatus: res.status,
        finalUrl: res.finalUrl,
        profileTitle: title,
        activitySummary: `Profile returned HTTP ${res.status} (dead or removed link)`,
        followerHint,
        lastActivityAt: null,
      };
    }

    if (
      /sorry,\s*this page isn't available|this content isn't available right now|this page isn't available|account suspended|this account doesn't exist|couldn't find this account|user not found|404 not found/i.test(
        `${titleLow} ${bodyLow.slice(0, 14000)}`
      )
    ) {
      return {
        linkStatus: "broken",
        activityStatus: "broken",
        httpStatus: res.status,
        finalUrl: res.finalUrl,
        profileTitle: title,
        activitySummary: "Profile page reports unavailable, deleted, or suspended account",
        followerHint,
        lastActivityAt: null,
      };
    }

    // 2. Login-wall / Anti-bot restrictions (LinkedIn 999, Instagram, Facebook, X)
    const isRestrictedStatus =
      res.status === 401 ||
      res.status === 403 ||
      res.status === 429 ||
      res.status === 999 ||
      res.challengeDetected;
    const isLoginRedirect =
      /\/(login|accounts\/login|authwall|checkpoint|i\/flow\/login)/i.test(finalLow) ||
      /^(log in|sign in|join linkedin|security check)/i.test(titleLow);

    if (isRestrictedStatus || isLoginRedirect) {
      return {
        linkStatus: "restricted",
        activityStatus: "live_unverified",
        httpStatus: res.status,
        finalUrl: res.finalUrl,
        profileTitle: title,
        activitySummary: followerHint
          ? `Profile reachable (${followerHint}); login wall hides recent post timestamps`
          : `Reachable (HTTP ${res.status}); platform login/bot wall hides post timestamps`,
        followerHint,
        lastActivityAt: null,
      };
    }

    // 3. YouTube public Atom XML feed via fast-xml-parser for exact latest upload date & cadence
    if (link.platform === "youtube") {
      const urlChanMatch = link.url.match(/\/channel\/(UC[a-zA-Z0-9_-]{10,})/);
      const htmlChanMatch = res.bodyText.match(
        /"(?:channelId|externalId)"\s*:\s*"(UC[a-zA-Z0-9_-]{10,})"/
      );
      const canonicalHref = $('link[rel="canonical"]').attr("href") || "";
      const canonicalChanMatch = canonicalHref.match(/\/channel\/(UC[a-zA-Z0-9_-]{10,})/);
      const channelId = urlChanMatch?.[1] ?? canonicalChanMatch?.[1] ?? htmlChanMatch?.[1] ?? null;

      if (channelId) {
        const latest = await fetchYoutubeAtomFeed(channelId, options?.fetchFn);
        if (latest) {
          const daysOld = Math.floor((Date.now() - latest.publishedAt.getTime()) / 86400000);
          const isRecent = daysOld <= ACTIVE_RECENT_DAYS;
          const cadenceNote =
            latest.recent30dCount > 0 ? ` · ${latest.recent30dCount} upload(s) in 30d` : "";
          return {
            linkStatus: "active",
            activityStatus: isRecent ? "active_recent" : "stale",
            httpStatus: res.status,
            finalUrl: res.finalUrl,
            profileTitle: title,
            activitySummary: `Latest video ${formatAgeDays(latest.publishedAt)}: "${latest.title}"${cadenceNote}`,
            followerHint,
            lastActivityAt: latest.publishedAt,
          };
        }
      }
    }

    // 4. Generic public timestamp detection from Cheerio <time> / meta / JSON-LD
    const latestDate = extractLatestPublicDate($, res.bodyText);
    if (latestDate) {
      const daysOld = Math.floor((Date.now() - latestDate.getTime()) / 86400000);
      const isRecent = daysOld <= ACTIVE_RECENT_DAYS;
      return {
        linkStatus: "active",
        activityStatus: isRecent ? "active_recent" : "stale",
        httpStatus: res.status,
        finalUrl: res.finalUrl,
        profileTitle: title,
        activitySummary: isRecent
          ? `Public activity detected ${formatAgeDays(latestDate)}${followerHint ? ` · ${followerHint}` : ""}`
          : `Stale — last detected public post ${formatAgeDays(latestDate)}${followerHint ? ` · ${followerHint}` : ""}`,
        followerHint,
        lastActivityAt: latestDate,
      };
    }

    return {
      linkStatus: "active",
      activityStatus: "live_unverified",
      httpStatus: res.status,
      finalUrl: res.finalUrl,
      profileTitle: title,
      activitySummary: followerHint
        ? `Live profile verified (${followerHint}); public feed dates not exposed`
        : `Live profile verified (HTTP 200${res.usedBrowser ? ", JS-rendered" : ""}); public post dates not exposed`,
      followerHint,
      lastActivityAt: null,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network error";
    return {
      linkStatus: "broken",
      activityStatus: "broken",
      httpStatus: null,
      finalUrl: link.url,
      profileTitle: "",
      activitySummary: `Unreachable: ${msg.slice(0, 120)}`,
      followerHint: "",
      lastActivityAt: null,
    };
  }
}

export async function scrapeAndCheckBrandSocials(
  clientId: number,
  options?: {
    fetchFn?: SocialFetchFn;
    actorLabel?: string;
    skipWebsiteScrape?: boolean;
    deepMode?: DeepScrapeMode;
    maxPagesPerSite?: number;
  }
): Promise<{
  clientId: number;
  websitesScraped: number;
  pagesCrawled: number;
  usedBrowser: boolean;
  linksFound: number;
  linksChecked: number;
  activeCount: number;
  brokenCount: number;
  detectedTrustpilotUrl: string | null;
}> {
  const db = getDb();
  const now = new Date();
  const deepMode: DeepScrapeMode = options?.deepMode ?? "auto";
  const maxPagesPerSite = Math.min(6, Math.max(1, options?.maxPagesPerSite ?? 4));

  const [client] = await db
    .select()
    .from(schema.clients)
    .where(eq(schema.clients.id, clientId))
    .limit(1);

  if (!client) {
    throw new Error(`Brand ${clientId} not found`);
  }

  let websitesScraped = 0;
  let pagesCrawled = 0;
  let usedBrowser = false;
  const discoveryState: { detectedTrustpilotUrl: string | null } = {
    detectedTrustpilotUrl: null,
  };

  const upsertExtracted = async (siteId: number, items: ExtractedSocialLink[]) => {
    for (const item of items) {
      if (item.platform === "trustpilot" && !discoveryState.detectedTrustpilotUrl) {
        discoveryState.detectedTrustpilotUrl = item.url;
      }
      await db
        .insert(schema.brandSocialLinks)
        .values({
          clientId,
          websiteId: siteId,
          platform: item.platform,
          url: item.url,
          handle: item.handle,
          source: "scraped",
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [schema.brandSocialLinks.clientId, schema.brandSocialLinks.url],
          set: {
            handle: item.handle,
            websiteId: siteId,
            updatedAt: now,
          },
        });
    }
  };

  if (!options?.skipWebsiteScrape) {
    const brandSites = await db
      .select()
      .from(schema.websites)
      .where(
        and(eq(schema.websites.clientId, clientId), eq(schema.websites.lifecycleStatus, "active"))
      );

    for (const site of brandSites.slice(0, 5)) {
      if (site.isDemo && !options?.fetchFn) continue;
      try {
        // 1. Deep fetch homepage (auto-upgrades to Playwright if SPA shell or 0 social links found)
        const homeRes = await fetchPageDeep(site.canonicalUrl, {
          mode: deepMode,
          timeoutMs: 15000,
          maxBodyBytes: 800_000,
          customFetchFn: options?.fetchFn,
          upgradeToBrowserIf: (r) =>
            extractSocialLinksFromHtml(r.bodyText, r.finalUrl || site.canonicalUrl).length === 0,
        });

        if (homeRes.usedBrowser) usedBrowser = true;
        if (homeRes.status < 200 || homeRes.status >= 400 || !homeRes.bodyText) continue;

        websitesScraped++;
        pagesCrawled++;
        const homeUrl = homeRes.finalUrl || site.canonicalUrl;
        const homeLinks = extractSocialLinksFromHtml(homeRes.bodyText, homeUrl);
        await upsertExtracted(site.id, homeLinks);

        // 2. Deep multi-page crawl: inspect discovered /contact, /about, /reviews, /links pages
        if (maxPagesPerSite > 1) {
          const internalUrls = new Set<string>(
            discoverInternalPages(homeRes.bodyText, homeUrl, maxPagesPerSite - 1)
          );

          // If nav links didn't reveal enough pages and few socials found, also check sitemap.xml
          if (internalUrls.size < maxPagesPerSite - 1 && homeLinks.length < 2) {
            try {
              const origin = new URL(homeUrl).origin;
              const sitemapUrls = await discoverSitemapHighValueUrls(
                origin,
                options?.fetchFn,
                maxPagesPerSite - 1 - internalUrls.size
              );
              for (const su of sitemapUrls) internalUrls.add(su);
            } catch {
              // ignore malformed origin
            }
          }

          const subTargets = Array.from(internalUrls).slice(0, maxPagesPerSite - 1);
          for (const subUrl of subTargets) {
            try {
              const subRes = await fetchPageDeep(subUrl, {
                mode: deepMode === "browser" ? "browser" : "http",
                timeoutMs: 10000,
                maxBodyBytes: 600_000,
                customFetchFn: options?.fetchFn,
              });
              if (subRes.usedBrowser) usedBrowser = true;
              if (subRes.status >= 200 && subRes.status < 400 && subRes.bodyText) {
                pagesCrawled++;
                const subLinks = extractSocialLinksFromHtml(
                  subRes.bodyText,
                  subRes.finalUrl || subUrl
                );
                await upsertExtracted(site.id, subLinks);
              }
            } catch {
              // ignore individual subpage failures
            }
          }
        }
      } catch {
        // Ignore single site fetch failure so other sites/links still process
      }
    }
  }

  // Auto-populate Trustpilot config on the brand if discovered & not already set
  if (discoveryState.detectedTrustpilotUrl && !client.trustpilotUrl) {
    const domainMatch = discoveryState.detectedTrustpilotUrl.match(/\/review\/([^/?#]+)/i);
    await db
      .update(schema.clients)
      .set({
        trustpilotUrl: discoveryState.detectedTrustpilotUrl,
        trustpilotDomain: domainMatch?.[1]?.toLowerCase() ?? client.trustpilotDomain,
        updatedAt: now,
      })
      .where(eq(schema.clients.id, clientId));
  }

  const allLinks = await db
    .select()
    .from(schema.brandSocialLinks)
    .where(eq(schema.brandSocialLinks.clientId, clientId));

  let activeCount = 0;
  let brokenCount = 0;
  const newlyBroken: Array<{ platform: string; url: string; reason: string }> = [];

  for (let i = 0; i < allLinks.length; i += 4) {
    const batch = allLinks.slice(i, i + 4);
    await Promise.all(
      batch.map(async (link) => {
        const outcome = await checkSocialLinkActivity(
          { platform: link.platform, url: link.url, handle: link.handle },
          { fetchFn: options?.fetchFn, deepMode: "http" }
        );

        if (outcome.linkStatus === "active" || outcome.linkStatus === "restricted") {
          activeCount++;
        } else if (outcome.linkStatus === "broken") {
          brokenCount++;
          if (link.linkStatus !== "broken") {
            newlyBroken.push({
              platform: link.platform,
              url: link.url,
              reason: outcome.activitySummary,
            });
          }
        }

        await db
          .update(schema.brandSocialLinks)
          .set({
            linkStatus: outcome.linkStatus,
            activityStatus: outcome.activityStatus,
            httpStatus: outcome.httpStatus,
            finalUrl: outcome.finalUrl,
            profileTitle: outcome.profileTitle,
            activitySummary: outcome.activitySummary,
            followerHint: outcome.followerHint,
            lastActivityAt: outcome.lastActivityAt,
            lastCheckedAt: now,
            updatedAt: now,
          })
          .where(eq(schema.brandSocialLinks.id, link.id));
      })
    );
  }

  await db
    .update(schema.clients)
    .set({ lastSocialScrapedAt: now, updatedAt: now })
    .where(eq(schema.clients.id, clientId));

  if (newlyBroken.length > 0) {
    const dayKey = now.toISOString().slice(0, 10);
    const dedupeKey = `social-broken-${clientId}-${dayKey}`;
    const existing = await db
      .select({ id: schema.notifications.id })
      .from(schema.notifications)
      .where(eq(schema.notifications.dedupeKey, dedupeKey))
      .limit(1);

    if (!existing[0]) {
      const title = `Broken Social Link${newlyBroken.length > 1 ? "s" : ""}: ${client.name}`;
      const body = newlyBroken
        .slice(0, 3)
        .map((b) => `${b.platform}: ${b.url} (${b.reason})`)
        .join(" | ");
      const dispatched = await dispatchInternalAlert({
        title,
        body,
        severity: "warning",
        actionUrl: `/brands?brandId=${clientId}`,
      });
      await db.insert(schema.notifications).values({
        websiteId: null,
        category: "social_health",
        severity: "warning",
        title,
        body,
        actionUrl: `/brands?brandId=${clientId}`,
        dedupeKey,
        isRead: false,
        alertDispatched: dispatched,
      });
    }
  }

  await logActivity({
    clientId,
    actorLabel: options?.actorLabel ?? "Brand Social Worker",
    eventType: "brand_social_scrape",
    summary: `Deep-scraped ${pagesCrawled} page(s) across ${websitesScraped} site(s)${
      usedBrowser ? " (Playwright JS)" : ""
    } & checked ${allLinks.length} social link(s) for ${client.name} (${activeCount} live, ${brokenCount} broken)`,
    metadata: {
      websitesScraped,
      pagesCrawled,
      usedBrowser,
      linksChecked: allLinks.length,
      activeCount,
      brokenCount,
    },
  });

  return {
    clientId,
    websitesScraped,
    pagesCrawled,
    usedBrowser,
    linksFound: allLinks.length,
    linksChecked: allLinks.length,
    activeCount,
    brokenCount,
    detectedTrustpilotUrl: discoveryState.detectedTrustpilotUrl,
  };
}
