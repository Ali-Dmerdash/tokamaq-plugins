import { cp, mkdtemp } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import { asDesktop } from "./desktop";
import { out, screen, shot } from "./screen-capture";

test("Profiles offers Google and starts Antigravity OAuth without a local CLI login", async ({ browser }) => {
  const base = process.env.TOKAMAQ_PLUGIN_DIR!;
  const plugins = await mkdtemp(join(dirname(base), "google-profile-"));
  await cp(base, plugins, { recursive: true });
  for (const id of ["agent-proxy", "ai-profiles"])
    await cp(join(process.env.TOKAMAQ_E2E_EXTRA_PLUGINS!, id), join(plugins, id), { recursive: true });
  const context = await browser.newContext(screen);
  try {
    await asDesktop(context, { plugins, env: { TOKAMAQ_ANTIGRAVITY_CLIENT_SECRET: "synthetic" } });
    const page = await context.newPage();
    await page.goto("/");
    await page.getByRole("link", { name: "Profiles" }).click();
    await page.getByRole("button", { name: "Add subscription" }).click();
    const google = page.getByRole("button", { name: "Google" });
    await expect(google).toBeVisible();
    if (out) await shot(page, "profiles-google");
    await google.click();
    await page.getByRole("button", { name: /Antigravity subscription/ }).click();
    const dialog = page.getByRole("dialog", { name: "Sign in to Antigravity" });
    await expect(dialog.getByRole("button", { name: "Open sign-in page" })).toBeVisible();
    await expect(dialog.getByRole("textbox", { name: "Address the sign-in ended on" })).toBeVisible();
    if (out) await shot(page, "profiles-antigravity");
  } finally {
    await context.close();
  }
});
