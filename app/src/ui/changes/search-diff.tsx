import * as React from 'react'
import { HiddenBidiCharsRegex } from '../../lib/diff-parser'
import {
  DiffType,
  DiffLineType,
  DiffLine,
  DiffHunkHeader,
  DiffHunk,
  ITextDiff,
} from '../../models/diff'
import {
  AppFileStatusKind,
  WorkingDirectoryFileChange,
} from '../../models/status'
import { Diff } from '../diff'
import {
  getHunkHeaderExpansionType,
  getTextDiffWithBottomDummyHunk,
} from '../diff/text-diff-expansion'
import { DiffSearchInput } from '../diff/diff-search-input'
import { DiffSearchContext, useDiffSearch } from '../diff/use-diff-search'
import { ChangesSearch } from './advanced-search'
import { ISearchInput } from './search-matches'
import { readVersions } from './search-service'

type Props = React.ComponentProps<typeof Diff>

// The ordinary working-tree diff has no rows for a pure rename or for
// text that exists only in the index. Seed the existing expander with a
// read-only context hunk so these lines never become selectable changes.
function contextDiff(lines: readonly string[], line: number): ITextDiff {
  const start = Math.max(1, line - 3)
  const context = lines.slice(start - 1, line + 3)
  const header = new DiffHunkHeader(
    start,
    context.length,
    start,
    context.length
  )
  const rows = [
    new DiffLine(
      header.toDiffLineRepresentation(),
      DiffLineType.Hunk,
      null,
      null,
      null
    ),
    ...context.map(
      (value, i) =>
        new DiffLine(
          ' ' + value,
          DiffLineType.Context,
          null,
          start + i,
          start + i
        )
    ),
  ]
  const text = rows.map(r => r.text).join('\n')
  return {
    kind: DiffType.Text,
    text,
    hunks: [
      new DiffHunk(
        header,
        rows,
        0,
        rows.length - 1,
        getHunkHeaderExpansionType(0, header, null)
      ),
    ],
    maxLineNumber: lines.length,
    hasHiddenBidiChars: HiddenBidiCharsRegex.test(text),
  }
}

function split(data?: Uint8Array | readonly string[]) {
  if (data === undefined) {
    return []
  }
  return data instanceof Uint8Array
    ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(data).split(/\r?\n/)
    : data
}

/** Keep popup ownership outside the virtualized rows and read-only previews. */
export function SearchDiff(props: Props) {
  const { diff, file, repository } = props
  if (diff.kind !== DiffType.Text && diff.kind !== DiffType.LargeText) {
    return <Diff {...props} />
  }
  return (
    <TextSearchDiff key={JSON.stringify([repository.id, file.id])} {...props} />
  )
}

function TextSearchDiff(props: Props) {
  const { file, diff, fileContents, repository, isLoadingDiff } = props
  const advanced = React.useContext(ChangesSearch)
  const matches =
    advanced &&
    advanced.committed !== file instanceof WorkingDirectoryFileChange
      ? advanced.hits.get(file.id)
      : undefined
  const hits = React.useMemo(
    () => matches?.filter(h => h.side !== 'path'),
    [matches]
  )
  const selected = advanced?.fileID === file.id
  const inherited = React.useMemo(
    () =>
      advanced && hits?.length
        ? {
            options: advanced.options,
            hits,
            current: selected ? advanced.current : undefined,
            cursor: selected ? advanced.cursor : undefined,
          }
        : undefined,
    [advanced?.options, hits, selected, advanced?.current, advanced?.cursor]
  )
  const source = inherited ? advanced?.source : undefined
  const [loaded, setLoaded] = React.useState<{
    readonly original: typeof fileContents
    readonly input: ISearchInput
  }>()
  const [error, setError] = React.useState(false)
  const cached = React.useMemo(
    () =>
      fileContents && !fileContents.truncated
        ? {
            paths: [],
            before: fileContents.oldContents,
            after: fileContents.newContents,
          }
        : undefined,
    [fileContents]
  )
  const full = loaded?.original === fileContents ? loaded?.input : undefined
  const input = full ?? cached
  const search = useDiffSearch(input, inherited, !isLoadingDiff)
  const setExpandedCount = advanced?.setExpandedCount
  const count = search.expandedCount
  React.useLayoutEffect(() => {
    if (setExpandedCount && matches && inherited && count !== undefined) {
      setExpandedCount({ matches, count })
      return () => setExpandedCount(undefined)
    }
    return undefined
  }, [setExpandedCount, matches, inherited, count])
  const needFull =
    fileContents?.truncated === true || hits?.some(hit => hit.side === 'index')
  const load = needFull && (search.open || !!inherited)
  React.useEffect(() => {
    if (!load || isLoadingDiff) {
      return
    }
    let cancelled = false
    setError(false)
    async function read() {
      const data = source
        ? await source.input(file, false)
        : { paths: [], ...(await readVersions(repository, file)) }
      if (!cancelled) {
        setLoaded({ original: fileContents, input: data })
      }
    }
    read().catch(e => {
      if (!cancelled) {
        log.warn('Unable to read full diff for search', e)
        setError(true)
      }
    })
    return () => {
      cancelled = true
    }
  }, [load, source, fileContents, isLoadingDiff, repository, file])
  const contents = React.useMemo(() => {
    if (!full) {
      return fileContents
    }
    const oldContents = split(full.before)
    const newContents = split(full.after)
    return {
      file,
      oldContents,
      newContents,
      canBeExpanded: newContents.length > 0,
    }
  }, [fileContents, file, full])
  const target = search.current
  const staged = target?.side === 'index'
  const preview =
    target &&
    (staged ||
      (diff.kind === DiffType.Text && diff.hunks.length === 0) ||
      diff.kind === DiffType.LargeText ||
      (file.status.kind === AppFileStatusKind.Renamed &&
        target.side === 'before'))
  const lines = React.useMemo(
    () =>
      !preview
        ? undefined
        : staged
        ? split(full?.index)
        : target?.side === 'before'
        ? contents?.oldContents
        : contents?.newContents,
    [preview, staged, full, contents, target?.side]
  )
  const expanded = React.useMemo(
    () =>
      fileContents?.truncated &&
      full &&
      contents?.canBeExpanded &&
      diff.kind === DiffType.Text
        ? getTextDiffWithBottomDummyHunk(
            diff,
            diff.hunks,
            contents.oldContents.length,
            contents.newContents.length
          )
        : null,
    [fileContents, full, contents, diff]
  )
  return (
    <DiffSearchContext.Provider value={search}>
      {search.open && (
        <DiffSearchInput
          search={error ? { ...search, message: 'Search unavailable' } : search}
        />
      )}
      {lines?.length && target ? (
        <>
          <div role="status">
            {staged
              ? 'Staged version'
              : target.side === 'before'
              ? 'Previous version'
              : 'Working copy'}{' '}
            (read only)
          </div>
          <Diff
            {...props}
            readOnly={true}
            onIncludeChanged={undefined}
            onDiscardChanges={undefined}
            diff={contextDiff(lines, target.line)}
            fileContents={{
              file,
              oldContents: lines,
              newContents: lines,
              canBeExpanded: true,
            }}
          />
        </>
      ) : (
        <Diff {...props} diff={expanded ?? diff} fileContents={contents} />
      )}
    </DiffSearchContext.Provider>
  )
}
