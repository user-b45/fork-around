import * as React from 'react'
import { createObservableRef } from '../../../lib/observable-ref'
import { Tooltip, TooltipDirection } from '../../../lib/tooltip'
import type { IStashListEntry } from '../../../../lib/custom/stashes/models/stash-types'

export const StashListItem = React.memo(function StashItem({
  entry,
  selected,
  preview,
  menu,
}: {
  readonly entry: IStashListEntry
  readonly selected: boolean
  readonly preview: (entry: IStashListEntry) => void
  readonly menu: (entry: IStashListEntry) => void
}) {
  const onClick = React.useCallback(() => {
    preview(entry)
  }, [entry, preview])
  const onContextMenu = React.useCallback(
    (event: React.MouseEvent) => {
      event.preventDefault()
      menu(entry)
    },
    [entry, menu]
  )
  const [target] = React.useState(() =>
    createObservableRef<HTMLButtonElement>()
  )
  const date =
    entry.createdAt === undefined ? undefined : new Date(entry.createdAt)
  const reference = entry.name.replace(/^refs\//, '')
  const index = /^stash@\{(\d+)\}$/.exec(reference)?.[1]
  const name = entry.description || 'Stashed changes'
  const details = [name, entry.branchName, reference, date?.toLocaleString()]
    .filter(Boolean)
    .join(' · ')
  return (
    <>
      <button
        ref={target}
        type="button"
        className="stash-item"
        aria-pressed={selected}
        onClick={onClick}
        onContextMenu={onContextMenu}
        aria-label={details}
      >
        {index && <span>#{index}</span>}
        <strong>{name}</strong>
        {entry.branchName && (
          <span className="stash-branch">{entry.branchName}</span>
        )}
        {date && (
          <span className="stash-time">
            {date.toLocaleDateString('en-GB', {
              day: '2-digit',
              month: '2-digit',
            })}
            {' - '}
            {date.toLocaleTimeString(undefined, {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </span>
        )}
      </button>
      <Tooltip target={target} direction={TooltipDirection.NORTH}>
        {details}
      </Tooltip>
    </>
  )
})
