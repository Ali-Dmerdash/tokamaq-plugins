import { createDecipheriv, randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function vaultKey(directory) {
  const file = join(directory, ".sandbox-vault");
  try {
    await writeFile(file, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  const key = await readFile(file, "utf8");
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error("Invalid sandbox vault.");
  return key;
}

export function managed(vault, send, create) {
  let current;
  return async () => {
    const record = await send({ command: "credentials" });
    if (!record) {
      current = undefined;
      return;
    }
    if (current?.generation !== record.generation) {
      const data = Buffer.from(record.sealed, "hex");
      const cipher = createDecipheriv(
        "aes-256-gcm",
        Buffer.from(vault, "hex"),
        data.subarray(0, 12),
        { authTagLength: 16 },
      );
      cipher.setAuthTag(data.subarray(-16));
      const apiKey = Buffer.concat([
        cipher.update(data.subarray(12, -16)),
        cipher.final(),
      ]).toString("utf8");
      current = { generation: record.generation, driver: create({ apiKey }) };
    }
    return current;
  };
}
