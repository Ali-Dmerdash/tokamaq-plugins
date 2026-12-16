/// <reference types="node" />
import { LOCAL_USER, runner, v } from "@tokamaq/sdk";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export const save = runner.action({
  args: { data: v.string() },
  async handler(ctx, { data }) {
    if (ctx.auth.user.id !== LOCAL_USER) throw new Error("Images require a local chat.");
    if (data.length > 900000) throw new Error("Image too large.");
    const bytes = Buffer.from(data, "base64");
    const signature = bytes.subarray(0, 8).toString("hex");
    const extension = signature === "89504e470d0a1a0a" ? "png" : signature.startsWith("ffd8ff") ? "jpg" : null;
    if (!extension) throw new Error("Expected a PNG or JPEG image.");
    const path = join(tmpdir(), "tokamaq-" + randomUUID() + "." + extension);
    await writeFile(path, bytes, { mode: 0o600, flag: "wx" });
    return path;
  },
});
