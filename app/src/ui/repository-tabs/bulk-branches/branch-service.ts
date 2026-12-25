import {
  acquireTabOperation,
  acquireTabOperationScope,
} from '../operation-lock'
import { getStatus } from '../../../lib/git/status'
import { getBranches } from '../../../lib/git/for-each-ref'
import { listWorktrees } from '../../../lib/git/worktree'
import { getSymbolicRef } from '../../../lib/git/refs'
import { startTimer } from '../../lib/timing'
import { git } from '../../../lib/git/core'
import { Branch, BranchType } from '../../../models/branch'
import type { Repository } from '../../../models/repository'
import type { TabDispatcher } from '../tab-sync'
import {
  branchBlocker,
  branchNameFor,
  branchNameValidationError,
  checkoutBlocker,
  localBranchRef,
  remoteBranchRef,
  resolveRequestBranch,
  type BranchMode,
} from './branch-preflight'
import { notifyBranchStateChanged } from './branch-events'

export type BranchRequest = {
  readonly mode: BranchMode
  readonly ref: string
  readonly name: string
  readonly switchAfter: boolean
  readonly changes?: 'bring' | 'leave'
  readonly preview?: ReadonlyArray<{
    readonly id: number
    readonly source: string
    readonly tip: string
    readonly dirty: boolean
    readonly targetRef?: string
  }>
}
export type BranchReport = {
  readonly id: number
  readonly status:
    | 'Pending'
    | 'Processing'
    | 'Successful'
    | 'Skipped'
    | 'Failed'
    | 'Cancelled'
  readonly message: string
  /** A safe follow-up when a branch was created but not checked out. */
  readonly retryRequest?: BranchRequest
}

function errorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/^Error:\s*/, '') || 'Unknown error'
}

export async function readBranchRepository(repository: Repository) {
  if (repository.missing) {
    return {
      repository,
      status: null,
      branches: [] as ReadonlyArray<Branch>,
      worktrees: [],
      blocker: 'Repository unavailable' as string | undefined,
    }
  }
  try {
    const status = await getStatus(repository)
    if (!status?.exists) {
      return {
        repository,
        status,
        branches: [] as ReadonlyArray<Branch>,
        worktrees: [],
        blocker: 'Repository unavailable' as string | undefined,
      }
    }
    const branches = await getBranches(repository)
    const worktrees = await listWorktrees(repository)
    return {
      repository,
      status,
      branches,
      worktrees,
      blocker: branchBlocker(status),
    }
  } catch (error) {
    return {
      repository,
      status: null,
      branches: [] as ReadonlyArray<Branch>,
      worktrees: [],
      blocker: `Could not read repository: ${errorMessage(error)}`,
    }
  }
}
export type BranchRepository = Awaited<ReturnType<typeof readBranchRepository>>

function hasLocalBranch(branches: ReadonlyArray<Branch>, name: string) {
  const normalized = name.toLowerCase()
  return branches.some(
    branch =>
      branch.type === BranchType.Local &&
      branchNameFor(branch).toLowerCase() === normalized
  )
}

export function switchPlan(row: BranchRepository, name: string) {
  const status = row.status
  const dirty = Boolean(status?.workingDirectory.files.length)
  const { branch, error } = resolveRequestBranch(
    row.branches,
    remoteBranchRef(name),
    'switch'
  )
  const already = status?.currentBranch === name
  const blocker = !status?.exists
    ? row.blocker ?? 'Repository unavailable'
    : branchBlocker(status, true) ??
      (!status.currentBranch
        ? 'Detached HEAD'
        : !name
        ? 'Choose a branch'
        : branch
        ? checkoutBlocker(
            branch,
            row.branches,
            row.worktrees,
            row.repository.path
          )
        : error !== 'Branch unavailable'
        ? error
        : hasLocalBranch(row.branches, name)
        ? 'Local branch differs only in case'
        : branchNameValidationError(name))
  return { branch, dirty, already, blocker }
}

export function validateRequest(
  row: BranchRepository,
  request: BranchRequest
): string | undefined {
  if (request.mode === 'switch' && request.changes) {
    const plan = switchPlan(row, request.name)
    const preview = request.preview?.find(item => item.id === row.repository.id)
    if (plan.blocker) return plan.blocker
    if (
      !preview ||
      preview.source !== row.status?.currentBranch ||
      preview.tip !== row.status.currentTip ||
      preview.dirty !== plan.dirty ||
      preview.targetRef !== plan.branch?.ref
    ) {
      return 'Repository changed. Refresh and review the plan.'
    }
    return undefined
  }
  if (row.blocker) {
    return row.blocker
  }
  if (request.mode === 'switch') {
    if (!request.ref) {
      return 'Choose a branch'
    }
    const resolved = resolveRequestBranch(row.branches, request.ref, 'switch')
    if (resolved.error) {
      return resolved.error
    }
    return checkoutBlocker(
      resolved.branch,
      row.branches,
      row.worktrees,
      row.repository.path
    )
  }
  const nameError = branchNameValidationError(request.name)
  if (nameError) {
    return nameError
  }
  if (hasLocalBranch(row.branches, request.name)) {
    return 'Branch already exists'
  }
  if (request.ref) {
    const resolved = resolveRequestBranch(row.branches, request.ref, 'create')
    if (resolved.error) {
      return resolved.error
    }
  }
  return undefined
}

async function isValidBranchName(repository: Repository, name: string) {
  const syncError = branchNameValidationError(name)
  if (syncError) {
    return false
  }
  const validation = await git(
    ['check-ref-format', '--branch', name],
    repository.path,
    'validateBulkBranch',
    { successExitCodes: new Set([0, 128]) }
  )
  return validation.exitCode === 0 && validation.stdout.trim() === name
}

async function refreshQuietly(
  dispatcher: TabDispatcher,
  repository: Repository
) {
  try {
    await dispatcher.refreshRepository(repository)
  } catch {
    // Direct Git reads still verify the outcome; native services own errors.
  }
}

const repositoryConcurrency = 3

export async function mapBranchRepositories<T, R>(
  entries: ReadonlyArray<T>,
  process: (entry: T) => Promise<R>
): Promise<ReadonlyArray<R>> {
  const results: R[] = []
  let next = 0
  await Promise.all(
    Array.from(
      { length: Math.min(entries.length, repositoryConcurrency) },
      async () => {
        while (next < entries.length) {
          const index = next++
          results[index] = await process(entries[index])
        }
      }
    )
  )
  return results
}

async function switchRepositories(
  rows: ReadonlyArray<BranchRepository>,
  request: BranchRequest,
  dispatcher: TabDispatcher,
  cancelled: () => boolean,
  report: (result: BranchReport) => void
) {
  const groups = new Map<string, BranchRepository[]>()
  for (const row of rows) {
    const key = (row.worktrees[0]?.path ?? row.repository.path).toLowerCase()
    const group = groups.get(key) ?? []
    group.push(row)
    groups.set(key, group)
  }

  await mapBranchRepositories([...groups.values()], async group => {
    for (const row of group) {
      const repository = row.repository
      const id = repository.id
      if (cancelled()) {
        report({ id, status: 'Cancelled', message: 'Not started' })
        continue
      }
      const plan = request.changes ? switchPlan(row, request.name) : undefined
      let branch = plan
        ? plan.branch
        : resolveRequestBranch(row.branches, request.ref, 'switch').branch
      const target = branch ? branchNameFor(branch) : request.name
      if (row.status?.currentBranch === target) {
        report({ id, status: 'Successful', message: 'Already on branch' })
        continue
      }
      report({ id, status: 'Processing', message: '' })
      const timer = startTimer('Bulk checkout and refresh', repository)
      try {
        if (!dispatcher.checkoutBranch) throw new Error('Checkout unavailable')
        if (
          !branch &&
          plan &&
          dispatcher.createBranch &&
          row.status?.currentTip
        ) {
          const created = await dispatcher.createBranch(
            repository,
            target,
            row.status.currentTip,
            true,
            false
          )
          if (
            !created ||
            created.ref !== localBranchRef(target) ||
            created.tip.sha !== row.status.currentTip
          ) {
            throw new Error(
              'Could not verify the new branch. Refresh before retrying.'
            )
          }
          branch = created
        }
        if (!branch) throw new Error('Branch unavailable')
        await dispatcher.checkoutBranch(
          repository,
          branch,
          plan?.dirty &&
            request.changes &&
            row.status?.currentBranch &&
            row.status.currentTip
            ? {
                changes: request.changes,
                source: row.status.currentBranch,
                tip: row.status.currentTip,
              }
            : 'require-clean-working-tree'
        )
        if (
          (await getSymbolicRef(repository, 'HEAD')) !== localBranchRef(target)
        ) {
          throw new Error(`Could not verify checkout of "${target}".`)
        }
        report({ id, status: 'Successful', message: 'Switched' })
      } catch (error) {
        report({ id, status: 'Failed', message: errorMessage(error) })
      } finally {
        timer.done()
      }
    }
  })
}

export type BranchExecutionOptions = {
  /** Explicit opt-in to execute compatible repositories when others are blocked. */
  readonly allowPartial?: boolean
}

async function createRepositories(
  entries: ReadonlyArray<{
    readonly repository: Repository
    readonly row?: BranchRepository
  }>,
  request: BranchRequest,
  dispatcher: TabDispatcher,
  cancelled: () => boolean,
  report: (result: BranchReport) => void
) {
  const groups = new Map<string, Repository[]>()
  for (const entry of entries) {
    const key = (
      entry.row?.worktrees[0]?.path ?? entry.repository.path
    ).toLowerCase()
    const group = groups.get(key) ?? []
    group.push(entry.repository)
    groups.set(key, group)
  }

  await mapBranchRepositories([...groups.values()], async group => {
    for (const repository of group) {
      const record = (
        status: BranchReport['status'],
        message: string,
        retryRequest?: BranchRequest
      ) =>
        report({
          id: repository.id,
          status,
          message,
          ...(retryRequest ? { retryRequest } : {}),
        })

      if (cancelled()) {
        record('Cancelled', 'Not started')
        continue
      }
      record('Processing', '')
      let retryRequest: BranchRequest | undefined
      let checkoutSucceeded = false
      try {
        const fresh = await readBranchRepository(repository)
        const freshBlocker = validateRequest(fresh, request)
        if (freshBlocker) {
          record('Skipped', freshBlocker)
          continue
        }

        if (!dispatcher.createBranch) {
          throw new Error('Branch creation is unavailable')
        }
        let base: Branch | undefined
        if (request.ref) {
          const resolved = resolveRequestBranch(
            fresh.branches,
            request.ref,
            'create'
          )
          if (!resolved.branch) {
            record('Skipped', resolved.error ?? 'Base branch unavailable')
            continue
          }
          base = resolved.branch
        }
        const expectedBaseSha = base?.tip.sha ?? fresh.status?.currentTip
        const startPoint = base?.ref ?? null
        const created = await dispatcher.createBranch(
          repository,
          request.name,
          startPoint,
          false,
          false
        )
        if (!created) {
          record(
            'Failed',
            `Could not create branch "${request.name}". It may already exist or the name may be invalid.`
          )
          continue
        }
        const local = created
        if (
          local.type !== BranchType.Local ||
          branchNameFor(local) !== request.name
        ) {
          record(
            'Failed',
            `Could not verify that branch "${request.name}" was created.`
          )
          continue
        }
        if (expectedBaseSha && local.tip.sha !== expectedBaseSha) {
          record(
            'Failed',
            `Branch "${request.name}" was created from a different commit than the selected base; it was left unchanged.`
          )
          continue
        }
        if (!request.switchAfter) {
          record('Successful', 'Created')
          continue
        }
        retryRequest = {
          mode: 'switch',
          ref: localBranchRef(request.name),
          name: '',
          switchAfter: true,
        }
        if (!dispatcher.checkoutBranch) {
          throw new Error('Branch checkout is unavailable')
        }
        const checkoutReason = checkoutBlocker(
          local,
          fresh.branches,
          fresh.worktrees,
          repository.path
        )
        if (checkoutReason) {
          record(
            'Failed',
            `Branch "${request.name}" was created, but cannot switch: ${checkoutReason}`,
            retryRequest
          )
          continue
        }
        await dispatcher.checkoutBranch(
          repository,
          local,
          'require-clean-working-tree'
        )
        checkoutSucceeded = true
        if (
          (await getSymbolicRef(repository, 'HEAD')) !==
          localBranchRef(request.name)
        ) {
          record(
            'Failed',
            `Branch "${request.name}" was created, but could not switch to it. Check for uncommitted changes or conflicts, then retry or switch manually.`,
            retryRequest
          )
          continue
        }
        record('Successful', 'Created and switched')
      } catch (error) {
        if (retryRequest) {
          record(
            'Failed',
            `Branch "${
              request.name
            }" was created, but could not switch to it: ${errorMessage(error)}`,
            retryRequest
          )
        } else if (request.mode === 'create') {
          const afterError = await readBranchRepository(repository)
          const existing = afterError.branches.find(
            item =>
              item.type === BranchType.Local &&
              branchNameFor(item) === request.name
          )
          if (existing) {
            const retry: BranchRequest = {
              mode: 'switch',
              ref: localBranchRef(request.name),
              name: '',
              switchAfter: true,
            }
            record(
              'Failed',
              `Branch "${
                request.name
              }" exists, but creation could not be verified: ${errorMessage(
                error
              )}`,
              request.switchAfter ? retry : undefined
            )
          } else {
            record('Failed', errorMessage(error))
          }
        } else {
          record('Failed', errorMessage(error))
        }
      } finally {
        if (!checkoutSucceeded) {
          await refreshQuietly(dispatcher, repository)
        }
      }
    }
  })
}

export async function executeBranchRequest(
  repositories: ReadonlyArray<Repository>,
  request: BranchRequest,
  dispatcher: TabDispatcher,
  cancelled: () => boolean,
  report: (result: BranchReport) => void,
  options: BranchExecutionOptions = {}
) {
  const allowPartial = options.allowPartial === true
  const snapshot = Object.freeze(
    repositories.filter(
      (repository, index) =>
        repositories.findIndex(
          item => item.id === repository.id && item.path === repository.path
        ) === index
    )
  )
  if (snapshot.length === 0) {
    return
  }
  const releaseScope = acquireTabOperationScope('bulk-branches')
  if (!releaseScope) {
    for (const repository of snapshot) {
      report({
        id: repository.id,
        status: 'Skipped',
        message: 'Another branch operation is already in progress',
      })
    }
    return
  }

  const syncNameError =
    request.mode === 'create'
      ? branchNameValidationError(request.name)
      : undefined
  if (cancelled()) {
    for (const repository of snapshot) {
      report({
        id: repository.id,
        status: 'Cancelled',
        message: 'Not started',
      })
    }
    releaseScope()
    return
  }
  if (syncNameError) {
    for (const repository of snapshot) {
      report({
        id: repository.id,
        status: 'Failed',
        message: syncNameError,
      })
    }
    releaseScope()
    return
  }

  type BaseEntry = {
    readonly repository: Repository
    busy: boolean
  }
  type Entry = {
    readonly repository: Repository
    readonly busy: boolean
    row?: BranchRepository
    blocker?: string
    invalidName?: boolean
  }
  const baseEntries: BaseEntry[] = snapshot.map(repository => ({
    repository,
    busy: false,
  }))
  const locks: Array<{ repository: Repository; release: () => void }> = []
  try {
    let cancelRequested = false
    for (const entry of baseEntries) {
      if (cancelled()) {
        cancelRequested = true
        break
      }
      const release = acquireTabOperation(entry.repository.path)
      if (!release) {
        entry.busy = true
        continue
      }
      locks.push({ repository: entry.repository, release })
    }
    if (cancelRequested || cancelled()) {
      for (const entry of baseEntries) {
        report({
          id: entry.repository.id,
          status: 'Cancelled',
          message: 'Not started',
        })
      }
      return
    }

    if (!allowPartial && baseEntries.some(entry => entry.busy)) {
      for (const entry of baseEntries) {
        report({
          id: entry.repository.id,
          status: 'Skipped',
          message: entry.busy
            ? 'Repository busy'
            : 'Not started: another selected repository is busy',
        })
      }
      return
    }

    const active = baseEntries.filter(entry => !entry.busy)
    const entries: Entry[] = baseEntries.map(entry => ({ ...entry }))
    const validation = startTimer(
      request.mode === 'switch'
        ? 'Validate bulk branch switch'
        : 'Validate bulk branch creation'
    )
    await mapBranchRepositories(active, async entry => {
      const target = entries[baseEntries.indexOf(entry)]
      if (cancelled()) {
        target.blocker = 'Cancelled'
        return
      }
      try {
        const row = await readBranchRepository(entry.repository)
        target.row = row
        const blocker = validateRequest(row, request)
        if (blocker) {
          target.blocker = blocker
          return
        }
        if (
          (request.mode === 'create' ||
            (request.changes && !switchPlan(row, request.name).branch)) &&
          !(await isValidBranchName(entry.repository, request.name))
        ) {
          target.invalidName = true
        }
      } catch (error) {
        target.blocker = `Could not check repository: ${errorMessage(error)}`
      }
    })
    validation.done()

    if (cancelled() || entries.some(entry => entry.blocker === 'Cancelled')) {
      for (const entry of entries) {
        report({
          id: entry.repository.id,
          status: 'Cancelled',
          message: 'Not started',
        })
      }
      return
    }

    if (entries.some(entry => entry.invalidName)) {
      for (const entry of entries) {
        if (entry.busy) {
          report({
            id: entry.repository.id,
            status: 'Skipped',
            message: 'Repository busy',
          })
        } else if (entry.blocker) {
          report({
            id: entry.repository.id,
            status: 'Skipped',
            message: entry.blocker,
          })
        } else {
          report({
            id: entry.repository.id,
            status: 'Failed',
            message: 'Invalid branch name',
          })
        }
      }
      return
    }

    if (!allowPartial && entries.some(entry => entry.blocker)) {
      for (const entry of entries) {
        report({
          id: entry.repository.id,
          status: 'Skipped',
          message:
            entry.blocker ??
            'Not started: another selected repository is not ready',
        })
      }
      return
    }

    if (allowPartial) {
      for (const entry of entries) {
        if (entry.busy) {
          report({
            id: entry.repository.id,
            status: 'Skipped',
            message: 'Repository busy',
          })
        } else if (entry.blocker) {
          report({
            id: entry.repository.id,
            status: 'Skipped',
            message: entry.blocker,
          })
        }
      }
    }

    const ready = entries.filter(entry => !entry.busy && !entry.blocker)

    if (request.mode === 'switch') {
      await switchRepositories(
        ready.flatMap(entry => (entry.row ? [entry.row] : [])),
        request,
        dispatcher,
        cancelled,
        report
      )
      return
    }

    await createRepositories(ready, request, dispatcher, cancelled, report)
  } finally {
    for (const lock of [...locks].reverse()) {
      lock.release()
    }
    releaseScope()
    notifyBranchStateChanged()
  }
}
