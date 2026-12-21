import * as React from 'react'
import type { Repository } from '../../../models/repository'
import { PopupType } from '../../../models/popup'
import { getSymbolicRef } from '../../../lib/git/refs'
import {
  ToolbarDropdown,
  ToolbarDropdownStyle,
  DropdownState,
} from '../../toolbar/dropdown'
import { gitBranch, plus, sync } from '../../octicons/octicons.generated'
import { Octicon } from '../../octicons'
import { repositorySelection } from '../selection/selection-store'
import { useRepositorySelection } from '../selection/use-selection'
import { scopeRepositories } from '../selection/selection-utils'
import type { TabDispatcher } from '../tab-sync'
import { commonCheckedOutBranch } from './branch-preflight'

const foldoutStyle: React.CSSProperties = {
  position: 'absolute',
  right: 0,
  top: 0,
  width: 280,
  maxHeight: '100%',
  overflowY: 'auto',
}

export function BranchActions({
  repositories,
  dispatcher,
  disabled,
  branchRefreshKey = '',
}: {
  readonly repositories: ReadonlyArray<Repository>
  readonly dispatcher: TabDispatcher
  readonly disabled: boolean
  readonly branchRefreshKey?: string
}) {
  const selected = useRepositorySelection()
  const targets = scopeRepositories(
    'selected',
    repositories,
    undefined,
    selected
  )
  const targetKey = JSON.stringify(
    targets.map(repo => [repo.id, repo.path, repo.missing])
  )
  const targetsRef = React.useRef(targets)
  targetsRef.current = targets
  const [label, setLabel] = React.useState<{
    readonly key: string
    readonly name: string | null
  } | null>(null)
  const [revision, setRevision] = React.useState(0)
  const [dropdown, setDropdown] = React.useState<DropdownState>('closed')
  const unavailable =
    disabled ||
    targets.length === 0 ||
    !dispatcher.showPopup ||
    !dispatcher.checkoutBranch ||
    !dispatcher.createBranch
  React.useEffect(() => {
    let stale = false
    const snapshot = targetsRef.current
    if (snapshot.length === 0) {
      setLabel(null)
      return
    }
    const read = async () => {
      const refs: Array<string | null> = []
      for (const repository of snapshot) {
        if (stale) {
          return
        }
        try {
          refs.push(
            repository.missing ? null : await getSymbolicRef(repository, 'HEAD')
          )
        } catch {
          refs.push(null)
        }
        // A mismatch is sufficient to determine the label; avoid more Git calls.
        if (refs[0] === null || refs.some(ref => ref !== refs[0])) {
          break
        }
      }
      if (!stale) {
        setLabel({
          key: targetKey,
          name:
            refs.length === snapshot.length
              ? commonCheckedOutBranch(refs)
              : null,
        })
      }
    }
    void read()
    return () => {
      stale = true
    }
  }, [targetKey, branchRefreshKey, revision])
  const open = React.useCallback(
    (mode: 'switch' | 'create') => {
      const snapshot = scopeRepositories(
        'selected',
        repositories,
        undefined,
        repositorySelection.snapshot()
      )
      if (snapshot.length && !unavailable) {
        setDropdown('closed')
        void dispatcher.showPopup?.({
          type: PopupType.ForkAroundBulkBranches,
          repositories: snapshot,
          mode,
        })
      }
    },
    [repositories, unavailable, dispatcher]
  )
  const switchBranch = React.useCallback(() => open('switch'), [open])
  const createBranch = React.useCallback(() => open('create'), [open])
  const refresh = React.useCallback(() => {
    setRevision(value => value + 1)
    open('switch')
  }, [open])
  const menu = React.useCallback(
    () => (
      <div className="repository-tabs__actions">
        <button
          type="button"
          className="repository-tabs__menu-item repository-tabs__menu-action"
          onClick={switchBranch}
          disabled={unavailable}
        >
          <Octicon symbol={gitBranch} />
          <span>Switch branch...</span>
        </button>
        <button
          type="button"
          className="repository-tabs__menu-item repository-tabs__menu-action"
          onClick={createBranch}
          disabled={unavailable}
        >
          <Octicon symbol={plus} />
          <span>Create branch...</span>
        </button>
        <button
          type="button"
          className="repository-tabs__menu-item repository-tabs__menu-action"
          onClick={refresh}
          disabled={unavailable}
        >
          <Octicon symbol={sync} />
          <span>Refresh branch lists</span>
        </button>
      </div>
    ),
    [switchBranch, createBranch, refresh, unavailable]
  )
  const title =
    targets.length === 0
      ? 'Select repositories'
      : label?.key === targetKey
      ? label.name ?? 'Mixed branches'
      : 'Switch branches'
  return (
    <ToolbarDropdown
      className="repository-tabs__branch"
      title={title}
      icon={gitBranch}
      tooltip={
        targets.length > 0
          ? `Switch branches in ${targets.length} selected repositories`
          : 'Select repositories with Ctrl+Click or Shift+Click'
      }
      ariaLabel="Manage selected repository branches"
      dropdownStyle={ToolbarDropdownStyle.MultiOption}
      dropdownState={dropdown}
      onDropdownStateChanged={setDropdown}
      dropdownContentRenderer={menu}
      foldoutStyle={foldoutStyle}
      disabled={unavailable}
      onClick={switchBranch}
    />
  )
}
