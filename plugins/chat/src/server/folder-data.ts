import { createRunner, v, type AuthContext, type DatabaseReader, type Id, type ModelForPlacement } from "@tokamaq/sdk";
import schema from "./schema";

type Local = ModelForPlacement<typeof schema, "runner">;
const { internalMutation, internalQuery, query } = createRunner(schema);
const thread = { threadId: v.id("threads") };

function binding(db: DatabaseReader<Local>, auth: AuthContext, threadId: Id<"threads">) {
  return db.query("checkouts").withIndex("by_caller_thread", (q) =>
    q.eq("userId", auth.user.id).eq("deviceId", auth.device.id).eq("threadId", threadId)).first();
}

export const get = internalQuery({
  args: thread,
  handler: ({ db, auth }, { threadId }) => binding(db, auth, threadId),
});

/** Join these with visible workspace threads in the window, never in the workspace database. */
export const list = query({
  handler: async ({ db, auth }) =>
    (await db.query("checkouts").withIndex("by_caller_thread", (q) =>
      q.eq("userId", auth.user.id).eq("deviceId", auth.device.id)).collect())
      .map(({ threadId, path, kind, origin }) => ({ threadId, path, kind, ...(origin && { origin }) })),
});

export const bind = internalMutation({
  args: {
    ...thread,
    kind: v.union(v.literal("chosen"), v.literal("own")),
    path: v.string(),
    origin: v.optional(v.string()),
  },
  async handler({ db, auth }, input) {
    const current = await binding(db, auth, input.threadId);
    if (current && current.path === input.path && current.kind === input.kind && current.origin === input.origin) return;
    if (current && (!current.origin || current.origin !== input.origin))
      throw new Error("This thread already has a different folder on this device.");
    const fields = { ...input, userId: auth.user.id, deviceId: auth.device.id, updatedAt: Date.now() };
    if (current) await db.replace(current._id, fields);
    else await db.insert("checkouts", fields);
  },
});

export const forget = internalMutation({
  args: thread,
  async handler({ db, auth }, { threadId }) {
    const row = await binding(db, auth, threadId);
    if (row) await db.delete(row._id);
  },
});
