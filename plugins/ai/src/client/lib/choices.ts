import type { Id, TokamaqClient } from "@tokamaq/sdk";
import { state } from "@tokamaq/sdk/client";
import type { Access, Info } from "../../contracts";
import type { Choices } from "../../server/schema";
import { offered, resolveModel, type Offered, type Picked } from "../../shared/offered";
import { agentCatalog, agents, api, cachedCatalog, unavailable, type AgentEntry } from "./agents";

export type { Access, Choices };

/** Choices resolved against what the agent offers now: what the row shows and the turn uses. */
export interface Resolved extends Omit<Offered, "mode"> {
  readonly agent: AgentEntry;
  readonly access: Access;
}

/**
 * One change in the picker: another agent (with one of its models when picked from the model
 * list), or a new model, level, speed or access level for the same agent.
 */
export type Change =
  | { readonly agent: AgentEntry; readonly model?: string }
  | (Omit<Picked, "mode"> & { readonly access?: Access });

/** What a removed agent offers: nothing, so the row says it isn't installed. */
const GONE: Info = {
  installed: false,
  signedIn: false,
  install: "",
  signIn: "",
  models: [],
  speeds: [],
  modes: [],
};

/** This device's last picked agent: where a new thread starts. */
const lastAgent = state<string | null>(null, { keep: "device" });

/** This device's last model, level and speed for each agent, used again on a new thread. */
const lastPicks = state<Readonly<Record<string, Picked>>>({}, { keep: "device" });

/**
 * The level each model was last on, on this device, by agent and model. A level belongs to
 * its model: Opus on High stays on High while Haiku is on Low, in every thread, until one
 * of them is changed.
 */
const lastEfforts = state<Readonly<Record<string, Readonly<Record<string, string>>>>>({}, { keep: "device" });

/**
 * The level this device keeps for one model: undefined when it never ran here. An agent's
 * last pick from before levels were kept per model still counts for the model it was made on.
 */
export function rememberedEffort(agentId: string, modelId: string | undefined): string | undefined {
  if (modelId === undefined) return undefined;
  const kept = lastEfforts()[agentId]?.[modelId];
  if (kept !== undefined) return kept;
  const last = lastPicks()[agentId];
  return last?.model === modelId ? last.effort : undefined;
}

function rememberEffort(agentId: string, modelId: string | undefined, effort: string | undefined): void {
  if (modelId === undefined || effort === undefined || lastEfforts()[agentId]?.[modelId] === effort) return;
  lastEfforts.set((all) => ({ ...all, [agentId]: { ...all[agentId], [modelId]: effort } }));
}

/**
 * The level a model takes as it is picked: the one it was last on here; for a model that
 * never ran here, the level in use now when it offers that one. Otherwise undefined, which
 * `offered` reads as the model's own default.
 */
function effortFor(agent: AgentEntry, { model, variant }: ReturnType<typeof resolveModel>, inUse: string | undefined): string | undefined {
  if (!model) return undefined;
  return [rememberedEffort(agent.id, model.id), variant, inUse].find(
    (level) => level !== undefined && model.efforts.includes(level),
  );
}

const restoredPicks = new WeakSet<TokamaqClient>();

function restoreDeviceModels(client: TokamaqClient) {
  if (restoredPicks.has(client)) return;
  restoredPicks.add(client);
  const picks = Object.entries(lastPicks());
  void Promise.resolve().then(() => Promise.all(picks.flatMap(([agentId, picked]) =>
    picked.model ? [client.mutation(api.choices.rememberModel, {
      agentId, model: picked.model, onlyIfMissing: true,
    })] : []))).catch(() => { restoredPicks.delete(client); });
}

/** The new, unsent thread's permission level. Not kept: every thread starts on Full access. */
const newAccess = state<Access>("full");

/** The new thread's choices: this device's last picks, on the access picked for it. */
export function newThreadChoices(catalog?: readonly AgentEntry[]): Resolved | undefined {
  return deviceChoices(newAccess(), catalog);
}

/**
 * This device's last picks, for the new thread or a thread with none stored.
 * Keep an available plugin selected even when its CLI needs attention. When
 * there is no selection, default to an agent that can answer.
 */
export function deviceChoices(
  access: Access = "full",
  catalog?: readonly AgentEntry[],
): Resolved | undefined {
  // Keep the picker reachable when a profile offers no agents. The row's
  // notOffered check holds Send until the member changes selection.
  const list = catalog?.length ? catalog : agents();
  const preferred = list.find((entry) => entry.id === lastAgent());
  const agent = preferred ?? list.find((entry) => !unavailable(entry)) ?? list[0];
  return agent && resolveWith(agent, lastPicks()[agent.id] ?? {}, access);
}

/**
 * A thread's stored choices as the agent offers them now. The thread keeps its
 * agent even when that plugin is gone: the row then says it isn't installed
 * and Send waits, instead of switching to another agent unasked.
 */
export function storedChoices(choices: Choices, catalog?: readonly AgentEntry[]): Resolved | undefined {
  const list = agents();
  if (!list.length && !catalog?.length) return undefined;
  const agent = (catalog ?? []).find((entry) => entry.id === choices.agent.id) ??
    list.find((entry) => entry.id === choices.agent.id) ?? { ...choices.agent, info: GONE };
  return resolveWith(agent, choices, choices.access);
}

/**
 * The row offers no mode: a turn runs in the agent's ordinary one (the first it lists,
 * which `run:turn` falls back to), whatever a thread stored while the picker had Plan.
 */
function resolveWith(agent: AgentEntry, picked: Picked, access: Access): Resolved {
  const { mode: _mode, ...rest } = offered(agent.info, picked);
  return { agent, ...rest, access };
}

/** Back to what a thread stores: only what the agent offers, nothing undefined. */
export function toStored(resolved: Resolved): Choices {
  const { agent, model, effort, speed, access } = resolved;
  return {
    agent: { id: agent.id, name: agent.name },
    ...(model && { model: model.id }),
    ...(effort !== undefined && { effort }),
    ...(speed !== undefined && { speed }),
    access,
  };
}

/**
 * A choice changed: the thread's choices change at once (the new thread's stay
 * in this window until its first Send), and this device remembers the agent,
 * model, level and speed for the next new thread. Switching agent takes
 * that agent's last picks on this device, with the model picked beside it.
 * Another model brings its own level (`effortFor`), and the model left keeps the
 * level it was on, so switching away and back changes nothing.
 */
export async function pick(
  client: TokamaqClient,
  threadId: string | undefined,
  current: Resolved,
  change: Change,
): Promise<void> {
  let next: Choices;
  if ("agent" in change) {
    const last = lastPicks()[change.agent.id];
    next = withModel(change.agent, change.model ?? last?.model, last ?? {}, current.effort, current.access);
  } else if (change.model !== undefined && change.effort === undefined)
    next = withModel(current.agent, change.model, current, current.effort, change.access ?? current.access);
  else next = { ...toStored(current), ...change };
  rememberEffort(current.agent.id, current.model?.id, current.effort);
  rememberEffort(next.agent.id, next.model, next.effort);
  lastAgent.set(next.agent.id);
  if (threadId === undefined) newAccess.set(next.access);
  if (!("agent" in change) || change.model !== undefined) {
    const { agent, access: _access, ...rest } = next;
    lastPicks.set((all) => ({ ...all, [agent.id]: rest }));
  }
  // The thread first: it is what the row shows and the next turn uses.
  if (threadId !== undefined) await client.mutation(api.choices.set, { threadId, ...next });
  if ((!("agent" in change) || change.model !== undefined) && next.model)
    await client.mutation(api.choices.rememberModel, { agentId: next.agent.id, model: next.model });
}

/** The choices once `model` of `agent` is picked: its own level, and the speed kept where offered. */
function withModel(
  agent: AgentEntry,
  model: string | undefined,
  kept: Pick<Picked, "speed">,
  inUse: string | undefined,
  access: Access,
): Choices {
  const selected = resolveModel(agent.info, model);
  const effort = effortFor(agent, selected, inUse);
  return toStored(
    resolveWith(
      agent,
      {
        ...(selected.model && { model: selected.model.id }),
        ...(effort !== undefined && { effort }),
        ...(kept.speed !== undefined && { speed: kept.speed }),
      },
      access,
    ),
  );
}

/**
 * What a thread's next turn uses, for Send and Queue: the new thread's picks
 * on its first Send (the next new thread then starts on Full access again),
 * else what the thread stores, else this device's last picks.
 */
export async function threadChoices(
  client: TokamaqClient,
  threadId: string,
  first: boolean,
): Promise<Resolved | undefined> {
  const scope = first ? undefined : threadId;
  const catalog = cachedCatalog(client, scope) ?? await agentCatalog(client, scope);
  restoreDeviceModels(client);
  if (first) {
    const resolved = newThreadChoices(catalog);
    newAccess.set("full");
    return resolved;
  }
  const stored = await client.query(api.choices.get, { threadId: threadId as Id<"threads"> });
  return stored ? storedChoices(stored, catalog) : deviceChoices(undefined, catalog);
}

/** "high" → "High": a level or speed as the agent names it, capitalised. */
export function label(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** A level as the row shows it; "xhigh" reads "XHigh", as the agents' own lists print it. */
export function effortLabel(effort: string): string {
  return effort === "xhigh" ? "XHigh" : label(effort);
}

/** A speed as the row shows it. An agent's ordinary speed ("default") is "Standard". */
export function speedLabel(speed: string): string {
  return speed === "default" ? "Standard" : label(speed);
}

export const ACCESS_LABEL: Record<Access, string> = { full: "Full access", ask: "Ask first" };

/** The agent row's line for someone who did not start the thread. */
export function creatorOnlyLine(name: string | undefined): string {
  return `Only ${name ?? "the person who started this thread"} can run the agent here`;
}
