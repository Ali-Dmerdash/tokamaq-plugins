import { runner, v, type CallerActionContext, type Id } from "@tokamaq/sdk";
import { internal } from "./_generated/internal";
import { currentBranch } from "../local/changes";
import { repository } from "../local/git";

export type AttachedRepo = {
  readonly name: string;
  readonly path: string;
  readonly primary: boolean;
  readonly branch: string | null;
  readonly isGit: boolean;
};

export function resolveThreadRoots(ctx: CallerActionContext, threadId: Id<"threads">) {
  return ctx.runQuery(internal["repo-data"].ownList, { threadId });
}

export async function primaryRoot(ctx: CallerActionContext, threadId: Id<"threads">) {
  return (await resolveThreadRoots(ctx, threadId)).find((root) => root.primary)?.path;
}

export async function resolveThreadRepos(
  ctx: CallerActionContext,
  threadId: Id<"threads">,
): Promise<AttachedRepo[]> {
  const raw = await resolveThreadRoots(ctx, threadId);
  return Promise.all(
    raw.map(async (item) => {
      const repo = await repository(ctx, item.path).catch(() => null);
      if (!repo) return { ...item, branch: null, isGit: false };
      const branch = await currentBranch(ctx, repo).catch(() => null);
      return { ...item, branch, isGit: true };
    }),
  );
}

export const allForThread = runner.action({
  args: { threadId: v.id("threads") },
  handler: (ctx, { threadId }) => resolveThreadRepos(ctx, threadId),
});
