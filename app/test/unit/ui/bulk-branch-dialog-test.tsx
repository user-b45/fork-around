import assert from 'node:assert'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import * as React from 'react'
import { exec } from 'dugite'
import { Branch, BranchType } from '../../../src/models/branch'
import type { BranchCheckoutStrategy } from '../../../src/models/uncommitted-changes-strategy'
import { Repository } from '../../../src/models/repository'
import type { TabDispatcher } from '../../../src/ui/repository-tabs/tab-sync'
import { BulkBranchDialog } from '../../../src/ui/repository-tabs/bulk-branches/branch-dialog'
import { repositorySelection } from '../../../src/ui/repository-tabs/selection/selection-store'
import { DialogStackContext } from '../../../src/ui/dialog/dialog'
import {
  fireEvent,
  render,
  screen,
  waitFor as waitForDom,
} from '../../helpers/ui/render'
import { setupEmptyRepositoryDefaultMain } from '../../helpers/repositories'
import { makeCommit } from '../../helpers/repository-scaffolding'

const waitFor = (check: () => unknown) => waitForDom(check, { timeout: 15000 })

const showModalDescriptor = Object.getOwnPropertyDescriptor(
  HTMLDialogElement.prototype,
  'showModal'
)
const closeDescriptor = Object.getOwnPropertyDescriptor(
  HTMLDialogElement.prototype,
  'close'
)

function restore(name: 'showModal' | 'close', descriptor?: PropertyDescriptor) {
  if (descriptor === undefined) {
    Reflect.deleteProperty(HTMLDialogElement.prototype, name)
  } else {
    Object.defineProperty(HTMLDialogElement.prototype, name, descriptor)
  }
}

let originalSend: ((channel: string, ...args: any[]) => void) | undefined

before(async () => {
  if (!window.ResizeObserver) {
    class TestObserver {
      public observe() {}
      public disconnect() {}
      public unobserve() {}
    }
    Object.assign(globalThis, { ResizeObserver: TestObserver })
    Object.assign(window, { ResizeObserver: TestObserver })
  }
  const electron = await import('electron')
  originalSend = electron.ipcRenderer.send
  electron.ipcRenderer.send = () => {}
})

after(async () => {
  if (originalSend !== undefined) {
    const electron = await import('electron')
    electron.ipcRenderer.send = originalSend
  }
})

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
})

afterEach(() => {
  restore('showModal', showModalDescriptor)
  restore('close', closeDescriptor)
})

async function createRepository(t: any, id: number, extraBranch?: string) {
  const source = await setupEmptyRepositoryDefaultMain(t)
  await makeCommit(source, {
    entries: [{ path: 'file.txt', contents: `${id}\n` }],
  })
  if (extraBranch) {
    await exec(['branch', extraBranch], source.path)
  }
  return new Repository(source.path, id, null, false)
}

function createDispatcher(options: {
  readonly failCheckoutIds?: Set<number>
  readonly checkouts: Array<{
    id: number
    strategy: BranchCheckoutStrategy | undefined
  }>
  readonly creates: Array<{
    id: number
    name: string
    startPoint: string | null
    noTrack: boolean
    checkout: boolean
  }>
}): TabDispatcher {
  return {
    fetch: async () => {},
    pull: async () => {},
    refreshRepository: async () => {},
    showPopup: async () => {},
    checkoutBranch: async (repository, branch, strategy) => {
      options.checkouts.push({ id: repository.id, strategy })
      if (options.failCheckoutIds?.has(repository.id)) {
        throw new Error('Simulated checkout failure')
      }
      const result = await exec(['checkout', branch.name], repository.path)
      if (result.exitCode !== 0) {
        throw new Error(result.stderr.trim() || 'Checkout failed')
      }
      return repository
    },
    createBranch: async (
      repository,
      name,
      startPoint,
      noTrackOption = false,
      checkoutBranch = true
    ) => {
      options.creates.push({
        id: repository.id,
        name,
        startPoint,
        noTrack: noTrackOption,
        checkout: checkoutBranch,
      })
      const args = ['branch', '--', name]
      if (startPoint !== null) {
        args.push(startPoint)
      }
      const result = await exec(args, repository.path)
      if (result.exitCode !== 0) {
        throw new Error(result.stderr.trim() || 'Branch creation failed')
      }
      const sha = await exec(
        ['rev-parse', `refs/heads/${name}`],
        repository.path
      )
      assert.equal(sha.exitCode, 0, sha.stderr)
      return new Branch(
        name,
        null,
        { sha: sha.stdout.trim() },
        BranchType.Local,
        `refs/heads/${name}`
      )
    },
  }
}

function renderDialog(
  repositories: ReadonlyArray<Repository>,
  mode: 'switch' | 'create',
  dispatcher: TabDispatcher
) {
  const previous = repositorySelection.snapshot()
  repositorySelection.selectAll(repositories.map(repo => repo.id))
  const view = render(
    <DialogStackContext.Provider value={{ isTopMost: true }}>
      <BulkBranchDialog
        repositories={repositories}
        activeRepositoryId={repositories[0]?.id}
        mode={mode}
        dispatcher={dispatcher}
        onDismissed={() => {}}
      />
    </DialogStackContext.Provider>
  )
  return {
    ...view,
    restoreSelection: () => repositorySelection.selectAll(previous),
  }
}

describe('Bulk branch dialog', () => {
  it('shows loading before validating, lists common branches and switches selected repositories', async t => {
    const first = await createRepository(t, 1, 'topic')
    const second = await createRepository(t, 2, 'topic')
    const checkouts: Array<{
      id: number
      strategy: BranchCheckoutStrategy | undefined
    }> = []
    const creates: Array<{
      id: number
      name: string
      startPoint: string | null
      noTrack: boolean
      checkout: boolean
    }> = []
    const view = renderDialog(
      [first, second],
      'switch',
      createDispatcher({ checkouts, creates })
    )
    try {
      assert.equal(screen.queryByText('No common branches found'), null)
      assert.ok(screen.getByText(/Validating repository availability/))
      await waitFor(() =>
        assert.ok(screen.getByText('Select a branch or enter a new name'))
      )
      const select = screen.getByLabelText('Search or create a branch')
      const submit = screen.getByRole('button', {
        name: 'Switch branches',
      }) as HTMLButtonElement
      assert.equal(submit.getAttribute('aria-disabled'), 'true')

      fireEvent.change(select, { target: { value: 'topic' } })
      fireEvent.keyDown(select, { key: 'ArrowDown' })
      assert.equal(submit.getAttribute('aria-disabled'), null)
      await waitFor(() => assert.ok(screen.getByText('All repositories ready')))

      fireEvent.click(submit)
      fireEvent.click(submit)
      await waitFor(() =>
        assert.ok(
          screen.getByText('2 successful, 0 failed, 0 skipped, 0 cancelled')
        )
      )
      assert.equal(checkouts.length, 2)
      assert.deepEqual(checkouts.map(item => item.id).sort(), [1, 2])
      assert.ok(
        checkouts.every(item => item.strategy === 'require-clean-working-tree')
      )
      const statuses = Array.from(
        view.container.querySelectorAll('.bulk-branch-dialog__results li')
      ).map(item => item.getAttribute('data-status'))
      assert.deepEqual(statuses, ['Successful', 'Successful'])
      assert.deepEqual(repositorySelection.snapshot(), [1, 2])
    } finally {
      view.unmount()
      view.restoreSelection()
    }
  })

  it('reports partial failures, retries only failed repositories and clears stale reports on input changes', async t => {
    const first = await createRepository(t, 11, 'topic')
    const second = await createRepository(t, 12, 'topic')
    const checkouts: Array<{
      id: number
      strategy: BranchCheckoutStrategy | undefined
    }> = []
    const creates: Array<{
      id: number
      name: string
      startPoint: string | null
      noTrack: boolean
      checkout: boolean
    }> = []
    const failed = new Set([second.id])
    const dispatcher = createDispatcher({
      checkouts,
      creates,
      failCheckoutIds: failed,
    })
    const view = renderDialog([first, second], 'switch', dispatcher)
    try {
      await waitFor(() =>
        assert.ok(screen.getByText('Select a branch or enter a new name'))
      )
      fireEvent.change(screen.getByLabelText('Search or create a branch'), {
        target: { value: 'topic' },
      })
      fireEvent.keyDown(screen.getByLabelText('Search or create a branch'), {
        key: 'ArrowDown',
      })
      fireEvent.click(screen.getByRole('button', { name: 'Switch branches' }))
      await waitFor(() =>
        assert.ok(
          screen.getByText('1 successful, 1 failed, 0 skipped, 0 cancelled')
        )
      )
      const failedRow = view.container.querySelector(
        '.bulk-branch-dialog__results li[data-status="Failed"]'
      )
      assert.ok(failedRow)
      assert.match(failedRow.textContent ?? '', /Simulated checkout failure/)
      const retry = screen.getByRole('button', { name: 'Retry failed' })
      assert.equal(
        (retry as HTMLButtonElement).getAttribute('aria-disabled') === 'true',
        false
      )
      assert.equal(
        await exec(['branch', '--show-current'], first.path).then(result =>
          result.stdout.trim()
        ),
        'topic'
      )
      assert.equal(
        await exec(['branch', '--show-current'], second.path).then(result =>
          result.stdout.trim()
        ),
        'main'
      )

      failed.delete(second.id)
      fireEvent.click(retry)
      await waitFor(() =>
        assert.ok(
          screen.getByText('2 successful, 0 failed, 0 skipped, 0 cancelled')
        )
      )
      assert.equal(checkouts.length, 3)
      assert.equal(checkouts[2].id, second.id)
      assert.equal(
        await exec(['branch', '--show-current'], second.path).then(result =>
          result.stdout.trim()
        ),
        'topic'
      )

      fireEvent.change(screen.getByLabelText('Search or create a branch'), {
        target: { value: 'main' },
      })
      fireEvent.keyDown(screen.getByLabelText('Search or create a branch'), {
        key: 'ArrowDown',
      })
      assert.equal(
        screen.queryByText('2 successful, 0 failed, 0 skipped, 0 cancelled'),
        null
      )
      assert.ok(screen.getByText('All repositories ready'))
    } finally {
      view.unmount()
      view.restoreSelection()
    }
  })

  it('creates and switches the same branch across repositories with a shared base', async t => {
    const first = await createRepository(t, 21)
    const second = await createRepository(t, 22)
    const checkouts: Array<{
      id: number
      strategy: BranchCheckoutStrategy | undefined
    }> = []
    const creates: Array<{
      id: number
      name: string
      startPoint: string | null
      noTrack: boolean
      checkout: boolean
    }> = []
    const view = renderDialog(
      [first, second],
      'create',
      createDispatcher({ checkouts, creates })
    )
    try {
      await waitFor(() =>
        assert.ok(screen.getByText('1 common branches available'))
      )
      const input = screen.getByLabelText('Branch name') as HTMLInputElement
      fireEvent.change(input, { target: { value: 'bad..name' } })
      assert.ok(screen.getByRole('alert'))
      assert.equal(
        (
          screen.getByRole('button', {
            name: 'Create',
          }) as HTMLButtonElement
        ).getAttribute('aria-disabled') === 'true',
        true
      )
      fireEvent.change(input, { target: { value: 'feature' } })
      const submit = screen.getByRole('button', {
        name: 'Create',
      }) as HTMLButtonElement
      assert.equal(submit.getAttribute('aria-disabled'), null)
      fireEvent.click(submit)
      await waitFor(() =>
        assert.ok(
          screen.getByText('2 successful, 0 failed, 0 skipped, 0 cancelled')
        )
      )
      assert.deepEqual(
        creates.map(item => item.name),
        ['feature', 'feature']
      )
      assert.ok(creates.every(item => item.checkout === false))
      assert.ok(creates.every(item => item.noTrack === false))
      for (const repository of [first, second]) {
        const current = await exec(
          ['branch', '--show-current'],
          repository.path
        )
        assert.equal(current.stdout.trim(), 'feature')
      }
    } finally {
      view.unmount()
      view.restoreSelection()
    }
  })

  it('requires the partial option when existing branches block strict creation', async t => {
    const first = await createRepository(t, 31, 'shared')
    const second = await createRepository(t, 32)
    const checkouts: Array<{
      id: number
      strategy: BranchCheckoutStrategy | undefined
    }> = []
    const creates: Array<{
      id: number
      name: string
      startPoint: string | null
      noTrack: boolean
      checkout: boolean
    }> = []
    const view = renderDialog(
      [first, second],
      'create',
      createDispatcher({ checkouts, creates })
    )
    try {
      await waitFor(() =>
        assert.ok(screen.getByText('1 common branches available'))
      )
      fireEvent.change(screen.getByLabelText('Branch name'), {
        target: { value: 'shared' },
      })
      const submit = screen.getByRole('button', {
        name: 'Create',
      }) as HTMLButtonElement
      assert.equal(submit.getAttribute('aria-disabled'), 'true')
      assert.ok(screen.getByText('1 ready - 1 blocked'))

      fireEvent.click(
        screen.getByLabelText(
          'Show other branches and allow compatible repositories only'
        )
      )
      assert.equal(submit.getAttribute('aria-disabled'), null)
      fireEvent.click(submit)
      await waitFor(() =>
        assert.ok(
          screen.getByText('1 successful, 0 failed, 1 skipped, 0 cancelled')
        )
      )
      assert.equal(creates.length, 1)
      assert.equal(creates[0].id, second.id)
      assert.equal(
        await exec(['branch', '--show-current'], first.path).then(result =>
          result.stdout.trim()
        ),
        'main'
      )
      assert.equal(
        await exec(['branch', '--show-current'], second.path).then(result =>
          result.stdout.trim()
        ),
        'shared'
      )
      await waitFor(() =>
        assert.equal(
          (
            screen.getByRole('button', {
              name: 'Retry skipped',
            }) as HTMLButtonElement
          ).getAttribute('aria-disabled') === 'true',
          false
        )
      )
      const retry = screen.getByRole('button', {
        name: 'Retry skipped',
      }) as HTMLButtonElement
      fireEvent.change(screen.getByLabelText('Branch name'), {
        target: { value: 'another' },
      })
      assert.equal(
        screen.queryByText('1 successful, 0 failed, 1 skipped, 0 cancelled'),
        null
      )
      assert.equal(retry.getAttribute('aria-disabled'), 'true')
      assert.ok(retry.classList.contains('bulk-branch-dialog__hidden'))
    } finally {
      view.unmount()
      view.restoreSelection()
    }
  })
})
