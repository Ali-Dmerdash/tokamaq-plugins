import { runner, provide } from "@tokamaq/sdk";
import { turnHooks, type TurnInfo } from "plugin:ai/contracts";

// Static MCP guidance lives in the MCP server's `initialize.instructions` so it
// never pollutes user messages. This hook is reserved for event-driven notices.
export const mcpTurnHooks = provide(turnHooks, {
  note: runner.action({
    handler: async (_ctx, _turn: TurnInfo) => undefined,
  }),
});
