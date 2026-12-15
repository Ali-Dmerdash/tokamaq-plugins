// bun tests/runner/ai-launch.mjs <runner> <plugin host> [prebuilt test sources]
// Exercise the launch plugin set over the desktop IPC route (no server fallback).
import assert from "node:assert/strict";
import { chmod, cp, mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createApi, published } from "../../node_modules/@tokamaq/sdk/src/index.ts";
import { launch } from "../../scripts/launch.ts";
import { buildPluginsIn } from "../support/build-plugins.ts";
import { connect, watchQuery, within } from "../support/harness.mjs";
import { testTemp } from "../support/paths.mjs";
import { cleanScratch } from "../support/scratch.mjs";
import { startRunner } from "../support/start-runner.ts";

const binary = resolve(process.argv[2]);
const host = resolve(process.argv[3] ?? process.env.TOKAMAQ_TEST_PLUGIN_HOST);
const scratch = await mkdtemp(join(testTemp, "ai-launch-"));
const sources = process.argv[4] ? resolve(process.argv[4]) : join(scratch, "sources");
const plugins = join(scratch, "plugins");
const home = join(scratch, "home");
const folder = join(scratch, "project");
const directory = join(scratch, "device");
const cleanup = [];
try {
  if (!process.argv[4]) await buildPluginsIn(sources, launch);
  for (const id of launch)
    await cp(join(sources, id, "dist"), join(plugins, id), { recursive: true });
  const refs = async (id) => (await import(join(sources, id, "src/server/_generated/api.ts"))).api;
  const [ai, chat, profiles] = await Promise.all(["ai", "chat", "ai-profiles"].map(refs));
  const selections = profiles["thread-profiles"];
  await Promise.all([mkdir(home), mkdir(folder)]);
  await symlink(process.execPath, join(home, "bun"));
  await cp(join(import.meta.dirname, "fixtures/claude-launch.mjs"), join(home, "claude"));
  await chmod(join(home, "claude"), 0o700);
  const runner = await startRunner({
    binary, plugins, directory, cwd: scratch, inheritEnv: false,
    env: { PATH: home + ":/usr/bin:/bin", HOME: home, TMPDIR: scratch,
      TOKAMAQ_PLUGIN_HOST: host, TOKAMAQ_APP_DATA_DIR: directory },
  });
  cleanup.push(runner.stop);
  const { ws, token, http } = runner.endpoint;
  await writeFile(join(home, "tools.json"), JSON.stringify({
    directory, http, loader: resolve(import.meta.dirname, "../../node_modules/@tokamaq/build/src/plugin.ts"),
    server: process.env.TOKAMAQ_TEST_SERVER_BIN || join(dirname(binary), "tokamaq-server"),
  }));
  const catalog = await (await fetch(http + "/plugins", { headers: { authorization: "Bearer " + token } })).json();
  assert.deepEqual(catalog.plugins.map(({ plugin }) => plugin.id).sort(), [...launch].sort());
  const workspaceActions = [];
  let exposedFolder = false;
  const client = await connect(ws, {
    token, launch: runner.launch, cleanup,
    observeWorkspace(text) {
      const frame = JSON.parse(text);
      if (frame.type === "action") workspaceActions.push(frame.name);
      if (text.includes(folder)) exposedFolder = true;
    },
  });
  const list = (scope) => within(client.action(ai.agents.list, scope), "agent discovery", 30000);
  const ids = (rows) => rows.map(({ id }) => id).sort();
  const all = ["antigravity", "claude", "codex"];
  assert.equal(await client.query(selections.selection, {}), null);
  assert.deepEqual(ids(await list({ draft: true })), all);
  await client.action(ai.agents.setClient, { agentId: "claude", client: "own" });
  const { threadId, messageId } = await client.action(chat.folders.startLocal, { path: folder, text: "ready?" });
  assert.ok(threadId && messageId);
  const thread = { thread: threadId };
  assert.equal(await client.query(selections.selection, thread), null);
  const agents = await list({ threadId });
  assert.deepEqual(ids(agents), all);
  const info = agents.find(({ id }) => id === "claude").info;
  assert.ok(info.signedIn && info.models.some(({ id }) => id === "fixture"), JSON.stringify(info));
  console.log("PASS launch plugins: draft and unassigned thread discover all three providers");

  const run = (messageId) => within(client.action(ai.run.turn, {
    threadId, messageId, agentId: "claude", model: "fixture",
  }), "Claude turn", 110000);
  const result = await run(messageId);
  const history = () => client.query(ai.turns.list, { threadId });
  assert.equal(result.state, "done", JSON.stringify([result, await history()]));
  assert.equal(result.ended, undefined);
  assert.equal(result.hookNotice, undefined);
  const messages = await client.query(chat.messages.list, { threadId });
  assert.deepEqual(messages.map((message) => message.parts[0].text), ["ready?", "ready with MCP"]);
  const output = await client.query(ai.turns.output, { turnId: result.turnId });
  assert.equal(output.value, "ready with MCP");
  assert.ok(!JSON.stringify([messages, await history()]).includes("private-fixture"));
  console.log("PASS Claude adapter: own CLI, private MCP config, published text and completed Chat history");

  const reloadMessage = await client.mutation(chat.messages.post, { threadId, text: "load postcard" });
  const active = watchQuery(client, ai.turns.active, { threadId }, cleanup);
  const loading = run(reloadMessage);
  const current = await Promise.race([
    active.until("running plugin developer", (turn) => turn?.state === "running"),
    loading.then(() => { throw new Error("Claude finished before the plugin load started"); }),
  ]);
  const target = { turnId: current._id };
  const expected = "ready with MCP v1 v2";
  const previews = [], transcripts = [];
  const finalPreview = new Promise((resolve) => {
    cleanup.push(client.subscribe(published(ai.output.active, ai.turns.output), target, (event) => {
      const text = "value" in event ? event.value : null;
      previews.push(text);
      if (text === expected) resolve();
    }));
  });
  cleanup.push(client.subscribe(chat.messages.list, { threadId },
    (event) => transcripts.push("value" in event ? event.value.slice(0, 2) : null)));
  const loaded = await loading;
  assert.equal(loaded.state, "done", JSON.stringify([loaded, await history()]));
  assert.equal(loaded.hookNotice, undefined);
  assert.equal(loaded.ended, undefined);
  await within(finalPreview, "live answer after Postcard reload");
  assert.ok(previews.includes("ready with MCP") && previews.includes("ready with MCP v1"),
    "Expected to see reply text before and between plugin loads");
  assert.ok(previews.every((text, i) => text?.startsWith(previews[i - 1] ?? "") && expected.startsWith(text)),
    "A plugin load must not blank the running answer or move it backwards");
  assert.ok(transcripts.length);
  for (const transcript of transcripts) assert.deepEqual(transcript, messages);
  const revisions = (await readFile(join(folder, "revisions.txt"), "utf8")).trim().split("\n");
  assert.equal(new Set(revisions).size, 2);
  assert.equal(await client.query(createApi("postcard").hello.ping, {}), 2);
  const reopened = await connect(ws, { token, cleanup });
  const saved = await reopened.query(chat.messages.list, { threadId });
  assert.ok(!JSON.stringify([saved, await history()]).includes(folder));
  assert.deepEqual(saved.slice(0, 2), messages);
  assert.deepEqual(saved.slice(2).map((message) => message.parts[0].text), ["load postcard", expected]);
  assert.equal((await reopened.query(ai.turns.output, target)).value, expected);
  assert.equal(await reopened.query(ai.turns.active, { threadId }), null);
  console.log("PASS plugin development: installed and reloaded Postcard during Claude, live output and reopened history preserved");

  // An empty profile has no Claude or Codex subscriptions. Filtering proves
  // the after-hook executed; a stale selection must also fail at launch.
  const profile = await client.mutation(profiles.profiles.create, { name: "Empty", code: "EM" });
  assert.ok(profile.id, JSON.stringify(profile));
  assert.equal(await client.mutation(selections.pick, { ...thread, profile: profile.id }), null);
  assert.deepEqual(ids(await list({ draft: true })), ["antigravity"]);
  assert.deepEqual(ids(await list({ threadId })), ["antigravity"]);
  const next = await client.mutation(chat.messages.post, { threadId, text: "blocked" });
  const blocked = await run(next);
  assert.equal(blocked.state, "failed");
  assert.equal(blocked.ended, undefined);
  const failed = (await history()).find(({ _id }) => _id === blocked.turnId);
  assert.match(failed.error, /Pick an available agent or another profile/);
  assert.equal(await readFile(join(folder, "turns.txt"), "utf8"), "started\nstarted\n");
  await client.mutation(selections.clear, thread);
  assert.deepEqual(ids(await list({ threadId })), all);
  assert.deepEqual(workspaceActions.filter((name) => name === "ai/agents:list" || name === "ai/run:turn"),
    [], "the window must dispatch discovery and turns directly to the Runner");
  assert.equal(exposedFolder, false, "local folder crossed the workspace socket");
  console.log("PASS Profiles: filtered discovery, denied unavailable agent before CLI start, restored selection");
} finally {
  for (const stop of cleanup.reverse()) await stop();
  await cleanScratch(scratch);
}
