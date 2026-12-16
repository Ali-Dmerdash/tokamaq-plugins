# Code sync

Gives members their own copy of a thread's Git project, starting at the
creator's recorded commit. The creator keeps working in their own folder on the device where they started the thread. Their other devices can get their own copy.

## Screens

Code sync has no screen of its own. It adds to chat's open thread and to
ai's agent row, and shows nothing in a thread with no code (no base, or a
folder without Git). Paper page: `App 1:1 · Code sync plugin`, chat's open
thread with every plugin on, one artboard per state.

| State | What the person sees | Where | Source | Paper artboard |
| --- | --- | --- | --- | --- |
| Get the code | "Where should this computer keep the project?", then "Choose folder…" or "Get the code" for the default location | ai's agent row, under the composer box (member with no folder here) | `src/client/ui/get-the-code.tsx` | `Code sync · get the code` |
| Getting the code | the line says "Getting the code…", no button | same | same | `Code sync · getting the code` |
| A failure | the plugin's message ("The creator has to push commit 1a2b3c4d before you can get the code.", "Couldn't reach git@host:team/app.git. Check that you have access to it, or ask the creator." (a remote on disk shows its last two parts)), then "Try again" | same | same | `Code sync · base not pushed`, `Code sync · remote unreachable` |
| No remote, friend | "Choose where to keep this project. The creator still needs to share a Git remote." and "Choose folder…" | same | same | `Code sync · friend, no remote` |
| No remote, creator | "Sharing code needs a Git remote" in `text-label text-ink-3` | ai's `statusExtras`, before ai's own line | `ui/notices.tsx` (`NeedsRemote`) | `Code sync · creator, no remote` |
| No Runner (browser) | "A copy of the code needs the Tokamaq desktop app", no button | ai's agent row | `ui/get-the-code.tsx` | `Code sync · browser` |
| Runner unavailable | A missing or different build points to Settings → Plugins; an offline or lost Runner says to reopen Tokamaq | ai’s status row, the folder dialog and the set-aside row | `ui/get-the-code.tsx`, `ui/notices.tsx` | `Code sync · build missing` |
| Version line | Chip after the title: "Version 3", "Starting commit" (version 0), "Getting version 4…" while catching up (shown after 300 ms, so the sender's own version never flashes it) | chat's header, after the folder chip | `ui/version-chip.tsx` | `Code sync · version`, `Code sync · getting version` |
| Skipped files | Collapsible trigger "12 files above 100 MB can't be synced (coming soon)"; its panel lists each `FileName` with its size in `text-data` | chat's `footer`, last reply of the turn; the same for the sender, every receiver and a browser | `ui/notices.tsx` (`SkippedNotice`) | `Code sync · skipped files` |
| Set-aside edit | "Your edit to project.txt was set aside: version 2 changed it too. Your next turn asks the agent to combine them." and a quiet Button "Drop my edit" | chat's composer `top`, above the prompt (only on the member's own device) | `ui/notices.tsx` (`SetAsideNotice`) | `Code sync · set-aside edit` |
| No code | nothing: ai's "Only Sam can run the agent here" stays as it is, no chip | | | `Code sync · no code` |

A listener attached to chat's thread header watches readable version heads
once per window and asks its Runner to catch up; it also records the base on
the creator's device when they open a thread without a recorded remote.
The header keeps the version slot even when Code hides the folder chip.
The Runner resolves the creator's checkout locally; the version badge only
needs the caller's folder status. After the creator adds and pushes a remote, reopening the project lets a
friend choose Get the code without waiting for another turn. It draws nothing.

Choose folder opens a dialog that asks for the path to an existing parent folder on this computer. The
Runner saves this choice locally for the member, device and thread. It makes a
new subfolder inside that parent when cloning. Until the creator has a remote,
the row shows “Folder saved. Waiting for the creator’s Git remote.” with
“Change folder…”. A saved destination does not grant access to run the agent:
only a successful registered copy does. The fallback dialog and waiting state are on the “Code sync · choose folder” and
“Code sync · folder saved” artboards. Desktop members can still use “Get the
code” for the default app folder. Browser-only members cannot pin a folder.

Adopting an existing clone (`copies.get` with `path`) is not in the window
yet. Choosing a parent for a new copy never adopts or changes an existing clone.

## Data and actions

- `bases` stores one state per thread: a remote URL, commit and optional branch;
  a Git project with no remote; or a folder without Git. `bases.get` reads it.
  `base.record` finds it on the creator's device; the first creator turn can
  also record it. `bases.record` keeps the first state, except that a remote
  can replace either state without one.
- `copies` stores a folder per thread, member and device. `copies.mine` reads
  it. `copies.get` clones the project or adopts a clean clone, checks out the
  base detached and uses `copies.record` to register the folder at version 0.
- The window can show `IsCreator`, `NoBase`, `NoGit`, `NoRemote`,
  `RemoteUnreachable`, `BaseNotPushed`, and `NoDataFolder`. Choosing a folder
  can also show `NotAFolder`, `NotAClone`, `OtherProject`, or `NotClean`.
- `versions` stores one row per published turn and `heads` stores the newest
  number per thread. `versions.publish` accepts a bundle only on top of that
  head. A retry for the same turn returns the existing row. `versions.list`,
  `versions.newest`, and `versions.forTurn` are readable by thread members.
- After a turn finishes, stops or fails in the agent, the Runner makes a
  version commit from Code's after snapshot with one parent: the recorded
  base or the previous version. It applies per-directory `.tcsignore` rules
  and leaves out changed blobs over 100 MB, retaining the
  previous blob for a tracked file. It writes hidden version refs and uploads
  a Git bundle containing only the objects new since the parent. The bundle
  names the temporary `versions/turn-<turn>` ref; the sender keeps
  `versions/<number>` after publication. If the sender made Git commits that
  receivers do not already have from the previous version, the bundle also
  carries its HEAD and receivers save it under `versions/<number>-head`.
  The sharing filters apply to the version tree. The bundle's Git history
  contains what the sender explicitly committed.
- The Runner sends bundles through Tokamaq file storage. Each turn has one
  path, `threads/<threadKey>/turn-<turnKey>.bundle`, with a 1 GB limit separate
  from the per-file limit for shared edits. The server records the stored
  bundle's checksum and size. A retry replaces an unpublished bundle at that
  path, and a refused publish drops its upload.
- The Runner journals a turn's starting version under its device's app data
  and records the folder's position after publishing, including for the
  creator. The next turn's folder preparation and `versions.recover` retry
  pending turns after interruption or a lost reply. If someone already published on
  the same parent, the pending turn's edits stay in its local folder.
- `versions.catchUp` catches up the caller's copy, or the creator's thread
  folder, without touching a folder in an active turn on this device. Code
  invokes the same preparation before taking the turn's before snapshot.
  The local position is authoritative. `copies.reached` mirrors a member's
  position to that device's copy row; the creator has no copy row.
- Catch-up checks and fetches every missing bundle before updating the
  folder once. Its update journal lets the Runner repeat an interrupted
  update before it starts another. It applies the incoming changes without
  touching unrelated files. It merges edits in separate parts of a text file.
  Overlapping edits, delete against edit (including the old name in a rename),
  binary clashes and file type changes set the member's edit aside and install
  the incoming file. When a file and folder clash, catch-up saves the
  obstructing local edits and installs the incoming file or folder.
  Two different additions to the same path are a clash,
  since there is no common file to merge. The journal saves the plan before
  updating files. On restart, new edits made since that plan stay in place and
  appear in `differs`. If a filesystem obstacle prevents the update, the copy
  does not advance past it. The action returns
  `setAside: { number, ref, paths }` when it set edits aside.
  Clean merges leave the member's part unstaged relative to the incoming
  version. Other shared edits appear unstaged unless they were committed on
  the sender's branch and the receiver's HEAD can fast-forward. Set-aside
  snapshots and unrelated paths leave the member's staged entries alone. An outside process can see a partially updated folder
  between writes, and a save at the same instant as a replacement can
  still race the comparison.
- A set-aside is a hidden local Git commit at
  `refs/tokamaq/threads/<thread>/set-aside/<version>`. The `setAsides` table
  keeps its ref and affected paths per member and device. `setAsides.mine`
  lists those records, and `setAsides.drop` removes the ref and record.
  The next agent turn sees a prompt note explaining how to retrieve and combine
  those edits. If its after hook never runs, the next turn carries the note.
  The record remains available until dropped.
- Deleting a thread drops its `bases`, `copies`, `versions`, `heads` and
  `setAsides` rows and stored bundles, including uploads that finished without
  a version row. The local deletion hook removes version and set-aside refs and
  leaves the folders in place.

## What it adds to others

All actions are in `src/client/api.tsx`.

| Target | Action | What is drawn |
| --- | --- | --- |
| `chat.find("Header")` | attach | Nothing: the version watcher, and recording the base when the creator opens a thread |
| `chat.find("FolderChip")` | after | The version chip (`Chip`, `ms-2 shrink-0`, named "Code: Version 3") |
| `ai.find("span", { in: "OpenThreadRow", role: "status" })` | layer | The Get the code line, progress and failures, drawn into ai's own status span through `Original`, with the button after it. ai's text stays while a turn is stopping, in a thread with no code, and once the member has a folder |
| `ai.find("statusExtras")` | append | The creator's "Sharing code needs a Git remote" |
| `chat.find("footer")` | append, last reply of a turn | The skipped-files notice |
| `code.find("div", { in: "SnapshotNotice" })` | hide, when the turn's version lists skipped files | code's own "Skipped files over 100 MB:" list, which says the same on the sender's side only |
| `chat.find("top")` | prepend, open threads | The set-aside notice |

The ai span and code's div have no `data-part`, so both builds warn that the
searches reach unnamed elements. Naming them is a one-line change in each
plugin, left to their owners.

## If you change X, check Y

- ai's agent row for a member with no folder (`OpenThreadRow`: `h-8 px-3`,
  one `role="status"` span): the Get the code layer draws into that span and
  puts its sm button (`ms-2`) after it. If ai changes the line's markup, its
  text for a stopping turn, or when it shows the row, check every Get the
  code state. Once `turns:canRun` is true ai draws its normal row and the
  hint goes away by itself; that depends on chat's `memberFolders` lookup
  reading the copy row live.
- ai's `statusExtras` slot (a `contents` span before ai's status line): the
  creator's remote line ends with `me-3`, so it stays apart from ai's own
  line ("esc to stop"); with no line after it the row ends 12 px wider.
- chat's header (`gap-2`, chips after the title): the version chip follows
  chat's folder chip (`ms-2 shrink-0`), so code's branch chip and the folder
  stay side by side. If chat drops or renames `FolderChip`, the chip loses
  its place. "Getting version 4…" is wider than "Version 4"; nothing after
  it but the header's `flex-1` gap moves. The title truncates first.
- chat's `footer` (gap 8) and message column (760): the skipped-files notice
  spans the column like code's change card above it, so the sizes line up
  with the card's right edge. The kit's Collapsible trigger brings its own
  `ps-2`; the list rows use the same inset.
- code's skipped list (`SnapshotNotice`'s div): if code names or moves it,
  update the hide. If code's size rule and the version tree's rule split
  again, the hidden list may name files the version list does not.
- chat's composer `top`: the set-aside row uses ai's permission card padding
  (`py-1 ps-3 pe-1`); both can show at once, the set-aside first.

- Copy ownership and lookup: check chat's `memberFolders` contract and
  `folders.callerFolder`; a member gets only their own device's folder.
- Recording or supplying a folder: check ai's `turns:canRun` subscription and
  that a turn starts in the supplied folder. Recording a base never stops a
  creator's turn.
- Size limit: check both Code's snapshot rule for new files and Code Sync's
  version tree rule for changed blobs. Both read the Runner's
  `TOKAMAQ_SYNC_MAX_FILE_BYTES` as a positive integer override.
- Changing bundle prerequisites or the local journal: check five-version
  catch-up, before snapshots, and a Runner restart during download and apply.

## Primitives used

`Button` (`quiet`, `sm` in the agent row, `md` on the tray), `Chip`,
`Collapsible` (`quiet` trigger), `FileName`.

Hand-built because the kit has no notice or card: the set-aside row (a flex
row with the permission card's padding, the text in `text-row`) and the
skipped-files list rows (`h-6` rows of `FileName` and a size). Both use only
tokens and layout classes.

## Open questions

- "Starting commit" for a copy at version 0 is not from the ticket, which only
  names "version N" and "getting version N".
- A failure stays on the line until "Try again" or a reload; nothing clears
  it when the creator pushes.
- One set-aside row per catch-up that set edits aside; several rows stack
  above the prompt with no limit.
