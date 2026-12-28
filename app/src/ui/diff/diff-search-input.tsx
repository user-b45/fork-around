import * as React from 'react'
import { Button } from '../lib/button'
import { Octicon } from '../octicons'
import { arrowUp, arrowDown } from '../octicons/octicons.generated'
import { SearchPanel } from '../changes/search-controls'
import { IDiffSearch } from './use-diff-search'

export function DiffSearchInput({ search }: { readonly search: IDiffSearch }) {
  const { navigate, input, close, message, hits } = search
  const previous = React.useCallback(() => {
    navigate(true)
    input.current?.focus()
  }, [navigate, input])
  const next = React.useCallback(() => {
    navigate(false)
    input.current?.focus()
  }, [navigate, input])
  return (
    <div className="diff-search" role="search" aria-label="Find in file">
      <SearchPanel
        search={search}
        label="Find in file"
        message={message}
        close={close}
      >
        <div
          className="search-button-group"
          role="group"
          aria-label="Match navigation"
        >
          <Button
            ariaLabel="Previous match"
            tooltip="Previous match (Shift+Enter)"
            onClick={previous}
            disabled={hits.length === 0}
          >
            <Octicon symbol={arrowUp} />
          </Button>
          <Button
            ariaLabel="Next match"
            tooltip="Next match (Enter)"
            onClick={next}
            disabled={hits.length === 0}
          >
            <Octicon symbol={arrowDown} />
          </Button>
        </div>
      </SearchPanel>
    </div>
  )
}
