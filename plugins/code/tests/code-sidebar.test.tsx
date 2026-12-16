import { render } from "@solidjs/web";
import type { Id } from "@tokamaq/sdk";
import { createSignal, flush } from "solid-js";
import { expect, test, vi } from "vitest";
import type { Thread } from "plugin:chat/client";
import { CodeSidebar } from "../src/client/ui/code-sidebar";
import type { ProjectGroup, SavedProject } from "../src/shared/project-groups";

const id = (name: string) => `chat/threads:${name}` as Id<"threads">;

function thread(name: string, title: string, extra: Partial<Thread> = {}): Thread {
  return {
    _id: id(name),
    title,
    // Half a minute inside the "5m" step, so the row's age does not depend on when the test starts.
    updatedAt: Date.now() - 5.5 * 60_000,
    folder: { kind: "chosen", path: "/dev/tokamaq" },
    ...extra,
  } as Thread;
}

const projects: SavedProject[] = [
  { _id: "p1", name: "Tokamaq", badge: "TK", color: "purple", repos: ["/dev/tokamaq", "/dev/tokamaq-plugins"] },
  { _id: "p2", name: "torca", badge: "TO", color: "teal", repos: ["/dev/torca"] },
];

function mount(threads: Thread[], current?: Id<"threads">) {
  const [open, setOpen] = createSignal(current);
  const onSelectThread = vi.fn((threadId: Id<"threads">) => setOpen(threadId));
  const onNewThreadInProject = vi.fn((_group: ProjectGroup<Thread>) => {});
  const node = document.body.appendChild(document.createElement("div"));
  const stop = render(
    () => (
      <CodeSidebar
        projects={projects}
        threads={threads}
        currentThreadId={open()}
        onSelectThread={onSelectThread}
        onNewThreadInProject={onNewThreadInProject}
        onCreateProject={async () => {}}
      />
    ),
    node,
  );
  flush();
  const button = (name: string | RegExp) =>
    [...node.querySelectorAll("button")].find((candidate) => {
      const label = candidate.getAttribute("aria-label") ?? candidate.textContent ?? "";
      return typeof name === "string" ? label === name : name.test(label);
    });
  return {
    node,
    button,
    onSelectThread,
    onNewThreadInProject,
    stop() {
      stop();
      node.remove();
    },
  };
}

test("projects carry their badge and repos, and their threads hang under them", () => {
  const sidebar = mount(
    [
      thread("a", "Code tab + grouping"),
      thread("b", "Drop OAuth loopback"),
      thread("c", "Release notes", { folder: undefined }),
    ],
    id("a"),
  );
  try {
    const groups = [...sidebar.node.querySelectorAll('[data-part="project-group"]')];
    expect(groups.map((group) => group.getAttribute("aria-label"))).toEqual(["Tokamaq", "torca"]);
    const badge = groups[0]!.querySelector(".code-project-badge")!;
    expect(badge.textContent).toBe("TK");
    expect(badge.getAttribute("data-color")).toBe("purple");
    expect(groups[0]!.textContent).toContain("2 repos");
    // A project with no thread yet still shows, so a thread can be started in it.
    expect(groups[1]!.textContent).toContain("1 repo");

    const rows = [...groups[0]!.querySelectorAll('[data-part="thread-branch"]')];
    expect(rows).toHaveLength(2);
    expect(rows[0]!.querySelector('[aria-current="true"]')?.textContent).toContain("Code tab + grouping");
    expect(rows[0]!.textContent).toContain("5m");
    expect(sidebar.node.textContent).toContain("1 thread without a project stays in Chat");

    sidebar.button(/Drop OAuth loopback/)!.click();
    expect(sidebar.onSelectThread).toHaveBeenCalledWith(id("b"));
  } finally {
    sidebar.stop();
  }
});

test("plus starts a thread in that project and New code thread uses the open thread's project", () => {
  const sidebar = mount([thread("a", "Torca work", { folder: { kind: "chosen", path: "/dev/torca" } })], id("a"));
  try {
    sidebar.button("New thread in Tokamaq")!.click();
    expect(sidebar.onNewThreadInProject.mock.calls[0]![0].name).toBe("Tokamaq");
    sidebar.button("New code thread")!.click();
    expect(sidebar.onNewThreadInProject.mock.calls[1]![0].name).toBe("torca");
  } finally {
    sidebar.stop();
  }
});

test("folding a project hides its threads and says how many it holds", () => {
  const sidebar = mount([thread("a", "One"), thread("b", "Two")]);
  try {
    const toggle = sidebar.node.querySelector<HTMLButtonElement>('[data-part="project-group"] button[aria-expanded]')!;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    toggle.click();
    flush();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(sidebar.node.querySelectorAll('[data-part="thread-branch"]')).toHaveLength(0);
    expect(toggle.textContent).toContain("2 repos · 2 threads");
    toggle.click();
    flush();
    expect(sidebar.node.querySelectorAll('[data-part="thread-branch"]')).toHaveLength(2);
  } finally {
    sidebar.stop();
  }
});

test("a thread's agents are one line until one of them is open, then they are rows", () => {
  const sidebar = mount([
    thread("parent", "Code tab + grouping"),
    thread("api", "Project grouping API", { parentThreadId: id("parent") }),
    thread("ui", "Coding sidebar UI", { parentThreadId: id("parent") }),
  ]);
  try {
    expect(sidebar.node.querySelectorAll('[data-part="thread-branch"]')).toHaveLength(1);
    expect(sidebar.button(/^2 agents$/)).toBeDefined();
    expect(sidebar.node.querySelector('[data-part="agent-rows"]')).toBeNull();

    sidebar.onSelectThread(id("ui"));
    flush();
    const rows = sidebar.node.querySelector('[data-part="agent-rows"]')!;
    expect([...rows.querySelectorAll("button")].map((row) => row.textContent)).toEqual([
      "Project grouping API5m",
      "Coding sidebar UI5m",
    ]);
    expect(rows.querySelector('[aria-current="true"]')?.textContent).toContain("Coding sidebar UI");
    expect(sidebar.button(/^2 agents$/)).toBeUndefined();
  } finally {
    sidebar.stop();
  }
});

test("a project whose folder is gone lists its threads but offers no new thread", () => {
  const sidebar = mount([
    thread("lost", "Old work", { folder: undefined, scope: { surface: "code", projectId: "removed" } } as Partial<Thread>),
  ]);
  try {
    const group = sidebar.node.querySelector('[data-part="project-group"]')!;
    expect(group.getAttribute("aria-label")).toBe("Unlinked project");
    expect(group.textContent).toContain("1 thread");
    expect(group.textContent).toContain("Old work");
    expect(sidebar.button("New thread in Unlinked project")).toBeUndefined();
  } finally {
    sidebar.stop();
  }
});
