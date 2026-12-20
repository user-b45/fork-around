import * as React from 'react'
import type { Repository } from '../../../models/repository'
import type { Dispatcher } from '../../dispatcher'
import { WorkingDirectoryStatus } from '../../../models/status'
import { DiffSelectionType } from '../../../models/diff'
import type { IStashListEntry } from './models/stash-types'
import { stashAdapter, stashPaths } from './stash-adapter'

export interface IStashPanelProps {
  readonly repository: Repository
  readonly dispatcher: Dispatcher
  readonly entries: ReadonlyArray<IStashListEntry>
  readonly selectedSha?: string
  readonly showing: boolean
  readonly workingDirectory: WorkingDirectoryStatus
  readonly disabled: boolean
}

export function useStashController({
  repository,
  dispatcher,
  showing,
  workingDirectory,
  disabled,
}: IStashPanelProps) {
  const adapter = React.useMemo(
    () => stashAdapter(repository, dispatcher),
    [repository, dispatcher]
  )
  const [expanded, setExpanded] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [message, setMessage] = React.useState('')
  const [selectedOnly, setSelectedOnly] = React.useState(true)
  const [untracked, setUntracked] = React.useState(true)
  const request = React.useRef(0)

  // Invalidate pending file loads on collapse, tab change or a newer selection.
  React.useEffect(
    () => () => {
      request.current++
    },
    [adapter]
  )
  const toggle = React.useCallback(() => {
    request.current++
    if (expanded && showing) {
      adapter.close()
    }
    if (!expanded) {
      adapter.refresh()
    }
    setExpanded(!expanded)
  }, [adapter, expanded, showing])
  const preview = React.useCallback(
    (entry: IStashListEntry) => {
      const id = ++request.current
      adapter.preview(entry, () => request.current === id).catch(adapter.error)
    },
    [adapter]
  )
  const run = React.useCallback(
    async (operation: () => Promise<unknown>) => {
      request.current++
      setBusy(true)
      try {
        await operation()
      } catch (error) {
        adapter.error(error)
      } finally {
        setBusy(false)
      }
    },
    [adapter]
  )
  const menu = React.useCallback(
    (entry: IStashListEntry) => adapter.menu(entry, disabled || busy, run),
    [adapter, disabled, busy, run]
  )
  const eligible = React.useMemo(
    () =>
      expanded
        ? workingDirectory.files.filter(
            file =>
              (untracked || !file.isUntracked()) &&
              (!selectedOnly ||
                file.selection.getSelectionType() === DiffSelectionType.All)
          )
        : [],
    [expanded, workingDirectory, untracked, selectedOnly]
  )
  const create = () =>
    run(async () => {
      const paths = selectedOnly ? stashPaths(eligible) : undefined
      if (
        await adapter.create({ message, includeUntracked: untracked, paths })
      ) {
        setMessage('')
      }
    })
  const toggleSelected = () => setSelectedOnly(!selectedOnly)
  const toggleUntracked = () => setUntracked(!untracked)
  return {
    expanded,
    toggle,
    preview,
    menu,
    create,
    toggleSelected,
    toggleUntracked,
    selectedOnly,
    untracked,
    busy,
    message,
    setMessage,
    eligible,
  }
}
