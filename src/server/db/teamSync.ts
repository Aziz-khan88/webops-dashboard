import { eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import { hashPassword } from "@/server/security/auth";

const LEGACY_NAMES = new Set([
  "ahsan malik",
  "omer crystal lite",
  "hamza khan",
  "aziz",
  "umair khan",
  "farhan ahmed",
  "saif crystal lite",
  "operations viewer",
  "zainab tariq",
  "omar farooq",
  "sara khan",
]);

const CORE_EMAILS = new Set([
  "ahsan@opspulse.internal",
  "abdullah@opspulse.internal",
  "alisher@opspulse.internal",
  "wajahat@opspulse.internal",
  "ali@opspulse.internal",
]);

/**
 * Idempotently ensures the live database contains only the core team roster
 * (Ahsan Sahal, Abdullah, Ali Sher, Wajahat) plus any custom-registered users,
 * safely reassigning foreign keys before removing legacy/demo team rows.
 */
export async function syncCoreTeamMembers(): Promise<void> {
  const db = getDb();
  const existing = await db.select().from(schema.users);

  // 1. Ensure Ahsan Sahal (Admin & Head of Development)
  let ahsan =
    existing.find((u) => u.email.toLowerCase() === "ahsan@opspulse.internal") ??
    existing.find((u) => u.role === "admin" && u.email.toLowerCase() !== "ali@opspulse.internal");

  if (!ahsan) {
    const inserted = await db
      .insert(schema.users)
      .values({
        email: "ahsan@opspulse.internal",
        name: "Ahsan Sahal",
        initials: "AS",
        avatarColor: "violet",
        passwordHash: hashPassword("Ahsan@Ops2026!"),
        jobTitle: "Head of Development",
        role: "admin",
        accessGroups: ["core_engineering", "commerce", "restricted_ventures"],
      })
      .returning();
    ahsan = inserted[0];
  } else {
    const isLegacyName = ahsan.name.trim().toLowerCase() === "ahsan malik";
    const needsProfileUpdate =
      ahsan.name !== "Ahsan Sahal" ||
      ahsan.initials !== "AS" ||
      ahsan.jobTitle !== "Head of Development" ||
      ahsan.role !== "admin" ||
      ahsan.email !== "ahsan@opspulse.internal";

    if (needsProfileUpdate) {
      const updated = await db
        .update(schema.users)
        .set({
          email: "ahsan@opspulse.internal",
          name: "Ahsan Sahal",
          initials: "AS",
          avatarColor: "violet",
          jobTitle: "Head of Development",
          role: "admin",
          accessGroups: ["core_engineering", "commerce", "restricted_ventures"],
          ...(isLegacyName ? { passwordHash: hashPassword("Ahsan@Ops2026!") } : {}),
        })
        .where(eq(schema.users.id, ahsan.id))
        .returning();
      ahsan = updated[0] ?? ahsan;
    }
  }

  // 2. Ensure Abdullah, Ali Sher, and Wajahat exist with exact designations
  const roster = [
    {
      email: "abdullah@opspulse.internal",
      name: "Abdullah",
      initials: "AB",
      avatarColor: "blue",
      password: "Abdullah@Ops2026!",
      jobTitle: "Production Manager",
      role: "developer" as const,
      accessGroups: ["core_engineering", "commerce", "restricted_ventures"],
    },
    {
      email: "alisher@opspulse.internal",
      name: "Ali Sher",
      initials: "AL",
      avatarColor: "emerald",
      password: "AliSher@Ops2026!",
      jobTitle: "Team Member",
      role: "developer" as const,
      accessGroups: ["core_engineering", "commerce"],
    },
    {
      email: "wajahat@opspulse.internal",
      name: "Wajahat",
      initials: "WJ",
      avatarColor: "amber",
      password: "Wajahat@Ops2026!",
      jobTitle: "Team Member",
      role: "developer" as const,
      accessGroups: ["core_engineering", "commerce"],
    },
    {
      email: "ali@opspulse.internal",
      name: "Ali",
      initials: "AL",
      avatarColor: "indigo",
      password: "Ali@Ops2026!",
      jobTitle: "WebOps Engineer",
      role: "admin" as const,
      accessGroups: ["core_engineering", "commerce", "restricted_ventures"],
    },
  ];

  const memberIdsByEmail = new Map<string, number>();
  memberIdsByEmail.set("ahsan@opspulse.internal", ahsan.id);

  for (const member of roster) {
    const found = existing.find((u) => u.email.toLowerCase() === member.email);
    if (!found) {
      const inserted = await db
        .insert(schema.users)
        .values({
          email: member.email,
          name: member.name,
          initials: member.initials,
          avatarColor: member.avatarColor,
          passwordHash: hashPassword(member.password),
          jobTitle: member.jobTitle,
          role: member.role,
          accessGroups: member.accessGroups,
        })
        .returning();
      if (inserted[0]) memberIdsByEmail.set(member.email, inserted[0].id);
    } else {
      memberIdsByEmail.set(member.email, found.id);
      if (
        found.name !== member.name ||
        found.initials !== member.initials ||
        found.jobTitle !== member.jobTitle ||
        found.role !== member.role
      ) {
        await db
          .update(schema.users)
          .set({
            name: member.name,
            initials: member.initials,
            avatarColor: member.avatarColor,
            jobTitle: member.jobTitle,
            role: member.role,
            accessGroups: member.accessGroups,
          })
          .where(eq(schema.users.id, found.id));
      }
    }
  }

  // 3. Reassign & remove all legacy/imported staff names
  const legacyIds = existing
    .filter((u) => {
      const emailLow = u.email.toLowerCase();
      if (u.id === ahsan.id || CORE_EMAILS.has(emailLow)) return false;
      const nameLow = u.name.trim().toLowerCase();
      return (
        LEGACY_NAMES.has(nameLow) ||
        emailLow.endsWith("@crystallite.local") ||
        emailLow.endsWith("@opspulse.internal")
      );
    })
    .map((u) => u.id);

  if (legacyIds.length === 0) return;

  const abdullahId = memberIdsByEmail.get("abdullah@opspulse.internal") ?? ahsan.id;

  await Promise.all([
    db
      .update(schema.clients)
      .set({ internalOwnerId: ahsan.id })
      .where(inArray(schema.clients.internalOwnerId, legacyIds)),
    db
      .update(schema.hostingAccounts)
      .set({ renewalOwnerId: ahsan.id })
      .where(inArray(schema.hostingAccounts.renewalOwnerId, legacyIds)),
    db
      .update(schema.websites)
      .set({ internalOwnerId: abdullahId })
      .where(inArray(schema.websites.internalOwnerId, legacyIds)),
    db
      .update(schema.websites)
      .set({ renewalOwnerId: ahsan.id })
      .where(inArray(schema.websites.renewalOwnerId, legacyIds)),
    db
      .update(schema.aiTasks)
      .set({ requesterId: ahsan.id })
      .where(inArray(schema.aiTasks.requesterId, legacyIds)),
    db
      .update(schema.aiTasks)
      .set({ assigneeId: abdullahId })
      .where(inArray(schema.aiTasks.assigneeId, legacyIds)),
    db
      .update(schema.aiTasks)
      .set({ approvedById: ahsan.id })
      .where(inArray(schema.aiTasks.approvedById, legacyIds)),
    db
      .update(schema.importBatches)
      .set({ uploadedById: ahsan.id })
      .where(inArray(schema.importBatches.uploadedById, legacyIds)),
    db
      .update(schema.activityLogs)
      .set({ actorUserId: ahsan.id })
      .where(inArray(schema.activityLogs.actorUserId, legacyIds)),
  ]);

  await db.delete(schema.sessions).where(inArray(schema.sessions.userId, legacyIds));
  await db.delete(schema.users).where(inArray(schema.users.id, legacyIds));
}
