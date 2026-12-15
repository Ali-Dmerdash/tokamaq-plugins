import { runner, v } from "@tokamaq/sdk";
import { api as chat } from "plugin:chat/server";
import { ensureAfter } from "../local/snapshots";

export const after = runner.action({
  args: { threadId: v.id("threads"), turnId: v.string(), folder: v.string() },
  handler: async (ctx, turn) => {
    if (!await ctx.runQuery(chat.getThread, { threadId: turn.threadId })) return null;
    return ensureAfter(ctx, { ...turn, signal: ctx.signal });
  },
});
