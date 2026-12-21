# Repository stashes

Expand **Stashed Changes** below the Changes list. Enter an optional name and
choose whether to include untracked files. **Only fully checked files** uses
the Changes checkboxes across filters. It excludes partially checked files.
The button shows the number of files that will be saved. Right-click a file
in Changes to stash that whole file or the highlighted group immediately.
This includes highlighted untracked files and ignores the commit checkboxes. Right-click a row
for Apply, Pop, Drop or Copy Stash Reference. The viewer has separate Apply, Pop and Discard buttons.

## Boundaries

- `index.ts` exposes `stashFilesMenuItem`, `StashPanel`, `IStashListEntry` and `IStashOptions`.
  The sidebar keys the panel by repository ID. The panel and list item use
  Desktop's controls, the original stack icon and theme variables.
- `stash-controller.ts` owns transient form state, busy
  state and cancellation of stale previews. The repository store owns the
  list and selected diff. Switching repositories resets form state.
- `stash-adapter.ts` binds the repository to the dispatcher, native menu,
  clipboard, error handler and existing file selection API.
- The non-UI library is at `app/src/lib/custom/stashes/`. Its entry point
  exports the models, selection helpers and Git service.
- `models/stash-types.ts` extends Desktop's stash entry with a description
  and optional commit time. Git does not guarantee an originating branch.
  Only known message formats supply a branch. Other messages remain intact.
- `selection.ts` filters whole files and expands renamed paths.
- `services/stash-service.ts` uses Desktop's Git wrapper, NUL-delimited log
  parser, status reader and changed-file parser. Keep it independent of
  the renderer, stores and upstream stash facade to avoid dependency cycles.

## Data integrity

Git's stash reflog is the only persistent store. Manual saves use native
`stash push`. The Desktop marker remains reserved for automatic saves.
Selected saves normally pass per-path literal pathspecs via NUL-delimited
stdin. Do not use Git's global `--literal-pathspecs` flag: it can interfere
with the internal untracked-file cleanup. Git can include staged changes
outside a pathspec, so the service rejects unrelated staged files.

A staged deletion (including the old name of a rename) does not exist in
the index, and Git rejects a direct pathspec for that name. A fully staged
selection with no additional selected working-tree or untracked changes
uses `stash push --staged` after verifying the index and selected paths.
A mixed selection containing such a staged deletion is refused before
any mutation. Stash fully staged renames separately, or choose to stash
all changes, rather than changing the index behind the user's back.

Apply uses the commit hash. Pop applies first and drops only on success.
Conflicts remain in the working directory for Desktop's normal resolution
flow. Before dropping, resolve the hash against a fresh list and verify the
current reflog reference. Ambiguous duplicate hashes are refused. Git's
index-based stash drop has no atomic compare-and-delete option. Another
process could still change the reflog between verification and drop.

The normal repository refresh covers focus, repository selection and Git
operations. Expanding the panel also refreshes the list. There is no timer.
Background changes while Desktop stays focused appear at the next refresh.
Only a selected entry needs a diff. Desktop still reads file names for the
current automatic stash for its existing no-changes shortcut. Files stored
by Git in a third parent use that parent's commit for their diffs.

## Integration points to review after merging upstream

Paths below are relative to `app/`. The highest conflict risk is in the
two stores, checkout handling and the Changes sidebar.

| File | Reason for the integration |
| --- | --- |
| `src/lib/git/stash.ts` | Exposes the service through existing Git entry points while retaining Desktop's automatic creation and rename helpers. |
| `src/lib/git/repository-operation.ts` | Classifies only the list subcommand of stash as a read for repository locks. |
| `src/lib/stores/git-store.ts` | Keeps the full list alongside the latest automatic save per branch and reuses unchanged list references. |
| `src/lib/app-state.ts` | Adds repository-scoped list metadata and an explicit viewer selection separate from the current branch's automatic save. |
| `src/lib/stores/app-store.ts` | Preserves selection through refresh, ignores stale diffs, refreshes after mutations and keeps previous branch saves. Retains mutation guards and conflict handling. |
| `src/ui/dispatcher/dispatcher.ts` | Forwards selection, create options, refresh and apply. Requires confirmation for direct drops, including legacy viewer calls. |
| `src/ui/changes/sidebar.tsx` | Supplies list and selected hash. |
| `src/ui/changes/filter-changes-list.tsx` | Mounts the panel and passes the existing context menu selection to the stash action. |
| `src/ui/repository.tsx` | Passes the explicit selection to the original stash viewer. |
| `src/ui/stashing/stash-diff-header.tsx` | Routes Apply and Pop separately and disables all three buttons during the operation. |
| `src/ui/stashing/confirm-discard-stash.tsx` | Identifies the target, removes the opt-out and forwards the confirmed drop. |
| `src/ui/preferences/prompts.tsx` | Shows the required confirmation as locked. |
| `src/ui/stash-changes/stash-and-switch-branch-dialog.tsx` | Keeps previous saves when leaving changes on a branch. |
| `src/ui/stash-changes/overwrite-stashed-changes-dialog.tsx` | Updates the legacy manual save call to the new dispatcher signature. |
| `src/ui/local-changes-overwritten/local-changes-overwritten-dialog.tsx` | Allows stash-and-continue when earlier saves exist and keeps the retry guard. |
| `styles/desktop.scss` | Imports `styles/ui/_custom-stashes.scss` for the panel only. |

For the complete integration inventory, see [UPSTREAM_CHANGES.md](../../../../../UPSTREAM_CHANGES.md).

## After an upstream update

1. Review the store selection types, refresh hooks, Git command classification
   and dispatcher signatures. Look for new direct calls to stash drop or pop.
2. Run `npm run check:app` and `npm run lint`. In a disposable repository,
   compare the sidebar with `git stash list` before and after switching tabs,
   changing branches and creating a stash externally.
3. Run the dedicated regressions:
   `npm test -- app/test/unit/git/stash-test.ts app/test/unit/git/multi-stash-test.ts app/test/unit/stores/multi-stash-store-test.ts app/test/unit/ui/stash-panel-test.tsx`.
4. Preview a tracked and an untracked file. Check a selected save leaves
   unchecked files alone. Verify Apply keeps the hash and a conflicting Pop
   retains it. Cancel a drop, then change indices before confirming a drop
   of a disposable save. Check both native and imported theme colors.

## Disabling or removing

To hide the panel temporarily, remove its render call and unused imports
and method from the Changes list. Retain the Git safeguards. To remove the
feature fully, revert the integration changes above together, then remove
this UI directory, the custom stash library and its stylesheet. Do not clear the reflog or delete Git
objects. Earlier Desktop versions may only display the latest marked save
on the current branch. All other saves remain accessible with Git.
