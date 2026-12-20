import * as React from 'react'
import { useStashController, IStashPanelProps } from '../stash-controller'
import { StashListItem } from './stash-list-item'
import { Octicon, OcticonSymbolVariant } from '../../../octicons'
import * as octicons from '../../../octicons/octicons.generated'
import { Button } from '../../../lib/button'
import { Checkbox, CheckboxValue } from '../../../lib/checkbox'
import { TextBox } from '../../../lib/text-box'

const StashIcon: OcticonSymbolVariant = {
  w: 16,
  h: 16,
  p: [
    'M10.5 1.286h-9a.214.214 0 0 0-.214.214v9a.214.214 0 0 0 .214.214h9a.214.214 0 0 0 ' +
      '.214-.214v-9a.214.214 0 0 0-.214-.214zM1.5 0h9A1.5 1.5 0 0 1 12 1.5v9a1.5 1.5 0 0 1-1.5 ' +
      '1.5h-9A1.5 1.5 0 0 1 0 10.5v-9A1.5 1.5 0 0 1 1.5 0zm5.712 7.212a1.714 1.714 0 1 ' +
      '1-2.424-2.424 1.714 1.714 0 0 1 2.424 2.424zM2.015 12.71c.102.729.728 1.29 1.485 ' +
      '1.29h9a1.5 1.5 0 0 0 1.5-1.5v-9a1.5 1.5 0 0 0-1.29-1.485v1.442a.216.216 0 0 1 ' +
      '.004.043v9a.214.214 0 0 1-.214.214h-9a.216.216 0 0 1-.043-.004H2.015zm2 2c.102.729.728 ' +
      '1.29 1.485 1.29h9a1.5 1.5 0 0 0 1.5-1.5v-9a1.5 1.5 0 0 0-1.29-1.485v1.442a.216.216 0 0 1 ' +
      '.004.043v9a.214.214 0 0 1-.214.214h-9a.216.216 0 0 1-.043-.004H4.015z',
  ],
}

export const StashPanel = React.memo(function StashPanel(
  props: IStashPanelProps
) {
  const { showing, entries, disabled, workingDirectory, selectedSha } = props
  const {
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
  } = useStashController(props)
  return (
    <>
      <button
        type="button"
        className={'stashed-changes-button' + (showing ? ' selected' : '')}
        onClick={toggle}
        aria-expanded={expanded}
      >
        <Octicon className="stack-icon" symbol={StashIcon} />
        <span className="text">Stashed Changes ({entries.length})</span>
        <Octicon
          symbol={expanded ? octicons.chevronDown : octicons.chevronRight}
        />
      </button>
      {expanded && (
        <div className="repository-stashes">
          {workingDirectory.files.length > 0 && (
            <div className="stash-create">
              <TextBox
                placeholder="Stash name (optional)"
                value={message}
                onValueChanged={setMessage}
              />
              <Checkbox
                label="Only fully checked files"
                value={selectedOnly ? CheckboxValue.On : CheckboxValue.Off}
                onChange={toggleSelected}
              />
              <Checkbox
                label="Include untracked files"
                value={untracked ? CheckboxValue.On : CheckboxValue.Off}
                onChange={toggleUntracked}
              />
              <Button
                type="button"
                disabled={busy || disabled || !eligible.length}
                onClick={create}
              >
                Stash {eligible.length}{' '}
                {eligible.length === 1 ? 'file' : 'files'}
              </Button>
            </div>
          )}
          {entries.length === 0 && (
            <div className="empty-stashes">No stashed changes</div>
          )}
          {entries.map(entry => (
            <StashListItem
              key={entry.stashSha + entry.name}
              entry={entry}
              selected={entry.stashSha === selectedSha}
              preview={preview}
              menu={menu}
            />
          ))}
        </div>
      )}
    </>
  )
})
