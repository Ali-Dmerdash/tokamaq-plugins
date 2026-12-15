import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { published, TokamaqClient, WebSocketTransport } from "../../node_modules/@tokamaq/sdk/src/index.ts";
import { LocalFunctions } from "../../node_modules/@tokamaq/runtime/js/local.ts";
import { connect, post, startServer, watchQuery, within } from "../support/harness.mjs";
import { startRunner } from "../support/start-runner.ts";

async function desktop(address, key, runner, origin, cleanup) {
  const socket = new WebSocket(address, ["tokamaq", "tokamaq.bearer." + key]);
  await within(new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  }), "desktop connection");
  const workspace = new WebSocketTransport(socket);
  cleanup.push(() => workspace.close());
  const local = new LocalFunctions(workspace, runner.launch, origin.replace(/^http:/, "ws:") + "/ws",
    async () => true, runner.launch.openDatabase);
  cleanup.push(() => local.close());
  return new TokamaqClient(workspace, local);
}

const expected = (n) => Array.from({ length: n }, (_, i) => i + " ").join("");

export async function remote({ scratch, ai, chat, plugins, binary, host, server, grace }) {
  // Keep the staging Server's data paths and cloud credentials out of this isolated run.
  for (const name of Object.keys(process.env))
    if (/^(TOKAMAQ_|SURREAL|AWS_|TIGRIS_|R2_)/.test(name)) delete process.env[name];
  const runtime = resolve(await realpath(join(import.meta.dirname, "../../node_modules/@tokamaq/sdk")), "../..");
  const { machineProxy } = await import(join(runtime, "e2e/publication/faults.mjs"));
  const servers = [], cleanup = [];
  const ownerToken = randomBytes(32).toString("hex");
  const directory = join(scratch, "attached");
  try {
    const address = await startServer({
      binary: server, dir: join(scratch, "workspace"), shared: true, ownerToken, servers, cleanup,
      pluginsDir: plugins, env: { TOKAMAQ_PLUGIN_HOST: host },
    });
    const proxy = machineProxy(address);
    cleanup.push(proxy.close);
    const mac = await post(address, "/auth/owner", ownerToken, { deviceName: "Mac" });
    const phone = await post(address, "/auth/owner", ownerToken, { deviceName: "Phone" });
    const runner = await startRunner({
      binary, plugins, directory, cwd: scratch, inheritEnv: false,
      env: { PATH: "/usr/bin:/bin", TOKAMAQ_PLUGIN_HOST: host, TOKAMAQ_APP_DATA_DIR: directory,
        TOKAMAQ_ALLOWED_ORIGINS: new URL(address.replace(/^ws:/, "http:")).origin, TMPDIR: scratch },
    });
    cleanup.push(() => runner.stop());
    const link = runner.setRemote({ origin: proxy.origin, key: mac.key });
    assert.equal(await runner.waitRemote(link), "registered");
    const client = await desktop(address, mac.key, runner, proxy.origin, cleanup);
    const observer = await connect(address, { token: phone.key, cleanup });
    async function start(kind) {
      const path = join(scratch, "private-" + kind);
      await mkdir(path);
      const { threadId, messageId } = await client.action(chat.folders.startLocal, { path, text: kind });
      assert.ok(threadId, "missing local folder");
      const active = watchQuery(observer, ai.turns.active, { threadId }, cleanup);
      const result = within(client.action(ai.run.turn, {
        threadId, messageId, agentId: "echo", windowId: "remote",
      }), "attached Runner turn", 100000);
      const turn = await Promise.race([
        active.until("running remote echo", (row) => row?.state === "running"),
        result.then((value) => { throw new Error("Cannot launch Echo: " + JSON.stringify(value)); }),
      ]);
      const target = { turnId: turn._id };
      const live = watchQuery(client, published(ai.output.active, ai.turns.output), target, cleanup);
      const shared = watchQuery(observer, ai.turns.output, target, cleanup);
      return { result, threadId, path, live, shared, target };
    }
    const first = proxy.delayNext(500);
    const task = await start("faults");
    const observed = [];
    cleanup.push(client.subscribe(published(ai.output.active, ai.turns.output), task.target, (event) => {
      if ("value" in event) observed.push(event.value);
    }));
    await within(first, "500 ms hold");
    await task.live.until("local AI output before the first receipt", (text) => text?.includes("1 "));
    assert.equal(task.shared.current().value, "");
    const held = proxy.delayNext(10000);
    await within(held, "10 s hold");
    const before = (await task.shared.until("first shared receipt", (row) => row?.version >= 1)).version;
    await task.live.until("durable local output during block", (text) => text?.includes("37 "));
    assert.equal(task.shared.current().version, before);
    proxy.state.dropNext = true;
    const outcome = await task.result;
    assert.equal(outcome.state, "done", JSON.stringify(await observer.query(ai.turns.list, { threadId: task.threadId })));
    await task.shared.until("all chunks visible on the second device", (row) => row?.value === expected(60));
    const history = await observer.query(chat.messages.list, { threadId: task.threadId });
    assert.equal(history.length, 2);
    assert.equal(history[1].parts[0].text, expected(60));
    assert.ok(observed.length >= 30 && observed.every((text, i) => text?.startsWith(observed[i - 1] ?? "")),
      "A later subscription event must never move a running answer backwards");
    assert.equal(await readFile(join(task.path, "effects.txt"), "utf8"), "once\n");
    assert.ok(proxy.state.dropped > 0 && proxy.state.connections > 1);
    assert.ok(proxy.state.held[0] >= 500 && proxy.state.held[1] >= 10000);
    assert.ok(!JSON.stringify(history).includes(scratch));
    console.log("PASS two devices: 500 ms / 10 s holds, dropped acknowledgement, identical 60 chunks, one tool effect",
      JSON.stringify({ holds: proxy.state.held.map(Math.round), connections: proxy.state.connections }));
    if (grace) {
      const extra = await start("grace");
      const saved = await extra.shared.until("first grace receipt", (row) => row?.version >= 1);
      const startMs = performance.now();
      proxy.disconnect();
      await extra.live.until("40 seconds of local progress", (text) => text?.includes("156 "), 44500);
      assert.equal(extra.shared.current().version, saved.version);
      const errors = [];
      await within(extra.result.catch((error) => { errors.push(error.message); }), "terminal grace expiry", 20000);
      const elapsed = Math.round(performance.now() - startMs);
      assert.ok(elapsed >= 44500 && elapsed < 60000, "failed to expire within the 45-second grace window: " + elapsed);
      proxy.reconnect();
      const ended = watchQuery(observer, ai.turns.list, { threadId: extra.threadId }, cleanup);
      const turns = await ended.until("workspace interruption", (rows) => rows[0]?.state === "interrupted", 60000);
      assert.equal(turns.length, 1);
      const final = await observer.query(chat.messages.list, { threadId: extra.threadId });
      // Reconnect may race the workspace's 5s sweep. Only in-order chunks
      // generated while authorized can be accepted before interruption.
      const sealed = final[1].parts[0].text;
      assert.ok(sealed.startsWith(saved.value));
      const accepted = sealed.trim().split(" ").length;
      assert.ok(accepted <= 182 && sealed === expected(accepted), "invalid accepted prefix");
      assert.equal((await observer.query(ai.turns.output, extra.target)).value, sealed);
      assert.equal(await readFile(join(extra.path, "effects.txt"), "utf8"), "once\n");
      console.log("PASS real AI action grace:", JSON.stringify({ elapsed, accepted, closed: errors.length }),
        "local progress at 40s, interrupted history, one tool effect");
    }
    await runner.stop();
    assert.deepEqual(await observer.query(chat.messages.list, { threadId: task.threadId }), history);
    console.log("PASS verified accepted history from a second device after the Runner quit");
  } finally {
    for (const stop of cleanup.reverse()) await stop();
    for (const process of servers) { process.kill(); await process.exited; }
  }
}
