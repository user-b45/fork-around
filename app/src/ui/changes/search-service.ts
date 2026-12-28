import { lstat, readFile, readlink } from 'fs/promises'
import { join } from 'path'
import { git } from '../../lib/git/core'
import { getBlobContents } from '../../lib/git/show'
import {
  getCommitDiff,
  getCommitRangeDiff,
  getWorkingDirectoryDiff,
} from '../../lib/git/diff'
import { DiffType } from '../../models/diff'
import { expandedHeaders, expandedPosition } from '../diff/changes-search'
import { getOldPathOrDefault } from '../../lib/get-old-path'
import { encodePathAsUrl } from '../../lib/path'
import { Repository } from '../../models/repository'
import {
  CommittedFileChange,
  WorkingDirectoryFileChange,
  WorkingDirectoryStatus,
} from '../../models/status'
import type { IChangesetData } from '../../lib/git/log'
import { IMatch, ISearchInput, ISearchOptions } from './search-matches'

export type SearchFiles = WorkingDirectoryStatus | IChangesetData
type SearchFile = WorkingDirectoryFileChange | CommittedFileChange

async function readWorkingFile(path: string) {
  const stat = await lstat(path)
  if (stat.isSymbolicLink()) {
    return Buffer.from(await readlink(path))
  }
  return stat.isFile() ? readFile(path) : undefined
}

/** Read complete versions only when the viewer's cached prefix isn't sufficient. */
export async function readVersions(
  repo: Repository,
  file: WorkingDirectoryFileChange | CommittedFileChange,
  staged = false
) {
  const committed = file instanceof CommittedFileChange
  const [before, after, index] = await Promise.all([
    file.isNew() || file.isUntracked()
      ? undefined
      : getBlobContents(
          repo,
          committed ? file.parentCommitish : 'HEAD',
          getOldPathOrDefault(file)
        ),
    file.isDeleted()
      ? undefined
      : committed
      ? getBlobContents(repo, file.commitish, file.path)
      : readWorkingFile(join(repo.path, file.path)),
    staged ? getBlobContents(repo, '', file.path) : undefined,
  ])

  return { before, after, index }
}

// Only mixed changes can have a third, distinct version in the index.
async function mixedPaths(repo: Repository) {
  async function paths(cached: boolean) {
    const { stdout } = await git(
      [
        '--no-optional-locks',
        'diff',
        ...(cached ? ['--cached'] : []),
        '--no-ext-diff',
        '--name-only',
        '-z',
        '--',
      ],
      repo.path,
      'changesSearch'
    )
    return stdout.split('\0')
  }
  const [cached, dirty] = await Promise.all([paths(true), paths(false)])
  const staged = new Set(cached)
  return new Set(dirty.filter(p => staged.has(p)))
}

function matchBatch(
  worker: Worker,
  inputs: readonly ISearchInput[],
  options: ISearchOptions,
  signal: AbortSignal
) {
  return new Promise<IMatch[][]>((resolve, reject) => {
    const abort = () => {
      finish()
      resolve([])
    }
    signal.addEventListener('abort', abort, { once: true })
    const timer = window.setTimeout(() => {
      finish()
      reject(new Error('Search timed out'))
    }, 5000)
    function finish() {
      window.clearTimeout(timer)
      signal.removeEventListener('abort', abort)
    }
    worker.onmessage = e => {
      finish()
      resolve(e.data)
    }
    worker.onerror = () => {
      finish()
      reject(new Error('Search unavailable'))
    }
    worker.postMessage({ inputs, options })
  })
}
function createWorker() {
  return new Worker(encodePathAsUrl(__dirname, 'changes-search.js'))
}

export async function matchFile(
  input: ISearchInput,
  options: ISearchOptions,
  signal: AbortSignal
) {
  if (signal.aborted) {
    return []
  }
  const worker = createWorker()
  try {
    const [hits] = await matchBatch(worker, [input], options, signal)
    return hits ?? []
  } finally {
    worker.terminate()
  }
}

export function createSearchSource(
  repo: Repository,
  status: SearchFiles,
  hideWhitespace = false
) {
  // Cache only the initial ranges, never the rendered diffs or their contents.
  const ranges = new Map<string, ReturnType<typeof initialHeaders>>()
  async function initialHeaders(file: SearchFile) {
    const diff =
      file instanceof WorkingDirectoryFileChange
        ? await getWorkingDirectoryDiff(repo, file, hideWhitespace)
        : file.parentCommitish === file.commitish + '^'
        ? await getCommitDiff(repo, file, file.commitish, hideWhitespace)
        : await getCommitRangeDiff(
            repo,
            file,
            [file.parentCommitish.replace(/\^$/, ''), file.commitish],
            hideWhitespace
          )
    return diff.kind === DiffType.Text ? expandedHeaders(diff) : []
  }

  async function initialCount(file: SearchFile, matches: readonly IMatch[]) {
    const content = matches.filter(hit => hit.side !== 'path')
    if (!content.length) {
      return matches.length
    }
    if (file.isNew() || file.isUntracked() || file.isDeleted()) {
      return content.length
    }
    const pending = ranges.get(file.id) ?? initialHeaders(file)
    ranges.set(file.id, pending)
    try {
      return expandedPosition(await pending, content).count
    } catch {
      ranges.delete(file.id)
      return undefined
    }
  }
  const cache = new Map<string, Promise<ISearchInput>>()
  let mixed: Promise<Set<string>> | undefined
  let bytes = 0
  async function load(file: SearchFile, paths: string[]) {
    if (file.status.submoduleStatus !== undefined) {
      return { paths }
    }
    const staged =
      file instanceof CommittedFileChange || file.isUntracked()
        ? false
        : (await (mixed ??= mixedPaths(repo))).has(file.path)
    const { before, after, index } = await readVersions(repo, file, staged)
    const size =
      (before?.length ?? 0) + (after?.length ?? 0) + (index?.length ?? 0)
    if (bytes + size > 32 * 1024 * 1024) {
      cache.delete(file.id)
    } else {
      bytes += size
    }
    return { paths, before, after, index }
  }
  function input(file: SearchFile, pathOnly: boolean) {
    const paths = Array.from(new Set([file.path, getOldPathOrDefault(file)]))
    if (pathOnly) {
      return Promise.resolve({ paths })
    }
    const pending = cache.get(file.id) ?? load(file, paths)
    cache.set(file.id, pending)
    return pending
  }

  async function run(options: ISearchOptions, signal: AbortSignal) {
    const worker = createWorker()
    const hits = new Map<string, IMatch[]>()
    const counts = new Map<string, number>()
    let skipped = 0
    const files = status.files
    try {
      for (let i = 0; i < files.length && !signal.aborted; i += 4) {
        const batch = files.slice(i, i + 4)
        const inputs = await Promise.all(
          batch.map(async file => {
            try {
              return await input(file, options.mode === 'path')
            } catch {
              skipped++
              cache.delete(file.id)
              return input(file, true)
            }
          })
        )
        if (signal.aborted) {
          break
        }
        const results = await matchBatch(worker, inputs, options, signal)
        if (signal.aborted) {
          break
        }
        await Promise.all(
          results.map(async (matches, j) => {
            if (matches.length) {
              const file = batch[j]
              hits.set(file.id, matches)
              const count = await initialCount(file, matches)
              if (count !== undefined) {
                counts.set(file.id, count)
              }
            }
          })
        )
      }
      return { hits, counts, skipped }
    } finally {
      worker.terminate()
    }
  }
  return { run, input }
}
