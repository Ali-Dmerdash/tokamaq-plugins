/// <reference types="node" />
import { execFile } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, rmdir, unlink, writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";
type Session = { readonly url: string; readonly token: string; readonly grant: string };
const tokamaqHeaders = (session: Session) => ({
  Authorization: "Bearer " + session.token,
  "Tokamaq-Caller-Grant": session.grant,
});

const folderPattern = /^turn-(\d+)-[A-Za-z0-9]+$/;
const configName = "claude.json";
const windows = process.platform === "win32";
const run = promisify(execFile);
// icacls prints the first ACE on the same line as the folder path, so the principal may carry that prefix;
// the account check matches by suffix. Inherited ACEs carry an "(I)" flag and count as extra entries.
const aclEntry = /^\s*(.+?):((?:\([A-Za-z]+\))+)\s*$/;

async function clear(folder: string) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (entry.isFile() && entry.name === configName) await unlink(join(folder, entry.name));
  }
  await rmdir(folder);
}

function active(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

// Windows ignores POSIX modes, so the folder is limited to the current account with icacls.
// Inheritance is removed so no parent ACE can add readers.
async function restrictWindows(dir: string) {
  await run("icacls", [dir, "/inheritance:r", "/grant:r", `${userInfo().username}:(OI)(CI)F`]);
}

// Fails closed: anything other than exactly one full-control ACE for the current account is rejected.
export async function assertPrivate(dir: string) {
  const user = userInfo().username.toLowerCase();
  const { stdout } = await run("icacls", [dir]);
  const entries = stdout.split(/\r?\n/).flatMap((line) => {
    const match = aclEntry.exec(line);
    return match ? [{ principal: match[1]!.toLowerCase(), rights: match[2]! }] : [];
  });
  const [only] = entries;
  const owner = only && (only.principal === user || only.principal.endsWith("\\" + user));
  if (entries.length !== 1 || !owner || !only!.rights.includes("(F)"))
    throw new Error("MCP turn storage is not private.");
}

async function privateParent(root: string | undefined) {
  if (!root || !isAbsolute(root)) throw new Error("No private storage for MCP turn configuration.");
  const parent = join(root, "mcp-turns");
  const created = await mkdir(parent, { recursive: true, mode: 0o700 });
  const stat = await lstat(parent);
  if (!stat.isDirectory()) throw new Error("MCP turn storage is not private.");
  if (windows) {
    if (created !== undefined) await restrictWindows(parent);
    await assertPrivate(parent);
  } else if (stat.mode & 0o077) {
    throw new Error("MCP turn storage is not private.");
  }
  return parent;
}

export async function sweep(root = process.env.TOKAMAQ_APP_DATA_DIR) {
  if (!root) return;
  await sweepParent(await privateParent(root));
}

async function sweepParent(parent: string) {
  for (const entry of await readdir(parent, { withFileTypes: true })) {
    const pid = folderPattern.exec(entry.name)?.[1];
    if (entry.isDirectory() && pid && !active(Number(pid))) {
      await clear(join(parent, entry.name)).catch(() => {});
    }
  }
}

export async function claudeMcp(session: Session, root = process.env.TOKAMAQ_APP_DATA_DIR) {
  const parent = await privateParent(root);
  await sweepParent(parent);
  const folder = await mkdtemp(join(parent, `turn-${process.pid}-`));
  const close = () => clear(folder).catch(() => {});
  try {
    if (windows) {
      await restrictWindows(folder);
      await assertPrivate(folder);
    }
    const mcpServers = {
      tokamaq: { type: "http", url: session.url, headers: tokamaqHeaders(session) },
    };
    const path = join(folder, configName);
    await writeFile(path, JSON.stringify({ mcpServers }), { mode: 0o600, flag: "wx" });
    return { args: ["--mcp-config", path], close };
  } catch (error) {
    await close();
    throw error;
  }
}
