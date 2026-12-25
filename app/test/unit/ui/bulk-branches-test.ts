import assert from 'node:assert'
import { describe, it } from 'node:test'
import { Branch, BranchType } from '../../../src/models/branch'
import type { IStatusResult } from '../../../src/lib/git/status'
import { Repository } from '../../../src/models/repository'
import {
  branchAvailability,
  branchBlocker,
  branchNameValidationError,
  checkoutBlocker,
  commonCheckedOutBranch,
  groupBranchAvailability,
  resolveRequestBranch,
} from '../../../src/ui/repository-tabs/bulk-branches/branch-preflight'
import {
  BranchReport,
  BranchRequest,
  executeBranchRequest,
  mapBranchRepositories,
  validateRequest,
} from '../../../src/ui/repository-tabs/bulk-branches/branch-service'
import {
  acquireTabOperation,
  acquireTabOperationScope,
} from '../../../src/ui/repository-tabs/operation-lock'
import type { TabDispatcher } from '../../../src/ui/repository-tabs/tab-sync'

const local = new Branch(
  'main',
  null,
  { sha: 'abc' },
  BranchType.Local,
  'refs/heads/main'
)
const remote = new Branch(
  'origin/topic',
  null,
  { sha: 'def' },
  BranchType.Remote,
  'refs/remotes/origin/topic'
)
const clean = {
  exists: true,
  currentBranch: 'main',
  currentTip: 'abc',
  workingDirectory: { files: [] },
} as unknown as IStatusResult
const repo = new Repository('repo', 1, null, false)

describe('bulk branch preflight', () => {
  it('counts common and partial local and remote refs', () => {
    assert.deepEqual(branchAvailability([[local, remote], [local]]), [
      { ref: local.ref, name: 'main', type: BranchType.Local, count: 2 },
      { ref: 'remote:topic', name: 'topic', type: BranchType.Remote, count: 1 },
    ])
  })
  it('shows a branch name only when every selected repository shares HEAD', () => {
    assert.equal(
      commonCheckedOutBranch(['refs/heads/main', 'refs/heads/main']),
      'main'
    )
    assert.equal(
      commonCheckedOutBranch(['refs/heads/main', 'refs/heads/develop']),
      null
    )
    assert.equal(commonCheckedOutBranch(['refs/heads/main', null]), null)
    assert.equal(commonCheckedOutBranch([]), null)
  })

  it('groups shared local and remote refs separately from partial availability', () => {
    const groups = groupBranchAvailability([[local, remote], [local]])
    assert.deepEqual(groups.commonLocal, [
      { ref: local.ref, name: 'main', type: BranchType.Local, count: 2 },
    ])
    assert.deepEqual(groups.commonRemote, [])
    assert.deepEqual(groups.partial, [
      { ref: 'remote:topic', name: 'topic', type: BranchType.Remote, count: 1 },
    ])
    assert.deepEqual(
      groupBranchAvailability([[remote], [remote]]).commonRemote,
      [
        {
          ref: 'remote:topic',
          name: 'topic',
          type: BranchType.Remote,
          count: 2,
        },
      ]
    )
  })

  it('rejects dirty, unborn and conflicted repositories', () => {
    assert.equal(branchBlocker(clean), undefined)
    assert.equal(
      branchBlocker({ ...clean, currentBranch: undefined }),
      undefined
    )
    assert.equal(
      branchBlocker({ ...clean, currentTip: undefined }),
      'Repository has no commits yet'
    )
    assert.equal(
      branchBlocker({ ...clean, mergeHeadFound: true }),
      'Git operation in progress'
    )
    assert.equal(
      branchBlocker({ ...clean, doConflictedFilesExist: true }),
      'Git operation in progress'
    )
    assert.equal(
      branchBlocker({ ...clean, squashMsgFound: true }),
      'Git operation in progress'
    )
    assert.equal(
      branchBlocker({
        ...clean,
        workingDirectory: { files: [{}] },
      } as unknown as IStatusResult),
      'Uncommitted or staged changes; commit or stash them first'
    )
  })

  it('normalizes remote names, dedupes shared options and detects ambiguity', () => {
    const upstreamTopic = new Branch(
      'upstream/topic',
      null,
      { sha: 'def' },
      BranchType.Remote,
      'refs/remotes/upstream/topic'
    )
    const divergentTopic = new Branch(
      'upstream/topic',
      null,
      { sha: 'different' },
      BranchType.Remote,
      'refs/remotes/upstream/topic'
    )
    const groups = groupBranchAvailability([
      [local, remote],
      [local, upstreamTopic],
    ])
    assert.deepEqual(groups.commonLocal, [
      { ref: local.ref, name: 'main', type: BranchType.Local, count: 2 },
    ])
    assert.deepEqual(groups.commonRemote, [
      { ref: 'remote:topic', name: 'topic', type: BranchType.Remote, count: 2 },
    ])
    assert.deepEqual(
      groupBranchAvailability([[local, remote, upstreamTopic], [local]])
        .commonRemote,
      []
    )
    assert.deepEqual(
      groupBranchAvailability([[local, remote, upstreamTopic], [local]])
        .partial.map(option => option.ref),
      ['remote:topic']
    )
    assert.deepEqual(
      branchAvailability([[remote, remote]]).find(
        option => option.name === 'topic'
      ),
      { ref: 'remote:topic', name: 'topic', type: BranchType.Remote, count: 1 }
    )

    assert.equal(
      resolveRequestBranch([remote, upstreamTopic], 'remote:topic', 'switch')
        .branch?.ref,
      'refs/remotes/origin/topic'
    )
    assert.equal(
      resolveRequestBranch(
        [remote, divergentTopic],
        'remote:topic',
        'create'
      ).error,
      'Multiple remote branches match base "topic"'
    )
    assert.equal(
      resolveRequestBranch([remote, divergentTopic], 'remote:topic', 'switch')
        .error,
      'Multiple remote branches match "topic"'
    )
    const remoteMain = new Branch(
      'origin/main',
      null,
      { sha: 'abc' },
      BranchType.Remote,
      'refs/remotes/origin/main'
    )
    assert.equal(
      resolveRequestBranch([local, remoteMain], 'remote:main', 'switch').branch,
      local
    )
    assert.equal(
      resolveRequestBranch([local, remoteMain], 'remote:main', 'create').branch,
      remoteMain
    )
    assert.equal(
      resolveRequestBranch([local], 'refs/heads/missing', 'switch').error,
      'Branch unavailable'
    )
  })

  it('validates branch names with existing Git-safe rules', () => {
    assert.equal(branchNameValidationError('feature/new-thing'), undefined)
    assert.equal(branchNameValidationError(''), 'Enter a branch name')
    assert.equal(branchNameValidationError('   '), 'Enter a branch name')
    for (const invalid of [
      '-leading',
      'has space',
      'two..dots',
      '.hidden',
      'trailing.',
      'branch.lock',
      'a//b',
      'slash/',
      '@',
      'bad~name',
    ]) {
      assert.equal(
        branchNameValidationError(invalid),
        'Invalid branch name',
        invalid
      )
    }
  })
  it('rejects unavailable refs, duplicates and worktree conflicts', () => {
    const row = {
      repository: repo,
      status: clean,
      branches: [local],
      worktrees: [],
      blocker: undefined,
    }
    assert.equal(
      validateRequest(row, {
        mode: 'create',
        name: 'main',
        ref: '',
        switchAfter: false,
      }),
      'Branch already exists'
    )
    assert.equal(
      validateRequest(row, {
        mode: 'create',
        name: 'topic',
        ref: remote.ref,
        switchAfter: false,
      }),
      'Base branch unavailable'
    )
    assert.equal(
      validateRequest(row, {
        mode: 'switch',
        name: '',
        ref: remote.ref,
        switchAfter: true,
      }),
      'Branch unavailable'
    )
    assert.equal(
      checkoutBlocker(
        remote,
        [],
        [
          {
            path: 'another',
            branch: 'refs/heads/topic',
            head: 'abc',
            isDetached: false,
            isLocked: false,
            isPrunable: false,
            type: 'linked',
          },
        ],
        repo.path
      ),
      'Branch checked out in another worktree'
    )
  })
  it('prevents simultaneous tab operations on the same repository', () => {
    const release = acquireTabOperation('repo')
    assert(release)
    assert.equal(acquireTabOperation('repo'), undefined)
    release()
    const again = acquireTabOperation('repo')
    assert(again)
    again()
  })

  it('blocks overlapping bulk operations, busy repositories and invalid names before mutation', async () => {
    const dispatcher: TabDispatcher = {
      fetch: async () => {},
      pull: async () => {},
      refreshRepository: async () => {},
    }
    const request: BranchRequest = {
      mode: 'switch',
      ref: 'refs/heads/topic',
      name: '',
      switchAfter: true,
    }
    const first = new Repository('locked-one', 11, null, false)
    const second = new Repository('locked-two', 12, null, false)
    const messages = async (
      repositories: ReadonlyArray<Repository>,
      branchRequest: BranchRequest = request,
      cancelled: () => boolean = () => false
    ) => {
      const reports: Array<BranchReport> = []
      await executeBranchRequest(
        repositories,
        branchRequest,
        dispatcher,
        cancelled,
        report => reports.push(report)
      )
      return reports
    }

    const releaseScope = acquireTabOperationScope('bulk-branches')
    assert(releaseScope)
    const overlapped = await messages([first])
    assert.equal(overlapped.length, 1)
    assert.equal(overlapped[0].status, 'Skipped')
    assert.equal(
      overlapped[0].message,
      'Another branch operation is already in progress'
    )
    releaseScope()

    const releaseFirst = acquireTabOperation(first.path)
    assert(releaseFirst)
    const busy = await messages([first, second])
    assert.deepEqual(
      busy.map(report => [report.id, report.status, report.message]),
      [
        [first.id, 'Skipped', 'Repository busy'],
        [second.id, 'Skipped', 'Not started: another selected repository is busy'],
      ]
    )
    releaseFirst()

    const cancelled = await messages([first], request, () => true)
    assert.deepEqual(
      cancelled.map(report => [report.status, report.message]),
      [['Cancelled', 'Not started']]
    )

    const invalid = await messages([first], {
      mode: 'create',
      ref: '',
      name: 'bad..name',
      switchAfter: true,
    })
    assert.deepEqual(
      invalid.map(report => [report.status, report.message]),
      [['Failed', 'Invalid branch name']]
    )
  })
})

it('limits concurrent repository work and preserves result order', async () => {
  let active = 0
  let maximum = 0
  const results = await mapBranchRepositories(
    [5, 4, 3, 2, 1, 0],
    async value => {
      active++
      maximum = Math.max(maximum, active)
      await new Promise(resolve => setTimeout(resolve, value))
      active--
      return value
    }
  )
  assert.equal(maximum, 3)
  assert.deepEqual(results, [5, 4, 3, 2, 1, 0])
})
