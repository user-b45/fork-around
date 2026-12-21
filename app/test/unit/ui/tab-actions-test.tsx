import assert from 'node:assert'
import { it } from 'node:test'
import * as React from 'react'
import { render, screen, fireEvent } from '../../helpers/ui/render'
import {
  TabActions,
  TabActionsContext,
} from '../../../src/ui/repository-tabs/tab-actions'

it('renders icons alongside the full fetch and pull labels', () => {
  const dispatcher = {
    fetch: async () => {},
    pull: async () => {},
    refreshRepository: async () => {},
  }
  const view = render(
    <TabActionsContext.Provider value={dispatcher}>
      <TabActions repositories={[]} switching={false} />
    </TabActionsContext.Provider>
  )
  fireEvent.click(
    screen.getByRole('button', { name: /Fetch, pull and last results/ })
  )
  for (const label of ['Fetch all open tabs', 'Pull all open tabs']) {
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

import { BranchActions } from '../../../src/ui/repository-tabs/bulk-branches/branch-actions'
import { repositorySelection } from '../../../src/ui/repository-tabs/selection/selection-store'
import { Repository } from '../../../src/models/repository'
import { Popup, PopupType } from '../../../src/models/popup'

it('opens the native bulk-branch popup from the primary button with only selected repositories', () => {
  const one = new Repository('repo-one', 1, null, true)
  const two = new Repository('repo-two', 2, null, true)
  const popups: Array<Popup> = []
  const previous = repositorySelection.snapshot()
  repositorySelection.selectOnly(one.id)
  const dispatcher = {
    fetch: async () => {},
    pull: async () => {},
    refreshRepository: async () => {},
    checkoutBranch: async () => one,
    createBranch: async () => undefined,
    showPopup: async (popup: Popup) => {
      popups.push(popup)
    },
  }
  const view = render(
    <BranchActions
      repositories={[one, two]}
      dispatcher={dispatcher}
      disabled={false}
    />
  )
  try {
    const main = view.container.querySelector<HTMLButtonElement>(
      '.repository-tabs__branch > .toolbar-button:first-of-type button'
    )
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
