import type { JSX } from "@solidjs/web";
import { CollapsiblePanel } from "@ui-sdk/solid/collapsible";

/**
 * A collapsible's panel that grows open to its measured height and shrinks
 * closed, fading as it goes (ui-sdk measures `--collapsible-panel-height`).
 * The kit's `Collapsible.Panel` only fades; this is the same ui-sdk panel with
 * the turn's own calm motion. With reduced motion it opens and closes at once.
 * Like the kit's panel it leaves the page while closed, and its reads with it.
 */
export function MotionPanel(props: { children: JSX.Element }): JSX.Element {
  return (
    <CollapsiblePanel class="h-(--collapsible-panel-height) overflow-hidden data-starting-style:h-0 data-starting-style:opacity-0 data-ending-style:h-0 data-ending-style:opacity-0 motion-safe:transition-all motion-safe:duration-200">
      {props.children}
    </CollapsiblePanel>
  );
}
