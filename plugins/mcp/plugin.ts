import { definePlugin } from "@tokamaq/sdk";

export default definePlugin({
  id: "mcp",
  version: "0.1.1",
  name: "MCP",
  description: "Give agents access to approved Tokamaq tools.",
  depends: ["ai"],
  optional: ["chat", "code"],
  maintenance: "sessions:sweep",
  permissions: ["functions:list", "functions:call", "caller-grants:manage"],
});
