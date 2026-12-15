import { fail, isFailure, type MachineFailure, type TokamaqClient } from "@tokamaq/sdk";
import { state } from "@tokamaq/sdk/client";
import { createSignal, onCleanup, untrack } from "solid-js";

/** The change-card predicate runs before a card can mount and use the client context. */
export const windowClient = state<TokamaqClient | undefined>(undefined);

export function rememberClient(client: TokamaqClient): void {
  if (untrack(windowClient) !== client) queueMicrotask(() => windowClient.set(client));
}

/** A thread id can be visible on multiple devices with different local checkouts. */
export function runnerCache<T>(create: () => T) {
  const values = new WeakMap<TokamaqClient, { epoch: number; value: T }>();
  return (client: TokamaqClient): T => {
    const current = values.get(client);
    if (current?.epoch === client.cacheEpoch) return current.value;
    const value = create();
    values.set(client, { epoch: client.cacheEpoch, value });
    return value;
  };
}

export function useRunnerEpoch(client: TokamaqClient) {
  const [epoch, setEpoch] = createSignal(client.cacheEpoch, { ownedWrite: true });
  onCleanup(client.onCacheReset(() => setEpoch(client.cacheEpoch)));
  return epoch;
}

type Availability = "unknown" | "available" | "missing";

function runnerGate() {
  const [missing, setMissing] = createSignal(false, { ownedWrite: true });
  const gate = {
    availability: "unknown" as Availability,
    missing,
    probe: undefined as Promise<void> | undefined,
    setAvailability(value: Availability) {
      gate.availability = value;
      setMissing(value === "missing");
    },
  };
  return gate;
}

const gateFor = runnerCache(runnerGate);

export function runnerMissing(client: TokamaqClient): boolean {
  return gateFor(client).missing();
}

const noMachine = fail("noMachine", null);

/** Only one action probes an unknown Runner. The queued actions share its availability result. */
export async function onRunner<T>(client: TokamaqClient, ask: () => Promise<T>): Promise<T | MachineFailure> {
  const gate = gateFor(client);
  while (gate.probe) await gate.probe;
  const availability = gate.availability;
  if (availability === "missing") return noMachine;

  const result = Promise.resolve()
    .then(ask)
    .then((value) => {
      if (isFailure(value) && value.kind === "noMachine") {
        gate.setAvailability("missing");
      } else if (gate.availability === "unknown") {
        gate.setAvailability("available");
      }
      return value;
    });
  if (availability === "unknown") {
    const settled = () => {
      gate.probe = undefined;
    };
    gate.probe = result.then(settled, settled);
  }
  return result;
}

/** A visible window gets one new probe after a missing Runner, even if several features wake. */
export function watchRunnerFocus(client: TokamaqClient, refresh?: () => void): () => void {
  const wake = () => {
    if (document.hidden) return;
    const gate = gateFor(client);
    if (gate.availability === "missing") gate.setAvailability("unknown");
    refresh?.();
  };
  window.addEventListener("focus", wake);
  document.addEventListener("visibilitychange", wake);
  return () => {
    window.removeEventListener("focus", wake);
    document.removeEventListener("visibilitychange", wake);
  };
}
