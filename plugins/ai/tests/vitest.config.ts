import { clientSurface } from "@tokamaq/build/client-surface";
import { defineConfig } from "vitest/config";
import { resolve } from "node:path";
import { windowTestConfig } from "../../../scripts/window-test-config.ts";

const ai = resolve(import.meta.dirname, "..");
const chat = resolve(ai, "../chat");
export default defineConfig(
  windowTestConfig(
    ai,
    "ai",
    {
      "plugin:chat/client": resolve(chat, "src/client/api.ts"),
      "plugin:chat/server": resolve(ai, "tests/chat-refs.ts"),
    },
    clientSurface(() => chat, () => "chat"),
  ),
);
