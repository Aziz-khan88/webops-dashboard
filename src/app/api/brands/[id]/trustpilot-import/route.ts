import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import { getDb, schema } from "@/server/db";
import { assertClientAccess, assertRole, requireUser } from "@/server/security/auth";
import { importTrustpilotSnapshotForBrand } from "@/server/brands/trustpilot";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer"]);
    const { id } = await context.params;
    const clientId = Number.parseInt(id, 10);
    if (Number.isNaN(clientId)) {
      return NextResponse.json({ error: "Invalid brand ID" }, { status: 400 });
    }

    const db = getDb();
    const [client] = await db
      .select()
      .from(schema.clients)
      .where(eq(schema.clients.id, clientId))
      .limit(1);

    if (!client) {
      return NextResponse.json({ error: "Brand not found" }, { status: 404 });
    }
    assertClientAccess(user, client);

    const contentType = req.headers.get("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      const rawFormat = String(form.get("format") || "auto") as "auto" | "json" | "csv" | "html";
      const rawScore = form.get("trustScore");
      const rawTotal = form.get("totalReviews");

      if (!file || !(file instanceof File)) {
        return NextResponse.json({ error: "Please upload a CSV, XLSX, JSON, or HTML file." }, { status: 400 });
      }

      const buf = Buffer.from(await file.arrayBuffer());
      const fileNameLow = file.name.toLowerCase();
      const inferredFormat: "auto" | "json" | "csv" | "html" =
        rawFormat !== "auto"
          ? rawFormat
          : fileNameLow.endsWith(".html") || fileNameLow.endsWith(".htm")
          ? "html"
          : fileNameLow.endsWith(".json")
          ? "json"
          : "csv";

      const result = await importTrustpilotSnapshotForBrand(clientId, {
        format: inferredFormat,
        fileBuffer: inferredFormat === "csv" ? buf : undefined,
        textContent: inferredFormat !== "csv" ? buf.toString("utf8") : undefined,
        trustScore: rawScore ? String(rawScore) : undefined,
        totalReviews: rawTotal ? Number(rawTotal) : undefined,
        source: "manual_import",
        actorLabel: `${user.name} (File Import: ${file.name})`,
      });

      return NextResponse.json({ result });
    }

    const body = (await req.json()) as {
      format?: "auto" | "json" | "csv" | "html";
      textContent?: string;
      reviews?: Array<Record<string, unknown>>;
      trustScore?: string | number;
      totalReviews?: number;
    };

    const result = await importTrustpilotSnapshotForBrand(clientId, {
      format: body.format ?? "auto",
      textContent: body.textContent,
      reviewsJson: body.reviews,
      trustScore: body.trustScore,
      totalReviews: body.totalReviews,
      source: "manual_import",
      actorLabel: `${user.name} (Snapshot Import)`,
    });

    return NextResponse.json({ result });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
