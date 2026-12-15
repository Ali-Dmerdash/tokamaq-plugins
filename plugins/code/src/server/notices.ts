import { runner, v } from "@tokamaq/sdk";
import { primaryRoot } from "./repos";
import { repository, snapshotNotice } from "../local/git";

/** The names and warning are read from Git by a caller action on the Runner. */
export const forTurn = runner.action({
  args: { threadId: v.id("threads"), turnId: v.string() },
  handler: async (ctx, { threadId, turnId }) => {
    const folder = await primaryRoot(ctx, threadId);
    if (!folder) return null;
    const repo = await repository(ctx, folder);
    return repo ? snapshotNotice(ctx, { ...repo, threadId, turnId }) : null;
  },
});
