import { fileURLToPath } from "node:url";
import { Daytona, Image } from "@daytonaio/sdk";
import { readFile } from "node:fs/promises";
export function daytona({ apiKey, snapshot }, Client = Daytona) {
  if (!apiKey) throw new Error("Daytona key missing.");
  const sdk = new Client({ apiKey, apiUrl: "https://app.daytona.io/api" });
  return {
    async check() {
      const current = await sdk.snapshot.get(snapshot);
      return current.state === "active";
    },
    async create(minutes) {
      let box;
      try {
        box = await sdk.create(
          {
            ...(snapshot
              ? { snapshot }
              : {
                  image: Image.fromDockerfile(
                    fileURLToPath(new URL("./Snapshot.Dockerfile", import.meta.url)),
                  ),
                  user: "node",
                }),
            ephemeral: true,
            autoStopInterval: 0,
            ttlMinutes: minutes + 2,
            labels: { app: "tokamaq-sandbox" },
          },
          { timeout: snapshot ? 90 : Math.min(600, minutes * 60) },
        );
      } catch (error) {
        if (error?.sandboxId) {
          try {
            const pending = await sdk.get(error.sandboxId);
            await pending.delete(60, true);
          } catch {
            // The provider TTL still bounds the lifetime if the cleanup request fails.
          }
        }
        throw new Error("Daytona could not start the sandbox.");
      }
      return {
        async run(job) {
          // No prompt, provider token or MCP authorization in command history.
          const script = await readFile(new URL("./launch.mjs", import.meta.url));
          await box.fs.uploadFile(script, "/tmp/tokamaq-launch.mjs");
          await box.fs.uploadFile(Buffer.from(JSON.stringify(job)), "/tmp/tokamaq-request.json");
          const response = await box.process.executeCommand(
            "node /tmp/tokamaq-launch.mjs",
            undefined,
            undefined,
            minutes * 60,
          );
          if (response.exitCode !== 0) throw Error();
          return response.result;
        },
        destroy: () => box.delete(60, true),
      };
    },
  };
}
