import * as React from 'react'

import { encodePathAsUrl } from '../../lib/path'
import { Button } from '../lib/button'
import { executeMenuItemById } from '../main-process-proxy'
import { Octicon, OcticonSymbol } from '../octicons'
import { code, fileDirectory, markGithub } from '../octicons/octicons.generated'
import { Repository } from '../../models/repository'
import { MenuIDs } from '../../models/menu-ids'
import { IMenu, MenuItem } from '../../models/app-menu'
import memoizeOne from 'memoize-one'
import { getPlatformSpecificNameOrSymbolForModifier } from '../../lib/menu-item'
import { Dispatcher } from '../dispatcher'

function formatMenuItemLabel(text: string) {
  if (__WIN32__ || __LINUX__) {
    // Ampersand has a special meaning on Windows where it denotes
    // the access key (usually rendered as an underline on the following)
    // character. A literal ampersand is escaped by putting another ampersand
    // in front of it (&&). Here we strip single ampersands and unescape
    // double ampersands. Example: "&Push && Pull" becomes "Push & Pull".
    return text.replace(/&?&/g, m => (m.length > 1 ? '&' : ''))
  }

  return text
}

const PaperStackImage = encodePathAsUrl(__dirname, 'static/paper-stack.svg')

interface INoChangesProps {
  readonly dispatcher: Dispatcher

  /**
   * The currently selected repository
   */
  readonly repository: Repository

  /**
   * The top-level application menu item.
   */
  readonly appMenu: IMenu | undefined

  /**
   * Whether or not the user has a configured (explicitly,
   * or automatically) external editor. Used to
   * determine whether or not to render the action for
   * opening the repository in an external editor.
   */
  readonly isExternalEditorAvailable: boolean
}

/**
 * Helper projection interface used to hold
 * computed information about a particular menu item.
 * Used internally in the NoChanges component to
 * trace whether a menu item is enabled, what its
 * keyboard shortcut is and so forth.
 */
interface IMenuItemInfo {
  /**
   * The textual representation of the menu item,
   * this is what's shown in the application menu
   */
  readonly label: string

  /**
   * Any accelerator keys (i.e. keyboard shortcut)
   * for the menu item. A menu item which can be
   * triggered using Command+Shift+K would be
   * represented here as three elements in the
   * array. Used to format and display the keyboard
   * shortcut for activating an action.
   */
  readonly acceleratorKeys: ReadonlyArray<string>

  /**
   * Whether or not the menu item is currently
   * enabled.
   */
  readonly enabled: boolean
}

function getItemAcceleratorKeys(item: MenuItem) {
  if (item.type === 'separator' || item.type === 'submenuItem') {
    return []
  }

  if (item.accelerator === null) {
    return []
  }

  return item.accelerator
    .split('+')
    .map(getPlatformSpecificNameOrSymbolForModifier)
}

function buildMenuItemInfoMap(
  menu: IMenu,
  map = new Map<string, IMenuItemInfo>()
): ReadonlyMap<string, IMenuItemInfo> {
  for (const item of menu.items) {
    if (item.type === 'separator') {
      continue
    }

    const infoItem: IMenuItemInfo = {
      label: item.label as string,
      acceleratorKeys: getItemAcceleratorKeys(item),
      enabled: item.enabled,
    }

    map.set(item.id, infoItem)

    if (item.type === 'submenuItem') {
      buildMenuItemInfoMap(item.menu, map)
    }
  }

  return map
}

const cleanTreeSubtitles = [
  'A rare moment of peace.',
  'All caught up. For now.',
  'Do something before she sees it.',
  'Nothing broke. Yet.',
  'Suspiciously clean.',
  'No loose ends.',
  'Peace was never an option.',
  'The calm before the merge.',
  'It works. Don’t touch it.',
  'No changes. Unusual behaviour.',
  'Everything is fine. Allegedly.',
  'Enjoy it while it lasts.',
  'Git has nothing against you.',
  'No conflicts. Character development.',
  'Professionally procrastinating.',
  'Nothing to fix. Something feels wrong.',
  'Somehow, everything works.',
  'Clean tree. Questionable decisions.',
  'One less thing to worry about.',
  'This is probably fine.',
  'Temporarily stable.',
  'Silence is a feature.',
  'The bugs are resting.',
  'Nobody panic.',
  'Nothing to commit. Plenty to regret.',
  'Not a single bad decision today.',
  'Rare developer W.',
  'No drama on this branch.',
  'Uncharacteristically productive.',
  'The code survived another day.',
  'Your future self can relax.',
  'No evidence of wrongdoing.',
  'Committed to doing nothing.',
  'Even Git needs a break.',
  'We take those.',
  'Everything is under control-ish.',
  'Don’t give yourself ideas.',
  'Leave before something breaks.',
  'No outstanding crimes.',
  'The illusion of stability.',
  'Go pretend to be busy.',
  'You may now close the laptop.',
]
let nextSubtitleIndex = 0

/** The component to display when there are no local changes. */
export class NoChanges extends React.Component<INoChangesProps> {
  private readonly subtitleIndex = nextSubtitleIndex

  private getMenuInfoMap = memoizeOne((menu: IMenu | undefined) =>
    menu === undefined
      ? new Map<string, IMenuItemInfo>()
      : buildMenuItemInfoMap(menu)
  )

  private getMenuItemInfo(menuItemId: MenuIDs): IMenuItemInfo | undefined {
    return this.getMenuInfoMap(this.props.appMenu).get(menuItemId)
  }

  private renderActionContent(
    icon: OcticonSymbol,
    label: string,
    keys: ReadonlyArray<string>
  ) {
    return (
      <>
        <Octicon symbol={icon} />
        <span className="action-label">{label}</span>
        <span className="action-shortcut">
          {keys.map((key, index) => (
            <kbd key={index}>{key}</kbd>
          ))}
        </span>
      </>
    )
  }

  private renderMenuBackedAction(
    itemId: MenuIDs,
    icon: OcticonSymbol,
    onClick: () => void
  ) {
    const menuItem = this.getMenuItemInfo(itemId)
    if (menuItem === undefined) {
      log.error(`Could not find matching menu item for ${itemId}`)
      return null
    }

    const label = formatMenuItemLabel(menuItem.label)
    return (
      <Button
        className="clean-tree-action"
        ariaLabel={label}
        disabled={!menuItem.enabled}
        onClick={onClick}
      >
        {this.renderActionContent(icon, label, menuItem.acceleratorKeys)}
      </Button>
    )
  }

  private renderShowInFileManager() {
    return this.renderMenuBackedAction(
      'open-working-directory',
      fileDirectory,
      this.onShowInFileManagerClicked
    )
  }

  private onShowInFileManagerClicked = () => {
    this.props.dispatcher.incrementMetric('suggestedStepOpenWorkingDirectory')
    executeMenuItemById('open-working-directory')
  }

  private renderViewOnGitHub() {
    const isGitHub = this.props.repository.gitHubRepository !== null

    if (!isGitHub) {
      return null
    }

    return this.renderMenuBackedAction(
      'view-repository-on-github',
      markGithub,
      this.onViewOnGitHubClicked
    )
  }

  private onViewOnGitHubClicked = () => {
    this.props.dispatcher.incrementMetric('suggestedStepViewOnGitHub')
    executeMenuItemById('view-repository-on-github')
  }

  private renderOpenInExternalEditor() {
    if (!this.props.isExternalEditorAvailable) {
      return null
    }

    return this.renderMenuBackedAction(
      'open-external-editor',
      code,
      this.onOpenInExternalEditorClicked
    )
  }

  private onOpenInExternalEditorClicked = () => {
    this.props.dispatcher.incrementMetric('suggestedStepOpenInExternalEditor')
    executeMenuItemById('open-external-editor')
  }

  public componentDidMount() {
    nextSubtitleIndex = (this.subtitleIndex + 1) % cleanTreeSubtitles.length
  }

  public render() {
    return (
      <div className="changes-interstitial">
        <div className="content clean-tree">
          <div className="clean-tree-header">
            <img src={PaperStackImage} className="blankslate-image" alt="" />
            <h1>Nothing to commit.</h1>
            <p>{cleanTreeSubtitles[this.subtitleIndex]}</p>
          </div>
          <div className="clean-tree-actions">
            {this.renderOpenInExternalEditor()}
            {this.renderShowInFileManager()}
            {this.renderViewOnGitHub()}
          </div>
        </div>
      </div>
    )
  }
}
