import { waitFor } from "@testing-library/dom";
import { render } from "@solidjs/web";
import { expect, test } from "vitest";
import { TokamaqClient, type ClientTransport, type Id, type JsonValue } from "@tokamaq/sdk";
import { ClientContext } from "@tokamaq/sdk/solid";
import type { MessageProps } from "plugin:chat/client";
import { ReplyText } from "../src/client/ui/reply-text";
import { SteeredBody } from "../src/client/ui/turn-steers";

test("a live steer stays between the old and new text while the producer is ahead", async () => {
  const turnId = "ai/turns:a";
  const turn = { _id: turnId, replyId: "reply", agent: { id: "fake", name: "Echo" }, sender: { name: "Sam" }, steers: ["verify"], segmented: true };
  const props = {
    threadId: "chat/threads:one", message: { _id: turn.replyId, status: "streaming", parts: [] },
  } as unknown as MessageProps;
  const workspace: ClientTransport = {
    query: async () => null, mutation: async () => null,
    subscribe(name, _args, emit) {
      const value = name === "ai/turns:replies" ? [turn] : name === "ai/turns:exchanges" ? [{ assistant: "edited A", user: "verify", createdAt: 1 }] : { key: turnId, producer: "mac", version: 1, value: "edited A" };
      queueMicrotask(() => emit({ value }));
      return () => {};
    },
  };
  const client = new TokamaqClient(workspace, {
    action: async () => null,
    runner: {
      ...workspace, device: async () => "mac", action: async () => null,
      subscribe(name, _args, emit) {
        expect(name).toBe("ai/output:active");
        queueMicrotask(() => emit({ value: { key: turnId, writer: "ai/output:a", version: 2, value: "edited A test passed" } }));
        return () => {};
      },
    },
  });
  const root = document.createElement("div");
  const dispose = render(() => (
    <ClientContext value={client}>
      <SteeredBody {...props} />
    </ClientContext>
  ), root);
  try {
    await waitFor(() => expect(Array.from(root.querySelector("[data-part=body]")!.children, (piece) => piece.querySelector("p")?.textContent))
      .toEqual(["edited A", "verify", "test passed"]));
  } finally { dispose(); }
});

test("the producer renders ahead of acknowledgement but never shows a rejected final chunk", async () => {
  const turnId = "ai/turns:t" as Id<"turns">;
  const props = { message: { status: "streaming", parts: [] } } as unknown as MessageProps;
  const workspace = new Map<string, (value: JsonValue) => void>();
  const runner = new Map<string, (value: JsonValue) => void>();
  const transport = (subscribers: typeof workspace): ClientTransport => ({
    query: async () => null,
    mutation: async () => null,
    subscribe(name, args, emit) {
      expect(args).toEqual({ turnId });
      subscribers.set(name, (value) => emit({ value }));
      return () => { subscribers.delete(name); };
    },
  });
  const client = new TokamaqClient(transport(workspace), {
    action: async () => null,
    runner: { ...transport(runner), device: async () => "mac", action: async () => null },
  });
  const root = document.createElement("div");
  const dispose = render(() => (
    <ClientContext value={client}>
      <ReplyText turnId={turnId} reply={props}>{(text) => <span>{text()}</span>}</ReplyText>
    </ClientContext>
  ), root);
  try {
    await waitFor(() => expect(workspace.has("ai/turns:output")).toBe(true));
    const shared = workspace.get("ai/turns:output")!;
    shared({ key: turnId, producer: "mac", version: 0, value: "" });
    await waitFor(() => expect(runner.has("ai/output:active")).toBe(true));
    runner.get("ai/output:active")!({ key: turnId, writer: "ai/output:t", version: 2, value: "Hello world" });
    await waitFor(() => expect(root.textContent).toBe("Hello world"));
    shared({ key: turnId, producer: "mac", version: 1, value: "Hello" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(root.textContent).toBe("Hello world");
    shared({ key: turnId, version: 1, value: "Hello" });
    await waitFor(() => expect(root.textContent).toBe("Hello"));
    expect(runner.size).toBe(0);
    shared(null);
    await waitFor(() => expect(root.textContent).toBe(""));
  } finally {
    dispose();
  }
});
