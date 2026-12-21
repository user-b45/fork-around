import type { Repository } from '../../../models/repository'
import { showContextualMenu } from '../../../lib/menu-item'
import { acquireTabOperation } from '../operation-lock'
import { FetchType } from '../../../models/fetch'
import { showItemInFolder, writeClipboardText } from '../../main-process-proxy'
import { repositorySelection } from '../selection/selection-store'
import type { TabDispatcher } from '../tab-sync'

export function showRepositoryTabMenu(
  repository: Repository,
  repositories: ReadonlyArray<Repository>,
  dispatcher: TabDispatcher | null,
  close: (path: string) => void,
  closeMany: (paths: ReadonlyArray<string>) => void,
  changeBranch: () => void
) {
  const ids = repositories.map(repo => repo.id)
  const index = ids.indexOf(repository.id)
  const selected = repositorySelection.snapshot().includes(repository.id)
  const enabled = !repository.missing && dispatcher !== null
  const perform = async (action: () => Promise<void>) => {
    const release = acquireTabOperation(repository.path)
    if (!release) {
      return
    }
    try {
      await action()
    } finally {
      release()
    }
  }
  showContextualMenu([
    {
      label: selected ? 'Deselect Repository' : 'Select Repository',
      action: () => repositorySelection.toggle(repository.id),
    },
    {
      label: 'Select Only This Repository',
      action: () => repositorySelection.selectOnly(repository.id),
    },
    {
      label: 'Select All Open Repositories',
      action: () => repositorySelection.selectAll(ids),
    },
    { label: 'Deselect All', action: () => repositorySelection.clear() },
    {
      label: 'Invert Selection',
      action: () => repositorySelection.invert(ids),
    },
    { type: 'separator' },
    {
      label: 'Fetch Repository',
      enabled,
      action: () => {
        if (dispatcher) {
          void perform(() =>
            dispatcher.fetch(repository, FetchType.UserInitiatedTask)
          )
        }
      },
    },
    {
      label: 'Pull Repository',
      enabled,
      action: () => {
        if (dispatcher) {
          void perform(() => dispatcher.pull(repository))
        }
      },
    },
    { label: 'Change Branch', enabled, action: changeBranch },
    {
      label: 'Open in File Explorer',
      enabled,
      action: () => {
        void showItemInFolder(repository.path)
      },
    },
    {
      label: 'Open in External Editor',
      enabled,
      action: () => {
        void dispatcher?.openInExternalEditor?.(repository.path)
      },
    },
    {
      label: 'Open in Terminal',
      enabled,
      action: () => {
        void dispatcher?.openShell?.(repository.path)
      },
    },
    {
      label: 'Copy Repository Path',
      action: () => {
        void writeClipboardText(repository.path)
      },
    },
    { type: 'separator' },
    {
      label: 'Close Tab',
      enabled: repositories.length > 1,
      action: () => close(repository.path),
    },
    {
      label: 'Close Other Tabs',
      enabled: repositories.length > 1,
      action: () =>
        closeMany(
          repositories
            .filter(repo => repo.id !== repository.id)
            .map(repo => repo.path)
        ),
    },
    {
      label: 'Close Tabs to the Right',
      enabled: index < ids.length - 1,
      action: () =>
        closeMany(repositories.slice(index + 1).map(repo => repo.path)),
    },
  ])
}
