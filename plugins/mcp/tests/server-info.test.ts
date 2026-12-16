import { expect, test } from "bun:test";
import { visible } from "../src/server/server-info";
import type { Registration } from "../src/server/registration-store";

const server = {
  name: "remote", type: "http", auth: "oauth", scope: "personal", revision: "r1",
  url: "https://example.com/mcp", lastError: "Connect this server in MCP settings first.",
} as const satisfies Registration;

test("failed tool discovery before sign-in keeps Connect available", () => {
  expect(visible(server)).toMatchObject({ connection: "not-connected", lastError: server.lastError });
  const pending = { hash: "hash", state: "state", verifier: "verifier", expiresAt: Date.now() + 60000 };
  expect(visible({ ...server, oauth: { pending } })).toMatchObject({ connection: "connecting" });
});

test("an upstream error with saved tokens still allows a retry", () => {
  const tokens = { access_token: "fixture", token_type: "Bearer" };
  expect(visible({ ...server, lastError: "Unavailable", oauth: { tokens } })).toMatchObject({ connection: "needs-attention" });
});
