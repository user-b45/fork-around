import * as React from 'react'
import { getStatus } from '../../lib/git/status'
import { getRemotes } from '../../lib/git/remote'
import { Repository } from '../../models/repository'
import {
  ToolbarDropdown,
  ToolbarDropdownStyle,
  DropdownState,
} from '../toolbar/dropdown'
import { Octicon } from '../octicons'
import { download, sync } from '../octicons/octicons.generated'
import { repositorySelection } from './selection/selection-store'
import { useRepositorySelection } from './selection/use-selection'
import { scopeRepositories } from './selection/selection-utils'
import type { OperationScope } from './selection/selection-types'
import { BranchActions } from './bulk-branches/branch-actions'
import { notifyBranchStateChanged } from './bulk-branches/branch-events'
import { TabDispatcher, SyncAction, syncTabs } from './tab-sync'

export const TabActionsContext = React.createContext<TabDispatcher | null>(null)

interface IProps {
  readonly repositories: ReadonlyArray<Repository>
  readonly switching: boolean
  readonly activeId?: number
  readonly branchRefreshKey?: string
}

const foldoutStyle: React.CSSProperties = {
  position: 'absolute',
  right: 0,
  top: 0,
  width: 300,
  maxWidth: '100%',
  maxHeight: '100%',
  overflowY: 'auto',
}

export function TabActions({
  repositories,
  switching,
  activeId,
  branchRefreshKey,
}: IProps) {
  const dispatcher = React.useContext(TabActionsContext)
  const selection = useRepositorySelection()
  const selectedTargets = scopeRepositories(
    'selected',
    repositories,
    activeId,
    selection
  )
  const [dropdown, setDropdown] = React.useState<DropdownState>('closed')
  const [progress, setProgress] = React.useState('')
  const [results, setResults] = React.useState<
    ReadonlyArray<{ readonly path: string; readonly message: string }>
  >([])
  const running = React.useRef(false)
  const disabled = switching || !!progress || repositories.length === 0
  const run = React.useCallback(
    async (action: SyncAction, scope: OperationScope = 'all') => {
      if (!dispatcher || disabled || running.current) {
        return
      }
      const targets = scopeRepositories(
        scope,
        repositories,
        activeId,
        repositorySelection.snapshot()
      )
      if (targets.length === 0) {
        return
      }
      running.current = true
      setDropdown('closed')
      setResults([])
      try {
        const reports = await syncTabs(
          targets,
          action,
          dispatcher,
          getStatus,
          async repo => (await getRemotes(repo)).length > 0,
          index => {
            setProgress(
              (action === 'fetch' ? 'Fetching ' : 'Pulling ') +
                index +
                '/' +
                targets.length
            )
          }
        )
        setResults(reports)
      } finally {
        running.current = false
        setProgress('')
        notifyBranchStateChanged()
      }
    },
    [dispatcher, disabled, repositories, activeId]
  )
  const fetchAll = React.useCallback(() => void run('fetch'), [run])
  const pullAll = React.useCallback(() => void run('pull'), [run])
  const fetchCurrent = React.useCallback(
    () => void run('fetch', 'current'),
    [run]
  )
  const pullCurrent = React.useCallback(
    () => void run('pull', 'current'),
    [run]
  )
  const fetchSelected = React.useCallback(
    () => void run('fetch', 'selected'),
    [run]
  )
  const pullSelected = React.useCallback(
    () => void run('pull', 'selected'),
    [run]
  )
  const menu = React.useCallback(
    () => (
      <div className="repository-tabs__actions">
        <button
          type="button"
          className="repository-tabs__menu-item"
          onClick={fetchCurrent}
          disabled={disabled || activeId === undefined}
        >
          Fetch current repository
        </button>
        <button
          type="button"
          className="repository-tabs__menu-item"
          onClick={pullCurrent}
          disabled={disabled || activeId === undefined}
        >
          Pull current repository
        </button>
        <button
          type="button"
          className="repository-tabs__menu-item"
          onClick={fetchSelected}
          disabled={disabled || selectedTargets.length === 0}
        >
          Fetch selected repositories ({selectedTargets.length})
        </button>
        <button
          type="button"
          className="repository-tabs__menu-item"
          onClick={pullSelected}
          disabled={disabled || selectedTargets.length === 0}
        >
          Pull selected repositories ({selectedTargets.length})
        </button>
        <button
          type="button"
          className="repository-tabs__menu-item"
          onClick={fetchAll}
          disabled={disabled}
        >
          <Octicon symbol={sync} />
          <span>Fetch all open tabs</span>
        </button>
        <button
          type="button"
          className="repository-tabs__menu-item"
          onClick={pullAll}
          disabled={disabled}
        >
          <Octicon symbol={download} />
          <span>
            Pull all open tabs
            <small>
              Skips local changes, diverged branches and branches without an
              upstream.
            </small>
          </span>
        </button>
        {results.length > 0 && (
          <div className="repository-tabs__results">
            <strong>Last run</strong>
            {results.map(r => (
              <p key={r.path}>
                {r.path}
                <small>{r.message}</small>
              </p>
            ))}
          </div>
        )}
      </div>
    ),
    [
      fetchAll,
      pullAll,
      fetchCurrent,
      pullCurrent,
      fetchSelected,
      pullSelected,
      disabled,
      activeId,
      selectedTargets.length,
      results,
    ]
  )
  if (!dispatcher) {
    return null
  }
  return (
    <div className="repository-tabs__tools">
      <ToolbarDropdown
        className="repository-tabs__sync"
        title={progress || 'Fetch all selected'}
        icon={sync}
        tooltip={
          selectedTargets.length
            ? `Fetch selected repositories (${selectedTargets.length})`
            : 'Select repositories with Ctrl+Click or Shift+Click'
        }
        ariaLabel="Fetch, pull and last results for open tabs"
        dropdownStyle={ToolbarDropdownStyle.MultiOption}
        dropdownState={dropdown}
        onDropdownStateChanged={setDropdown}
        dropdownContentRenderer={menu}
        foldoutStyle={foldoutStyle}
        disabled={disabled}
        onClick={fetchSelected}
      />
      <BranchActions
        repositories={repositories}
        dispatcher={dispatcher}
        disabled={disabled}
        branchRefreshKey={branchRefreshKey}
      />
    </div>
  )
}
