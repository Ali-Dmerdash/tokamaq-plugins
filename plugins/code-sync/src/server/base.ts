/// <reference types="node" />
import { action, fail, isFailure, v } from "@tokamaq/sdk";
import { isFullLocalPath } from "../local/paths";
import { api as chat } from "plugin:chat/server";
import { recordBase } from "../local/base";
import { api } from "./_generated/api";

/** Only the Runner can resolve the creator's private checkout. */
export const record = action({
  on: "caller",
  args: { threadId: v.id("threads") },
  handler: async (ctx, { threadId }) => {
    const creator = await ctx.runQuery(chat.threadCreator, { threadId });
    if (creator?.id !== ctx.auth.user.id)
      return fail("NotCreator", { message: "Only the person who started the thread can record its base." });
    const base = await ctx.runQuery(api.bases.get, { threadId });
    if (base?.kind === "remote") return base;
    const folder = await ctx.runAction(chat.resolveFolder, { threadId });
    if (isFailure(folder)) return folder;
    if (!folder || !isFullLocalPath(folder))
      return fail("NotAFolder", { message: "This thread has no project folder on this device." });
    return recordBase(ctx, threadId, folder);
  },
});
