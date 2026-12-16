import { cp, mkdir, mkdtemp } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import { api as chat } from "../../../plugins/chat/src/server/_generated/api";
import { api as mcp } from "../../../plugins/mcp/src/server/_generated/api";
import { asDesktop } from "./desktop";
import { out, screen, shot } from "./screen-capture";

test("MCP switches apply to just the open thread and can be reset", async ({ browser }) => {
  const base = process.env.TOKAMAQ_PLUGIN_DIR!;
  const plugins = await mkdtemp(join(dirname(base), "thread-mcp-"));
  for (const id of ["chat", "ai", "code"])
    await cp(join(base, id), join(plugins, id), { recursive: true });
  await cp(join(process.env.TOKAMAQ_E2E_EXTRA_PLUGINS!, "mcp"), join(plugins, "mcp"), { recursive: true });
  const context = await browser.newContext(screen);
  try {
    const desk = await asDesktop(context, { plugins });
    const client = await desk.connect();
    // An unreachable server must not prevent the person from switching it off.
    await client.action(mcp.servers.set, {
      name: "references", server: { type: "http", url: "http://127.0.0.1:1/" },
    });
    const path = join(desk.home, "example");
    await mkdir(path);
    const start = (text: string) => client.action(chat.folders.startLocal, { path, text, scope: { surface: "chat" } });
    const first = await start("Check the design");
    const second = await start("Review the release");
    const page = await context.newPage();
    await page.goto("/p/chat");
    await page.getByText("Check the design", { exact: true }).click();
    const trigger = page.getByRole("button", { name: "MCP sources for this thread" });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "Thread MCP sources" });
    const toggle = dialog.getByRole("switch", { name: "Toggle chat in this thread" });
    const server = dialog.getByRole("switch", { name: "Toggle references in this thread" });
    await expect(server).toBeChecked();
    await expect(toggle).toBeChecked();
    if (out) await shot(page, "thread-mcp");
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    const overrides = (threadId: string) => client.query(mcp.settings.threadOverrides, { threadId });
    await expect.poll(() => overrides(first.threadId)).toMatchObject([{ kind: "plugin", name: "chat", enabled: false }]);
    expect(await overrides(second.threadId)).toEqual([]);
    await server.click();
    await expect(server).not.toBeChecked();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await trigger.click();
    await expect(toggle).not.toBeChecked();
    await dialog.getByRole("button", { name: "All on" }).click();
    await expect(toggle).toBeChecked();
    await expect(server).toBeChecked();
    await expect.poll(() => overrides(first.threadId)).toEqual([]);
    await dialog.getByRole("button", { name: /MCP settings/ }).click();
    await expect(page.getByRole("button", { name: "Add server" })).toBeVisible();
  } finally {
    await context.close();
  }
});
