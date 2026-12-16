import { For, Show } from "solid-js";
import type { JSX } from "@solidjs/web";
import { Icon } from "@tokamaq/ui";
import type { Access } from "../lib/choices";
import { lockIcon } from "../lib/icons";

/**
 * The picker's value icons (Paper "Flow · Contrast + agent picker (proposal)", Picker
 * icons): one per value, shown in the picker and in the agent row. All are 14 px and
 * take the text colour, so a picked row's icon brightens with its text.
 */

/**
 * Four rising bars; a level fills its share of them, so a model with four levels fills
 * one, two, three or four. Empty bars are the text colour at 20%.
 */
export function EffortMeter(props: { effort: string; efforts: readonly string[]; class?: string }): JSX.Element {
  const filled = () => {
    const index = props.efforts.indexOf(props.effort);
    if (index === -1 || props.efforts.length === 0) return 0;
    return Math.max(1, Math.ceil(((index + 1) * 4) / props.efforts.length));
  };
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" class={`size-mark shrink-0 ${props.class ?? ""}`}>
      <For each={[0, 1, 2, 3]}>
        {(bar) => (
          <rect
            x={3 + bar * 5}
            y={15 - bar * 4}
            width="3"
            height={6 + bar * 4}
            rx="1"
            fill="currentColor"
            fill-opacity={bar < filled() ? 1 : 0.2}
          />
        )}
      </For>
    </svg>
  );
}

/** Speed is a bolt, whichever speed is picked. */
export function SpeedIcon(props: { class?: string }): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linejoin="round"
      class={`size-mark shrink-0 ${props.class ?? ""}`}
    >
      <path d="M13 3L5 13.5H11.5L10.5 21L19 10H12.5L13 3Z" />
    </svg>
  );
}

/** Full access is an open lock, Ask first a closed one. */
export function AccessIcon(props: { access: Access; class?: string }): JSX.Element {
  return (
    <Show
      when={props.access === "full"}
      fallback={<Icon path={lockIcon} size={14} class={`shrink-0 ${props.class ?? ""}`} />}
    >
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        class={`size-mark shrink-0 ${props.class ?? ""}`}
      >
        <rect x="4" y="11" width="16" height="10" rx="1" />
        <path d="M8 11V8C8 5.8 9.8 4 12 4C13.9 4 15.5 5.3 15.9 7" stroke-linecap="round" />
      </svg>
    </Show>
  );
}
