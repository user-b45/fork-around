import assert from 'node:assert/strict'
import { it } from 'node:test'
import { exec } from 'dugite'
import { readHistoryPage } from '../../../src/lib/git/history-page'
import { cherryPick, CherryPickResult } from '../../../src/lib/git/cherry-pick'
import { createRepository } from '../../helpers/repository-builder-cherry-pick-test'

it('searches scoped local, remote and comparison history without checking out', async t => {
  const repo = await createRepository(t, 'feature', 'target')
  const git = async (...args: string[]) => {
    const result = await exec(args, repo.path)
    assert.equal(result.exitCode, 0, result.stderr)
    return result.stdout.trim()
  }
  const head = await git('rev-parse', 'HEAD')
  const tip = await git('rev-parse', 'feature')
  await git('update-ref', 'refs/remotes/origin/feature', tip)
  const page = (ref: string, query = '') =>
    readHistoryPage(repo, ref, query, 0, () => false)
  const { matches } = await page('refs/heads/feature')
  const commit = matches[0]
  assert.equal(commit.sha, tip)
  for (const query of [
    commit.summary,
    commit.author.email,
    commit.author.name,
    tip,
    tip.slice(0, 9).toUpperCase(),
  ]) {
    assert.equal(
      (await page('refs/remotes/origin/feature', query)).matches[0].sha,
      tip
    )
  }
  assert.equal((await page(head + '..' + tip, tip)).matches.length, 1)
  assert.equal((await page(tip + '..' + head, tip)).matches.length, 0)
  assert.equal((await page(head, tip)).matches.length, 0)
  await assert.rejects(page('refs/heads/missing-branch'))
  assert.equal(await git('rev-parse', 'HEAD'), head)
  assert.equal(await git('status', '--porcelain'), '')
  assert.equal(
    await cherryPick(repo, [commit]),
    CherryPickResult.CompletedWithoutError
  )
  assert.equal(await git('branch', '--show-current'), 'target')
})

it('discards stale Git results and supports offsets beyond the first page', async t => {
  const repo = await createRepository(t, 'feature', 'target')
  let cancelled = false
  const pending = readHistoryPage(repo, 'feature', '', 0, () => cancelled)
  cancelled = true
  assert.deepEqual((await pending).matches, [])
  const first = await readHistoryPage(repo, 'feature', '', 0, () => false)
  const next = await readHistoryPage(repo, 'feature', '', 1, () => false)
  assert.deepEqual(next.matches, first.matches.slice(1))
})

it('finds message body matches past 500 commits and paginates without repeats', async t => {
  const repo = await createRepository(t, 'feature', 'target')
  const stdin = Array.from({ length: 520 }, (_, i) => {
    const message = 'entry ' + i + (i === 0 ? '\n\nBuried text' : '')
    return (
      'commit refs/heads/long\ncommitter Author <person@example.com> ' +
      (1700000000 + i) +
      ' +0000\ndata ' +
      message.length +
      '\n' +
      message +
      '\n\n'
    )
  }).join('')
  const imported = await exec(['fast-import', '--quiet'], repo.path, { stdin })
  assert.equal(imported.exitCode, 0, imported.stderr)
  const page = (query: string, offset = 0) =>
    readHistoryPage(repo, 'refs/heads/long', query, offset, () => false)
  const oldest = await page('BURIED TEXT')
  assert.equal(oldest.matches.length, 1)
  assert.equal(oldest.matches[0].summary, 'entry 0')
  const first = await page('person@')
  const second = await page('person@', first.offset)
  assert.equal(first.more, true)
  assert.equal(first.matches.length, 100)
  assert.equal(second.matches[0].summary, 'entry 419')
})
