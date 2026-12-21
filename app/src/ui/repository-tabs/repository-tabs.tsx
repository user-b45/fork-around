import * as React from 'react'
import { Octicon } from '../octicons'
import { repositoryIcon } from './tab-icons'
import {
  fileDirectory,
  plus,
  repo,
  repoClone,
} from '../octicons/octicons.generated'
import { TabActions, TabActionsContext } from './tab-actions'
import { PopupType } from '../../models/popup'
import { Repository } from '../../models/repository'
import { createObservableRef } from '../lib/observable-ref'
import { Tooltip, TooltipDirection } from '../lib/tooltip'
import { ToolbarDropdown, DropdownState } from '../toolbar/dropdown'
import { repositorySelection } from './selection/selection-store'
import { useRepositorySelection } from './selection/use-selection'
import { showRepositoryTabMenu } from './context-menu/repository-tab-menu'
import { reorderTabs } from './selection/selection-utils'

interface IRepositoryTabsProps {
  readonly repositories: ReadonlyArray<Repository>
  readonly selectedPath: string | null
  readonly branchRefreshKey?: string
  readonly onSelect: (repository: Repository) => void | Promise<unknown>
}

interface IRepositoryTabProps {
  readonly repository: Repository
  readonly active: boolean
  readonly selected: boolean
  readonly disabled: boolean
  readonly canClose: boolean
  readonly onSelect: (repository: Repository, event: React.MouseEvent) => void
  readonly onClose: (path: string) => void
  readonly onDragStart: (path: string, event: React.DragEvent) => void
  readonly onDragOver: (path: string, event: React.DragEvent) => void
  readonly onDrop: (path: string, event: React.DragEvent) => void
  readonly onDragEnd: () => void
  readonly onContextMenu: (repository: Repository) => void
  readonly insertion: 'before' | 'after' | undefined
}

const storageKey = 'local-repository-tabs-v1'

const addMenuStyle: React.CSSProperties = {
  width: 280,
  minWidth: 280,
  maxHeight: '100%',
  height: 'auto',
}

function loadPaths(): ReadonlyArray<string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    return Array.isArray(value)
      ? Array.from(
          new Set(
            value.filter((item): item is string => typeof item === 'string')
          )
        )
      : []
  } catch {
    return []
  }
}

function RepositoryTab({
  repository,
  active,
  selected,
  disabled,
  canClose,
  onSelect,
  onClose,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onContextMenu,
  insertion,
}: IRepositoryTabProps) {
  const [selectRef] = React.useState(() =>
    createObservableRef<HTMLButtonElement>()
  )
  const [closeRef] = React.useState(() =>
    createObservableRef<HTMLButtonElement>()
  )
  const tabRef = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    if (active) {
      tabRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }, [active])
  const handleSelect = React.useCallback(
    (event: React.MouseEvent) => onSelect(repository, event),
    [onSelect, repository]
  )

  const handleClose = React.useCallback(
    () => onClose(repository.path),
    [onClose, repository.path]
  )

  const handleDragStart = React.useCallback(
    (event: React.DragEvent) => onDragStart(repository.path, event),
    [onDragStart, repository.path]
  )
  const handleDragOver = React.useCallback(
    (event: React.DragEvent) => onDragOver(repository.path, event),
    [onDragOver, repository.path]
  )
  const handleDrop = React.useCallback(
    (event: React.DragEvent) => onDrop(repository.path, event),
    [onDrop, repository.path]
  )
  const handleContextMenu = React.useCallback(
    (event: React.MouseEvent) => {
      event.preventDefault()
      onContextMenu(repository)
    },
    [onContextMenu, repository]
  )
  return (
    <div
      ref={tabRef}
      className={`repository-tabs__tab ${active ? 'active' : ''} ${
        selected ? 'repository-tabs__tab--selected' : ''
      } ${insertion ? `repository-tabs__tab--insert-${insertion}` : ''}`}
      draggable={!disabled}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      onContextMenu={handleContextMenu}
      onDragEnd={onDragEnd}
    >
      <button
        className="repository-tabs__select"
        type="button"
        ref={selectRef}
        aria-pressed={active}
        aria-label={`${repository.name}${
          selected ? ', selected for bulk operations' : ''
        }`}
        disabled={disabled}
        onClick={handleSelect}
      >
        <Octicon symbol={repositoryIcon(repository.id)} />
        <span>{repository.name}</span>
      </button>

      <button
        className="repository-tabs__close"
        type="button"
        ref={closeRef}
        aria-label={`Close ${repository.name} tab`}
        disabled={disabled || !canClose}
        onClick={handleClose}
      >
        ×
      </button>
      <Tooltip target={selectRef} direction={TooltipDirection.SOUTH}>
        {repository.path}
      </Tooltip>
      <Tooltip target={closeRef} direction={TooltipDirection.SOUTH}>
        Close tab
      </Tooltip>
    </div>
  )
}

export function RepositoryTabs({
  repositories,
  selectedPath,
  onSelect,
  branchRefreshKey,
}: IRepositoryTabsProps) {
  const [dropdownState, setDropdownState] =
    React.useState<DropdownState>('closed')
  const [paths, setPaths] = React.useState(loadPaths)
  const [switching, setSwitching] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const switchingRef = React.useRef(false)
  const selectedIds = useRepositorySelection()
  const dispatcher = React.useContext(TabActionsContext)
  const initialized = React.useRef(false)
  const listRef = React.useRef<HTMLDivElement>(null)
  const dragged = React.useRef<string | null>(null)
  const suppressClickUntil = React.useRef(0)
  const [insertion, setInsertion] = React.useState<{
    readonly path: string
    readonly after: boolean
  } | null>(null)
  const available = new Map(repositories.map(repo => [repo.path, repo]))

  // The main application's selected repository is authoritative.
  // Visiting a repository through the original selector opens its tab too.
  React.useEffect(() => {
    if (repositories.length === 0) {
      return
    }

    setPaths(previous => {
      const next = previous.filter(path =>
        repositories.some(repo => repo.path === path)
      )
      if (
        selectedPath !== null &&
        repositories.some(repo => repo.path === selectedPath) &&
        !next.includes(selectedPath)
      ) {
        next.push(selectedPath)
      }
      return next.length === previous.length &&
        next.every((path, index) => path === previous[index])
        ? previous
        : next
    })
  }, [repositories, selectedPath])

  React.useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(paths))
    } catch {
      // Tabs still work for the current session when storage is unavailable.
    }
  }, [paths])

  const visible = paths.filter(path => available.has(path))
  if (
    selectedPath !== null &&
    available.has(selectedPath) &&
    !visible.includes(selectedPath)
  ) {
    visible.push(selectedPath)
  }

  const remaining = repositories.filter(repo => !visible.includes(repo.path))
  const visibleRepositories = visible.flatMap(path => available.get(path) ?? [])
  const visualIds = visibleRepositories.map(repo => repo.id)

  React.useEffect(() => {
    if (repositories.length > 0 || initialized.current) {
      initialized.current = true
      repositorySelection.retain(visualIds)
    }
  }, [repositories, paths, selectedPath])

  const open = React.useCallback(
    async (repository: Repository, closePath?: string) => {
      // Guard against re-entrant switches triggered by rapid clicks.
      if (switchingRef.current) {
        return false
      }

      switchingRef.current = true
      setSwitching(true)
      setError(null)

      try {
        await onSelect(repository)
        if (closePath !== undefined) {
          const closed = available.get(closePath)
          if (closed) {
            repositorySelection.remove(closed.id)
          }
        }
        // Add the opened tab after the existing selection operation succeeds.
        setPaths(previous => {
          const next = previous.filter(path => path !== closePath)
          return next.includes(repository.path)
            ? next
            : [...next, repository.path]
        })
        return true
      } catch {
        setError(
          'Could not switch repositories. Try the original repository selector.'
        )
        return false
      } finally {
        switchingRef.current = false
        setSwitching(false)
      }
    },
    [onSelect, available]
  )

  const select = React.useCallback(
    (repository: Repository, event: React.MouseEvent) => {
      if (Date.now() < suppressClickUntil.current) {
        return
      }
      if (event.shiftKey) {
        repositorySelection.range(repository.id, visualIds)
        return
      }
      if (event.ctrlKey || event.metaKey) {
        repositorySelection.toggle(repository.id)
        return
      }
      repositorySelection.setAnchor(repository.id)
      void open(repository)
    },
    [open, visualIds]
  )

  const close = React.useCallback(
    (path: string) => {
      if (switchingRef.current) {
        return
      }

      if (path !== selectedPath) {
        const closed = available.get(path)
        if (closed) {
          repositorySelection.remove(closed.id)
        }
        setPaths(previous => previous.filter(item => item !== path))
        return
      }

      // Closing an active tab switches to its neighbour first.
      // The final active tab cannot be removed from the workspace.
      const index = visible.indexOf(path)
      const neighbour = visible[index + 1] ?? visible[index - 1]
      const repository =
        neighbour !== undefined ? available.get(neighbour) : undefined

      if (repository !== undefined) {
        void open(repository, path)
      }
    },
    [available, open, selectedPath, visible]
  )

  const startDrag = React.useCallback(
    (path: string, event: React.DragEvent) => {
      dragged.current = path
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('text/plain', path)
    },
    []
  )
  const dragOver = React.useCallback((path: string, event: React.DragEvent) => {
    if (!dragged.current) {
      return
    }
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const bounds = event.currentTarget.getBoundingClientRect()
    setInsertion({
      path,
      after: event.clientX > bounds.left + bounds.width / 2,
    })
    const list = listRef.current
    if (list) {
      const area = list.getBoundingClientRect()
      if (event.clientX < area.left + 28) {
        list.scrollLeft -= 24
      } else if (event.clientX > area.right - 28) {
        list.scrollLeft += 24
      }
    }
  }, [])
  const endDrag = React.useCallback(() => {
    if (dragged.current) {
      suppressClickUntil.current = Date.now() + 250
    }
    dragged.current = null
    setInsertion(null)
  }, [])
  const drop = React.useCallback(
    (path: string, event: React.DragEvent) => {
      const source = dragged.current
      if (!source) {
        return
      }
      event.preventDefault()
      const bounds = event.currentTarget.getBoundingClientRect()
      setPaths(
        reorderTabs(
          visible,
          source,
          path,
          event.clientX > bounds.left + bounds.width / 2
        )
      )
      endDrag()
    },
    [visible, endDrag]
  )

  const contextMenu = React.useCallback(
    (repository: Repository) => {
      showRepositoryTabMenu(
        repository,
        visibleRepositories,
        dispatcher,
        close,
        pathsToClose => {
          // Keep the right-clicked tab open, including when the active tab was in the close set.
          const finish = async () => {
            if (selectedPath && pathsToClose.includes(selectedPath)) {
              if (!(await open(repository))) {
                return
              }
            }
            for (const path of pathsToClose) {
              const closed = available.get(path)
              if (closed) {
                repositorySelection.remove(closed.id)
              }
            }
            setPaths(previous =>
              previous.filter(path => !pathsToClose.includes(path))
            )
          }
          void finish()
        },
        () => {
          void dispatcher?.showPopup?.({
            type: PopupType.ForkAroundBulkBranches,
            repositories: Object.freeze([repository]),
            mode: 'switch',
          })
        }
      )
    },
    [visibleRepositories, dispatcher, close, selectedPath, open, available]
  )

  const handleOpenChange = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      setDropdownState('closed')
      const repository = available.get(event.currentTarget.value)
      if (repository !== undefined) {
        void open(repository)
      }
    },
    [available, open]
  )

  const addLocal = React.useCallback(() => {
    setDropdownState('closed')
    void dispatcher?.showPopup?.({ type: PopupType.AddRepository })
  }, [dispatcher])
  const clone = React.useCallback(() => {
    setDropdownState('closed')
    void dispatcher?.showPopup?.({
      type: PopupType.CloneRepository,
      initialURL: null,
    })
  }, [dispatcher])
  const create = React.useCallback(() => {
    setDropdownState('closed')
    void dispatcher?.showPopup?.({ type: PopupType.CreateRepository })
  }, [dispatcher])
  const renderMenu = React.useCallback(
    () => (
      <div className="repository-tabs__menu">
        {dispatcher?.showPopup && (
          <div
            className="repository-tabs__menu-group"
            role="group"
            aria-label="Repository management"
          >
            <div className="repository-tabs__menu-heading">
              Repository management
            </div>
            <button
              type="button"
              className="repository-tabs__menu-item repository-tabs__menu-action"
              onClick={addLocal}
            >
              <Octicon symbol={fileDirectory} />
              <span>Add local repository...</span>
            </button>
            <button
              type="button"
              className="repository-tabs__menu-item repository-tabs__menu-action"
              onClick={clone}
            >
              <Octicon symbol={repoClone} />
              <span>Clone repository...</span>
            </button>
            <button
              type="button"
              className="repository-tabs__menu-item repository-tabs__menu-action"
              onClick={create}
            >
              <Octicon symbol={plus} />
              <span>Create new repository...</span>
            </button>
          </div>
        )}
        <div
          className="repository-tabs__menu-group"
          role="group"
          aria-label="Open in a new tab"
        >
          <div className="repository-tabs__menu-heading">Open in a new tab</div>
          {remaining.length === 0 ? (
            <div className="repository-tabs__empty">
              All repositories are open
            </div>
          ) : (
            remaining.map(repository => (
              <button
                key={repository.path}
                type="button"
                value={repository.path}
                aria-label={`Open ${repository.name} (${repository.path}) in a new tab`}
                className="repository-tabs__menu-item repository-tabs__menu-action"
                disabled={switching}
                onClick={handleOpenChange}
              >
                <Octicon symbol={repo} />
                <span>{repository.name}</span>
              </button>
            ))
          )}
        </div>
      </div>
    ),
    [
      remaining,
      switching,
      handleOpenChange,
      dispatcher,
      addLocal,
      clone,
      create,
    ]
  )

  if (repositories.length === 0) {
    return null
  }

  return (
    <div
      className="repository-tabs"
      role="group"
      aria-label="Repository workspace"
    >
      <div className="repository-tabs__list" ref={listRef}>
        {visible.map(path => {
          const repository = available.get(path)
          if (repository === undefined) {
            return null
          }

          const active = path === selectedPath

          return (
            <RepositoryTab
              key={path}
              repository={repository}
              active={active}
              selected={selectedIds.includes(repository.id)}
              disabled={switching}
              canClose={!active || visible.length > 1}
              onSelect={select}
              onClose={close}
              onDragStart={startDrag}
              onDragOver={dragOver}
              onDrop={drop}
              onDragEnd={endDrag}
              onContextMenu={contextMenu}
              insertion={
                insertion?.path === path
                  ? insertion.after
                    ? 'after'
                    : 'before'
                  : undefined
              }
            />
          )
        })}
      </div>
      <ToolbarDropdown
        className="repository-tabs__open"
        icon={plus}
        title="Open repository in a new tab"
        showDisclosureArrow={false}
        tooltip="Add or open repository"
        foldoutStyleOverrides={addMenuStyle}
        dropdownState={dropdownState}
        onDropdownStateChanged={setDropdownState}
        dropdownContentRenderer={renderMenu}
      />
      <TabActions
        repositories={visibleRepositories}
        switching={switching}
        activeId={
          visibleRepositories.find(repo => repo.path === selectedPath)?.id
        }
        branchRefreshKey={branchRefreshKey}
      />
      {error !== null && <span role="alert">{error}</span>}
    </div>
  )
}
