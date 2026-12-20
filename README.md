# Kanban 1.1.0 for OpenChamber

A single Pages entry for project-local Markdown boards. Built for OpenChamber
2.10.2. No Obsidian, Git repository or vault required.

![A sample project board in OpenChamber](docs/screenshots/board.png)

**Building from source?** Run `npm ci` and `npm run build` from the repository
root to create `dist/openchamber-kanban.zip`. Then follow
[Install and authorize](#install-and-authorize).

## Upgrade

1. Save or copy pending edits. In **Kanban → ⋯ → Project access…**, note
   the displayed host path and privately back up `roots.json` and any
   `linked-documents.json` there. The example is not your saved allowlist.
2. In **Settings → Extensions**, add the new `dist/openchamber-kanban.zip`.
   At **Extension already installed**, confirm the name is Kanban and choose
   **Reinstall**. For a folder install, keep the same path, disable the
   extension during file replacement, replace the built files with the
   1.1.0 folder contents, and enable it again.
3. Review grants if prompted (`sessions` + `service`), reopen Kanban and
   Refresh. If access is missing, check the displayed data path and restore
   only the reviewed backup if necessary.

Do **not** use Remove as an upgrade step. The 2.10.2 replacement path
preserves extension data; ordinary removal deletes it. This guidance is
based on the [published host code](docs/verification.md#upgrade-behavior),
not a live upgrade test.

## Install and authorize

1. In **Settings → Extensions**, add `dist/openchamber-kanban.zip` or select
   the built `dist/openchamber-kanban/` folder on the host. Keep a folder
   installation in place. Do not select the source checkout.
2. Review and approve **sessions** (project and worktree metadata; the grant
   also allows session metadata) and **service**. This is an unsandboxed Node
   process with the host user's OS privileges. It listens on authenticated
   loopback. No declared filesystem globs, shell commands, model requests,
   conversation reads or external network integrations are used.
3. Open **Pages → Kanban → … → Project access…**. This shows the exact
   `roots.json` path in the extension's `OPENCHAMBER_SERVICE_DATA_DIR` on the
   connected host, and a selectable example based on registered projects.
   Copy it into a **new, private regular file** at the displayed path using
   a trusted host editor. Review every entry independently and delete every
   project you do not intend to authorize. Example only:

   ```json
   {
     "projects": [
       { "id": "example-one", "directory": "/srv/example" },
       { "id": "example-two", "directory": "/srv/example/client" }
     ]
   }
   ```

   Use actual registry IDs and exact canonical absolute primary paths. No
   `~`, symlinks, trailing separators, wildcards, Chats or linked checkouts.
   A parent grant does not include subdirectories. The page cannot authorize
   itself. Absent or malformed configuration fails closed.
4. Choose **… → Refresh**. Only projects with recognized boards get tabs.
   Inaccessible roots and skipped files appear in Project access. To start
   an empty project, use **Create board…** and select it in the dialog.

The service cannot verify OpenChamber registrations itself. **Revoke access
by removing the entry from roots.json**, even after unregistering a project;
refresh the page to clear old content. Configuration is checked again at
write time. Disable the extension to stop the service. Remove it through
Settings → Extensions to uninstall. The host removes the service data
directory, including the allowlist, on uninstall; boards remain in their
projects. Remove a path installation's build folder separately if desired.

## Working with boards

- Choose a project tab. Drag a tab to the left or right edge of another
  tab, or focus it and press Alt+←/→. Order is saved per extension instance;
  the current board stays selected. New projects appear after ordered tabs.
  A single board shows its filename; the picker
  appears for two or more files. The archive is a view of the same board.
  On opening, the active project is preferred,
  then the last valid choice; manual choices survive refresh. Selection and
  **… → Default columns…** are instance preferences. Defaults only affect new
  boards. Column names cannot include standalone `^ref` tokens, which
  Markdown uses for block IDs. Creation never replaces an existing name.
- Board, column and card **⋯** menus open over the board. Use ↑/↓, Home,
  End and Enter, →/← for move destinations, and Escape to return to the
  trigger. Click outside to dismiss. Removing an empty column requires confirmation.
- Open card **⋯** or focus a card and press Enter. Save with Ctrl/⌘+Enter;
  Escape cancels. The editor replaces the card text and manages `^refs`
  automatically. In both Add and Edit, start with a title and put notes
  and `- [ ]` tasks on subsequent lines. The editor handles the base indent;
  add two spaces for deeper nesting. Trailing blank lines are ignored.
  Drag onto a card to insert before it, drop
  on a lane to append, use Up/Down or Alt+↑/↓, or select **Move to…**.
  Deletion and in-file archiving require confirmation. Keyboard focus follows
  the saved card, even without a ref, or its lane when the card is hidden.
  Create and Defaults controls lock while saving; a failed request leaves
  the dialog open with the submitted values for correction.
- The exact standard sequence **Inbox → Ready → Working → Verification →
  Done** uses lane-based completion. Checking a parent (click or Space) explicitly
  accepts and moves it to Done. Every recognized descendant checkbox must be
  complete. Unchecking it in Done reopens it in Verification. A collapsed
  destination stays collapsed. For a pre-existing mismatch, clicking an
  unchecked parent already in Done completes it in place after the same check;
  clicking a checked parent outside Done clears it in place. Editing text and
  completing subtasks do not accept a parent. Custom boards toggle in place
  and preserve checkboxes on moves.
  Reordering, adding or renaming lanes can change whether the sequence is
  standard. Column **⋯** offers rename, move and removal of empty columns;
  the chevron changes the ` | >` marker on writable boards.

## Active and Archive

Choose **Active** or **Archive (count)** beside the filename. Switching views
does not change the file. Archived cards are read-only and links still work.
`Board.md#archive` opens the archive; `Board.md#^card-id` finds a card in
either view. Old `_done.md` links fall back to the canonical board when the
companion no longer exists.

- Use **Card actions → Archive…** on a checked card with completed subtasks.
  Standard workflow boards require Done. New entries go first in one flat
  list below `***` and `## Archive`, before any plugin settings.
- **Restore to Done** preserves completion and the full subtree. Reopen it
  separately if needed. Custom boards remember the original list in an
  indented `<!-- kanban:from=… -->` comment, removed on restore. Choose a
  destination if the original list was renamed or is missing.
- No retention limit, automatic sweep or file migration runs in the extension.
  Legacy `_done.md` files remain readable until migrated. The offline tool
  and recovery process are described in [archive migration](docs/verification.md#archive-migration).

## Card links

Click an underlined link or focus it and press Enter. Drag from elsewhere
on the card to move it. Links work in read-only boards too.
Click outside a document preview, press Escape or choose **Close** to dismiss it.

- **Web:** Markdown links and bare HTTP(S) URLs open through OpenChamber.
- **Boards:** `[Review](Board.md#^card-id)` opens the referenced card;
  `#^card-id` targets this board. `#column-name` targets a column.
  A folded destination opens for viewing without editing its Markdown.
  Legacy `[[kanban/Board#^card-id|Review]]` links prefer this project, then
  a unique matching board. Duplicate or missing targets are reported.
- **Documents:** Prefer board-relative links like `[Guide](docs/Guide.md#setup)`.
  Local `file:///` paths, relative paths between registered projects and
  `[[project/docs/Guide.md#Setup|Guide]]` are resolved on click. Legacy wiki
  prefixes matching a unique project directory or its `-docs` alias are
  supported. Extensionless project wiki paths default to `docs/` and `.md`.
  The dialog offers **Copy path**, including the fragment, even when preview
  is unavailable. No board migration is necessary.

**Enable read-only previews:** Beside `roots.json` on the connected host,
create a private `linked-documents.json` with the same `{"projects":[…]}`
format and just the **destination** project entries you approve. Both files
must authorize the destination. Remove the entry from the second file to
turn previews off for that project. Board navigation needs only `roots.json`.

The service checks the link against a saved card at the current revision.
Eligible files are regular UTF-8 Markdown in the project root or under
`docs/`, `fleet/`, `provisioning/` or `research/`, and JSON under `research/`
(512 KiB maximum, no hidden components or symlinks). The preview shows
plain text and highlights a matching heading or block. Missing headings
leave the full document visible. Code examples and embedded images stay inert.

## Format and limits

- Direct, regular `.md` children only. Top YAML must contain `view: board`
  or `kanban-plugin: board`, `basic`, `list` or `table`. New files use both
  board markers. Discovery reads a 16 KiB header plus one boundary byte,
  up to four files per scan and three projects concurrently from this page.
  Open reads only the selected board (UTF-8, 512 KiB maximum). Requests
  including JSON framing must fit 64,000 characters. Hard links are refused.
- CommonMark H2 lanes and top-level list items, nested tasks and indented
  continuations. Standard ATX headings are editable. Use standalone `%%`
  comment/settings blocks, HTML comments and fenced examples. Unknown
  boundaries, lazy unindented continuations, mixed comment/card content and
  unsafe column changes may be read-only. Existing refs are kept; unreferenced
  cards use source offsets scoped to a specific revision. Unchanged source
  regions, including YAML, remain intact. A heading's trailing HTML comment,
  `%% … %%` or block ID moves with it and survives rename and collapse.
  Removing a heading with that metadata is blocked. Standalone block IDs
  with uncertain ownership lock their section. For cards with nested refs,
  use the inline editor for the title only; checkbox controls can still
  toggle subtasks. To edit a referenced subtree, use a trusted Markdown
  editor. Text display supports simple bold,
  inline code, tags, dates and card links. No HTML execution, automatic URL fetching,
  embed rendering or vault resolution.
- Ambiguous archive structure blocks edits. The 512 KiB file limit covers
  active and archived cards together.
- The SDK supplies no explicit Chats flag or authoritative active project ID.
  The page filters the known Chats ID and the display name `Chats` (also
  excluding a real project of that name), matches directory and worktree
  metadata, and warns on incomplete metadata. The service rejects standard
  Git linked-worktree `.git` pointers. A renamed special scope, unreported
  copy or unusual checkout layout cannot always be inferred: never authorize
  those paths. See [the release proof](docs/sdk-feasibility.md).

## Conflicts and recovery

Focus, visibility changes, Refresh and a five-second visible-page check
detect changes. With a draft, copy it before cancelling and reloading, then
reapply manually. If clipboard access is unavailable, Copy selects the text
for Ctrl/⌘+C. Drafts live in memory only; a supported host gets a page dirty
signal. Copy before force-closing. After timeouts, permission changes or an
uncertain save, refresh and check the disk version before retrying.

Writes serialize per project in this service. They verify root and file
identity, compare the source revision again after syncing a temporary file,
preserve ordinary permission bits on edits, then rename within the directory.
Creation uses an exclusive hard link from a complete temporary file, requiring
a filesystem that supports links. Creation starts private (0600). Atomic
replacement does not preserve ownership, ACLs or extended attributes. A
different process can still race the last check and rename or replace a parent
directory; there is no cross-process compare-and-swap. Use trusted local
directories and backups. After a crash, inspect any `.kanban-*.tmp` alongside
the original with the service stopped; recover wanted text manually. No
automatic rollback or guarantee against power loss.

## Build and check

Tested with Node 26.7.0, npm 11.19.0 and installed Chrome. Use modern Node
with native TypeScript stripping. Dependencies and lockfile are local.

```sh
npm ci
npm run typecheck
npm test
npm run smoke
npm run build
npm run validate
```

`smoke` builds and runs headless Playwright in a temporary browser profile
(`CHROME_CHANNEL` defaults to `chrome`), using an isolated iframe and the
production bundles. The parent message responder is simulated. `validate`
runs the installed SDK checker via esbuild and verifies all ZIP bytes against
the folder. For `npm run proof`, first extract the exact public web artifact
as described in [sdk-feasibility.md](docs/sdk-feasibility.md). See
[verification notes](docs/verification.md) for test coverage and limitations.

Reviewed build: **38/38 tests**, 1/1 released SDK proof, simulated-host Chrome
smoke including keyboard focus and delayed form failures, SDK/ZIP validation
and a byte-identical clean rebuild passed. The 219,428-byte ZIP has SHA-256
`88c2ae8aa179ef74c8f8373a0a2b5e28b125c6852769c1d44591cb3c93f1684a`.
Actual host installation remains unverified.

### Manual host smoke checklist

In an isolated approved host with two disposable primary projects and one
linked checkout:

1. Install each format separately; confirm a single Kanban page beside Stats,
   no panel, and both grants. Confirm missing configuration is visible.
2. Authorize the primaries, refresh, and create a board in each. Verify the
   checkout stays untouched. Change defaults, create an additional board and
   reopen to check preferences. Repeat creation with an existing filename.
3. Check light/dark and narrow layouts. Hover scrolling lanes and open each
   menu; cards should stay still. Try the single-file label, second-board
   picker, keyboard and drag moves, blocked and successful checkbox completion,
   reopening, archive confirmation, switching views, following an archived
   card link and restoring a disposable card to Done.
4. Reorder project tabs, reopen the page and check the order. Add a card
   with `->`, a checklist and a trailing return; edit and save it again.
   Verify one editor, no editable ID, and the same ID on disk. Click a web
   link, a `#^ref` link and a document heading with and without preview access.
5. Edit externally during a draft; verify leave warning, copy and reload.
   Revoke one root, refresh, and check that access is blocked. Uninstall;
   confirm both projects retain their Markdown.
