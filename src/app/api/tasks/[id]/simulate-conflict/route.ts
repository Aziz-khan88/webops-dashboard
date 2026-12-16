import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import { getDb, schema } from "@/server/db";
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

    const task = taskRows[0];
    if (!task || !task.targetRemotePostId) {
      return NextResponse.json(
        { error: "Task does not target an existing sandbox post" },
        { status: 400 }
      );
    }

    await assertWebsiteAccess(user, task.websiteId);

    const postId = Number.parseInt(task.targetRemotePostId, 10);
    const postRows = await db
      .select()
      .from(schema.sandboxWpPosts)
      .where(eq(schema.sandboxWpPosts.id, postId))
      .limit(1);

    const post = postRows[0];
    if (!post) {
      return NextResponse.json({ error: "Sandbox WordPress post not found" }, { status: 404 });
    }

    const bumpedRev = `rev-live-${Date.now()}`;
    await db
      .update(schema.sandboxWpPosts)
      .set({
        content: `${post.content}\n\n[Live editor note at ${new Date().toISOString().slice(11, 19)} UTC]`,
        revisionId: bumpedRev,
        updatedAt: new Date(),
      })
      .where(eq(schema.sandboxWpPosts.id, post.id));

    return NextResponse.json({
      simulated: true,
      postId: post.id,
      newLiveRevisionId: bumpedRev,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
