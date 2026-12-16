import { createEffect, createMemo, createSignal, type Accessor } from "solid-js";
import { isFailure, type AuthContext, type TokamaqClient } from "@tokamaq/sdk";
import { useClient, useQuery } from "@tokamaq/sdk/client";
import { api, type Thread } from "./api";
import { runnerFailureMessage } from "./runner-failure";
import { showNotice } from "./state";

/** Only the local window joins a path to the server's thread metadata. */
export function useThreadList(caller?: Accessor<AuthContext | undefined>) {
  const client = useClient();
  const threads = useQuery(api.threads.list, () => ({}));
  const bindings = useQuery(api["folder-data"].list, () => ({}));
  const pending = useQuery(api.threads.pendingCleanup, () => ({}));
  createEffect(
    () => !!pending()?.length,
    (queued) => {
      if (!queued) return;
      let active = true;
      let timer: ReturnType<typeof setTimeout>;
      async function clean() {
        try {
          const warnings = await client.action(api.threads.cleanupPending, {});
          if (!isFailure(warnings) && warnings.length) showNotice(warnings.join(" "));
        } catch {
          // Unavailable Runners keep their path-free cleanup requests until acknowledgement.
        } finally {
          if (active) timer = setTimeout(clean, 3000);
        }
      }
      timer = setTimeout(clean, 500);
      return () => { active = false; clearTimeout(timer); };
    },
  );
  return createMemo<Thread[] | undefined>(() => {
    const auth = caller?.();
    const rows = bindings();
    const local = new Map(rows?.map((link) => [link.threadId, link]));
    return threads()?.map((thread) => {
      const row = local.get(thread._id);
      if (!row) {
        if (rows && auth && thread.createdBy === auth.user.id && thread.folderDevice &&
            thread.folderDevice !== auth.device.id) return { ...thread, canAttachLocal: true };
        return thread;
      }
      return { ...thread, folder: { kind: row.kind, path: row.path }, folderOrigin: row.origin };
    });
  });
}

export function recentFolders(threads: readonly Thread[] | undefined) {
  const paths = new Set<string>();
  for (const { folder, folderOrigin } of threads ?? []) {
    if (folder?.kind === "chosen") paths.add(folderOrigin ?? folder.path);
    if (paths.size >= 3) break;
  }
  return [...paths];
}

export async function startLocalThread(client: TokamaqClient, text: string, path: string, scope: Thread["scope"] = { surface: "chat" }) {
  const result = await client.action(api.folders.startLocal, { text, path, scope });
  if (isFailure(result)) throw new Error(runnerFailureMessage(result.kind, "Chat", "The Runner couldn’t open this folder."));
  return result;
}

// A surface claims its explicit scope and can recognize pre-scope rows.
// If the plugin is absent, its history remains accessible in Chat.
type Surface = { name: string; legacy: (thread: Thread) => boolean };
const [surfaces, setSurfaces] = createSignal<Surface[]>([], { ownedWrite: true });

export function registerThreadSurface(name: string, legacy: Surface["legacy"]) {
  const entry = { name, legacy };
  setSurfaces((list) => [...list, entry]);
  return () => setSurfaces((list) => list.filter((item) => item !== entry));
}

export function chatThreads(threads: Thread[]) {
  const claimed = new Set(threads.filter((thread) => surfaces().some((surface) =>
    thread.scope ? thread.scope.surface === surface.name : surface.legacy(thread),
  )).map((thread) => thread._id));
  return threads.filter((thread) => !claimed.has(thread._id) &&
    !(thread.parentThreadId && claimed.has(thread.parentThreadId)));
}
