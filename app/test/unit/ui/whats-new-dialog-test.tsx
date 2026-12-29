import assert from 'node:assert'
import { afterEach, beforeEach, describe, it } from 'node:test'
import * as React from 'react'
import { showcaseFeatures } from '../../../src/ui/custom/whats-new/features'
import { WhatsNewDialog } from '../../../src/ui/custom/whats-new/whats-new-dialog'
import { DialogStackContext } from '../../../src/ui/dialog/dialog'
import { fireEvent, render, screen, within } from '../../helpers/ui/render'

describe('ForkAround feature showcase', () => {
  let restoreIpcSend: (() => void) | undefined

  beforeEach(async () => {
    const electron = await import('electron')
    const previousSend = electron.ipcRenderer.send
    electron.ipcRenderer.send = () => {}
    restoreIpcSend = () => {
      electron.ipcRenderer.send = previousSend
    }
  })

  afterEach(() => restoreIpcSend?.())

  it('lists implemented features and identifies missing screenshots', () => {
    const { container } = render(<WhatsNewDialog onDismissed={() => {}} />)
    const content = container.querySelector('.dialog-content')!
    assert.equal(
      content.querySelectorAll('.showcase-feature').length,
      showcaseFeatures.length
    )

    for (const feature of showcaseFeatures) {
      assert.ok(screen.getByText(feature.title))
      const button = screen.getByRole('button', {
        name: 'Preview ' + feature.title,
        hidden: true,
      })
      for (const item of feature.related ?? []) {
        assert.ok(screen.getByText(item.title))
      }
      if (feature.screenshot === undefined) {
        assert.ok(within(button).getByText('Screenshot pending'))
      } else {
        assert.ok(button)
        const img = button.querySelector('img')
        assert.ok(img)
        fireEvent.error(img)
        assert.ok(within(button).getByText('Screenshot pending'))
      }
    }
  })

  it('opens an enlarged preview and restores the list, focus and scroll position', () => {
    let dismissed = false
    const { container } = render(
      <DialogStackContext.Provider value={{ isTopMost: true }}>
        <WhatsNewDialog onDismissed={() => (dismissed = true)} />
      </DialogStackContext.Provider>
    )
    const content = container.querySelector<HTMLDivElement>('.dialog-content')!
    const previewButton = () =>
      screen.getByRole('button', {
        name: 'Preview Custom themes',
        hidden: true,
      })

    content.scrollTop = 180
    fireEvent.click(previewButton())
    assert.ok(container.querySelector('.showcase-preview .showcase-screenshot'))
    assert.ok(
      container
        .querySelector('.showcase-preview img')
        ?.getAttribute('src')
        ?.endsWith('/whats-new/theme.png')
    )
    assert.equal(content.scrollTop, 0)
    assert.equal(container.querySelectorAll('.showcase-feature').length, 0)
    const back = screen.getByRole('button', {
      name: 'Back to features',
      hidden: true,
    })
    assert.equal(document.activeElement, back)
    fireEvent.click(back)
    assert.equal(content.scrollTop, 180)
    assert.equal(document.activeElement, previewButton())
    assert.equal(dismissed, false)
  })

  it('dismisses through the standard Close footer in either view', () => {
    let dismissals = 0
    const { container } = render(
      <WhatsNewDialog onDismissed={() => dismissals++} />
    )
    const closeButton = container.querySelector('.dialog-footer button')!
    assert.equal(closeButton.textContent, 'Close')
    fireEvent.submit(container.querySelector('form')!)
    assert.equal(dismissals, 1)
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Preview Repository tabs',
        hidden: true,
      })
    )
    fireEvent.submit(container.querySelector('form')!)
    assert.equal(dismissals, 2)
  })
})
