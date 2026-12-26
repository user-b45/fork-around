# Repository tabs

The feature entry point is `app/src/ui/repository-tabs/index.ts`.
The main component is `repository-tabs.tsx` in the same directory. It keeps
the existing paths, storage key and repository-switching behavior. Keep styles
in `app/styles/ui/_repository-tabs.scss`. After upstream updates check the mount
in `app.tsx`, the provider in `ui/index.tsx` and the stylesheet import in
`styles/desktop.scss`. See [UPSTREAM_CHANGES.md](../../../../UPSTREAM_CHANGES.md)
for the central integration inventory.

## Open-tab actions

The renderer provides Desktop's dispatcher through TabActionsContext in `ui/index.tsx`. Keep the split button in `tab-actions.tsx` and batch behavior in `tab-sync.ts`. The batch takes a snapshot of its target tabs, refreshes each repository, and delegates network operations to Desktop. A fetch request can resolve even when Desktop handles a failure or skips a busy repository. Check Desktop's error dialog and the dropdown results.

Run `npm run test:unit -- app/test/unit/ui/tab-sync-test.ts` to exercise the batch without network traffic.

## Tab appearance

The renderer reads existing tab appearance values in `settings.ts`. The first allowed value for each property is the default. No preferences are written.

## Persistent workspace operations

Selection lives in `selection/selection-store.ts` and uses stable repository IDs
persisted under `forkaround-repository-selection-v1`. Ctrl/Cmd-click toggles,
Shift-click extends a range in visual order, and ordinary clicks do not change
the selection. Closing or removing tabs prunes IDs; operation snapshots are
frozen and never clear the selection. The original tab paths storage key
also persists drag-and-drop ordering.

`context-menu/repository-tab-menu.ts` builds a native contextual menu. The Add
menu reuses the existing AddRepository, CloneRepository (including URL), and
CreateRepository popups. The primary fetch action uses only selected tabs and runs up to three fetches concurrently. The menu also offers current-repository fetch and sequential pulls for current, selected or all open tabs. `operation-lock.ts`
prevents concurrent mutations originating in these tab features. Desktop
continues to own Git-operation safeguards.

`bulk-branches/` reads local refs, status and worktrees, validates selected
targets, and delegates mutations to the existing Dispatcher. A branch job
captures its targets when the dialog opens. Cancellation stops pending work,
not an already-running Git command. Results are verified against Git after
each mutation; compatible-only execution requires explicit opt-in. Branch
destination collisions, dirty worktrees and in-progress Git operations are
skipped. A failed create-and-switch can have created the branch; it is never
overwritten or deleted automatically.

To disable this feature, remove the BranchActions integration, the context-menu
and selection/drag handlers from RepositoryTabs, and the scoped controls from
TabActions. Remove the optional checkout flag on Dispatcher.createBranch only
if no other caller needs it. The original Desktop repository selector, branch
UI and Git services remain available. Commit search and semantic commit colors
are not implemented in this phase.


The branch split button displays the common checked-out local branch, or
“Mixed branches” when selected repositories differ. Its default action
registers a ForkAroundBulkBranches popup in Desktop's existing dialog stack.
Opening the popup reads Git refs without fetching; common local/remote branches
are shown first and incomplete matches are opt-in. Branch labels refresh on
selection changes, active-branch changes and popup dismissal (no polling).
The Add menu groups the original repository-management actions separately
from the existing repository-tab picker, using native theme colors and icons.


Bulk branch mutations run directly through Desktop's Dispatcher, which owns
the mutation/resource locks. Do not wrap them in the strict read-only
assisted-commit reconciliation scope. Integration tests exercise the service
with the real Dispatcher and temporary Git repositories.
