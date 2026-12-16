import type { FileEntry } from "../../../server/files";

export type TreeDir = {
  readonly kind: "dir";
  /** What the row shows. A chain of folders with nothing else in them is one row: "packages/ui/src". */
  readonly name: string;
  /** The deepest folder of the chain, relative to the repository. */
  readonly path: string;
  readonly modified: boolean;
  readonly children: readonly TreeNode[];
};
export type TreeFile = {
  readonly kind: "file";
  readonly name: string;
  readonly path: string;
  readonly modified: boolean;
};
export type TreeNode = TreeDir | TreeFile;

type Building = { name: string; path: string; modified: boolean; dirs: Map<string, Building>; files: TreeFile[] };

/**
 * A repository's flat file list as a tree: folders first, then files, each by
 * name. A folder is marked modified when anything under it is.
 */
export function buildTree(files: readonly FileEntry[]): TreeNode[] {
  const root: Building = { name: "", path: "", modified: false, dirs: new Map(), files: [] };
  for (const file of files) {
    const parts = file.path.split("/");
    let dir = root;
    for (let depth = 0; depth < parts.length - 1; depth++) {
      const part = parts[depth]!;
      let next = dir.dirs.get(part);
      if (!next) {
        next = { name: part, path: dir.path ? `${dir.path}/${part}` : part, modified: false, dirs: new Map(), files: [] };
        dir.dirs.set(part, next);
      }
      if (file.modified) next.modified = true;
      dir = next;
    }
    dir.files.push({ kind: "file", name: parts[parts.length - 1]!, path: file.path, modified: file.modified });
  }
  return finish(root);
}

function finish(dir: Building): TreeNode[] {
  const dirs = [...dir.dirs.values()].map(compact).sort((a, b) => a.name.localeCompare(b.name));
  const files = [...dir.files].sort((a, b) => a.name.localeCompare(b.name));
  return [...dirs, ...files];
}

function compact(dir: Building): TreeDir {
  let name = dir.name;
  let current = dir;
  // "packages" holding only "ui" holding only "src" reads as one row.
  while (current.files.length === 0 && current.dirs.size === 1) {
    current = current.dirs.values().next().value!;
    name = `${name}/${current.name}`;
  }
  return { kind: "dir", name, path: current.path, modified: dir.modified, children: finish(current) };
}

/** Whether `filePath` sits somewhere under the folder `dirPath`. */
export function isUnder(filePath: string | undefined, dirPath: string): boolean {
  return Boolean(filePath?.startsWith(`${dirPath}/`));
}
