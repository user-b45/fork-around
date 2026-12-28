import { IMatch } from '../changes/search-matches'
import { DiffRowType, SimplifiedDiffRow } from './diff-helpers'
import { ILineTokens } from '../../lib/highlighter/types'
import { DiffHunkHeader, ITextDiff } from '../../models/diff'
import { expandTextDiffHunk } from './text-diff-expansion'

export function lineAt(row: SimplifiedDiffRow, before: boolean) {
  switch (row.type) {
    case DiffRowType.Hunk:
      return undefined
    case DiffRowType.Added:
      return before ? undefined : row.data.lineNumber
    case DiffRowType.Deleted:
      return before ? row.data.lineNumber : undefined
    case DiffRowType.Modified:
      return before ? row.beforeData.lineNumber : row.afterData.lineNumber
    case DiffRowType.Context:
      return before ? row.beforeLineNumber : row.afterLineNumber
  }
}

// Ignore the dummy hunk used for the bottom expansion control.
export function expandedHeaders(diff: ITextDiff) {
  return diff.hunks.filter(h => h.lines.length > 1).map(h => h.header)
}

// Count expanded hunks, including rows outside the virtual list's viewport.
// Hits are ordered by line, so each side walks the hunks only once.
export function expandedPosition(
  headers: readonly DiffHunkHeader[],
  hits: readonly IMatch[],
  current?: IMatch
) {
  const cursor = { before: 0, after: 0, index: 0 }
  let count = 0
  let position = 0
  let first: IMatch | undefined
  for (const hit of hits) {
    const side = hit.side
    if (side === 'path' || (side === 'index') !== (current?.side === 'index')) {
      continue
    }
    while (cursor[side] < headers.length) {
      const header = headers[cursor[side]]
      const old = side === 'before'
      const start = old ? header.oldStartLine : header.newStartLine
      const size = old ? header.oldLineCount : header.newLineCount
      if (hit.line >= start + size) {
        cursor[side]++
        continue
      }
      if (hit.line >= start) {
        first ??= hit
        count++
        if (hit === current) {
          position = count
        }
      }
      break
    }
  }
  return { count, position, first }
}

export function indexMatches(matches: readonly IMatch[]) {
  const lines = new Map<string, IMatch[]>()
  for (const hit of matches) {
    if (hit.side === 'path') {
      continue
    }
    for (let line = hit.line; line <= hit.endLine; line++) {
      const key = hit.side + line
      const values = lines.get(key) ?? []
      values.push(hit)
      lines.set(key, values)
    }
  }
  return lines
}

export function lineHighlights(
  row: SimplifiedDiffRow,
  before: boolean,
  lines: ReturnType<typeof indexMatches>,
  current?: IMatch
) {
  const tokens: ILineTokens = {}
  const selected: ILineTokens = {}
  const context = row.type === DiffRowType.Context
  for (const old of context ? [true, false] : [before]) {
    const line = lineAt(row, old)
    if (line === undefined || row.type === DiffRowType.Hunk) {
      continue
    }
    const content =
      row.type === DiffRowType.Context
        ? row.content
        : row.type === DiffRowType.Modified
        ? (old ? row.beforeData : row.afterData).content
        : row.data.content
    const side = current?.side === 'index' ? 'index' : old ? 'before' : 'after'
    for (const hit of lines.get(side + line) ?? []) {
      const offset = line === hit.line ? hit.offset : 0
      const length =
        (line === hit.endLine ? hit.endOffset : content.length) - offset
      if (length > 0) {
        tokens[offset] = { length, token: 'search-result' }
        if (hit === current) {
          selected[offset] = { length, token: 'selected' }
        }
      }
    }
  }
  return [tokens, selected]
}

// Expand only the gap containing the target. A trailing dummy hunk
// represents the expander, so use the preceding real hunk for that gap.
export function revealMatch(
  diff: ITextDiff,
  hit: IMatch,
  contents: readonly string[]
) {
  const old = hit.side === 'before'
  let firstHidden = hit.line
  const last = Math.max(hit.line, hit.endLine - Number(hit.endOffset === 0))
  let previous
  for (const hunk of diff.hunks) {
    if (hunk.lines.length === 1) {
      continue
    }
    const { header } = hunk
    const start = old ? header.oldStartLine : header.newStartLine
    const end = start + (old ? header.oldLineCount : header.newLineCount)
    if (firstHidden < start) {
      return expandTextDiffHunk(
        diff,
        hunk,
        'up',
        contents,
        start - firstHidden + 3
      )
    }
    firstHidden = Math.max(firstHidden, end)
    if (firstHidden > last) {
      return undefined
    }
    previous = hunk
  }
  if (previous) {
    const { header } = previous
    const end = old
      ? header.oldStartLine + header.oldLineCount
      : header.newStartLine + header.newLineCount
    return expandTextDiffHunk(diff, previous, 'down', contents, last - end + 4)
  }
  return undefined
}
