// Link the offline reader to the exact database crate used by this checkout.
// Keep the Rust workspace and its Cargo.lock untouched.
import { mkdtemp, copyFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deleteTree, tokamaqCheckout } from "../plugin-build";

const root = tokamaqCheckout();
const work = await mkdtemp(join(tmpdir(), "tokamaq-v2-reader-"));
try {
  await copyFile(join(root, "Cargo.lock"), join(work, "Cargo.lock"));
  const file = (path: string) => JSON.stringify(path);
  await writeFile(
    join(work, "Cargo.toml"),
    `[package]
name = "tokamaq-plugin-cutover"
edition = "2024"
version = "0.1.0"
publish = false
[[bin]]
name = "tokamaq-plugin-cutover"
path = ${file(join(import.meta.dir, "rows.rs"))}
[dependencies]
tokamaq-db = { path = ${file(join(root, "packages/database"))} }
anyhow = "1"
serde = { version = "1", features = ["derive"] }
serde_json = { version = "1", features = ["float_roundtrip"] }
sha2 = "0.10"
tokio = { version = "1", features = ["rt", "macros"] }
[dev-dependencies]
tempfile = "3"
`,
  );
  for (const command of ["test", "build"]) {
    const child = Bun.spawn(
      ["cargo", command, "--offline", "--target-dir", join(root, "target"), "-j", "3"],
      {
        cwd: work,
        stdout: "inherit",
        stderr: "inherit",
      },
    );
    if ((await child.exited) !== 0)
      throw new Error(`cargo ${command} failed for the offline reader`);
  }
} finally {
  await deleteTree(work);
}
