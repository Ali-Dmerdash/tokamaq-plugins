import type { RepoTree } from "../../../server/files";

/** A run of text, lit when the search matched it. */
export type Segment = { readonly text: string; readonly hit: boolean };

export type FileMatch = {
  /** Unique across repositories; also the option's value in the list. */
  readonly id: string;
  readonly repoPath: string;
  readonly path: string;
  readonly modified: boolean;
  /** The file's own name: "styles.css". */
  readonly name: readonly Segment[];
  /** Where it lives, repository first: "tk-api/src/styles". */
  readonly place: readonly Segment[];
};

export type SearchResult = {
  readonly matches: readonly FileMatch[];
  /** Every file that matched, including those past the limit. */
  readonly total: number;
  /** Every file looked at, across all repositories. */
  readonly searched: number;
};

type Found = { rank: number; repo: RepoTree; path: string; modified: boolean; slash: number; hits: number[] };

function run(start: number, length: number): number[] {
  return Array.from({ length }, (_, offset) => start + offset);
}

/** The first place each letter of `needle` appears in order, or nothing when one is missing. */
function inOrder(text: string, needle: string): number[] | undefined {
  const hits: number[] = [];
  let from = 0;
  for (const letter of needle) {
    const at = text.indexOf(letter, from);
    if (at < 0) return undefined;
    hits.push(at);
    from = at + 1;
  }
  return hits;
}

function segments(text: string, offset: number, hits: ReadonlySet<number>): Segment[] {
  const out: Segment[] = [];
  for (let index = 0; index < text.length; index++) {
    const hit = hits.has(offset + index);
    const last = out[out.length - 1];
    if (last && last.hit === hit) out[out.length - 1] = { text: last.text + text[index], hit };
    else out.push({ text: text[index]!, hit });
  }
  return out;
}

/**
 * Finds files by what a person types in "Go to file". A name that starts with
 * the text comes first, then a name that holds it, then a name with its letters
 * in order, then the same two tests on the whole path. Text with a slash is
 * matched against the path only. Ties go to changed files, then shorter paths.
 */
export function searchFiles(repos: readonly RepoTree[], query: string, limit = 50): SearchResult {
  const needle = query.toLowerCase().replace(/\s+/g, "");
  let searched = 0;
  const found: Found[] = [];
  for (const repo of repos) {
    searched += repo.files.length;
    if (!needle) continue;
    for (const file of repo.files) {
      const slash = file.path.lastIndexOf("/") + 1;
      const path = file.path.toLowerCase();
      const name = path.slice(slash);
      let rank: number | undefined;
      let hits: number[] | undefined;
      if (!needle.includes("/")) {
        const at = name.indexOf(needle);
        if (at >= 0) {
          rank = at === 0 ? 0 : 1;
          hits = run(slash + at, needle.length);
        } else if ((hits = inOrder(name, needle)?.map((index) => index + slash))) rank = 2;
      }
      if (rank === undefined) {
        const at = path.indexOf(needle);
        if (at >= 0) {
          rank = 3;
          hits = run(at, needle.length);
        } else if ((hits = inOrder(path, needle))) rank = 4;
      }
      if (rank === undefined || !hits) continue;
      found.push({ rank, repo, path: file.path, modified: file.modified, slash, hits });
    }
  }
  found.sort(
    (a, b) =>
      a.rank - b.rank ||
      Number(b.modified) - Number(a.modified) ||
      a.path.length - b.path.length ||
      a.path.localeCompare(b.path) ||
      a.repo.name.localeCompare(b.repo.name),
  );
  const matches = found.slice(0, limit).map(({ repo, path, modified, slash, hits }): FileMatch => {
    const lit = new Set(hits);
    const folder = slash ? path.slice(0, slash - 1) : "";
    return {
      id: `${repo.path}\n${path}`,
      repoPath: repo.path,
      path,
      modified,
      name: segments(path.slice(slash), slash, lit),
      place: [{ text: folder ? `${repo.name}/` : repo.name, hit: false }, ...segments(folder, 0, lit)],
    };
  });
  return { matches, total: found.length, searched };
}
