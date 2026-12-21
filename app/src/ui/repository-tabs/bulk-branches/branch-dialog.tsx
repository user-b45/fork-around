import * as React from 'react'
import type { Repository } from '../../../models/repository'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  OkCancelButtonGroup,
} from '../../dialog'
import { Button } from '../../lib/button'
import type { TabDispatcher } from '../tab-sync'
import { groupBranchAvailability } from './branch-preflight'
import { TextBox } from '../../lib/text-box'
import { FancyTextBox } from '../../lib/fancy-text-box'
import { Checkbox, CheckboxValue } from '../../lib/checkbox'
import { search } from '../../octicons/octicons.generated'
import {
  BranchReport,
  BranchRepository,
  BranchRequest,
  executeBranchRequest,
  readBranchRepository,
  validateRequest,
} from './branch-service'

interface IProps {
  readonly repositories: ReadonlyArray<Repository>
  readonly mode: 'switch' | 'create'
  readonly dispatcher: TabDispatcher
  readonly onDismissed: () => void
}

export function BulkBranchDialog({
  repositories,
  mode,
  dispatcher,
  onDismissed,
}: IProps) {
  const [rows, setRows] = React.useState<ReadonlyArray<BranchRepository>>([])
  const [query, setQuery] = React.useState('')
  const [ref, setRef] = React.useState('')
  const [name, setName] = React.useState('')
  const [switchAfter, setSwitchAfter] = React.useState(true)
  const [partial, setPartial] = React.useState(false)
  const [reports, setReports] = React.useState<ReadonlyArray<BranchReport>>([])
  const [running, setRunning] = React.useState(false)
  const [loading, setLoading] = React.useState(true)
  const cancelled = React.useRef(false)
  const searchBox = React.useRef<TextBox | null>(null)
  const didFocusSearch = React.useRef(false)
  const onSearchRef = React.useCallback((textbox: TextBox) => {
    searchBox.current = textbox
  }, [])
  React.useEffect(() => {
    if (mode === 'switch' && !loading && !didFocusSearch.current) {
      didFocusSearch.current = true
      searchBox.current?.focus()
    }
  }, [loading, mode])
  const refresh = React.useCallback(async () => {
    setLoading(true)
    const loaded = []
    for (const repository of repositories) {
      loaded.push(await readBranchRepository(repository))
    }
    setRows(loaded)
    setLoading(false)
  }, [repositories])
  React.useEffect(() => {
    void refresh()
  }, [refresh])
  const request: BranchRequest = { mode, ref, name, switchAfter }
  const groups = groupBranchAvailability(rows.map(row => row.branches))
  const matches = (option: { readonly ref: string }) =>
    option.ref.toLowerCase().includes(query.toLowerCase()) || option.ref === ref
  const commonLocal = groups.commonLocal.filter(matches)
  const commonRemote = groups.commonRemote.filter(matches)
  const partialBranches = partial ? groups.partial.filter(matches) : []
  const hasMatches =
    commonLocal.length + commonRemote.length + partialBranches.length > 0
  const invalid = rows.some(row => validateRequest(row, request))
  const ready =
    !loading &&
    !running &&
    rows.length > 0 &&
    (mode === 'create' ? name.trim().length > 0 : !!ref) &&
    (!invalid || partial) &&
    rows.some(row => !validateRequest(row, request))
  const run = React.useCallback(
    async (targets: ReadonlyArray<Repository>) => {
      cancelled.current = false
      setRunning(true)
      setReports(previous => [
        ...previous.filter(
          report => !targets.some(repo => repo.id === report.id)
        ),
        ...targets.map(repository => ({
          id: repository.id,
          status: 'Pending' as const,
          message: '',
        })),
      ])
      try {
        await executeBranchRequest(
          targets,
          request,
          dispatcher,
          () => cancelled.current,
          result =>
            setReports(previous =>
              previous.map(item => (item.id === result.id ? result : item))
            )
        )
      } finally {
        await refresh()
        setRunning(false)
      }
    },
    [request, dispatcher, refresh]
  )
  const submit = React.useCallback(() => {
    if (ready) {
      void run(repositories)
    }
  }, [ready, run, repositories])
  const retry = React.useCallback(() => {
    void run(
      repositories.filter(repo =>
        reports.some(
          report => report.id === repo.id && report.status === 'Failed'
        )
      )
    )
  }, [run, repositories, reports])
  const stop = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault()
      cancelled.current = true
    },
    []
  )
  const changeRef = React.useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) =>
      setRef(event.currentTarget.value),
    []
  )
  const changeSwitch = React.useCallback(
    (event: React.FormEvent<HTMLInputElement>) =>
      setSwitchAfter(event.currentTarget.checked),
    []
  )
  const changePartial = React.useCallback(
    (event: React.FormEvent<HTMLInputElement>) => {
      const checked = event.currentTarget.checked
      setPartial(checked)
      if (!checked && groups.partial.some(option => option.ref === ref)) {
        setRef('')
      }
    },
    [groups.partial, ref]
  )
  const reload = React.useCallback(() => {
    void refresh()
  }, [refresh])
  return (
    <Dialog
      title={mode === 'create' ? 'Create branches' : 'Switch branches'}
      onDismissed={onDismissed}
      dismissDisabled={running}
      onSubmit={submit}
      className="bulk-branch-dialog"
    >
      <DialogContent>
        <div className="bulk-branch-dialog__summary">
          {repositories.length} selected{' '}
          {repositories.length === 1 ? 'repository' : 'repositories'}
        </div>
        {mode === 'create' && (
          <TextBox
            label="Branch name"
            placeholder="New branch name"
            value={name}
            onValueChanged={setName}
            disabled={running}
            autoFocus={true}
          />
        )}
        <FancyTextBox
          symbol={search}
          onRef={onSearchRef}
          ariaLabel="Search branches"
          placeholder="Filter branches"
          value={query}
          onValueChanged={setQuery}
          disabled={running || loading}
          displayClearButton={true}
        />
        <div className="bulk-branch-dialog__branch-picker">
          <label htmlFor="forkaround-bulk-branch-picker">
            {mode === 'create' ? 'Base branch' : 'Switch to branch'}
          </label>
          <select
            id="forkaround-bulk-branch-picker"
            size={7}
            value={ref}
            onChange={changeRef}
            disabled={running || loading}
          >
            <option value="" disabled={mode === 'switch'}>
              {mode === 'create'
                ? "Use each repository's current branch"
                : 'Choose a branch'}
            </option>
            {commonLocal.length > 0 && (
              <optgroup label="Common local branches">
                {commonLocal.map(option => (
                  <option key={option.ref} value={option.ref}>
                    {option.ref.substring('refs/heads/'.length)}
                  </option>
                ))}
              </optgroup>
            )}
            {commonRemote.length > 0 && (
              <optgroup label="Common remote branches">
                {commonRemote.map(option => (
                  <option key={option.ref} value={option.ref}>
                    {option.ref.substring('refs/remotes/'.length)}
                  </option>
                ))}
              </optgroup>
            )}
            {partialBranches.length > 0 && (
              <optgroup label="Available in some repositories">
                {partialBranches.map(option => (
                  <option key={option.ref} value={option.ref}>
                    {option.ref.replace(/^refs\/(heads|remotes)\//, '')} (
                    {option.count}/{repositories.length})
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          {loading ? (
            <div className="bulk-branch-dialog__hint">
              Loading branch lists...
            </div>
          ) : (
            !hasMatches && (
              <div className="bulk-branch-dialog__hint">
                {query ? 'No matching branches' : 'No common branches found'}
              </div>
            )
          )}
        </div>
        {mode === 'create' && (
          <Checkbox
            label="Create and switch to the new branch"
            value={switchAfter ? CheckboxValue.On : CheckboxValue.Off}
            onChange={changeSwitch}
            disabled={running}
          />
        )}
        <Checkbox
          label="Show other branches and allow compatible repositories only"
          value={partial ? CheckboxValue.On : CheckboxValue.Off}
          onChange={changePartial}
          disabled={running || loading}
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
                Refresh
              </Button>
              {reports.some(report => report.status === 'Failed') && (
                <Button
                  type="button"
                  size="small"
                  disabled={running || loading}
                  onClick={retry}
                >
                  Retry failed
                </Button>
              )}
            </div>
          </div>
          <ul className="bulk-branch-dialog__results">
            {rows.map(row => {
              const result = reports.find(item => item.id === row.repository.id)
              const message = result
                ? result.status + ': ' + result.message
                : (mode === 'switch' && !ref) ||
                  (mode === 'create' && !name.trim())
                ? row.blocker ?? 'Choose a branch'
                : validateRequest(row, request) ?? 'Ready'
              return (
                <li key={row.repository.id}>
                  <strong>{row.repository.name}</strong>
                  <span className="bulk-branch-dialog__current">
                    {row.status?.currentBranch ?? 'Detached / unavailable'}
                  </span>
                  <small>{message}</small>
                </li>
              )
            })}
          </ul>
        </div>
      </DialogContent>
      <DialogFooter>
        <OkCancelButtonGroup
          okButtonText={mode === 'create' ? 'Create' : 'Switch'}
          okButtonDisabled={!ready}
          cancelButtonText={running ? 'Cancel remaining' : 'Close'}
          onCancelButtonClick={running ? stop : undefined}
        />
      </DialogFooter>
    </Dialog>
  )
}
