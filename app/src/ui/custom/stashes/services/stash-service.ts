import { hasConflictedFiles } from '../../../../lib/status'
import { getStatus } from '../../../../lib/git/status'
import { git, GitError } from '../../../../lib/git/core'
import { Repository } from '../../../../models/repository'
import {
  IStashEntry,
  StashedChangesLoadStates,
  StashedFileChanges,
} from '../../../../models/stash-entry'
import { IStashListEntry, IStashOptions } from '../models/stash-types'
import { CommittedFileChange } from '../../../../models/status'
import { getChangedFiles } from '../../../../lib/git/log'
import { createLogParser } from '../../../../lib/git/git-delimiter-parser'

export const DesktopStashEntryMarker = '!!GitHub_Desktop'

/**
 * RegEx for determining if a stash entry is created by Desktop
 *
 * This is done by looking for a magic string with the following
 * format: `!!GitHub_Desktop<branch>`
 */
const desktopStashEntryMessageRe = /^(?:On [^:]+: )?!!GitHub_Desktop<(.+)>$/

type StashResult = {
  readonly entries: ReadonlyArray<IStashListEntry>
  /** The stash entries created by Desktop */
  readonly desktopEntries: ReadonlyArray<IStashEntry>

  /**
   * The total amount of stash entries,
   * i.e. stash entries created both by Desktop and outside of Desktop
   */
  readonly stashEntryCount: number
}

/** All stashes, newest first, with a separate view for branch automation. */
export async function getStashes(repository: Repository): Promise<StashResult> {
  const { formatArgs, parse } = createLogParser({
    name: '%gD',
    stashSha: '%H',
    message: '%gs',
    createdAt: '%ct',
    tree: '%T',
    parents: '%P',
  })

  const result = await git(
    ['stash', 'list', '--no-show-signature', ...formatArgs],
    repository.path,
    'getStashEntries'
  )

  const desktopEntries: Array<IStashEntry> = []
  const files: StashedFileChanges = { kind: StashedChangesLoadStates.NotLoaded }
  const entries = parse(result.stdout).map(
    ({ name, message, stashSha, tree, parents, createdAt }) => {
      const automatic = extractBranchFromMessage(message)
      const match = /^(?:WIP on|On) ([^:]+):\s*(.*)$/.exec(message)
      const entry = {
        name,
        stashSha,
        tree,
        files,
        parents: parents ? parents.split(' ') : [],
        createdAt: createdAt ? Number(createdAt) * 1000 : undefined,
        branchName:
          automatic ?? (match && match[1] !== '(no branch)' ? match[1] : ''),
        description: automatic ? 'Stashed changes' : match?.[2] || message,
      }
      if (automatic !== null) {
        desktopEntries.push(entry)
      }
      return entry
    }
  )
  return { entries, desktopEntries, stashEntryCount: entries.length }
}

/** Manual saves never use the marker reserved for automatic branch stashes. */
export async function createManualStash(
  repository: Repository,
  { message, includeUntracked, paths }: IStashOptions
) {
  if (
    paths?.length === 0 ||
    paths?.some(path => path.length === 0 || path.includes('\0'))
  ) {
    return false
  }
  if (message.includes(DesktopStashEntryMarker)) {
    throw new Error(
      'This name contains a reserved GitHub Desktop stash marker.'
    )
  }
  if (paths) {
    // Git copies the entire index into a stash even with a pathspec.
    const { stdout } = await git(
      ['diff', '--cached', '--no-renames', '--name-only', '-z', '--'],
      repository.path,
      'checkStashIndex'
    )
    const included = new Set(paths)
    if (stdout.split('\0').some(path => path && !included.has(path))) {
      throw new Error(
        'Unstage unchecked files before stashing selected files. Git includes staged files in the stash.'
      )
    }
  }
  const args = ['--literal-pathspecs', 'stash', 'push']
  if (message.trim()) {
    args.push('-m', message.trim())
  }
  if (includeUntracked) {
    args.push('--include-untracked')
  }
  if (paths) {
    args.push('--pathspec-from-file=-', '--pathspec-file-nul')
  }
  const result = await git(args, repository.path, 'createManualStash', {
    stdin: paths?.join('\0'),
  })
  return result.stdout.trim() !== 'No local changes to save'
}

/** Never trust an index captured by the UI, even immediately after apply. */
export async function resolveStash(repository: Repository, sha: string) {
  const { entries } = await getStashes(repository)
  const matches = entries.filter(entry => entry.stashSha === sha)
  if (matches.length > 1) {
    throw new Error(
      'Multiple stash references point to this commit. Resolve the duplicate references in Git first.'
    )
  }
  const entry = matches[0]
  if (!entry) {
    return null
  }
  const { stdout } = await git(
    ['rev-parse', '--verify', entry.name],
    repository.path,
    'verifyStash'
  )
  if (stdout.trim() !== sha) {
    throw new Error('The stash list changed. Please try again.')
  }
  return entry
}

export async function dropDesktopStashEntry(
  repository: Repository,
  stashSha: string
) {
  const entry = await resolveStash(repository, stashSha)
  if (entry) {
    await git(['stash', 'drop', entry.name], repository.path, 'dropStashEntry')
    return true
  }
  return false
}

export async function applyStashEntry(repository: Repository, sha: string) {
  if (!(await resolveStash(repository, sha))) {
    throw new Error('This stash no longer exists.')
  }
  try {
    await git(
      ['stash', 'apply', '--quiet', sha],
      repository.path,
      'applyStashEntry'
    )
    return true
  } catch (error) {
    if (error instanceof GitError && error.result.exitCode === 1) {
      const status = await getStatus(repository)
      if (status && hasConflictedFiles(status.workingDirectory)) {
        return false
      }
    }
    throw error
  }
}

export async function popStashEntry(repository: Repository, sha: string) {
  if (await applyStashEntry(repository, sha)) {
    await dropDesktopStashEntry(repository, sha)
    return true
  }
  return false
}

function extractBranchFromMessage(message: string): string | null {
  const match = desktopStashEntryMessageRe.exec(message)
  return match === null || match[1].length === 0 ? null : match[1]
}

/** Get the files that were changed in the given stash commit */
export async function getStashedFiles(
  repository: Repository,
  stashSha: string,
  untrackedParent?: string
): Promise<ReadonlyArray<CommittedFileChange>> {
  // Git stores -u files in a separate root commit. Preserve its commitish for the diff viewer.
  const tracked = await getChangedFiles(repository, stashSha)
  if (!untrackedParent) {
    return tracked.files
  }
  const untracked = await getChangedFiles(repository, untrackedParent)
  return [...tracked.files, ...untracked.files]
}
