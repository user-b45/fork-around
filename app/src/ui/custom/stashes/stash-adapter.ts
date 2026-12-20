import type { Repository } from '../../../models/repository'
import type { Dispatcher } from '../../dispatcher'
import { StashedChangesLoadStates } from '../../../models/stash-entry'
import {
  AppFileStatusKind,
  WorkingDirectoryFileChange,
} from '../../../models/status'
import { IMenuItem, showContextualMenu } from '../../../lib/menu-item'
import { writeClipboardText } from '../../main-process-proxy'
import { getStashedFiles, resolveStash } from './services/stash-service'
import type { IStashListEntry, IStashOptions } from './models/stash-types'

/** Bind Desktop actions to the originating repository, including delayed menu clicks. */
export function stashAdapter(repository: Repository, dispatcher: Dispatcher) {
  return {
    refresh: () =>
      dispatcher
        .refreshStashes(repository)
        .catch(error => dispatcher.postError(error)),
    close: () => dispatcher.selectWorkingDirectoryFiles(repository),
    create: (options: IStashOptions) =>
      dispatcher.createStashForCurrentBranch(repository, options),
    error: (error: Error) => dispatcher.postError(error),
    async preview(entry: IStashListEntry, current: () => boolean) {
      const files = await getStashedFiles(
        repository,
        entry.stashSha,
        entry.parents[2]
      )
      if (current()) {
        await dispatcher.selectStashedFile(repository, undefined, {
          ...entry,
          files: { kind: StashedChangesLoadStates.Loaded, files },
        })
      }
    },
    menu(
      entry: IStashListEntry,
      disabled: boolean,
      run: (action: () => Promise<unknown>) => Promise<void>
    ) {
      showContextualMenu([
        {
          label: 'Apply',
          enabled: !disabled,
          action: () => run(() => dispatcher.applyStash(repository, entry)),
        },
        {
          label: 'Pop',
          enabled: !disabled,
          action: () => run(() => dispatcher.popStash(repository, entry)),
        },
        {
          label: 'Drop…',
          enabled: !disabled,
          action: () => dispatcher.dropStash(repository, entry),
        },
        {
          label: 'Copy Stash Reference',
          action: () =>
            run(async () => {
              const current = await resolveStash(repository, entry.stashSha)
              if (!current) {
                throw new Error('This stash no longer exists.')
              }
              await writeClipboardText(current.name.replace(/^refs\//, ''))
            }),
        },
      ])
    },
  }
}

export function stashPaths(files: ReadonlyArray<WorkingDirectoryFileChange>) {
  return files.flatMap(file =>
    file.status.kind === AppFileStatusKind.Renamed
      ? [file.status.oldPath, file.path]
      : [file.path]
  )
}

/** The file menu targets highlighted rows independently of commit checkboxes. */
export function stashFilesMenuItem(
  repository: Repository,
  dispatcher: Dispatcher,
  files: ReadonlyArray<WorkingDirectoryFileChange>,
  enabled: boolean
): IMenuItem {
  const count = files.length
  return {
    label:
      count === 1
        ? __DARWIN__
          ? 'Stash File'
          : 'Stash file'
        : __DARWIN__
        ? `Stash ${count} Selected Files`
        : `Stash ${count} selected files`,
    enabled: enabled && count > 0,
    action: () => {
      const adapter = stashAdapter(repository, dispatcher)
      adapter
        .create({
          message:
            count === 1
              ? files[0].path
              : `${count} files including ${files[0].path}`,
          includeUntracked: files.some(file => file.isUntracked()),
          paths: stashPaths(files),
        })
        .catch(adapter.error)
    },
  }
}
