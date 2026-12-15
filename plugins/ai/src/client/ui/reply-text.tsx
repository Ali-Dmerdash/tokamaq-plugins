import { Show, type Accessor } from "solid-js";
import type { JSX } from "@solidjs/web";
import { published, type Id } from "@tokamaq/sdk";
import { useClient, useQuery } from "@tokamaq/sdk/client";
import { Markdown, messageText, type MessageProps } from "plugin:chat/client";
import { api } from "../../server/_generated/api";
import { useTurn } from "../lib/replies";

/** Mount a single narrow subscription while Chat's message is streaming.
 * The transport resolves the producing device and switches versions. */
function LiveText(props: {
  turnId: Id<"turns">;
  render: (text: Accessor<string>) => JSX.Element;
}) {
  const text = useQuery(published(api.output.active, api.turns.output), () => ({ turnId: props.turnId }));
  return props.render(() => text() ?? "");
}

export function ReplyText(props: {
  reply: MessageProps;
  turnId?: Id<"turns">;
  children: (text: Accessor<string>) => JSX.Element;
}) {
  return (
    <Show
      when={props.reply.message.status === "streaming" && props.turnId}
      fallback={props.children(() => messageText(props.reply.message))}
    >
      {(id) => <LiveText turnId={id()} render={props.children} />}
    </Show>
  );
}

export function StreamingText(props: MessageProps) {
  const turn = useTurn(useClient(), props);
  return (
    <ReplyText reply={props} turnId={turn()?._id}>
      {(text) => <Markdown text={text()} streaming />}
    </ReplyText>
  );
}
