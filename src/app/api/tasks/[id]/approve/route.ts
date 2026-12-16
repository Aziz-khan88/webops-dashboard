import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import { getDb, schema } from "@/server/db";
import { approveAndApplyWpAiTask } from "@/server/integrations/wordpress";
import { assertRole, assertWebsiteAccess, requireUser } from "@/server/security/auth";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "content_editor"]);

    const { id } = await context.params;
    const taskId = Number.parseInt(id, 10);
    const db = getDb();

    const taskRows = await db
      .select()
      .from(schema.aiTasks)
      .where(eq(schema.aiTasks.id, taskId))
      .limit(1);

    const task = taskRows[0];
    if (!task) {
      return NextResponse.json({ error: "Task not found" }, { status: 404 });
    }

    await assertWebsiteAccess(user, task.websiteId);

    const body = (await req.json().catch(() => ({}))) as {
      reviewedRevisionId?: string;
    };

    const result = await approveAndApplyWpAiTask({
      taskId,
      approverUserId: user.id,
      approverName: user.name,
      reviewedRevisionId: body.reviewedRevisionId,
    });

    return NextResponse.json(result, {
      status: result.status === "conflict_reapproval_required" ? 409 : 200,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
