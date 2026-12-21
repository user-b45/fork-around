import assert from 'node:assert'
import { it } from 'node:test'
import { writeFile } from 'fs/promises'
import { join } from 'path'
import { GitStoreCache } from '../../../src/lib/stores/git-store-cache'
import {
  createManualStash,
  getEligibleStashFiles,
  stashPaths,
} from '../../../src/lib/custom/stashes'
import { DiffSelection, DiffSelectionType } from '../../../src/models/diff'
import {
  AppFileStatusKind,
  WorkingDirectoryFileChange,
} from '../../../src/models/status'
import { shell } from '../../helpers/test-app-shell'
import { TestStatsStore } from '../../helpers/test-stats-store'
import { setupEmptyRepository } from '../../helpers/repositories'
import { makeCommit } from '../../helpers/repository-scaffolding'

it('filters only fully selected files and includes both rename paths', () => {
  const all = DiffSelection.fromInitialSelection(DiffSelectionType.All)
  const none = all.withSelectNone()
  const partial = all
    .withSelectableLines(new Set([1, 2]))
    .withLineSelection(1, false)
  assert.equal(partial.getSelectionType(), DiffSelectionType.Partial)
  const selected = new WorkingDirectoryFileChange(
    'selected.txt',
    { kind: AppFileStatusKind.Modified },
    all
  )
  const unchecked = new WorkingDirectoryFileChange(
    'unchecked.txt',
    { kind: AppFileStatusKind.Modified },
    none
  )
  const partiallyChecked = new WorkingDirectoryFileChange(
    'partial.txt',
    { kind: AppFileStatusKind.Modified },
    partial
  )
  const untracked = new WorkingDirectoryFileChange(
    'new.txt',
    { kind: AppFileStatusKind.Untracked },
    all
  )
  const renamed = new WorkingDirectoryFileChange(
    'renamed.txt',
    {
      kind: AppFileStatusKind.Renamed,
      oldPath: 'old.txt',
      renameIncludesModifications: false,
    },
    all
  )
  const files = [selected, unchecked, partiallyChecked, untracked, renamed]
  assert.deepEqual(getEligibleStashFiles(files, false, true), [
    selected,
    renamed,
  ])
  assert.deepEqual(getEligibleStashFiles(files, true, true), [
    selected,
    untracked,
    renamed,
  ])
  assert.deepEqual(getEligibleStashFiles(files, false, false), [
    selected,
    unchecked,
    partiallyChecked,
    renamed,
  ])
  assert.deepEqual(stashPaths([selected, renamed]), [
    'selected.txt',
    'old.txt',
    'renamed.txt',
  ])
})

it('keeps stash metadata and refreshed list references scoped to each repository', async t => {
  const first = await setupEmptyRepository(t)
  const second = await setupEmptyRepository(t)
  for (const repository of [first, second]) {
    await makeCommit(repository, {
      entries: [{ path: 'file.txt', contents: 'initial\n' }],
    })
  }
  await writeFile(join(first.path, 'file.txt'), 'first change\n')
  await writeFile(join(second.path, 'file.txt'), 'second change\n')
  assert(
    await createManualStash(first, { message: 'first', includeUntracked: true })
  )
  assert(
    await createManualStash(second, {
      message: 'second',
      includeUntracked: true,
    })
  )
  const cache = new GitStoreCache(
    shell,
    new TestStatsStore(),
    () => {},
    error => {
      throw error
    }
  )
  t.after(() => {
    cache.remove(first)
    cache.remove(second)
  })
  const firstStore = cache.get(first)
  const secondStore = cache.get(second)
  await firstStore.loadStashEntries()
  await secondStore.loadStashEntries()
  assert.equal(firstStore.stashEntries[0].description, 'first')
  assert.equal(secondStore.stashEntries[0].description, 'second')
  const firstList = firstStore.stashEntries
  const secondList = secondStore.stashEntries
  await cache.get(first).loadStashEntries()
  assert.equal(firstStore.stashEntries, firstList)
  await writeFile(join(second.path, 'file.txt'), 'second new change\n')
  assert(
    await createManualStash(second, {
      message: 'another',
      includeUntracked: true,
    })
  )
  await cache.get(second).loadStashEntries()
  assert.equal(firstStore.stashEntries, firstList)
  assert.notEqual(secondStore.stashEntries, secondList)
  assert.equal(secondStore.stashEntryCount, 2)
  assert.equal(firstStore.stashEntryCount, 1)
})
