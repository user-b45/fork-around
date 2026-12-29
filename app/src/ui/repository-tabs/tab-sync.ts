import { mapBranchRepositories } from './bulk-branches/branch-service'
import { acquireTabOperation } from './operation-lock'
import { FetchType } from '../../models/fetch'
import type { Repository } from '../../models/repository'
import type { IStatusResult } from '../../lib/git/status'
import type { Dispatcher } from '../dispatcher'

export type TabDispatcher = Pick<
  Dispatcher,
  'fetch' | 'pull' | 'refreshRepository'
> &
  Partial<
    Pick<
      Dispatcher,
      | 'showPopup'
      | 'openInExternalEditor'
      | 'openShell'
      | 'checkoutBranch'
      | 'createBranch'
      | 'postError'
    >
  >
export type SyncAction = 'fetch' | 'pull'

export function pullBlocker(status: IStatusResult | null): string | undefined {
  if (!status?.exists) {
    return 'Unavailable'
  }
  if (!status.currentBranch || !status.currentUpstreamBranch) {
    return 'No tracking branch'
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
  if (status.workingDirectory.files.length) {
    return 'Local changes'
  }
  if (!status.branchAheadBehind) {
    return 'Upstream unavailable'
  }
  if (status.branchAheadBehind.ahead && status.branchAheadBehind.behind) {
    return 'Diverged'
  }
  return undefined
}

// Fetch concurrently, but keep pulls sequential and reports in tab order.
export async function syncTabs(
  repositories: ReadonlyArray<Repository>,
  action: SyncAction,
  dispatcher: TabDispatcher,
  readStatus: (repo: Repository) => Promise<IStatusResult | null>,
  hasRemote: (repo: Repository) => Promise<boolean>,
  progress: (completed: number) => void
) {
  let completed = 0
  progress(completed)
  const syncOne = async (repo: Repository) => {
    const record = (message: string) => ({ path: repo.path, message })
    const release = acquireTabOperation(repo.path)
    try {
      if (!release) {
        return record('Repository busy')
      }
      if (repo.missing || !(await hasRemote(repo))) {
        return record(repo.missing ? 'Unavailable' : 'No remote')
      }
      // Restored tabs may never have been selected in this session.
      await dispatcher.refreshRepository(repo)
      if (action === 'fetch') {
        await dispatcher.fetch(repo, FetchType.UserInitiatedTask)
        return record('Fetch requested')
      }
      const before = await readStatus(repo)
      const reason = pullBlocker(before)
      if (reason || !before) {
        return record(reason ?? 'Unavailable')
      }
      await dispatcher.fetch(repo, FetchType.UserInitiatedTask)
      const current = await readStatus(repo)
      const blocker = pullBlocker(current)
      if (
        blocker ||
        !current ||
        before.currentBranch !== current.currentBranch ||
        before.currentUpstreamBranch !== current.currentUpstreamBranch
      ) {
        return record(blocker ?? 'Branch changed')
      }
      if (!current.branchAheadBehind?.behind) {
        return record('No incoming commits found')
      }
      await dispatcher.pull(repo)
      const after = await readStatus(repo)
      return record(
        after &&
          after.currentBranch === current.currentBranch &&
          after.branchAheadBehind?.behind === 0 &&
          after.currentTip !== current.currentTip
          ? 'Updated'
          : 'Check repository'
      )
    } catch (error) {
      return record(
        error instanceof Error
          ? `Failed: ${error.message}`
          : 'Failed — check repository'
      )
    } finally {
      release?.()
      progress(++completed)
    }
  }

  if (action === 'fetch') {
    return mapBranchRepositories(repositories, syncOne)
  }

  const results = []
  for (const repo of repositories) {
    results.push(await syncOne(repo))
  }
  return results
}
