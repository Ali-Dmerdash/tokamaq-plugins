import { render } from "@solidjs/web";
import { Show, createSignal, flush } from "solid-js";
import { ClientContext } from "@tokamaq/sdk/solid";
import { TokamaqClient, type AuthContext, type JsonValue } from "@tokamaq/sdk";
import { useThreadList } from "plugin:chat/client";
import { expect, test, vi } from "vitest";
import { BranchChip } from "../src/client/ui/thread-header";

test("the owner explicitly binds their second device, then the same button adds extra repos", async () => {
  const threadId = "chat/threads:shared";
  const picked = vi.fn<() => Promise<string | null>>().mockResolvedValueOnce(null)
    .mockResolvedValueOnce("/local").mockResolvedValueOnce("/extra");
  vi.stubGlobal("tokamaqChooseProjectFolder", picked);
  const remoteWrite = vi.fn(async () => { throw new Error("paths must not go to the server"); });
  let publish!: (rows: JsonValue[]) => void;
  const mutations: unknown[] = [];
  const client = new TokamaqClient({
    query: async () => null, mutation: remoteWrite, action: remoteWrite,
    subscribe(name, _input, emit) {
      emit({ value: name === "chat/threads:list"
        ? [{ _id: threadId, title: "Shared", createdBy: "creator", folderDevice: "original", localFolder: "chosen" }]
        : [] });
      return () => {};
    },
  }, {
    action: remoteWrite,
    runner: {
      device: async () => "second",
      query: async () => null,
      mutation: async (name, args) => { mutations.push([name, args]); return null; },
      async action(name, args) {
        if (name === "chat/folders:attach") {
          mutations.push([name, args]);
          publish([{ threadId, kind: "chosen", path: "/local" }]);
        }
        return null;
      },
      subscribe(name, _args, emit) {
        if (name === "chat/folder-data:list") publish = (rows) => emit({ value: rows });
        emit({ value: [] });
        return () => {};
      },
    },
  });
  const [user, setUser] = createSignal("member");
  function Header() {
    const threads = useThreadList((): AuthContext => ({
      user: { id: user(), name: "Test", role: "member" },
      device: { id: "second", name: "This Runner" },
    }));
    return <Show when={threads()?.[0]}>{(thread) => (
      <BranchChip thread={thread()} onDelete={async () => {}} onRename={async () => {}} />
    )}</Show>;
  }
  const node = document.body.appendChild(document.createElement("div"));
  const button = () => node.querySelector<HTMLButtonElement>('[aria-label="Attach repository"]');
  const stop = render(() => <ClientContext value={client}><Header /></ClientContext>, node);
  try {
    flush();
    expect(button()).toBeNull();
    setUser("creator");
    await vi.waitFor(() => { flush(); expect(button()).not.toBeNull(); });
    expect(mutations).toEqual([]);
    button()!.click();
    await Promise.resolve();
    expect(mutations).toEqual([]);
    button()!.click();
    await vi.waitFor(() => { flush(); expect(mutations).toEqual([["chat/folders:attach", { threadId, path: "/local" }]]); });
    button()!.click();
    await vi.waitFor(() => { flush(); expect(mutations[1]).toEqual(["code/repo-data:attach", { threadId, path: "/extra" }]); });
    expect(remoteWrite).not.toHaveBeenCalled();
  } finally {
    stop();
    node.remove();
    vi.unstubAllGlobals();
  }
});
