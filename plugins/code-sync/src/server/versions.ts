import { action, fail, v, type Id } from "@tokamaq/sdk";
import { api as chat } from "plugin:chat/server";
import { catchUp as catchUpLocal, NOT_CAUGHT_UP } from "../local/catch-up";
import { readPosition } from "../local/journal";
import { publishNotice, recoverPending } from "../local/publish";
import { PACK_FIELD, packPath } from "../pack";
import { api } from "./_generated/api";
import { findBase, findCopy, isSender, mutation, query } from "./_functions";
import { versionInput } from "./schema";

const commitId = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const thread = { threadId: v.id("threads") };

export const dropPack = mutation({
  args: { ...thread, turnId: v.string(), fileId: v.optional(v.string()) },
  handler: async (ctx, { threadId, turnId, fileId }) => {
    if (await ctx.runQuery(chat.getThread, { threadId }) && !await isSender(ctx, { threadId, turnId }))
      return fail("InvalidTurn", { message: "Only the device that sent this turn can remove its unpublished code." });
    const file = await ctx.storage.byPath(packPath({ threadId, turnId }));
    if (file && (fileId === undefined || file.id === fileId) &&
      !await ctx.db.query("versions").withIndex("by_file", (q) => q.eq("fileId", file.id)).first())
      await ctx.storage.delete(file.id);
    return null;
  },
});

export const publish = mutation({
  args: versionInput,
  handler: async (ctx, { threadId, ...input }) => {
    if (!await ctx.runQuery(chat.getThread, { threadId }))
      return fail("NoThread", { message: "This thread is no longer available." });
    const previous = await ctx.db.query("versions")
      .withIndex("by_turn", (q) => q.eq("turnId", input.turnId)).first();
    if (previous) {
      if (previous.threadId !== threadId)
        return fail("InvalidTurn", { message: "This turn belongs to another thread." });
      return previous;
    }
    // Only the device that sent the turn may publish its code.
    if (!await isSender(ctx, { threadId, turnId: input.turnId }))
      return fail("InvalidTurn", { message: "Only the device that sent this turn can share its code." });
    const current = await ctx.db.query("heads").withIndex("by_thread", (q) => q.eq("threadId", threadId)).first();
    const newest = current?.number ?? 0;
    if (input.parent !== newest)
      return fail("NotNewest", { newest, message: "A newer code version was shared. Your edits are still on this device." });
    if ((await findBase(ctx.db, threadId))?.state.kind !== "remote")
      return fail("NoBase", { message: "This thread has no Git remote recorded." });
    if (![input.commit, input.snapshot, input.head ?? input.commit].every((id) => commitId.test(id)))
      return fail("InvalidCommit", { message: "A code version must name Git commits by their full IDs." });

    const file = await ctx.storage.get(input.fileId);
    if (!file || file.field !== PACK_FIELD || file.path !== packPath({ threadId, turnId: input.turnId }))
      return fail("InvalidPack", { message: "The code bundle is missing or does not belong to this turn." });

    const number = newest + 1;
    const caller = { threadId, userId: ctx.auth.user.id, deviceId: ctx.auth.device.id };
    const createdAt = Date.now();
    const id = await ctx.db.insert("versions", { ...input, ...caller, number, createdAt, sha256: file.sha256, size: file.size });
    if (current) await ctx.db.patch(current._id, { number });
    else await ctx.db.insert("heads", { threadId, number });
    const copy = await findCopy(ctx.db, caller);
    if (copy) await ctx.db.patch(copy._id, { version: number, updatedAt: createdAt });
    return (await ctx.db.get(id))!;
  },
});

export const heads = query({
  args: {},
  handler: async (ctx) => {
    const visible = [];
    for (const { threadId, number } of await ctx.db.query("heads").collect())
      if (await ctx.runQuery(chat.getThread, { threadId: threadId as Id<"threads"> })) visible.push({ threadId, number });
    return visible;
  },
});

export const catchUp = action({
  on: "caller",
  args: thread,
  handler: async (ctx, { threadId }) => {
    try {
      return await catchUpLocal(ctx, threadId);
    } catch {
      throw new Error(NOT_CAUGHT_UP);
    }
  },
});

/**
 * The version this device's folder for the thread is at, for the window's
 * version line: the local position when there is one, else the copy row's
 * mirror, else the base (0) for the creator's own folder. Null when this
 * device has no folder for a thread with a Git remote. A window without a
 * Runner gets `noMachine`, which is how it learns that a copy needs the app.
 */
export const position = action({
  on: "caller",
  args: thread,
  handler: async (ctx, { threadId }) => {
    if ((await ctx.runQuery(api.bases.get, { threadId }))?.kind !== "remote") return null;
    const local = await readPosition(ctx, threadId);
    const copy = await ctx.runQuery(api.copies.mine, { threadId });
    if (copy) return { version: local?.version ?? copy.version };
    const folder = await ctx.runQuery(chat.callerFolder, { threadId });
    return folder ? { version: local?.version ?? 0 } : null;
  },
});

export const newest = query({
  args: thread,
  handler: async (ctx, { threadId }) => {
    if (!await ctx.runQuery(chat.getThread, { threadId })) return null;
    return ctx.db.query("versions").withIndex("by_thread", (q) => q.eq("threadId", threadId)).order("desc").first();
  },
});

export const list = query({
  args: { ...thread, after: v.optional(v.number()) },
  handler: async (ctx, { threadId, after }) => {
    if (!await ctx.runQuery(chat.getThread, { threadId })) return [];
    return ctx.db.query("versions")
      .withIndex("by_thread", (q) => q.eq("threadId", threadId).gt("number", after ?? 0)).collect();
  },
});

export const forTurn = query({
  args: { ...thread, turnId: v.string() },
  handler: async (ctx, { threadId, turnId }) => {
    if (!await ctx.runQuery(chat.getThread, { threadId })) return null;
    const row = await ctx.db.query("versions").withIndex("by_turn", (q) => q.eq("turnId", turnId)).first();
    return row?.threadId === threadId ? row : null;
  },
});

export const recover = action({
  on: "caller",
  args: thread,
  handler: async (ctx, { threadId }) => {
    if (!await ctx.runQuery(chat.getThread, { threadId })) return null;
    try {
      await recoverPending(ctx, threadId);
      return null;
    } catch (cause) {
      throw publishNotice(cause);
    }
  },
});
