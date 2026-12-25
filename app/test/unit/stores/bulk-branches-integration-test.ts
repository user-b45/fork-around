import assert from 'node:assert/strict'
import { it } from 'node:test'
import { exec } from 'dugite'
import { readFile, writeFile } from 'fs/promises'
import { join } from 'path'
import type { Repository } from '../../../src/models/repository'
import {
  BranchReport,
  BranchRequest,
  executeBranchRequest,
  readBranchRepository,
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
  const run = async (
    request: BranchRequest,
    cancelled = () => false,
    allowPartial = false,
    targets: ReadonlyArray<Repository> = repositories
  ) => {
    const reports: Array<BranchReport> = []
    await executeBranchRequest(
      targets,
      request,
      harness.dispatcher,
      cancelled,
      report => reports.push(report),
      { allowPartial }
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
  const strict = await run({
    mode: 'switch',
    ref: 'refs/heads/main',
    name: '',
    switchAfter: true,
  })
  assert.deepEqual(
    strict.map(report => report.status),
    ['Skipped', 'Skipped'],
    JSON.stringify(strict)
  )
  assert.match(strict[0].message, /Uncommitted or staged changes/)
  assert.match(strict[1].message, /Not started/)
  assert.equal(
    await git(repositories[0], ['branch', '--show-current']),
    'next-feature'
  )
  assert.equal(await git(repositories[0], ['stash', 'list']), '')
  assert.equal(
    await git(repositories[1], ['branch', '--show-current']),
    'next-feature'
  )

  const partial = await run(
    {
      mode: 'switch',
      ref: 'refs/heads/main',
      name: '',
      switchAfter: true,
    },
    () => false,
    true
  )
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

  const repository = repositories[1]
  const { branches } = await readBranchRepository(repository)
  const topic = branches.find(branch => branch.name === 'topic')
  assert.ok(topic)
  await writeFile(join(repository.path, 'file.txt'), 'late local edit')
  await assert.rejects(
    harness.dispatcher.checkoutBranch(
      repository,
      topic,
      'require-clean-working-tree'
    ),
    /working tree changed/
  )
  assert.equal(await git(repository, ['branch', '--show-current']), 'main')
  assert.equal(await git(repository, ['stash', 'list']), '')
})

async function runRequest(
  repositories: ReadonlyArray<Repository>,
  request: BranchRequest,
  dispatcher: Parameters<typeof executeBranchRequest>[2],
  allowPartial = false
) {
  const reports: Array<BranchReport> = []
  await executeBranchRequest(
    repositories,
    request,
    dispatcher,
    () => false,
    report => reports.push(report),
    { allowPartial }
  )
  return reports.filter(report => report.status !== 'Processing')
}

it('preserves existing stashes and handles detached HEAD and repeated switches', async t => {
  const harness = await createAssistedCommitRunHarness(t)
  const repositories: Repository[] = []
  for (const source of [
    await setupEmptyRepositoryDefaultMain(t),
    await setupEmptyRepositoryDefaultMain(t),
  ]) {
    await makeCommit(source, {
      entries: [{ path: 'file.txt', contents: 'initial\n' }],
    })
    await git(source, ['branch', 'topic'])
    repositories.push(await harness.register(source))
  }
  const [first, second] = repositories
  await writeFile(join(first.path, 'file.txt'), 'saved change\n')
  await git(first, ['stash', 'push', '-m', 'keep-me'])
  const stashBefore = await git(first, ['stash', 'list'])
  assert.match(stashBefore, /keep-me/)
  await git(second, ['checkout', '--detach', 'main'])

  const request: BranchRequest = {
    mode: 'switch',
    ref: 'refs/heads/topic',
    name: '',
    switchAfter: true,
  }
  const switched = await runRequest(repositories, request, harness.dispatcher)
  assert.deepEqual(
    switched.map(report => report.status),
    ['Successful', 'Successful'],
    JSON.stringify(switched)
  )
  assert.equal(await git(first, ['branch', '--show-current']), 'topic')
  assert.equal(await git(second, ['branch', '--show-current']), 'topic')
  assert.equal(await git(first, ['stash', 'list']), stashBefore)
  assert.equal(await git(first, ['status', '--porcelain']), '')
  assert.match(
    await readFile(join(first.path, 'file.txt'), 'utf8'),
    /^initial\r?\n$/
  )

  const repeated = await runRequest(repositories, request, harness.dispatcher)
  assert.deepEqual(
    repeated.map(report => report.status),
    ['Successful', 'Successful'],
    JSON.stringify(repeated)
  )
  assert.deepEqual(
    repeated.map(report => report.message),
    ['Already on branch', 'Already on branch']
  )
  assert.equal(await git(first, ['stash', 'list']), stashBefore)
})

it('blocks staged changes and repositories without commits without partial side effects', async t => {
  const harness = await createAssistedCommitRunHarness(t)
  const cleanSource = await setupEmptyRepositoryDefaultMain(t)
  await makeCommit(cleanSource, {
    entries: [{ path: 'file.txt', contents: 'initial\n' }],
  })
  await git(cleanSource, ['branch', 'topic'])
  const stagedSource = await setupEmptyRepositoryDefaultMain(t)
  await makeCommit(stagedSource, {
    entries: [{ path: 'file.txt', contents: 'initial\n' }],
  })
  await git(stagedSource, ['branch', 'topic'])
  await writeFile(join(stagedSource.path, 'file.txt'), 'staged change\n')
  await git(stagedSource, ['add', 'file.txt'])

  const clean = await harness.register(cleanSource)
  const staged = await harness.register(stagedSource)
  const unborn = await harness.register(
    await setupEmptyRepositoryDefaultMain(t)
  )
  const repositories = [clean, staged, unborn]
  const request: BranchRequest = {
    mode: 'switch',
    ref: 'refs/heads/topic',
    name: '',
    switchAfter: true,
  }

  const strict = await runRequest(repositories, request, harness.dispatcher)
  assert.deepEqual(
    strict.map(report => report.status),
    ['Skipped', 'Skipped', 'Skipped'],
    JSON.stringify(strict)
  )
  assert.match(strict[0].message, /Not started/)
  assert.match(strict[1].message, /Uncommitted or staged changes/)
  assert.match(strict[2].message, /no commits yet/)
  assert.equal(await git(clean, ['branch', '--show-current']), 'main')
  assert.equal(await git(staged, ['branch', '--show-current']), 'main')
  assert.equal(await git(staged, ['stash', 'list']), '')
  assert.equal(
    await git(staged, ['diff', '--cached', '--name-only']),
    'file.txt'
  )
  assert.match(
    await readFile(join(staged.path, 'file.txt'), 'utf8'),
    /^staged change\r?\n$/
  )

  const partial = await runRequest(
    repositories,
    request,
    harness.dispatcher,
    true
  )
  const partialById = new Map(partial.map(report => [report.id, report]))
  assert.equal(partial.length, 3, JSON.stringify(partial))
  assert.equal(partialById.get(clean.id)?.status, 'Successful')
  assert.equal(partialById.get(staged.id)?.status, 'Skipped')
  assert.match(partialById.get(staged.id)?.message ?? '', /Uncommitted/)
  assert.equal(partialById.get(unborn.id)?.status, 'Skipped')
  assert.match(partialById.get(unborn.id)?.message ?? '', /no commits yet/)
  assert.equal(await git(clean, ['branch', '--show-current']), 'topic')
  assert.equal(await git(staged, ['branch', '--show-current']), 'main')
  assert.equal(await git(staged, ['stash', 'list']), '')
  assert.equal(
    await git(staged, ['diff', '--cached', '--name-only']),
    'file.txt'
  )
  assert.equal(await git(unborn, ['symbolic-ref', '--short', 'HEAD']), 'main')
})

it('supports safe partial creation and explicit retry without overwriting branches', async t => {
  const harness = await createAssistedCommitRunHarness(t)
  const repositories: Repository[] = []
  for (const source of [
    await setupEmptyRepositoryDefaultMain(t),
    await setupEmptyRepositoryDefaultMain(t),
  ]) {
    await makeCommit(source, {
      entries: [{ path: 'file.txt', contents: 'initial\n' }],
    })
    repositories.push(await harness.register(source))
  }
  const [first, second] = repositories
  await git(first, ['branch', 'shared'])

  const request: BranchRequest = {
    mode: 'create',
    ref: 'refs/heads/main',
    name: 'shared',
    switchAfter: false,
  }
  const strict = await runRequest(repositories, request, harness.dispatcher)
  assert.deepEqual(
    strict.map(report => report.status),
    ['Skipped', 'Skipped'],
    JSON.stringify(strict)
  )
  assert.equal(strict[0].message, 'Branch already exists')
  assert.match(strict[1].message, /Not started/)
  assert.notEqual(
    (
      await exec(
        ['rev-parse', '--verify', '--quiet', 'refs/heads/shared'],
        second.path
      )
    ).exitCode,
    0
  )

  const partial = await runRequest(
    repositories,
    request,
    harness.dispatcher,
    true
  )
  assert.deepEqual(
    partial.map(report => report.status),
    ['Skipped', 'Successful'],
    JSON.stringify(partial)
  )
  assert.equal(partial[0].message, 'Branch already exists')
  assert.equal(partial[1].message, 'Created')
  const createdSha = await git(second, ['rev-parse', 'refs/heads/shared'])
  assert.equal(createdSha, await git(second, ['rev-parse', 'main']))
  assert.equal(await git(first, ['branch', '--show-current']), 'main')
  assert.equal(await git(second, ['branch', '--show-current']), 'main')

  await git(first, ['branch', '-D', 'shared'])
  const retried = await runRequest(
    repositories,
    request,
    harness.dispatcher,
    true
  )
  const retriedById = new Map(retried.map(report => [report.id, report]))
  assert.equal(retried.length, 2, JSON.stringify(retried))
  assert.equal(retriedById.get(first.id)?.status, 'Successful')
  assert.equal(retriedById.get(first.id)?.message, 'Created')
  assert.equal(retriedById.get(second.id)?.status, 'Skipped')
  assert.equal(retriedById.get(second.id)?.message, 'Branch already exists')
  assert.equal(
    await git(first, ['rev-parse', 'refs/heads/shared']),
    await git(first, ['rev-parse', 'main'])
  )
  assert.equal(
    await git(second, ['rev-parse', 'refs/heads/shared']),
    createdSha
  )
})

it('creates missing branches and preserves the index, unstaged edits and untracked files', async t => {
  const harness = await createAssistedCommitRunHarness(t)
  const source = await setupEmptyRepositoryDefaultMain(t)
  await makeCommit(source, {
    entries: [{ path: 'file.txt', contents: 'original' }],
  })
  const repository = await harness.register(source)
  await writeFile(join(repository.path, 'file.txt'), 'staged')
  await git(repository, ['add', 'file.txt'])
  await writeFile(join(repository.path, 'file.txt'), 'unstaged')
  await writeFile(join(repository.path, 'new.txt'), 'untracked')
  for (const changes of ['bring', 'leave'] as const) {
    const name = 'feature-' + changes
    const reports: BranchReport[] = []
    const preview = [
      {
        id: repository.id,
        source: await git(repository, ['branch', '--show-current']),
        tip: await git(repository, ['rev-parse', 'HEAD']),
        dirty: true,
      },
    ]
    await executeBranchRequest(
      [repository],
      {
        mode: 'switch',
        name,
        ref: 'new:' + name,
        switchAfter: true,
        changes,
        preview,
      },
      harness.dispatcher,
      () => false,
      report => reports.push(report)
    )
    assert.equal(reports.at(-1)?.status, 'Successful', JSON.stringify(reports))
    assert.equal(await git(repository, ['branch', '--show-current']), name)
    if (changes === 'bring') {
      assert.equal(await git(repository, ['show', ':file.txt']), 'staged')
      assert.equal(
        await git(repository, ['status', '--porcelain']),
        'MM file.txt\n?? new.txt'
      )
    } else {
      assert.equal(await git(repository, ['status', '--porcelain']), '')
      assert.equal(
        await git(repository, ['show', 'stash@{0}^3:new.txt']),
        'untracked'
      )
    }
  }
})
