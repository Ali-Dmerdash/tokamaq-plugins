import * as Base from "@ui-sdk/solid/menu";
import { For, Show, createEffect, createSignal } from "solid-js";
import type { JSX } from "@solidjs/web";
import type { TokamaqClient } from "@tokamaq/sdk";
import { auth } from "@tokamaq/sdk/client";
import { Button, Icon, Input, Menu, buttonVariants, cn } from "@tokamaq/ui";
import type { ClientChoice } from "../../contracts";
import { modelLabel, type AgentEntry } from "../lib/agents";
import {
  ACCESS_LABEL,
  effortLabel,
  rememberedEffort,
  speedLabel,
  type Access,
  type Change,
  type Resolved,
} from "../lib/choices";
import { computerIcon, expandIcon, searchIcon } from "../lib/icons";
import { clearSignIn, signInOf, signOutManaged, startManagedSignIn, submitManagedSignIn, switchClient } from "../lib/managed";
import { AgentMark } from "./agent-mark";
import { AccessIcon, EffortMeter, SpeedIcon } from "./picker-icons";

/**
 * The agent picker: one popover above the composer, 512 wide and always the same height.
 * A search field on top; under it a rail of the agents' marks, the models of the agent
 * picked on the rail, and the picked model's effort levels. One agent's models show at a
 * time, so a long list never pushes the other agents away; a search lists the matches of
 * every agent instead. The bar at the bottom holds the turn's speed and access level, each
 * a quiet value that opens its few options, and names the computer the turn runs on. An
 * agent's setup (managed or the person's own) opens from its name's line. Picking a model
 * or a level keeps the popover open, so several can change; each pick is stored as it is made.
 *
 * The chip (`PickerChip`) and the column area (`PickerColumns`) are one element each, so
 * another plugin can add a column or a piece of the chip by naming them. What the picker
 * offers comes from the catalog for this composer. A stored choice the agent
 * no longer offers already reads as the offered one (`offered` in
 * `shared/offered.ts`), here and in the turn alike.
 */
export function AgentPicker(props: {
  client: TokamaqClient;
  current: Resolved;
  threadId: string | undefined;
  agents: readonly AgentEntry[];
  notOffered: boolean;
  refreshCatalog: (check?: boolean) => void;
  resetCatalog: () => void;
  /** What the popover sits above: the whole composer, as drawn, rather than the chip alone. */
  anchor: () => HTMLElement | undefined;
  /** Why the agent cannot answer now: only the agent and model column shows then. */
  missing: string | undefined;
  /** Opening asks every agent for its `info` again, so a fresh install or sign-in shows. */
  onOpen: (open: boolean) => void;
  change: (next: Change) => void;
}): JSX.Element {
  const [query, setQuery] = createSignal("");
  let search: HTMLInputElement | undefined;
  let models: HTMLElement | undefined;
  // The menu puts focus on its card or first item as it opens; the first focus after
  // opening moves on to the search, so typing goes straight to it.
  let justOpened = false;
  const opened = (open: boolean) => {
    setQuery("");
    justOpened = open;
    props.onOpen(open);
  };
  const toSearch = (event: FocusEvent) => {
    if (!justOpened) return;
    justOpened = false;
    if (event.target !== search) search?.focus({ preventScroll: true });
    revealPicked(models);
  };
  return (
    <Menu.Root onOpenChange={opened}>
      <PickerChip
        current={props.current}
        missing={props.missing}
        threadId={props.threadId}
        refreshCatalog={props.refreshCatalog}
        resetCatalog={props.resetCatalog}
      />
      <Menu.Content
        side="top"
        align="start"
        sideOffset={8}
        anchor={props.anchor() ?? null}
        onFocusIn={toSearch}
        class="max-w-(--available-width)"
      >
        {/* Held to the popover's height, so a long model list scrolls inside its column and
            the search, the effort levels and the bar stay in view. */}
        <div class="flex min-h-0 flex-col gap-1">
          <PickerSearch
            ref={(element) => (search = element)}
            value={query()}
            onInput={setQuery}
            first={() => models?.querySelector<HTMLElement>("[data-model]") ?? undefined}
          />
          <PickerColumns
            ref={(element) => (models = element)}
            client={props.client}
            query={query()}
            current={props.current}
            missing={props.missing}
            change={props.change}
            agents={props.agents}
            notOffered={props.notOffered}
            threadId={props.threadId}
            refreshCatalog={props.refreshCatalog}
          />
          <SignInPanel
            client={props.client}
            current={props.current}
            agents={props.agents}
            onUpdated={() => props.refreshCatalog(false)}
          />
          <Show when={props.missing === undefined}>
            <PickerSettings current={props.current} change={props.change} />
          </Show>
        </div>
      </Menu.Content>
    </Menu.Root>
  );
}

/** A long model list opens on the model in use: scrolled to the middle when it is out of view. */
function revealPicked(list: HTMLElement | undefined): void {
  const row = list?.querySelector<HTMLElement>("[data-model][aria-checked=true]");
  if (!list || !row) return;
  const frame = list.getBoundingClientRect();
  const item = row.getBoundingClientRect();
  if (item.top < frame.top || item.bottom > frame.bottom)
    list.scrollTop += item.top - frame.top - (frame.height - item.height) / 2;
}

/**
 * The search on top of the popover: borderless, a search mark and a hairline under it.
 * Typed keys stay in the field (the menu would read them as typeahead); ↑, Tab and Escape
 * still reach the menu. ↓ moves to the first model left after the filter, and Enter picks it.
 */
function PickerSearch(props: {
  ref: (element: HTMLInputElement) => void;
  value: string;
  onInput: (value: string) => void;
  first: () => HTMLElement | undefined;
}): JSX.Element {
  const passed = new Set(["ArrowUp", "Tab", "Escape"]);
  return (
    <div class="flex shrink-0 flex-col gap-1">
      <label class="flex h-8 items-center gap-2 px-2 text-ink-3">
        <Icon path={searchIcon} size={14} />
        <input
          ref={props.ref}
          type="text"
          autocomplete="off"
          spellcheck={false}
          aria-label="Search models"
          placeholder="Search models"
          value={props.value}
          onInput={(event) => props.onInput(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (passed.has(event.key)) return;
            event.stopPropagation();
            if (event.key === "ArrowDown") {
              // Straight to the first row, whatever the menu highlighted as it opened; the
              // menu reads its next move from the focused row.
              event.preventDefault();
              props.first()?.focus({ preventScroll: true });
            } else if (event.key === "Enter") {
              event.preventDefault();
              props.first()?.click();
            }
          }}
          class="min-w-0 flex-1 bg-transparent text-row text-ink outline-none placeholder:text-ink-3 focus-visible:outline-none"
        />
      </label>
      <div class="h-px shrink-0 bg-edge" />
    </div>
  );
}

/**
 * The closed picker: the agent's mark, the model, the effort meter and its level
 * ("✳ Opus 5.5 ▂▄▆ High ⇅").
 * Without a model to show (a missing agent, or one that offers none) it names the agent.
 * Screen readers (and tests) read "Agent: <name> · <model> · <effort>".
 */
function PickerChip(props: {
  current: Resolved;
  missing: string | undefined;
  threadId: string | undefined;
  /** `false` refreshes quietly, without the "Checking agents…" hold; chip extras use it on a selection change. */
  refreshCatalog: (check?: boolean) => void;
  resetCatalog: () => void;
}): JSX.Element {
  const model = () =>
    props.missing === undefined ? modelLabel(props.current.agent.name, props.current.model?.name) : undefined;
  const parts = () => {
    const shown = model();
    const effort = props.current.effort;
    return shown === undefined ? [] : effort === undefined ? [shown] : [shown, effortLabel(effort)];
  };
  // One text for screen readers (and tests); the drawn parts are hidden from them.
  const spoken = () => `Agent: ${[props.current.agent.name, ...parts()].join(" · ")}`;
  return (
    // The standard ghost trigger: its size owns height, padding and text, and it fills while
    // open. No start padding of its own, so its edge sits on the composer box's edge above.
    <Menu.Trigger variant="ghost" class="rounded-inner" lead={<AgentMark agentId={props.current.agent.id} />}>
      <span class="sr-only">{spoken()}</span>
      <span aria-hidden="true" class="inline-flex items-center gap-2">
        <Show when={model()} fallback={props.current.agent.name}>
          {(shown) => (
            <>
              <span>{shown()}</span>
              <Show when={props.current.effort}>
                {(effort) => (
                  <span class="inline-flex items-center gap-1">
                    <EffortMeter
                      effort={effort()}
                      efforts={props.current.model?.efforts ?? []}
                    />
                    <span>{effortLabel(effort())}</span>
                  </span>
                )}
              </Show>
            </>
          )}
        </Show>
      </span>
      <span data-part="chipExtras" class="contents" />
      {/* Inside the text line, as an inline box, so it centres on the trimmed text. */}
      <Icon path={expandIcon} size={12} class="ms-2 inline-block align-middle" />
    </Menu.Trigger>
  );
}

/**
 * A signal that lasts only while the open popover shows its part. The plugin build keeps a
 * component's own signals for the next time it mounts, which is right for what was typed in
 * the search and wrong for these: options left open, or another agent looked at on the
 * rail, would still be so when the picker opens again.
 */
function transient<T extends string | boolean | undefined>(initial: T) {
  return createSignal<T>(initial as Exclude<T, Function>);
}

/** One agent's model in the agent and model column: both ids, so picking it can switch agent. */
const modelKey = (agentId: string, modelId?: string) => JSON.stringify([agentId, modelId ?? null]);

/** The picked row of a column: the selected fill and medium text, with the menu's check. */
const PICKED = "data-checked:bg-selected data-checked:font-medium";

/**
 * The popover's columns, side by side and one fixed height: the rail of agents, the models
 * of the agent picked on it, "Effort", then what another plugin adds. Each is a radio
 * group. The rail only chooses whose models show: the thread's agent changes when one of
 * its models is picked. Only the model list scrolls. A search lists every agent's matches
 * under the agents' names: an agent whose name matches keeps all its models, otherwise
 * only its models that match.
 */
function PickerColumns(props: {
  ref: (element: HTMLElement) => void;
  client: TokamaqClient;
  query: string;
  current: Resolved;
  threadId: string | undefined;
  agents: readonly AgentEntry[];
  notOffered: boolean;
  missing: string | undefined;
  change: (next: Change) => void;
  refreshCatalog: (check?: boolean) => void;
}): JSX.Element {
  // The agent looked at on the rail; the thread's own until another mark is picked.
  const [looked, setLooked] = transient<string | undefined>(undefined);
  const browsed = () =>
    props.agents.find((agent) => agent.id === (looked() ?? props.current.agent.id)) ?? props.agents[0];
  const shown = () => {
    const query = props.query.trim().toLowerCase();
    if (!query) {
      const agent = browsed();
      return agent ? [{ agent, models: agent.info.models }] : [];
    }
    const hit = (text: string | undefined) => text?.toLowerCase().includes(query) ?? false;
    return props.agents.flatMap((agent) => {
      if (hit(agent.name)) return [{ agent, models: agent.info.models }];
      const models = agent.info.models.filter(
        (model) => hit(model.name) || hit(model.id) || hit(modelLabel(agent.name, model.name)),
      );
      return models.length > 0 ? [{ agent, models }] : [];
    });
  };
  const pickModel = (key: string) => {
    const [agentId, modelId] = JSON.parse(key) as [string, string | null];
    const agent = props.agents.find((entry) => entry.id === agentId);
    if (!agent) return;
    // The same agent keeps the thread's other choices; another agent brings this device's
    // last picks for it, with the model just picked. Either way the model brings its own level.
    if (agent.id === props.current.agent.id && modelId !== null && props.missing === undefined)
      props.change({ model: modelId });
    else props.change({ agent, ...(modelId !== null && { model: modelId }) });
  };
  const picked = () => modelKey(props.current.agent.id, props.current.model?.id);
  return (
    <div class="flex h-list min-h-0 shrink gap-1">
      <Menu.RadioGroup
        name="Agents"
        aria-label="Agents"
        value={props.query.trim() ? null : (browsed()?.id ?? null)}
        onValueChange={setLooked}
        class="flex w-8 shrink-0 flex-col gap-1 overflow-y-auto overscroll-contain"
      >
        <For each={props.agents}>
          {(agent) => (
            // The mark alone, named for screen readers and on hover; the fill marks whose
            // models show, the brighter mark the thread's agent.
            <Base.MenuRadioItem
              value={agent.id}
              aria-label={agent.name}
              title={agent.name}
              class={cn(Menu.itemClass, "shrink-0 justify-center px-0 data-checked:bg-selected")}
            >
              <AgentMark
                agentId={agent.id}
                size={16}
                class={agent.id === props.current.agent.id ? "text-ink" : "text-ink-3"}
              />
            </Base.MenuRadioItem>
          )}
        </For>
      </Menu.RadioGroup>
      <Menu.RadioGroup
        ref={props.ref}
        name="Agent and model"
        aria-label="Agent and model"
        value={picked()}
        onValueChange={pickModel}
        class="flex w-models min-w-0 flex-auto flex-col gap-1 overflow-y-auto overscroll-contain"
      >
        <Show when={props.notOffered && !props.query.trim()}>
          <ColumnTitle>
            <AgentMark agentId={props.current.agent.id} />
            <span>{props.current.agent.name} · Not available</span>
          </ColumnTitle>
        </Show>
        <For
          each={shown()}
          fallback={<p class="px-2 py-2 text-label font-normal text-ink-3">No models match.</p>}
        >
          {(entry) => (
            <AgentModels
              client={props.client}
              agent={entry.agent}
              models={entry.models}
              picked={picked()}
              pick={() => props.change({ agent: entry.agent })}
              onUpdated={() => props.refreshCatalog(false)}
            />
          )}
        </For>
      </Menu.RadioGroup>
      <Show when={props.missing === undefined}>
        <EffortColumn current={props.current} change={props.change} />
      </Show>
      <div data-part="extraColumns" class="contents" />
    </div>
  );
}

/**
 * A column's or an agent's title: 28 tall (`h-title`, a size the 4 px scale does not have),
 * quiet label text. Plain text, not a group label: one radio group holds every agent's models, and its
 * name comes from `aria-label`.
 */
function ColumnTitle(props: { children: JSX.Element }): JSX.Element {
  return (
    <div class="flex h-title shrink-0 items-center gap-2 px-2 text-label text-ink-3 select-none">
      {props.children}
    </div>
  );
}

/** A managed agent that is installed and only lacks its sign-in. */
const needsSignIn = (agent: AgentEntry) =>
  agent.info.client === "managed" &&
  agent.info.installed &&
  !agent.info.signedIn &&
  !agent.info.updateRequired &&
  !agent.info.problem;

/** Why an agent lists no model, in two words; the agent row's line says what to do about it. */
function stateWord(agent: AgentEntry): string | undefined {
  const { info } = agent;
  if (info.updateRequired) return "Needs an update";
  if (info.problem) return "Not ready";
  if (!info.installed) return "Not installed";
  if (!info.signedIn) return "Signed out";
}

/**
 * One agent in the agent and model column: a 28 tall line with its name and, at the end,
 * its setup on this device; then its models. A model that ran on this device before shows
 * the level it was last on at the end of its row, so what picking it brings is known
 * beforehand. An agent that offers no model (signed out, not installed) is one row picked
 * by its name, with why and, for a managed one, "Sign in".
 */
function AgentModels(props: {
  client: TokamaqClient;
  agent: AgentEntry;
  models: AgentEntry["info"]["models"];
  /** The picked row's key, of whichever agent. */
  picked: string;
  /** Picks this agent by its name. */
  pick: () => void;
  onUpdated: () => void;
}): JSX.Element {
  createEffect(
    () => [props.agent.id, props.agent.info.signedIn] as const,
    ([id, signedIn]) => {
      if (signedIn) clearSignIn(id);
    },
  );
  const signIn = () => {
    props.pick();
    startManagedSignIn(props.client, props.agent.id, props.agent.info.signIn || undefined, props.onUpdated);
  };
  const setup = () => (
    <Show when={props.agent.info.client}>
      <SetupMenu client={props.client} agent={props.agent} onUpdated={props.onUpdated} />
    </Show>
  );
  return (
    // Named by the agent, so two agents' models of the same name stay apart.
    <div role="group" aria-label={props.agent.name} class="flex flex-col">
      <Show
        when={props.models.length > 0}
        fallback={
          <div class="flex items-center gap-1">
            <Menu.RadioItem value={modelKey(props.agent.id)} class={cn(PICKED, "min-w-0 flex-1")}>
              <span class="truncate">{props.agent.name}</span>
              <Show when={stateWord(props.agent)}>
                {(word) => <span class="shrink-0 text-label font-normal text-ink-3">{word()}</span>}
              </Show>
            </Menu.RadioItem>
            <Show when={needsSignIn(props.agent) && !signInOf(props.agent.id)}>
              {/* A menu item drawn as the small outline button, so the arrow keys reach it. */}
              <Base.MenuItem
                closeOnSelect={false}
                onSelect={signIn}
                class={cn(
                  buttonVariants({ variant: "outline", size: "sm" }),
                  "cursor-default outline-none data-highlighted:bg-edge",
                )}
              >
                Sign in
              </Base.MenuItem>
            </Show>
            {setup()}
          </div>
        }
      >
        {/* Stays on top of its models as they scroll, so the agent and its setup are always there. */}
        <div class="sticky top-0 z-10 flex h-title shrink-0 items-center gap-2 bg-card ps-2 select-none">
          <span class="min-w-0 flex-1 truncate text-label text-ink-3">{props.agent.name}</span>
          {setup()}
        </div>
        <For each={props.models}>
          {(model) => {
            const key = modelKey(props.agent.id, model.id);
            const kept = () => {
              const level = rememberedEffort(props.agent.id, model.id);
              return level !== undefined && props.picked !== key && model.efforts.includes(level) ? level : undefined;
            };
            return (
              <Menu.RadioItem value={key} data-model="" class={PICKED}>
                <span class="min-w-0 truncate">{modelLabel(props.agent.name, model.name) ?? model.name}</span>
                <Show when={kept()}>
                  {(level) => (
                    // Said by the Effort column once the row is picked, so it stays out of the row's name.
                    <span
                      aria-hidden="true"
                      class="ms-auto flex shrink-0 items-center gap-1 ps-2 text-label font-normal text-ink-3"
                    >
                      <EffortMeter effort={level()} efforts={model.efforts} />
                      {effortLabel(level())}
                    </span>
                  )}
                </Show>
              </Menu.RadioItem>
            );
          }}
        </For>
      </Show>
    </div>
  );
}

/**
 * The picked model's effort levels, exactly as the agent's program lists them for it, each
 * with the meter; the title names the model they belong to, and the level the program
 * itself starts that model on says "Default" when the program tells. A model with none
 * says so, as long as another model of the agent has some; an agent whose models have none
 * shows no column. Picking a level keeps it for that model on this device.
 */
function EffortColumn(props: { current: Resolved; change: (next: Change) => void }): JSX.Element {
  const efforts = () => props.current.model?.efforts ?? [];
  const offered = () => props.current.agent.info.models.some((model) => model.efforts.length > 0);
  return (
    <Show when={offered()}>
      <Menu.RadioGroup
        name="Effort"
        aria-label="Effort"
        value={props.current.effort ?? null}
        onValueChange={(effort) => props.change({ effort })}
        class="flex w-effort shrink-0 flex-col overflow-y-auto overscroll-contain"
      >
        <ColumnTitle>
          <span class="shrink-0">Effort</span>
          <span aria-hidden="true" class="ms-auto min-w-0 truncate font-normal">
            {modelLabel(props.current.agent.name, props.current.model?.name)}
          </span>
        </ColumnTitle>
        <For
          each={efforts()}
          fallback={<p class="px-2 py-2 text-label font-normal text-ink-3">This model has no effort levels.</p>}
        >
          {(effort) => (
            <Menu.RadioItem value={effort} class={cn(PICKED, "text-ink-2 data-checked:text-ink")}>
              <EffortMeter effort={effort} efforts={efforts()} />
              <span class="text-ink">{effortLabel(effort)}</span>
              <Show when={props.current.model?.defaultEffort === effort && props.current.effort !== effort}>
                <span class="ms-auto text-label font-normal text-ink-3">Default</span>
              </Show>
            </Menu.RadioItem>
          )}
        </For>
      </Menu.RadioGroup>
    </Show>
  );
}

/** The few options behind a quiet value: the menu's card, opened from a trigger inside the popover. */
function Options(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What the trigger says to a screen reader: the setting and its value ("Mode: Build"). */
  label: string;
  triggerClass: string;
  trigger: JSX.Element;
  side: "top" | "bottom";
  align: "start" | "end";
  class?: string;
  children: JSX.Element;
}): JSX.Element {
  return (
    <Base.MenuSub open={props.open} onOpenChange={props.onOpenChange}>
      <Base.MenuSubTrigger
        aria-label={props.label}
        class={cn("cursor-default outline-none select-none", props.triggerClass)}
        onKeyDown={(event) => {
          // Opened by the pointer, the options leave focus on their trigger, where Escape
          // would close the whole popover: it closes the options first.
          if (event.key !== "Escape" || !props.open) return;
          event.preventDefault();
          event.stopPropagation();
          props.onOpenChange(false);
        }}
      >
        {props.trigger}
        <Icon path={expandIcon} size={12} class="text-ink-3" />
      </Base.MenuSubTrigger>
      <Base.MenuSubContent
        side={props.side}
        align={props.align}
        sideOffset={4}
        class={cn(Menu.popupClass, props.class)}
      >
        {props.children}
      </Base.MenuSubContent>
    </Base.MenuSub>
  );
}

const CLIENT_OPTIONS: readonly { id: ClientChoice; label: string; short: string }[] = [
  { id: "managed", label: "Managed by Tokamaq", short: "Managed" },
  { id: "own", label: "My own setup", short: "My own setup" },
];

/**
 * An agent's setup on this device, at the end of its line: "Managed" or "My own setup" as
 * a quiet word that opens the two choices, the note that switching starts a fresh CLI
 * session, and "Sign out" for a signed-in managed agent.
 */
function SetupMenu(props: { client: TokamaqClient; agent: AgentEntry; onUpdated: () => void }): JSX.Element {
  const [open, setOpen] = transient<boolean>(false);
  const [signingOut, setSigningOut] = transient<boolean>(false);
  const picked = () => CLIENT_OPTIONS.find((option) => option.id === props.agent.info.client) ?? CLIENT_OPTIONS[0]!;
  const canSignOut = () =>
    props.agent.info.client === "managed" && props.agent.info.installed && props.agent.info.signedIn;
  const signOut = async () => {
    if (signingOut()) return;
    setSigningOut(true);
    try {
      await signOutManaged(props.client, props.agent.id, props.onUpdated);
      setOpen(false);
    } finally {
      setSigningOut(false);
    }
  };
  return (
    <Options
      open={open()}
      onOpenChange={setOpen}
      label={`${props.agent.name} setup: ${picked().label}`}
      triggerClass={cn(
        "flex h-6 shrink-0 items-center gap-1 rounded-sm px-2 text-label font-normal text-ink-3",
        "data-highlighted:bg-hover data-highlighted:text-ink data-open:bg-hover data-open:text-ink",
      )}
      trigger={<span>{picked().short}</span>}
      side="bottom"
      align="end"
      class="w-setup"
    >
      <Menu.RadioGroup
        name={`${props.agent.name} setup`}
        aria-label={`${props.agent.name} setup`}
        value={picked().id}
        onValueChange={(next) => {
          setOpen(false);
          void switchClient(props.client, props.agent.id, next as ClientChoice, props.onUpdated);
        }}
        class="flex flex-col"
      >
        <For each={CLIENT_OPTIONS}>
          {(option) => <Menu.RadioItem value={option.id}>{option.label}</Menu.RadioItem>}
        </For>
      </Menu.RadioGroup>
      <p class="px-2 py-1 text-label font-normal text-ink-3">
        Switching between managed and your own setup starts a fresh CLI session.
      </p>
      <Show when={canSignOut()}>
        <Menu.Separator />
        <Menu.Item
          closeOnSelect={false}
          disabled={signingOut()}
          onSelect={() => void signOut()}
        >
          {signingOut() ? "Signing out…" : "Sign out"}
        </Menu.Item>
      </Show>
    </Options>
  );
}

/**
 * A managed sign-in that is under way (the address and code to enter, the field to paste
 * into, or the command to run): a tray box under the columns, there only while it is
 * needed. It is the picked agent's when that one is signing in, else the first that is.
 */
function SignInPanel(props: {
  client: TokamaqClient;
  current: Resolved;
  agents: readonly AgentEntry[];
  onUpdated: () => void;
}): JSX.Element {
  const signingIn = () =>
    [props.current.agent, ...props.agents].find((agent) => needsSignIn(agent) && signInOf(agent.id));
  return (
    <Show when={signingIn()}>
      {(agent) => (
        // No width of its own: its text wraps to the columns' width instead of widening the popover.
        <div class="flex w-0 min-w-full shrink-0 flex-col rounded-sm bg-tray">
          <ManagedSignInRow client={props.client} agent={agent()} onSignedIn={props.onUpdated} divider={false} />
        </div>
      )}
    </Show>
  );
}

export function ManagedSignInRow(props: {
  client: TokamaqClient;
  agent: AgentEntry;
  onSignedIn: () => void;
  /** The hairline over the row, for a row under other lines of its agent; on unless `false`. */
  divider?: boolean;
}): JSX.Element {
  const [pasted, setPasted] = createSignal("");
  const [submitting, setSubmitting] = createSignal(false);
  const progress = () => signInOf(props.agent.id);
  const start = () => {
    setPasted("");
    startManagedSignIn(
      props.client,
      props.agent.id,
      props.agent.info.signIn || undefined,
      props.onSignedIn,
    );
  };
  const submitPaste = async (event: SubmitEvent) => {
    event.preventDefault();
    const value = pasted().trim();
    if (!value || submitting()) return;
    setSubmitting(true);
    try {
      await submitManagedSignIn(props.client, props.agent.id, value);
    } finally {
      setSubmitting(false);
    }
  };
  const command = () => {
    const state = progress();
    return state?.command || props.agent.info.signIn || undefined;
  };
  const signingIn = () => {
    const s = progress();
    return s?.phase === "signingIn" ? s : undefined;
  };
  const terminal = () => {
    const s = progress();
    return s?.phase === "terminal" ? s : undefined;
  };
  const failed = () => {
    const s = progress();
    return s?.phase === "error" ? s : undefined;
  };
  return (
    <div class={cn("flex min-w-0 flex-col gap-2 px-2 py-2", props.divider !== false && "border-t border-edge")}>
      <Show
        when={progress()}
        fallback={
          <div class="flex items-center gap-2">
            <span class="text-label text-ink-2">Sign in to managed {props.agent.name} to use it here.</span>
            <span class="flex-1" />
            <Show when={props.agent.info.signIn}>
              {(cmd) => <CopyButton label="Copy command" text={cmd()} />}
            </Show>
            <Button size="sm" variant="outline" onClick={start}>
              Sign in
            </Button>
          </div>
        }
      >
        <Show when={signingIn()}>
          {(current) => (
            <Show
              when={current().paste && current().url}
              fallback={
                <div class="flex flex-wrap items-center gap-2">
                  <span class="text-label text-ink-2">
                    <Show
                      when={current().url && current().code}
                      fallback={
                        <Show
                          when={current().url}
                          fallback={
                            command()
                              ? "Finish sign-in in your browser, or copy the command to sign in from a terminal."
                              : `Preparing ${props.agent.name}. The first download may take a few minutes; sign-in will open if needed.`
                          }
                        >
                          {(url) => (
                            <>
                              Finish sign-in at{" "}
                              <a href={url()} target="_blank" rel="noreferrer" class="text-ink underline">
                                {url()}
                              </a>
                            </>
                          )}
                        </Show>
                      }
                    >
                      Open{" "}
                      <a href={current().url} target="_blank" rel="noreferrer" class="text-ink underline">
                        {current().url}
                      </a>{" "}
                      and enter code <code class="text-data text-ink select-all">{current().code}</code>
                    </Show>
                  </span>
                  <span class="flex-1" />
                  <Show when={current().code}>
                    {(code) => <CopyButton label="Copy code" text={code()} />}
                  </Show>
                  <Show when={command()}>
                    {(cmd) => <CopyButton label="Copy command" text={cmd()} />}
                  </Show>
                </div>
              }
            >
              {(url) => (
                <form class="flex flex-col gap-2" onSubmit={(e) => void submitPaste(e)}>
                  <div class="flex items-center gap-2">
                    <span class="text-label text-ink-2">
                      Sign in in your browser, then paste the authorization code or callback URL:
                    </span>
                    <span class="flex-1" />
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const target = url();
                        const desktop = globalThis as typeof globalThis & {
                          isTauri?: boolean;
                          __TAURI_INTERNALS__?: { invoke?: (command: string, args: { url: string }) => Promise<unknown> };
                        };
                        if (desktop.isTauri && target.startsWith("https:")) {
                          void desktop.__TAURI_INTERNALS__?.invoke?.("sign_in_open_browser", { url: target }).catch(() => {});
                        } else {
                          window.open(target, "_blank", "noopener,noreferrer");
                        }
                      }}
                    >
                      Open sign-in page
                    </Button>
                  </div>
                  <div class="flex items-center gap-2">
                    <Input
                      type="password"
                      autocomplete="off"
                      aria-label="Authorization code or callback URL"
                      placeholder="Paste code or callback URL"
                      value={pasted()}
                      onInput={(e) => setPasted(e.currentTarget.value)}
                      onKeyDown={(e) => e.stopPropagation()}
                    />
                    <Button type="submit" size="sm" variant="primary" disabled={submitting() || !pasted().trim()}>
                      {submitting() ? "Signing in…" : "Continue"}
                    </Button>
                  </div>
                </form>
              )}
            </Show>
          )}
        </Show>
        <Show when={terminal()}>
          <div class="flex min-w-0 flex-col gap-2">
            <div class="flex items-center gap-2">
              <span class="text-label text-ink-2">
                Run this command in your terminal to sign in, then reopen the picker:
              </span>
              <span class="flex-1" />
              <Show when={command()}>
                {(cmd) => <CopyButton label="Copy command" text={cmd()} />}
              </Show>
              <Button size="sm" variant="quiet" onClick={start}>
                Try again
              </Button>
            </div>
            <Show when={command()}>
              {(cmd) => (
                <code class="block max-w-models overflow-x-auto text-data text-ink-3 select-all">
                  {cmd()}
                </code>
              )}
            </Show>
          </div>
        </Show>
        <Show when={failed()}>
          {(err) => (
            <div class="flex items-center gap-2">
              <span class="text-label text-ink-2">{err().message}</span>
              <span class="flex-1" />
              <Show when={command()}>
                {(cmd) => <CopyButton label="Copy command" text={cmd()} />}
              </Show>
              <Button size="sm" variant="quiet" onClick={start}>
                Try again
              </Button>
            </div>
          )}
        </Show>
      </Show>
    </div>
  );
}

function CopyButton(props: { label: string; text: string }): JSX.Element {
  const [copied, setCopied] = createSignal(false);
  const copy = () => {
    void navigator.clipboard?.writeText(props.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2_000);
  };
  return (
    <Button size="sm" variant="quiet" onClick={copy}>
      {copied() ? "Copied" : props.label}
    </Button>
  );
}

/**
 * The bar under the columns: the speed when the agent offers one, the access level, and
 * the computer the turn runs on. Each setting shows its value with its icon and opens
 * its options above it; picking one closes them again. Turns use caller placement, so the
 * computer is named and offers nothing.
 */
function PickerSettings(props: { current: Resolved; change: (next: Change) => void }): JSX.Element {
  const me = auth.me();
  return (
    // No width of its own, so a long computer name is cut short instead of widening the popover.
    <div class="flex w-0 min-w-full shrink-0">
      <div class="flex h-10 min-w-0 flex-1 items-center gap-1 rounded-sm bg-tray px-1">
        <Show when={props.current.speed}>
          {(speed) => (
            <Setting
              name="Speed"
              options={props.current.agent.info.speeds.map((id) => ({ id, label: speedLabel(id) }))}
              icon={() => <SpeedIcon />}
              plain
              value={speed()}
              onPick={(next) => props.change({ speed: next })}
            />
          )}
        </Show>
        <Setting
          name="Access level"
          options={(["full", "ask"] as const).map((id) => ({ id, label: ACCESS_LABEL[id] }))}
          icon={(id) => <AccessIcon access={id as Access} />}
          value={props.current.access}
          onPick={(next) => props.change({ access: next as Access })}
        />
        <span class="flex-1" />
        {/* A fact, not a choice: kept out of the menu's own tree, where plain text is skipped or misread. */}
        <span aria-hidden="true" class="inline-flex h-8 min-w-0 items-center gap-2 px-2 text-label text-ink-3">
          <Icon path={computerIcon} size={12} />
          <span class="truncate">{me.device.name}</span>
        </span>
      </div>
    </div>
  );
}

/**
 * One setting in the bar: its value with its icon ("Standard", "Full access"), which
 * opens its options as radio items above it. Picking one closes the options and leaves the
 * popover open.
 */
function Setting(props: {
  name: string;
  icon: (id: string) => JSX.Element;
  /** The icon is the setting's, the same for every value: the options go without it. */
  plain?: boolean;
  options: readonly { id: string; label: string }[];
  value: string;
  onPick: (id: string) => void;
}): JSX.Element {
  const [open, setOpen] = transient<boolean>(false);
  const picked = () => props.options.find((option) => option.id === props.value)?.label ?? props.value;
  return (
    <Options
      open={open()}
      onOpenChange={setOpen}
      label={`${props.name}: ${picked()}`}
      triggerClass={cn(Menu.itemClass, "shrink-0 text-label font-medium data-open:bg-hover")}
      trigger={
        <>
          {props.icon(props.value)}
          <span>{picked()}</span>
        </>
      }
      side="top"
      align="start"
    >
      <Menu.RadioGroup
        name={props.name}
        aria-label={props.name}
        value={props.value}
        onValueChange={(next) => {
          setOpen(false);
          props.onPick(next);
        }}
        class="flex flex-col"
      >
        <For each={props.options}>
          {(option) => (
            <Menu.RadioItem value={option.id}>
              {!props.plain && props.icon(option.id)}
              {option.label}
            </Menu.RadioItem>
          )}
        </For>
      </Menu.RadioGroup>
    </Options>
  );
}
