import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/server/api/http";
import { getOverviewPayload } from "@/server/queries/dashboard";
import { requireUser } from "@/server/security/auth";

export async function GET() {
  try {
    const user = await requireUser();
    const payload = await getOverviewPayload(user);
    return NextResponse.json(payload);
  } catch (err) {
    return apiErrorResponse(err);
  }
}
