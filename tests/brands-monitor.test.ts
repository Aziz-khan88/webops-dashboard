import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, resetDbForTesting, schema } from "@/server/db";
import { seedDemoData } from "@/server/db/seed";
import type { SafeFetchResult } from "@/server/security/ssrf";
import {
  extractSocialLinksFromHtml,
  scrapeAndCheckBrandSocials,
  type SocialFetchFn,
} from "@/server/brands/socialScraper";
import {
  importTrustpilotSnapshotForBrand,
  normalizeTrustpilotTarget,
  parseTrustpilotImportPayload,
  parseTrustpilotPageHtml,
  runTrustpilotCheckForBrand,
  type TrustpilotFetchFn,
} from "@/server/brands/trustpilot";
import {
  detectAntiBotChallenge,
  discoverInternalPages,
  looksLikeJsRenderedShell,
} from "@/server/brands/scraperEngine";
import {
  parseTrustpilotHtmlWithPython,
  resolvePythonTrustpilotRuntime,
} from "@/server/brands/trustpilotPython";

function mockRes(url: string, bodyText: string, status = 200): SafeFetchResult {
  return {
    finalUrl: url,
    status,
    headers: { "content-type": "text/html" },
    bodyText,
    redirectChain: [],
    resolvedIps: ["93.184.216.34"],
    elapsedMs: 42,
    ttfbMs: 25,
  };
}

function buildTrustpilotNextDataHtml(input: {
  score: number;
  totalReviews: number;
  reviews: Array<{
    id: string;
    author: string;
    rating: number;
    title: string;
    text: string;
    publishedDate: string;
  }>;
}): string {
  const payload = {
    props: {
      pageProps: {
        businessUnit: {
          displayName: "Northstar Logistics",
          trustScore: input.score,
          numberOfReviews: input.totalReviews,
        },
        filters: {
          pagination: { totalPages: 1, totalCount: input.totalReviews },
          reviewStatistics: {
            ratings: { five: 2, four: 1, three: 0, two: 0, one: 1 },
          },
        },
        reviews: input.reviews.map((r) => ({
          id: r.id,
          title: r.title,
          text: r.text,
          rating: r.rating,
          consumer: { displayName: r.author },
          dates: { publishedDate: r.publishedDate },
        })),
      },
    },
  };
  return `<!doctype html><html><head><title>Northstar Reviews | Trustpilot</title></head><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
    payload
  )}</script></body></html>`;
}

describe("Brand Social Scraper & Daily Trustpilot Diff Engine", () => {
  beforeEach(async () => {
    await resetDbForTesting();
    await seedDemoData({ force: true });
  });

  it("extracts and normalizes brand social media links while skipping share/intent URLs", () => {
    const html = `
      <footer>
        <a href="https://www.facebook.com/NorthstarLogistics/?utm_source=web">FB</a>
        <a href="https://www.facebook.com/sharer/sharer.php?u=https://northstarfreight.com">Share</a>
        <a href="https://instagram.com/northstar_freight/">IG</a>
        <a href="https://www.linkedin.com/company/northstar-logistics/">LinkedIn</a>
        <a href="https://twitter.com/intent/tweet?text=hi">Tweet</a>
        <a href="https://x.com/northstarops">X</a>
        <a href="https://www.youtube.com/@NorthstarOps">YT</a>
        <a href="https://www.tiktok.com/@northstarops">TikTok</a>
        <a href="https://uk.trustpilot.com/review/northstarfreight.com">Trustpilot</a>
      </footer>
    `;

    const links = extractSocialLinksFromHtml(html, "https://northstarfreight.com");
    const byPlatform = new Map(links.map((l) => [l.platform, l]));

    expect(links.length).toBe(7);
    expect(byPlatform.get("facebook")?.url).toBe("https://www.facebook.com/northstarlogistics");
    expect(byPlatform.get("instagram")?.handle).toBe("@northstar_freight");
    expect(byPlatform.get("linkedin")?.url).toBe("https://www.linkedin.com/company/northstar-logistics");
    expect(byPlatform.get("twitter_x")?.url).toBe("https://x.com/northstarops");
    expect(byPlatform.get("youtube")?.handle).toBe("@NorthstarOps");
    expect(byPlatform.get("tiktok")?.handle).toBe("@northstarops");
    expect(byPlatform.get("trustpilot")?.url).toBe("https://www.trustpilot.com/review/northstarfreight.com");
  });

  it("scrapes brand websites, checks YouTube RSS activity, flags broken links, and handles login walls", async () => {
    const db = getDb();
    const [client] = await db
      .select()
      .from(schema.clients)
      .where(eq(schema.clients.slug, "northstar-logistics"))
      .limit(1);

    const recentDate = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();

    const mockFetch: SocialFetchFn = async (url) => {
      if (url.includes("northstarfreight.com") && !url.includes("trustpilot")) {
        return mockRes(
          url,
          `<html><body>
            <a href="https://www.youtube.com/@NorthstarOps">YouTube</a>
            <a href="https://www.linkedin.com/company/northstar-logistics">LinkedIn</a>
            <a href="https://www.facebook.com/BrokenNorthstarPage">Facebook</a>
            <a href="https://www.trustpilot.com/review/northstarfreight.com">Trustpilot</a>
          </body></html>`
        );
      }
      if (url === "https://www.youtube.com/@NorthstarOps") {
        return mockRes(
          url,
          `<html><head><title>Northstar Ops - YouTube</title></head><body>{"channelId":"UC1234567890ABCDEF"}</body></html>`
        );
      }
      if (url.includes("youtube.com/feeds/videos.xml")) {
        return mockRes(
          url,
          `<feed><entry><title>Q4 Fleet Update</title><published>${recentDate}</published></entry></feed>`
        );
      }
      if (url.includes("linkedin.com")) {
        return mockRes(url, "<html><title>Sign In | LinkedIn</title></html>", 999);
      }
      if (url.toLowerCase().includes("facebook.com/brokennorthstarpage")) {
        return mockRes(url, "<html><title>Page Not Found</title></html>", 404);
      }
      return mockRes(url, "<html><title>Trustpilot Profile</title></html>", 200);
    };

    const result = await scrapeAndCheckBrandSocials(client.id, { fetchFn: mockFetch });

    expect(result.websitesScraped).toBeGreaterThanOrEqual(1);
    expect(result.linksChecked).toBe(4);
    expect(result.brokenCount).toBe(1);
    expect(result.detectedTrustpilotUrl).toBe("https://www.trustpilot.com/review/northstarfreight.com");

    const savedLinks = await db
      .select()
      .from(schema.brandSocialLinks)
      .where(eq(schema.brandSocialLinks.clientId, client.id));

    const yt = savedLinks.find((l) => l.platform === "youtube")!;
    const li = savedLinks.find((l) => l.platform === "linkedin")!;
    const fb = savedLinks.find((l) => l.platform === "facebook")!;

    expect(yt.activityStatus).toBe("active_recent");
    expect(yt.activitySummary).toContain("Q4 Fleet Update");
    expect(li.linkStatus).toBe("restricted");
    expect(li.activityStatus).toBe("live_unverified");
    expect(fb.linkStatus).toBe("broken");
    expect(fb.activityStatus).toBe("broken");

    // Verify broken social link notification was emitted
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.category, "social_health"));
    expect(notes.length).toBe(1);
  });

  it("tracks daily Trustpilot snapshots: baseline, new added, old removed, blocked-scrape safety, and reappeared", async () => {
    const db = getDb();
    const [client] = await db
      .select()
      .from(schema.clients)
      .where(eq(schema.clients.slug, "northstar-logistics"))
      .limit(1);

    // Day 1: Baseline with 3 reviews
    const day1Html = buildTrustpilotNextDataHtml({
      score: 4.7,
      totalReviews: 3,
      reviews: [
        {
          id: "rev-1",
          author: "Alice Smith",
          rating: 5,
          title: "Fast delivery",
          text: "Everything arrived ahead of schedule.",
          publishedDate: "2026-12-10T10:00:00Z",
        },
        {
          id: "rev-2",
          author: "Bob Jones",
          rating: 4,
          title: "Solid logistics",
          text: "Good tracking portal and support.",
          publishedDate: "2026-12-11T10:00:00Z",
        },
        {
          id: "rev-3",
          author: "Carol Lee",
          rating: 5,
          title: "Great team",
          text: "Very responsive account manager.",
          publishedDate: "2026-12-12T10:00:00Z",
        },
      ],
    });

    const day1 = await runTrustpilotCheckForBrand(client.id, {
      fetchFn: async (u) => mockRes(u, day1Html, 200),
      now: new Date("2026-12-14T08:00:00Z"),
    });

    expect(day1.scrapeStatus).toBe("ok");
    expect(day1.isBaseline).toBe(true);
    expect(day1.scrapedReviewCount).toBe(3);
    expect(day1.addedCount).toBe(0);
    expect(day1.removedCount).toBe(0);

    // Day 2: rev-2 removed, rev-4 (1-star) added!
    const day2Html = buildTrustpilotNextDataHtml({
      score: 4.1,
      totalReviews: 3,
      reviews: [
        {
          id: "rev-4",
          author: "Dave Miller",
          rating: 1,
          title: "Delayed shipment",
          text: "Customs paperwork was held up for 3 days.",
          publishedDate: "2026-12-15T06:00:00Z",
        },
        {
          id: "rev-3",
          author: "Carol Lee",
          rating: 5,
          title: "Great team",
          text: "Very responsive account manager.",
          publishedDate: "2026-12-12T10:00:00Z",
        },
        {
          id: "rev-1",
          author: "Alice Smith",
          rating: 5,
          title: "Fast delivery",
          text: "Everything arrived ahead of schedule.",
          publishedDate: "2026-12-10T10:00:00Z",
        },
      ],
    });

    const day2 = await runTrustpilotCheckForBrand(client.id, {
      fetchFn: async (u) => mockRes(u, day2Html, 200),
      now: new Date("2026-12-15T08:00:00Z"),
    });

    expect(day2.scrapeStatus).toBe("ok");
    expect(day2.isBaseline).toBe(false);
    expect(day2.addedCount).toBe(1);
    expect(day2.removedCount).toBe(1);
    expect(day2.addedReviewIds).toEqual(["rev-4"]);
    expect(day2.removedReviewIds).toEqual(["rev-2"]);

    // Verify DB review states & critical notification
    const allReviews = await db
      .select()
      .from(schema.brandTrustpilotReviews)
      .where(eq(schema.brandTrustpilotReviews.clientId, client.id));

    expect(allReviews.find((r) => r.externalReviewId === "rev-2")?.status).toBe("removed");
    expect(allReviews.find((r) => r.externalReviewId === "rev-4")?.status).toBe("active");

    const tpNotes = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.category, "trustpilot_change"));
    expect(tpNotes.length).toBe(1);
    expect(tpNotes[0].severity).toBe("critical"); // 1-star review added

    // Day 3: Trustpilot returns Cloudflare 403 block -> must NOT falsely mark existing reviews removed!
    const blockedFetch: TrustpilotFetchFn = async (u) =>
      mockRes(u, "<html><title>Just a moment...</title></html>", 403);

    const day3 = await runTrustpilotCheckForBrand(client.id, {
      fetchFn: blockedFetch,
      now: new Date("2026-12-16T08:00:00Z"),
    });

    expect(day3.scrapeStatus).toBe("blocked");
    const afterBlockReviews = await db
      .select()
      .from(schema.brandTrustpilotReviews)
      .where(eq(schema.brandTrustpilotReviews.clientId, client.id));
    expect(afterBlockReviews.filter((r) => r.status === "active").length).toBe(3);

    // Day 4: rev-2 reappears
    const day4Html = buildTrustpilotNextDataHtml({
      score: 4.2,
      totalReviews: 4,
      reviews: [
        {
          id: "rev-4",
          author: "Dave Miller",
          rating: 1,
          title: "Delayed shipment",
          text: "Customs paperwork was held up for 3 days.",
          publishedDate: "2026-12-15T06:00:00Z",
        },
        {
          id: "rev-3",
          author: "Carol Lee",
          rating: 5,
          title: "Great team",
          text: "Very responsive account manager.",
          publishedDate: "2026-12-12T10:00:00Z",
        },
        {
          id: "rev-2",
          author: "Bob Jones",
          rating: 4,
          title: "Solid logistics",
          text: "Good tracking portal and support.",
          publishedDate: "2026-12-11T10:00:00Z",
        },
        {
          id: "rev-1",
          author: "Alice Smith",
          rating: 5,
          title: "Fast delivery",
          text: "Everything arrived ahead of schedule.",
          publishedDate: "2026-12-10T10:00:00Z",
        },
      ],
    });

    const day4 = await runTrustpilotCheckForBrand(client.id, {
      fetchFn: async (u) => mockRes(u, day4Html, 200),
      now: new Date("2026-12-17T08:00:00Z"),
    });

    expect(day4.addedCount).toBe(1);
    expect(day4.removedCount).toBe(0);

    const events = await db
      .select()
      .from(schema.brandTrustpilotEvents)
      .where(eq(schema.brandTrustpilotEvents.clientId, client.id));
    expect(events.map((e) => `${e.eventType}:${e.externalReviewId}`)).toEqual([
      "added:rev-4",
      "removed:rev-2",
      "reappeared:rev-2",
    ]);
  });

  it("falls back to JSON-LD parser when __NEXT_DATA__ is absent", () => {
    const ldHtml = `
      <html><head>
        <script type="application/ld+json">
          {
            "@graph": [
              {
                "@type": "Organization",
                "name": "Demo Brand",
                "aggregateRating": { "ratingValue": "4.5", "reviewCount": 42 }
              },
              {
                "@type": "Review",
                "@id": "https://www.trustpilot.com/reviews/abc999",
                "author": { "name": "Jane Doe" },
                "reviewRating": { "ratingValue": 5 },
                "headline": "Awesome service",
                "reviewBody": "Loved working with them!",
                "datePublished": "2026-12-10T12:00:00Z"
              }
            ]
          }
        </script>
      </head></html>
    `;
    const parsed = parseTrustpilotPageHtml(ldHtml);
    expect(parsed).not.toBeNull();
    expect(parsed!.trustScore).toBe("4.5");
    expect(parsed!.totalReviews).toBe(42);
    expect(parsed!.reviews.length).toBe(1);
    expect(parsed!.reviews[0].externalReviewId).toBe("abc999");
    expect(parsed!.reviews[0].authorName).toBe("Jane Doe");
  });

  it("deeply extracts social links from meta tags, data-href, JSON-LD sameAs, and multi-page /contact crawl", async () => {
    const db = getDb();
    const [client] = await db
      .select()
      .from(schema.clients)
      .where(eq(schema.clients.slug, "northstar-logistics"))
      .limit(1);

    const homeHtml = `
      <html>
        <head>
          <meta name="twitter:site" content="@northstar_hq" />
          <script type="application/ld+json">
            {"@type":"Organization","name":"Northstar","sameAs":["https://www.instagram.com/northstar_jsonld"]}
          </script>
        </head>
        <body>
          <nav>
            <a href="/">Home</a>
            <a href="/services">Freight Services</a>
            <a href="/contact-us">Contact Us</a>
          </nav>
          <main>
            <h1>Northstar Enterprise Logistics &amp; Global Freight Management</h1>
            <p>
              We operate full-container ocean freight, expedited air cargo, and customs brokerage
              across North America and Europe with real-time fleet telemetry and dedicated enterprise support.
            </p>
          </main>
          <button data-href="https://www.linkedin.com/company/northstar-data-btn">LI</button>
        </body>
      </html>
    `;
    const contactHtml = `
      <html><body>
        <h1>Contact Northstar</h1>
        <a rel="me" href="https://www.tiktok.com/@northstar_contact">TikTok</a>
        <a href="https://www.trustpilot.com/review/northstarfreight.com">Our Reviews</a>
      </body></html>
    `;

    expect(discoverInternalPages(homeHtml, "https://northstarfreight.com")).toEqual([
      "https://northstarfreight.com/contact-us",
    ]);
    expect(looksLikeJsRenderedShell('<html><body><div id="root"></div></body></html>')).toBe(true);
    expect(looksLikeJsRenderedShell(homeHtml)).toBe(false);

    const mockFetch: SocialFetchFn = async (url) => {
      if (url.endsWith("/contact-us")) return mockRes(url, contactHtml, 200);
      if (url.includes("northstarfreight.com") && !url.includes("trustpilot")) {
        return mockRes(url, homeHtml, 200);
      }
      return mockRes(url, "<html><title>Brand Profile</title></html>", 200);
    };

    const res = await scrapeAndCheckBrandSocials(client.id, {
      fetchFn: mockFetch,
      maxPagesPerSite: 3,
    });

    expect(res.pagesCrawled).toBeGreaterThanOrEqual(2);
    expect(res.detectedTrustpilotUrl).toBe("https://www.trustpilot.com/review/northstarfreight.com");

    const links = await db
      .select()
      .from(schema.brandSocialLinks)
      .where(eq(schema.brandSocialLinks.clientId, client.id));
    const platforms = new Set(links.map((l) => l.platform));

    expect(platforms.has("twitter_x")).toBe(true);
    expect(platforms.has("instagram")).toBe(true);
    expect(platforms.has("linkedin")).toBe(true);
    expect(platforms.has("tiktok")).toBe(true);
    expect(platforms.has("trustpilot")).toBe(true);
  });

  it("falls back to Tier-3 Cheerio DOM review card parser for Playwright-rendered Trustpilot pages", () => {
    const domHtml = `
      <html><body>
        <h1>Northstar Logistics</h1>
        <p data-rating-typography="true">4.8</p>
        <span data-reviews-count-typography="true">1,240</span>
        <article data-service-review-card-paper="true" data-review-id="dom-rev-77">
          <span data-consumer-name-typography="true">Elena Rostova</span>
          <div data-service-review-rating="5"></div>
          <a href="/reviews/dom-rev-77"><h2 data-service-review-title-typography="true">Super reliable freight</h2></a>
          <p data-service-review-text-typography="true">Zero customs delays across 12 shipments.</p>
          <time datetime="2026-12-15T14:30:00Z"></time>
          <p data-service-review-business-reply-text-typography="true">Thank you Elena!</p>
        </article>
      </body></html>
    `;

    const parsed = parseTrustpilotPageHtml(domHtml);
    expect(parsed).not.toBeNull();
    expect(parsed!.extractionMethod).toBe("cheerio_dom");
    expect(parsed!.trustScore).toBe("4.8");
    expect(parsed!.totalReviews).toBe(1240);
    expect(parsed!.reviews.length).toBe(1);
    expect(parsed!.reviews[0].externalReviewId).toBe("dom-rev-77");
    expect(parsed!.reviews[0].authorName).toBe("Elena Rostova");
    expect(parsed!.reviews[0].replyText).toBe("Thank you Elena!");
  });

  it("syncs daily Trustpilot diffs via Official Business API v1 (caches Business Unit ID, zero 403 blocks)", async () => {
    const db = getDb();
    const [client] = await db
      .select()
      .from(schema.clients)
      .where(eq(schema.clients.slug, "northstar-logistics"))
      .limit(1);

    let day = 1;
    const mockApiFetch: TrustpilotFetchFn = async (url) => {
      if (url.includes("/v1/business-units/find") || url.includes("/v1/business-units/bu-ns-001?")) {
        return mockRes(
          url,
          JSON.stringify({
            id: "bu-ns-001",
            displayName: "Northstar Logistics",
            score: { trustScore: day === 1 ? 4.8 : 4.5 },
            numberOfReviews: { total: 2, fiveStars: 1, fourStars: 1, threeStars: 0, twoStars: 0, oneStar: 0 },
          })
        );
      }
      if (url.includes("/v1/business-units/bu-ns-001/reviews")) {
        const reviews =
          day === 1
            ? [
                {
                  id: "api-rev-1",
                  stars: 5,
                  title: "Flawless freight",
                  text: "Delivered right on time.",
                  createdAt: "2026-12-14T09:00:00Z",
                  consumer: { displayName: "Marcus T." },
                },
                {
                  id: "api-rev-2",
                  stars: 4,
                  title: "Good service",
                  text: "Helpful team.",
                  createdAt: "2026-12-15T09:00:00Z",
                  consumer: { displayName: "Priya K." },
                },
              ]
            : [
                {
                  id: "api-rev-3",
                  stars: 5,
                  title: "Excellent follow-up",
                  text: "Quick customs clearance.",
                  createdAt: "2026-12-16T09:00:00Z",
                  consumer: { displayName: "Liam O." },
                },
                {
                  id: "api-rev-1",
                  stars: 5,
                  title: "Flawless freight",
                  text: "Delivered right on time.",
                  createdAt: "2026-12-14T09:00:00Z",
                  consumer: { displayName: "Marcus T." },
                },
              ];
        return mockRes(url, JSON.stringify({ reviews }));
      }
      return mockRes(url, "{}", 404);
    };

    const run1 = await runTrustpilotCheckForBrand(client.id, {
      apiKey: "tp-test-api-key",
      fetchFn: mockApiFetch,
      now: new Date("2026-12-15T10:00:00Z"),
    });
    expect(run1.source).toBe("official_api");
    expect(run1.isBaseline).toBe(true);
    expect(run1.scrapedReviewCount).toBe(2);

    const [updatedClient] = await db
      .select()
      .from(schema.clients)
      .where(eq(schema.clients.id, client.id));
    expect(updatedClient.trustpilotBusinessUnitId).toBe("bu-ns-001");

    day = 2;
    const run2 = await runTrustpilotCheckForBrand(client.id, {
      apiKey: "tp-test-api-key",
      fetchFn: mockApiFetch,
      now: new Date("2026-12-16T10:00:00Z"),
    });
    expect(run2.source).toBe("official_api");
    expect(run2.addedReviewIds).toEqual(["api-rev-3"]);
    expect(run2.removedReviewIds).toEqual(["api-rev-2"]);
  });

  it("computes exact New Added & Old Removed diffs from CSV and JSON Trustpilot snapshot imports", async () => {
    const db = getDb();
    const [client] = await db
      .select()
      .from(schema.clients)
      .where(eq(schema.clients.slug, "northstar-logistics"))
      .limit(1);

    const csvDay1 = [
      "Review ID,Author,Rating,Title,Review Content,Published At",
      "csv-1,Sarah M,5,Loved the editing,Super professional book team,2026-12-10T10:00:00Z",
      "csv-2,Omar K,4,Smooth process,Great communication throughout,2026-12-11T10:00:00Z",
    ].join("\n");

    const baseRun = await importTrustpilotSnapshotForBrand(client.id, {
      format: "csv",
      textContent: csvDay1,
      trustScore: "4.6",
      now: new Date("2026-12-15T08:00:00Z"),
    });
    expect(baseRun.isBaseline).toBe(true);
    expect(baseRun.scrapedReviewCount).toBe(2);

    const jsonDay2 = JSON.stringify([
      {
        id: "csv-1",
        author: "Sarah M",
        rating: 5,
        title: "Loved the editing",
        text: "Super professional book team",
        publishedAt: "2026-12-10T10:00:00Z",
      },
      {
        id: "csv-3",
        author: "Nadia R",
        rating: 2,
        title: "Slow revisions",
        text: "Took longer than promised.",
        publishedAt: "2026-12-16T07:00:00Z",
      },
    ]);

    const diffRun = await importTrustpilotSnapshotForBrand(client.id, {
      format: "json",
      textContent: jsonDay2,
      now: new Date("2026-12-16T08:00:00Z"),
    });
    expect(diffRun.isBaseline).toBe(false);
    expect(diffRun.addedReviewIds).toEqual(["csv-3"]);
    expect(diffRun.removedReviewIds).toEqual(["csv-2"]);

    // Verify compatibility with the Colab notebook CSV schema (Username, Total reviews, location, date, content, Rating)
    const colabCsv = [
      "Username,Total reviews,location,date,content,Rating",
      'Jorge Guilherme Eggers,3 reviews,BR,"Dec 13, 2022",Great company and smooth support,5',
      'Stéphane MOTARD,4 reviews,ES,"Aug 6, 2022",Still waiting on refund,1',
    ].join("\n");
    const colabParsed = importTrustpilotSnapshotForBrand(client.id, {
      format: "csv",
      textContent: colabCsv,
      now: new Date("2026-12-17T08:00:00Z"),
    });
    const colabRes = await colabParsed;
    expect(colabRes.scrapeStatus).toBe("ok");
    expect(colabRes.scrapedReviewCount).toBe(2);
    expect(colabRes.addedCount).toBe(2);
  });

  it("detects AWS WAF challenges (even on HTTP 200), enforces strict Trustpilot hosts, and parses trustpilot-scraper JSONL", () => {
    const awsWafHtml =
      '<html><head><title>Verifying Connection</title><script src="https://abc.awswaf.com/challenge.js"></script></head><body></body></html>';
    expect(detectAntiBotChallenge(200, awsWafHtml)).toBe(true);
    expect(detectAntiBotChallenge(403, awsWafHtml)).toBe(true);

    expect(
      normalizeTrustpilotTarget({ trustpilotUrl: "https://uk.trustpilot.com/review/example.co.uk" })
    ).toEqual({
      domain: "example.co.uk",
      url: "https://uk.trustpilot.com/review/example.co.uk",
    });
    expect(
      normalizeTrustpilotTarget({ trustpilotUrl: "https://nottrustpilot.com/review/evil.com" })
    ).toBeNull();
    expect(
      normalizeTrustpilotTarget({ trustpilotUrl: "https://trustpilot.com.evil.io/review/x.com" })
    ).toBeNull();
    expect(
      normalizeTrustpilotTarget({ trustpilotUrl: "ftp://www.trustpilot.com/review/x.com" })
    ).toBeNull();
    expect(
      normalizeTrustpilotTarget({ trustpilotUrl: "https://user@evil.com/review/trustpilot.com" })
    ).toBeNull();

    const jsonl = [
      JSON.stringify({
        ReviewId: "tp-ext-1",
        Date: "2026-10-28",
        Author: "Sample Reviewer 1",
        Heading: "Fast shipping",
        Body: "Parcel arrived a day early.",
        Rating: 5,
        Reply: "Thanks!",
      }),
      JSON.stringify({
        ReviewId: "tp-ext-2",
        Date: "2026-10-29",
        Author: "Sample Reviewer 2",
        Heading: "Okay overall",
        Body: "Support took a day to reply.",
        Rating: 3,
      }),
    ].join("\n");

    const parsed = parseTrustpilotImportPayload({ format: "auto", textContent: jsonl });
    expect(parsed.reviews.length).toBe(2);
    expect(parsed.reviews[0]).toMatchObject({
      externalReviewId: "tp-ext-1",
      authorName: "Sample Reviewer 1",
      title: "Fast shipping",
      body: "Parcel arrived a day early.",
      rating: 5,
      replyText: "Thanks!",
    });
  });

  it("executes the installed Python trustpilot-scraper library bridge for __NEXT_DATA__ and AWS WAF detection", async () => {
    const runtime = resolvePythonTrustpilotRuntime();
    if (!runtime.available) {
      return;
    }

    const sampleHtml = buildTrustpilotNextDataHtml({
      score: 4.8,
      totalReviews: 1,
      reviews: [
        {
          id: "py-bridge-1",
          author: "Ali Raza",
          rating: 5,
          title: "Great editorial team",
          text: "Delivered ahead of deadline.",
          publishedDate: "2026-12-15T10:00:00Z",
        },
      ],
    });

    const parsed = await parseTrustpilotHtmlWithPython(sampleHtml);
    expect(parsed).not.toBeNull();
    expect(parsed!.ok).toBe(true);
    expect(parsed!.library).toBe("trustpilot-scraper");
    expect(parsed!.trustScore).toBe("4.8");
    expect(parsed!.reviews?.length).toBe(1);
    expect(parsed!.reviews?.[0]?.ReviewId).toBe("py-bridge-1");
    expect(parsed!.reviews?.[0]?.Author).toBe("Ali Raza");

    const challengeHtml =
      '<html><head><title>Verifying Connection</title><script src="https://edge.awswaf.com/challenge.js"></script></head></html>';
    const blocked = await parseTrustpilotHtmlWithPython(challengeHtml);
    expect(blocked).not.toBeNull();
    expect(blocked!.ok).toBe(false);
    expect(blocked!.status).toBe("blocked");
  });
});
