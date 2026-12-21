import assert from 'node:assert/strict'
import { it } from 'node:test'
import { exec } from 'dugite'
import { writeFile } from 'fs/promises'
import { join } from 'path'
import type { Repository } from '../../../src/models/repository'
import {
  BranchReport,
  BranchRequest,
  executeBranchRequest,
} from '../../../src/ui/repository-tabs/bulk-branches/branch-service'
import { createAssistedCommitRunHarness } from '../../helpers/assisted-commit-run'
import { setupEmptyRepositoryDefaultMain } from '../../helpers/repositories'
import { makeCommit } from '../../helpers/repository-scaffolding'

async function git(repository: Repository, args: string[]) {
  const result = await exec(args, repository.path)
  assert.equal(result.exitCode, 0, result.stderr)
  return result.stdout.trim()
}

it('switches and creates branches through the real Desktop Dispatcher', async t => {
  const harness = await createAssistedCommitRunHarness(t)
  const sources = [
    await setupEmptyRepositoryDefaultMain(t),
    await setupEmptyRepositoryDefaultMain(t),
  ]
  const repositories: Array<Repository> = []
  for (const source of sources) {
    await makeCommit(source, {
      entries: [{ path: 'file.txt', contents: 'initial\n' }],
    })
    await git(source, ['branch', 'topic'])
    repositories.push(await harness.register(source))
  }
  const run = async (request: BranchRequest, cancelled = () => false) => {
    const reports: Array<BranchReport> = []
    await executeBranchRequest(
      repositories,
      request,
      harness.dispatcher,
      cancelled,
      report => reports.push(report)
    )
    return reports.filter(report => report.status !== 'Processing')
  }
  const switched = await run({
    mode: 'switch',
    ref: 'refs/heads/topic',
    name: '',
    switchAfter: true,
  })
  assert.deepEqual(
    switched.map(report => report.status),
    ['Successful', 'Successful'],
    JSON.stringify(switched)
  )
  for (const repository of repositories) {
    assert.equal(await git(repository, ['branch', '--show-current']), 'topic')
  }
  const created = await run({
    mode: 'create',
    ref: 'refs/heads/main',
    name: 'new-feature',
    switchAfter: false,
  })
  assert.deepEqual(
    created.map(report => report.status),
    ['Successful', 'Successful'],
    JSON.stringify(created)
  )
  for (const repository of repositories) {
    assert.equal(await git(repository, ['branch', '--show-current']), 'topic')
    assert.equal(
      await git(repository, ['rev-parse', 'new-feature']),
      await git(repository, ['rev-parse', 'main'])
    )
  }
  const createdAndSwitched = await run({
    mode: 'create',
    ref: '',
    name: 'next-feature',
    switchAfter: true,
  })
  assert.deepEqual(
    createdAndSwitched.map(report => report.status),
    ['Successful', 'Successful'],
    JSON.stringify(createdAndSwitched)
  )
  for (const repository of repositories) {
    assert.equal(
      await git(repository, ['branch', '--show-current']),
      'next-feature'
    )
  }
  await writeFile(join(repositories[0].path, 'file.txt'), 'local change\n')
  const partial = await run({
    mode: 'switch',
    ref: 'refs/heads/main',
    name: '',
    switchAfter: true,
  })
  assert.deepEqual(
    partial.map(report => report.status),
    ['Skipped', 'Successful'],
    JSON.stringify(partial)
  )
  assert.equal(
    await git(repositories[0], ['branch', '--show-current']),
    'next-feature'
  )
  assert.equal(await git(repositories[0], ['stash', 'list']), '')
  assert.equal(await git(repositories[1], ['branch', '--show-current']), 'main')
  const cancelled = await run(
    { mode: 'switch', ref: 'refs/heads/topic', name: '', switchAfter: true },
    () => true
  )
  assert.deepEqual(
    cancelled.map(report => report.status),
    ['Cancelled', 'Cancelled']
  )
})
