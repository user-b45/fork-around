import { acquireTabOperation } from '../operation-lock'
import { getStatus } from '../../../lib/git/status'
import { getBranches } from '../../../lib/git/for-each-ref'
import { listWorktrees } from '../../../lib/git/worktree'
import { git } from '../../../lib/git/core'
import { BranchType } from '../../../models/branch'
import type { Repository } from '../../../models/repository'
import { UncommittedChangesStrategy } from '../../../models/uncommitted-changes-strategy'
import type { TabDispatcher } from '../tab-sync'
import { branchBlocker, checkoutBlocker } from './branch-preflight'

export type BranchRequest = {
  readonly mode: 'switch' | 'create'
  readonly ref: string
  readonly name: string
  readonly switchAfter: boolean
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
}

export async function readBranchRepository(repository: Repository) {
  try {
    const status = await getStatus(repository)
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
      branches: [],
      worktrees: [],
      blocker: String(error),
    }
  }
}
export type BranchRepository = Awaited<ReturnType<typeof readBranchRepository>>

export function validateRequest(
  row: BranchRepository,
  request: BranchRequest
): string | undefined {
  if (row.blocker) {
    return row.blocker
  }
  const branch = row.branches.find(item => item.ref === request.ref)
  if (request.mode === 'switch') {
    return checkoutBlocker(
      branch,
      row.branches,
      row.worktrees,
      row.repository.path
    )
  }
  if (!request.name.trim()) {
    return 'Enter a branch name'
  }
  if (
    row.branches.some(
      item => item.type === BranchType.Local && item.name === request.name
    )
  ) {
    return 'Branch already exists'
  }
  if (request.ref && !branch) {
    return 'Base branch unavailable'
  }
  return undefined
}

export async function executeBranchRequest(
  repositories: ReadonlyArray<Repository>,
  request: BranchRequest,
  dispatcher: TabDispatcher,
  cancelled: () => boolean,
  report: (result: BranchReport) => void
) {
  for (const repository of repositories) {
    const record = (status: BranchReport['status'], message: string) =>
      report({ id: repository.id, status, message })
    if (cancelled()) {
      record('Cancelled', 'Not started')
      continue
    }
    const release = acquireTabOperation(repository.path)
    if (!release) {
      record('Skipped', 'Repository busy')
      continue
    }
    record('Processing', '')
    try {
      // Fresh Git state immediately before every mutation, never rely on the dialog snapshot.
      await dispatcher.refreshRepository(repository)
      const row = await readBranchRepository(repository)
      const blocker = validateRequest(row, request)
      if (blocker) {
        record('Skipped', blocker)
        continue
      }
      // The Dispatcher acquires Desktop's mutation and assisted-commit resource
      // scopes. Strict reconciliation is read-only and must not wrap checkouts.
      if (request.mode === 'create') {
        if (
          !dispatcher.createBranch ||
          (request.switchAfter && !dispatcher.checkoutBranch)
        ) {
          throw new Error('Branch creation is unavailable')
        }
        const validation = await git(
          ['check-ref-format', '--branch', request.name],
          repository.path,
          'validateBulkBranch',
          { successExitCodes: new Set([0, 128]) }
        )
        if (
          validation.exitCode !== 0 ||
          validation.stdout.trim() !== request.name
        ) {
          throw new Error('Invalid branch name')
        }
        const branch = await dispatcher.createBranch(
          repository,
          request.name,
          request.ref || null,
          true,
          false
        )
        if (!branch) {
          throw new Error('Branch creation failed')
        }
        if (request.switchAfter) {
          if (!dispatcher.checkoutBranch) {
            throw new Error('Branch checkout is unavailable')
          }
          const fresh = await readBranchRepository(repository)
          const reason =
            fresh.blocker ??
            checkoutBlocker(
              branch,
              fresh.branches,
              fresh.worktrees,
              repository.path
            )
          if (reason) {
            throw new Error('Branch created; checkout skipped: ' + reason)
          }
          await dispatcher.checkoutBranch(
            repository,
            branch,
            UncommittedChangesStrategy.AskForConfirmation
          )
        }
      } else {
        if (!dispatcher.checkoutBranch) {
          throw new Error('Branch checkout is unavailable')
        }
        const branch = row.branches.find(item => item.ref === request.ref)
        if (!branch) {
          throw new Error('Branch unavailable')
        }
        await dispatcher.checkoutBranch(
          repository,
          branch,
          UncommittedChangesStrategy.AskForConfirmation
        )
      }
      const after = await readBranchRepository(repository)
      const expected =
        request.mode === 'create'
          ? request.name
          : row.branches.find(item => item.ref === request.ref)
              ?.nameWithoutRemote
      if (
        request.mode === 'create' && !request.switchAfter
          ? !after.branches.some(
              branch =>
                branch.type === BranchType.Local && branch.name === expected
            )
          : after.status?.currentBranch !== expected
      ) {
        record('Failed', 'Requested branch state could not be verified')
      } else {
        record('Successful', request.mode === 'create' ? 'Created' : 'Switched')
      }
    } catch (error) {
      record('Failed', String(error))
    } finally {
      release()
    }
  }
}
