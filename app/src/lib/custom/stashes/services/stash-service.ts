import { getStatus } from '../../../git/status'
import { coerceToString } from '../../../git/coerce-to-string'
import { git, GitError } from '../../../git/core'
import { Repository } from '../../../../models/repository'
import {
  IStashEntry,
  StashedChangesLoadStates,
  StashedFileChanges,
} from '../../../../models/stash-entry'
import { IStashListEntry, IStashOptions } from '../models/stash-types'
import {
  AppFileStatusKind,
  CommittedFileChange,
} from '../../../../models/status'
import { getChangedFiles } from '../../../git/log'
import { createLogParser } from '../../../git/git-delimiter-parser'
import { isStatusEntry, parsePorcelainStatus } from '../../../status-parser'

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

export const unresolvedIndexMessage =
  'Resolve the conflicts and stage the resolved files before stashing or switching branches.'

async function checkStashIndex(repository: Repository) {
  const { stdout } = await git(
    ['ls-files', '--unmerged', '-z'],
    repository.path,
    'checkStashConflicts'
  )
  if (stdout.length > 0) {
    log.warn(`[Stash] Unmerged index entries in repository ${repository.id}`)
    throw new Error(unresolvedIndexMessage)
  }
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
  await checkStashIndex(repository)
  let stagedOnly = false
  let selectedPaths = paths
  if (paths) {
    // Use Git's current status, not the potentially stale Changes list. Do
    // not detect renames here: we need both the deleted and added index paths.
    const { stdout } = await git(
      [
        '--no-optional-locks',
        'status',
        '--porcelain=2',
        '--no-renames',
        '--untracked-files=all',
        '-z',
      ],
      repository.path,
      'checkStashSelection',
      { encoding: 'buffer' }
    )
    const entries = parsePorcelainStatus(stdout).filter(isStatusEntry)
    const included = new Set(paths)
    const eligible = new Set(
      entries
        .filter(entry => includeUntracked || entry.statusCode !== '??')
        .map(entry => entry.path)
    )
    log.info(
      `[Stash] Repository ${repository.id}: ${eligible.size} eligible paths, ${included.size} selected`
    )
    if (paths.some(path => !eligible.has(path))) {
      log.warn('[Stash] Selection no longer matches working tree status')
      throw new Error(
        'The selected files changed. Refresh and select them again.'
      )
    }

    if (included.size === eligible.size) {
      // A pathspec for a staged deletion can fail *after* Git creates a stash.
      // When every eligible path is selected, use Git's ordinary whole-tree
      // operation instead, preserving the user's include-untracked preference.
      selectedPaths = undefined
    } else {
      // Git copies the entire index into a stash even with a pathspec.
      const staged = entries.filter(
        entry => entry.statusCode[0] !== '.' && entry.statusCode !== '??'
      )
      if (staged.some(entry => !included.has(entry.path))) {
        log.warn('[Stash] Selection excludes staged files')
        throw new Error(
          'Unstage unchecked files before stashing selected files. Git includes staged files in the stash.'
        )
      }

      if (staged.some(entry => entry.statusCode[0] === 'D')) {
        // Saving just the index is safe only when every selected path is
        // fully staged, with no additional working-tree or untracked edits.
        stagedOnly = entries
          .filter(entry => included.has(entry.path))
          .every(
            entry =>
              entry.statusCode[0] !== '?' &&
              entry.statusCode[0] !== '.' &&
              entry.statusCode[1] === '.'
          )
        if (!stagedOnly) {
          log.warn(
            '[Stash] Partial selection mixes staged deletions with unstaged changes'
          )
          throw new Error(
            'Stash fully staged renames or deletions separately from unstaged files, or stash all changes.'
          )
        }
      }
    }
  }
  const args = ['stash', 'push']
  if (message.trim()) {
    args.push('-m', message.trim())
  }
  if (stagedOnly) {
    args.push('--staged')
  } else if (includeUntracked) {
    args.push('--include-untracked')
  }
  if (selectedPaths && !stagedOnly) {
    args.push('--pathspec-from-file=-', '--pathspec-file-nul')
  }
  const scope = stagedOnly ? 'staged' : selectedPaths ? 'selected' : 'all'
  log.info(
    `[Stash] Repository ${
      repository.id
    }: saving ${scope} changes; includeUntracked=${includeUntracked}; selectedPaths=${
      paths?.length ?? 'all'
    }`
  )
  const start = performance.now()
  const result = await git(args, repository.path, 'createManualStash', {
    // A global --literal-pathspecs flag interferes with Git's internal
    // untracked-file cleanup. Keep each user-selected path literal instead.
    stdin: stagedOnly
      ? undefined
      : selectedPaths?.map(path => `:(literal)${path}`).join('\0'),
  }).catch(error => {
    // Git may create a stash before failing to clean the working tree. Never
    // retry here or claim success; retain the original Git error and refresh.
    log.warn(
      `[Stash] Save failed after ${Math.round(
        performance.now() - start
      )}ms; exitCode=${
        error instanceof GitError ? error.result.exitCode : 'unknown'
      }`
    )
    throw error
  })
  log.info(
    `[Stash] Save completed in ${Math.round(
      performance.now() - start
    )}ms; exitCode=${result.exitCode}; noChanges=${
      result.stdout.trim() === 'No local changes to save'
    }; stderrPresent=${result.stderr.length > 0}`
  )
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

/** Apply the selected working-tree changes together, leaving the index and stash intact. */
export async function applyStashFiles(
  repository: Repository,
  sha: string,
  files: ReadonlyArray<CommittedFileChange>
) {
  const entry = await resolveStash(repository, sha)
  if (!entry || !files.length) {
    throw new Error('Select files from an existing stash.')
  }
  await checkStashIndex(repository)
  const tracked: string[] = []
  const untracked: string[] = []
  for (const file of files) {
    if (file.commitish === sha) {
      tracked.push(file.path)
      if (file.status.kind === AppFileStatusKind.Renamed) {
        tracked.push(file.status.oldPath)
      }
    } else if (file.commitish === entry.parents[2]) {
      untracked.push(file.path)
    } else {
      throw new Error('The stash selection changed. Select the files again.')
    }
  }

  const patches: Buffer[] = []
  // Untracked files live in a separate root commit. Generate one patch per
  // tree and submit both to a single git apply so a conflict rejects the set.
  for (const [revision, paths] of [
    [sha, tracked],
    [entry.parents[2], untracked],
  ] as const) {
    if (!paths.length) {
      continue
    }
    const { stdout } = await git(
      [
        '--literal-pathspecs',
        'diff-tree',
        '--no-commit-id',
        '--binary',
        '--no-renames',
        '--no-ext-diff',
        '--no-textconv',
        '--no-color',
        '--src-prefix=a/',
        '--dst-prefix=b/',
        '-r',
        ...(revision === sha ? [entry.parents[0], sha] : ['--root', revision]),
        '--',
        ...paths,
      ],
      repository.path,
      'diffStashFiles',
      { encoding: 'buffer' }
    )
    patches.push(stdout)
  }
  await git(
    ['apply', '--whitespace=nowarn', '-'],
    repository.path,
    'applyStashFiles',
    { stdin: Buffer.concat(patches) }
  )
}

export async function applyStashEntry(
  repository: Repository,
  sha: string,
  restoreIndex = true
) {
  if (!(await resolveStash(repository, sha))) {
    throw new Error('This stash no longer exists.')
  }
  await checkStashIndex(repository)
  try {
    await git(
      ['stash', 'apply', '--quiet', ...(restoreIndex ? ['--index'] : []), sha],
      repository.path,
      'applyStashEntry'
    )
    return true
  } catch (error) {
    if (error instanceof GitError && error.result.exitCode === 1) {
      const status = await getStatus(repository)
      if (status?.doConflictedFilesExist) {
        return false
      }
    }
    throw error
  }
}

/** Restore staging when possible, otherwise let Git merge the working files. */
export async function restoreStashAfterCheckout(
  repository: Repository,
  sha: string,
  targetBranch: string,
  targetTip: string
) {
  try {
    return (await applyStashEntry(repository, sha)) ? 'restored' : 'conflicts'
  } catch (error) {
    // Git rejected the index patch before merging. Never retry a partial apply.
    if (
      !(error instanceof GitError) ||
      !/^error: conflicts in index\. Try without --index\.\r?$/m.test(
        coerceToString(error.result.stderr)
      )
    ) {
      throw error
    }
    const status = await getStatus(repository, true, true)
    if (
      status.currentBranch !== targetBranch ||
      status.currentTip !== targetTip ||
      status.workingDirectory.files.length !== 0 ||
      status.doConflictedFilesExist ||
      status.mergeHeadFound ||
      status.rebaseInternalState ||
      status.isCherryPickingHeadFound ||
      status.squashMsgFound
    ) {
      throw error
    }
    // The original index can contain edits absent from the working tree.
    // Keep its stash even if the three-way merge completes cleanly.
    return (await applyStashEntry(repository, sha, false))
      ? 'without-index'
      : 'conflicts'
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
