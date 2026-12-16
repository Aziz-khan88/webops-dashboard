import { NextResponse } from "next/server";
import { executeDirectSandboxWpRequest } from "@/server/integrations/wordpress";

async function handle(
  req: Request,
  context: { params: Promise<{ siteSlug: string; path: string[] }> }
) {
  const { siteSlug, path } = await context.params;
  const relPath = path.join("/");
  let body: Record<string, unknown> | undefined;
  if (req.method !== "GET" && req.method !== "HEAD") {
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }
  }
  const result = await executeDirectSandboxWpRequest(siteSlug, relPath, {
    method: req.method,
    body,
  });

  if (result.status === 200 && Array.isArray((result.data as { items?: unknown[] }).items)) {
    return NextResponse.json((result.data as { items: unknown[] }).items, { status: 200 });
  }
  return NextResponse.json(result.data, { status: result.status });
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const PUT = handle;
