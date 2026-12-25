import * as React from 'react'
import type { Repository } from '../../../models/repository'
import { PopupType } from '../../../models/popup'
import { getStatus } from '../../../lib/git/status'
import { ToolbarButton } from '../../toolbar/button'
import { gitBranch } from '../../octicons/octicons.generated'
import { repositorySelection } from '../selection/selection-store'
import { useRepositorySelection } from '../selection/use-selection'
import { scopeRepositories } from '../selection/selection-utils'
import type { TabDispatcher } from '../tab-sync'
import { mapBranchRepositories } from './branch-service'
import {
  getBranchStateRevision,
  subscribeBranchState,
} from './branch-events'

type CheckedOutState =
  | { readonly kind: 'branch'; readonly name: string }
  | { readonly kind: 'detached' }
  | { readonly kind: 'unborn' }
  | { readonly kind: 'unavailable' }

type LabelState =
  | { readonly key: string; readonly loading: true }
  | {
      readonly key: string
      readonly loading: false
      readonly label: string
    }

async function readCheckedOutState(
  repository: Repository
): Promise<CheckedOutState> {
  if (repository.missing) {
    return { kind: 'unavailable' }
  }
  try {
    const status = await getStatus(repository)
    if (!status?.exists) {
      return { kind: 'unavailable' }
    }
    if (!status.currentTip) {
      return { kind: 'unborn' }
    }
    if (!status.currentBranch) {
      return { kind: 'detached' }
    }
    return { kind: 'branch', name: status.currentBranch }
  } catch {
    return { kind: 'unavailable' }
  }
}

function summarizeCheckedOutStates(
  states: ReadonlyArray<CheckedOutState>
): string {
  const first = states[0]
  if (!first) {
    return 'Select repositories'
  }
  if (
    first.kind === 'branch' &&
    states.every(
      state => state.kind === 'branch' && state.name === first.name
    )
  ) {
    return first.name
  }
  if (states.every(state => state.kind === 'unavailable')) {
    return 'Unavailable'
  }
  if (states.every(state => state.kind === 'detached')) {
    return 'Detached HEAD'
  }
  if (states.every(state => state.kind === 'unborn')) {
    return 'No commits yet'
  }
  return 'Mixed branches'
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
  const [label, setLabel] = React.useState<LabelState>({
    key: '',
    loading: true,
  })
  const [eventRevision, setEventRevision] = React.useState(
    getBranchStateRevision
  )
  React.useEffect(
    () =>
      subscribeBranchState(() =>
        setEventRevision(getBranchStateRevision())
      ),
    []
  )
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
      setLabel({ key: targetKey, loading: false, label: 'Select repositories' })
      return
    }
    setLabel({ key: targetKey, loading: true })
    const read = async () => {
      const states = await mapBranchRepositories(snapshot, repository =>
        readCheckedOutState(repository)
      )
      if (!stale) {
        setLabel({
          key: targetKey,
          loading: false,
          label: summarizeCheckedOutStates(states),
        })
      }
    }
    void read()
    return () => {
      stale = true
    }
  }, [targetKey, branchRefreshKey, eventRevision])
  const switchBranch = React.useCallback(() => {
    const snapshot = scopeRepositories(
      'selected',
      repositories,
      undefined,
      repositorySelection.snapshot()
    )
    if (snapshot.length && !unavailable) {
      void dispatcher.showPopup?.({
        type: PopupType.ForkAroundBulkBranches,
        repositories: snapshot,
        mode: 'switch',
      })
    }
  }, [repositories, unavailable, dispatcher])
  const baseTitle =
    targets.length === 0
      ? 'Select repositories'
      : label.key !== targetKey || label.loading
      ? 'Loading...'
      : label.label
  const title =
    targets.length > 1 ? `${baseTitle} (${targets.length})` : baseTitle
  const selectionLabel =
    targets.length === 0
      ? 'Switch branches, no repositories selected'
      : `Switch branches for ${targets.length} selected ${
          targets.length === 1 ? 'repository' : 'repositories'
        }`
  return (
    <ToolbarButton
      className="repository-tabs__branch"
      title={title}
      icon={gitBranch}
      tooltip={
        targets.length > 0
          ? `Switch branches in ${targets.length} selected ${
              targets.length === 1 ? 'repository' : 'repositories'
            }`
          : 'Select repositories with Ctrl+Click or Shift+Click'
      }
      ariaLabel={selectionLabel}
      disabled={unavailable}
      onClick={switchBranch}
    />
  )
}
