import { open, realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

const MAX_READ_BYTES = 512 * 1024;

function checkRelative(root: string, file: string) {
  const name = relative(root, file);
  if (!name || name === ".." || name.startsWith(".." + sep) || isAbsolute(name))
    throw new Error("Path escapes the repository folder.");
}

/** Check both the requested path and the actual target of every symlink before I/O. */
export async function resolveRepoFile(root: string, filePath: string) {
  if (!isAbsolute(root) || isAbsolute(filePath)) throw new Error("Expected a repository-relative file.");
  const file = resolve(root, filePath);
  checkRelative(root, file);
  const [realRoot, target] = await Promise.all([realpath(root), realpath(file)]);
  checkRelative(realRoot, target);
  if (!(await stat(target)).isFile()) throw new Error("Choose a regular file.");
  return target;
}

/** Read the first bounded slice directly. Loading text never starts or waits for Git. */
export async function readRepoFile(root: string, filePath: string) {
  const target = await resolveRepoFile(root, filePath);
  const handle = await open(target, "r");
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error("Choose a regular file.");
    if (await realpath(target) !== target) throw new Error("File target changed while opening.");
    const buffer = Buffer.alloc(Math.min(info.size, MAX_READ_BYTES));
    const { bytesRead } = await handle.read(buffer, 0, buffer.byteLength, 0);
    const slice = buffer.subarray(0, bytesRead);
    const binary = slice.includes(0);
    return { binary, content: binary ? "" : slice.toString("utf8"), truncated: info.size > MAX_READ_BYTES };
  } finally {
    await handle.close();
  }
}
