import { api as chat } from "plugin:chat/server";
import { type ArgsOf, v } from "@tokamaq/sdk";
import { action, internalMutation, internalQuery, mutation, query } from "./functions";

import type {} from "@tokamaq/sdk/web";
import { gcm } from "@noble/ciphers/aes.js";
import { bytesToHex, hexToBytes } from "@noble/ciphers/utils.js";
import { internal } from "./_generated/internal";

export const connect = action({
  args: { key: v.string() },
  async handler(ctx, { key }): Promise<string> {
    if (ctx.auth.user.role !== "owner")
      throw new Error("Only the Space owner can connect Daytona.");
    const value = key.trim();
    if (!/^[!-~]{1,512}$/.test(value)) return "invalid";
    const vault = await ctx.env("TOKAMAQ_SANDBOX_VAULT");
    if (!vault || !/^[a-f0-9]{64}$/.test(vault)) return "unsupported";
    try {
      const response = await fetch("https://app.daytona.io/api/snapshots?page=1&limit=1", {
        headers: { authorization: "Bearer " + value, accept: "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(10000),
      });
      if (response.status === 401 || response.status === 403) return "invalid";
      if (!response.ok || !Array.isArray(((await response.json()) as { items?: unknown }).items))
        return "unavailable";
    } catch {
      return "unavailable";
    }
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const cipher = gcm(hexToBytes(vault), nonce);
    const sealed = bytesToHex(nonce) + bytesToHex(cipher.encrypt(new TextEncoder().encode(value)));
    await ctx.runMutation(internal.settings.save, {
      local: !(await ctx.server.url())?.startsWith("https://"),
      sealed,
      generation: bytesToHex(nonce),
    });
    return "connected";
  },
});

export const save = internalMutation({
  args: { local: v.boolean(), sealed: v.string(), generation: v.string() },
  async handler(ctx, args) {
    if (ctx.auth.user.role !== "owner") throw new Error("Owner required.");
    if (await ctx.db.query("connections").first()) throw new Error("Already connected.");
    await ctx.db.insert("connections", { provider: "daytona", ...args, ready: false });
    return null;
  },
});

export const disconnect = mutation({
  async handler(ctx) {
    if (ctx.auth.user.role !== "owner") throw new Error("Owner required.");
    for (const status of ["preparing", "queued", "running", "cancelling"]) {
      const active = await ctx.db
        .query("jobs")
        .withIndex("by_queue", (q) =>
          q.eq("provider", "daytona").eq("status", status).gt("expires", Date.now()),
        )
        .first();
      if (active) return false;
    }
    const connection = await ctx.db.query("connections").first();
    if (connection) {
      await ctx.db.delete(connection._id);
      const worker = await ctx.db
        .query("workers")
        .withIndex("by_provider", (q) => q.eq("provider", "daytona"))
        .first();
      if (worker) await ctx.db.delete(worker._id);
    }
    return true;
  },
});

export const credentials = internalQuery({
  async handler(ctx) {
    const row = await ctx.db.query("connections").first();
    return row ? { sealed: row.sealed, generation: row.generation } : null;
  },
});

export const overview = query({
  async handler(ctx) {
    const owner = ctx.auth.user.id;
    const manager = ctx.auth.user.role === "owner";
    const env = await ctx.db.query("environments").first();
    const connection = await ctx.db.query("connections").first();
    const jobs = [];
    for (const status of ["preparing", "queued", "running", "cancelling"]) {
      const rows = await ctx.db
        .query("jobs")
        .withIndex("by_owner_status", (q) => q.eq("owner", owner).eq("status", status))
        .collect();
      for (const row of rows) {
        if (row.expires <= Date.now()) continue;
        const thread = await ctx.use(chat).getThread({
          threadId: row.threadId as ArgsOf<typeof chat.getThread>["threadId"],
        });
        jobs.push({
          title: thread?.title || "Untitled thread",
          id: String(row._id),
          threadId: row.threadId,
          provider: row.provider,
          agent: row.agent,
          model: row.model,
          status: status === "preparing" ? "queued" : status,
        });
      }
    }
    const worker = await ctx.db
      .query("workers")
      .withIndex("by_provider", (q) => q.eq("provider", "daytona"))
      .first();
    return {
      manager,
      connected: !!connection,
      local: connection?.local ?? false,
      jobs,
      online: (!connection || connection.ready) && !!worker && worker.seen > Date.now() - 90000,
      environment:
        !connection && env
          ? {
              snapshot: env.snapshot,
              choices: manager ? env.choices : [],
              state: env.state,
              checked: env.checked,
            }
          : null,
    };
  },
});

export const configure = mutation({
  args: { snapshot: v.string() },
  async handler(ctx, { snapshot }) {
    if (ctx.auth.user.role !== "owner")
      throw new Error("Only the Space owner can configure Daytona.");
    const env = await ctx.db.query("environments").first();
    if (!env || !env.choices.includes(snapshot))
      throw new Error("Choose a snapshot offered by the worker.");
    if (env.snapshot !== snapshot) {
      for (const status of ["preparing", "queued"]) {
        const queued = await ctx.db
          .query("jobs")
          .withIndex("by_queue", (q) =>
            q.eq("provider", "daytona").eq("status", status).gt("expires", Date.now()),
          )
          .first();
        if (queued) throw new Error("Wait for queued jobs to start before switching snapshots.");
      }
    }
    await ctx.db.patch(env._id, {
      snapshot,
      revision: env.revision + 1,
      state: "checking",
      checked: 0,
    });
    return null;
  },
});

export const sync = internalMutation({
  args: {
    choices: v.array(v.string()),
    revision: v.optional(v.number()),
    ready: v.optional(v.boolean()),
  },
  async handler(ctx, { choices, revision, ready }) {
    if (
      !choices.length ||
      choices.length > 32 ||
      choices.some((name) => !name.trim() || name.length > 160)
    )
      throw new Error("Invalid snapshot list.");
    const env = await ctx.db.query("environments").first();
    if (!env) {
      await ctx.db.insert("environments", {
        provider: "daytona",
        snapshot: choices[0]!,
        choices,
        revision: 1,
        state: "checking",
        checked: 0,
      });
      return { snapshot: choices[0]!, revision: 1, check: true };
    }
    if (JSON.stringify(env.choices) !== JSON.stringify(choices)) {
      await ctx.db.patch(env._id, {
        choices,
        revision: env.revision + 1,
        state: "checking",
        checked: 0,
      });
      return { snapshot: env.snapshot, revision: env.revision + 1, check: true };
    }
    if (revision === env.revision && ready !== undefined) {
      await ctx.db.patch(env._id, {
        state: ready && choices.includes(env.snapshot) ? "ready" : "failed",
        checked: Date.now(),
      });
    }
    return {
      snapshot: env.snapshot,
      revision: env.revision,
      check: revision !== env.revision || env.checked < Date.now() - 300000,
    };
  },
});
