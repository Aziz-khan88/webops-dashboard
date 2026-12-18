import { z } from "zod";

export class ValidationError extends Error {
  status: number;
  issues: Array<{ path: string; message: string }>;

  constructor(message: string, issues: Array<{ path: string; message: string }> = []) {
    super(message);
    this.name = "ValidationError";
    this.status = 400;
    this.issues = issues;
  }
}

export async function parseJsonBody<T extends z.ZodTypeAny>(
  req: Request,
  schema: T,
  options?: { allowEmpty?: boolean }
): Promise<z.infer<T>> {
  let raw: unknown = {};
  try {
    const text = await req.text();
    if (!text.trim()) {
      if (!options?.allowEmpty) {
        raw = {};
      }
    } else {
      raw = JSON.parse(text);
    }
  } catch {
    throw new ValidationError("Invalid JSON request body");
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => ({
      path: i.path.join(".") || "body",
      message: i.message,
    }));
    const firstMsg = issues[0]?.message || "Request validation failed";
    throw new ValidationError(firstMsg, issues);
  }

  return parsed.data;
}

export function parsePositiveIntId(rawId: string, label = "ID"): number {
  if (!/^\d+$/.test(rawId.trim())) {
    throw new ValidationError(`Invalid ${label}`);
  }
  const num = Number.parseInt(rawId, 10);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw new ValidationError(`Invalid ${label}`);
  }
  return num;
}

// Shared reusable API request schemas
export const loginBodySchema = z.object({
  email: z.string().trim().min(1, "Email and password are required").email("Valid email is required"),
  password: z.string().min(1, "Email and password are required"),
  rememberMe: z.boolean().optional().default(false),
});

export const signupBodySchema = z.object({
  name: z.string().trim().min(2, "Full name is required."),
  email: z.string().trim().email("Valid work email is required."),
  password: z.string().min(8, "Password must be at least 8 characters long."),
  jobTitle: z.string().trim().max(80).optional().default("Team Member"),
  inviteCode: z.string().trim().optional().default(""),
});

export const createClientBodySchema = z.object({
  name: z.string().trim().min(1, "Client/Brand name is required").max(120),
  recordType: z.enum(["client", "in_house"]).optional().default("client"),
  niche: z.string().trim().max(160).optional().default(""),
  audience: z.string().trim().max(240).optional().default(""),
  accessGroup: z.string().trim().max(64).optional(),
  isRestricted: z.boolean().optional().default(false),
  internalOwnerId: z.number().int().positive().optional(),
});

export const patchBrandBodySchema = z.object({
  trustpilotDomain: z.string().trim().max(255).optional(),
  trustpilotUrl: z.string().trim().max(512).optional(),
  trustpilotBusinessUnitId: z.string().trim().max(128).optional(),
  trustpilotEnabled: z.boolean().optional(),
  socialScrapeEnabled: z.boolean().optional(),
});

export const socialScrapeBodySchema = z.object({
  deepMode: z.enum(["http", "auto", "browser"]).optional().default("auto"),
  maxPagesPerSite: z.number().int().min(1).max(6).optional().default(4),
});

export const addSocialLinkBodySchema = z.object({
  url: z.string().trim().min(3, "Social profile URL is required").max(512),
  platform: z
    .enum([
      "facebook",
      "instagram",
      "linkedin",
      "twitter_x",
      "youtube",
      "tiktok",
      "pinterest",
      "threads",
      "trustpilot",
      "other",
    ])
    .optional(),
  handle: z.string().trim().max(120).optional(),
});

export const trustpilotCheckBodySchema = z.object({
  maxPages: z.number().int().min(1).max(10).optional().default(6),
  deepMode: z.enum(["http", "auto", "browser"]).optional().default("auto"),
});

export const runDailyBrandsBodySchema = z.object({
  mode: z.enum(["trustpilot", "social", "both"]).optional().default("both"),
  recordType: z.enum(["all", "in_house", "client"]).optional().default("all"),
});

export const wpWebhookBodySchema = z.object({
  domain: z.string().trim().min(3, "domain is required").max(255),
  wpUser: z.string().trim().max(120).optional(),
  action: z.enum(["wp_login", "post_updated", "plugin_updated"]).optional(),
  detail: z.string().trim().max(500).optional(),
});

export const trustpilotWebhookBodySchema = z.object({
  clientId: z.number().int().positive().optional(),
  domain: z.string().trim().max(255).optional(),
  trustScore: z.union([z.string(), z.number()]).optional(),
  totalReviews: z.number().int().min(0).optional(),
  reviews: z.array(z.record(z.string(), z.unknown())).optional(),
  html: z.string().max(2_000_000).optional(),
  csv: z.string().max(2_000_000).optional(),
});
