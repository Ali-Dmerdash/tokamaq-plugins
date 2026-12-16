import { screen, waitFor, within } from "@testing-library/dom";
import userEvent from "@testing-library/user-event";
import { render } from "@solidjs/web";
import { expect, test } from "vitest";
import { TokamaqClient, type ClientTransport, type JsonValue, type LocalTransport } from "@tokamaq/sdk";
import { ClientContext } from "@tokamaq/sdk/solid";
import { RegionOutlet, RegionProvider } from "@tokamaq/sdk/client";
import { ThreadMcpFloating } from "../../src/client/thread-popover";

const threadId = "chat/threads:test";

type Override = { kind: "server" | "plugin"; name: string; enabled: boolean };

const http = (name: string, on: number, total: number, extra: Record<string, JsonValue> = {}) => ({
  name, type: "http", url: `https://${name}.example/mcp`, auth: "none", connection: "ready",
  hasClientId: false, hasSecrets: false, lastError: null, off: false, tools: { on, total }, ...extra,
});
const pluginTools = (plugin: string, on: number, off = 0) =>
  Array.from({ length: on + off }, (_, index) => ({ plugin, name: `${plugin}__tool_${index}`, enabled: index < on }));

const twoServers = [http("firecrawl", 44, 44), http("paper", 40, 49)];
const twoPlugins = [...pluginTools("ai", 8), ...pluginTools("chat", 14)];

/** Mounts the popover over an in-memory server that keeps this thread's overrides. */
function mount(options: {
  servers?: JsonValue[];
  tools?: JsonValue[];
  overrides?: Override[];
  enabled?: boolean;
  live?: boolean;
} = {}) {
  let overrides = options.overrides ?? [];
  const overrideListeners = new Set<(event: { value: JsonValue }) => void>();
  const mutations: { name: string; args: JsonValue }[] = [];
  const opened: string[] = [];
  const values: Record<string, () => JsonValue> = {
    "mcp/settings:state": () => ({ enabled: options.enabled ?? true }),
    "mcp/settings:tools": () => options.tools ?? twoPlugins,
    "mcp/settings:threadOverrides": () => overrides,
    "mcp/settings:threadActive": () => options.live ?? false,
  };
  const publish = () => {
    for (const listener of overrideListeners) listener({ value: overrides });
  };
  const connection = new TokamaqClient({
    subscribe(name: string, _args: JsonValue, listener: (event: { value: JsonValue }) => void) {
      const read = values[name];
      if (!read) throw new Error("Unexpected subscription: " + name);
      queueMicrotask(() => listener({ value: read() }));
      if (name !== "mcp/settings:threadOverrides") return () => {};
      overrideListeners.add(listener);
      return () => overrideListeners.delete(listener);
    },
    async mutation(name: string, args: JsonValue) {
      mutations.push({ name, args });
      const change = args as Override & { threadId: string };
      if (name === "mcp/settings:setThreadOverride") {
        overrides = overrides.filter((row) => row.kind !== change.kind || row.name !== change.name);
        if (!change.enabled) overrides = [...overrides, { kind: change.kind, name: change.name, enabled: false }];
      } else if (name === "mcp/settings:clearThreadOverrides") {
        overrides = [];
      } else {
        throw new Error("Unexpected mutation: " + name);
      }
      publish();
      return null;
    },
  } as unknown as ClientTransport, {
    // Registered servers and plugin tool sources are read from this device's Runner.
    runner: {
      async action(name: string) {
        if (name === "mcp/servers:list") return options.servers ?? twoServers;
        if (name === "mcp/sources:list") return [];
        throw new Error("Unexpected action: " + name);
      },
    },
  } as unknown as LocalTransport);
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(
    () => (
      <ClientContext value={connection}>
        <RegionProvider>
          <RegionOutlet name="footer" />
          <ThreadMcpFloating threadId={threadId} settings={() => opened.push("settings")} />
        </RegionProvider>
      </ClientContext>
    ),
    root,
  );
  return {
    mutations,
    opened,
    close: () => {
      // The builder keeps a render's signals in window state, so an open popover would
      // still be open at the next mount: close it the way a person does.
      if (screen.queryByRole("dialog")) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      dispose();
      root.remove();
    },
  };
}

async function openPopover(user: ReturnType<typeof userEvent.setup>) {
  const trigger = await screen.findByRole("button", { name: "MCP sources for this thread" });
  await user.click(trigger);
  return { trigger, dialog: await screen.findByRole("dialog", { name: "Thread MCP sources" }) };
}

const row = (dialog: HTMLElement, name: string) =>
  within(dialog)
    .getAllByRole("listitem")
    .find((item) => within(item).queryByText(name, { exact: true }))!;

test("the popover lists servers then plugins, each with its kind and tool count", async () => {
  const mounted = mount();
  try {
    const user = userEvent.setup();
    const { trigger, dialog } = await openPopover(user);
    await within(dialog).findByText("firecrawl");

    expect(within(trigger).getByText("4")).not.toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    within(dialog).getByText("4 sources in this thread");
    // 44 + 40 from the servers, 8 + 14 from the plugins.
    within(dialog).getByText("106 tools");

    const names = within(within(dialog).getByRole("list", { name: "Sources" }))
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(names).toEqual([
      "firecrawlhttp · 44 tools",
      "paperhttp · 40 of 49 tools",
      "aiplugin · 8 tools",
      "chatplugin · 14 tools",
    ]);
    for (const name of ["firecrawl", "paper", "ai", "chat"]) {
      const toggle = within(dialog).getByRole("switch", { name: `Toggle ${name} in this thread` });
      expect(toggle.getAttribute("aria-checked")).toBe("true");
    }
    expect(within(dialog).queryByRole("button", { name: "All on" })).toBeNull();
  } finally {
    mounted.close();
  }
});

test("a switch narrows the source for this thread only, and All on clears it", async () => {
  const mounted = mount();
  try {
    const user = userEvent.setup();
    const { trigger, dialog } = await openPopover(user);
    const paper = await within(dialog).findByRole("switch", { name: "Toggle paper in this thread" });

    await user.click(paper);
    await waitFor(() => expect(paper.getAttribute("aria-checked")).toBe("false"));
    expect(mounted.mutations).toEqual([
      { name: "mcp/settings:setThreadOverride", args: { threadId, kind: "server", name: "paper", enabled: false } },
    ]);
    within(row(dialog, "paper")).getByText("Off in thread");
    within(dialog).getByText("3 sources in this thread");
    within(dialog).getByText("66 tools");
    expect(within(trigger).getByText("3")).not.toBeNull();

    // The keyboard reaches the next switch in order and toggles it.
    paper.focus();
    await user.tab();
    const ai = within(dialog).getByRole("switch", { name: "Toggle ai in this thread" });
    expect(document.activeElement).toBe(ai);
    await user.keyboard(" ");
    await waitFor(() => expect(ai.getAttribute("aria-checked")).toBe("false"));
    expect(mounted.mutations[1]).toEqual({
      name: "mcp/settings:setThreadOverride",
      args: { threadId, kind: "plugin", name: "ai", enabled: false },
    });

    await user.click(within(dialog).getByRole("button", { name: "All on" }));
    await waitFor(() => expect(paper.getAttribute("aria-checked")).toBe("true"));
    expect(mounted.mutations[2]).toEqual({ name: "mcp/settings:clearThreadOverrides", args: { threadId } });
    within(dialog).getByText("4 sources in this thread");
    expect(within(dialog).queryByRole("button", { name: "All on" })).toBeNull();
    expect(within(dialog).queryByText("Off in thread")).toBeNull();
  } finally {
    mounted.close();
  }
});

test("sources that settings hold back say why and offer no thread switch", async () => {
  const mounted = mount({
    servers: [
      http("linear", 0, 0, { auth: "oauth", connection: "not-connected" }),
      http("sentry", 0, 12, { off: true }),
      http("notes", 5, 5, { lastError: "The server closed the connection." }),
    ],
    tools: [...pluginTools("code", 0, 9), ...pluginTools("chat", 14)],
  });
  try {
    const user = userEvent.setup();
    const { dialog } = await openPopover(user);
    await within(dialog).findByText("linear");

    within(row(dialog, "linear")).getByText("Signed out");
    expect(within(row(dialog, "linear")).queryByRole("switch")).toBeNull();
    within(row(dialog, "linear")).getByText("http · no tools");

    within(row(dialog, "sentry")).getByText("Off");
    expect(within(row(dialog, "sentry")).queryByRole("switch")).toBeNull();
    within(row(dialog, "sentry")).getByText("http · 0 of 12 tools");

    within(row(dialog, "notes")).getByText("Needs attention");
    expect(within(row(dialog, "notes")).getByRole("switch").getAttribute("aria-checked")).toBe("true");

    within(row(dialog, "code")).getByText("Off");
    expect(within(row(dialog, "code")).queryByRole("switch")).toBeNull();

    within(dialog).getByText("2 sources in this thread");
    within(dialog).getByText("19 tools");
  } finally {
    mounted.close();
  }
});

test("with MCP off globally every switch is off and locked", async () => {
  const mounted = mount({ enabled: false, overrides: [{ kind: "plugin", name: "ai", enabled: false }] });
  try {
    const user = userEvent.setup();
    const { trigger, dialog } = await openPopover(user);
    await within(dialog).findByText("firecrawl");
    await within(dialog).findByText("MCP is off globally");

    expect(within(trigger).getByText("0")).not.toBeNull();
    expect(within(dialog).queryByText(/tools$/, { selector: "header *" })).toBeNull();
    for (const toggle of within(dialog).getAllByRole("switch")) {
      expect(toggle.getAttribute("aria-checked")).toBe("false");
      expect(toggle.hasAttribute("disabled") || toggle.getAttribute("aria-disabled") === "true").toBe(true);
    }
    expect(within(dialog).queryByRole("button", { name: "All on" })).toBeNull();
    expect(mounted.mutations).toEqual([]);
  } finally {
    mounted.close();
  }
});

test("MCP settings closes the popover and opens settings; Escape and a click outside close it", async () => {
  const mounted = mount({ servers: [], tools: [] });
  try {
    const user = userEvent.setup();
    let { trigger, dialog } = await openPopover(user);
    within(dialog).getByText("No MCP sources configured yet.");

    await user.click(within(dialog).getByRole("button", { name: "MCP settings →" }));
    expect(mounted.opened).toEqual(["settings"]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    await user.click(trigger);
    await screen.findByRole("dialog", { name: "Thread MCP sources" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(trigger);
    await screen.findByRole("dialog", { name: "Thread MCP sources" });
    await user.click(document.body);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mounted.opened).toEqual(["settings"]);
  } finally {
    mounted.close();
  }
});

test("the trigger shows a live dot while the thread has an open MCP session", async () => {
  const mounted = mount({ live: true });
  try {
    const trigger = await screen.findByRole("button", { name: "MCP sources for this thread" });
    await within(trigger).findByLabelText("MCP active");
  } finally {
    mounted.close();
  }
});
