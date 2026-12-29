import * as React from 'react'
import { TooltippedContent } from '../lib/tooltipped-content'

import { Commit, CommitOneLine, ICommitContext } from '../../models/commit'
import {
  HistoryTabMode,
  ICompareState,
  ICompareBranch,
  ComparisonMode,
  IDisplayHistory,
} from '../../lib/app-state'
import { revRange } from '../../lib/git/rev-list'
import { CommitList } from './commit-list'
import { Repository } from '../../models/repository'
import { Branch } from '../../models/branch'
import { defaultErrorHandler, Dispatcher } from '../dispatcher'
import { ThrottledScheduler } from '../lib/throttled-scheduler'
import { BranchList } from '../branches'
import { TextBox } from '../lib/text-box'
import { IBranchListItem } from '../branches/group-branches'
import { TabBar } from '../tab-bar'
import { CompareBranchListItem } from './compare-branch-list-item'
import { Octicon } from '../octicons'
import { Button } from '../lib/button'
import { FancyTextBox } from '../lib/fancy-text-box'
import * as octicons from '../octicons/octicons.generated'
import { SelectionSource } from '../lib/filter-list'
import { IMatches } from '../../lib/fuzzy-find'
import { Ref } from '../lib/ref'
import { MergeCallToActionWithConflicts } from './merge-call-to-action-with-conflicts'
import { AheadBehindStore } from '../../lib/stores/ahead-behind-store'
import { DragType } from '../../models/drag-drop'
import { PopupType } from '../../models/popup'
import { getUniqueCoauthorsAsAuthors } from '../../lib/unique-coauthors-as-authors'
import { getSquashedCommitDescription } from '../../lib/squash/squashed-commit-description'
import { doMergeCommitsExistAfterCommit } from '../../lib/git'
import { KeyboardInsertionData } from '../lib/list'
import { Account } from '../../models/account'
import { Emoji } from '../../lib/emoji'
import { formatNumber } from '../../lib/format-number'

interface ICompareSidebarProps {
  readonly authorEmail?: string
  readonly allBranches: ReadonlyArray<Branch>
  readonly repository: Repository
  readonly isLocalRepository: boolean
  readonly compareState: ICompareState
  readonly emoji: Map<string, Emoji>
  readonly commitLookup: Map<string, Commit>
  readonly localCommitSHAs: ReadonlyArray<string>
  readonly askForConfirmationOnCheckoutCommit: boolean
  readonly dispatcher: Dispatcher
  readonly currentBranch: Branch | null
  readonly selectedCommitShas: ReadonlyArray<string>
  readonly onRevertCommit: (commit: Commit) => void
  readonly onAmendCommit: (commit: Commit, isLocalCommit: boolean) => void
  readonly onViewCommitOnGitHub: (sha: string) => void
  readonly onCompareListScrolled: (scrollTop: number) => void
  readonly onCherryPick: (
    repository: Repository,
    commits: ReadonlyArray<CommitOneLine>
  ) => void
  readonly compareListScrollTop?: number
  readonly localTags: Map<string, string> | null
  readonly tagsToPush: ReadonlyArray<string> | null
  readonly aheadBehindStore: AheadBehindStore
  readonly isMultiCommitOperationInProgress?: boolean
  /** Whether assisted execution or retained recovery locks this repository. */
  readonly isAssistedCommitRepositoryLocked: boolean
  readonly shasToHighlight: ReadonlyArray<string>
  readonly accounts: ReadonlyArray<Account>
  readonly preferAbsoluteDates: boolean
}
interface ICompareSidebarState {
  readonly mode: 'search' | 'browse' | 'compare'
  readonly query: string
  readonly viewedRef: string | null
  readonly results: ReadonlyArray<string>
  readonly loading: boolean
  readonly error: string | null
  /**
   * This branch should only be used when tracking interactions that the user is performing.
   *
   * For all other cases, use the prop
   */
  readonly focusedBranch: Branch | null

  /** Data to be reordered via keyboard */
  readonly keyboardReorderData?: KeyboardInsertionData
}

/** If we're within this many rows from the bottom, load the next history batch. */
const CloseToBottomThreshold = 10

export class CompareSidebar extends React.Component<
  ICompareSidebarProps,
  ICompareSidebarState
> {
  private textbox: TextBox | null = null
  private readonly loadChangedFilesScheduler = new ThrottledScheduler(200)
  private branchList: BranchList | null = null
  private commitListRef = React.createRef<CommitList>()
  private loadingMoreCommitsPromise: Promise<void> | null = null
  private resultCount = 0
  private generation = 0
  private offset = 0
  private more = false
  private readonly searchScheduler = new ThrottledScheduler(250)

  public constructor(props: ICompareSidebarProps) {
    super(props)

    this.state = {
      focusedBranch: null,
      mode: props.compareState.showBranchList ? 'compare' : 'search',
      query: '',
      viewedRef: null,
      results: [],
      loading: false,
      error: null,
    }
  }

  public componentWillReceiveProps(nextProps: ICompareSidebarProps) {
    if (
      nextProps.compareState.showBranchList !==
      this.props.compareState.showBranchList
    ) {
      if (!nextProps.compareState.showBranchList) {
        this.setState({ mode: 'search' })
      } else if (this.state.mode === 'search') {
        this.setState({ mode: 'compare' }, () => this.textbox?.focus())
      }
    }
    const newFormState = nextProps.compareState.formState
    const oldFormState = this.props.compareState.formState

    if (
      newFormState.kind !== oldFormState.kind &&
      newFormState.kind === HistoryTabMode.History
    ) {
      this.setState({
        focusedBranch: null,
      })
      return
    }

    if (
      newFormState.kind !== HistoryTabMode.History &&
      oldFormState.kind !== HistoryTabMode.History
    ) {
      const oldBranch = oldFormState.comparisonBranch
      const newBranch = newFormState.comparisonBranch

      if (oldBranch.name !== newBranch.name) {
        // ensure the focused branch is in sync with the chosen branch
        this.setState({
          focusedBranch: newBranch,
        })
      }
    }
  }

  private revision(props: ICompareSidebarProps, state: ICompareSidebarState) {
    if (state.viewedRef) {
      return props.allBranches.find(branch => branch.ref === state.viewedRef)
        ?.tip.sha
    }
    if (!state.query.trim()) {
      return null
    }
    const current =
      props.currentBranch?.tip.sha ?? props.compareState.tip ?? 'HEAD'
    const form = props.compareState.formState
    if (form.kind === HistoryTabMode.History) {
      return current
    }
    const other = form.comparisonBranch.tip.sha
    return form.comparisonMode === ComparisonMode.Ahead
      ? revRange(other, current)
      : revRange(current, other)
  }

  public componentDidMount() {
    document.addEventListener('find-text', this.findText, true)
  }

  private findText = (event: Event) => {
    if (
      document.querySelector('dialog[open]') ||
      (event.target instanceof Element &&
        event.target.closest(
          '.side-by-side-diff, .diff-search, .commit-file-search'
        ))
    ) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    this.closeSelector()
  }

  public componentDidUpdate(
    prevProps: ICompareSidebarProps,
    prevState: ICompareSidebarState
  ) {
    const revision = this.revision(this.props, this.state)
    if (
      prevState.query === this.state.query &&
      prevState.viewedRef === this.state.viewedRef &&
      revision === this.revision(prevProps, prevState)
    ) {
      return
    }
    this.generation++
    this.searchScheduler.clear()
    this.loadChangedFilesScheduler.clear()
    this.more = false
    this.offset = 0
    this.setState({
      results: [],
      loading: !!revision,
      error: revision === undefined ? 'Branch no longer available' : null,
    })
    if (!revision) {
      this.selectFirst(
        revision === null ? this.props.compareState.commitSHAs : []
      )
      return
    }
    this.selectFirst([])
    if (this.state.query.trim()) {
      this.searchScheduler.queue(this.loadPage)
    } else {
      void this.loadPage()
    }
  }

  private selectFirst(shas: ReadonlyArray<string>) {
    const { dispatcher, repository } = this.props
    dispatcher.changeCommitSelection(repository, shas.slice(0, 1), true)
    if (shas.length) {
      void dispatcher.loadChangedFilesForCurrentSelection(repository)
    }
  }

  private loadPage = async () => {
    const revision = this.revision(this.props, this.state)
    if (!revision) {
      return
    }
    const generation = this.generation
    const stale = () => generation !== this.generation
    const offset = this.offset
    this.more = false
    this.setState({ loading: true })
    try {
      const page = await this.props.dispatcher.loadHistoryPage(
        this.props.repository,
        revision,
        this.state.query,
        offset,
        stale
      )
      if (stale()) {
        return
      }
      this.offset = page.offset
      this.more = page.more
      this.setState({
        results: offset ? [...this.state.results, ...page.shas] : page.shas,
        loading: false,
      })
      if (!offset) {
        this.selectFirst(page.shas)
      }
    } catch (error) {
      if (stale()) {
        return
      }
      this.setState({
        loading: false,
        error: error instanceof Error ? error.message : String(error),
      })
      if (!offset) {
        this.selectFirst([])
      }
    }
  }

  public focusHistory() {
    this.commitListRef.current?.focus()
  }

  public componentWillMount() {
    this.props.dispatcher.initializeCompare(this.props.repository)
  }

  public componentWillUnmount() {
    document.removeEventListener('find-text', this.findText, true)
    this.generation++
    this.searchScheduler.clear()
    this.loadChangedFilesScheduler.clear()
    this.textbox = null

    // by hiding the branch list here when the component is torn down
    // we ensure any ahead/behind computation work is discarded
    this.props.dispatcher.updateCompareForm(this.props.repository, {
      showBranchList: false,
    })
  }

  public render() {
    const { filterText, formState } = this.props.compareState
    const { mode, query, viewedRef, error, loading } = this.state
    const searching = mode === 'search'
    const viewed = viewedRef
      ? this.props.allBranches.find(branch => branch.ref === viewedRef)
      : undefined
    const scope = viewedRef
      ? viewed?.name ?? viewedRef
      : formState.kind === HistoryTabMode.Compare
      ? (this.props.currentBranch?.name ?? 'HEAD') +
        ' \u2194 ' +
        formState.comparisonBranch.name
      : null
    const placeholder = searching
      ? 'Search commits'
      : mode === 'browse'
      ? 'Browse branch history'
      : 'Compare branches'
    return (
      <div id="compare-view" role="tabpanel" aria-labelledby="history-tab">
        <div className="compare-form">
          <FancyTextBox
            ariaLabel={placeholder}
            symbol={
              searching
                ? octicons.search
                : mode === 'browse'
                ? octicons.gitBranch
                : octicons.gitCompare
            }
            displayClearButton={!searching}
            placeholder={placeholder}
            value={searching ? query : filterText}
            onRef={this.onTextBoxRef}
            onValueChanged={
              searching ? this.changeQuery : this.onBranchFilterTextChanged
            }
            onKeyDown={searching ? undefined : this.onBranchFilterKeyDown}
            type={searching ? 'search' : 'text'}
          />
          <div
            className="history-modes"
            role="group"
            aria-label="History modes"
          >
            <Button
              ariaLabel="Browse branch history"
              tooltip="Browse branch history"
              ariaPressed={mode === 'browse'}
              onClick={this.browse}
            >
              <Octicon symbol={octicons.gitBranch} />
            </Button>
            <Button
              ariaLabel="Compare branches"
              tooltip="Compare branches"
              ariaPressed={mode === 'compare'}
              onClick={this.compare}
            >
              <Octicon symbol={octicons.gitCompare} />
            </Button>
          </div>
          {scope && (
            <div className="history-scope">
              <TooltippedContent tooltip={scope}>{scope}</TooltippedContent>
              <Button
                ariaLabel="Reset history scope"
                tooltip="Reset history scope"
                onClick={this.resetScope}
              >
                <Octicon symbol={octicons.x} />
              </Button>
            </div>
          )}
        </div>
        {searching && (loading || error) && (
          <div className="history-feedback" role="status">
            <TooltippedContent tooltip={error ?? undefined}>
              {error ?? 'Loading commits...'}
            </TooltippedContent>
          </div>
        )}
        {searching ? this.renderCommits() : this.renderFilterList()}
      </div>
    )
  }

  private changeQuery = (query: string) => this.setState({ query })
  private browse = () => this.openSelector('browse')
  private compare = () => this.openSelector('compare')
  private openSelector(mode: 'browse' | 'compare') {
    if (this.state.mode === mode) {
      this.closeSelector()
      return
    }
    this.setState({ mode, focusedBranch: null }, () => {
      this.textbox?.focus()
      this.props.dispatcher.updateCompareForm(this.props.repository, {
        filterText: '',
        showBranchList: true,
      })
    })
  }

  private closeSelector = () => {
    this.setState({ mode: 'search', focusedBranch: null }, () =>
      this.textbox?.focus()
    )
    this.props.dispatcher.updateCompareForm(this.props.repository, {
      filterText: '',
      showBranchList: false,
    })
  }

  private resetScope = () => {
    this.setState({ viewedRef: null })
    this.closeSelector()
    this.viewHistoryForBranch()
  }

  private onBranchesListRef = (branchList: BranchList | null) => {
    this.branchList = branchList
  }

  private renderCommits() {
    const formState = this.props.compareState.formState
    return (
      <div className="compare-commit-list">
        {this.state.viewedRef || formState.kind === HistoryTabMode.History
          ? this.renderCommitList()
          : this.renderTabBar(formState)}
      </div>
    )
  }

  private filterListResultsChanged = (resultCount: number) => {
    this.resultCount = resultCount
  }

  private viewHistoryForBranch = () => {
    this.props.dispatcher.executeCompare(this.props.repository, {
      kind: HistoryTabMode.History,
    })

    this.props.dispatcher.updateCompareForm(this.props.repository, {
      showBranchList: false,
    })
  }

  private renderCommitList() {
    const { formState, commitSHAs } = this.props.compareState
    const { currentBranch } = this.props
    const sourceRef =
      this.state.viewedRef ??
      (formState.kind === HistoryTabMode.Compare &&
      formState.comparisonMode === ComparisonMode.Behind
        ? formState.comparisonBranch.ref
        : currentBranch?.ref)

    const scoped = this.revision(this.props, this.state) !== null
    const regular = !scoped && formState.kind === HistoryTabMode.History
    let emptyListMessage: string | JSX.Element
    if (scoped) {
      emptyListMessage =
        this.state.loading || this.state.error ? '' : 'No matching commits'
    } else if (formState.kind === HistoryTabMode.History) {
      emptyListMessage = 'No history'
    } else {
      const currentlyComparedBranchName = formState.comparisonBranch.name

      emptyListMessage =
        formState.comparisonMode === ComparisonMode.Ahead ? (
          <p>
            The compared branch (<Ref>{currentlyComparedBranchName}</Ref>) is up
            to date with your branch
          </p>
        ) : (
          <p>
            Your branch is up to date with the compared branch (
            <Ref>{currentlyComparedBranchName}</Ref>)
          </p>
        )
    }

    return (
      <CommitList
        key={this.state.viewedRef ?? 'history'}
        authorEmail={this.props.authorEmail}
        cherryPickDestination={
          sourceRef !== currentBranch?.ref ? currentBranch?.name : undefined
        }
        onCherryPickToCurrent={this.onCherryPickToCurrent}
        ref={this.commitListRef}
        gitHubRepository={this.props.repository.gitHubRepository}
        isLocalRepository={this.props.isLocalRepository}
        commitLookup={this.props.commitLookup}
        commitSHAs={scoped ? this.state.results : commitSHAs}
        selectedSHAs={this.props.selectedCommitShas}
        shasToHighlight={this.props.shasToHighlight}
        localCommitSHAs={this.props.localCommitSHAs}
        canResetToCommits={regular}
        canUndoCommits={regular}
        canAmendCommits={regular}
        emoji={this.props.emoji}
        reorderingEnabled={regular}
        onViewCommitOnGitHub={this.props.onViewCommitOnGitHub}
        onUndoCommit={this.onUndoCommit}
        onResetToCommit={this.onResetToCommit}
        onRevertCommit={
          !this.state.viewedRef &&
          ableToRevertCommit(this.props.compareState.formState)
            ? this.props.onRevertCommit
            : undefined
        }
        onAmendCommit={this.props.onAmendCommit}
        onCommitsSelected={this.onCommitsSelected}
        onScroll={this.onScroll}
        onCreateBranch={this.onCreateBranch}
        onCheckoutCommit={this.onCheckoutCommit}
        onCreateTag={this.onCreateTag}
        onDeleteTag={this.onDeleteTag}
        onCherryPick={this.props.currentBranch ? this.onCherryPick : undefined}
        onDropCommitInsertion={this.onDropCommitInsertion}
        onKeyboardReorder={this.onKeyboardReorder}
        onCancelKeyboardReorder={this.onCancelKeyboardReorder}
        onSquash={this.onSquash}
        emptyListMessage={emptyListMessage}
        onCompareListScrolled={
          scoped ? undefined : this.props.onCompareListScrolled
        }
        compareListScrollTop={
          scoped ? undefined : this.props.compareListScrollTop
        }
        tagsToPush={this.props.tagsToPush ?? []}
        onRenderCommitDragElement={this.onRenderCommitDragElement}
        onRemoveCommitDragElement={this.onRemoveCommitDragElement}
        disableReordering={!regular}
        disableSquashing={!regular}
        isMultiCommitOperationInProgress={
          this.props.isMultiCommitOperationInProgress
        }
        isAssistedCommitRepositoryLocked={
          this.props.isAssistedCommitRepositoryLocked
        }
        keyboardReorderData={this.state.keyboardReorderData}
        accounts={this.props.accounts}
        preferAbsoluteDates={this.props.preferAbsoluteDates}
      />
    )
  }

  private onCancelKeyboardReorder = () => {
    this.setState({ keyboardReorderData: undefined })
  }

  private onDropCommitInsertion = async (
    baseCommit: Commit | null,
    commitsToInsert: ReadonlyArray<Commit>,
    lastRetainedCommitRef: string | null
  ) => {
    this.setState({ keyboardReorderData: undefined })

    if (
      await doMergeCommitsExistAfterCommit(
        this.props.repository,
        lastRetainedCommitRef
      )
    ) {
      defaultErrorHandler(
        new Error(
          `Unable to reorder. Reordering replays all commits up to the last one required for the reorder. A merge commit cannot exist among those commits.`
        ),
        this.props.dispatcher
      )
      return
    }

    return this.props.dispatcher.reorderCommits(
      this.props.repository,
      commitsToInsert,
      baseCommit,
      lastRetainedCommitRef
    )
  }

  private onRenderCommitDragElement = (
    commit: Commit,
    selectedCommits: ReadonlyArray<Commit>
  ) => {
    this.props.dispatcher.setDragElement({
      type: DragType.Commit,
      commit,
      selectedCommits,
      gitHubRepository: this.props.repository.gitHubRepository,
    })
  }

  private onRemoveCommitDragElement = () => {
    this.props.dispatcher.clearDragElement()
  }

  private renderActiveTab(view: ICompareBranch) {
    return (
      <div className="compare-commit-list">
        {this.renderCommitList()}
        {view.comparisonMode === ComparisonMode.Behind
          ? this.renderMergeCallToAction(view)
          : null}
      </div>
    )
  }

  private renderFilterList() {
    const { defaultBranch, branches, recentBranches, filterText } =
      this.props.compareState

    return (
      <BranchList
        repository={this.props.repository}
        ref={this.onBranchesListRef}
        defaultBranch={defaultBranch}
        currentBranch={this.props.currentBranch}
        allBranches={
          this.state.mode === 'browse' ? this.props.allBranches : branches
        }
        recentBranches={recentBranches}
        filterText={filterText}
        textbox={this.textbox!}
        selectedBranch={this.state.focusedBranch}
        canCreateNewBranch={false}
        onSelectionChanged={this.onSelectionChanged}
        onItemClick={this.onBranchItemClicked}
        onFilterTextChanged={this.onBranchFilterTextChanged}
        renderBranch={this.renderCompareBranchListItem}
        getBranchAriaLabel={this.getBranchAriaLabel}
        onFilterListResultsChanged={this.filterListResultsChanged}
      />
    )
  }

  private renderMergeCallToAction(formState: ICompareBranch) {
    if (this.props.currentBranch == null) {
      return null
    }

    return (
      <MergeCallToActionWithConflicts
        repository={this.props.repository}
        dispatcher={this.props.dispatcher}
        mergeStatus={this.props.compareState.mergeStatus}
        currentBranch={this.props.currentBranch}
        comparisonBranch={formState.comparisonBranch}
        commitsBehind={formState.aheadBehind.behind}
      />
    )
  }

  private onTabClicked = (index: number) => {
    const formState = this.props.compareState.formState

    if (formState.kind === HistoryTabMode.History) {
      return
    }

    const comparisonMode =
      index === 0 ? ComparisonMode.Behind : ComparisonMode.Ahead
    const branch = formState.comparisonBranch

    this.props.dispatcher.executeCompare(this.props.repository, {
      kind: HistoryTabMode.Compare,
      branch,
      comparisonMode,
    })
  }

  private renderTabBar(formState: ICompareBranch) {
    const selectedTab =
      formState.comparisonMode === ComparisonMode.Behind ? 0 : 1

    return (
      <div className="compare-content">
        <TabBar selectedIndex={selectedTab} onTabClicked={this.onTabClicked}>
          <span>{`Behind (${formatNumber(
            formState.aheadBehind.behind
          )})`}</span>
          <span>{`Ahead (${formatNumber(formState.aheadBehind.ahead)})`}</span>
        </TabBar>
        {this.renderActiveTab(formState)}
      </div>
    )
  }

  private renderCompareBranchListItem = (
    item: IBranchListItem,
    matches: IMatches
  ) => {
    return (
      <CompareBranchListItem
        branch={item.branch}
        currentBranch={
          this.state.mode === 'browse' ? null : this.props.currentBranch
        }
        matches={matches}
        repository={this.props.repository}
        aheadBehindStore={this.props.aheadBehindStore}
      />
    )
  }

  private getBranchAriaLabel = (item: IBranchListItem): string => {
    return item.branch.name
  }

  private onBranchFilterKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>
  ) => {
    const key = event.key

    if (key === 'Enter') {
      if (this.resultCount === 0) {
        event.preventDefault()
        return
      }
      event.preventDefault()
      if (this.state.focusedBranch) {
        this.onBranchItemClicked(this.state.focusedBranch)
      }
    } else if (key === 'Escape') {
      event.preventDefault()
      this.closeSelector()
    } else if (key === 'ArrowDown') {
      if (this.branchList !== null) {
        this.branchList.selectNextItem(true, 'down')
      }
    } else if (key === 'ArrowUp') {
      if (this.branchList !== null) {
        this.branchList.selectNextItem(true, 'up')
      }
    }
  }

  private onCommitsSelected = (
    commits: ReadonlyArray<Commit>,
    isContiguous: boolean
  ) => {
    this.props.dispatcher.changeCommitSelection(
      this.props.repository,
      commits.map(c => c.sha),
      isContiguous &&
        (this.revision(this.props, this.state) === null || commits.length === 1)
    )

    this.loadChangedFilesScheduler.queue(() => {
      this.props.dispatcher.loadChangedFilesForCurrentSelection(
        this.props.repository
      )
    })
  }

  private onScroll = (start: number, end: number) => {
    if (this.revision(this.props, this.state) !== null) {
      if (
        this.more &&
        this.state.results.length - end <= CloseToBottomThreshold
      ) {
        void this.loadPage()
      }
      return
    }
    const compareState = this.props.compareState
    const formState = compareState.formState

    if (formState.kind === HistoryTabMode.Compare) {
      // as the app is currently comparing the current branch to some other
      // branch, everything needed should be loaded
      return
    }

    const commits = compareState.commitSHAs
    if (commits.length - end <= CloseToBottomThreshold) {
      if (this.loadingMoreCommitsPromise != null) {
        // as this callback fires for any scroll event we need to guard
        // against re-entrant calls to loadCommitBatch
        return
      }

      this.loadingMoreCommitsPromise = this.props.dispatcher
        .loadNextCommitBatch(this.props.repository)
        .then(() => {
          // deferring unsetting this flag to some time _after_ the commits
          // have been appended to prevent eagerly adding more commits due
          // to scroll events (which fire indiscriminately)
          window.setTimeout(() => {
            this.loadingMoreCommitsPromise = null
          }, 500)
        })
    }
  }

  private onBranchFilterTextChanged = (filterText: string) => {
    if (filterText.length === 0) {
      this.setState({ focusedBranch: null })
    }

    this.props.dispatcher.updateCompareForm(this.props.repository, {
      filterText,
    })
  }

  private onBranchItemClicked = (branch: Branch) => {
    const browsing = this.state.mode === 'browse'
    this.closeSelector()
    if (browsing) {
      this.setState({
        viewedRef:
          branch.ref === this.props.currentBranch?.ref ? null : branch.ref,
      })
      if (this.props.compareState.formState.kind === HistoryTabMode.Compare) {
        this.viewHistoryForBranch()
      }
      return
    }
    this.setState({ viewedRef: null })
    this.props.dispatcher.executeCompare(this.props.repository, {
      kind: HistoryTabMode.Compare,
      comparisonMode: ComparisonMode.Behind,
      branch,
    })
  }

  private onSelectionChanged = (
    branch: Branch | null,
    source: SelectionSource
  ) => {
    this.setState({
      focusedBranch: branch,
    })
  }

  private onTextBoxRef = (textbox: TextBox) => {
    this.textbox = textbox
  }

  private onCreateTag = (targetCommitSha: string) => {
    this.props.dispatcher.showCreateTagDialog(
      this.props.repository,
      targetCommitSha,
      this.props.localTags
    )
  }

  private onUndoCommit = (commit: Commit) => {
    this.props.dispatcher.undoCommit(this.props.repository, commit)
  }

  private onResetToCommit = (commit: Commit) => {
    this.props.dispatcher.resetToCommit(this.props.repository, commit)
  }

  private onCreateBranch = (commit: CommitOneLine) => {
    const { repository, dispatcher } = this.props

    dispatcher.showPopup({
      type: PopupType.CreateBranch,
      repository,
      targetCommit: commit,
    })
  }

  private onCheckoutCommit = (commit: CommitOneLine) => {
    const { repository, dispatcher, askForConfirmationOnCheckoutCommit } =
      this.props
    if (!askForConfirmationOnCheckoutCommit) {
      dispatcher.checkoutCommit(repository, commit)
    } else {
      dispatcher.showPopup({
        type: PopupType.ConfirmCheckoutCommit,
        commit: commit,
        repository,
      })
    }
  }

  private onDeleteTag = (tagName: string) => {
    this.props.dispatcher.showDeleteTagDialog(this.props.repository, tagName)
  }

  private onCherryPickToCurrent = (commits: ReadonlyArray<CommitOneLine>) => {
    const { currentBranch, dispatcher, repository } = this.props
    if (currentBranch === null) {
      return
    }

    // Aborting restores the original checkout, even when browsing another ref.
    dispatcher.incrementMetric('cherryPickViaContextMenuCount')
    void dispatcher.cherryPick(
      repository,
      currentBranch,
      commits,
      currentBranch
    )
  }

  private onCherryPick = (commits: ReadonlyArray<CommitOneLine>) => {
    this.props.onCherryPick(this.props.repository, commits)
  }

  private onKeyboardReorder = (toReorder: ReadonlyArray<Commit>) => {
    const { commitSHAs } = this.props.compareState

    this.setState({
      keyboardReorderData: {
        type: DragType.Commit,
        commits: toReorder,
        itemIndices: toReorder.map(c => commitSHAs.indexOf(c.sha)),
      },
    })
  }

  private onSquash = async (
    toSquash: ReadonlyArray<Commit>,
    squashOnto: Commit,
    lastRetainedCommitRef: string | null,
    isInvokedByContextMenu: boolean
  ) => {
    const toSquashSansSquashOnto = toSquash.filter(
      c => c.sha !== squashOnto.sha
    )

    const allCommitsInSquash = [...toSquashSansSquashOnto, squashOnto]
    const coAuthors = getUniqueCoauthorsAsAuthors(allCommitsInSquash)

    const squashedDescription = getSquashedCommitDescription(
      toSquashSansSquashOnto,
      squashOnto
    )

    if (
      await doMergeCommitsExistAfterCommit(
        this.props.repository,
        lastRetainedCommitRef
      )
    ) {
      defaultErrorHandler(
        new Error(
          `Unable to squash. Squashing replays all commits up to the last one required for the squash. A merge commit cannot exist among those commits.`
        ),
        this.props.dispatcher
      )
      return
    }

    this.props.dispatcher.recordSquashInvoked(isInvokedByContextMenu)

    this.props.dispatcher.showPopup({
      type: PopupType.CommitMessage,
      repository: this.props.repository,
      coAuthors,
      showCoAuthoredBy: coAuthors.length > 0,
      commitMessage: {
        summary: squashOnto.summary,
        description: squashedDescription,
        timestamp: Date.now(),
      },
      dialogTitle: `Squash ${allCommitsInSquash.length} Commits`,
      dialogButtonText: `Squash ${allCommitsInSquash.length} Commits`,
      prepopulateCommitSummary: true,
      onSubmitCommitMessage: async (context: ICommitContext) => {
        this.props.dispatcher.closePopup(PopupType.CommitMessage)

        this.props.dispatcher.squash(
          this.props.repository,
          toSquashSansSquashOnto,
          squashOnto,
          lastRetainedCommitRef,
          context
        )
        return true
      },
    })
  }
}

// determine if the `onRevertCommit` function should be exposed to the CommitList/CommitListItem.
// `onRevertCommit` is only exposed if the form state of the branch compare form is either
// 1: History mode, 2: Comparison Mode with the 'Ahead' list shown.
// When not exposed, the context menu item 'Revert this commit' is disabled.
function ableToRevertCommit(
  formState: IDisplayHistory | ICompareBranch
): boolean {
  return (
    formState.kind === HistoryTabMode.History ||
    formState.comparisonMode === ComparisonMode.Ahead
  )
}
