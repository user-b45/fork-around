import * as React from 'react'
import { Octicon } from '../octicons'
import { x, search as searchIcon } from '../octicons/octicons.generated'
import { Button } from '../lib/button'
import { TextArea } from '../lib/text-area'
import { ISearchOptions } from './search-matches'

export interface ISearchControls {
  readonly options: ISearchOptions
  readonly input: React.MutableRefObject<HTMLTextAreaElement | null>
  readonly update: (options: ISearchOptions) => void
  readonly navigate: (reverse: boolean) => void
}

export function SearchPanel({
  search,
  label,
  close,
  message,
  children,
}: {
  readonly search: ISearchControls
  readonly label: string
  readonly close: () => void
  readonly message?: string
  readonly children: React.ReactNode
}) {
  return (
    <div className="search-panel">
      <div className="filter-box-container search-field">
        <Octicon symbol={searchIcon} />
        <SearchField search={search} label={label} />
        <Button
          className="close-search"
          tooltip="Close (Esc)"
          ariaLabel="Close search"
          onClick={close}
        >
          <Octicon symbol={x} />
        </Button>
      </div>
      {message && (
        <div
          role="status"
          className={search.options.query ? undefined : 'search-hint'}
        >
          {message}
        </div>
      )}
      <div className="search-controls">
        {children}
        <SearchOptions search={search} />
      </div>
    </div>
  )
}

function SearchField({
  search,
  label,
}: {
  readonly search: ISearchControls
  readonly label: string
}) {
  const { options, input, update, navigate } = search
  const setInput = React.useCallback(
    (node: HTMLTextAreaElement | null) => {
      input.current = node
    },
    [input]
  )
  const changeQuery = React.useCallback(
    (query: string) => {
      update({ ...options, query })
    },
    [options, update]
  )
  const onKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key !== 'Enter' || event.nativeEvent.isComposing) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (event.ctrlKey || event.metaKey || event.altKey) {
        const node = event.currentTarget
        node.setRangeText('\n', node.selectionStart, node.selectionEnd, 'end')
        changeQuery(node.value)
      } else {
        navigate(event.shiftKey)
      }
    },
    [changeQuery, navigate]
  )

  return (
    <TextArea
      rows={1}
      labelClassName="filter-list-filter-field"
      textareaClassName="search-query"
      ariaLabel={label}
      placeholder={label}
      value={options.query}
      onTextAreaRef={setInput}
      onValueChanged={changeQuery}
      onKeyDown={onKeyDown}
    />
  )
}

export function useSearchButton({ options, input, update }: ISearchControls) {
  const toggle = React.useCallback(
    (change: Partial<ISearchOptions>) => () => {
      update({ ...options, ...change })
      input.current?.focus()
    },
    [options, input, update]
  )
  return function button(
    label: string,
    content: React.ReactNode,
    pressed: boolean,
    change: Partial<ISearchOptions>
  ) {
    return (
      <Button
        tooltip={label}
        ariaLabel={label}
        ariaPressed={pressed}
        onClick={toggle(change)}
      >
        {content}
      </Button>
    )
  }
}
function SearchOptions({ search }: { readonly search: ISearchControls }) {
  const button = useSearchButton(search)
  const { options } = search
  return (
    <div
      className="search-button-group"
      role="group"
      aria-label="Search options"
    >
      {button('Match case', 'Aa', options.matchCase, {
        matchCase: !options.matchCase,
      })}
      {button('Match whole word', <u>ab</u>, options.word, {
        word: !options.word,
      })}
      {button('Regular expression', '.*', options.regex, {
        regex: !options.regex,
      })}
    </div>
  )
}
