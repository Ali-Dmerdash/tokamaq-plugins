import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import type { JSX } from "@solidjs/web";
import { isFailure } from "@tokamaq/sdk";
import { Region, useClient, useQuery } from "@tokamaq/sdk/client";
import { Button, Icon, ScrollArea, Switch, cn } from "@tokamaq/ui";
import { api } from "../server/_generated/api";
import { glyphs, plural, signedOut, type Server, type SourceTool } from "./shared";

export const MCP_ICON =
  "M15.688 2.343a2.588 2.588 0 00-3.61 0l-9.626 9.44a.863.863 0 01-1.203 0 .823.823 0 010-1.18l9.626-9.44a4.313 4.313 0 016.016 0 4.116 4.116 0 011.204 3.54 4.3 4.3 0 013.609 1.18l.05.05a4.115 4.115 0 010 5.9l-8.706 8.537a.274.274 0 000 .393l1.788 1.754a.823.823 0 010 1.18.863.863 0 01-1.203 0l-1.788-1.753a1.92 1.92 0 010-2.754l8.706-8.538a2.47 2.47 0 000-3.54l-.05-.049a2.588 2.588 0 00-3.607-.003l-7.172 7.034-.002.002-.098.097a.863.863 0 01-1.204 0 .823.823 0 010-1.18l7.273-7.133a2.47 2.47 0 00-.003-3.537z M14.485 4.703a.823.823 0 000-1.18.863.863 0 00-1.204 0l-7.119 6.982a4.115 4.115 0 000 5.9 4.314 4.314 0 006.016 0l7.12-6.982a.823.823 0 000-1.18.863.863 0 00-1.204 0l-7.119 6.982a2.588 2.588 0 01-3.61 0 2.47 2.47 0 010-3.54l7.12-6.982z";

type PluginSummary = { plugin: string; on: number; total: number };

/** "44 tools", or "12 of 44 tools" when some are off in MCP settings. */
function toolsLine(on: number, total: number) {
  if (total === 0) return "no tools";
  return on === total ? plural(total, "tool") : `${on} of ${total} tools`;
}

/**
 * One source in the thread popover (Paper "Agents popover" row): a 48 px row whose top
 * line is [mark] [name] [state word] [thread switch] and whose mono detail hangs under
 * the name. Only the switch is a control; the row's fill follows the pointer to it.
 */
function ThreadSource(props: {
  icon: string;
  name: string;
  detail: string;
  /** Reaches agents in this thread: the name takes full ink. */
  on: boolean;
  /** Signed out or failing: the mark turns amber. */
  warn?: boolean;
  state?: string;
  /** The state word is the amber one ("Signed out", "Needs attention"). */
  stateWarn?: boolean;
  children?: JSX.Element;
}) {
  return (
    <li class="flex h-12 shrink-0 flex-col justify-center rounded-sm px-3 hover:bg-hover">
      <div class="flex h-5 items-center gap-2">
        <span
          class={cn(
            "flex size-4 shrink-0 items-center justify-center",
            props.warn ? "text-warn" : props.on ? "text-ink-2" : "text-ink-3",
          )}
        >
          <Icon path={props.icon} size={14} />
        </span>
        <span class={cn("min-w-0 flex-1 truncate text-row", props.on ? "text-ink" : "text-ink-2")}>
          {props.name}
        </span>
        <Show when={props.state}>
          <span
            class={cn(
              "shrink-0 text-label font-normal",
              props.stateWarn ? "text-warn" : "text-ink-3",
            )}
          >
            {props.state}
          </span>
        </Show>
        {props.children}
      </div>
      <div class="truncate ps-6 text-data text-ink-3">{props.detail}</div>
    </li>
  );
}

/**
 * Bottom-left MCP trigger and compact popover on an open thread stage. Lists registered
 * servers and plugin tool groups with one-click switches that narrow them for this thread.
 */
export function ThreadMcpFloating(props: { threadId: string; settings: () => void }) {
  const client = useClient();
  const [open, setOpen] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [servers, setServers] = createSignal<Server[]>([]);
  const [sourceTools, setSourceTools] = createSignal<SourceTool[]>([]);

  const mcpState = useQuery(client, api.settings.state, () => ({}));
  const tools = useQuery(client, api.settings.tools, () => ({}));
  const overrides = useQuery(client, api.settings.threadOverrides, () => ({ threadId: props.threadId }));
  const live = useQuery(client, api.settings.threadActive, () => ({ threadId: props.threadId }));

  let root: HTMLDivElement | undefined;

  async function refreshRunnerSources() {
    const [listedServers, listedSources] = await Promise.all([
      client.action(api.servers.list, {}).catch(() => null),
      client.action(api.sources.list, {}).catch(() => null),
    ]);
    if (listedServers && !isFailure(listedServers)) setServers(listedServers);
    if (listedSources && !isFailure(listedSources)) setSourceTools(listedSources);
  }

  createEffect(
    () => props.threadId,
    () => {
      void refreshRunnerSources();
    },
  );

  createEffect(
    () => open(),
    (isOpen) => {
      if (!isOpen) return;
      void refreshRunnerSources();
      const onPointerDown = (event: PointerEvent) => {
        if (root && !root.contains(event.target as Node)) setOpen(false);
      };
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") setOpen(false);
      };
      document.addEventListener("pointerdown", onPointerDown);
      document.addEventListener("keydown", onKeyDown);
      return () => {
        document.removeEventListener("pointerdown", onPointerDown);
        document.removeEventListener("keydown", onKeyDown);
      };
    },
  );

  const disabledServers = createMemo(
    () => new Set((overrides.data() ?? []).filter((row) => row.kind === "server" && !row.enabled).map((row) => row.name)),
  );
  const disabledPlugins = createMemo(
    () => new Set((overrides.data() ?? []).filter((row) => row.kind === "plugin" && !row.enabled).map((row) => row.name)),
  );

  const plugins = createMemo<PluginSummary[]>(() => {
    const grouped = new Map<string, PluginSummary>();
    const entry = (plugin: string) => {
      let found = grouped.get(plugin);
      if (!found) grouped.set(plugin, (found = { plugin, on: 0, total: 0 }));
      return found;
    };
    for (const tool of tools.data() ?? []) {
      const found = entry(tool.plugin);
      found.total++;
      if (tool.enabled) found.on++;
    }
    for (const tool of sourceTools()) {
      const found = entry(tool.plugin);
      found.total++;
      if (tool.enabled) found.on++;
    }
    return [...grouped.values()].sort((a, b) => a.plugin.localeCompare(b.plugin));
  });

  const masterEnabled = () => mcpState.data()?.enabled !== false;

  // The sources agents in this thread receive, after global settings and thread switches.
  const activeServers = createMemo(() =>
    masterEnabled()
      ? servers().filter((s) => !s.off && !signedOut(s) && !disabledServers().has(s.name))
      : [],
  );
  const activePlugins = createMemo(() =>
    masterEnabled() ? plugins().filter((p) => p.on > 0 && !disabledPlugins().has(p.plugin)) : [],
  );
  const activeSourceCount = () => activeServers().length + activePlugins().length;
  const activeToolCount = () =>
    activeServers().reduce((sum, s) => sum + s.tools.on, 0) +
    activePlugins().reduce((sum, p) => sum + p.on, 0);

  const hasThreadOff = createMemo(() => disabledServers().size > 0 || disabledPlugins().size > 0);

  async function toggleSource(kind: "server" | "plugin", name: string, enabled: boolean) {
    if (busy()) return;
    setBusy(true);
    try {
      await client.mutation(api.settings.setThreadOverride, {
        threadId: props.threadId,
        kind,
        name,
        enabled,
      });
    } finally {
      setBusy(false);
    }
  }

  async function resetAll() {
    if (busy()) return;
    setBusy(true);
    try {
      await client.mutation(api.settings.clearThreadOverrides, { threadId: props.threadId });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Region.Footer>
      <div ref={(el) => (root = el)} class="relative">
        <Show when={open()}>
          <div
            role="dialog"
            aria-label="Thread MCP sources"
            data-part="thread-mcp-popover"
            class="absolute bottom-8 left-0 z-30 flex w-thread-popover flex-col rounded-md surface-card p-1 inset-ring inset-ring-edge shadow-float"
          >
            <header class="flex h-8 shrink-0 items-center gap-2 px-3">
              <span class="min-w-0 flex-1 truncate text-label text-ink-3">
                {masterEnabled()
                  ? `${plural(activeSourceCount(), "source")} in this thread`
                  : "MCP is off globally"}
              </span>
              <Show when={masterEnabled()}>
                <span class="shrink-0 text-data text-ink-3">{plural(activeToolCount(), "tool")}</span>
              </Show>
            </header>

            <ScrollArea class="max-h-thread-list">
              <Show
                when={servers().length > 0 || plugins().length > 0}
                fallback={<p class="px-3 py-2 text-row text-ink-3">No MCP sources configured yet.</p>}
              >
                <ul aria-label="Sources" class="m-0 flex list-none flex-col p-0">
                  <For each={servers()} keyed={(server) => server.name}>
                    {(server) => {
                      const isSignedOut = () => signedOut(server());
                      const failing = () => Boolean(server().lastError);
                      const globalOff = () => Boolean(server().off);
                      const threadOff = () => disabledServers().has(server().name);
                      const effectiveOn = () => masterEnabled() && !globalOff() && !isSignedOut() && !threadOff();
                      const disabled = () => busy() || !masterEnabled() || globalOff() || isSignedOut();
                      const state = () =>
                        isSignedOut() ? "Signed out"
                        : globalOff() ? "Off"
                        : threadOff() ? "Off in thread"
                        : failing() ? "Needs attention"
                        : undefined;
                      return (
                        <ThreadSource
                          icon={isSignedOut() || failing() ? glyphs.warn : glyphs.done}
                          name={server().name}
                          detail={`${server().type} · ${toolsLine(server().tools.on, server().tools.total)}`}
                          on={effectiveOn()}
                          warn={isSignedOut() || failing()}
                          state={state()}
                          stateWarn={isSignedOut() || (failing() && !globalOff() && !threadOff())}
                        >
                          <Show when={!isSignedOut() && !globalOff()}>
                            <Switch
                              aria-label={`Toggle ${server().name} in this thread`}
                              checked={!threadOff() && masterEnabled()}
                              disabled={disabled()}
                              onCheckedChange={(on) => void toggleSource("server", server().name, on)}
                            />
                          </Show>
                        </ThreadSource>
                      );
                    }}
                  </For>
                  <For each={plugins()} keyed={(group) => group.plugin}>
                    {(group) => {
                      const globalOff = () => group().on === 0;
                      const threadOff = () => disabledPlugins().has(group().plugin);
                      const effectiveOn = () => masterEnabled() && !globalOff() && !threadOff();
                      const disabled = () => busy() || !masterEnabled() || globalOff();
                      return (
                        <ThreadSource
                          icon={glyphs.plugin}
                          name={group().plugin}
                          detail={`plugin · ${toolsLine(group().on, group().total)}`}
                          on={effectiveOn()}
                          state={globalOff() ? "Off" : threadOff() ? "Off in thread" : undefined}
                        >
                          <Show when={!globalOff()}>
                            <Switch
                              aria-label={`Toggle ${group().plugin} in this thread`}
                              checked={!threadOff() && masterEnabled()}
                              disabled={disabled()}
                              onCheckedChange={(on) => void toggleSource("plugin", group().plugin, on)}
                            />
                          </Show>
                        </ThreadSource>
                      );
                    }}
                  </For>
                </ul>
              </Show>
            </ScrollArea>

            <footer class="flex h-8 shrink-0 items-center gap-2 px-1">
              <Show when={hasThreadOff() && masterEnabled()}>
                <Button variant="ghost" size="sm" disabled={busy()} onClick={() => void resetAll()}>
                  All on
                </Button>
              </Show>
              <Button
                variant="ghost"
                size="sm"
                class="ms-auto"
                onClick={() => {
                  setOpen(false);
                  props.settings();
                }}
              >
                MCP settings →
              </Button>
            </footer>
          </div>
        </Show>

        <button
          type="button"
          data-part="thread-mcp-trigger"
          aria-label="MCP sources for this thread"
          aria-expanded={open() ? "true" : "false"}
          onClick={() => setOpen((current) => !current)}
          class={
            open()
              ? "flex h-6 items-center gap-2 rounded-sm bg-selected px-2 text-ink"
              : "flex h-6 items-center gap-2 rounded-sm px-2 text-ink-3 transition-colors hover:bg-hover hover:text-ink"
          }
        >
          <span class="relative flex items-center">
            <Icon path={MCP_ICON} size={12} />
            <Show when={live.data()}>
              <span
                aria-label="MCP active"
                class="absolute -top-1 -right-1 h-[6px] w-[6px] rounded-full bg-added"
              />
            </Show>
          </span>
          <span class="text-data">{activeSourceCount()}</span>
        </button>
      </div>
    </Region.Footer>
  );
}
