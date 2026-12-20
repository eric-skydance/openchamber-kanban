# 2.10.2 access proof — Kanban

**Feasible with explicit host-side root configuration.** The page can enumerate
registered primary directories. A local service can do safe filesystem work,
but cannot independently authenticate that list via the released guest API.
Do not treat page-supplied directories as grants.

## Executed checks

Node 26.7.0, exact npm `@openchamber/sdk@2.10.2` (lockfile), published
`@openchamber/web@2.10.2` tarball (npm integrity
`sha512-sKAW/r9gRdzX07OKeT/mUntAlEM4bfBnaZ9WK+6+ClN6xLk5xvrWHuNFeOjl7SWtxGKxbsfsHYej3R1pf1O4Lw==`).
To reproduce in a fresh checkout from the repository root:

```sh
npm ci
mkdir -p .proof
npm pack @openchamber/web@2.10.2 --pack-destination .proof
tar xzf .proof/openchamber-web-2.10.2.tgz -C .proof
npm test
npm run proof
```

- `test/manifest.test.mjs` passed. Installed
  `@openchamber/sdk/schemas` `parseManifestJson` with `hostVersion: '2.10.2'`
  accepted the actual `package.json` with a single `page.entry`, normalized
  panel identity but no `panel.entry`. Rejects 2.10.1, `page: true` without
  panel entry, and `${project}/**` as a filesystem pattern. SDK
  `requestedGuestCapabilities` yields just `sessions` and `service`;
  `isGuestApproved` rejects partial/empty grants. A literal absolute glob
  would require `filesystem` too.
- `test/released-host.proof.mjs` passed (1/1). The installed SDK workspace
  client issued `workspace-read {kind:"projects"}`; a **synthetic responder**
  returned SDK schema-checked primary registrations for a repo and registered
  subproject with duplicate names. Cwd and open directory were a third,
  decoy checkout. Executed the **published host's own** `runGuestFileOperation`:
  `files` returned the decoy on a relative read and `NOT_GRANTED` for both
  absolute files. `filesystem` with only the first root's `*.md` read A but
  rejected B (`BAD_PATH`). A minimal Node reader bound to two independently
  configured ID/path pairs read A and B, rejecting substitution and unknown
  IDs. This fixed-file proof is not the eventual service or save implementation.
- No running host, actual settings, projects, user data or app installation
  involved. Manifest acceptance is not proof of visible placement or service
  startup. Installation, host rendering, grant dialog and live IPC remain
  unverified at this milestone.

## Released contract inspected

Paths below relative to `node_modules/@openchamber/sdk/` or the extracted
`.proof/package/` (web). No reliance on upstream main.

- SDK `dist/manifest.d.ts:19–47`, `dist/parse.d.ts:1117–1123`,
  `dist/capabilities.d.ts:8–14`: page contribution and validator/grants.
  SDK `dist/workspace-client.d.ts:6–10`, `dist/workspace.d.ts:3–7,85–96`,
  `dist/host.d.ts:35–37,54`, `API.md:251–272`: `listProjects` / `onProjects`
  give `{id,name,directory}` on the connected server under `sessions`
  (also broad session metadata access; no need to read sessions).
  Only `ready` means complete. Worktrees are separate; use `listWorktrees`
  to map an active checkout to a primary for initial selection, never as roots.
  Web `dist/assets/penDragRelay-C6xu3PyX.js` (minified; search
  `workspaceRead:e=>(t.requireSessions()` and `directory:b.path`): host
  dispatch checks sessions and maps the server-backed project store's
  `id`, label/basename, `path`, not the active directory. No active ID or
  Chats flag in the project DTO; skip Chats and never configure its location.
- SDK `dist/host.d.ts:89`, `API.md:375,639`; web
  `build/server/lib/guests/files.js:105–135,160–178,214–239`:
  absolute grants are static, not extended by registrations. Host write uses
  temp + rename, but lacks exclusive destination creation, expected revision,
  and mode preservation. Neither page file API suffices even with broad globs.
- SDK `dist/service-host.d.ts:265–302`, `GUEST_SERVICES.md:95,170,233,751–758`:
  no service callback for the OpenChamber project registry. `readSettings`
  returns extension integration fields, not app settings. Optional OpenCode
  `/api/project` is a different registry, not authority for OpenChamber
  registrations. Web `build/server/lib/guests/service.js:109–117,382–419,564`:
  host supplies a per-service data directory, ephemeral port, bearer token,
  authenticated health and proxy requests, package cwd. Process has full
  user OS rights; permission descriptions are not confinement.

## Service boundary

Run one bundled host service. Bind only loopback, authenticate every request,
including health. Display the exact path of
`OPENCHAMBER_SERVICE_DATA_DIR/roots.json` and a copyable configuration
example based on the page's registrations. The host operator independently
reviews and writes `{ "projects": [{ "id": "...", "directory": "/absolute/primary" }] }`
outside the page. No registration/update endpoint. Missing, invalid or
mismatched entries fail closed and appear as inaccessible, not empty. Re-read
config and revalidate canonical non-symlink roots and file identities before
writes. Only use configured paths; page supplies identifiers and expected
binding, never authority. Removing a project from the app cannot revoke its
service authority automatically: remove the config entry too.

Board operations use bounded direct-child discovery, read, exclusive creation
and revision-checked structured edits. Optional document previews require a
second destination allowlist and an exact link on a saved card; see
[Card links](../README.md#card-links). Serialize writes per project, preserve
mode, use same-directory temporary replacement
and final revision check. An external writer can still race the last check
and rename; this is not an OS compare-and-swap. No filesystem glob, network
integration, OpenCode access, command execution or private settings lookup.
Only selection, tab order and column defaults use page instance storage.
