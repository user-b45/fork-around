import { describe, it, TestContext } from 'node:test'
import assert from 'node:assert'
import { readFile, writeFile } from 'fs/promises'
import { join } from 'path'
import { exec } from 'dugite'
import { Repository } from '../../../src/models/repository'
import {
  applyStashEntry,
  applyStashFiles,
  createManualStash,
  dropDesktopStashEntry,
  getStashedFiles,
  getStashes,
  popStashEntry,
  resolveStash,
  stashPaths,
} from '../../../src/lib/custom/stashes'
import {
  createDesktopStashEntry,
  getLastDesktopStashEntryForBranch,
  restoreStashAfterCheckout,
} from '../../../src/lib/git/stash'
import { setupEmptyRepository } from '../../helpers/repositories'
import { getStatusOrThrow } from '../../helpers/status'
import { getCommitDiff } from '../../../src/lib/git/diff'
import { AppFileStatusKind } from '../../../src/models/status'
import { DiffType } from '../../../src/models/diff'

async function runGit(repository: Repository, args: ReadonlyArray<string>) {
  const result = await exec([...args], repository.path)
  assert.equal(result.exitCode, 0, result.stderr)
  return result.stdout.trim()
}

async function setup(t: TestContext) {
  const repository = await setupEmptyRepository(t)
  await runGit(repository, ['config', 'core.autocrlf', 'false'])
  await writeFile(join(repository.path, 'one.txt'), 'original\n')
  await writeFile(join(repository.path, 'two.txt'), 'original\n')
  await runGit(repository, ['add', '--all'])
  await runGit(repository, ['commit', '-m', 'initial'])
  return repository
}

async function save(repository: Repository, message: string, change: string) {
  await writeFile(join(repository.path, 'one.txt'), change)
  assert.equal(
    await createManualStash(repository, { message, includeUntracked: true }),
    true
  )
  return (await getStashes(repository)).entries[0]
}

describe('ForkAround multi-stash Git operations', () => {
  it('applies only selected tracked and untracked files and keeps the index and stash', async t => {
    const repository = await setup(t)
    const path = (name: string) => join(repository.path, name)
    await writeFile(path('two.txt'), 'omit')
    await writeFile(path('[one].bin'), Buffer.from([0, 255, 1]))
    const entry = await save(repository, 'selection', 'edit\n')
    const files = await getStashedFiles(
      repository,
      entry.stashSha,
      entry.parents[2]
    )
    const selected = files.filter(f => f.path !== 'two.txt')
    await writeFile(path('two.txt'), 'local')
    await runGit(repository, ['add', 'two.txt'])
    const index = await runGit(repository, ['write-tree'])
    await applyStashFiles(repository, entry.stashSha, selected)
    assert.equal(await readFile(path('one.txt'), 'utf8'), 'edit\n')
    assert.deepEqual(
      await readFile(path('[one].bin')),
      Buffer.from([0, 255, 1])
    )
    assert.equal(await readFile(path('two.txt'), 'utf8'), 'local')
    assert.equal(await runGit(repository, ['write-tree']), index)
    assert.ok(await resolveStash(repository, entry.stashSha))
  })

  it('rejects the selection together if one file conflicts', async t => {
    const repository = await setup(t)
    await writeFile(join(repository.path, 'two.txt'), 'stash')
    const entry = await save(repository, 'selection', 'edit\n')
    const files = await getStashedFiles(repository, entry.stashSha)
    await writeFile(join(repository.path, 'two.txt'), 'local')
    await assert.rejects(applyStashFiles(repository, entry.stashSha, files))
    assert.equal(
      await readFile(join(repository.path, 'one.txt'), 'utf8'),
      'original\n'
    )
    assert.equal(
      await readFile(join(repository.path, 'two.txt'), 'utf8'),
      'local'
    )
    assert.ok(await resolveStash(repository, entry.stashSha))
  })

  it('lists manual, CLI and Desktop stashes newest first without replacing earlier saves', async t => {
    const repository = await setup(t)
    const first = await save(repository, 'first', 'first\n')
    await writeFile(join(repository.path, 'one.txt'), 'automatic\n')
    assert(await createDesktopStashEntry(repository, 'master', []))
    const automatic = await getLastDesktopStashEntryForBranch(
      repository,
      'master'
    )
    assert(automatic)
    await writeFile(join(repository.path, 'one.txt'), 'external\n')
    await runGit(repository, ['stash', 'push', '-m', 'external'])
    const { entries, desktopEntries } = await getStashes(repository)
    assert.equal(entries.length, 3)
    assert.equal(entries[0].description, 'external')
    assert.equal(entries[1].stashSha, automatic.stashSha)
    assert.equal(entries[2].stashSha, first.stashSha)
    assert.deepEqual(
      desktopEntries.map(entry => entry.stashSha),
      [automatic.stashSha]
    )
    assert.equal(await runGit(repository, ['status', '--porcelain']), '')
  })

  it('does not create a stash for an empty selection, clean tree or reserved marker', async t => {
    const repository = await setup(t)
    assert.equal(
      await createManualStash(repository, {
        message: '',
        includeUntracked: true,
      }),
      false
    )
    await writeFile(join(repository.path, 'one.txt'), 'changed\n')
    for (const paths of [[], [''], ['one.txt\0two.txt']]) {
      assert.equal(
        await createManualStash(repository, {
          message: '',
          includeUntracked: true,
          paths,
        }),
        false
      )
    }
    await assert.rejects(
      createManualStash(repository, {
        message: '!!GitHub_Desktop<master>',
        includeUntracked: true,
      }),
      /reserved/
    )
    assert.equal((await getStashes(repository)).entries.length, 0)
    assert.equal(
      await readFile(join(repository.path, 'one.txt'), 'utf8'),
      'changed\n'
    )
  })

  it('saves only selected literal paths and leaves unchecked files unchanged', async t => {
    const repository = await setup(t)
    await writeFile(join(repository.path, 'one.txt'), 'selected\n')
    await writeFile(join(repository.path, 'two.txt'), 'unchecked\n')
    assert(
      await createManualStash(repository, {
        message: 'selected',
        includeUntracked: false,
        paths: ['one.txt'],
      })
    )
    assert.equal(
      await readFile(join(repository.path, 'one.txt'), 'utf8'),
      'original\n'
    )
    assert.equal(
      await readFile(join(repository.path, 'two.txt'), 'utf8'),
      'unchecked\n'
    )
    const entry = (await getStashes(repository)).entries[0]
    assert.deepEqual(
      (await getStashedFiles(repository, entry.stashSha)).map(
        file => file.path
      ),
      ['one.txt']
    )
  })

  it('rejects selected saves with unrelated staged changes without discarding them', async t => {
    const repository = await setup(t)
    await writeFile(join(repository.path, 'one.txt'), 'selected\n')
    await writeFile(join(repository.path, 'two.txt'), 'staged\n')
    await runGit(repository, ['add', '--', 'two.txt'])
    const before = await runGit(repository, ['status', '--porcelain'])
    await assert.rejects(
      createManualStash(repository, {
        message: '',
        includeUntracked: false,
        paths: ['one.txt'],
      }),
      /Unstage unchecked files/
    )
    assert.equal(await runGit(repository, ['status', '--porcelain']), before)
    assert.equal((await getStashes(repository)).entries.length, 0)
  })

  it('restores the index separately from the worktree for a partially staged selection', async t => {
    const repository = await setup(t)
    const path = join(repository.path, 'one.txt')
    await writeFile(path, 'staged\n')
    await runGit(repository, ['add', 'one.txt'])
    await writeFile(path, 'working\n')
    await writeFile(join(repository.path, 'two.txt'), 'unchecked\n')
    assert(
      await createManualStash(repository, {
        message: 'partial',
        includeUntracked: true,
        paths: ['one.txt'],
      })
    )
    const entry = (await getStashes(repository)).entries[0]
    assert(await popStashEntry(repository, entry.stashSha))
    assert.equal(await runGit(repository, ['show', ':one.txt']), 'staged')
    assert.equal(await readFile(path, 'utf8'), 'working\n')
    assert.equal(
      await readFile(join(repository.path, 'two.txt'), 'utf8'),
      'unchecked\n'
    )
  })

  it('merges working edits when the staged patch context changed and keeps the index backup', async t => {
    const repository = await setup(t)
    const file = join(repository.path, 'one.txt')
    await writeFile(file, 'first\nmiddle\nlast\n')
    await runGit(repository, ['commit', '-am', 'base'])
    await writeFile(file, 'first\nmiddle\nstaged\n')
    await runGit(repository, ['add', 'one.txt'])
    const entry = await save(repository, 'partial', 'first\nmiddle\nlocal\n')
    await runGit(repository, ['checkout', '-b', 'topic'])
    await writeFile(file, 'remote\nmiddle\nlast\n')
    await runGit(repository, ['commit', '-am', 'target'])
    const tip = await runGit(repository, ['rev-parse', 'HEAD'])
    assert.equal(
      await restoreStashAfterCheckout(repository, entry.stashSha, 'topic', tip),
      'without-index'
    )
    assert.equal(await readFile(file, 'utf8'), 'remote\nmiddle\nlocal\n')
    assert.equal(
      await runGit(repository, ['show', 'stash@{0}^2:one.txt']),
      'first\nmiddle\nstaged'
    )
  })

  it('stashes both sides of a selected rename', async t => {
    const repository = await setup(t)
    await runGit(repository, ['mv', 'one.txt', 'renamed.txt'])
    await writeFile(join(repository.path, 'two.txt'), 'unchecked\n')
    const status = await getStatusOrThrow(repository)
    const rename = status.workingDirectory.files.find(
      file => file.status.kind === AppFileStatusKind.Renamed
    )
    assert(rename)
    assert.deepEqual(stashPaths([rename]), ['one.txt', 'renamed.txt'])
    assert(
      await createManualStash(repository, {
        message: 'rename',
        includeUntracked: false,
        paths: stashPaths([rename]),
      })
    )
    assert.equal(
      await runGit(repository, ['status', '--porcelain']),
      'M two.txt'
    )
    const entry = (await getStashes(repository)).entries[0]
    assert(await popStashEntry(repository, entry.stashSha))
    assert.equal(
      await runGit(repository, ['diff', '--cached', '--name-status', '-M']),
      'R100\tone.txt\trenamed.txt'
    )
    assert.equal(
      await readFile(join(repository.path, 'renamed.txt'), 'utf8'),
      'original\n'
    )
    await assert.rejects(readFile(join(repository.path, 'one.txt')), {
      code: 'ENOENT',
    })
    assert.equal(
      await readFile(join(repository.path, 'two.txt'), 'utf8'),
      'unchecked\n'
    )
  })

  it('uses a whole-tree stash when all selected paths include a staged rename, unstaged and untracked files', async t => {
    const repository = await setup(t)
    await runGit(repository, ['mv', 'one.txt', 'renamed.txt'])
    await writeFile(join(repository.path, 'two.txt'), 'unstaged\n')
    await writeFile(join(repository.path, 'new.txt'), 'untracked\n')
    const status = await getStatusOrThrow(repository)
    assert(
      await createManualStash(repository, {
        message: 'all selected',
        includeUntracked: true,
        paths: stashPaths(status.workingDirectory.files),
      })
    )
    assert.equal(await runGit(repository, ['status', '--porcelain']), '')
    const { entries } = await getStashes(repository)
    assert.equal(entries.length, 1)
    assert(await popStashEntry(repository, entries[0].stashSha))
    assert.equal(
      await runGit(repository, ['diff', '--cached', '--name-status', '-M']),
      'R100\tone.txt\trenamed.txt'
    )
    assert.equal(
      await readFile(join(repository.path, 'two.txt'), 'utf8'),
      'unstaged\n'
    )
    assert.equal(
      await readFile(join(repository.path, 'new.txt'), 'utf8'),
      'untracked\n'
    )
  })

  it('refuses partial mixed selections with staged deletions without modifying any files', async t => {
    const repository = await setup(t)
    await runGit(repository, ['mv', 'one.txt', 'renamed.txt'])
    await writeFile(join(repository.path, 'two.txt'), 'unstaged\n')
    await writeFile(join(repository.path, 'unchecked.txt'), 'unchecked\n')
    const before = await runGit(repository, ['status', '--porcelain'])
    await assert.rejects(
      createManualStash(repository, {
        message: '',
        includeUntracked: true,
        paths: ['one.txt', 'renamed.txt', 'two.txt'],
      }),
      /Stash fully staged renames or deletions separately/
    )
    assert.equal(await runGit(repository, ['status', '--porcelain']), before)
    assert.equal((await getStashes(repository)).entries.length, 0)
    assert.equal(
      await readFile(join(repository.path, 'two.txt'), 'utf8'),
      'unstaged\n'
    )
    assert.equal(
      await readFile(join(repository.path, 'renamed.txt'), 'utf8'),
      'original\n'
    )
  })

  it('rejects a stale selection before creating a stash', async t => {
    const repository = await setup(t)
    await writeFile(join(repository.path, 'two.txt'), 'new edit\n')
    const before = await runGit(repository, ['status', '--porcelain'])
    await assert.rejects(
      createManualStash(repository, {
        message: '',
        includeUntracked: true,
        paths: ['one.txt', 'two.txt'],
      }),
      /selected files changed/
    )
    assert.equal(await runGit(repository, ['status', '--porcelain']), before)
    assert.equal((await getStashes(repository)).entries.length, 0)
  })

  it('surfaces a locked index without removing the lock or working changes', async t => {
    const repository = await setup(t)
    const file = join(repository.path, 'one.txt')
    const lock = join(repository.path, '.git', 'index.lock')
    await writeFile(file, 'edited\n')
    await writeFile(lock, 'another operation owns this lock')
    await assert.rejects(
      createManualStash(repository, { message: '', includeUntracked: true }),
      /index|lock/i
    )
    assert.equal(
      await readFile(lock, 'utf8'),
      'another operation owns this lock'
    )
    assert.equal(await readFile(file, 'utf8'), 'edited\n')
  })

  it('does not expand a selected tracked stash to unchecked untracked files', async t => {
    const repository = await setup(t)
    await runGit(repository, ['mv', 'one.txt', 'renamed.txt'])
    await writeFile(join(repository.path, 'two.txt'), 'unstaged\n')
    await writeFile(join(repository.path, 'unchecked.txt'), 'unchecked\n')
    assert(
      await createManualStash(repository, {
        message: '',
        includeUntracked: false,
        paths: ['one.txt', 'renamed.txt', 'two.txt'],
      })
    )
    assert.equal(
      await runGit(repository, ['status', '--porcelain']),
      '?? unchecked.txt'
    )
    assert.equal(
      await readFile(join(repository.path, 'unchecked.txt'), 'utf8'),
      'unchecked\n'
    )
  })

  it('removes only the literal selected untracked path after saving it', async t => {
    const repository = await setup(t)
    await writeFile(join(repository.path, '[a].txt'), 'selected\n')
    await writeFile(join(repository.path, 'a.txt'), 'unchecked\n')
    assert(
      await createManualStash(repository, {
        message: '',
        includeUntracked: true,
        paths: ['[a].txt'],
      })
    )
    await assert.rejects(readFile(join(repository.path, '[a].txt')), {
      code: 'ENOENT',
    })
    assert.equal(
      await readFile(join(repository.path, 'a.txt'), 'utf8'),
      'unchecked\n'
    )
    const entry = (await getStashes(repository)).entries[0]
    assert.deepEqual(
      (await getStashedFiles(repository, entry.stashSha, entry.parents[2])).map(
        file => file.path
      ),
      ['[a].txt']
    )
    assert(await popStashEntry(repository, entry.stashSha))
    assert.equal(
      await readFile(join(repository.path, '[a].txt'), 'utf8'),
      'selected\n'
    )
  })

  it('excludes untracked files unless requested and previews the third-parent diff', async t => {
    const repository = await setup(t)
    await writeFile(join(repository.path, 'one.txt'), 'tracked\n')
    await writeFile(join(repository.path, 'new file.txt'), 'untracked\n')
    assert(
      await createManualStash(repository, {
        message: 'tracked',
        includeUntracked: false,
      })
    )
    assert.equal(
      await readFile(join(repository.path, 'new file.txt'), 'utf8'),
      'untracked\n'
    )
    await writeFile(join(repository.path, 'one.txt'), 'second tracked\n')
    assert(
      await createManualStash(repository, {
        message: 'both',
        includeUntracked: true,
      })
    )
    const entry = (await getStashes(repository)).entries[0]
    assert(entry.parents[2])
    const files = await getStashedFiles(
      repository,
      entry.stashSha,
      entry.parents[2]
    )
    const untracked = files.find(file => file.path === 'new file.txt')
    assert(untracked)
    assert.equal(untracked.commitish, entry.parents[2])
    assert(files.some(file => file.path === 'one.txt'))
    const diff = await getCommitDiff(repository, untracked, untracked.commitish)
    assert(diff.kind === DiffType.Text)
    assert(diff.hunks.length > 0)
    await assert.rejects(readFile(join(repository.path, 'new file.txt')), {
      code: 'ENOENT',
    })
    assert(await popStashEntry(repository, entry.stashSha))
    assert.equal(
      await readFile(join(repository.path, 'new file.txt'), 'utf8'),
      'untracked\n'
    )
  })

  it('applies an older stash without removing it, then pops that exact SHA', async t => {
    const repository = await setup(t)
    const first = await save(repository, 'first', 'first\n')
    const second = await save(repository, 'second', 'second\n')
    assert(await applyStashEntry(repository, first.stashSha))
    assert.equal(
      await readFile(join(repository.path, 'one.txt'), 'utf8'),
      'first\n'
    )
    assert.deepEqual(
      (await getStashes(repository)).entries.map(entry => entry.stashSha),
      [second.stashSha, first.stashSha]
    )
    await runGit(repository, ['restore', '--', 'one.txt'])
    assert(await popStashEntry(repository, first.stashSha))
    assert.equal(
      await readFile(join(repository.path, 'one.txt'), 'utf8'),
      'first\n'
    )
    assert.deepEqual(
      (await getStashes(repository)).entries.map(entry => entry.stashSha),
      [second.stashSha]
    )
  })

  it('resolves a changed stash index by SHA, and refuses ambiguous references', async t => {
    const repository = await setup(t)
    const first = await save(repository, 'first', 'first\n')
    const second = await save(repository, 'second', 'second\n')
    assert.equal(
      (await resolveStash(repository, first.stashSha))?.name,
      'refs/stash@{1}'
    )
    assert(await dropDesktopStashEntry(repository, first.stashSha))
    assert.equal(await dropDesktopStashEntry(repository, first.stashSha), false)
    await assert.rejects(
      applyStashEntry(repository, first.stashSha),
      /no longer exists/
    )
    await save(repository, 'third', 'third\n')
    await runGit(repository, [
      'stash',
      'store',
      '-m',
      'duplicate',
      second.stashSha,
    ])
    await assert.rejects(
      dropDesktopStashEntry(repository, second.stashSha),
      /Multiple stash references/
    )
    assert.equal((await getStashes(repository)).entries.length, 3)
  })

  it('keeps a conflicting pop and unrelated stash in the reflog', async t => {
    const repository = await setup(t)
    const first = await save(repository, 'conflicting', 'stash change\n')
    const second = await save(repository, 'unrelated', 'other change\n')
    await writeFile(join(repository.path, 'one.txt'), 'committed change\n')
    await runGit(repository, ['commit', '-am', 'diverge'])
    assert.equal(await popStashEntry(repository, first.stashSha), false)
    assert(
      (await getStatusOrThrow(repository)).workingDirectory.files.some(
        file => file.status.kind === AppFileStatusKind.Conflicted
      )
    )
    const unmerged = await runGit(repository, ['ls-files', '-u'])
    assert.ok(unmerged)
    await assert.rejects(
      createManualStash(repository, {
        message: 'blocked',
        includeUntracked: true,
      }),
      /resolve.*conflict/i
    )
    assert.equal(await runGit(repository, ['ls-files', '-u']), unmerged)
    assert.deepEqual(
      (await getStashes(repository)).entries.map(entry => entry.stashSha),
      [second.stashSha, first.stashSha]
    )
  })

  it('preserves two automatic saves from a branch when switching branches', async t => {
    const repository = await setup(t)
    await writeFile(join(repository.path, 'one.txt'), 'first\n')
    assert(await createDesktopStashEntry(repository, 'master', []))
    const first = await getLastDesktopStashEntryForBranch(repository, 'master')
    assert(first)
    await runGit(repository, ['checkout', '-b', 'feature'])
    await runGit(repository, ['checkout', 'master'])
    await writeFile(join(repository.path, 'one.txt'), 'second\n')
    assert(await createDesktopStashEntry(repository, 'master', []))
    await runGit(repository, ['checkout', 'feature'])
    assert.equal(
      await getLastDesktopStashEntryForBranch(repository, 'feature'),
      null
    )
    const latest = await getLastDesktopStashEntryForBranch(repository, 'master')
    assert(latest)
    assert.notEqual(latest.stashSha, first.stashSha)
    assert.deepEqual(
      (await getStashes(repository)).desktopEntries.map(
        entry => entry.stashSha
      ),
      [latest.stashSha, first.stashSha]
    )
  })
})
