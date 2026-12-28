import { diffLines } from 'diff'
import escapeRegExp from 'lodash/escapeRegExp'

export interface ISearchOptions {
  readonly query: string
  readonly mode: 'path' | 'content' | 'both'
  readonly matchCase: boolean
  readonly word: boolean
  readonly regex: boolean
}

export interface ISearchInput {
  readonly paths: readonly string[]
  readonly before?: Uint8Array | readonly string[]
  readonly after?: Uint8Array | readonly string[]
  readonly index?: Uint8Array
}

export interface IMatch {
  readonly side: 'before' | 'after' | 'path' | 'index'
  readonly line: number
  readonly endLine: number
  readonly offset: number
  readonly endOffset: number
}

export function expression(options: ISearchOptions) {
  const pattern = options.regex ? options.query : escapeRegExp(options.query)
  const flags = options.matchCase ? 'gmu' : 'gimu'
  // Validate before wrapping so an unclosed character class cannot consume
  // the closing bracket from the whole-word assertion.
  const base = new RegExp(pattern, flags)
  return options.word
    ? new RegExp(
        String.raw`(?<![\p{L}\p{N}_])(?:${base.source})(?![\p{L}\p{N}_])`,
        flags
      )
    : base
}

// Advance through the text once, even when almost every character matches.
function find(text: string, re: RegExp, side: IMatch['side']) {
  const matches: IMatch[] = []
  let line = 1
  let start = 0
  let next = text.indexOf('\n')
  function advance(position: number) {
    while (next >= 0 && next < position) {
      line++
      start = next + 1
      next = text.indexOf('\n', start)
    }
  }
  for (const match of text.matchAll(re)) {
    if (!match[0].length) {
      continue
    }
    advance(match.index)
    const first = line
    const offset = match.index - start
    const end = match.index + match[0].length
    advance(end)
    matches.push({
      side,
      line: first,
      offset,
      endLine: line,
      endOffset: end - start,
    })
  }
  return matches
}

function decode(data?: Uint8Array | readonly string[]) {
  if (data && !(data instanceof Uint8Array)) {
    const text = data.join('\n')
    return text.slice(0, 8000).includes('\0') ? undefined : text
  }
  if (!data || data.subarray(0, 8000).includes(0)) {
    return undefined
  }
  return new TextDecoder('utf-8', { ignoreBOM: true })
    .decode(data)
    .replace(/\r\n/g, '\n')
}

// Only suppress an occurrence when its entire span maps to a shared block
// and the expression matched there too (lookarounds can change across edits).
function sharedMatches(
  oldText: string,
  newText: string,
  oldHits: IMatch[],
  newHits: IMatch[]
) {
  const shared = new Set<IMatch>()
  if (!oldHits.length || !newHits.length) {
    return shared
  }
  const keys = new Set(
    newHits.map(h => [h.line, h.offset, h.endLine, h.endOffset].join())
  )
  let before = 1
  let after = 1
  let cursor = 0
  for (const part of diffLines(oldText, newText, {
    ignoreNewlineAtEof: true,
  })) {
    if (!part.added && !part.removed) {
      const delta = after - before
      while (
        cursor < oldHits.length &&
        oldHits[cursor].line < before + part.count
      ) {
        const h = oldHits[cursor++]
        if (
          h.line >= before &&
          h.endLine - Number(h.endOffset === 0) < before + part.count &&
          keys.has(
            [h.line + delta, h.offset, h.endLine + delta, h.endOffset].join()
          )
        ) {
          shared.add(h)
        }
      }
    }
    if (!part.added) {
      before += part.count
    }
    if (!part.removed) {
      after += part.count
    }
  }
  return shared
}

export function searchFile(input: ISearchInput, options: ISearchOptions) {
  const re = expression(options)
  const paths =
    options.mode === 'content'
      ? []
      : input.paths.flatMap(p => find(p, re, 'path'))
  if (options.mode === 'path') {
    return paths
  }
  const before = decode(input.before) ?? ''
  const after = decode(input.after) ?? ''
  const oldHits = find(before, re, 'before')
  const newHits = find(after, re, 'after')
  const shared = sharedMatches(before, after, oldHits, newHits)
  const hits = oldHits.filter(h => !shared.has(h)).concat(newHits)
  const index = decode(input.index)
  if (index !== undefined && index !== before && index !== after) {
    const staged = find(index, re, 'index')
    const inBefore = sharedMatches(index, before, staged, oldHits)
    const inAfter = sharedMatches(index, after, staged, newHits)
    for (const h of staged) {
      if (!inBefore.has(h) && !inAfter.has(h)) {
        hits.push(h)
      }
    }
  }
  return paths.concat(
    hits.sort((a, b) => a.line - b.line || a.offset - b.offset)
  )
}
