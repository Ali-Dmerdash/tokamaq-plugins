import { For, Show, createMemo, createSignal, onCleanup } from "solid-js";
import type { JSX } from "@solidjs/web";
import { Button, Kbd } from "@tokamaq/ui";
import { highlightLine, type TokenKind } from "../../lib/syntax";

/** The lines a person has selected in the code, first and last, and their text. */
export type CodeSelection = { readonly from: number; readonly to: number; readonly text: string };

/** Paper's syntax tokens ("3 · Quick File Switch & Syntax Palette"); the values are in styles.css. */
const tokenClass: Record<TokenKind, string | undefined> = {
  plain: undefined,
  keyword: "text-syntax-keyword",
  string: "text-syntax-string",
  comment: "text-syntax-comment italic",
  number: "text-syntax-number",
  type: "text-syntax-type",
};

function lineOf(node: Node | null, root: HTMLElement): HTMLElement | undefined {
  const element = node instanceof HTMLElement ? node : node?.parentElement;
  const line = element?.closest<HTMLElement>("[data-line]");
  return line && root.contains(line) ? line : undefined;
}

/**
 * A file's text as the viewer draws it (Paper "Flow · Files & Code viewer",
 * "Code"): the line number, a 12 px lane with a 2 px bar beside each changed
 * line, then the code in the syntax tokens. Lines scroll sideways together, or
 * wrap with a hanging indent. Selecting lines offers "Quote in chat" under them.
 */
export function CodeView(props: {
  readonly content: string;
  readonly language: string;
  readonly changedLines: ReadonlySet<number>;
  readonly wrap: boolean;
  readonly onSelection: (selection: CodeSelection | undefined) => void;
  readonly onQuote: () => void;
  /** The element holding the lines, for chat's highlight-then-type. */
  readonly codeRef: (element: HTMLDivElement) => void;
}): JSX.Element {
  const lines = createMemo(() => props.content.split("\n"));
  // Where the quote action sits: just under the last selected line.
  const [anchor, setAnchor] = createSignal<number | undefined>(undefined, { ownedWrite: true });
  const [dragging, setDragging] = createSignal(false, { ownedWrite: true });
  let code: HTMLDivElement | undefined;

  function readSelection() {
    const selection = document.getSelection();
    const root = code;
    if (!root || !selection || selection.isCollapsed || !selection.rangeCount) return clear();
    const range = selection.getRangeAt(0);
    const first = lineOf(range.startContainer, root);
    let last = lineOf(range.endContainer, root);
    if (!first || !last) return clear();
    // A selection that ends before a line's first character stops on the line above.
    if (range.endOffset === 0 && last !== first && range.endContainer === last) {
      last = (last.previousElementSibling as HTMLElement | null) ?? last;
    }
    const text = selection.toString().trim();
    if (!text) return clear();
    setAnchor(last.offsetTop + last.offsetHeight);
    props.onSelection({ from: Number(first.dataset.line), to: Number(last.dataset.line), text });
  }

  function clear() {
    if (anchor() === undefined) return;
    setAnchor(undefined);
    props.onSelection(undefined);
  }

  const released = () => setDragging(false);
  document.addEventListener("selectionchange", readSelection);
  document.addEventListener("pointerup", released);
  onCleanup(() => {
    document.removeEventListener("selectionchange", readSelection);
    document.removeEventListener("pointerup", released);
  });

  return (
    <div class={props.wrap ? "min-w-0" : "min-w-0 overflow-x-auto"}>
      <div
        ref={(element) => {
          code = element;
          props.codeRef(element);
        }}
        data-part="file-viewer-code"
        onPointerDown={(event) => {
          // A press on the quote action is not the start of a new selection.
          if (!(event.target as Element).closest?.('[data-part="quote-action"]')) setDragging(true);
        }}
        class={["relative pt-1 pb-3 text-code text-ink", props.wrap ? "" : "w-max min-w-full"]}
      >
        <For each={lines()}>
          {(line, index) => (
            <div data-line={index() + 1} class="flex items-baseline">
              <span class="w-8 shrink-0 text-end text-data text-ink-3 select-none">{index() + 1}</span>
              <span aria-hidden="true" class="flex w-3 shrink-0 justify-center self-stretch select-none">
                <Show when={props.changedLines.has(index() + 1)}>
                  <span data-part="changed-line" class="border-s-2 border-info" />
                </Show>
              </span>
              <span class={props.wrap ? "min-w-0 flex-1 pe-3 wrap-code" : "pe-3 whitespace-pre"}>
                <For each={highlightLine(line, props.language)}>
                  {(token) => <span class={tokenClass[token.kind]}>{token.text}</span>}
                </For>
              </span>
            </div>
          )}
        </For>

        <Show when={!dragging() && anchor() !== undefined}>
          <div
            data-part="quote-action"
            // Pressing the action must not drop the selection it is about to quote.
            onMouseDown={(event) => event.preventDefault()}
            style={{ "--quote-top": `${anchor()}px` }}
            class="absolute start-12 top-(--quote-top) z-20 mt-1 flex items-center gap-1 rounded-sm surface-card pe-2 inset-ring inset-ring-edge shadow-float select-none"
          >
            <Button variant="ghost" size="sm" onClick={() => props.onQuote()}>
              Quote in chat
            </Button>
            <Kbd keys="mod+l" />
          </div>
        </Show>
      </div>
    </div>
  );
}
