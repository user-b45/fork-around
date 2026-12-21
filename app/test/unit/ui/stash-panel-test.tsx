import assert from 'node:assert'
import { it } from 'node:test'
import * as React from 'react'
import { writeFile } from 'fs/promises'
import { join } from 'path'
import { Repository } from '../../../src/models/repository'
import { DiffSelection, DiffSelectionType } from '../../../src/models/diff'
import {
  AppFileStatusKind,
  WorkingDirectoryFileChange,
  WorkingDirectoryStatus,
} from '../../../src/models/status'
import { Dispatcher } from '../../../src/ui/dispatcher'
import { Popup, PopupType } from '../../../src/models/popup'
import {
  IStashEntry,
  StashedChangesLoadStates,
} from '../../../src/models/stash-entry'
import { StashPanel } from '../../../src/ui/custom/stashes'
import { stashAdapter } from '../../../src/ui/custom/stashes/stash-adapter'
import type { IStashOptions } from '../../../src/lib/custom/stashes'
import { createManualStash, getStashes } from '../../../src/lib/custom/stashes'
import { fireEvent, render, screen, waitFor } from '../../helpers/ui/render'
import { setupEmptyRepository } from '../../helpers/repositories'
import { makeCommit } from '../../helpers/repository-scaffolding'

it('uses fully checked files, and resets transient form state when switching repositories', async () => {
  const first = new Repository('/first', 1, null, false)
  const second = new Repository('/second', 2, null, false)
  const all = DiffSelection.fromInitialSelection(DiffSelectionType.All)
  const directory = WorkingDirectoryStatus.fromFiles([
    new WorkingDirectoryFileChange(
      'checked.txt',
      { kind: AppFileStatusKind.Modified },
      all
    ),
    new WorkingDirectoryFileChange(
      'unchecked.txt',
      { kind: AppFileStatusKind.Modified },
      all.withSelectNone()
    ),
    new WorkingDirectoryFileChange(
      'untracked.txt',
      { kind: AppFileStatusKind.Untracked },
      all
    ),
  ])
  const created: Array<{ repository: Repository; options: IStashOptions }> = []
  const refreshed: Array<Repository> = []
  const dispatcher = {
    refreshStashes: async (repository: Repository) => {
      refreshed.push(repository)
    },
    createStashForCurrentBranch: async (
      repository: Repository,
      options: IStashOptions
    ) => {
      created.push({ repository, options })
      return true
    },
    postError: (error: Error) => {
      throw error
    },
  } as unknown as Dispatcher
  const panel = (repository: Repository) => (
    <StashPanel
      key={repository.id}
      repository={repository}
      dispatcher={dispatcher}
      entries={[]}
      showing={false}
      disabled={false}
      workingDirectory={directory}
    />
  )
  const view = render(panel(first))
  fireEvent.click(screen.getByRole('button', { name: /Stashed Changes/ }))
  fireEvent.change(screen.getByPlaceholderText('Stash name (optional)'), {
    target: { value: 'selected files' },
  })
  fireEvent.click(screen.getByLabelText('Include untracked files'))
  fireEvent.click(screen.getByRole('button', { name: 'Stash 1 file' }))
  await waitFor(() => assert.equal(created.length, 1))
  assert.deepEqual(created[0], {
    repository: first,
    options: {
      message: 'selected files',
      includeUntracked: false,
      paths: ['checked.txt'],
    },
  })
  fireEvent.change(screen.getByPlaceholderText('Stash name (optional)'), {
    target: { value: 'first repo draft' },
  })
  view.rerender(panel(second))
  assert.equal(screen.queryByPlaceholderText('Stash name (optional)'), null)
  fireEvent.click(screen.getByRole('button', { name: /Stashed Changes/ }))
  assert.equal(
    (screen.getByPlaceholderText('Stash name (optional)') as HTMLInputElement)
      .value,
    ''
  )
  assert(screen.getByRole('button', { name: 'Stash 2 files' }))
  assert.deepEqual(refreshed, [first, second])
})

it('does not publish a stale stash preview after its caller cancels', async t => {
  const repository = await setupEmptyRepository(t)
  await makeCommit(repository, {
    entries: [{ path: 'file.txt', contents: 'initial\n' }],
  })
  await writeFile(join(repository.path, 'file.txt'), 'changed\n')
  assert(
    await createManualStash(repository, { message: '', includeUntracked: true })
  )
  const entry = (await getStashes(repository)).entries[0]
  let published = 0
  const dispatcher = {
    selectStashedFile: async () => {
      published++
    },
  } as unknown as Dispatcher
  const adapter = stashAdapter(repository, dispatcher)
  await adapter.preview(entry, () => false)
  assert.equal(published, 0)
  await adapter.preview(entry, () => true)
  assert.equal(published, 1)
})

it('requires drop confirmation before forwarding the exact stash and repository', async () => {
  const repository = new Repository('/repo', 1, null, false)
  const entry: IStashEntry = {
    name: 'refs/stash@{1}',
    branchName: 'main',
    stashSha: 'selected-sha',
    parents: [],
    tree: 'tree',
    files: { kind: StashedChangesLoadStates.NotLoaded },
  }
  const popups: Array<Popup> = []
  const drops: Array<{ repository: Repository; entry: IStashEntry }> = []
  const dispatcher = {
    dropStash: Dispatcher.prototype.dropStash,
    showPopup: (popup: Popup) => {
      popups.push(popup)
    },
    appStore: {
      _dropStashEntry: async (repository: Repository, entry: IStashEntry) => {
        drops.push({ repository, entry })
      },
    },
  } as unknown as Dispatcher

  await dispatcher.dropStash(repository, entry)
  assert.deepEqual(popups, [
    { type: PopupType.ConfirmDiscardStash, repository, stash: entry },
  ])
  assert.equal(drops.length, 0)
  await dispatcher.dropStash(repository, entry, true)
  assert.deepEqual(drops, [{ repository, entry }])
})
