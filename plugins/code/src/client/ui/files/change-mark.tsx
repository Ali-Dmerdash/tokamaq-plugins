import { Show } from "solid-js";
import type { JSX } from "@solidjs/web";

/** How a file differs from the last commit. Git's status tells them apart; the tree only knows "modified" today. */
export type Change = "modified" | "added";

const marks: Record<Change, { letter: string; word: string; tone: string }> = {
  modified: { letter: "M", word: "Modified", tone: "text-info" },
  added: { letter: "A", word: "Added", tone: "text-added" },
};

/**
 * The letter at the end of a file row (Paper "Flow · Files & Code viewer"): M
 * in the info blue, A in the added green. The lane keeps its 12 px when empty,
 * so names and letters line up down the tree.
 */
export function ChangeMark(props: { readonly change: Change | undefined }): JSX.Element {
  return (
    <span class="w-3 shrink-0 text-center text-data">
      <Show when={props.change}>
        {(change) => (
          <span role="img" aria-label={marks[change()].word} class={marks[change()].tone}>
            {marks[change()].letter}
          </span>
        )}
      </Show>
    </span>
  );
}
