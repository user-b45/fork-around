import { Commit } from '../../models/commit'
import { Repository } from '../../models/repository'
import { getCommits } from './log'

export function matchesHistory(commit: Commit, query: string) {
  return (
    commit.sha.startsWith(query) ||
    [commit.summary, commit.body, commit.author.name, commit.author.email].some(
      field => field.toLowerCase().includes(query)
    )
  )
}

/** Page by scanned commits so sparse matches never skip intervening history. */
export async function readHistoryPage(
  repository: Repository,
  revision: string,
  query: string,
  offset: number,
  stale: () => boolean
) {
  const matches: Commit[] = []
  const needle = query.trim().toLowerCase()
  const size = needle ? 500 : 100
  while (!stale()) {
    const batch = await getCommits(
      repository,
      revision,
      size,
      offset,
      [],
      false
    )
    if (stale()) {break}
    for (const commit of batch) {
      offset++
      if (!needle || matchesHistory(commit, needle)) {matches.push(commit)}
      if (matches.length === 100) {return { matches, offset, more: true }}
    }
    if (batch.length < size) {break}
  }
  return { matches, offset, more: false }
}
