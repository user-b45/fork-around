import assert from 'node:assert'
import { describe, it } from 'node:test'
import { Branch, BranchType } from '../../../src/models/branch'
import type { IStatusResult } from '../../../src/lib/git/status'
import { Repository } from '../../../src/models/repository'
import {
  branchAvailability,
  branchBlocker,
  checkoutBlocker,
  commonCheckedOutBranch,
  groupBranchAvailability,
} from '../../../src/ui/repository-tabs/bulk-branches/branch-preflight'
import { validateRequest } from '../../../src/ui/repository-tabs/bulk-branches/branch-service'
import { acquireTabOperation } from '../../../src/ui/repository-tabs/operation-lock'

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
      { ref: local.ref, count: 2 },
      { ref: remote.ref, count: 1 },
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
    assert.deepEqual(groups.commonLocal, [{ ref: local.ref, count: 2 }])
    assert.deepEqual(groups.commonRemote, [])
    assert.deepEqual(groups.partial, [{ ref: remote.ref, count: 1 }])
    assert.deepEqual(
      groupBranchAvailability([[remote], [remote]]).commonRemote,
      [{ ref: remote.ref, count: 2 }]
    )
  })

  it('rejects dirty, detached and conflicted repositories', () => {
    assert.equal(branchBlocker(clean), undefined)
    assert.equal(
      branchBlocker({ ...clean, currentBranch: undefined }),
      'Detached HEAD or unborn branch'
    )
    assert.equal(
      branchBlocker({ ...clean, mergeHeadFound: true }),
      'Git operation in progress'
    )
    assert.equal(
      branchBlocker({
        ...clean,
        workingDirectory: { files: [{}] },
      } as unknown as IStatusResult),
      'Uncommitted or staged changes'
    )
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
})
