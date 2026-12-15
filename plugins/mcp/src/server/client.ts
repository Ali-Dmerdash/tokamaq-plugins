import { runner, fail, pluginOnly, v } from "@tokamaq/sdk";

const unavailable = () => fail("CallerPluginUnavailable", {
  reason: "This Runner does not identify the calling plugin. Registered servers cannot be shared with plugins yet.",
});

export const listTools = pluginOnly(runner.action({
  args: { server: v.string() },
  handler: unavailable,
}));

export const callTool = pluginOnly(runner.action({
  args: { server: v.string(), tool: v.string(), args: v.any() },
  handler: unavailable,
}));
