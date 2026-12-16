import { createSignal, For, Show } from "solid-js";
import { isFailure } from "@tokamaq/sdk";
import { useClient, useQuery, view } from "@tokamaq/sdk/client";
import { Button, Icon, Input, Menu, ScrollArea } from "@tokamaq/ui";
import { SANDBOX_ICON } from "./thread-sandbox";
import { api, providerLabel, statusWord } from "./lib/model";

export const Sandboxes = view(
  { route: "/settings", placement: "settings", title: "Sandboxes", icon: SANDBOX_ICON },
  () => {
    const client = useClient();
    const overview = useQuery(client, api.settings.overview, () => ({}));
    const providers = useQuery(client, api.sandbox.providers, () => ({}));
    const env = () => overview.data()?.environment;
    const worker = () => providers.data()?.find((p) => p.id === "daytona");
    const [key, setKey] = createSignal("");
    const [pending, setPending] = createSignal("");
    const [connectionError, setConnectionError] = createSignal("");
    const [error, setError] = createSignal("");
    const connected = () => overview.data()?.connected;
    const external = () => !connected() && !!worker() && !!overview.data()?.online;
    async function connect() {
      if (pending() || !key().trim()) return;
      setPending("connect");
      setConnectionError("");
      try {
        const response = await client.action(api.settings.connect, { key: key().trim() });
        if (isFailure(response)) throw new Error();
        if (response === "invalid")
          setConnectionError("Daytona rejected this key. Check the key and its permissions.");
        else if (response === "unsupported")
          setConnectionError(
            "This Space needs the managed sandbox server. Switch to a Space with sandbox support.",
          );
        else if (response !== "connected")
          setConnectionError("Could not reach Daytona. Try again.");
      } catch {
        setConnectionError("Could not connect Daytona. Try again.");
      } finally {
        setKey("");
        setPending("");
      }
    }

    async function disconnect() {
      setPending("disconnect");
      setError("");
      try {
        const response = await client.mutation(api.settings.disconnect, {});
        if (isFailure(response)) throw new Error();
        if (!response) setError("Wait for active runs to finish before disconnecting.");
      } catch {
        setError("Could not disconnect Daytona.");
      } finally {
        setPending("");
      }
    }

    async function check(snapshot: string) {
      setPending("test");
      setError("");
      try {
        const saved = await client.mutation(api.settings.configure, { snapshot });
        if (isFailure(saved)) throw new Error();
      } catch {
        setError("Could not switch environments. Check for queued runs.");
      } finally {
        setPending("");
      }
    }

    async function stop(threadId: string) {
      setPending(threadId);
      setError("");
      try {
        const response = await client.action(api.sandbox.cancel, { threadId });
        if (isFailure(response)) throw new Error();
      } catch {
        setError("Could not stop the run. Try again.");
      } finally {
        setPending("");
      }
    }

    const caption = () => {
      if (!overview.data()) return "Checking connection…";
      if (connected()) {
        if (overview.data()?.local) return "Key verified · Switch to a hosted Space to run agents";
        return overview.data()?.online
          ? "Connected"
          : "Key verified · Waiting for the Space to come online";
      }
      if (!external()) return "Not connected";
      if (env()?.state === "failed") return "Daytona could not verify the snapshot.";
      if (env()?.state === "checking") return "Waiting for the worker to test the snapshot…";
      return env() ? "Connected · Snapshot verified" : "Connected";
    };
    return (
      <ScrollArea class="min-h-0 flex-1">
        <main class="mx-auto flex w-full max-w-thread flex-col gap-6 px-6 py-6">
          <section class="flex flex-col gap-3">
            <h2 class="text-row font-medium text-ink">Provider</h2>
            <div class="flex flex-col rounded-md surface-tray px-4">
              <div class="flex flex-wrap items-center justify-between gap-3 py-3">
                <div class="flex min-w-0 items-center gap-3">
                  <Icon path={SANDBOX_ICON} size={16} class="text-ink-2" />
                  <div>
                    <h3 class="text-row font-medium text-ink">Daytona</h3>
                    <p role="status" class="text-label text-ink-2">
                      {caption()}
                    </p>
                  </div>
                </div>
                <Show when={connected() && overview.data()?.manager}>
                  <Button
                    variant="outline"
                    disabled={!!pending()}
                    onClick={() => void disconnect()}
                  >
                    {pending() === "disconnect" ? "Disconnecting…" : "Disconnect"}
                  </Button>
                </Show>
              </div>
              <Show when={overview.data() && !connected() && !external()}>
                <Show
                  when={overview.data()?.manager}
                  fallback={
                    <p class="pb-3 text-row text-ink-2">Ask the Space owner to connect Daytona.</p>
                  }
                >
                  <form
                    class="flex flex-col gap-2 pb-4"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void connect();
                    }}
                  >
                    <div class="flex flex-wrap items-center gap-2">
                      <Input
                        class="min-w-0 flex-1"
                        type="password"
                        aria-label="Daytona API key"
                        placeholder="Daytona API key"
                        autocomplete="off"
                        disabled={!!pending()}
                        value={key()}
                        onInput={(event) => setKey(event.currentTarget.value)}
                      />
                      <Button type="submit" disabled={!key().trim() || !!pending()}>
                        {pending() === "connect" ? "Connecting…" : "Connect"}
                      </Button>
                    </div>
                    <p class="text-label text-ink-2">
                      Connect in a hosted Space to run agents. Members share your Daytona account’s
                      usage. Connecting doesn’t start a sandbox.
                    </p>
                  </form>
                </Show>
              </Show>
              <Show when={external() && env()}>
                {(current) => (
                  <div class="flex flex-wrap items-center justify-between gap-2 border-t border-edge py-2 text-row text-ink">
                    <span>Environment</span>
                    <Show
                      when={
                        overview.data()?.manager &&
                        (current().choices.length > 1 ||
                          !current().choices.includes(current().snapshot))
                      }
                      fallback={<span class="text-data">{current().snapshot}</span>}
                    >
                      <Menu.Root onAction={(value) => void check(value)}>
                        <Menu.Trigger variant="ghost" disabled={Boolean(pending())}>
                          <span class="inline-flex max-w-dialog items-center gap-2">
                            <span class="truncate">{current().snapshot}</span>
                            <Icon size={14} path="M5 8L12 15L19 8L20.4 9.4L12 17.8L3.6 9.4Z" />
                          </span>
                        </Menu.Trigger>
                        <Menu.Content>
                          <For each={current().choices}>
                            {(name) => <Menu.Item value={name}>{name}</Menu.Item>}
                          </For>
                        </Menu.Content>
                      </Menu.Root>
                    </Show>
                  </div>
                )}
              </Show>
            </div>
            <Show
              when={
                (!external() && !connected() && connectionError()) ||
                error() ||
                overview.error()?.message ||
                providers.error()?.message
              }
            >
              {(message) => (
                <p role="alert" class="text-row text-removed">
                  {message()}
                </p>
              )}
            </Show>
          </section>
          <section class="flex flex-col gap-2">
            <h2 class="text-row font-medium text-ink">Your active runs</h2>
            <For
              each={overview.data()?.jobs ?? []}
              fallback={
                <p class="text-row text-ink-2">
                  No active runs. Open a thread after a completed turn and choose Sandbox in the
                  footer.
                </p>
              }
            >
              {(job) => (
                <div class="flex items-center justify-between gap-3 border-t border-edge py-2">
                  <div class="min-w-0">
                    <p class="truncate text-row text-ink">{job.title}</p>
                    <p class="truncate text-label text-ink-2">
                      {statusWord(job.status)} · {job.model} ·{" "}
                      {providerLabel(job.provider, providers.data() ?? [])}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    disabled={Boolean(pending()) || job.status === "cancelling"}
                    onClick={() => void stop(job.threadId)}
                  >
                    Stop
                  </Button>
                </div>
              )}
            </For>
          </section>
        </main>
      </ScrollArea>
    );
  },
);
