# ForkAround upstream synchronization

Use a clean worktree and keep `fork-around` as the maintained fork branch.
The upstream development branch is the integration target. Do not force-push
or merge upstream automatically.

## Inspect before integrating

From the repository root (PowerShell):

```powershell
git status --short --branch
git remote -v
# Only if missing:
# git remote add upstream https://github.com/desktop/desktop.git
git fetch upstream development
$base = git merge-base HEAD upstream/development
git rev-list --left-right --count upstream/development...HEAD
git diff --name-status $base HEAD
git diff --name-status $base upstream/development
$forkFiles = @(git diff --name-only $base HEAD)
git diff --name-only $base upstream/development |
  Where-Object { $_ -cin $forkFiles }
git merge-tree --write-tree HEAD upstream/development
```

The merge-tree command simulates the merge without changing the branch or
working tree. A nonzero exit indicates conflicts or another Git error. Even a
clean simulation can have semantic incompatibilities, so validate integration
points using [UPSTREAM_CHANGES.md](../../UPSTREAM_CHANGES.md).

## Integrate manually

Only when ready, on a clean worktree:

1. Create a temporary branch from `fork-around`: `git switch -c upstream-sync/YYYY-MM-DD`.
2. Run `git merge --no-commit --no-ff upstream/development` deliberately on
   that temporary branch, not on the release branch.
3. Resolve conflicts by retaining upstream behavior and reapplying the smallest
   necessary ForkAround integration. Do not blindly choose either side,
   particularly in the Git mutation paths.
4. If unable to resolve safely, use `git merge --abort` before leaving the
   branch. Do not discard local changes or stash reflogs.
5. Review the integration inventory, update feature documentation, and run
   the checks below.
6. Commit the reviewed merge only when ready. Merge the temporary branch
   into `fork-around` using your normal reviewed PR or local Git workflow.

## Verification

Install dependencies using the version in `.nvmrc` and follow upstream
submodule/build setup instructions in [setup.md](../contributing/setup.md).
Run:

```powershell
npm ci
npm run check:app
npm run lint
npm test -- app/test/unit/git/stash-test.ts app/test/unit/git/multi-stash-test.ts app/test/unit/git/repository-operation-test.ts app/test/unit/stores/multi-stash-store-test.ts app/test/unit/ui/stash-panel-test.tsx app/test/unit/ui/stash-and-switch-branch-dialog-test.tsx
npm test -- app/test/unit/ui/imported-themes-test.tsx app/test/unit/ui/tab-actions-test.tsx app/test/unit/ui/tab-settings-test.ts app/test/unit/ui/tab-sync-test.ts
npm test
npm run build:prod
```

On Node 26, add `--no-experimental-webstorage` after the npm test argument
separator when running UI tests. Prefer the Node version from `.nvmrc`.

Manually verify repository selection, tab close/open/persistence, batch
fetch/pull, imported theme preview/save/cancel, selected and untracked
stash creation, branch switching, and conflicting restores in disposable
repositories. Never use a production repository to test deletion.

## Automated compatibility check

The [upstream compatibility workflow](../../.github/workflows/upstream-compatibility.yml)
runs weekly and on manual dispatch. It fetches the upstream development
branch, reports overlapping paths and simulates a merge. If the synthetic
tree is clean, it runs compilation, linting and targeted tests against that
tree in the disposable Actions runner. It has read-only repository permissions
and never pushes, publishes or updates a real branch.

A successful workflow does not authorize an upstream merge. Review the
integration inventory and manually verify runtime behavior before accepting
changes.
