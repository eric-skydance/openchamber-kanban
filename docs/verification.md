# Verifying Kanban 1.1.0

The [build and check commands](../README.md#build-and-check) exercise the
extension against OpenChamber 2.10.2. Tests use disposable project directories
and synthetic data. They do not need your OpenChamber account or real boards.

- `npm test` covers discovery, manifests, Markdown edits, completion rules,
  archived cards, links, migration and filesystem persistence. It exercises
  conflicting edits, revocation, interrupted writes, symlinks and hard links.
- `npm run smoke` runs the bundled page and service in Chrome with a simulated
  host. It checks keyboard and pointer interactions, small screens, light and
  dark themes, draft recovery, project ordering, navigation and restoration.
  Generated captures stay in `docs/evidence/` and can include temporary paths.
- `npm run proof` uses the [published host modules](sdk-feasibility.md)
  to check project enumeration and file-access boundaries. Follow the
  extraction instructions there first.
- `npm run validate` runs the SDK checker, validates the manifest and compares
  each ZIP entry against the built folder. The release contains only the
  manifest, page, service, styles, icon, HTML and third-party notices.

These tests do not exercise a live installation. Use the
[manual checklist](../README.md#manual-host-smoke-checklist) to verify host
permissions, navigation and clipboard behavior on your platform.

## Upgrade behavior

In `@openchamber/web@2.10.2`, `build/server/lib/guests/install.js` preserves
extension data when replacing a ZIP with the same extension ID. Removing an
extension can delete its data directory. Back up reviewed access lists before
an upgrade and choose **Reinstall**.

## Archive migration

![Archived cards with their subtasks and restore controls](screenshots/archive.png)

Kanban reads a flat `## Archive` list following a thematic break, before
plugin settings. This follows the [Obsidian Kanban archive format](https://github.com/mgmeyers/obsidian-kanban/blob/5134c05ad9a7861f551cd15d57cf50db8394901a/src/parsers/formats/list.ts#L429-L450).
Custom boards also record the source list as an indented comment. A
third-party editor may remove comments, so check the destination on restore.

For older boards with a separate `Board_done.md` next to `Board.md`, an
optional offline tool handles the supported companion format. The extension
never runs it automatically.

1. Close editors and back up your boards. Use a dedicated data directory
   with a reviewed `roots.json` containing just the projects to migrate.
2. Run `node scripts/migrate-archives.mjs DATA_DIR` to preview **all** pairs in
   those roots. Inspect the counts, link changes and any settings relocation.
   The tool checks card text, IDs, completion, order and restore behavior.
   It rejects unknown layouts, ambiguous links and conflicting block IDs.
3. To apply that exact plan, use `node scripts/migrate-archives.mjs DATA_DIR
   --apply DIGEST BACKUP_DIR`. Supply the digest from the dry run and a new
   absolute directory outside the projects on the same volume. If any source
   changed, review a fresh dry run. The tool rewrites supported same-board
   wiki links; check references in other documents separately.

The backup directory contains a manifest of paths, permissions and hashes,
plus the original `.primary` and `.sidecar` copies. After all writes verify,
the tool moves each companion to `.retired` and writes `complete`. A failed
batch attempts to roll back using revision checks. On interruption, compare
the current files against the manifest before recovering any originals;
reconcile newer edits separately. Keep these backups private.
