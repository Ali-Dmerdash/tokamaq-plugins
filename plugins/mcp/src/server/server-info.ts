import type { Registration } from "./registration-store";

type Connection = "connected" | "connecting" | "not-connected" | "needs-attention" | "ready";

function counts(server: Registration) {
  const denied = new Set(server.denied);
  const known = new Set([...Object.keys(server.grants ?? {}), ...denied]);
  const on = server.off ? 0 : Object.keys(server.grants ?? {}).filter((name) => !denied.has(name)).length;
  const changed = (server.changed ?? []).filter((name) => !denied.has(name)).length;
  return { on, total: known.size, changed };
}

function connectionOf(server: Registration): Connection {
  if (server.type !== "http" || server.auth !== "oauth") return "ready";
  if (server.oauth?.pending && server.oauth.pending.expiresAt > Date.now()) return "connecting";
  if (!server.oauth?.tokens) return "not-connected";
  return server.lastError ? "needs-attention" : "connected";
}

export function visible(server: Registration) {
  const info = { lastError: server.lastError ?? null, off: Boolean(server.off), tools: counts(server) };
  return server.type === "http"
    ? { ...info, name: server.name, type: server.type, url: server.url, auth: server.auth, connection: connectionOf(server),
        hasClientId: Boolean(server.oauth?.clientId), hasSecrets: Boolean(server.bearer) }
    : { ...info, name: server.name, type: server.type, command: server.command, args: server.args,
        hasSecrets: Object.keys(server.env).length > 0 };
}
