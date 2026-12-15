// bun tests/runner/ai-publication.mjs <runner binary> <plugin host binary> [server binary] [--grace] [--remote-only] [--retain]
// Real isolated desktop Runner, AI + Chat. The only fake is the provider.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { cp, mkdir, mkdtemp } from "node:fs/promises";
import { join, resolve } from "node:path";
import { published } from "../../node_modules/@tokamaq/sdk/src/index.ts";
import { buildPlugin, buildPluginsIn } from "../support/build-plugins.ts";
import { connect, watchQuery, within } from "../support/harness.mjs";
import { testTemp } from "../support/paths.mjs";
import { cleanScratch } from "../support/scratch.mjs";
import { startRunner } from "../support/start-runner.ts";
import { edits } from "./ai-publication-edits.mjs";

const binary = resolve(process.argv[2]);
const host = resolve(process.argv[3]);
const server = process.argv[4] && !process.argv[4].startsWith("--") ? resolve(process.argv[4]) : undefined;
if (process.argv.includes("--remote-only") && !server) throw new Error("Provide a server binary for remote-only");
const scratch = await mkdtemp(join(testTemp, "ai-publication-"));
const plugins = join(scratch, "plugins");
const sources = join(scratch, "sources");
const directory = join(scratch, "device");
const folder = join(scratch, "private-project");
const cleanup = [];

async function digest(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

try {
  await Promise.all([mkdir(plugins), mkdir(folder)]);
  await buildPluginsIn(sources, ["chat", "ai"]);
  await cp(join(import.meta.dirname, "fixtures/echo"), join(sources, "echo"), { recursive: true });
  buildPlugin(join(sources, "echo"));
  for (const id of ["chat", "ai", "echo"])
    await cp(join(sources, id, "dist"), join(plugins, id), { recursive: true });
  console.log("Isolated AI run SHA256", JSON.stringify({
    runner: await digest(binary), host: await digest(host),
    ...(server && { server: await digest(server) }),
    chat: await digest(join(plugins, "chat", "manifest.json")),
    ai: await digest(join(plugins, "ai", "manifest.json")),
    echo: await digest(join(plugins, "echo", "manifest.json")),
  }));
  const { api: ai } = await import(join(sources, "ai/src/server/_generated/api.ts"));
  const { api: chat } = await import(join(sources, "chat/src/server/_generated/api.ts"));
  if (!process.argv.includes("--remote-only")) await embedded(ai, chat);
  if (server) {
    const { remote } = await import("./ai-publication-remote.mjs");
    await remote({ scratch, ai, chat, plugins, binary, host, server, grace: process.argv.includes("--grace") });
  }
} finally {
  for (const stop of cleanup.reverse()) await stop();
  if (process.argv.includes("--retain")) console.log("Isolated AI scratch:", scratch);
  else await cleanScratch(scratch);
}

async function embedded(ai, chat) {
  const runner = await startRunner({
    binary, plugins, directory, cwd: scratch, inheritEnv: false,
    env: { PATH: "/usr/bin:/bin", TOKAMAQ_PLUGIN_HOST: host, TOKAMAQ_APP_DATA_DIR: directory, TMPDIR: scratch },
  });
  cleanup.push(() => runner.stop());
  const { ws, token } = runner.endpoint;
  const client = await connect(ws, { token, launch: runner.launch, cleanup });
  const observer = await connect(ws, { token, cleanup });
  const started = await within(client.action(chat.folders.startLocal, {
    text: "first", path: folder,
  }), "thread creation");
  assert.ok(started.threadId && !started.warning, JSON.stringify(started));
  const { threadId, messageId } = started;
  assert.equal(await client.action(chat.folders.resolve, { threadId }), folder);
  const args = { windowId: "publication", threadId, messageId, agentId: "echo" };
  const turns = watchQuery(observer, ai.turns.list, { threadId }, cleanup);
  const send = within(client.action(ai.run.turn, args), "first turn");
  const running = await Promise.race([
    turns.until("active turn", (rows) => rows[0]?.state === "running"),
    send.then((result) => { throw new Error("Turn ended before streaming: " + JSON.stringify(result)); }),
  ]);
  const turn = { turnId: running[0]._id };
  const live = watchQuery(client, published(ai.output.active, ai.turns.output), turn, cleanup);
  const shared = watchQuery(observer, ai.turns.output, turn, cleanup);
  await within(Promise.race([
    Promise.all([
      live.until("live output", (value) => value === "hello"),
      shared.until("shared output", (value) => value?.value === "hello"),
    ]),
    send.then(async (result) => {
      const state = await observer.query(ai.turns.list, { threadId });
      throw new Error("No intermediate output: " + JSON.stringify({ result, state }));
    }),
  ]), "initial publication");
  const pending = await observer.query(chat.messages.list, { threadId });
  assert.equal(pending[1].status, "streaming");
  assert.ok(!JSON.stringify(pending).includes("hello"));
  const first = await send;
  assert.equal(first.state, "done");
  assert.equal(first.hookNotice, undefined, "missing optional MCP is not a startup failure");
  assert.deepEqual(await observer.query(ai.turns.output, turn), { key: turn.turnId, version: 2, value: "hello world" });
  const next = await client.mutation(chat.messages.post, { threadId, text: "second" });
  const result = await within(client.action(ai.run.turn, { ...args, messageId: next }), "resumed turn");
  const history = await observer.query(chat.messages.list, { threadId });
  const final = await observer.query(ai.turns.list, { threadId });
  assert.equal(result.state, "done", JSON.stringify(final));
  assert.deepEqual(history.map((message) => message.parts[0].text), ["first", "hello world", "second", "resumed"]);
  assert.ok(!JSON.stringify([history, final]).includes("private-session"));
  assert.ok(!JSON.stringify([history, final, await observer.query(chat.threads.get, { threadId })]).includes(folder));
  const stopPrompt = await client.mutation(chat.messages.post, { threadId, text: "stop" });
  const stopping = within(client.action(ai.run.turn, { ...args, messageId: stopPrompt }), "stop turn");
  const active = await turns.until("stop target", (rows) => rows.some((row) => row.messageId === stopPrompt));
  const stopTarget = { turnId: active.find((row) => row.messageId === stopPrompt)._id };
  const partial = watchQuery(observer, ai.turns.output, stopTarget, cleanup);
  await partial.until("initial stopped reply", (row) => row?.value === "accepted before stop");
  await client.action(ai.run.stop, { windowId: args.windowId, ...stopTarget });
  assert.equal((await stopping).state, "stopped");
  const stopped = await observer.query(chat.messages.list, { threadId });
  assert.equal(stopped.at(-1).parts[0].text, "accepted before stop");

  const burst = await client.mutation(chat.messages.post, { threadId, text: "burst" });
  const completed = await within(client.action(ai.run.turn, { ...args, messageId: burst }), "burst turn", 55000);
  assert.equal(completed.state, "done", JSON.stringify(await observer.query(ai.turns.list, { threadId })));
  const output = await observer.query(ai.turns.output, { turnId: completed.turnId });
  assert.equal(output.value, "x".repeat(80));
  assert.ok(output.version < 40, "individual tokens should not cause individual commits");
  const answers = watchQuery(client, ai.turns.questions, {}, cleanup);
  const prompt = await client.mutation(chat.messages.post, { threadId, text: "approval" });
  const asking = within(client.action(ai.run.turn, { ...args, messageId: prompt, access: "ask" }), "approval turn");
  const [question] = await answers.until("request for approval", (pending) => pending.length === 1);
  assert.ok(!question.subject.includes(folder));
  const reply = { questionId: question.id, turnId: question.turnId, answer: "approve" };
  assert.equal((await client.action(ai.run.answer, { windowId: "other", ...reply })).kind, "Expired");
  assert.equal(await client.action(ai.run.answer, { windowId: args.windowId, ...reply }), null);
  assert.equal((await asking).state, "done");
  assert.equal((await client.action(ai.run.answer, { windowId: args.windowId, ...reply })).kind, "Expired");
  console.log("PASS private approval: only the originating window can answer, once");
  console.log("PASS direct Runner + AI: private folder, live publication, final Chat history, local session resume, Stop fence, 80 tokens in", output.version, "commits");
  await edits({ scratch, ai, chat, client, observer, cleanup });
}
