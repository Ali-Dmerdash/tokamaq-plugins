import { defineSchema, defineTable, v } from "@tokamaq/sdk";
export const agent = v.union(v.literal("claude"), v.literal("codex"));
export default defineSchema({
  connections: defineTable({
    provider: v.string(),
    local: v.boolean(),
    sealed: v.string(),
    generation: v.string(),
    ready: v.boolean(),
  }).unique("by_provider", ["provider"]),
  workers: defineTable({ provider: v.string(), seen: v.number() }).unique("by_provider", [
    "provider",
  ]),
  environments: defineTable({
    provider: v.string(),
    choices: v.array(v.string()),
    snapshot: v.string(),
    revision: v.number(),
    state: v.string(),
    checked: v.number(),
  }).unique("by_provider", ["provider"]),
  jobs: defineTable({
    profileId: v.string(),
    owner: v.string(),
    device: v.string(),
    threadId: v.string(),
    provider: v.string(),
    agent,
    model: v.string(),
    effort: v.optional(v.string()),
    prompt: v.string(),
    status: v.string(),
    grant: v.string(),
    expires: v.number(),
    lease: v.string(),
    mcpId: v.optional(v.string()),
    session: v.optional(v.string()),
    message: v.optional(v.string()),
  })
    .unique("by_thread", ["owner", "threadId"])
    .index("by_owner_status", ["owner", "status"])
    .index("by_expiry", ["status", "expires"])
    .index("by_queue", ["provider", "status", "expires"]),
});
