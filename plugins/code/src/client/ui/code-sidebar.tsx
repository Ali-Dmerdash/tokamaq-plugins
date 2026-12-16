import { For, Show, createMemo, createSignal, onCleanup } from "solid-js";
import type { JSX } from "@solidjs/web";
import type { Id } from "@tokamaq/sdk";
import { state } from "@tokamaq/sdk/client";
import { Button, Dialog, Icon, Input, Menu, Row, ScrollArea, icons } from "@tokamaq/ui";
import { ThreadStatusSlot, projectFolderPicker, type Thread } from "plugin:chat/client";
import {
  badgeForName,
  basenameOf,
  groupCodeThreads,
  normalizePath,
  type GroupedThread,
  type ProjectColor,
  type ProjectGroup,
  type SavedProject,
} from "../../shared/project-groups";

const COLOR_OPTIONS: readonly ProjectColor[] = ["purple", "teal", "blue", "amber", "rose", "green"];

// Remix Icon 4.9.1 (Apache-2.0): chat-3-line, as on the rail's Chat tab.
const CHAT_ICON =
  "M10 3H14C18.4183 3 22 6.58172 22 11C22 15.4183 18.4183 19 14 19V22.5C9 20.5 2 17.5 2 11C2 6.58172 5.58172 3 10 3ZM12 17H14C17.3137 17 20 14.3137 20 11C20 7.68629 17.3137 5 14 5H10C6.68629 5 4 7.68629 4 11C4 14.61 6.46208 16.9656 12 19.4798V17Z";

/** The projects a person folded; kept while the window is open, across tabs. */
const foldedProjects = state<readonly string[]>([]);

/** A thread's age at the end of its row, as in Chat: now, 5m, 3h, 2d, 1w. */
function age(time: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - time) / 60000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  if (minutes < 10080) return `${Math.floor(minutes / 1440)}d`;
  return `${Math.floor(minutes / 10080)}w`;
}

function plural(n: number, singular: string): string {
  return `${n} ${n === 1 ? singular : `${singular}s`}`;
}

export interface CodeSidebarProps {
  readonly projects: readonly SavedProject[];
  readonly threads: readonly Thread[];
  readonly currentThreadId: Id<"threads"> | undefined;
  readonly onSelectThread: (threadId: Id<"threads">) => void;
  readonly onNewThreadInProject: (group: ProjectGroup<Thread>) => void;
  readonly onCreateProject: (input: {
    name: string;
    badge: string;
    color: ProjectColor;
    repos: string[];
  }) => Promise<void>;
}

/**
 * Code's sidebar (Paper "Flow · Code workspace + multi-harness", "projects
 * with badges"): each project under its two-letter badge, its threads hanging
 * from it on thin connectors, newest first. A thread's status is the live icon
 * AI draws in Chat's list. A thread that spawned agents carries a second line;
 * it opens the list of them, and unfolds into rows while one of them is open.
 */
export function CodeSidebar(props: CodeSidebarProps): JSX.Element {
  const [creating, setCreating] = createSignal(false);
  const [now, setNow] = createSignal(Date.now(), { ownedWrite: true });
  const timer = setInterval(() => setNow(Date.now()), 60_000);
  onCleanup(() => clearInterval(timer));

  const grouped = createMemo(() => groupCodeThreads(props.projects, props.threads));
  const isFolded = (id: string) => foldedProjects().includes(id);
  const toggleFold = (id: string) =>
    foldedProjects.set((folded) => (folded.includes(id) ? folded.filter((other) => other !== id) : [...folded, id]));

  /** "New code thread" starts where the person is working: the open thread's project, else the newest. */
  function newThread() {
    const groups = grouped().groups.filter((group) => group.repos.length > 0);
    const current = groups.find((group) =>
      group.threads.some(
        (entry) =>
          entry.thread._id === props.currentThreadId ||
          entry.children.some((child) => child._id === props.currentThreadId),
      ),
    );
    const target = current ?? groups[0];
    if (target) props.onNewThreadInProject(target);
    else setCreating(true);
  }

  return (
    <nav aria-label="Code projects" class="flex min-h-0 flex-1 flex-col gap-1">
      <Row as="button" lead={<Icon path={icons.add} />} onClick={newThread}>
        New code thread
      </Row>

      <div class="flex h-8 shrink-0 items-center justify-between ps-2 pe-1">
        <h2 class="text-label text-ink-3">Projects</h2>
        <Button variant="ghost" size="sm" icon={icons.add} label="New project" onClick={() => setCreating(true)} />
      </div>

      <ScrollArea class="min-h-0 flex-1" label="Projects">
        <div class="flex flex-col gap-3 pb-2">
          <For each={grouped().groups} keyed={(group) => group.id}>
            {(group) => (
              <section aria-label={group().name} data-part="project-group" class="flex flex-col">
                <div class="flex items-center gap-1">
                  <Row
                    as="button"
                    class="flex-1"
                    aria-expanded={isFolded(group().id) ? "false" : "true"}
                    title={group().repos.map(basenameOf).join(", ")}
                    lead={<ProjectBadge badge={group().badge} color={group().color} />}
                    onClick={() => toggleFold(group().id)}
                  >
                    <span class="font-medium text-ink">{group().name}</span>
                    <span class="ps-2 text-label font-normal text-ink-3">
                      {[
                        group().repos.length ? plural(group().repos.length, "repo") : "",
                        isFolded(group().id) || !group().repos.length ? plural(group().threads.length, "thread") : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </Row>
                  {/* An unlinked project has no folder to start a thread in. */}
                  <Show when={group().repos.length > 0}>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={icons.add}
                      label={`New thread in ${group().name}`}
                      onClick={() => props.onNewThreadInProject(group())}
                    />
                  </Show>
                </div>

                <Show when={!isFolded(group().id)}>
                  <div class="flex flex-col ps-4">
                    <For each={group().threads} keyed={(entry) => entry.thread._id}>
                      {(entry, index) => (
                        <CodeThreadRow
                          entry={entry()}
                          isLast={index() === group().threads.length - 1}
                          currentThreadId={props.currentThreadId}
                          now={now()}
                          onSelect={props.onSelectThread}
                        />
                      )}
                    </For>
                  </div>
                </Show>
              </section>
            )}
          </For>

          <Show when={grouped().groups.length === 0}>
            <div class="flex flex-col gap-1 px-2 py-1">
              <p class="text-row text-ink-2">No projects yet</p>
              <p class="text-label font-normal text-ink-3">
                A project groups one or more repositories. Its threads run with all of them attached.
              </p>
            </div>
          </Show>
        </div>
      </ScrollArea>

      <Show when={grouped().chatOnlyCount > 0}>
        <p class="flex h-8 shrink-0 items-center gap-2 px-2 text-label font-normal text-ink-3">
          <Icon path={CHAT_ICON} size={14} />
          <span class="min-w-0 truncate">
            {plural(grouped().chatOnlyCount, "thread")} without a project {grouped().chatOnlyCount === 1 ? "stays" : "stay"} in
            Chat
          </span>
        </p>
      </Show>

      <NewProjectDialog open={creating()} onOpenChange={setCreating} onCreate={props.onCreateProject} />
    </nav>
  );
}

/** A project's two letters on its hue (the hue and its theme values are in styles.css). */
function ProjectBadge(props: { badge: string; color: ProjectColor }): JSX.Element {
  return (
    <span
      aria-hidden="true"
      data-color={props.color}
      class="code-project-badge flex size-avatar shrink-0 items-center justify-center rounded-xs text-initial"
    >
      {props.badge}
    </span>
  );
}

/** The line from the project's badge down to a thread: a tee, or an elbow on the last one. */
function Connector(props: { last: boolean }): JSX.Element {
  return (
    <span aria-hidden="true" class="relative w-4 shrink-0">
      <Show
        when={props.last}
        fallback={
          <>
            <span class="absolute inset-y-0 start-0 border-s border-edge" />
            <span class="absolute start-0 top-4 w-3 border-t border-edge" />
          </>
        }
      >
        <span class="absolute start-0 top-0 h-4 w-3 rounded-es-sm border-s border-b border-edge" />
      </Show>
    </span>
  );
}

function CodeThreadRow(props: {
  readonly entry: GroupedThread<Thread>;
  readonly isLast: boolean;
  readonly currentThreadId: Id<"threads"> | undefined;
  readonly now: number;
  readonly onSelect: (threadId: Id<"threads">) => void;
}): JSX.Element {
  const thread = () => props.entry.thread;
  const children = () => props.entry.children;
  const selected = () => props.currentThreadId === thread()._id;
  /** While one of its agents is open, the thread shows them all, so the open one is in view. */
  const childOpen = () => children().some((child) => child._id === props.currentThreadId);

  return (
    <div data-part="thread-branch" class="flex">
      <Connector last={props.isLast} />
      <div class="flex min-w-0 flex-1 flex-col">
        <Row
          as="button"
          selected={selected()}
          aria-current={selected() ? "true" : undefined}
          lead={<ThreadStatusSlot thread={thread()} now={props.now} />}
          trail={age(thread().updatedAt, props.now)}
          onClick={() => props.onSelect(thread()._id)}
        >
          {thread().title}
        </Row>

        <Show when={children().length > 0 && !childOpen()}>
          <Menu.Root onAction={(value: string) => props.onSelect(value as Id<"threads">)}>
            <Menu.Trigger
              variant="ghost"
              size="sm"
              class="ms-6 self-start"
              lead={
                <span class="flex items-center gap-1 *:empty:hidden">
                  <For each={children().slice(0, 4)} keyed={(child) => child._id}>
                    {(child) => <ThreadStatusSlot thread={child()} now={props.now} />}
                  </For>
                </span>
              }
            >
              {plural(children().length, "agent")}
            </Menu.Trigger>
            <Menu.Content class="max-w-fold">
              <Menu.Group>
                <Menu.GroupLabel>Spawned by this thread</Menu.GroupLabel>
                <For each={children()} keyed={(child) => child._id}>
                  {(child) => (
                    <Menu.Item value={child()._id}>
                      <ThreadStatusSlot thread={child()} now={props.now} />
                      <span class="min-w-0 flex-1 truncate">{child().title}</span>
                      <span class="shrink-0 ps-2 text-data text-ink-3">{age(child().updatedAt, props.now)}</span>
                    </Menu.Item>
                  )}
                </For>
              </Menu.Group>
            </Menu.Content>
          </Menu.Root>
        </Show>

        <Show when={childOpen()}>
          <div data-part="agent-rows" class="flex flex-col ps-4">
            <For each={children()} keyed={(child) => child._id}>
              {(child) => (
                <Row
                  as="button"
                  selected={props.currentThreadId === child()._id}
                  aria-current={props.currentThreadId === child()._id ? "true" : undefined}
                  lead={<ThreadStatusSlot thread={child()} now={props.now} />}
                  trail={age(child().updatedAt, props.now)}
                  onClick={() => props.onSelect(child()._id)}
                >
                  {child().title}
                </Row>
              )}
            </For>
          </div>
        </Show>
      </div>
    </div>
  );
}

function NewProjectDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreate: CodeSidebarProps["onCreateProject"];
}): JSX.Element {
  const [name, setName] = createSignal("");
  const [badge, setBadge] = createSignal("");
  const [color, setColor] = createSignal<ProjectColor>("purple");
  const [repos, setRepos] = createSignal<string[]>([]);
  const [path, setPath] = createSignal("");
  const [error, setError] = createSignal<string>();
  const [saving, setSaving] = createSignal(false);
  const picker = projectFolderPicker();
  const shownBadge = () => (badge().trim() || badgeForName(name() || "Project")).slice(0, 2).toUpperCase();

  function addRepo(raw: string) {
    const folder = normalizePath(raw);
    if (!folder) return;
    setRepos((list) => (list.includes(folder) ? list : [...list, folder]));
    if (!name().trim()) setName(basenameOf(folder));
    setPath("");
    setError(undefined);
  }

  async function browse() {
    const picked = await picker?.();
    if (picked) addRepo(picked);
  }

  async function submit(event: Event) {
    event.preventDefault();
    if (saving()) return;
    // A path still in the field counts: the person typed it and pressed Create.
    const folders = path().trim() ? [...new Set([...repos(), normalizePath(path())])] : repos();
    if (!name().trim()) return setError("Give the project a name.");
    if (!folders.length) return setError("Add at least one repository folder.");
    setError(undefined);
    setSaving(true);
    try {
      await props.onCreate({ name: name().trim(), badge: badge().trim(), color: color(), repos: folders });
      props.onOpenChange(false);
      setName("");
      setBadge("");
      setRepos([]);
      setPath("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the project.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Dialog.Backdrop />
      <Dialog.Content>
        <Dialog.Title>New project</Dialog.Title>
        <Dialog.Description>
          A project groups one or more repositories. Its threads run with all of them attached.
        </Dialog.Description>
        <form onSubmit={(event) => void submit(event)} class="flex flex-col gap-4">
          <div class="flex min-w-0 gap-2">
            <label class="flex min-w-0 flex-1 flex-col gap-1">
              <span class="text-label text-ink-2">Name</span>
              <Input value={name()} placeholder="Tokamaq" onInput={(event) => setName(event.currentTarget.value)} />
            </label>
            <label class="flex w-16 shrink-0 flex-col gap-1">
              <span class="text-label text-ink-2">Badge</span>
              <Input
                mono
                value={badge()}
                maxlength={2}
                placeholder={shownBadge()}
                onInput={(event) => setBadge(event.currentTarget.value.toUpperCase())}
              />
            </label>
          </div>

          <div class="flex flex-col gap-1">
            <span id="code-project-color" class="text-label text-ink-2">
              Color
            </span>
            <div role="radiogroup" aria-labelledby="code-project-color" class="flex items-center gap-2">
              <For each={COLOR_OPTIONS}>
                {(option) => (
                  <button
                    type="button"
                    role="radio"
                    aria-label={option}
                    aria-checked={color() === option ? "true" : "false"}
                    data-color={option}
                    onClick={() => setColor(option)}
                    class="code-project-badge flex size-6 cursor-pointer items-center justify-center rounded-xs text-initial focus-ring aria-checked:outline-2 aria-checked:outline-offset-2 aria-checked:outline-edge-strong"
                  >
                    {shownBadge()}
                  </button>
                )}
              </For>
            </div>
          </div>

          <div class="flex flex-col gap-1">
            <span class="text-label text-ink-2">Repositories</span>
            <Show when={repos().length > 0}>
              <ul aria-label="Repositories in this project" class="flex flex-col">
                <For each={repos()}>
                  {(repo) => (
                    <li class="flex h-8 items-center gap-2 ps-3 pe-1">
                      <span class="shrink-0 text-row text-ink">{basenameOf(repo)}</span>
                      <span title={repo} class="min-w-0 flex-1 truncate text-data text-ink-3">
                        {repo}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={icons.close}
                        label={`Remove ${basenameOf(repo)}`}
                        onClick={() => setRepos((list) => list.filter((other) => other !== repo))}
                      />
                    </li>
                  )}
                </For>
              </ul>
            </Show>
            <div class="flex min-w-0 items-center gap-2">
              <Input
                mono
                class="min-w-0 flex-1"
                aria-label="Repository folder"
                value={path()}
                placeholder="Paste a folder path"
                onInput={(event) => setPath(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || !path().trim()) return;
                  event.preventDefault();
                  addRepo(path());
                }}
              />
              <Show when={picker}>
                <Button onClick={() => void browse()}>Choose folder…</Button>
              </Show>
            </div>
          </div>

          <Show when={error()}>
            {(message) => (
              <p role="alert" class="text-label text-removed">
                {message()}
              </p>
            )}
          </Show>

          <div class="flex justify-end gap-2">
            <Dialog.Close variant="ghost" type="button">
              Cancel
            </Dialog.Close>
            <Button variant="primary" type="submit" disabled={saving()}>
              Create project
            </Button>
          </div>
        </form>
      </Dialog.Content>
    </Dialog.Root>
  );
}
