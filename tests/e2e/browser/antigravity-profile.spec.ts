import { cp, mkdtemp } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import { asDesktop } from "./desktop";
import { out, screen, shot } from "./screen-capture";

test("Profiles offers only Claude and ChatGPT even with Antigravity installed", async ({ browser }) => {
  const base = process.env.TOKAMAQ_PLUGIN_DIR!;
  const plugins = await mkdtemp(join(dirname(base), "local-agent-"));
  await cp(base, plugins, { recursive: true });
  for (const id of ["agent-proxy", "ai-profiles", "antigravity"])
    await cp(join(process.env.TOKAMAQ_E2E_EXTRA_PLUGINS!, id), join(plugins, id), { recursive: true });
  const context = await browser.newContext(screen);
  try {
    await asDesktop(context, { plugins });
    const page = await context.newPage();
    await page.goto("/");
    await page.getByRole("link", { name: "AI", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Antigravity", exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Profiles" }).click();
    await page.getByRole("button", { name: "Add subscription" }).click();
    const dialog = page.getByRole("dialog", { name: "Add subscription" });
    await expect(dialog.getByRole("button", { name: "Anthropic" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "OpenAI" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Google|Antigravity/ })).toHaveCount(0);
    if (out) await shot(page, "profiles-companies");
  } finally {
    await context.close();
  }
});
