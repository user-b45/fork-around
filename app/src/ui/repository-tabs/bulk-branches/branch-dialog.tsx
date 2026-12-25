import * as React from 'react'
import type { Repository } from '../../../models/repository'
import { BranchType } from '../../../models/branch'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  OkCancelButtonGroup,
} from '../../dialog'
import { List } from '../../lib/list/list'
import { Button } from '../../lib/button'
import { ToolbarButton } from '../../toolbar/button'
import { repositoryIcon } from '../tab-icons'
import type { TabDispatcher } from '../tab-sync'
import {
  branchNameValidationError,
  groupBranchAvailability,
  isOtherWorktree,
  localBranchRef,
} from './branch-preflight'
import { TextBox } from '../../lib/text-box'
import { FancyTextBox } from '../../lib/fancy-text-box'
import { Checkbox, CheckboxValue } from '../../lib/checkbox'
import { Octicon } from '../../octicons'
import {
  cloud,
  fileDirectorySymlink,
  check,
  alert,
  checkCircle,
  clock,
  search,
  sync,
  xCircle,
} from '../../octicons/octicons.generated'
import { startTimer } from '../../lib/timing'
import { getBranchStateRevision } from './branch-events'
import {
  BranchReport,
  BranchRepository,
  BranchRequest,
  executeBranchRequest,
  mapBranchRepositories,
  readBranchRepository,
  validateRequest,
  switchPlan,
} from './branch-service'

interface IProps {
  readonly repositories: ReadonlyArray<Repository>
  readonly activeRepositoryId?: number
  readonly mode: 'switch' | 'create'
  readonly dispatcher: TabDispatcher
  readonly onDismissed: () => void
}

type RunTask = {
  readonly request: BranchRequest
  readonly targets: ReadonlyArray<Repository>
  readonly allowPartial: boolean
}

type SubmittedRequest = {
  readonly request: BranchRequest
  readonly allowPartial: boolean
}

const recentBranches: string[] = []

const previewCache = new Map<
  string,
  {
    readonly row: BranchRepository
    readonly expires: number
    readonly revision: number
  }
>()

function cacheKey(repository: Repository) {
  return JSON.stringify([repository.id, repository.path])
}

function cachedRows(repositories: ReadonlyArray<Repository>) {
  const revision = getBranchStateRevision()
  return repositories.flatMap(repository => {
    const cached = previewCache.get(cacheKey(repository))
    return cached && cached.expires > Date.now() && cached.revision === revision
      ? [cached.row]
      : []
  })
}

function failureMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function currentBranchLabel(row: BranchRepository) {
  if (!row.status?.exists) {
    return 'Unavailable'
  }
  if (!row.status.currentTip) {
    return 'No commits yet'
  }
  if (!row.status.currentBranch) {
    return 'Detached HEAD'
  }
  return row.status.currentBranch
}

export function BulkBranchDialog({
  repositories,
  activeRepositoryId,
  mode,
  dispatcher,
  onDismissed,
}: IProps) {
  const [rows, setRows] = React.useState<ReadonlyArray<BranchRepository>>(() =>
    cachedRows(repositories)
  )
  const [query, setQuery] = React.useState('')
  const [ref, setRef] = React.useState('')
  const [name, setName] = React.useState('')
  const [switchAfter, setSwitchAfter] = React.useState(true)
  const [partial, setPartial] = React.useState(false)
  const [reports, setReports] = React.useState<ReadonlyArray<BranchReport>>([])
  const [running, setRunning] = React.useState(false)
  const [loading, setLoading] = React.useState(true)
  const runningRef = React.useRef(false)
  const mounted = React.useRef(true)
  const loadId = React.useRef(0)
  const runId = React.useRef(0)
  const cancelled = React.useRef(false)
  const submitted = React.useRef(new Map<number, SubmittedRequest>())
  const onSearchRef = React.useCallback((_textbox: TextBox) => {}, [])

  const prioritizedRepositories = React.useMemo(() => {
    const active = repositories.find(
      repository => repository.id === activeRepositoryId
    )
    return active
      ? [active, ...repositories.filter(repository => repository !== active)]
      : repositories
  }, [repositories, activeRepositoryId])

  const refresh = React.useCallback(
    async (clearReports: boolean, affected = prioritizedRepositories) => {
      const token = ++loadId.current
      const revision = getBranchStateRevision()
      if (!mounted.current) {
        return
      }
      setLoading(true)
      const timer = startTimer('Load bulk branch dialog')
      const loaded = await mapBranchRepositories(affected, readBranchRepository)
      timer.done()
      if (!mounted.current || token !== loadId.current) {
        return
      }
      for (const row of loaded) {
        previewCache.delete(cacheKey(row.repository))
        if (row.status?.exists) {
          previewCache.set(cacheKey(row.repository), {
            row,
            revision,
            expires: Date.now() + 30_000,
          })
        }
      }
      while (previewCache.size > 50) {
        const oldest = previewCache.keys().next()
        if (oldest.done) {
          break
        }
        previewCache.delete(oldest.value)
      }
      const byKey = new Map(loaded.map(row => [cacheKey(row.repository), row]))
      setRows(previous =>
        repositories.flatMap(repository => {
          const key = cacheKey(repository)
          const row =
            byKey.get(key) ??
            previous.find(item => cacheKey(item.repository) === key)
          return row ? [row] : []
        })
      )
      if (clearReports) {
        setReports([])
      }
      setLoading(false)
    },
    [repositories, prioritizedRepositories]
  )

  React.useEffect(() => {
    mounted.current = true
    void refresh(true)
    return () => {
      mounted.current = false
      loadId.current++
      runId.current++
      cancelled.current = true
    }
  }, [refresh])

  const request: BranchRequest = { mode, ref, name, switchAfter }
  const groups = React.useMemo(
    () =>
      groupBranchAvailability(
        rows.map(row => row.branches),
        mode
      ),
    [rows, mode]
  )
  const nameError =
    mode === 'create' ? branchNameValidationError(name) : undefined
  const [commonLocal, commonRemote, partialBranches] = React.useMemo(() => {
    const searchTerm = query.toLowerCase().trim()
    const matches = (option: { readonly ref: string; readonly name: string }) =>
      option.name.toLowerCase().includes(searchTerm) || option.ref === ref
    return [
      groups.commonLocal.filter(matches),
      groups.commonRemote.filter(matches),
      partial ? groups.partial.filter(matches) : [],
    ]
  }, [groups, query, ref, partial])
  const hasMatches =
    commonLocal.length + commonRemote.length + partialBranches.length > 0

  React.useEffect(() => {
    if (mode === 'switch' || loading || running) {
      return
    }
    if (ref === '') {
      return
    }
    const available = new Set(
      [
        ...groups.commonLocal,
        ...groups.commonRemote,
        ...(partial ? groups.partial : []),
      ].map(option => option.ref)
    )
    if (ref && !available.has(ref)) {
      setRef('')
    }
  }, [loading, running, mode, ref, partial, groups])

  const validations = React.useMemo(
    () =>
      rows.map(row => validateRequest(row, { mode, ref, name, switchAfter })),
    [rows, mode, ref, name, switchAfter]
  )
  const validCount = validations.filter(result => result === undefined).length
  const hasInput = mode === 'create' ? nameError === undefined : ref.length > 0
  const ready =
    !loading &&
    !running &&
    repositories.length > 0 &&
    rows.length === repositories.length &&
    rows.length > 0 &&
    hasInput &&
    (partial ? validCount > 0 : validCount === rows.length && validCount > 0)

  const runTasks = React.useCallback(
    async (tasks: ReadonlyArray<RunTask>) => {
      if (runningRef.current) {
        return
      }
      const nonEmpty = tasks.filter(task => task.targets.length > 0)
      if (nonEmpty.length === 0) {
        return
      }
      runningRef.current = true
      cancelled.current = false
      const currentRun = ++runId.current
      setRunning(true)
      for (const task of nonEmpty) {
        for (const repository of task.targets) {
          submitted.current.set(repository.id, {
            request: Object.freeze({ ...task.request }),
            allowPartial: task.allowPartial,
          })
        }
      }
      const targetIds = new Set(
        nonEmpty.flatMap(task => task.targets.map(repo => repo.id))
      )
      setReports(previous => [
        ...previous.filter(report => !targetIds.has(report.id)),
        ...nonEmpty.flatMap(task =>
          task.targets.map(repository => ({
            id: repository.id,
            status: 'Pending' as const,
            message: '',
          }))
        ),
      ])
      const affected = new Map<number, Repository>()
      try {
        for (const task of nonEmpty) {
          if (!mounted.current || currentRun !== runId.current) {
            break
          }
          try {
            await executeBranchRequest(
              task.targets,
              task.request,
              dispatcher,
              () => cancelled.current,
              result => {
                if (result.status === 'Successful' && task.request.changes) {
                  const recent = recentBranches.indexOf(task.request.name)
                  if (recent >= 0) recentBranches.splice(recent, 1)
                  recentBranches.unshift(task.request.name)
                  recentBranches.splice(10)
                }
                if (result.status === 'Processing') {
                  const repository = task.targets.find(
                    repo => repo.id === result.id
                  )
                  if (repository) {
                    affected.set(repository.id, repository)
                  }
                }
                if (mounted.current && currentRun === runId.current) {
                  setReports(previous =>
                    previous.map(item =>
                      item.id === result.id ? result : item
                    )
                  )
                }
              },
              { allowPartial: task.allowPartial }
            )
          } catch (error) {
            if (mounted.current && currentRun === runId.current) {
              const message = failureMessage(error)
              setReports(previous =>
                previous.map(item =>
                  task.targets.some(repo => repo.id === item.id) &&
                  (item.status === 'Pending' || item.status === 'Processing')
                    ? { ...item, status: 'Failed', message }
                    : item
                )
              )
            }
          }
        }
      } finally {
        if (affected.size > 0) {
          await refresh(false, [...affected.values()])
        }
        runningRef.current = false
        if (mounted.current && currentRun === runId.current) {
          setRunning(false)
        }
      }
    },
    [dispatcher, refresh]
  )

  const submit = React.useCallback(() => {
    if (ready && !runningRef.current) {
      void runTasks([
        {
          request: Object.freeze({ ...request }),
          targets: Object.freeze([...prioritizedRepositories]),
          allowPartial: partial,
        },
      ])
    }
  }, [ready, runTasks, request, partial, prioritizedRepositories])

  const retry = React.useCallback(() => {
    if (runningRef.current) {
      return
    }
    const grouped = new Map<
      string,
      {
        request: BranchRequest
        allowPartial: boolean
        targets: Repository[]
      }
    >()
    for (const repository of repositories) {
      const result = reports.find(report => report.id === repository.id)
      const frozen = submitted.current.get(repository.id)
      if (
        !result ||
        !frozen ||
        (result.status !== 'Failed' &&
          result.status !== 'Skipped' &&
          result.status !== 'Cancelled')
      ) {
        continue
      }
      const retryRequest = result.retryRequest ?? frozen.request
      const allowPartial = frozen.allowPartial
      const key = JSON.stringify([retryRequest, allowPartial])
      const group = grouped.get(key) ?? {
        request: retryRequest,
        allowPartial,
        targets: [],
      }
      group.targets.push(repository)
      grouped.set(key, group)
    }
    const tasks = Array.from(grouped.values()).map(group => ({
      request: group.request,
      allowPartial: group.allowPartial,
      targets: Object.freeze(group.targets),
    }))
    void runTasks(tasks)
  }, [runTasks, repositories, reports])

  const stop = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault()
      cancelled.current = true
    },
    []
  )
  const changeName = React.useCallback((value: string) => {
    setReports([])
    setName(value)
  }, [])
  const changeRef = React.useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      setReports([])
      setRef(event.currentTarget.value)
    },
    []
  )
  const changeSwitch = React.useCallback(
    (event: React.FormEvent<HTMLInputElement>) => {
      setReports([])
      setSwitchAfter(event.currentTarget.checked)
    },
    []
  )
  const changePartial = React.useCallback(
    (event: React.FormEvent<HTMLInputElement>) => {
      setReports([])
      setPartial(event.currentTarget.checked)
    },
    []
  )
  const reload = React.useCallback(() => {
    if (runningRef.current) {
      return
    }
    void refresh(true)
  }, [refresh])

  const failedReports = reports.filter(
    report =>
      report.status === 'Failed' &&
      repositories.some(repo => repo.id === report.id)
  )
  const skippedReports = reports.filter(
    report =>
      report.status === 'Skipped' &&
      repositories.some(repo => repo.id === report.id)
  )
  const cancelledReports = reports.filter(
    report =>
      report.status === 'Cancelled' &&
      repositories.some(repo => repo.id === report.id)
  )
  const hasRetry =
    failedReports.length > 0 ||
    skippedReports.length > 0 ||
    cancelledReports.length > 0
  const retryLabel =
    failedReports.length > 0 &&
    (skippedReports.length > 0 || cancelledReports.length > 0)
      ? 'Retry failed or incomplete'
      : failedReports.length > 0
      ? 'Retry failed'
      : skippedReports.length > 0
      ? 'Retry skipped'
      : 'Retry cancelled'
  const succeeded = reports.filter(
    report => report.status === 'Successful'
  ).length
  const statusSummary = running
    ? 'Applying branch changes...'
    : reports.length > 0
    ? `${succeeded} successful, ${failedReports.length} failed, ${skippedReports.length} skipped, ${cancelledReports.length} cancelled`
    : ''

  const branchOptions = React.useMemo(
    () => (
      <>
        {commonLocal.length > 0 && (
          <optgroup label="Common local branches">
            {commonLocal.map(option => (
              <option key={option.ref} value={option.ref}>
                {option.name} ({option.count} of {repositories.length})
              </option>
            ))}
          </optgroup>
        )}
        {commonRemote.length > 0 && (
          <optgroup
            label={
              mode === 'create'
                ? 'Common remote base branches'
                : 'Common remote branches (create local tracking branch)'
            }
          >
            {commonRemote.map(option => (
              <option key={option.ref} value={option.ref}>
                {option.name} ({option.count} of {repositories.length})
              </option>
            ))}
          </optgroup>
        )}
        {partialBranches.length > 0 && (
          <optgroup label="Available in some repositories">
            {partialBranches.map(option => (
              <option key={option.ref} value={option.ref}>
                {option.type === BranchType.Local ? 'Local' : 'Remote'}:{' '}
                {option.name} ({option.count} of {repositories.length})
              </option>
            ))}
          </optgroup>
        )}
      </>
    ),
    [commonLocal, commonRemote, partialBranches, mode, repositories.length]
  )

  const rowIndices = React.useMemo(
    () => new Map(rows.map((row, index) => [cacheKey(row.repository), index])),
    [rows]
  )
  const reportsById = React.useMemo(
    () => new Map(reports.map(report => [report.id, report])),
    [reports]
  )

  const otherWorktreeRefs = React.useMemo(() => {
    const refs = new Set<string>()
    for (const row of rows) {
      for (const tree of row.worktrees) {
        if (tree.branch && isOtherWorktree(tree, row.repository.path)) {
          refs.add(tree.branch)
        }
      }
    }
    return refs
  }, [rows])
  const options = React.useMemo(() => {
    const all = [
      ...groups.commonLocal,
      ...groups.commonRemote,
      ...groups.partial,
    ]
    const rank = (value: string) => {
      const index = recentBranches.indexOf(value)
      return index < 0 ? 10 : index
    }
    const term = query.trim()
    const matches = all
      .filter(item => item.name.toLowerCase().includes(term.toLowerCase()))
      .sort((a, b) => b.count - a.count || rank(a.name) - rank(b.name))
    if (
      term &&
      !branchNameValidationError(term) &&
      !all.some(item => item.name === term)
    ) {
      matches.unshift({
        name: term,
        ref: 'new:' + term,
        type: BranchType.Local,
        count: 0,
      })
    }
    return matches
  }, [groups, query])
  const selected = options.findIndex(item => item.name === name)
  const plans = React.useMemo(
    () => (mode === 'switch' ? rows.map(row => switchPlan(row, name)) : []),
    [mode, rows, name]
  )
  if (mode === 'switch') {
    const dirty = plans.filter(plan => plan.dirty && !plan.already).length
    const missing = plans.filter(plan => !plan.branch && !plan.blocker).length
    const blocked = plans.filter(plan => plan.blocker).length
    const canSwitch =
      !loading &&
      !running &&
      selected >= 0 &&
      rows.length === repositories.length &&
      !blocked &&
      plans.some(plan => !plan.already)
    const choose = (index: number) => {
      if (!runningRef.current && options[index]) changeName(options[index].name)
    }
    const execute = (changes: 'bring' | 'leave') => {
      if (!canSwitch || runningRef.current || (changes === 'leave' && !dirty))
        return
      const preview = rows.map((row, index) => ({
        id: row.repository.id,
        source: row.status?.currentBranch ?? '',
        tip: row.status?.currentTip ?? '',
        dirty: plans[index].dirty,
        targetRef: plans[index].branch?.ref,
      }))
      const target = options[selected]
      void runTasks([
        {
          request: { ...request, ref: target.ref, changes, preview },
          targets: prioritizedRepositories,
          allowPartial: false,
        },
      ])
    }
    const alreadyOnBranch =
      plans.length > 0 && plans.every(plan => plan.already)
    const summary = loading
      ? 'Validating repository availability...'
      : !name
      ? query && !options.length
        ? branchNameValidationError(query.trim()) ?? 'No matches'
        : 'Select a branch or enter a new name'
      : blocked
      ? blocked + ' blocked'
      : missing
      ? 'Create ' +
        missing +
        ' missing ' +
        (missing === 1 ? 'branch' : 'branches') +
        ' from current commits and switch'
      : alreadyOnBranch
      ? 'Already on branch'
      : 'Switch existing branches'
    return (
      <Dialog
        title="Switch branches"
        className="bulk-branch-dialog bulk-branch-dialog--switch"
        onDismissed={() => {
          if (!runningRef.current) onDismissed()
        }}
        onSubmit={() => execute('bring')}
      >
        <DialogContent>
          <div className="bulk-branch-dialog__summary">
            <span>
              {repositories.length}{' '}
              {repositories.length === 1 ? 'repository' : 'repositories'}{' '}
              selected
            </span>
            <div className="bulk-branch-dialog__secondary-actions">
              <ToolbarButton
                className="bulk-branch-dialog__refresh"
                icon={sync}
                title="Refresh"
                onClick={reload}
                disabled={running || loading}
              />
              <Button
                size="small"
                onClick={retry}
                disabled={!hasRetry || running || loading}
                className={hasRetry ? undefined : 'bulk-branch-dialog__hidden'}
              >
                {retryLabel}
              </Button>
            </div>
          </div>
          <FancyTextBox
            symbol={search}
            onRef={onSearchRef}
            ariaLabel="Search or create a branch"
            placeholder="Search or create a branch..."
            autoFocus={true}
            value={query}
            onValueChanged={value => {
              setQuery(value)
              changeName('')
            }}
            displayClearButton={true}
            disabled={running}
            onKeyDown={event => {
              if (event.key === 'Enter' && (event.repeat || loading)) {
                event.preventDefault()
                return
              }
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                choose(
                  Math.max(
                    0,
                    Math.min(
                      options.length - 1,
                      selected + (event.key === 'ArrowDown' ? 1 : -1)
                    )
                  )
                )
              } else if (event.key === 'Enter' && selected < 0) {
                event.preventDefault()
                choose(0)
              }
            }}
          />
          <div className="bulk-branch-dialog__branch-list" aria-busy={loading}>
            <List
              selectionMode="single"
              ariaLabel="Branches"
              rowHeight={30}
              rowCount={options.length}
              selectedRows={selected < 0 ? [] : [selected]}
              scrollToRow={selected < 0 ? undefined : selected}
              onSelectionChanged={indices => choose(indices[0])}
              onRowKeyDown={(_, event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  execute('bring')
                }
              }}
              rowRenderer={index => {
                const item = options[index]
                return (
                  <div className="bulk-branch-dialog__option" title={item.name}>
                    <span>
                      {item.count ? item.name : 'Create branch: ' + item.name}
                    </span>
                    <div className="bulk-branch-dialog__indicators">
                      {item.type === BranchType.Remote && (
                        <Octicon symbol={cloud} title="Remote branch" />
                      )}
                      {otherWorktreeRefs.has(localBranchRef(item.name)) && (
                        <Octicon
                          symbol={fileDirectorySymlink}
                          title="Checked out in another worktree"
                        />
                      )}
                    </div>
                    <small>{item.count + '/' + repositories.length}</small>
                    {selected === index && <Octicon symbol={check} />}
                  </div>
                )
              }}
            />
            {loading && !options.length && (
              <div className="bulk-branch-dialog__skeleton" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
            )}
          </div>
          <div
            className="bulk-branch-dialog__hint"
            role="status"
            title={summary}
          >
            {summary}
          </div>
          <div className="bulk-branch-dialog__summary">
            <span>Repositories</span>
            <span>Planned changes</span>
          </div>
          <div className="bulk-branch-dialog__repositories">
            <ul
              className="bulk-branch-dialog__results"
              aria-label="Repository results"
            >
              {repositories.map(repository => {
                const index = rowIndices.get(cacheKey(repository))
                const row = index === undefined ? undefined : rows[index]
                const plan = index === undefined ? undefined : plans[index]
                const result = reportsById.get(repository.id)
                const action =
                  result?.status ??
                  (loading
                    ? 'Checking...'
                    : !name
                    ? ''
                    : plan?.blocker
                    ? 'Blocked'
                    : plan?.already
                    ? 'Already on branch'
                    : !plan?.branch
                    ? 'Create & switch'
                    : 'Switch')
                const detail =
                  result?.message ||
                  (plan?.blocker && (name || !row?.status?.exists)
                    ? plan.blocker
                    : plan?.dirty
                    ? 'Uncommitted changes'
                    : '')
                const path = row
                  ? currentBranchLabel(row) +
                    (name && !plan?.already ? ' \u2192 ' + name : '')
                  : 'Loading...'
                return (
                  <li key={repository.id} data-status={result?.status}>
                    <Octicon symbol={repositoryIcon(repository.id)} />
                    <span title={repository.name}>{repository.name}</span>
                    <span className="bulk-branch-dialog__current">
                      {action}
                    </span>
                    <small title={path}>{path}</small>
                    <small
                      title={detail}
                      className={plan?.dirty ? 'dirty' : undefined}
                    >
                      {detail}
                    </small>
                  </li>
                )
              })}
            </ul>
          </div>
        </DialogContent>
        <DialogFooter>
          <div className="bulk-branch-dialog__status" role="status">
            {statusSummary ||
              (loading
                ? 'Checking repositories...'
                : name && alreadyOnBranch && !blocked
                ? 'No switch needed'
                : dirty
                ? dirty + ' with uncommitted changes'
                : name && !blocked
                ? repositories.length === 1
                  ? 'Repository ready'
                  : 'All repositories ready'
                : '')}
          </div>
          <div className="button-group">
            <Button type="reset" disabled={running}>
              Cancel
            </Button>
            <Button
              disabled={!canSwitch || !dirty}
              onClick={() => execute('leave')}
              tooltip="Stash edits on the current branches, then switch"
            >
              Leave changes
            </Button>
            <Button
              type="submit"
              disabled={!canSwitch}
              tooltip="Switch and bring local edits to the target branches"
            >
              {dirty
                ? 'Bring changes'
                : missing
                ? 'Create & switch'
                : 'Switch branches'}
            </Button>
          </div>
        </DialogFooter>
      </Dialog>
    )
  }

  return (
    <Dialog
      title="Create branches"
      onDismissed={() => {
        if (!runningRef.current) {
          onDismissed()
        }
      }}
      onSubmit={submit}
      className={`bulk-branch-dialog bulk-branch-dialog--${mode}`}
    >
      <DialogContent>
        <div className="bulk-branch-dialog__summary">
          {repositories.length} selected{' '}
          {repositories.length === 1 ? 'repository' : 'repositories'}
          <span role="status">
            {loading
              ? 'Loading branches...'
              : repositories.length === 0
              ? 'No repositories selected'
              : rows.some(row => !row.status?.exists)
              ? 'Some repositories unavailable'
              : 'Branches loaded'}
          </span>
        </div>
        <>
          <TextBox
            label="Branch name"
            placeholder="New branch name"
            value={name}
            onValueChanged={changeName}
            disabled={running}
            autoFocus={true}
          />
          {name.length > 0 && nameError && (
            <div className="bulk-branch-dialog__error" role="alert">
              {nameError}
            </div>
          )}
        </>
        <FancyTextBox
          symbol={search}
          onRef={onSearchRef}
          ariaLabel="Search branches"
          placeholder="Search branches..."
          autoFocus={false}
          value={query}
          onValueChanged={setQuery}
          disabled={running || repositories.length === 0}
          displayClearButton={true}
        />
        <div className="bulk-branch-dialog__branch-picker">
          <label htmlFor="forkaround-bulk-branch-picker">Base branch</label>
          <div className="bulk-branch-dialog__branch-list" aria-busy={loading}>
            <select
              id="forkaround-bulk-branch-picker"
              size={7}
              value={ref}
              onChange={changeRef}
              disabled={running || rows.length === 0}
            >
              <option value="">{"Use each repository's current commit"}</option>
              {branchOptions}
            </select>
            {loading && rows.length === 0 && (
              <div className="bulk-branch-dialog__skeleton" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
            )}
          </div>
          <div className="bulk-branch-dialog__hint" role="status">
            {loading
              ? 'Validating repository availability...'
              : repositories.length === 0
              ? 'No repositories selected'
              : !hasMatches
              ? query
                ? 'No matching branches'
                : 'No common branches found'
              : `${
                  groups.commonLocal.length + groups.commonRemote.length
                } common branches available`}
          </div>
        </div>
        <Checkbox
          label="Create and switch to the new branch"
          value={switchAfter ? CheckboxValue.On : CheckboxValue.Off}
          onChange={changeSwitch}
          disabled={running}
        />
        <Checkbox
          label={'Show other branches and allow compatible repositories only'}
          value={partial ? CheckboxValue.On : CheckboxValue.Off}
          onChange={changePartial}
          disabled={running || repositories.length === 0}
        />
        <div className="bulk-branch-dialog__repositories">
          <div className="bulk-branch-dialog__section-heading">
            <span>Repositories</span>
            <div className="bulk-branch-dialog__secondary-actions">
              <Button
                type="button"
                size="small"
                onClick={reload}
                disabled={running || loading}
              >
                <Octicon symbol={sync} /> Refresh
              </Button>
              <Button
                type="button"
                size="small"
                disabled={!hasRetry || running || loading}
                className={hasRetry ? undefined : 'bulk-branch-dialog__hidden'}
                onClick={retry}
              >
                {retryLabel}
              </Button>
            </div>
          </div>
          <ul
            className="bulk-branch-dialog__results"
            aria-label="Repository results"
          >
            {repositories.map(repository => {
              const rowIndex = rowIndices.get(cacheKey(repository))
              const row = rowIndex === undefined ? undefined : rows[rowIndex]
              const result = reportsById.get(repository.id)
              const blocker =
                rowIndex === undefined ? undefined : validations[rowIndex]
              const status =
                result?.status ??
                (loading ? 'Pending' : blocker ? 'Skipped' : 'Successful')
              const symbol =
                status === 'Failed'
                  ? xCircle
                  : status === 'Skipped'
                  ? alert
                  : status === 'Processing' ||
                    status === 'Pending' ||
                    status === 'Cancelled'
                  ? clock
                  : checkCircle
              const message = result
                ? result.message || result.status
                : loading
                ? 'Checking repository...'
                : blocker ?? 'Ready to create'
              const current = row ? currentBranchLabel(row) : '...'
              return (
                <li key={cacheKey(repository)} data-status={status}>
                  <strong title={repository.name}>
                    <Octicon symbol={symbol} /> {repository.name}
                  </strong>
                  <span className="bulk-branch-dialog__current" title={current}>
                    {current}
                  </span>
                  <small title={message}>{message}</small>
                </li>
              )
            })}
          </ul>
        </div>
        <div className="bulk-branch-dialog__status" role="status">
          {statusSummary ||
            (loading
              ? ''
              : `${validCount} ready - ${rows.length - validCount} blocked`)}
        </div>
      </DialogContent>
      <DialogFooter>
        <OkCancelButtonGroup
          okButtonText={'Create'}
          okButtonDisabled={!ready}
          cancelButtonText={running ? 'Cancel remaining' : 'Close'}
          onCancelButtonClick={running ? stop : undefined}
        />
      </DialogFooter>
    </Dialog>
  )
}
