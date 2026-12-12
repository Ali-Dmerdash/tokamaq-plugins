import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { vaultKey } from "./managed.mjs";

const origin = new URL(process.env.TOKAMAQ_PUBLIC_URL);
if (origin.protocol !== "https:") throw Error("Hosted sandboxes require an HTTPS Space.");
const env = {
  ...process.env,
  TOKAMAQ_SANDBOX_WORKER_KEY: randomBytes(32).toString("hex"),
  TOKAMAQ_SANDBOX_VAULT: await vaultKey("/data"),
};
const server = spawn(
  "tokamaq-server",
  ["--plugins", "/opt/tokamaq/plugins", "--data", "/data/store"],
  { env, stdio: "inherit" },
);
const worker = spawn(process.execPath, ["main.mjs"], {
  env: { ...env, TOKAMAQ_PUBLIC_URL: "http://127.0.0.1:" + (env.PORT || 3000) },
  stdio: "inherit",
});
let closing = false;
function shutdown(code) {
  if (closing) return;
  closing = true;
  process.exitCode = code;
  server.kill();
  worker.kill();
}
for (const child of [server, worker]) {
  child.on("error", () => shutdown(1));
  child.on("exit", (code) => shutdown(code ?? 1));
}
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => shutdown(0));
