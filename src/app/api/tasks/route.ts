import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { desc, eq, inArray } from "drizzle-orm";
import { apiErrorResponse } from "@/server/api/http";
import { logActivity } from "@/server/activity";
import { getDb, schema } from "@/server/db";
import { executeWpAiTask } from "@/server/integrations/wordpress";
import { enqueueJob } from "@/server/jobs/queue";
import { getAccessibleWebsites } from "@/server/queries/dashboard";
import { assertRole, assertWebsiteAccess, requireUser } from "@/server/security/auth";

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const sites = await getAccessibleWebsites(user);
    const siteIds = sites.map((s) => s.id);
    if (!siteIds.length) {
      return NextResponse.json({ tasks: [] });
    }

    const { searchParams } = new URL(req.url);
    const filterSiteId = searchParams.get("websiteId");
    const db = getDb();

    const [tasks, users] = await Promise.all([
      db
        .select()
        .from(schema.aiTasks)
        .where(inArray(schema.aiTasks.websiteId, siteIds))
        .orderBy(desc(schema.aiTasks.updatedAt)),
      db
        .select({
          id: schema.users.id,
          name: schema.users.name,
          initials: schema.users.initials,
          avatarColor: schema.users.avatarColor,
          role: schema.users.role,
        })
        .from(schema.users),
    ]);

    const siteMap = new Map(sites.map((s) => [s.id, s]));
    const userMap = new Map(users.map((u) => [u.id, u]));

    const filtered = tasks
      .filter((t) => (!filterSiteId ? true : t.websiteId === Number.parseInt(filterSiteId, 10)))
      .map((t) => ({
        ...t,
        website: siteMap.get(t.websiteId) ?? null,
        assignee: t.assigneeId ? userMap.get(t.assigneeId) ?? null : null,
        requester: t.requesterId ? userMap.get(t.requesterId) ?? null : null,
      }));

    return NextResponse.json({ tasks: filtered });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer", "content_editor"]);

    const body = (await req.json()) as {
      websiteId?: number;
      environmentId?: number | null;
      actionType?:
        | "wp_create_draft_post"
        | "wp_update_existing_post"
        | "shopify_page_draft"
        | "git_content_pr"
        | "ops_maintenance";
      title?: string;
      brief?: string;
      assigneeId?: number | null;
      lane?: "todo" | "in_progress" | "done";
      targetRemotePostId?: string;
      targetPostType?: "posts" | "pages";
      proposedTitle?: string;
      proposedContent?: string;
      idempotencyKey?: string;
      runImmediately?: boolean;
    };

    if (!body.websiteId || !body.actionType || !body.title?.trim() || !body.brief?.trim()) {
      return NextResponse.json(
        { error: "websiteId, actionType, title, and brief are required" },
        { status: 400 }
      );
    }

    const { website, client } = await assertWebsiteAccess(user, Number(body.websiteId));

    // Keep future Shopify & Git PR actions explicitly unavailable until connectors are implemented
    if (body.actionType === "shopify_page_draft" || body.actionType === "git_content_pr") {
      return NextResponse.json(
        {
          error: `Action '${body.actionType}' is unavailable in this release until its connector and review workflow are implemented.`,
        },
        { status: 400 }
      );
    }

    const isOpsTask = body.actionType === "ops_maintenance";
    if (!isOpsTask) {
      if (website.platform !== "wordpress") {
        return NextResponse.json(
          { error: "WordPress AI tasks require a WordPress site; choose General DevOps / Maintenance for other sites." },
          { status: 400 }
        );
      }

      if (website.wpConnectorStatus === "disconnected" || !website.wpApiBaseUrl) {
        return NextResponse.json(
          {
            error:
              "WordPress API connector is disconnected on this website. Use General DevOps / Maintenance or configure WP API first.",
          },
          { status: 400 }
        );
      }

      if (body.actionType === "wp_update_existing_post" && !body.targetRemotePostId?.trim()) {
        return NextResponse.json(
          { error: "Select a target WordPress post or page ID to update." },
          { status: 400 }
        );
      }
    }

    const idempotencyKey =
      body.idempotencyKey?.trim() || `task-${website.id}-${crypto.randomBytes(8).toString("hex")}`;

    const db = getDb();
    const existing = await db
      .select()
      .from(schema.aiTasks)
      .where(eq(schema.aiTasks.idempotencyKey, idempotencyKey))
      .limit(1);

    if (existing[0]) {
      return NextResponse.json({ task: existing[0], deduplicated: true });
    }

    const initialLane =
      body.lane === "in_progress" || body.lane === "done" ? body.lane : "todo";
    const initialStatus = isOpsTask
      ? initialLane === "done"
        ? "completed"
        : initialLane === "in_progress"
        ? "running"
        : "queued"
      : "queued";

    const inserted = await db
      .insert(schema.aiTasks)
      .values({
        websiteId: website.id,
        environmentId: body.environmentId ?? null,
        platformTarget: isOpsTask ? "ops" : "wordpress",
        actionType: body.actionType,
        title: body.title.trim(),
        brief: body.brief.trim(),
        requesterId: user.id,
        assigneeId: body.assigneeId ?? user.id,
        lane: initialLane,
        workflowStatus: initialStatus,
        idempotencyKey,
        targetRemotePostId: isOpsTask ? "" : body.targetRemotePostId?.trim() || "",
        targetPostType: body.targetPostType === "pages" ? "pages" : "posts",
        proposedTitle: body.proposedTitle?.trim() || "",
        proposedContent: body.proposedContent?.trim() || "",
      })
      .returning();

    const task = inserted[0];

    await logActivity({
      websiteId: website.id,
      clientId: client.id,
      actorUserId: user.id,
      actorLabel: user.name,
      eventType: "ai_task",
      summary: `Assigned ${isOpsTask ? "DevOps task" : "AI task"} "${task.title}" on ${website.canonicalDomain}`,
      metadata: { taskId: task.id, actionType: task.actionType },
    });

    if (isOpsTask) {
      return NextResponse.json({ task }, { status: 201 });
    }

    if (body.runImmediately !== false) {
      const executed = await executeWpAiTask(task.id);
      return NextResponse.json({ task: executed }, { status: 201 });
    }

    await enqueueJob({
      jobType: "wp_ai_task_execute",
      payload: { taskId: task.id },
      dedupeKey: `wp-task-exec-${task.id}`,
    });

    return NextResponse.json({ task }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const user = await requireUser();
    assertRole(user, ["admin", "developer", "content_editor"]);

    const body = (await req.json()) as {
      taskId?: number;
      lane?: "todo" | "in_progress" | "done";
      assigneeId?: number | null;
    };

    const taskId = Number(body.taskId);
    if (!taskId || !body.lane) {
      return NextResponse.json({ error: "taskId and lane are required" }, { status: 400 });
    }

    const db = getDb();
    const taskRows = await db
      .select()
      .from(schema.aiTasks)
      .where(eq(schema.aiTasks.id, taskId))
      .limit(1);

    const existing = taskRows[0];
    if (!existing) {
      return NextResponse.json({ error: "Task not found" }, { status: 404 });
    }

    const { website, client } = await assertWebsiteAccess(user, existing.websiteId);

    const nextWorkflowStatus =
      body.lane === "done"
        ? "completed"
        : body.lane === "in_progress"
        ? "running"
        : existing.actionType === "ops_maintenance"
        ? "queued"
        : existing.workflowStatus;

    const now = new Date();
    const updated = await db
      .update(schema.aiTasks)
      .set({
        lane: body.lane,
        workflowStatus: nextWorkflowStatus,
        ...(body.assigneeId !== undefined ? { assigneeId: body.assigneeId } : {}),
        updatedAt: now,
      })
      .where(eq(schema.aiTasks.id, taskId))
      .returning();

    if (body.lane === "done" && existing.actionType === "ops_maintenance") {
      await db
        .update(schema.websites)
        .set({
          lastWorkUpdateAt: now,
          lastWorkSummary: existing.title,
          updatedAt: now,
        })
        .where(eq(schema.websites.id, website.id));
    }

    await logActivity({
      websiteId: website.id,
      clientId: client.id,
      actorUserId: user.id,
      actorLabel: user.name,
      eventType: body.lane === "done" ? "work_update" : "ai_task",
      summary: `Moved task "${existing.title}" to ${body.lane.replace("_", " ")} on ${website.canonicalDomain}`,
      metadata: { taskId, lane: body.lane },
    });

    return NextResponse.json({ task: updated[0] });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
