import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import { getDb, schema } from "@/server/db";
import { executeWpAiTask } from "@/server/integrations/wordpress";
import { assertRole, assertWebsiteAccess, requireUser } from "@/server/security/auth";

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer", "content_editor"]);

    const { id } = await context.params;
    const taskId = Number.parseInt(id, 10);
    const db = getDb();

    const taskRows = await db
      .select()
      .from(schema.aiTasks)
      .where(eq(schema.aiTasks.id, taskId))
      .limit(1);

    if (!taskRows[0]) {
      return NextResponse.json({ error: "Task not found" }, { status: 404 });
    }
    await assertWebsiteAccess(user, taskRows[0].websiteId);

    const updated = await executeWpAiTask(taskId);
    return NextResponse.json({ task: updated });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
