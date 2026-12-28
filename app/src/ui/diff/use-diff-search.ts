import * as React from 'react'
import { ITextDiff } from '../../models/diff'
import { expandedHeaders, expandedPosition } from './changes-search'
import { defaults } from '../changes/advanced-search'
import { ISearchControls } from '../changes/search-controls'
import {
  IMatch,
  ISearchInput,
  ISearchOptions,
  expression,
} from '../changes/search-matches'
import { matchFile } from '../changes/search-service'

interface IInheritedSearch {
  readonly options: ISearchOptions
  readonly hits: readonly IMatch[]
  readonly current?: IMatch
  readonly cursor?: object
}

export interface IDiffSearch extends ISearchControls {
  readonly revealHidden: boolean
  readonly setExpandedDiff: (diff: ITextDiff) => void
  readonly expandedCount?: number
  readonly open: boolean
  readonly hits: readonly IMatch[]
  readonly current?: IMatch
  readonly message: string
  readonly close: () => void
  readonly cursor?: object
}

export const DiffSearchContext = React.createContext<IDiffSearch | undefined>(
  undefined
)

interface ILocalResults {
  readonly options: ISearchOptions
  readonly input: ISearchInput
  readonly hits: readonly IMatch[]
  readonly error?: string
}

const empty: readonly IMatch[] = []
const initial: ISearchOptions = { ...defaults, mode: 'content' }

/** Use the repository hits directly until the local field is edited. */
export function useDiffSearch(
  input: ISearchInput | undefined,
  inherited?: IInheritedSearch,
  enabled = true
): IDiffSearch {
  const field = React.useRef<HTMLTextAreaElement | null>(null)
  const [manual, setManual] = React.useState<ISearchOptions>()
  const [closed, setClosed] = React.useState(false)
  const [cursor, setCursor] = React.useState<{ readonly index: number }>()
  const [results, setResults] = React.useState<ILocalResults>()
  const open = !closed && (manual !== undefined || inherited !== undefined)
  const options = manual ?? inherited?.options ?? initial

  // Only explicit repository navigation or a new repository query takes
  // ownership back from a local edit. Diff expansion never changes these.
  React.useLayoutEffect(() => {
    if (inherited) {
      setClosed(false)
      setManual(undefined)
      setCursor(undefined)
    }
  }, [inherited?.options, inherited?.cursor])

  React.useEffect(() => {
    if (!manual?.query || !input || !open) {
      return
    }
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        expression(manual)
        const hits = await matchFile(input, manual, controller.signal)
        if (!controller.signal.aborted) {
          setResults({ options: manual, input, hits })
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setResults({
            options: manual,
            input,
            hits: empty,
            error:
              error instanceof SyntaxError
                ? 'Invalid regular expression'
                : 'Search unavailable',
          })
        }
      }
    }, 125)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [manual, input, open])

  const local =
    results && results.options === manual && results.input === input
      ? results
      : undefined
  const hits = manual ? local?.hits ?? empty : inherited?.hits ?? empty
  // Selecting a file should not reveal a collapsed result. Only an explicit
  // match selection or a local query can target a line outside the shown hunks.
  const target = cursor
    ? hits[cursor.index]
    : manual
    ? hits[0]
    : inherited?.current?.side !== 'path'
    ? inherited?.current
    : undefined
  const [expandedDiff, setExpandedDiff] = React.useState<ITextDiff>()
  const { count, position, first } = React.useMemo(
    () =>
      expandedDiff
        ? expandedPosition(expandedHeaders(expandedDiff), hits, target)
        : { count: 0, position: 0, first: undefined },
    [expandedDiff, hits, target]
  )
  const current = target ?? first
  const index = current ? hits.indexOf(current) : -1
  const navigate = React.useCallback(
    (reverse: boolean) => {
      if (hits.length) {
        const from = index < 0 && reverse ? 0 : index
        setCursor({
          index: (from + (reverse ? -1 : 1) + hits.length) % hits.length,
        })
      }
    },
    [index, hits.length]
  )
  const update = React.useCallback((value: ISearchOptions) => {
    setCursor(undefined)
    setManual({ ...value, mode: 'content' })
  }, [])
  const close = React.useCallback(() => {
    setClosed(true)
    setManual(undefined)
    setCursor(undefined)
    setResults(undefined)
  }, [])
  React.useEffect(() => {
    if (!enabled) {
      return
    }
    function show() {
      setClosed(false)
      if (!inherited && !manual) {
        setManual(initial)
      }
      window.requestAnimationFrame(() => {
        field.current?.focus()
        field.current?.select()
      })
    }
    function keydown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) {
        return
      }
      if (event.key === 'Escape' && open) {
        event.preventDefault()
        close()
      } else if (
        (__DARWIN__ ? event.metaKey : event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 'f'
      ) {
        event.preventDefault()
        show()
      }
    }
    document.addEventListener('find-text', show)
    window.addEventListener('keydown', keydown)
    return () => {
      document.removeEventListener('find-text', show)
      window.removeEventListener('keydown', keydown)
    }
  }, [enabled, open, manual, inherited, close])
  const message =
    local?.error ??
    (!options.query
      ? ''
      : manual && !local
      ? 'Searching…'
      : count
      ? (target ? position : 1) + ' of ' + count
      : hits.length
      ? '0 visible matches'
      : 'No matches')
  return {
    revealHidden: target !== undefined,
    setExpandedDiff,
    expandedCount: !manual && expandedDiff ? count : undefined,
    open,
    options,
    hits,
    current: open ? current : undefined,
    cursor: cursor ?? (manual ? current : inherited?.cursor ?? current),
    input: field,
    navigate,
    close,
    update,
    message,
  }
}
