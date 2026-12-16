import { getDb, schema } from "@/server/db";
import { redactSecrets } from "@/server/security/redaction";

export type ActivityEventType = typeof schema.activityLogs.$inferInsert["eventType"];

export async function logActivity(input: {
  websiteId?: number | null;
  clientId?: number | null;
  actorUserId?: number | null;
  actorLabel: string;
  eventType: ActivityEventType;
  summary: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const db = getDb();
  await db.insert(schema.activityLogs).values({
    websiteId: input.websiteId ?? null,
    clientId: input.clientId ?? null,
    actorUserId: input.actorUserId ?? null,
    actorLabel: input.actorLabel,
    eventType: input.eventType,
    summary: input.summary,
    metadata: redactSecrets(input.metadata ?? {}),
  });
}
