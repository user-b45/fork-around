import type { Repository } from '../../../models/repository'
import type { OperationScope, RepositoryId } from './selection-types'

/** Resolve a stable immutable operation snapshot in visual tab order. */
export function scopeRepositories(
  scope: OperationScope,
  open: ReadonlyArray<Repository>,
  activeId: RepositoryId | undefined,
  selected: ReadonlyArray<RepositoryId>
): ReadonlyArray<Repository> {
  return Object.freeze(
    open.filter(
      repository =>
        scope === 'all' ||
        (scope === 'current'
          ? repository.id === activeId
          : selected.includes(repository.id))
    )
  )
}

/** Move an existing tab without altering its identity or selection. */
export function reorderTabs(
  paths: ReadonlyArray<string>,
  dragged: string,
  target: string,
  after: boolean
): ReadonlyArray<string> {
  if (
    dragged === target ||
    !paths.includes(dragged) ||
    !paths.includes(target)
  ) {
    return paths
  }
  const next = paths.filter(path => path !== dragged)
  next.splice(next.indexOf(target) + (after ? 1 : 0), 0, dragged)
  return next
}
