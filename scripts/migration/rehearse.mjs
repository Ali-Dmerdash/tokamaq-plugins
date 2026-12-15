/** Exercise both real release sets. Never reads the old app's data or credentials. */
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, readlink, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createApi } from "@tokamaq/sdk";
import { connect, within } from "../../tests/support/harness.mjs";
import { checkPublications, inspect, probe } from "./upgrade";
import { deleteTree } from "../plugin-build";

const [old, artifacts, evidence] = process.argv.slice(2);
assert.equal(checkPublications({ pending: 0, bytes: 0, rejected: 2 }), 2);
assert.throws(() => checkPublications({ pending: 1, bytes: 0, rejected: 2 }), /Drain pending/);
assert.throws(() => checkPublications({ pending: 0, bytes: 27, rejected: 0 }), /Drain pending/);
assert(old && artifacts, "Expected <v1 root with bin/ and plugins/> <v2 plugin dir>");
const plugins = resolve(artifacts);
const expected = await inspect(plugins, 2);
const legacy = await inspect(join(old, "plugins"), 1);
const work = await mkdtemp(join(tmpdir(), "tokamaq-v2-rehearsal-"));
const root = join(work, "upgrade");
const previous = join(root, "previous");
const binding = join(work, "binding.json");
const chat = createApi("chat");
const text = "History from before v2";
let ids;

function change(op, name, path = root, failure) {
  const cmd = [process.execPath, join(import.meta.dir, "upgrade.ts"), op, path, name];
  if (op === "prepare") cmd.push(plugins, binding);
  const result = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" });
  const why = result.stderr.toString();
  if (failure) {
    assert(!result.success, "Unsafe transition was accepted");
    assert.match(why, failure);
  } else assert(result.success, why);
}

async function windowAt(dir, version, use) {
  const builds = await inspect(join(dir, "plugins"), version);
  await probe(dir, builds, async (url, token) => {
    const cleanup = [];
    try {
      const client = await connect(url, { token, cleanup });
      await within(use(client, url, token), "reading migrated data");
    } finally {
      for (const stop of cleanup.reverse()) await stop();
    }
  });
}

// Exercise the real loopback transport on the upgraded device. A window
// reconnecting with a stale artifact cannot read the migrated checkout.
async function checkFolder(url, token, stale) {
  const socket = new WebSocket(new URL("/local-worker", url), [
    "tokamaq",
    "tokamaq.bearer." + token,
  ]);
  const build = stale
    ? legacy.get("chat").hashes["local.js"]
    : expected.get("chat").hashes["runner-db.js"];
  assert.match(build, /^[0-9a-f]{64}$/);
  try {
    const reply = () =>
      within(
        new Promise((resolve, reject) => {
          socket.onmessage = (event) => resolve(JSON.parse(event.data));
          socket.onerror = () => reject(new Error("Runner connection failed"));
        }),
        "Runner database",
      );
    const send = (data) => socket.send(JSON.stringify(data));
    socket.onopen = () =>
      send({ type: "bind", workspace: url, member: "local", proof: "", plugin: "chat", build });
    assert.equal((await reply()).type, stale ? "closed" : "ready");
    if (stale) return;
    send({ type: "subscribe", id: 1, name: "chat/folder-data:list", args: {} });
    const event = await reply();
    assert.equal(event.type, "subscription");
    assert.deepEqual(event.result.Ok, [{ threadId: ids.threadId, path: work, kind: "chosen" }]);
  } finally {
    socket.close();
  }
}

async function readHistory(name, version) {
  // Even a read starts the storage engine. Keep the two rollback snapshots frozen.
  const snapshot = join(work, "inspect-" + name);
  await cp(join(root, name), snapshot, { recursive: true });
  await windowAt(snapshot, version, async (client, url, token) => {
    const arg = { threadId: ids.threadId };
    const thread = await client.query(chat.threads.get, arg);
    const messages = await client.query(chat.messages.list, arg);
    assert.equal(thread._id, ids.threadId);
    assert.equal(messages.length, 1);
    assert.equal(messages[0]._id, ids.messageId);
    assert.deepEqual(messages[0].parts, [{ type: "text", text }]);
    if (version === 1) assert.equal(thread.folder.path, work);
    else {
      assert.equal(thread.localFolder, "chosen");
      assert(!JSON.stringify(thread).includes(work));
      // Replaying the exact successful v1 request against v2 cannot leak a path
      // or leave a second thread behind.
      await assert.rejects(
        client.mutation(chat.threads.start, { text, folder: { kind: "chosen", path: work } }),
        /folder|unexpected|invalid|argument/i,
      );
      assert.deepEqual((await client.query(chat.threads.list, {})).map((row) => row._id), [ids.threadId]);
      await checkFolder(url, token, true);
      await checkFolder(url, token, false);
    }
  });
}

try {
  await mkdir(root, { mode: 0o700 });
  await mkdir(join(previous, "data/store"), { recursive: true, mode: 0o700 });
  for (const part of ["bin", "plugins"])
    await cp(join(old, part), join(previous, part), { recursive: true });
  await symlink("previous", join(root, "current"), "dir");
  await windowAt(previous, 1, async (client) => {
    ids = await client.mutation(chat.threads.start, {
      text,
      folder: { kind: "chosen", path: work },
    });
  });
  const principal = { workspace: "local", member: "local", device: "device:local" };
  await writeFile(binding, JSON.stringify({ ...principal, grants: [] }));
  const fresh = join(work, "fresh");
  change("prepare", "clean", fresh);
  change("activate", "clean", fresh);
  assert.equal(await readlink(join(fresh, "current")), "clean");
  change("prepare", "unapproved", root, /outside the approved folders/);
  assert.equal(await readlink(join(root, "current")), "previous");
  await writeFile(binding, JSON.stringify({ ...principal, grants: [work] }));
  change("prepare", "candidate");
  const report = JSON.parse(await readFile(join(root, "candidate/release.json"), "utf8"));
  assert.equal(report.counts["chat.threads"], 1);
  assert.equal(report.counts["chat.messages"], 1);
  assert.equal(report.counts["local.chat.checkouts"], 1);
  assert.equal(Object.keys(report.matrix.plugins).length, 10);
  change("activate", "candidate");
  await readHistory("candidate", 2);
  change("rollback", "candidate");
  assert.equal(await readlink(join(root, "current")), "previous");
  await readHistory("previous", 1);
  change("activate", "candidate");
  change("prepare", "reinstall");
  change("activate", "reinstall");
  await readHistory("reinstall", 2);
  await writeFile(join(root, "reinstall/data/new-write"), "changed after activation");
  change("rollback", "reinstall", root, /changed since preflight/);
  assert.equal(await readlink(join(root, "current")), "reinstall");

  // A v1 binary must not be trusted to interpret v2. Probe on an empty copy.
  const stale = join(work, "stale");
  await mkdir(join(stale, "data/store"), { recursive: true, mode: 0o700 });
  await cp(join(previous, "bin"), join(stale, "bin"), { recursive: true });
  await cp(plugins, join(stale, "plugins"), { recursive: true });
  await assert.rejects(
    probe(stale, expected),
    /Some plugins did not load|Candidate failed to start/,
  );
  const file = join(stale, "plugins/ai-profiles/manifest.json");
  const m = JSON.parse(await readFile(file, "utf8"));
  m.contractProviders[0].declarationHash = "0".repeat(64);
  await writeFile(file, JSON.stringify(m));
  await assert.rejects(inspect(join(stale, "plugins"), 2), /Mismatched contract/);
  if (evidence) {
    // Export only release fingerprints and synthetic counts. No stores, paths,
    // binding file, record IDs or Runner tokens leave the rehearsal.
    const { matrix, before, after, counts, verified, historicalRejections } = report;
    await writeFile(evidence, JSON.stringify({
      matrix, before, after, counts, verified, historicalRejections,
    }, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  }
  console.log(
    "Passed: clean launch, refused unapproved path, v1→v2 history, stale client, rollback, reinstall, stale rollback, stale runtime and contract mismatch.",
  );
} finally {
  await deleteTree(work);
}
