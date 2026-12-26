import { git } from './core'
import { Repository } from '../../models/repository'
import { IStashEntry } from '../../models/stash-entry'
import { WorkingDirectoryFileChange } from '../../models/status'
import { stageFiles } from './update-index'
import { Branch } from '../../models/branch'

// Keep upstream branch-switch callers on their existing Git API.
import {
  DesktopStashEntryMarker,
  getStashes,
  dropDesktopStashEntry,
} from '../custom/stashes/services/stash-service'
export { DesktopStashEntryMarker, getStashes, dropDesktopStashEntry }
export {
  applyStashFiles,
  applyStashEntry,
  createManualStash,
  getStashedFiles,
  popStashEntry,
  restoreStashAfterCheckout,
} from '../custom/stashes/services/stash-service'

/**
 * Moves a stash entry to a different branch by means of creating
 * a new stash entry associated with the new branch and dropping the old
 * stash entry.
 */
export async function moveStashEntry(
  repository: Repository,
  { stashSha, parents, tree }: IStashEntry,
  branchName: string
) {
  const message = `On ${branchName}: ${createDesktopStashMessage(branchName)}`
  const parentArgs = parents.flatMap(p => ['-p', p])

  const { stdout: commitId } = await git(
    ['commit-tree', ...parentArgs, '-m', message, '--no-gpg-sign', tree],
    repository.path,
    'moveStashEntryToBranch'
  )

  await git(
    ['stash', 'store', '-m', message, commitId.trim()],
    repository.path,
    'moveStashEntryToBranch'
  )

  await dropDesktopStashEntry(repository, stashSha)
}

/**
 * Returns the last Desktop created stash entry for the given branch
 */
export async function getLastDesktopStashEntryForBranch(
  repository: Repository,
  branch: Branch | string
) {
  const stash = await getStashes(repository)
  const branchName = typeof branch === 'string' ? branch : branch.name

  // Since stash objects are returned in a LIFO manner, the first
  // entry found is guaranteed to be the last entry created
  return (
    stash.desktopEntries.find(stash => stash.branchName === branchName) || null
  )
}

/** Creates a stash entry message that indicates the entry was created by Desktop */
export function createDesktopStashMessage(branchName: string) {
  return `${DesktopStashEntryMarker}<${branchName}>`
}

/**
 * Stash the working directory changes for the current branch
 */
export async function createDesktopStashEntry(
  repository: Repository,
  branch: Branch | string,
  untrackedFilesToStage: ReadonlyArray<WorkingDirectoryFileChange>,
  includeUntracked = false
): Promise<boolean> {
  // Older callers explicitly stage files. Branch switching uses -u so Git
  // records untracked files separately without first changing the index.
  if (!includeUntracked && untrackedFilesToStage.length > 0) {
    await stageFiles(
      repository,
      untrackedFilesToStage.map(file => file.withIncludeAll(true))
    )
  }

  const branchName = typeof branch === 'string' ? branch : branch.name
  const message = createDesktopStashMessage(branchName)
  const args = [
    'stash',
    'push',
    ...(includeUntracked ? ['--include-untracked'] : []),
    '-m',
    message,
  ]

  // A non-zero exit status is never sufficient proof that it is safe to switch.
  const result = await git(args, repository.path, 'createStashEntry')
  return result.stdout.trim() !== 'No local changes to save'
}
