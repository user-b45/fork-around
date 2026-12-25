import type { IStatusResult } from '../../../lib/git/status'
import type { Branch } from '../../../models/branch'
import { BranchType } from '../../../models/branch'
import type { WorktreeEntry } from '../../../models/worktree'
import {
  sanitizedRefName,
  testForInvalidChars,
} from '../../../lib/sanitize-ref-name'

export type BranchMode = 'switch' | 'create'
export type BranchOption = {
  readonly ref: string
  readonly name: string
  readonly type: BranchType
  readonly count: number
}

const HeadsPrefix = 'refs/heads/'
const RemotesPrefix = 'refs/remotes/'

function normalizePath(path: string) {
  return process.platform === 'win32' ? path.toLowerCase() : path
}

export function localBranchRef(name: string) {
  return HeadsPrefix + name
}

export function remoteBranchRef(name: string) {
  return 'remote:' + name
}

export function branchNameFor(branch: Branch) {
  if (branch.type === BranchType.Local) {
    return branch.ref.startsWith(HeadsPrefix)
      ? branch.ref.substring(HeadsPrefix.length)
      : branch.name
  }
  if (branch.ref.startsWith(RemotesPrefix)) {
    const withoutPrefix = branch.ref.substring(RemotesPrefix.length)
    const slash = withoutPrefix.indexOf('/')
    if (slash >= 0) {
      return withoutPrefix.substring(slash + 1)
    }
  }
  return branch.nameWithoutRemote
}

export function branchOptionRef(branch: Branch) {
  return branch.type === BranchType.Local
    ? localBranchRef(branchNameFor(branch))
    : remoteBranchRef(branchNameFor(branch))
}

export function isUsableBranch(branch: Branch) {
  return !(
    branch.type === BranchType.Remote && branch.isDesktopForkRemoteBranch
  )
}

export function branchBlocker(
  status: IStatusResult | null,
  allowChanges = false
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
  if (!status.currentTip) {
    return 'Repository has no commits yet'
  }
  if (!allowChanges && status.workingDirectory.files.length) {
    return 'Uncommitted or staged changes; commit or stash them first'
  }
  return undefined
}

export function branchNameValidationError(name: string): string | undefined {
  if (!name.trim()) {
    return 'Enter a branch name'
  }
  if (
    testForInvalidChars(name) ||
    sanitizedRefName(name) !== name ||
    name.startsWith('/') ||
    name.endsWith('/') ||
    name.includes('//') ||
    name.startsWith('-') ||
    name === '@'
  ) {
    return 'Invalid branch name'
  }
  return undefined
}

function collectRepoBranches(branches: ReadonlyArray<Branch>) {
  const local = new Map<string, Branch>()
  const remote = new Map<string, Branch[]>()
  for (const branch of branches) {
    if (!isUsableBranch(branch)) {
      continue
    }
    const name = branchNameFor(branch)
    if (!name) {
      continue
    }
    if (branch.type === BranchType.Local) {
      if (!local.has(name)) {
        local.set(name, branch)
      }
    } else {
      const candidates = remote.get(name) ?? []
      if (!candidates.some(item => item.ref === branch.ref)) {
        candidates.push(branch)
        candidates.sort((a, b) => a.ref.localeCompare(b.ref))
        remote.set(name, candidates)
      }
    }
  }
  return { local, remote }
}

/** Branch names available in one or more selected repositories, deduplicated per repo. */
export function branchAvailability(
  repositories: ReadonlyArray<ReadonlyArray<Branch>>
): ReadonlyArray<BranchOption> {
  const options = new Map<string, BranchOption>()
  for (const repo of repositories) {
    const seen = new Set<string>()
    for (const branch of repo) {
      if (!isUsableBranch(branch)) {
        continue
      }
      const name = branchNameFor(branch)
      if (!name) {
        continue
      }
      const ref = branchOptionRef(branch)
      const key = `${branch.type}:${name}`
      if (seen.has(key)) {
        continue
      }
      seen.add(key)
      const existing = options.get(key)
      options.set(key, {
        ref,
        name,
        type: branch.type,
        count: (existing?.count ?? 0) + 1,
      })
    }
  }
  return Array.from(options.values()).sort(
    (a, b) =>
      b.count - a.count || a.type - b.type || a.name.localeCompare(b.name)
  )
}

export function isOtherWorktree(tree: WorktreeEntry, path: string) {
  return normalizePath(tree.path) !== normalizePath(path)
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
  const targetName = branchNameFor(branch)
  const targetRef = localBranchRef(targetName)
  if (
    worktrees.some(
      tree => tree.branch === targetRef && isOtherWorktree(tree, path)
    )
  ) {
    return 'Branch checked out in another worktree'
  }
  if (
    branch.type === BranchType.Remote &&
    branches.some(
      local =>
        local.type === BranchType.Local && branchNameFor(local) === targetName
    )
  ) {
    return 'Local branch already exists'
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

function sortOptions(options: ReadonlyArray<BranchOption>) {
  return [...options].sort(
    (a, b) =>
      b.count - a.count ||
      a.type - b.type ||
      a.name.localeCompare(b.name) ||
      a.ref.localeCompare(b.ref)
  )
}

/** Separate shared branches from optional, incomplete availability. */
export function groupBranchAvailability(
  branches: ReadonlyArray<ReadonlyArray<Branch>>,
  mode: BranchMode = 'switch'
) {
  const repoCount = branches.length
  if (mode === 'create') {
    const options = branchAvailability(branches)
    return {
      commonLocal: options.filter(
        option => option.type === BranchType.Local && option.count === repoCount
      ),
      commonRemote: options.filter(
        option =>
          option.type === BranchType.Remote && option.count === repoCount
      ),
      partial: sortOptions(options.filter(option => option.count < repoCount)),
    }
  }

  const byName = new Map<
    string,
    { local: number; remoteOnly: number; localCount: number }
  >()
  for (const repo of branches) {
    const { local, remote } = collectRepoBranches(repo)
    const names = new Set([...local.keys(), ...remote.keys()])
    for (const name of names) {
      const entry = byName.get(name) ?? {
        local: 0,
        remoteOnly: 0,
        localCount: 0,
      }
      if (local.has(name)) {
        entry.local++
        entry.localCount++
      } else if (remote.has(name)) {
        entry.remoteOnly++
      }
      byName.set(name, entry)
    }
  }

  const commonLocal: BranchOption[] = []
  const commonRemote: BranchOption[] = []
  const partial: BranchOption[] = []
  for (const [name, entry] of byName) {
    const switchable = entry.local + entry.remoteOnly
    if (switchable === 0) {
      continue
    }
    if (entry.localCount === repoCount && entry.local === repoCount) {
      commonLocal.push({
        ref: localBranchRef(name),
        name,
        type: BranchType.Local,
        count: repoCount,
      })
    } else if (switchable === repoCount) {
      commonRemote.push({
        ref: remoteBranchRef(name),
        name,
        type: BranchType.Remote,
        count: repoCount,
      })
    } else {
      const isLocalOnly = entry.remoteOnly === 0
      partial.push({
        ref: isLocalOnly ? localBranchRef(name) : remoteBranchRef(name),
        name,
        type: isLocalOnly ? BranchType.Local : BranchType.Remote,
        count: switchable,
      })
    }
  }
  return {
    commonLocal: sortOptions(commonLocal),
    commonRemote: sortOptions(commonRemote),
    partial: sortOptions(partial),
  }
}

type ParsedRequestRef =
  | { readonly type: BranchType.Local; readonly name: string }
  | {
      readonly type: BranchType.Remote
      readonly name: string
      readonly exactRef?: string
    }

export function parseBranchRequestRef(ref: string): ParsedRequestRef | null {
  if (ref.startsWith(HeadsPrefix)) {
    return { type: BranchType.Local, name: ref.substring(HeadsPrefix.length) }
  }
  if (ref.startsWith(RemotesPrefix)) {
    const withoutPrefix = ref.substring(RemotesPrefix.length)
    const slash = withoutPrefix.indexOf('/')
    return {
      type: BranchType.Remote,
      name: slash >= 0 ? withoutPrefix.substring(slash + 1) : withoutPrefix,
      exactRef: ref,
    }
  }
  if (ref.startsWith('remote:')) {
    return { type: BranchType.Remote, name: ref.substring('remote:'.length) }
  }
  return null
}

export function resolveRequestBranch(
  branches: ReadonlyArray<Branch>,
  ref: string,
  mode: BranchMode
): { readonly branch?: Branch; readonly error?: string } {
  const missing =
    mode === 'switch' ? 'Branch unavailable' : 'Base branch unavailable'
  if (!ref) {
    return mode === 'switch' ? { error: missing } : {}
  }
  const parsed = parseBranchRequestRef(ref)
  if (!parsed) {
    return { error: missing }
  }
  if (parsed.type === BranchType.Local) {
    const branch = branches.find(
      item =>
        item.type === BranchType.Local && branchNameFor(item) === parsed.name
    )
    return branch ? { branch } : { error: missing }
  }
  if (parsed.exactRef) {
    const branch = branches.find(
      item => item.ref === parsed.exactRef && isUsableBranch(item)
    )
    return branch ? { branch } : { error: missing }
  }
  if (mode === 'switch') {
    const local = branches.find(
      item =>
        item.type === BranchType.Local && branchNameFor(item) === parsed.name
    )
    if (local) {
      return { branch: local }
    }
  }
  const candidates = branches
    .filter(
      item =>
        item.type === BranchType.Remote &&
        isUsableBranch(item) &&
        branchNameFor(item) === parsed.name
    )
    .sort((a, b) => a.ref.localeCompare(b.ref))
  if (candidates.length === 0) {
    return { error: missing }
  }
  if (new Set(candidates.map(item => item.tip.sha)).size > 1) {
    return {
      error:
        mode === 'create'
          ? `Multiple remote branches match base "${parsed.name}"`
          : `Multiple remote branches match "${parsed.name}"`,
    }
  }
  return { branch: candidates[0] }
}
