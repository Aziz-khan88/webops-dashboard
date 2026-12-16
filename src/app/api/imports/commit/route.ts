import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/server/api/http";
import {
  commitSpreadsheetImport,
  type ConflictStrategy,
  type PreviewRowResult,
} from "@/server/imports/spreadsheet";
import { assertRole, requireUser } from "@/server/security/auth";

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer"]);

    const body = (await req.json()) as {
      fileName?: string;
      accessGroup?: string;
      previewRows?: PreviewRowResult[];
      skippedSecretColumns?: string[];
      defaultConflictStrategy?: ConflictStrategy;
      rowOverrides?: Record<number, ConflictStrategy>;
    };

    if (!body.previewRows || !Array.isArray(body.previewRows)) {
      return NextResponse.json({ error: "previewRows array is required" }, { status: 400 });
    }

    if (user.role !== "admin" && body.accessGroup && !user.accessGroups.includes(body.accessGroup)) {
      return NextResponse.json({ error: "Forbidden access group" }, { status: 403 });
    }

    const result = await commitSpreadsheetImport({
      fileName: body.fileName || "import.csv",
      uploadedById: user.id,
      uploadedByName: user.name,
      accessGroup: body.accessGroup || user.accessGroups[0] || "core_engineering",
      allowedAccessGroups: user.role === "admin" ? null : user.accessGroups,
      previewRows: body.previewRows,
      skippedSecretColumns: body.skippedSecretColumns ?? [],
      defaultConflictStrategy: body.defaultConflictStrategy ?? "skip",
      rowOverrides: body.rowOverrides,
    });

    return NextResponse.json(result);
  } catch (err) {
    return apiErrorResponse(err);
  }
}
