import type { JsonValue } from "@tokamaq/sdk";
import { expect, test, vi } from "vitest";
import { launchProfile, narrowAgents } from "../src/server/turn-profile";

vi.mock("plugin:ai/server", async () => {
  const { api } = await import("../../ai/src/server/_generated/api");
  return { api: { listAgents: api.agents.list, turn: api.run.turn } };
});
vi.mock("plugin:agent-proxy/server", async () => {
  const { createApi } = await import("@tokamaq/sdk");
  const refs = createApi("agent-proxy", ["subscriptions:setEnabled", "sets:turnKey", "sets:endTurnKey"]) as {
    subscriptions: { setEnabled: unknown }; sets: { turnKey: unknown; endTurnKey: unknown };
  };
  return { api: { setEnabled: refs.subscriptions.setEnabled, ...refs.sets } };
});

const selection = { id: "profile", agents: { claude: null, codex: null } };

test("a selected profile leaves the local Antigravity catalog and managed launch intact", async () => {
  const bridge = {
    op(name: string, raw: JsonValue): JsonValue {
      if (name === "auth.current") return { user: { id: "owner", name: "Owner" }, threadId: "chat/threads:thread" };
      if ((raw as { name?: string }).name?.endsWith(":selection")) return selection;
      throw new Error(`Unexpected profile operation: ${name}`);
    },
  };
  const agent = { id: "antigravity", info: { installed: true, models: [{ id: "local", name: "Local model" }] } };
  expect(await narrowAgents.invoke("after", {
    args: { draft: true },
    result: [agent, { id: "codex", info: { installed: true, models: [] } }],
  }, bridge)).toEqual([agent]);
  const launch = {
    args: ["acp"], env: { HOME: "/managed/agy" },
    request: { agentId: agent.id, launchId: "lease", model: "local" },
  };
  expect(await launchProfile.invoke("before", { args: launch }, bridge)).toEqual(launch);
});
