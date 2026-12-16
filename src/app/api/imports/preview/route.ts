import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/server/api/http";
import {
  parseSpreadsheetBuffer,
  previewSpreadsheetImport,
  type ColumnMapping,
} from "@/server/imports/spreadsheet";
import { assertRole, requireUser } from "@/server/security/auth";

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer"]);

    const contentType = req.headers.get("content-type") || "";
    let fileName = "import.csv";
    let buffer: Buffer;
    let customMapping: ColumnMapping | undefined;

    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json({ error: "Spreadsheet file (.csv or .xlsx) is required" }, { status: 400 });
      }
      fileName = file.name || fileName;
      buffer = Buffer.from(await file.arrayBuffer());
      const rawMap = formData.get("mapping");
      if (typeof rawMap === "string" && rawMap.trim()) {
        customMapping = JSON.parse(rawMap) as ColumnMapping;
      }
    } else {
      const body = (await req.json()) as {
        fileName?: string;
        csvText?: string;
        base64?: string;
        mapping?: ColumnMapping;
      };
      fileName = body.fileName || fileName;
      if (body.base64) {
        buffer = Buffer.from(body.base64, "base64");
      } else if (typeof body.csvText === "string") {
        buffer = Buffer.from(body.csvText, "utf8");
      } else {
        return NextResponse.json({ error: "Provide file, csvText, or base64" }, { status: 400 });
      }
      customMapping = body.mapping;
    }

    const parsed = parseSpreadsheetBuffer(buffer, fileName);
    const activeMapping = customMapping ?? parsed.suggestedMapping;
    const preview = await previewSpreadsheetImport(parsed, activeMapping);

    return NextResponse.json({
      fileName,
      keptHeaders: parsed.keptHeaders,
      skippedSecretColumns: parsed.skippedSecretColumns,
      suggestedMapping: activeMapping,
      rawRows: parsed.rows,
      previewRows: preview.rows,
      missingVaultCount: preview.missingVaultCount,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
