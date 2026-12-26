import * as React from 'react'
import { IStashEntry } from '../../models/stash-entry'
import { CommittedFileChange } from '../../models/status'
import { Dispatcher } from '../dispatcher'
import { Repository } from '../../models/repository'
import { PopupType } from '../../models/popup'
import { Button } from '../lib/button'
import { ErrorWithMetadata } from '../../lib/error-with-metadata'

interface IStashDiffHeaderProps {
  readonly selectedFiles: ReadonlyArray<CommittedFileChange>
  readonly stashEntry: IStashEntry
  readonly repository: Repository
  readonly dispatcher: Dispatcher
  readonly askForConfirmationOnDiscardStash: boolean
}

interface IStashDiffHeaderState {
  readonly isApplying: boolean
  readonly isDiscarding: boolean
}

/**
 * Component to provide the actions that can be performed
 * on a stash while viewing a stash diff
 */
export class StashDiffHeader extends React.Component<
  IStashDiffHeaderProps,
  IStashDiffHeaderState
> {
  public constructor(props: IStashDiffHeaderProps) {
    super(props)

    this.state = {
      isApplying: false,
      isDiscarding: false,
    }
  }

  public render() {
    const disabled = this.state.isApplying || this.state.isDiscarding

    return (
      <div className="header">
        <h3>Stashed changes</h3>
        <div className="row">
          <div className="button-group">
            <Button
              type="submit"
              disabled={disabled}
              onClick={this.onApplyClick}
              ariaDescribedBy="apply-description"
            >
              Apply all
            </Button>
            <Button
              type="button"
              disabled={disabled || !this.props.selectedFiles.length}
              onClick={this.onApplySelectedClick}
              ariaDescribedBy="apply-description"
            >
              Apply selected ({this.props.selectedFiles.length})
            </Button>
            <Button
              type="button"
              disabled={disabled}
              onClick={this.onPopClick}
              ariaDescribedBy="apply-description"
            >
              Pop all
            </Button>
            <Button
              type="button"
              disabled={disabled}
              onClick={this.onDiscardClick}
            >
              Discard
            </Button>
          </div>
          <div className="explanatory-text" id="apply-description">
            <span className="text">
              Apply keeps the stash. Pop all removes it after a successful
              apply.
            </span>
          </div>
        </div>
      </div>
    )
  }

  private onDiscardClick = async () => {
    const {
      dispatcher,
      repository,
      stashEntry,
      askForConfirmationOnDiscardStash,
    } = this.props

    if (!askForConfirmationOnDiscardStash) {
      this.setState({
        isDiscarding: true,
      })

      try {
        await dispatcher.dropStash(repository, stashEntry)
      } finally {
        this.setState({
          isDiscarding: false,
        })
      }
    } else {
      dispatcher.showPopup({
        type: PopupType.ConfirmDiscardStash,
        stash: stashEntry,
        repository,
      })
    }
  }

  private onApplyClick = () => this.applyChanges('apply')
  private onApplySelectedClick = () => this.applyChanges('selected')
  private onPopClick = () => this.applyChanges('pop')

  private async applyChanges(action: 'apply' | 'pop' | 'selected') {
    const { dispatcher, repository, stashEntry } = this.props

    try {
      this.setState({ isApplying: true })
      if (action === 'selected') {
        await dispatcher.applyStashFiles(
          repository,
          stashEntry.stashSha,
          this.props.selectedFiles
        )
      } else if (action === 'pop') {
        await dispatcher.popStash(repository, stashEntry)
      } else {
        await dispatcher.applyStash(repository, stashEntry)
      }
    } catch (err) {
      dispatcher.postError(new ErrorWithMetadata(err, { repository }))
    } finally {
      this.setState({ isApplying: false })
    }
  }
}
