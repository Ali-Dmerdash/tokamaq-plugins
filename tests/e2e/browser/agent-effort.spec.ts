import { cp, mkdtemp, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import { api as ai } from "../../../plugins/ai/src/server/_generated/api";
import { api as chat } from "../../../plugins/chat/src/server/_generated/api";
import { agentChip, expectAgentOptions, pickAgentOption } from "./agent-picker";
import { asDesktop } from "./desktop";
import { out } from "./screen-capture";

test("the picker upgrades fixed variants and keeps each model's effort across reloads", async ({ browser }) => {
  test.skip(process.platform === "win32", "The fixture uses a Unix CLI shim");
  const base = process.env.TOKAMAQ_PLUGIN_DIR!;
  const plugins = await mkdtemp(join(dirname(base), "agent-effort-"));
  for (const id of ["chat", "ai", "code"])
    await cp(join(base, id), join(plugins, id), { recursive: true });
  await cp(join(process.env.TOKAMAQ_E2E_EXTRA_PLUGINS!, "antigravity"), join(plugins, "antigravity"), { recursive: true });
  const context = await browser.newContext();
  try {
    const desk = await asDesktop(context, { plugins });
    await writeFile(join(desk.bin, "agy"), `#!/bin/sh
[ "$1" = models ] || exit 1
cat <<'MODELS'
gemini-4-neon-low\tGemini 4 Neon (Low)
gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)
gemini-4-carbon-low\tGemini 4 Carbon (Low)
gemini-4-carbon-high\tGemini 4 Carbon (High)
MODELS
`, { mode: 0o700 });
    const client = await desk.connect();
    await client.action(ai.agents.setClient, { agentId: "antigravity", client: "own" });
    const { threadId } = await client.action(chat.folders.startLocal, {
      text: "Existing choices", path: desk.home, scope: { surface: "chat" },
    });
    await client.mutation(ai.choices.set, {
      threadId, agent: { id: "antigravity", name: "Antigravity" },
      model: "gemini-4-carbon-high", access: "ask", mode: "plan",
    });
    const page = await context.newPage();
    await page.goto("/p/chat");
    const reopen = async () => {
      await page.getByText("Existing choices", { exact: true }).click();
      await expect(page.getByRole("region", { name: "Chat", exact: true })).toHaveAttribute("data-thread-id", threadId);
    };
    await reopen();
    await expect(agentChip(page)).toHaveAccessibleName(/Gemini 4 Carbon · High/);
    await pickAgentOption(page, "Antigravity", "Gemini 4 Neon");
    await pickAgentOption(page, "Effort", "XHigh");
    await pickAgentOption(page, "Antigravity", "Gemini 4 Carbon");
    await expectAgentOptions(page, { Antigravity: "Gemini 4 Carbon", Effort: "High" }, ["Mode"]);
    await agentChip(page).click();
    const menu = page.getByRole("menu");
    await expect(menu).toHaveCSS("opacity", "1");
    await expect(menu.getByRole("group", { name: "Effort" })).toBeVisible();
    await expect(menu.getByRole("menuitemradio", { name: "XHigh", exact: true })).toHaveCount(0);
    if (out) await menu.screenshot({ path: join(out, "agent-effort.png") });
    await page.keyboard.press("Escape");
    await page.reload();
    // Chat initially shows a new draft after a reload; reopen the persisted thread.
    await reopen();
    await expect(agentChip(page)).toHaveAccessibleName(/Gemini 4 Carbon · High/);
    await pickAgentOption(page, "Antigravity", "Gemini 4 Neon");
    await expectAgentOptions(page, { Effort: "XHigh" });
    await expect.poll(() => client.query(ai.choices.get, { threadId })).toEqual({
      agent: { id: "antigravity", name: "Antigravity" },
      model: "gemini-4-neon", effort: "xhigh", access: "ask",
    });
  } finally {
    await context.close();
  }
});
