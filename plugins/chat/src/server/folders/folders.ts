/// <reference types="node" />
import { runner, fail, pluginOnly, v, type AuthContext, type CallerActionContext, type Id } from "@tokamaq/sdk";
import { mkdir, realpath, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import pathModule, { isAbsolute, join } from "node:path";
import { isFullLocalPath, joinLocalPath, nativePath } from "./local-path";
import { localCheckout, memberFolders } from "../../contracts";
import { api } from "../_generated/api";
import { plugin } from "../_generated/plugin";
import { internal } from "../_generated/internal";
import { query } from "../_functions";
import { ownsFolder } from "./folder";

async function suppliedFolder(threadId: Id<"threads">, auth: AuthContext): Promise<string | null> {
  const request = { threadId, userId: auth.user.id, deviceId: auth.device.id };
  for (const provider of await memberFolders.list()) {
    const path = await provider.folderFor(request);
    if (path !== null) return path;
  }
  return null;
}

/** Whether the caller owns the thread folder here or has a supplied folder on this device. */
export const callerFolder = query({
  args: { threadId: v.id("threads") },
  handler: async ({ db, auth }, { threadId }): Promise<
    { kind: "creator" } | { kind: "member"; path: string } | null
  > => {
    const thread = await db.get(threadId);
    if (!thread) return null;
    if (ownsFolder(thread, auth)) return { kind: "creator" };
    const path = await suppliedFolder(threadId, auth);
    return path === null ? null : { kind: "member", path };
  },
});

/** Legacy member provider. Creator paths are available only in the local database. */
export const deviceFolder = query({
  args: { threadId: v.id("threads") },
  handler: async (ctx, { threadId }): Promise<string | null> => {
    const thread = await ctx.db.get(threadId);
    if (!thread) return null;
    if (ownsFolder(thread, ctx.auth)) return null;
    return suppliedFolder(threadId, ctx.auth);
  },
});

async function saveBinding(
  ctx: CallerActionContext,
  threadId: Id<"threads">,
  input: { kind: "chosen" | "own"; path: string; origin?: string },
) {
  await ctx.runMutation(internal["folder-data"].bind, { threadId, ...input });
  // A worktree already belongs to its provider. Ordinary folders become local
  // roots for that provider's file viewer without another server round trip.
  if (!input.origin) {
    for (const owner of await localCheckout.list(ctx)) await owner.bind({ threadId, path: input.path });
  }
}

/** Workspace authorization gates resolution. The result never enters a workspace record. */
async function resolveHere(ctx: CallerActionContext, threadId: Id<"threads">): Promise<string | null> {
  const thread = await ctx.runQuery(api.threads.get, { threadId });
  if (!thread) throw new Error("Thread no longer exists");
  if (!ownsFolder(thread, ctx.auth)) {
    const supplied = await ctx.runQuery(api.folders.deviceFolder, { threadId });
    return supplied === null ? null : expand(supplied);
  }
  const linked = thread.linkedDevices?.includes(ctx.auth.device.id);
  if (!linked && thread.localFolder === "worktree") {
    for (const provider of await localCheckout.list(ctx)) {
      const current = await provider.worktree({ threadId });
      if (!current) continue;
      await saveBinding(ctx, threadId, { ...current, kind: "chosen" });
      if (!(await stat(current.path).catch(() => undefined))?.isDirectory())
        throw new Error("This thread’s folder is missing or has moved. Restore or locate it in the thread header.");
      return current.path;
    }
    throw new Error("This thread has no linked worktree on this device.");
  }
  const saved = await ctx.runQuery(internal["folder-data"].get, { threadId });
  if (linked || thread.localFolder === "chosen") {
    if (!saved || saved.kind !== "chosen") throw new Error("Attach this thread’s folder on this device.");
    if (!(await stat(saved.path).catch(() => undefined))?.isDirectory())
      throw new Error("This thread’s folder is missing or has moved.");
    await saveBinding(ctx, threadId, { kind: "chosen", path: saved.path });
    return saved.path;
  }
  const data = appData();
  const path = saved?.path ?? join(data ?? join(tmpdir(), "tokamaq"), "no-project", "threads", folderKey(threadId));
  await mkdir(path, { recursive: true });
  if (data) await saveBinding(ctx, threadId, { kind: "own", path });
  return path;
}

export const resolve = runner.action({
  args: { threadId: v.id("threads") },
  handler: (ctx, { threadId }) => resolveHere(ctx, threadId),
});

/** An explicit local choice on another device owned by the creator. */
export const attach = runner.action({
  args: { threadId: v.id("threads"), path: v.string() },
  async handler(ctx, { threadId, path }) {
    const full = expand(path);
    if (!full || !(await stat(full).catch(() => undefined))?.isDirectory())
      throw new Error("Choose an existing folder on this device.");
    await ctx.runMutation(api.threads.linkDevice, { threadId });
    await saveBinding(ctx, threadId, { kind: "chosen", path: full });
  },
});

export const startLocal = runner.action({
  args: { text: v.string(), path: v.string(), scope: v.optional(v.object({ surface: v.string(), projectId: v.optional(v.string()) })) },
  async handler(ctx, { text, path, scope }) {
    const full = expand(path);
    if (!full || !(await stat(full).catch(() => undefined))?.isDirectory()) throw new Error("Choose an existing folder on this device.");
    const started = await ctx.runMutation(api.threads.start, { text, ...(scope && { scope }), localFolder: "chosen" });
    try {
      await saveBinding(ctx, started.threadId, { path: full, kind: "chosen" });
      return started;
    } catch {
      return { ...started, warning: "The thread was saved, but its local folder could not be attached." };
    }
  },
});

/** Shared-folder delegation inherits the parent binding on this device only. */
export const startLocalTask = pluginOnly(runner.action({
  args: { text: v.string(), delegatedBy: v.optional(v.object({ id: v.string(), name: v.string() })) },
  async handler(ctx, args) {
    const parent = ctx.call.threadId;
    const folder = parent && await resolveHere(ctx, parent);
    if (!folder) throw new Error("The parent thread has no local folder.");
    const started = await ctx.runMutation(plugin.threads.startTask, { ...args, localFolder: "chosen" });
    await saveBinding(ctx, started.threadId, { kind: "chosen", path: folder });
    return { ...started, folder };
  },
}));

/** Expand and validate the user's choice on the Runner, before binding it. */
export const check = runner.action({
  args: { path: v.string() },
  handler: async (_ctx, { path }) => {
    const full = expand(path.trim());
    if (full === null) return fail("NotFullPath", {});
    const found = await stat(full).catch(() => undefined);
    if (!found?.isDirectory()) return fail("NotAFolder", { path: full });
    return pathModule.sep === "\\" ? nativePath(await realpath(full), pathModule) : full;
  },
});

function expand(path: string): string | null {
  const full = path === "~" ? home() : path.startsWith("~/") ? joinLocalPath(pathModule, home(), path.slice(2)) : path;
  return isFullLocalPath(full, pathModule) ? nativePath(full, pathModule) : null;
}

function home(): string {
  return process.env.HOME ?? process.env.USERPROFILE ?? homedir();
}

/** The client's data folder; without one (a client that did not set it) a thread's own
 *  folder is a temporary one, so Send and the agent's turn still work. */
function appData(): string | undefined {
  const path = process.env.TOKAMAQ_APP_DATA_DIR;
  if (path && isAbsolute(path)) return path;
  // oxlint-disable-next-line no-console -- The Runner worker sends console output to the client's log.
  console.warn("chat: the client did not provide its data folder; using a temporary folder");
  return undefined;
}

/** A thread id ("chat/threads:k5…") as one folder name that is valid on every system. */
function folderKey(threadId: string): string {
  return threadId.slice(threadId.lastIndexOf(":") + 1).replace(/[^A-Za-z0-9_-]/g, "_");
}
