// Local drift check only. Paper's source links identify exports but do not
// synchronize Solid, CSS, screenshots or instance overrides.
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import manifest from "./paper.json";

const root = resolve(import.meta.dirname, "..");
const runtime = process.env.TOKAMAQ_DIR || resolve(realpathSync(resolve(root, "node_modules/@tokamaq/sdk")), "../..");
for (const [file, reviewed] of Object.entries(manifest.reviewed)) {
  const path = resolve(file.startsWith("packages/") ? runtime : root, file);
  const digest = createHash("sha256").update(readFileSync(path)).digest("hex").slice(0, 16);
  if (digest === reviewed) continue;
  const link = manifest.components.find((entry) => entry.file === file);
  console.error(`${link?.exportName ?? "Screen/styles"}: review ${file} (${digest})`);
  process.exitCode = 1;
}
if (process.exitCode) console.error(`Compare the app with ${manifest.page} before updating scripts/paper.json.`);
else console.log("Paper: tracked source files match the reviewed revisions.");
