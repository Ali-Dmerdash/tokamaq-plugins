import { expect, test, vi } from "vitest";
import type { TokamaqClient } from "@tokamaq/sdk";
import { agents, api, rememberCatalog } from "../src/client/lib/agents";
import { newThreadChoices, pick, storedChoices } from "../src/client/lib/choices";
import { offered } from "../src/shared/offered";
import { startTurn } from "../src/client/lib/turn";

test("Send uses an existing thread's model even as migration fails and retries", async () => {
  const legacy = { id: "legacy", name: "Legacy", efforts: [] };
  const selected = { id: "selected", name: "Selected", efforts: [] };
  const agent = {
    id: "codex", name: "Codex",
    info: { installed: true, signedIn: true, install: "", signIn: "", models: [legacy, selected], speeds: [], modes: [] },
  };
  agents.set([agent]);
  await pick({ mutation: async () => null } as unknown as TokamaqClient, undefined,
    { agent, model: legacy, access: "full" }, { model: legacy.id });

  let rejectMigration!: (error: Error) => void;
  const mutation = vi.fn()
    .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectMigration = reject; }))
    .mockResolvedValue(null);
  const action = vi.fn(async () => ({ state: "done" }));
  const query = vi.fn(async () => ({ agent: { id: agent.id, name: agent.name }, model: selected.id, access: "full" }));
  const client = { mutation, action, query } as unknown as TokamaqClient;
  rememberCatalog(client, "thread", [agent]);
  const sent = { threadId: "thread", messageId: "message", folder: "/project", first: false } as Parameters<typeof startTurn>[1];
  await startTurn(client, sent);
  expect(action).toHaveBeenCalledWith(api.run.turn, expect.objectContaining({ model: "selected" }));
  rejectMigration(new Error("Preference store unavailable"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  await startTurn(client, sent);
  expect(mutation.mock.calls).toEqual(Array(2).fill([
    api.choices.rememberModel, { agentId: agent.id, model: legacy.id, onlyIfMissing: true },
  ]));
  expect(action).toHaveBeenCalledTimes(2);
});

// Two agents whose models take different levels, as their programs list them.
const levels = (list: string) => list.split(" ");
const info = { installed: true, signedIn: true, install: "", signIn: "", speeds: [], modes: [] };
const first = {
  id: "first", name: "First",
  info: {
    ...info,
    modes: ["default", "plan"],
    models: [
      { id: "deep", name: "Deep", efforts: levels("low medium high max") },
      { id: "quick", name: "Quick", efforts: levels("low medium"), defaultEffort: "medium" },
      { id: "fixed", name: "Fixed", efforts: [] },
    ],
  },
};
const second = {
  id: "second", name: "Second",
  info: { ...info, models: [{ id: "solo", name: "Solo", efforts: levels("low high"), defaultEffort: "high" }] },
};

/** A thread as the server keeps it: `choices:set` is what the next read of the row resolves. */
function thread(start: Parameters<typeof storedChoices>[0]) {
  let stored = start;
  const client = {
    mutation: async (reference: unknown, args: Record<string, unknown>) => {
      if (reference !== api.choices.set) return null;
      const { threadId: _thread, ...picked } = args;
      stored = picked as typeof stored;
      return null;
    },
  } as unknown as TokamaqClient;
  const read = () => storedChoices(stored, [first, second])!;
  return {
    change: (change: Parameters<typeof pick>[3]) => pick(client, "thread", read(), change),
    /** What the row shows and the turn is sent with: "agent/model/level". */
    now: () => {
      const { agent, model, effort } = read();
      return [agent.id, model?.id, effort].filter(Boolean).join("/");
    },
    stored: () => stored,
  };
}

test("old fixed-effort IDs keep their model and level without shadowing a current model", () => {
  const grouped = { id: "carbon", name: "Carbon", efforts: ["low", "high"], effortIds: { high: "carbon-high" } };
  const catalog = { ...info, models: [...first.info.models, grouped] };
  expect(offered(catalog, { model: "carbon-high" })).toMatchObject({ model: grouped, effort: "high" });
  const exact = { id: "carbon-high", name: "Other", efforts: [] };
  expect(offered({ ...catalog, models: [...catalog.models, exact] }, { model: exact.id }).model).toBe(exact);
  expect(offered(catalog, { model: "quick-low" }).model?.id).toBe("deep");
});

test("a level belongs to its model: other models and agents come and go without changing it", async () => {
  agents.set([first, second]);
  const row = thread({ agent: { id: "first", name: "First" }, model: "deep", effort: "low", access: "full" });
  await row.change({ effort: "max" });
  expect(row.now()).toBe("first/deep/max");
  // A model that never ran here takes the level in use when it offers it, else its own default.
  await row.change({ model: "quick" });
  expect(row.now()).toBe("first/quick/medium");
  await row.change({ effort: "low" });
  await row.change({ model: "fixed" });
  expect(row.now()).toBe("first/fixed");
  expect(row.stored()).not.toHaveProperty("effort");
  // Another agent's model starts on its default: nothing is in use to bring along.
  await row.change({ agent: second, model: "solo" });
  expect(row.now()).toBe("second/solo/high");
  await row.change({ effort: "low" });
  // Each one again, in any order: the level it was last on.
  await row.change({ agent: first, model: "deep" });
  expect(row.now()).toBe("first/deep/max");
  await row.change({ model: "quick" });
  expect(row.now()).toBe("first/quick/low");
  await row.change({ agent: second, model: "solo" });
  expect(row.now()).toBe("second/solo/low");
  await row.change({ agent: first });
  expect(row.now()).toBe("first/quick/low");
});

test("a level set in one thread is the model's in the next thread and in a new one", async () => {
  agents.set([first, second]);
  const earlier = thread({ agent: { id: "first", name: "First" }, model: "deep", effort: "low", access: "full" });
  await earlier.change({ effort: "high" });
  await earlier.change({ model: "quick" });
  // Another thread, on another model: picking Deep there brings High, not this thread's level.
  const later = thread({ agent: { id: "second", name: "Second" }, model: "solo", effort: "low", access: "ask" });
  await later.change({ agent: first, model: "deep" });
  expect(later.now()).toBe("first/deep/high");
  expect(later.stored()).toMatchObject({ access: "ask" });
  // The new thread starts on the last model picked here, with that model's level.
  const fresh = newThreadChoices([first, second])!;
  expect([fresh.agent.id, fresh.model?.id, fresh.effort]).toEqual(["first", "deep", "high"]);
});

test("a level the model no longer takes reads as the model's default, in the row and in the turn alike", () => {
  const quick = first.info.models[1]!;
  expect(offered(first.info, { model: "quick", effort: "max" })).toMatchObject({ model: quick, effort: "medium" });
  expect(offered(first.info, { model: "quick", effort: "low" })).toMatchObject({ effort: "low" });
  // No default named: the first level. No levels: none.
  expect(offered(first.info, { model: "deep", effort: "ultra" })).toMatchObject({ effort: "low" });
  expect(offered(first.info, { model: "fixed", effort: "high" })).not.toHaveProperty("effort");
  // A default the model does not list is not used.
  const odd = { ...info, models: [{ id: "odd", name: "Odd", efforts: ["low", "high"], defaultEffort: "max" }] };
  expect(offered(odd, {})).toMatchObject({ effort: "low" });
});

test("the row keeps no mode: what a thread stored is not shown, stored again or sent", async () => {
  agents.set([first]);
  const row = thread({ agent: { id: "first", name: "First" }, model: "deep", effort: "low", mode: "plan", access: "full" });
  expect(storedChoices(row.stored(), [first])).not.toHaveProperty("mode");
  await row.change({ access: "ask" });
  expect(row.stored()).toEqual({ agent: { id: "first", name: "First" }, model: "deep", effort: "low", access: "ask" });
  // The Runner, asked without a mode, runs the first the agent lists.
  expect(offered(first.info, row.stored())).toMatchObject({ mode: "default" });
});
