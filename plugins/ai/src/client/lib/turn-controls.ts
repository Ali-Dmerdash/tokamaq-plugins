import { isFailure, type Id, type TokamaqClient } from "@tokamaq/sdk";
import { state } from "@tokamaq/sdk/client";
import { onDraftSubmit, type DraftSubmission } from "plugin:chat/client";
import type { TurnView } from "../../server/_functions";
import { errorText } from "../../shared/turn-shared";
import { api, notice, reasonLine, unavailable } from "./agents";
import { threadChoices, toStored } from "./choices";
import { runLocalTurn } from "./local-turn";
import { windowAction } from "./window-actions";

const localMessages = state<ReadonlyMap<string, number>>(new Map());

export function isLocalTurn(turn: { messageId: string } | null | undefined) {
  return !!turn && localMessages().has(turn.messageId);
}

function track(messageId: string, delta: number) {
  localMessages.set((current) => {
    const next = new Map(current);
    const count = (next.get(messageId) ?? 0) + delta;
    if (count > 0) next.set(messageId, count);
    else next.delete(messageId);
    return next;
  });
}

/** Track actions this window admitted so other windows on the same device only get Stop. */
export async function runWindowTurn(client: TokamaqClient, input: Parameters<typeof runLocalTurn>[1]) {
  track(input.messageId, 1);
  try {
    return await runLocalTurn(client, input);
  } finally {
    track(input.messageId, -1);
  }
}

export const threadActiveTurn = state<TurnView | null>(null);

export function activeFor(threadId: string | undefined) {
  const turn = threadActiveTurn();
  return turn?.threadId === threadId ? turn : null;
}

/** Intercept drafts when the caller can run the thread's agent on this device. */
export function onTurnDraft(
  client: TokamaqClient,
  threadId: () => string,
  canRun: () => boolean,
  senderId: () => string,
) {
  return onDraftSubmit(async (draft) => {
    if (draft.threadId !== threadId()) return false;
    return canRun() && submit(client, draft, senderId());
  });
}

async function submit(
  client: TokamaqClient,
  { threadId, text, intent }: DraftSubmission,
  senderId: string,
) {
  const holder = await client.query(api.turns.pending, { threadId });
  if (!holder) return false;
  notice.set(undefined);
  if (holder.state !== "queued" && holder.sender.id === senderId && intent === "steer") {
    const result = await windowAction(client, api.run.steer, { turnId: holder._id, text });
    if (isFailure(result)) {
      if (result.kind === "EmptySteer") return false;
      if (result.kind === "NoSteerHandler")
        throw new Error("This agent doesn't accept follow-ups during a turn. Use Cmd+Enter to queue.");
      if (result.kind !== "NotRunning") throw new Error(reasonLine(result.kind, ""));
      if (!(await client.query(api.turns.pending, { threadId }))) return false;
      throw new Error("This turn is running in another window or is ending.");
    }
    if (result.error) throw new Error(`The agent could not receive the steer: ${result.error}`);
  } else await enqueueTurn(client, threadId, text);
  return true;
}

export async function enqueueTurn(client: TokamaqClient, threadId: string, text: string, ahead = false) {
  // A queued turn keeps the thread's choices as they are now.
  const picked = await threadChoices(client, threadId, false);
  if (!picked) throw new Error("Choose an agent before queuing a message.");
  const problem = unavailable(picked.agent);
  if (problem) throw new Error(problem);
  const { model, ...settings } = toStored(picked);
  await client.mutation(api.turns.enqueue, {
    threadId,
    text,
    model: model ?? "default",
    ...settings,
    ...(ahead && { ahead }),
  });
}

export async function stopTurn(client: TokamaqClient, turnId: Id<"turns">, local: boolean) {
  try {
    if (!local) {
      await client.mutation(api.turns.stop, { turnId });
      return;
    }
    const result = await windowAction(client, api.run.stop, { turnId });
    // A turn that is only saving its after work has already finished; Stop has nothing to say.
    if (isFailure(result)) {
      if (result.kind !== "NotRunning") notice.set(reasonLine(result.kind, ""));
      else if (!("finishing" in result.data))
        notice.set("This turn is running in another window or has ended.");
    }
  } catch (cause) {
    notice.set(`The turn could not stop: ${errorText(cause)}`);
  }
}

export async function forceStopTurn(client: TokamaqClient, turnId: Id<"turns">) {
  try {
    const result = await windowAction(client, api.run.forceStop, { turnId });
    if (isFailure(result))
      notice.set(
        result.kind === "NotRunning"
          ? "This turn is running in another window or has ended."
          : result.kind === "TooEarly"
            ? "Still stopping…"
            : reasonLine(result.kind, ""),
      );
  } catch (cause) {
    notice.set(`The turn could not stop: ${errorText(cause)}`);
  }
}
