import { describe, expect, test } from "vitest";
import type { RepoTree } from "../src/server/files";
import { searchFiles } from "../src/client/ui/files/search";
import { buildTree, isUnder } from "../src/client/ui/files/tree-model";

function repo(name: string, files: readonly (string | [string, true])[]): RepoTree {
  const entries = files.map((file) =>
    typeof file === "string" ? { path: file, modified: false } : { path: file[0], modified: true },
  );
  return {
    name,
    path: `/${name}`,
    primary: true,
    branch: "main",
    isGit: true,
    files: entries,
    modifiedCount: entries.filter((entry) => entry.modified).length,
  };
}

const text = (segments: readonly { text: string }[]) => segments.map((segment) => segment.text).join("");
const lit = (segments: readonly { text: string; hit: boolean }[]) =>
  segments.filter((segment) => segment.hit).map((segment) => segment.text).join("|");

describe("Go to file search", () => {
  const repos = [
    repo("tk-test", [["styles.css", true], "assets/style-guide.md", "index.html"]),
    repo("tk-api", [["src/styles/reset.css", true], "src/system/types.ts", "scripts/deploy.ts"]),
  ];

  test("ranks a name that starts with the text first, then paths holding it, then letters in order", () => {
    const { matches, total, searched } = searchFiles(repos, "sty");
    expect(matches.map((match) => `${text(match.place)}:${text(match.name)}`)).toEqual([
      "tk-test:styles.css",
      "tk-test/assets:style-guide.md",
      "tk-api/src/styles:reset.css",
      // s-t in "scripts" and y in "deploy": letters in order anywhere in the path still count, last.
      "tk-api/scripts:deploy.ts",
      "tk-api/src/system:types.ts",
    ]);
    expect(total).toBe(5);
    expect(searched).toBe(6);
    expect(lit(matches[0]!.name)).toBe("sty");
    // The folder holds the text, so the folder is lit and the name is not.
    expect(lit(matches[2]!.place)).toBe("sty");
    expect(lit(matches[2]!.name)).toBe("");
    expect(matches[0]!.modified).toBe(true);
  });

  test("an empty or unmatched search returns nothing but still counts what it looked at", () => {
    expect(searchFiles(repos, "  ")).toEqual({ matches: [], total: 0, searched: 6 });
    expect(searchFiles(repos, "styx")).toEqual({ matches: [], total: 0, searched: 6 });
  });

  test("text with a slash matches the path, and the limit keeps the full count", () => {
    const paths = searchFiles(repos, "src/sys").matches.map((match) => match.path);
    // The path that holds the text comes before one that only has its letters in order.
    expect(paths).toEqual(["src/system/types.ts", "src/styles/reset.css"]);
    expect(searchFiles(repos, "assets/").matches.map((match) => match.path)).toEqual(["assets/style-guide.md"]);
    const capped = searchFiles(repos, "s", 2);
    expect(capped.matches).toHaveLength(2);
    expect(capped.total).toBeGreaterThan(2);
  });

  test("the same path in two repositories is two results", () => {
    const twins = [repo("a", ["README.md"]), repo("b", ["README.md"])];
    const { matches } = searchFiles(twins, "readme");
    expect(matches.map((match) => match.repoPath)).toEqual(["/a", "/b"]);
    expect(new Set(matches.map((match) => match.id)).size).toBe(2);
  });
});

describe("file tree model", () => {
  test("folders come first and a chain of single folders is one row", () => {
    const tree = buildTree([
      { path: "README.md", modified: false },
      { path: "packages/ui/src/menu.tsx", modified: true },
      { path: "packages/ui/src/primitives/row.tsx", modified: false },
      { path: "app/main.ts", modified: false },
    ]);
    expect(tree.map((node) => `${node.kind}:${node.name}`)).toEqual(["dir:app", "dir:packages/ui/src", "file:README.md"]);
    const packages = tree[1]!;
    expect(packages).toMatchObject({ kind: "dir", path: "packages/ui/src", modified: true });
    if (packages.kind !== "dir") throw new Error("expected a folder");
    expect(packages.children.map((node) => `${node.kind}:${node.name}:${node.modified}`)).toEqual([
      "dir:primitives:false",
      "file:menu.tsx:true",
    ]);
  });

  test("isUnder is true only for files inside the folder", () => {
    expect(isUnder("packages/ui/src/menu.tsx", "packages/ui")).toBe(true);
    expect(isUnder("packages/ui-kit/a.ts", "packages/ui")).toBe(false);
    expect(isUnder(undefined, "packages")).toBe(false);
  });
});
