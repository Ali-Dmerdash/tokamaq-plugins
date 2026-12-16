import { managed } from "./managed.mjs";
import { environment } from "./environment.mjs";
import { setTimeout as delay } from "node:timers/promises";
import { daytona } from "./daytona.mjs";
import { execute } from "./job.mjs";
const {
  TOKAMAQ_PUBLIC_URL,
  TOKAMAQ_SANDBOX_WORKER_KEY: key,
  DAYTONA_API_KEY: apiKey,
  DAYTONA_SNAPSHOT: snapshot,
} = process.env;
const endpoint = new URL("/plugins/sandbox/worker", TOKAMAQ_PUBLIC_URL);
if (
  !key ||
  key.length < 32 ||
  (endpoint.protocol !== "https:" && endpoint.hostname !== "127.0.0.1")
)
  throw Error("Invalid coordinator configuration");
const provider = "daytona";
const choices = [
  ...new Set(
    [snapshot, ...(process.env.DAYTONA_SNAPSHOTS ?? "").split(",")]
      .map((name) => name?.trim())
      .filter(Boolean),
  ),
];
function coordinator() {
  const vault = process.env.TOKAMAQ_SANDBOX_VAULT;
  if (vault) return managed(vault, send, daytona);
  if (!apiKey || !choices.length) throw Error("Set DAYTONA_API_KEY and DAYTONA_SNAPSHOT.");
  return environment(
    new Map(choices.map((name) => [name, daytona({ apiKey, snapshot: name })])),
    send,
  );
}
const sync = coordinator();
async function send(body, grant) {
  const res = await fetch(endpoint, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + key,
      ...(grant ? { "Tokamaq-Caller-Grant": grant } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw Error();
  return res.json();
}
for (;;) {
  try {
    const current = await sync();
    if (!current?.driver) {
      await delay(5000);
      continue;
    }
    const identity = { provider, revision: current.revision, generation: current.generation };
    const ticket = await send({ command: "claim", ...identity });
    if (ticket && current.driver) {
      const { id, grant, lease } = ticket;
      const heartbeat = setInterval(async () => {
        await send({ command: "heartbeat", ...identity }).catch(() => {});
        await sync().catch(() => {});
      }, 30000);
      try {
        await execute(current.driver, (command, message) =>
          send({ command, id, lease, message }, grant),
        );
      } finally {
        clearInterval(heartbeat);
      }
    }
  } catch {
    console.error("Sandbox coordinator request failed.");
  }
  await delay(5000);
}
