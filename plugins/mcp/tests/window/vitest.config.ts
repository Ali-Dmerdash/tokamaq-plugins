import { defineConfig } from "vitest/config";
import { resolve } from "node:path";
import { windowTestConfig } from "../../../../scripts/window-test-config.ts";

// The tests beside this folder run under `bun test`; only the window tests here use Vitest.
const mcp = resolve(import.meta.dirname, "../..");
const config = windowTestConfig(mcp, "mcp");
export default defineConfig({
  ...config,
  test: { ...config.test, include: ["tests/window/**/*.test.{ts,tsx}"] },
});
