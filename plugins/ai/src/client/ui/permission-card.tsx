import { errorText } from "../../shared/turn-shared";
import { For, Show, createEffect, createSignal, onCleanup } from "solid-js";
import type { JSX } from "@solidjs/web";
import { useClient, useShortcuts } from "@tokamaq/sdk/client";
import { Button, Icon, Kbd } from "@tokamaq/ui";
import type { ComposerProps } from "plugin:chat/client";
import type { Answer } from "../../contracts";
import { lockIcon } from "../lib/icons";
import { answers, questionFor, sendAnswer, stillAsked } from "../lib/questions";

const expiredLine = "This question expired when the app quit.";

/** Cards on screen now: with focus on no field, keys go to a card only when it is the one shown. */
let shown = 0;

// Ignore digits briefly so typing in the prompt cannot answer a new question by accident.
const DIGIT_GRACE_MS = 500;

/**
 * The permission question on the composer, as an amber "Needs you" band above
 * the prompt (Paper "Flow · AI turns & delegation", artboard 3): the lock,
 * "Claude wants to run" and the command in mono, then the answers with their
 * keys showing, Cancel 4, Decline 3, Always allow this session 2 and Approve 1
 * as the one dark button. It eases in from just below.
 * Shown only to the sender, on the device that runs the turn
 * (`turns:questions`), while their turn waits.
 */
export function PermissionCard(props: ComposerProps): JSX.Element {
  const client = useClient();
  const question = () => questionFor(props.threadId);
  const [sending, setSending] = createSignal(false);
  /** Why the shown question can no longer be answered here, with that question's id. */
  const [problem, setProblem] = createSignal<{ id: string; line: string } | undefined>();
  const stuck = () => {
    const current = problem();
    return current && current.id === question()?.id ? current.line : undefined;
  };

  // A question from before the app quit is on the row but no longer in this window: say so at once.
  let shortcutsReadyAt = 0;
  createEffect(question, (asked) => {
    if (!asked) return;
    shortcutsReadyAt = performance.now() + DIGIT_GRACE_MS;
    void stillAsked(client, asked).then(
      (held) => held || setProblem({ id: asked.id, line: expiredLine }),
      (cause: unknown) => setProblem({ id: asked.id, line: errorText(cause) }),
    );
  });

  async function reply(answer: Answer): Promise<void> {
    const asked = question();
    if (!asked || sending() || stuck()) return;
    setSending(true);
    try {
      if (!(await sendAnswer(client, asked, answer))) setProblem({ id: asked.id, line: expiredLine });
    } catch (cause) {
      setProblem({ id: asked.id, line: errorText(cause) });
    } finally {
      setSending(false);
    }
  }

  let root: HTMLElement | undefined;
  shown++;
  onCleanup(() => shown--);
  /**
   * Keys 1 to 4 answer this card when focus is in its composer (the prompt,
   * the card) or on no field while it is the only card shown. A field that
   * already holds text keeps its digit: the shortcut declines the key.
   */
  const shortcuts = useShortcuts();
  answers.forEach((choice, index) =>
    onCleanup(
      shortcuts.registerShortcut(String(index + 1), () => {
        if (!question() || stuck() || !root || performance.now() < shortcutsReadyAt) return false;
        const composer = root.closest('[data-part="top"]')?.parentElement ?? root;
        const focus = document.activeElement;
        const mine = focus && focus !== document.body ? composer.contains(focus) : shown === 1;
        if (!mine || typing(focus)) return false;
        void reply(choice.answer);
        return true;
      }),
    ),
  );

  return (
    <Show when={question()}>
      {(asked) => (
        <div
          ref={(element: HTMLDivElement) => (root = element)}
          role="group"
          aria-label="Permission question"
          data-part="needs-you"
          class="flex flex-col rounded-sm bg-warn-tint inset-ring inset-ring-warn/15 py-1 ps-3 pe-1 motion-safe:transition-all motion-safe:duration-300 starting:translate-y-1 starting:opacity-0"
        >
          <div class="flex h-8 min-w-0 items-center gap-2 pe-2">
            <Icon path={lockIcon} class="size-4 shrink-0 text-warn" />
            <span class="shrink-0 text-row font-medium text-ink">
              {asked().agent} wants to {asked().action}
            </span>
            <code class="min-w-0 flex-1 truncate text-data text-ink">{asked().subject}</code>
          </div>
          <Show when={!stuck()} fallback={<span class="ps-6 pe-3 pb-2 text-label text-ink-3">{stuck()}</span>}>
            <div class="flex flex-wrap items-center justify-end gap-1 pb-1">
              <For each={shownAnswers}>
                {(choice) => (
                  <Button
                    variant={choice.key === 1 ? "primary" : choice.key === 4 ? "ghost" : "outline"}
                    disabled={sending()}
                    aria-keyshortcuts={String(choice.key)}
                    onClick={() => void reply(choice.answer)}
                  >
                    {choice.label} <Kbd keys={String(choice.key)} />
                  </Button>
                )}
              </For>
            </div>
          </Show>
        </div>
      )}
    </Show>
  );
}

/**
 * The answers as the band shows them, the quietest first and Approve last
 * (Paper artboard 3): Cancel 4, Decline 3, Always allow this session 2,
 * Approve 1. Each keeps its key from `answers`.
 */
const shownAnswers = answers.map((choice, index) => ({ ...choice, key: index + 1 })).reverse();

/** True when keys go into text the person is writing: a field or editor that already holds text. */
function typing(target: Element | null): boolean {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return target.value !== "";
  return target instanceof HTMLElement && target.isContentEditable && (target.textContent ?? "") !== "";
}
