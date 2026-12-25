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

/**
 * Resolve context-menu targets without falling back to the active or all tabs.
 * A selected clicked tab acts on the selection; otherwise only that tab does.
 */
export function contextMenuTargets(
  clicked: Repository,
  open: ReadonlyArray<Repository>,
  selected: ReadonlyArray<RepositoryId>
): ReadonlyArray<Repository> {
  const targets = selected.includes(clicked.id)
    ? open.filter(repository => selected.includes(repository.id))
    : []
  return Object.freeze(targets.length > 0 ? targets : [clicked])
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
