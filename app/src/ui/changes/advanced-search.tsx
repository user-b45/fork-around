import * as React from 'react'
import memoize from 'memoize-one'
import { Repository } from '../../models/repository'
import { WorkingDirectoryStatus } from '../../models/status'
import {
  ISearchControls,
  SearchPanel,
  useSearchButton,
} from './search-controls'
import { Octicon } from '../octicons'
import * as icons from '../octicons/octicons.generated'
import { expression, IMatch, ISearchOptions } from './search-matches'
import { createSearchSource, SearchFiles } from './search-service'

const saved = new Map<number, ISearchOptions>()
export const defaults: ISearchOptions = {
  query: '',
  mode: 'both',
  word: false,
  matchCase: false,
  regex: false,
}

interface IResults {
  readonly counts?: ReadonlyMap<string, number>
  readonly hits: ReadonlyMap<string, readonly IMatch[]>
  readonly message?: string
}
interface IExpandedCount {
  readonly matches: readonly IMatch[]
  readonly count: number
}

interface ISearch extends IResults, ISearchControls {
  readonly setExpandedCount: (value?: IExpandedCount) => void
  readonly matchCount: (id: string) => number | undefined
  readonly includesFile: (id: string) => boolean
  readonly committed: boolean
  readonly exit: () => void
  readonly cursor?: { readonly index: number }
  readonly current?: IMatch
  readonly fileID?: string
  readonly source: ReturnType<typeof createSearchSource>
}
export const ChangesSearch = React.createContext<ISearch | undefined>(undefined)
const empty = { hits: new Map<string, IMatch[]>() }

interface IProps {
  readonly hideWhitespace?: boolean
  readonly repository: Repository
  readonly status: SearchFiles
  readonly enabled: boolean
  readonly blocked: boolean
  readonly select: (index: number) => void
  readonly children: React.ReactNode
}

export function SearchProvider({
  hideWhitespace,
  repository,
  status,
  enabled,
  blocked,
  select,
  children,
}: IProps) {
  const id = repository.id
  const committed = !(status instanceof WorkingDirectoryStatus)
  const [options, setOptions] = React.useState(() =>
    committed ? undefined : saved.get(id)
  )
  const [results, setResults] = React.useState<IResults>(empty)
  const [expanded, setExpandedCount] = React.useState<IExpandedCount>()
  const matchCount = React.useCallback(
    (id: string) => {
      const matches = results.hits.get(id)
      return expanded && expanded.matches === matches
        ? expanded.count
        : results.counts?.get(id)
    },
    [results.hits, results.counts, expanded]
  )
  const [cursor, setPosition] = React.useState<{ index: number }>()
  const position = cursor?.index
  const input = React.useRef<HTMLTextAreaElement | null>(null)
  // Loading a diff replaces the selection and its file wrapper. Only a
  // status refresh supplies fresh status objects, even for same-path edits.
  const sourceFor = React.useMemo(
    () =>
      memoize(
        (directory: SearchFiles) =>
          createSearchSource(repository, directory, hideWhitespace),
        (left: SearchFiles, right: SearchFiles) =>
          left === right ||
          (left.files.length === right.files.length &&
            left.files.every(
              (file, i) =>
                file.id === right.files[i].id &&
                file.status === right.files[i].status
            ))
      ),
    [repository.path, hideWhitespace]
  )
  const source = sourceFor(status)
  const active = enabled ? options : undefined
  const update = (value: ISearchOptions) => {
    if (!committed) {
      saved.set(id, value)
    }
    setOptions(value)
    setPosition(undefined)
    setResults(empty)
  }
  function exit() {
    if (!committed) {
      saved.delete(id)
    }
    setOptions(undefined)
  }
  React.useEffect(() => {
    if (!enabled || blocked) {
      return
    }
    function activate(event: Event) {
      event.preventDefault()
      if (!options) {
        update(defaults)
      }
      window.requestAnimationFrame(() => input.current?.focus())
    }
    function onShortcut(event: KeyboardEvent) {
      if (
        event.ctrlKey &&
        event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 'f'
      ) {
        activate(event)
        return
      }
      if (
        options &&
        event.key === 'Escape' &&
        !event.isComposing &&
        (event.target === input.current ||
          !document.querySelector('.diff-search'))
      ) {
        event.preventDefault()
        event.stopPropagation()
        exit()
      }
    }
    window.addEventListener('search-changes', activate)
    window.addEventListener('keydown', onShortcut, true)
    return () => {
      window.removeEventListener('search-changes', activate)
      window.removeEventListener('keydown', onShortcut, true)
    }
  }, [enabled, blocked, options, id])

  React.useEffect(() => {
    setPosition(undefined)
    if (!active?.query) {
      setResults(empty)
      return
    }
    const request = new AbortController()
    setResults({ ...empty, message: 'Searching…' })
    const timer = window.setTimeout(async () => {
      try {
        expression(active)
      } catch {
        setResults({ ...empty, message: 'Invalid regular expression' })
        return
      }
      try {
        const { hits, counts, skipped } = await source.run(
          active,
          request.signal
        )
        if (!request.signal.aborted) {
          setResults({
            hits,
            counts,
            message: skipped ? skipped + ' files unavailable' : undefined,
          })
        }
      } catch (error) {
        if (!request.signal.aborted) {
          setResults({
            ...empty,
            message: error instanceof Error ? error.message : 'Search failed',
          })
        }
      }
    }, 220)
    return () => {
      window.clearTimeout(timer)
      request.abort()
    }
  }, [active, source])

  const includesFile = React.useCallback(
    (id: string) => (matchCount(id) ?? 0) > 0,
    [matchCount]
  )
  const entries = React.useMemo(
    () => Array.from(results.hits).filter(([id]) => includesFile(id)),
    [results.hits, includesFile]
  )
  // Navigation can reveal collapsed hits. The displayed total follows the badges.
  const navigable = entries.reduce((n, [, matches]) => n + matches.length, 0)
  const total = entries.reduce((n, [id]) => n + (matchCount(id) ?? 0), 0)
  function locate(index: number) {
    for (const [fileID, hits] of entries) {
      if (index < hits.length) {
        return { fileID, current: hits[index] }
      }
      index -= hits.length
    }
    return undefined
  }
  function navigate(reverse: boolean) {
    if (!navigable) {
      return
    }
    const from = position ?? (reverse ? 0 : -1)
    const next = (from + (reverse ? -1 : 1) + navigable) % navigable
    const hit = locate(next)
    if (hit) {
      const index = status.files.findIndex(file => file.id === hit.fileID)
      if (index >= 0) {
        setPosition({ index: next })
        select(index)
      }
    }
  }
  const message = active?.query
    ? [
        results.message,
        navigable
          ? total === 1
            ? '1 match'
            : total + ' matches'
          : results.message
          ? undefined
          : 'No matches',
      ]
        .filter(Boolean)
        .join(' · ')
    : 'Ctrl+Enter for a new line · Esc to exit'
  const value = active
    ? {
        ...results,
        matchCount,
        includesFile,
        setExpandedCount,
        committed,
        cursor,
        ...(position === undefined ? undefined : locate(position)),
        message,
        options: active,
        input,
        update,
        navigate,
        source,
        exit,
      }
    : undefined
  return (
    <ChangesSearch.Provider value={value}>{children}</ChangesSearch.Provider>
  )
}

export function SearchFilter({ search }: { readonly search: ISearch }) {
  const { options } = search
  const button = useSearchButton(search)
  return (
    <SearchPanel
      search={search}
      label={search.committed ? 'Search commit files' : 'Search changes'}
      close={search.exit}
      message={search.message}
    >
      <div className="search-button-group" role="group" aria-label="Search in">
        {button(
          'Filename and path',
          <Octicon symbol={icons.file} />,
          options.mode === 'path',
          { mode: 'path' }
        )}
        {button(
          'File content',
          <Octicon symbol={icons.code} />,
          options.mode === 'content',
          { mode: 'content' }
        )}
        {button(
          'Path and content',
          <Octicon symbol={icons.fileCode} />,
          options.mode === 'both',
          { mode: 'both' }
        )}
      </div>
    </SearchPanel>
  )
}
