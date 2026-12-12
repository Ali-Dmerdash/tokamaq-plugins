import { daytona } from "./daytona.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, randomBytes } from "node:crypto";
import { mkdtemp, stat, unlink, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { managed, vaultKey } from "./managed.mjs";

test("the vault survives restart and refuses a tampered connection", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "sandbox-store-"));
  const file = join(folder, ".sandbox-vault");
  t.after(async () => {
    await unlink(file);
    await rmdir(folder);
  });
  const vault = await vaultKey(folder);
  assert.equal(await vaultKey(folder), vault);
  if (process.platform !== "win32") assert.equal((await stat(file)).mode & 0o077, 0);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(vault, "hex"), nonce);
  const data = Buffer.concat([
    nonce,
    cipher.update("daytona-fixture"),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const load = () =>
    managed(
      vault,
      async () => ({ sealed: data.toString("hex"), generation: nonce.toString("hex") }),
      ({ apiKey }) => apiKey,
    )();
  assert.equal((await load()).driver, "daytona-fixture");
  data[15] ^= 1;
  await assert.rejects(load());
});

test("managed provisioning uses the bundled image and cleans up a timed-out create", async () => {
  let deleted;
  let request;
  class Provider {
    async create(params) {
      request = params;
      throw Object.assign(new Error("provider details"), { sandboxId: "pending" });
    }
    async get(id) {
      return {
        delete: async () => {
          deleted = id;
        },
      };
    }
  }
  const driver = daytona({ apiKey: "daytona-fixture" }, Provider);
  await assert.rejects(driver.create(15), /could not start/);
  assert.equal(deleted, "pending");
  assert.match(request.image.dockerfile, /@openai\/codex@/);
  assert.match(request.image.dockerfile, /@anthropic-ai\/claude-code@/);
  assert.ok(!JSON.stringify(request).includes("daytona-fixture"));
  assert.equal(request.ephemeral, true);
  assert.equal(request.ttlMinutes, 17);
});
