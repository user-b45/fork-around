# ForkAround upstream changes

This is the central map of existing upstream files modified by ForkAround.
It is based on upstream development's recorded merge base
`562197e57fb7aba8451a734a0a11ad19fe5f51f7` and the fork audited at
`cdd6ecd807`. Use the current merge base after each upstream integration;
the recorded refs were compared locally, not refreshed from GitHub.

Risk is the likely cost of resolving future changes in a file, not a
guarantee of a conflict. Keep upstream integration small and do not replace
upstream behavior with independent implementations.

## Modified upstream files

| Path | Feature | Reason / review after upstream changes | Risk |
| --- | --- | --- | --- |
| `README.md` | Branding | Fork description and distribution links. | Low |
| `app/package.json` | Themes | Runtime JSONC and YAML parser dependencies. | Low |
| `app/package-lock.json` | Themes | Lock the same parser dependencies; reconcile dependency updates normally. | Medium |
| `app/src/lib/app-state.ts` | Stashes | Repository-scoped all-stash list and explicit selected entry. | Medium |
| `app/src/lib/git/repository-operation.ts` | Stashes | Classify `stash list` as a read while mutations remain guarded. | Medium |
| `app/src/lib/git/stash.ts` | Stashes | Keep upstream Git facade and automatic stash creation/move; delegate list, apply/pop/drop, previews and manual creation to the custom library. | High |
| `app/src/lib/stores/app-store.ts` | Stashes | Keep prior branch saves; explicit selection, mutation guards, refresh and error handling. Recheck checkout and stale diff behavior. | High |
| `app/src/lib/stores/git-store.ts` | Stashes | Full repository stash list; retain latest automatic stash per branch and stable metadata references. | High |
| `app/src/ui/app-theme.tsx` | Themes | Subscribe to imported-theme changes and apply/clear overrides in lifecycle. | Medium |
| `app/src/ui/app.tsx` | Tabs | Mount RepositoryTabs and delegate repository selection to Dispatcher. | Medium |
| `app/src/ui/changes/filter-changes-list.tsx` | Stashes | Replace single stash button with panel and add whole-file context action. | High |
| `app/src/ui/changes/sidebar.tsx` | Stashes | Pass list and selected stash SHA into the Changes list. | Medium |
| `app/src/ui/dispatcher/dispatcher.ts` | Stashes | Forward create options, refresh, explicit selection and apply/pop/drop; confirm destructive drop. | High |
| `app/src/ui/index.tsx` | Tabs | Initialize existing tab settings and supply Dispatcher through the tab actions context. | Medium |
| `app/src/ui/local-changes-overwritten/local-changes-overwritten-dialog.tsx` | Stashes | Keep previous saves on stash-and-retry; preserve retry guard. | Medium |
| `app/src/ui/preferences/appearance.tsx` | Themes | Embed custom picker beside native choices. | Medium |
| `app/src/ui/preferences/preferences.tsx` | Themes | Commit or cancel imported theme previews with existing dialog lifecycle. | Medium |
| `app/src/ui/preferences/prompts.tsx` | Stashes | Enforce stash discard confirmation. | Low |
| `app/src/ui/repository.tsx` | Stashes | Render explicitly selected entry or current automatic branch stash. | Medium |
| `app/src/ui/stash-changes/overwrite-stashed-changes-dialog.tsx` | Stashes | Adapt retained legacy call to the current Dispatcher signature. | Low |
| `app/src/ui/stash-changes/stash-and-switch-branch-dialog.tsx` | Stashes | Keep previous branch saves instead of overwriting them. | Medium |
| `app/src/ui/stashing/confirm-discard-stash.tsx` | Stashes | Identify target SHA and require confirmation. | Medium |
| `app/src/ui/stashing/stash-diff-header.tsx` | Stashes | Separate Apply (keep) and Pop (drop on success); guard buttons and error handling. | Medium |
| `app/styles/desktop.scss` | All features | Load tabs, custom stashes and imported themes in the existing order. | Low |
| `app/test/unit/git/stash-test.ts` | Stashes | Fix reference equality assertions and verify a conflicted pop retains its stash SHA. | Low |

## Fork-owned files and boundaries

- **Stash library:** `app/src/lib/custom/stashes/` contains the data model,
  Git service and pure selection utilities. It depends on Desktop models
  and Git primitives, never the renderer, stores or stash facade.
- **Stash UI:** `app/src/ui/custom/stashes/` owns UI, controller state
  and Dispatcher adapter. Existing styles remain in
  `app/styles/ui/_custom-stashes.scss`.
- **Repository tabs:** `app/src/ui/repository-tabs/` exports the tab
  component, settings, actions and sync helpers. Its stylesheet is
  `app/styles/ui/_repository-tabs.scss`.
- **Themes:** `app/src/ui/custom/themes/` owns theme parsing, adapters,
  storage, validation and picker. Preserve
  `app/styles/themes/_imported.scss` after the tab stylesheet.
- **Tests:** existing theme and tab tests plus
  `app/test/unit/git/multi-stash-test.ts`,
  `app/test/unit/stores/multi-stash-store-test.ts` and
  `app/test/unit/ui/stash-panel-test.tsx`.
- **Distribution:** `custom/distribution/` is optional branding artwork and
  its generation script, not currently connected to upstream packaging.
- **Workflows:** `.github/workflows/forkaround-release.yml` targets the
  maintained branch and existing release tags.
  `.github/workflows/upstream-compatibility.yml` reports compatibility only.
- **Documentation:** this file and
  [upstream-sync.md](docs/forkaround/upstream-sync.md).

## Changes, commit and local diff search

- `app/src/ui/repository.tsx` mounts the repository-keyed provider in
  `ui/changes/advanced-search.tsx`. Keep the provider around both the sidebar
  and the diff. Only explicit navigation calls the file selection dispatcher.
  Query and option state live in memory. The normal filter remains in the store.
- The menu accelerator and `ui/app.tsx` route Ctrl+Shift+F to Changes or
  the selected History changeset. Keep the folder menu click and the
  accelerator fallback when neither search is available.
  Check `filter-changes-list.tsx`, `changed-file.tsx` and
  `styles/ui/changes/_changes-list.scss` when updating the sidebar.
- `ui/changes/search-service.ts` reads HEAD, the working tree and mixed
  changes in the index. The cache relies on fresh file status objects from
  status refreshes and shared status objects from `withSelection`.
  `script/bundle.ts` ships `search-worker.ts` as `changes-search.js`.
- History uses the selected changeset's files and their commit and parent
  revisions. Never substitute the current branch or working copy. Keep the
  filtered list and double-click handler in `ui/history/selected-commits.tsx`
  on the same visible file order. Keep commit-file search above the selected
  commit's files, separate from History search and branch comparison.
  Commit queries reset with the selection.
- `ui/diff/seamless-diff-switcher.tsx` mounts `ui/changes/search-diff.tsx`.
  `ui/diff/use-diff-search.ts` owns the local popup and its cursor. It reuses
  file matches until a local edit, then runs the same worker independently.
  `ui/changes/search-controls.tsx` shares the field and options. History and
  search use `styles/mixins/_search-button-group.scss` for grouped buttons.
- Keep index-only and context-only previews read-only. The highlighter flags
  truncated contents so search can load the rest on demand.
  `ui/diff/changes-search.ts` maps source lines onto
  rows in `side-by-side-diff.tsx`. Never cache virtual row numbers across
  expansion, collapse or layout changes.

Run `npm test -- app/test/unit/changes-search-test.ts app/test/unit/ui/changes-search-test.tsx app/test/unit/filter-changes-logic-test.ts app/test/unit/text-diff-expansion-test.ts app/test/unit/ui/side-by-side-diff-row-test.tsx`.
With Node 26, add `--no-experimental-webstorage` after the npm separator
if the test process shadows JSDOM storage. For a manual check, search for a
line outside the initial hunk, expand it, collapse it and press Enter. Check
both layouts and switch repositories. Use Ctrl+F to edit the local query,
then Escape to close only that popup. In History, select an older commit
and confirm that the magnifier searches its changed files.

## Feature-level verification

- [Stashes](app/src/ui/custom/stashes/README.md): Git safety, repository
  selection, previews and stash conflict behavior.
- [Repository tabs](app/src/ui/repository-tabs/README.md): mount, tab
  selection and batch actions.
- [Themes](app/src/ui/custom/themes/README.md): parser and adapter mappings,
  preview lifecycle and style order.

Use the [upstream synchronization guide](docs/forkaround/upstream-sync.md)
to inspect common-ancestor changes. Update this table whenever a new
upstream file is modified or an integration is removed.

### Persistent repository workspace

- `app/src/ui/dispatcher/dispatcher.ts`: expose the existing optional
  AppStore create-branch checkout flag, defaulting to the original behavior;
  this lets bulk creation choose whether to check out a new branch without
  duplicating Git operations.
- `app/src/ui/repository-tabs/`: fork-owned selection, contextual menu, drag
  reorder, branch dialogs/preflight/service and operation locking. Existing
  App and renderer mounts stay unchanged. The original Add/Clone/Create
  popups and Dispatcher operations are reused.
- `app/styles/ui/_repository-tabs.scss`: fork-owned selection triangle,
  insertion marker and branch-dialog styling; uses existing theme variables.
- `app/test/unit/ui/repository-selection-test.ts` and
  `app/test/unit/ui/bulk-branches-test.ts`: selection persistence/snapshots,
  visual ordering, branch preflight and overlap tests.


### Workspace branch dialog integration

- `app/src/models/popup.ts`: add the ForkAroundBulkBranches popup variant with
  an immutable target list and create/switch mode.
- `app/src/ui/app.tsx`: render that variant through Desktop's normal dialog
  stack (including top-most context and dismissal), and pass a branch refresh
  key based on the active branch and popup ID to repository tabs. This fixes
  the previous branch dialog being mounted outside the popup stack.
- Fork-owned repository tabs and branch modules: common current-branch label,
  common local/remote branches by default, explicit optional partial matches,
  and grouped native repository-management controls. No Git mutation logic
  has been changed in this UI update.


### Bulk branch mutation correction

- `app/src/ui/changes/filter-changes-list.tsx`: distinguish the fork stash
  panel's React key from the sibling commit-message form key to prevent
  duplicate-key warnings while retaining repository-specific remounting.
- Fork-owned bulk branch service: delegate each mutation directly to
  Desktop's Dispatcher, which already owns the Git mutation scope. The
  read-only assisted-commit reconciliation wrapper was inappropriate.
- Fork-owned branch dialog and theme styles: use the native confirmation
  button group in the footer and group refresh/retry with repository results.

### Feature showcase dialog

- `app/src/main-process/menu/build-default-menu.ts` and `menu-event.ts`: register
  the ForkAround > What's New command using the existing menu-event IPC.
- `app/src/models/popup.ts` and `app/src/ui/app.tsx`: mount the showcase via
  Desktop's regular popup stack; no startup trigger or new navigation.
- `app/styles/ui/_dialog.scss`: import the scoped showcase layout. The feature
  metadata and dialog live in `app/src/ui/custom/whats-new/`. Screenshots can
  be added under `app/static/common/forkaround/whats-new/` and referenced by
  filename in the metadata; unavailable images display a labeled placeholder.
