import assert from "node:assert/strict";
import { authCaller, isFailure } from "../../node_modules/@tokamaq/sdk/src/index.ts";
import { signedIn } from "./signed-in.mjs";
import {
  beginPublished, finish, installOutputClient, localSession, publish, rememberSession, replyToken,
} from "./turn-functions.mjs";
import { installMemberFolderProbe, folderProbe } from "./member-folder-probe.mjs";

const h = await signedIn({ name: "ai-threads", prepare: installOutputClient });
const { ai, chat } = h.api;
const CODEX = { id: "codex", name: "Codex" };
const CLAUDE = { id: "claude", name: "Claude" };
const FOLDER_REQUIRED = /Only a member with this thread's folder on this device can run an agent/;

try {
  await sessionsAndHistory();
  await longThreads();
  await choicesBelongToTheThread();
  console.log(
    "ai threads: session carried on this device, " +
      "full history for a fresh session and a switched agent, long threads noted, choices per thread",
  );
} finally {
  await h.close();
}

function format(history) {
  return history.map(({ role, name, text }) => `${role} ${name}: ${text}`).join("\n");
}

async function localDesk(label) {
  const address = await h.serve(label, { shared: true });
  return h.connect(address, { local: true, attach: true, token: await h.ownerDevice(address, "Desk") });
}

async function start(client, text, path) {
  const sent = await client.action(chat.folders.startLocal, { text, path });
  assert.equal(sent.warning, undefined);
  assert.equal(await client.action(chat.folders.resolve, { threadId: sent.threadId }), path);
  return sent;
}

async function contextTurn(client, { threadId, messageId, folder, agent, ...more }) {
  const started = await beginPublished(client, { threadId, messageId, agent, model: "context", ...more });
  assert.ok(!isFailure(started), JSON.stringify(started));
  assert.equal(await client.action(chat.folders.resolve, { threadId }), folder);
  assert.equal(started.sessionId, undefined, "the server hands out a predecessor, never its vendor session");
  const sessionId = started.resumeFrom
    ? await localSession(client, { threadId, turnId: started.resumeFrom })
    : undefined;
  await publish(client, { turnId: started.turnId, text: "Stored reply" });
  assert.equal(await finish(client, started.turnId), "done");
  const key = { threadId, turnId: started.turnId };
  await rememberSession(client, { ...key, sessionId: sessionId ?? crypto.randomUUID() });
  const saved = await localSession(client, key);
  const row = (await client.query(ai.turns.list, { threadId })).find(({ _id }) => _id === started.turnId);
  assert.equal(row.sessionId, undefined, "vendor sessions stay in the Runner database");
  return { ...started, row, sessionId, saved, context: format(started.history) };
}

/**
 * The thread in the database is the truth: the agent carries on its own
 * session on this computer while it has it; otherwise, and after switching
 * agent, a fresh session gets the full text of every earlier message.
 */
async function sessionsAndHistory() {
  const desk = await localDesk("sessions");
  const folder = await h.folder("sessions-app");
  const sent = await start(desk, "Plan the CSV export", folder);
  const threadId = sent.threadId;
  const turn = async (messageId, agent, more = {}) =>
    contextTurn(desk, { threadId, messageId, folder, agent, ...more });
  const post = (text) => desk.mutation(chat.messages.post, { threadId, text });

  const first = await turn(sent.messageId, CLAUDE, { effort: "high", speed: "fast" });
  assert.equal(first.prompt, "Plan the CSV export");
  assert.deepEqual(first.history, []);
  assert.equal(first.sessionId, undefined);
  assert.ok(first.saved);

  const second = await turn(await post("Now write it"), CLAUDE);
  assert.equal(second.prompt, "Now write it");
  assert.equal(second.resumeFrom, first.turnId);
  assert.equal(second.sessionId, first.saved);
  assert.equal(second.saved, first.saved);

  const switched = await turn(await post("Review it"), CODEX, { mode: "plan" });
  assert.equal(switched.sessionId, undefined);
  assert.deepEqual(switched.row.agent, CODEX);
  assert.equal(switched.context, [
    "user Sam: Plan the CSV export",
    "agent Claude: Stored reply",
    "user Sam: Now write it",
    "agent Claude: Stored reply",
  ].join("\n"));

  const back = await turn(await post("And the docs"), CLAUDE);
  assert.equal(back.sessionId, undefined);
  assert.match(back.context, /agent Codex: Stored reply/);

  const { turnId } = await beginPublished(desk, {
    threadId, messageId: await post("Run the tests"), agent: CODEX,
  });
  const startedAt = Date.now();
  await publish(desk, {
    turnId, text: "All tests pass.", thinking: "Private thinking",
    steps: [{ key: "test", type: "tool", kind: "command", title: "pnpm test", detail: "22 passed", state: "running", startedAt }],
  });
  assert.equal(await finish(desk, turnId), "done");
  const busyTurn = (await desk.query(ai.turns.replies, { threadId })).find(({ _id }) => _id === turnId);
  assert.equal(busyTurn.hasThinking, true);
  assert.equal(busyTurn.actions, 1, "the reports were stored");
  const after = await turn(await post("What changed?"), CLAUDE);
  assert.match(after.context, /agent Codex: All tests pass\./);
  assert.doesNotMatch(after.context, /Private thinking|pnpm test|22 passed/);
}

/**
 * Chat returns only the newest messages of a long thread, and a short line in
 * place of a message too large to show: a fresh session gets what fits, after
 * a note saying how many earlier messages are left out, and never that line.
 */
async function longThreads() {
  const desk = await localDesk("long");
  const folder = await h.folder("long-app");
  const send = (text) => start(desk, text, folder);
  const post = (threadId, text) => desk.mutation(chat.messages.post, { threadId, text });

  // One message too large to show (over 768 KB): left out and counted, never passed as its stand-in line.
  const huge = await send("First");
  await post(huge.threadId, "x".repeat(800_000));
  const after = await post(huge.threadId, "After the big one");
  const one = await contextTurn(desk, { threadId: huge.threadId, messageId: after, folder, agent: CLAUDE });
  assert.equal(
    one.context,
    [
      "note Tokamaq: 1 earlier message of this thread is left out.",
      "user Sam: First",
    ].join("\n"),
  );

  // The window shows 200 messages; the fresh agent still gets the first one.
  const many = await send("Oldest history marker");
  for (let i = 0; i < 205; i++) await post(many.threadId, `Earlier line ${i}`);
  const final = await post(many.threadId, "Read the full history");
  const full = await contextTurn(desk, { threadId: many.threadId, messageId: final, folder, agent: CLAUDE });
  assert.match(full.context, /user Sam: Oldest history marker/);
  assert.match(full.context, /user Sam: Earlier line 204/);
  assert.doesNotMatch(full.context, /earlier messages? of this thread .* left out/);

  // More than fits: the oldest messages are left out and counted.
  const long = await send("First");
  await post(long.threadId, "a".repeat(500_000));
  await post(long.threadId, "b".repeat(500_000));
  const last = await post(long.threadId, "Last");
  const two = await contextTurn(desk, { threadId: long.threadId, messageId: last, folder, agent: CLAUDE });
  assert.equal(two.history.length, 2);
  assert.equal(two.history[0].text, "2 earlier messages of this thread are left out.");
  assert.equal(two.history[1].role, "user");
  assert.equal(two.history[1].name, "Sam");
  assert.equal(two.history[1].text.length, 500_000);
  assert.ok(/^b+$/.test(two.history[1].text));
}

/**
 * The choices belong to the thread: a turn saves what it used when its sender
 * started the thread, a picker changes them, only devices with a folder may,
 * and a session is carried on only on the device that ran it.
 */
async function choicesBelongToTheThread() {
  const pluginsDir = await installMemberFolderProbe(h);
  const local = { local: true, attach: true, pluginsDir };
  const address = await h.serve("shared", { shared: true, pluginsDir });
  const laptop = await h.connect(address, { ...local, token: await h.ownerDevice(address, "Laptop") });
  const desktop = await h.connect(address, { ...local, token: await h.ownerDevice(address, "Desktop") });
  const member = await h.connect(address, { ...local, token: (await h.signInMember(address, "Noor")).key });
  const folder = await h.folder("shared-app");
  const sent = await start(laptop, "Start here", folder);
  const threadId = sent.threadId;
  assert.equal(
    await laptop.query(ai.choices.get, { threadId }),
    null,
    "nothing stored before the first turn",
  );

  // Discovery can update the running turn and its saved choices using the reply capability.
  const token = replyToken();
  const first = await beginPublished(laptop, {
    threadId, messageId: sent.messageId, agent: CLAUDE, model: "context",
    effort: "extreme", speed: "warp", mode: "plan", access: "ask", replyToken: token,
  });
  await assert.rejects(laptop.mutation(ai.turns.useDiscoveredSettings, {
    turnId: first.turnId, replyToken: "wrong capability", model: "context", access: "ask",
  }), /Cannot change settings/);
  const saved = { agent: CLAUDE, model: "context", effort: "low", speed: "standard", access: "ask" };
  const { agent: _agent, ...settings } = saved;
  await laptop.mutation(ai.turns.useDiscoveredSettings, { turnId: first.turnId, replyToken: token, ...settings });
  await finish(laptop, first.turnId);
  const sessionKey = { threadId, turnId: first.turnId };
  await rememberSession(laptop, { ...sessionKey, sessionId: "laptop-session" });
  assert.equal(await localSession(laptop, sessionKey), "laptop-session");
  assert.equal(await localSession(desktop, sessionKey), null);
  assert.deepEqual(await member.query(ai.choices.get, { threadId }), saved, "the settings published for this turn omit mode");

  // A picker changes them only on a device with the thread’s folder.
  const changed = { agent: CLAUDE, model: "context", effort: "high", speed: "fast", access: "full" };
  await assert.rejects(
    member.mutation(ai.choices.set, { threadId, ...changed }),
    FOLDER_REQUIRED,
  );
  await laptop.mutation(ai.choices.set, { threadId, ...changed });
  assert.deepEqual(await member.query(ai.choices.get, { threadId }), changed);

  // The same person's other computer has its own local part: the laptop's session is not carried on there.
  const fromDesktop = await desktop.mutation(chat.messages.post, { threadId, text: "From the desktop" });
  await assert.rejects(
    contextTurn(desktop, { threadId, messageId: fromDesktop, folder, agent: CLAUDE }),
    FOLDER_REQUIRED,
  );
  const { user, device } = await desktop.query(authCaller, {});
  const desktopFolder = await h.folder("shared-app-desktop");
  await laptop.mutation(folderProbe.supply, { threadId, userId: user.id, deviceId: device.id, path: desktopFolder });
  assert.equal(await desktop.action(chat.folders.resolve, { threadId }), desktopFolder);
  await desktop.action(chat.folders.attach, { threadId, path: desktopFolder });
  assert.equal(await laptop.action(chat.folders.resolve, { threadId }), folder);

  const { effort, speed, access } = changed;
  const other = await contextTurn(desktop, {
    threadId,
    messageId: fromDesktop,
    folder: desktopFolder,
    agent: CLAUDE,
    effort,
    speed,
    access,
  });
  assert.match(other.context, /^user Sam: Start here/);
  assert.equal(other.sessionId, undefined);
  assert.ok(other.saved);
  assert.notEqual(other.saved, "laptop-session");

  // A member may post text, but cannot start an agent with the creator's Full access.
  const asked = await member.mutation(chat.messages.post, { threadId, text: "Noor asks" });
  await assert.rejects(
    contextTurn(member, { threadId, messageId: asked, folder, agent: CODEX, access: "full" }),
    FOLDER_REQUIRED,
  );
  await assert.rejects(
    member.mutation(ai.turns.enqueue, { threadId, text: "Queue work", ...changed }),
    FOLDER_REQUIRED,
  );
  assert.deepEqual(await member.query(ai.choices.get, { threadId }), changed);

  // Each turn row shows what it used.
  const turns = await member.query(ai.turns.list, { threadId });
  assert.deepEqual(
    turns.map(({ agent, model, effort, speed, mode, access }) => ({
      agent: agent.id,
      model,
      effort,
      speed,
      mode,
      access,
    })),
    [
      { agent: CLAUDE.id, model: "context", effort: "low", speed: "standard", mode: undefined, access: "ask" },
      { agent: CLAUDE.id, model: "context", effort: "high", speed: "fast", mode: undefined, access: "full" },
    ],
  );
  const again = await beginPublished(laptop, { threadId, messageId: sent.messageId, agent: CLAUDE });
  assert.ok(isFailure(again) && again.kind === "Answered", "a message gets one turn");

  // The member's chat-only message belongs to the next turn on the same desktop.
  const followup = await desktop.mutation(chat.messages.post, { threadId, text: "What did Noor ask?" });
  const reply = await contextTurn(desktop, { threadId, messageId: followup, folder: desktopFolder, agent: CLAUDE });
  assert.match(reply.context, /user Noor: Noor asks/);

  const queued = await desktop.mutation(ai.turns.enqueue, { threadId, text: "Any updates?", ...saved });
  await member.mutation(chat.messages.post, { threadId, text: "Use the green folder" });
  const queuedReply = await contextTurn(desktop, { threadId, messageId: queued.messageId, folder: desktopFolder, agent: CLAUDE });
  assert.match(queuedReply.context, /user Noor: Use the green folder/);
}
