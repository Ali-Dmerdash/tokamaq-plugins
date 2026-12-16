/// <reference types="node" />
import { isFailure, type CallerActionContext, type Id } from "@tokamaq/sdk";
import { mkdir, readdir, unlink } from "node:fs/promises";
import { isFullLocalPath, join, readWorktree, samePath } from "./paths";
import { api as ai } from "plugin:ai/server";
import { api as chat } from "plugin:chat/server";
import { api } from "../server/_generated/api";
import { applyUpdate, type Difference } from "./apply-update";
import { folderPath, git } from "./git";
import { directory, key, readPosition, readUpdate, recordPosition, recordUpdate, type SetAside, type Version } from "./journal";
import { recoverPending, turnVersionRef, versionRefs } from "./publish";
import { pauseCatchUp } from "./test-pause";
import { downloadPath } from "./transport";
import { checkedGit } from "./version-tree";

export const NOT_CAUGHT_UP = "Couldn't bring this folder to the newest code version.";
type Signal = CallerActionContext["signal"];
type Result = { version: number; from?: number; differs: Difference[]; setAside?: Omit<SetAside, "commit">; skipped?: { path: string; size: number }[] }
  | { skipped: "TurnRunning" };
const catchingUp = new Map<string, Promise<Result>>();

export function catchUp(ctx: CallerActionContext, threadId: Id<"threads">, folder?: string, turnSignal?: Signal) {
  const caller = key(ctx.auth.user.id, ctx.auth.device.id, threadId);
  const current = catchingUp.get(caller);
  const operation = (async () => {
    // A turn must make its own pass, even when the window's pass just failed or skipped.
    await current?.catch(() => {});
    return catchUpFolder(ctx, threadId, folder, turnSignal);
  })().finally(() => {
    if (catchingUp.get(caller) === operation) catchingUp.delete(caller);
  });
  catchingUp.set(caller, operation);
  return operation;
}

async function catchUpFolder(
  ctx: CallerActionContext, threadId: Id<"threads">, folder: string | undefined, turnSignal?: Signal,
): Promise<Result> {
  const signal = turnSignal ?? ctx.signal;
  const empty = { version: 0, differs: [] };
  const base = await ctx.runQuery(api.bases.get, { threadId });
  if (base?.kind !== "remote") return empty;
  const copy = await ctx.runQuery(api.copies.mine, { threadId });
  folder ??= copy?.path;
  if (!folder) {
    const resolved = await ctx.runAction(chat.resolveFolder, { threadId });
    if (isFailure(resolved)) throw new Error(NOT_CAUGHT_UP);
    folder = resolved ?? undefined;
  }
  if (folder) folder = folderPath(folder);
  if (!folder || !isFullLocalPath(folder)) return empty;
  if (!turnSignal && (await ctx.runQuery(ai.listTurns, { threadId })).some(({ sender, state }) =>
    sender.device === ctx.auth.device.id && (state === "running" || state === "waiting"),
  )) return { skipped: "TurnRunning" };

  if (turnSignal) await recoverPending(ctx, threadId, turnSignal).catch(() => {});
  else await recoverPending(ctx, threadId);
  const { root } = await readWorktree((args) => git(ctx, folder, args, signal));
  if (!root) throw new Error("Couldn't find the project repository.");
  const run = checkedGit(ctx, root, signal);
  const interrupted = await readUpdate(ctx, threadId);
  const differs = new Map<string, Difference>();
  let setAside: Omit<SetAside, "commit"> | undefined;
  const collect = (result: Awaited<ReturnType<typeof applyUpdate>>) => {
    for (const difference of result.differs) differs.set(difference.path, difference);
    if (result.setAside) {
      const { number, ref, paths } = result.setAside;
      setAside = { number, ref, paths };
    }
  };
  if (interrupted) {
    if (!samePath(interrupted.root, root) || interrupted.threadId !== threadId)
      throw new Error("The interrupted code update belongs to a different folder.");
    collect(await applyUpdate(ctx, { ...interrupted, root }, signal, true));
  }

  const position = await readPosition(ctx, threadId);
  const local = position && samePath(position.root, root) ? position : undefined;
  const version = local?.version ?? copy?.version ?? 0;
  const rows = await ctx.runQuery(api.versions.list, { threadId, after: version });
  const skipped = new Map<string, number>();
  if (interrupted) {
    const resumed = await ctx.runQuery(api.versions.list, { threadId, after: interrupted.from.version });
    for (const row of resumed) {
      if (row.number > version) break;
      for (const file of row.skipped) skipped.set(file.path, file.size);
    }
  }
  const finish = async (reached: number) => {
    // Also retry a mirror that was interrupted after the local journal closed.
    if (copy && reached > copy.version) await ctx.runMutation(api.copies.reached, { threadId, version: reached });
    return {
      version: reached, from: interrupted?.from.version ?? version, differs: [...differs.values()],
      ...(setAside && { setAside }),
      skipped: Array.from(skipped, ([path, size]) => ({ path, size })),
    };
  };
  const data = directory(ctx);
  if (!data && rows.length) throw new Error("This device has no folder for code downloads.");
  const prefix = key(threadId) + "-";
  const downloads = data && join(data, "downloads");
  if (downloads) {
    const names = await readdir(downloads).catch((cause: NodeJS.ErrnoException) => {
      if (cause.code === "ENOENT") return [];
      throw cause;
    });
    for (const name of names) if (name.startsWith(prefix)) await unlink(join(downloads, name));
  }
  const commit = local?.commit ?? (version === 0 ? base.commit
    : (await ctx.runQuery(api.versions.list, { threadId, after: version - 1 })).find((row) => row.number === version)?.commit);
  if (!commit) throw new Error("Couldn't find this folder's code version.");
  if (!rows.length) {
    if (!local) await recordPosition(ctx, { threadId, root, version, commit });
    return finish(version);
  }
  const from: Version = { version, commit };
  await mkdir(downloads!, { recursive: true, mode: 0o700 });
  let parent = version;
  for (const row of rows) {
    if (row.parent !== parent || row.number !== parent + 1) throw new Error("Code versions are missing.");
    parent = row.number;
    const bundle = downloadPath(ctx, threadId, row.number)!;
    const ref = turnVersionRef({ threadId, turnId: row.turnId });
    const target = versionRefs(threadId) + "/" + row.number;
    try {
      // Pause before dispatching the transfer. The SDK checks bytes and renames
      // the downloaded file in the code-sync action on this same Runner.
      await pauseCatchUp(ctx, root, "download", signal);
      if (signal.aborted) throw new Error("Code transfer cancelled.");
      const received = await ctx.runAction(api.packs.receive, { threadId, turnId: row.turnId });
      if (isFailure(received) || signal.aborted) throw new Error("Code transfer did not finish.");
      await run(["bundle", "verify", bundle]);
      const refs = new Map((await run(["bundle", "list-heads", bundle])).map((line) => {
        const [hash, name] = line.split(" ");
        return [name, hash];
      }));
      if (refs.get(ref) !== row.commit || (refs.has(ref + "-head") && refs.get(ref + "-head") !== row.head))
        throw new Error("The code bundle did not contain the expected commits.");
      await run(["fetch", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules",
        "--no-auto-maintenance", bundle, ref + ":" + target,
        ...(refs.has(ref + "-head") ? [ref + "-head:" + target + "-head"] : []),
      ]);
      if ((await run(["rev-parse", "--verify", target + "^{commit}"]))[0] !== row.commit)
        throw new Error("The code bundle did not contain the expected version.");
    } finally {
      await unlink(bundle).catch(() => {});
    }
    for (const file of row.skipped) skipped.set(file.path, file.size);
  }
  const { number, commit: newest, head, branch } = rows.at(-1)!;
  const update = {
    threadId, root, from, to: { version: number, commit: newest, head, branch }, startedAt: Date.now(),
  };
  await recordUpdate(ctx, update);
  collect(await applyUpdate(ctx, update, signal, false));
  return finish(number);
}
