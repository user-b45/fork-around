import assert from 'node:assert'
import { it } from 'node:test'
import * as React from 'react'
import { exec } from 'dugite'
import { render, screen, fireEvent, waitFor } from '../../helpers/ui/render'
import {
  TabActions,
  TabActionsContext,
} from '../../../src/ui/repository-tabs/tab-actions'
import { BranchActions } from '../../../src/ui/repository-tabs/bulk-branches/branch-actions'
import { repositorySelection } from '../../../src/ui/repository-tabs/selection/selection-store'
import { Repository } from '../../../src/models/repository'
import { Popup, PopupType } from '../../../src/models/popup'
import { setupEmptyRepositoryDefaultMain } from '../../helpers/repositories'
import { makeCommit } from '../../helpers/repository-scaffolding'

function branchDispatcher(
  popups: Array<Popup>,
  repository: Repository
) {
  return {
    fetch: async () => {},
    pull: async () => {},
    refreshRepository: async () => {},
    checkoutBranch: async () => repository,
    createBranch: async () => undefined,
    showPopup: async (popup: Popup) => {
      popups.push(popup)
    },
  }
}

function branchButton(container: HTMLElement) {
  return container.querySelector<HTMLButtonElement>(
    '.repository-tabs__branch > button'
  )
}

function branchArrow(container: HTMLElement) {
  return container.querySelector<HTMLButtonElement>(
    '.repository-tabs__branch .toolbar-dropdown-arrow-button button'
  )
}

it('renders icons alongside the full fetch and pull labels', () => {
  const dispatcher = {
    fetch: async () => {},
    pull: async () => {},
    refreshRepository: async () => {},
  }
  const view = render(
    <TabActionsContext.Provider value={dispatcher}>
      <TabActions
        repositories={[new Repository('sync-repo', 99, null, true)]}
        switching={false}
      />
    </TabActionsContext.Provider>
  )
  fireEvent.click(
    screen.getByRole('button', { name: /Fetch, pull and last results/ })
  )
  for (const label of [/Fetch selected repositories/, 'Pull all open tabs']) {
    const text = screen.getByText(label)
    assert.equal(text.tagName, 'SPAN')
    assert.ok(text.previousElementSibling?.matches('svg.octicon'))
    assert.equal(text.parentElement?.tagName, 'BUTTON')
  }
  assert.ok(
    screen.getByText(/Skips local changes/).parentElement ===
      screen.getByText('Pull all open tabs')
  )
  view.unmount()
})

it('fetches only the selection captured when the primary button is clicked', async t => {
  const previous = repositorySelection.snapshot()
  const repos = await Promise.all([1, 2, 3].map(async id => {
    const repo = await setupEmptyRepositoryDefaultMain(t)
    const result = await exec(['remote', 'add', 'origin', repo.path], repo.path)
    assert.equal(result.exitCode, 0)
    return new Repository(repo.path, id, null, false)
  }))
  const fetched: number[] = []
  const dispatcher = {
    fetch: async (repo: Repository) => { fetched.push(repo.id) },
    pull: async () => {},
    refreshRepository: async () => {},
  }
  repositorySelection.selectAll([1,3])
  const view = render(
    <TabActionsContext.Provider value={dispatcher}>
      <TabActions repositories={repos} activeId={2} switching={false} />
    </TabActionsContext.Provider>
  )
  try {
    fireEvent.click(screen.getByText('Fetch selected (2)'))
    repositorySelection.selectOnly(2)
    await waitFor(() => assert.ok(screen.getByText('Fetch selected (1)')), {
      timeout: 15000,
    })
    assert.deepEqual([...fetched].sort(), [1, 3])
    repositorySelection.selectAll([])
    await waitFor(() =>
      assert.equal(
        screen.getByText('Fetch selected (0)').closest('button')?.getAttribute('aria-disabled'),
        'true'
      )
    )
  } finally {
    view.unmount()
    repositorySelection.selectAll(previous)
  }
})

it('opens the native bulk-branch popup from the primary button with only selected repositories', () => {
  const one = new Repository('repo-one', 1, null, true)
  const two = new Repository('repo-two', 2, null, true)
  const popups: Array<Popup> = []
  const previous = repositorySelection.snapshot()
  repositorySelection.selectOnly(one.id)
  const dispatcher = branchDispatcher(popups, one)
  const view = render(
    <BranchActions
      repositories={[one, two]}
      dispatcher={dispatcher}
      disabled={false}
    />
  )
  try {
    const main = branchButton(view.container)
    assert(main)
    fireEvent.click(main)
    assert.equal(popups.length, 1)
    const popup = popups[0]
    assert.equal(popup.type, PopupType.ForkAroundBulkBranches)
    if (popup.type === PopupType.ForkAroundBulkBranches) {
      assert.equal(popup.mode, 'switch')
      assert.deepEqual(popup.repositories, [one])
      assert(Object.isFrozen(popup.repositories))
    }
    assert.deepEqual(repositorySelection.snapshot(), [one.id])
  } finally {
    view.unmount()
    repositorySelection.selectAll(previous)
  }
})

it('disables the branch control when no repositories are selected', async () => {
  const repo = new Repository('repo-one', 21, null, true)
  const popups: Array<Popup> = []
  const previous = repositorySelection.snapshot()
  repositorySelection.selectAll([])
  const view = render(
    <BranchActions
      repositories={[repo]}
      dispatcher={branchDispatcher(popups, repo)}
      disabled={false}
    />
  )
  try {
    const main = branchButton(view.container)
    const arrow = branchArrow(view.container)
    assert(main)
    assert.equal(arrow, null)
    assert.equal(main.getAttribute('aria-disabled'), 'true')
    fireEvent.click(main)
    assert.equal(popups.length, 0)
    assert.equal(screen.queryByText('Switch branch...'), null)
    const label = view.container.querySelector(
      '.repository-tabs__branch .title'
    )
    assert.equal(label?.textContent, 'Select repositories')
  } finally {
    view.unmount()
    repositorySelection.selectAll(previous)
  }
})

it('shows shared, mixed, detached, unborn and unavailable branch labels', async t => {
  const oneSource = await setupEmptyRepositoryDefaultMain(t)
  await makeCommit(oneSource, {
    entries: [{ path: 'file.txt', contents: 'one\n' }],
  })
  const twoSource = await setupEmptyRepositoryDefaultMain(t)
  await makeCommit(twoSource, {
    entries: [{ path: 'file.txt', contents: 'two\n' }],
  })
  const switchResult = await exec(['checkout', '-b', 'topic'], twoSource.path)
  assert.equal(switchResult.exitCode, 0, switchResult.stderr)
  const unbornSource = await setupEmptyRepositoryDefaultMain(t)
  const one = new Repository(oneSource.path, 31, null, false)
  const two = new Repository(twoSource.path, 32, null, false)
  const unborn = new Repository(unbornSource.path, 33, null, false)
  const missing = new Repository('missing-path', 34, null, true)
  const popups: Array<Popup> = []
  const previous = repositorySelection.snapshot()
  const dispatcher = branchDispatcher(popups, one)
  const view = render(
    <BranchActions
      repositories={[one, two, missing]}
      dispatcher={dispatcher}
      disabled={false}
    />
  )
  const title = () =>
    view.container.querySelector('.repository-tabs__branch .title')
      ?.textContent

  try {
    repositorySelection.selectOnly(one.id)
    await waitFor(() => assert.equal(title(), 'main'), { timeout: 15000 })

    repositorySelection.selectAll([one.id, two.id])
    await waitFor(() => assert.equal(title(), 'Mixed branches (2)'), {
      timeout: 15000,
    })

    const detach = await exec(['checkout', '--detach', 'main'], two.path)
    assert.equal(detach.exitCode, 0, detach.stderr)
    repositorySelection.selectOnly(two.id)
    await waitFor(() => assert.equal(title(), 'Detached HEAD'), {
      timeout: 15000,
    })

    repositorySelection.selectOnly(missing.id)
    await waitFor(() => assert.equal(title(), 'Unavailable'), { timeout: 15000 })

    view.rerender(
      <BranchActions
        repositories={[one, two, unborn]}
        dispatcher={dispatcher}
        disabled={false}
      />
    )
    repositorySelection.selectOnly(unborn.id)
    await waitFor(() => assert.equal(title(), 'No commits yet'), {
      timeout: 15000,
    })

    const back = await exec(['checkout', 'main'], two.path)
    assert.equal(back.exitCode, 0, back.stderr)
    repositorySelection.selectAll([one.id, two.id])
    await waitFor(() => assert.equal(title(), 'main (2)'), { timeout: 15000 })
  } finally {
    view.unmount()
    repositorySelection.selectAll(previous)
  }
})

it('opens Switch Branches directly without a dropdown for multiple repositories', async () => {
  const one = new Repository('repo-one', 41, null, true)
  const two = new Repository('repo-two', 42, null, true)
  const popups: Array<Popup> = []
  const previous = repositorySelection.snapshot()
  repositorySelection.selectAll([one.id, two.id])
  const view = render(
    <BranchActions
      repositories={[one, two]}
      dispatcher={branchDispatcher(popups, one)}
      disabled={false}
    />
  )
  try {
    await waitFor(() =>
      assert.match(
        view.container.querySelector('.repository-tabs__branch .title')
          ?.textContent ?? '',
        /Unavailable \(2\)/
      )
    )
    assert.equal(branchArrow(view.container), null)
    const main = branchButton(view.container)
    assert(main)
    fireEvent.click(main)
    assert.equal(popups.length, 1)
    const popup = popups[0]
    assert.equal(popup.type, PopupType.ForkAroundBulkBranches)
    if (popup.type === PopupType.ForkAroundBulkBranches) {
      assert.equal(popup.mode, 'switch')
      assert.deepEqual(popup.repositories, [one, two])
      assert(Object.isFrozen(popup.repositories))
    }
    assert.equal(screen.queryByText('Switch branch...'), null)
    assert.deepEqual(repositorySelection.snapshot(), [one.id, two.id])
  } finally {
    view.unmount()
    repositorySelection.selectAll(previous)
  }
})
