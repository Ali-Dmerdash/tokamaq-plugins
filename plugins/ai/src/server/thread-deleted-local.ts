import { runner, provide, v } from "@tokamaq/sdk";
import { removeAgentLaunchHomes } from "@tokamaq/sdk/agent-launch";
import { threadDeletedLocal } from "plugin:chat/contracts";
import { internal } from "./_generated/internal";

export const cleanupLocalThread = provide(threadDeletedLocal, {
  after: runner.action({
    args: { threadId: v.id("threads"), folder: v.optional(v.string()), folderOrigin: v.optional(v.string()) },
    handler: async (ctx, { threadId }) => {
      await ctx.runMutation(internal.output.forgetSession, { threadId });
      await removeAgentLaunchHomes(threadId);
    },
  }),
});
