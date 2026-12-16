import { CommandInput } from "@ui-sdk/solid/command";
import { For, Show, createMemo, createSignal } from "solid-js";
import type { JSX } from "@solidjs/web";
import { Command, Icon, Kbd, icons } from "@tokamaq/ui";
import type { RepoTree } from "../../../server/files";
import { ChangeMark } from "./change-mark";
import { searchFiles, type FileMatch, type Segment } from "./search";

function count(n: number, noun: string): string {
  return `${n.toLocaleString("en")} ${n === 1 ? noun : `${noun}s`}`;
}

function repoNames(repos: readonly RepoTree[]): string {
  const names = repos.map((repo) => repo.name);
  if (names.length < 2) return names[0] ?? "this thread";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * The inset "Go to file…" field over the code (Paper "Flow · Files & Code
 * viewer", artboards 1 and 3). Typing opens the quick switch under it: the
 * best matches across every attached repository, arrows to move, Enter to
 * open, Escape to clear and then to go back to the code.
 */
export function GoToFile(props: {
  readonly repos: readonly RepoTree[];
  readonly onOpen: (match: FileMatch) => void;
  /** Escape in an empty field, or a file was opened: focus goes back to the code. */
  readonly onLeave: () => void;
  readonly inputRef?: (element: HTMLInputElement) => void;
}): JSX.Element {
  const [query, setQuery] = createSignal("");
  const [focused, setFocused] = createSignal(false);
  const result = createMemo(() => searchFiles(props.repos, query()));
  const typed = () => query().trim().length > 0;
  const open = () => focused() && typed();
  const byId = createMemo(() => new Map(result().matches.map((match) => [match.id, match])));

  function choose(id: string) {
    const match = byId().get(id);
    if (!match) return;
    setQuery("");
    props.onOpen(match);
    props.onLeave();
  }

  return (
    <Command.Root
      filter={false}
      loop
      query={query()}
      onQueryChange={(next: string) => setQuery(next)}
      onAction={(value: string) => choose(value)}
      onFocusIn={() => setFocused(true)}
      onFocusOut={(event: FocusEvent) => {
        const next = event.relatedTarget;
        if (!(next instanceof Node) || !(event.currentTarget as HTMLElement).contains(next)) setFocused(false);
      }}
      class="relative min-w-0 flex-1"
    >
      <label
        data-part="go-to-file"
        class="flex h-8 cursor-text items-center gap-2 rounded-sm bg-hover px-2 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-text"
      >
        <Icon path={icons.search} size={12} class="text-ink-3" />
        <CommandInput
          ref={props.inputRef}
          aria-label="Go to file"
          placeholder="Go to file…"
          spellcheck={false}
          autocomplete="off"
          onKeyDown={(event: KeyboardEvent) => {
            if (event.key !== "Escape" || typed()) return;
            event.preventDefault();
            props.onLeave();
          }}
          class="h-full min-w-0 flex-1 border-0 bg-transparent text-data text-ink outline-none placeholder:font-sans placeholder:text-ink-3"
        />
        <Kbd keys={typed() ? "esc" : "/"} />
      </label>

      <Show when={open()}>
        <div
          data-part="file-results"
          // Keeps focus in the field while a result is pressed, so the list stays open for the click.
          onMouseDown={(event) => event.preventDefault()}
          class="absolute inset-x-0 top-full z-30 mt-1 flex max-h-results flex-col overflow-hidden rounded-md surface-card p-1 inset-ring inset-ring-edge shadow-float"
        >
          <Show
            when={result().matches.length > 0}
            fallback={
              <div role="status" class="flex flex-col gap-1 p-2">
                <p class="text-row font-medium text-ink">No file matches “{query().trim()}”</p>
                <p class="text-label font-normal text-ink-3">
                  Searched {count(result().searched, "file")} in {repoNames(props.repos)}. Ignored files are left
                  out.
                </p>
              </div>
            }
          >
            <Command.List aria-label="Matching files">
              <For each={result().matches} keyed={(match) => match.id}>
                {(match) => (
                  <Command.Item value={match().id} aria-label={`${match().path}, ${match().place[0]!.text}`}>
                    <span class="flex min-w-0 flex-1 items-baseline gap-2">
                      <Lit segments={match().name} class="shrink-0 text-data" rest="text-ink" />
                      <Lit segments={match().place} class="min-w-0 truncate text-data" rest="text-ink-3" />
                    </span>
                    <ChangeMark change={match().modified ? "modified" : undefined} />
                  </Command.Item>
                )}
              </For>
            </Command.List>
            <div class="flex h-6 shrink-0 items-center justify-between gap-3 px-2 text-data text-ink-3">
              <span role="status">
                {result().total > result().matches.length
                  ? `First ${result().matches.length} of ${count(result().total, "match")}`
                  : `${result().matches.length} of ${count(result().searched, "file")}`}
              </span>
              <span aria-hidden="true" class="flex items-center gap-3">
                <span>↑↓ move</span>
                <span>↵ open</span>
              </span>
            </div>
          </Show>
        </div>
      </Show>
    </Command.Root>
  );
}

/** A name or a path with the matched letters in full ink and medium weight. */
function Lit(props: { segments: readonly Segment[]; class: string; rest: string }): JSX.Element {
  return (
    <span class={props.class}>
      <For each={props.segments}>
        {(segment) => (
          <span class={segment.hit ? "font-medium text-ink" : props.rest}>{segment.text}</span>
        )}
      </For>
    </span>
  );
}
