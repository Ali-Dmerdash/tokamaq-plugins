import { runner, provide } from "@tokamaq/sdk";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as ai from "plugin:ai/contracts";

const info = runner.action({
  handler: async (_ctx, _opts: Parameters<ai.Agent["info"]>[0]): Promise<ai.Info> => ({
    installed: true, signedIn: true, install: "", signIn: "",
    models: [{ id: "echo", name: "Echo", efforts: [] }], speeds: [], modes: [],
  }),
});

const start = runner.action({
  async handler(ctx, run: ai.Run): Promise<ai.TurnResult> {
    if (run.prompt === "second") {
      if (run.sessionId !== "private-session" || !run.history.some((entry) => entry.text === "hello world"))
        throw new Error("Missing local session or accepted history");
      run.text("resumed");
    } else if (run.prompt === "approval") {
      const answer = await run.ask({ kind: "edit", action: "edit", subject: join(run.folder, "local.txt") });
      if (answer !== "approve") throw new Error("Missing approval");
      run.text("approved");
    } else if (run.prompt === "edit A" || run.prompt === "edit B") {
      const label = run.prompt.at(-1)!;
      const path = join(run.folder, "local.txt");
      if (await readFile(path, "utf8") !== "initial") throw new Error("Wrong fixture directory");
      await writeFile(path, "private-value-" + label);
      run.tool({ id: path, kind: "edit", title: path, state: "done" });
      const decision = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Missing turn control")), 10000);
        run.onStop(() => { clearTimeout(timer); resolve("cancel"); });
        run.onSteer((text) => { clearTimeout(timer); resolve(text); });
        run.text("edited " + label);
      });
      if (decision === "cancel") return { stopped: true };
      if (decision !== "verify") throw new Error("Wrong steer");
      const test = ctx.proc(["cmp", "expected.txt", "local.txt"], { cwd: run.folder });
      if (await test.exited !== 0) throw new Error("File verification failed");
      run.tool({ id: "check", kind: "command", title: "cmp expected.txt local.txt", state: "done" });
      run.text(" test passed");
    } else if (run.prompt === "faults" || run.prompt === "grace") {
      const marker = join(run.folder, "effects.txt");
      await writeFile(marker, await readFile(marker, "utf8").catch(() => "") + "once\n");
      let stopped = false;
      run.onStop(() => { stopped = true; });
      const count = run.prompt === "grace" ? 280 : 60;
      for (let i = 0; i < count; i++) {
        if (stopped) return { stopped: true };
        run.text(i + " ");
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    } else if (run.prompt === "burst") {
      for (let i = 0; i < 80; i++) {
        run.text("x");
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
    } else if (run.prompt === "stop") {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 5000);
        run.onStop(() => { clearTimeout(timer); resolve(); });
        run.text("accepted before stop");
      });
      run.text(" must not appear");
      return { stopped: true };
    } else {
      run.thinking("Reading");
      run.text("hello");
      await new Promise((resolve) => setTimeout(resolve, 900));
      run.text(" world");
      run.usage({ inputTokens: 2, outputTokens: 3 });
    }
    return { sessionId: "private-session" };
  },
});

export default provide(ai.agent, { id: "echo", name: "Echo", info, start });
