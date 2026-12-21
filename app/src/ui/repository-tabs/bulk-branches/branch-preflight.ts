import type { IStatusResult } from '../../../lib/git/status'
import type { Branch } from '../../../models/branch'
import { BranchType } from '../../../models/branch'
import type { WorktreeEntry } from '../../../models/worktree'

export function branchBlocker(
  status: IStatusResult | null
): string | undefined {
  if (!status?.exists) {
    return 'Repository unavailable'
  }
  if (
    status.mergeHeadFound ||
    status.rebaseInternalState ||
    status.isCherryPickingHeadFound ||
    status.squashMsgFound ||
    status.doConflictedFilesExist
  ) {
    return 'Git operation in progress'
  }
  if (!status.currentBranch || !status.currentTip) {
    return 'Detached HEAD or unborn branch'
  }
  if (status.workingDirectory.files.length) {
    return 'Uncommitted or staged changes'
  }
  return undefined
}

export function branchAvailability(
  branches: ReadonlyArray<ReadonlyArray<Branch>>
) {
  const refs = new Map<string, number>()
  for (const repo of branches) {
    for (const ref of new Set(repo.map(branch => branch.ref))) {
      refs.set(ref, (refs.get(ref) ?? 0) + 1)
    }
  }
  return Array.from(refs, ([ref, count]) => ({ ref, count })).sort(
    (a, b) => b.count - a.count || a.ref.localeCompare(b.ref)
  )
}

export function checkoutBlocker(
  branch: Branch | undefined,
  branches: ReadonlyArray<Branch>,
  worktrees: ReadonlyArray<WorktreeEntry>,
  path: string
) {
  if (!branch) {
    return 'Branch unavailable'
  }
  if (
    worktrees.some(
      tree =>
        tree.path !== path &&
        tree.branch === 'refs/heads/' + branch.nameWithoutRemote
    )
  ) {
    return 'Branch checked out in another worktree'
  }
  if (
    branch.type === BranchType.Remote &&
    branches.some(
      local =>
        local.type === BranchType.Local &&
        local.name === branch.nameWithoutRemote &&
        local.upstream !== branch.name
    )
  ) {
    return 'Conflicting local branch'
  }
  return undefined
}

/** A label is common only when every target is on the same named local branch. */
export function commonCheckedOutBranch(
  refs: ReadonlyArray<string | null>
): string | null {
  const first = refs[0]
  if (!first?.startsWith('refs/heads/') || !refs.every(ref => ref === first)) {
    return null
  }
  return first.substring('refs/heads/'.length) || null
}

/** Separate shared branches from optional, incomplete availability. */
export function groupBranchAvailability(
  branches: ReadonlyArray<ReadonlyArray<Branch>>
) {
  const options = branchAvailability(branches)
  return {
    commonLocal: options.filter(
      option =>
        option.count === branches.length && option.ref.startsWith('refs/heads/')
    ),
    commonRemote: options.filter(
      option =>
        option.count === branches.length &&
        option.ref.startsWith('refs/remotes/')
    ),
    partial: options.filter(option => option.count < branches.length),
  }
}
