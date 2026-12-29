interface IFeatureDescription {
  readonly id: string
  readonly title: string
  readonly description: string
}

export interface IShowcaseFeature extends IFeatureDescription {
  readonly related?: ReadonlyArray<IFeatureDescription>
  /** Filename under app/static/common/forkaround/whats-new, when available. */
  readonly screenshot?: string
}

/** ForkAround features, independent of the upstream release notes. */
export const showcaseFeatures: ReadonlyArray<IShowcaseFeature> = [
  {
    id: 'repository-tabs',
    title: 'Repository tabs',
    description:
      'Keep repositories open in tabs, drag to reorder them, and return to your saved tab order after restarting.',
    screenshot: 'tabs.png',
    related: [
      {
        id: 'repository-icons',
        title: 'Distinct repository icons',
        description:
          'Each repository gets a persistent icon so you can identify tabs at a glance.',
      },
      {
        id: 'repository-tab-actions',
        title: 'Repository tab shortcuts',
        description:
          'Right-click a tab to fetch, pull, change branches, open Explorer, an editor or a terminal, copy its path, or close other tabs.',
      },
    ],
  },
  {
    id: 'repository-add-menu',
    title: 'Quick repository management',
    description:
      'Use the tab bar’s Add menu to open existing repositories, add local ones, clone by URL, or create a new repository.',
    screenshot: 'add.png',
  },
  {
    id: 'repository-selection',
    title: 'Multi-repository selection',
    description:
      'Ctrl or Command-click to toggle repositories, or Shift-click to select a range. Marked tabs stay selected independently of the active tab.',
    screenshot: 'selected.png',
    related: [
      {
        id: 'selection-actions',
        title: 'Saved selection and selection shortcuts',
        description:
          'Your selected repositories persist across restarts. Right-click to select only one, select all, invert the selection, or clear it.',
      },
    ],
  },
  {
    id: 'bulk-fetch-pull',
    title: 'Bulk fetch and pull',
    description:
      'Fetch selected repositories directly from the split button. Its menu also lets you fetch or pull the current repository, pull selected or all open tabs, and review results.',
    screenshot: 'sync.png',
  },
  {
    id: 'bulk-branches',
    title: 'Multi-repository branch switching',
    description:
      'See the common branch or Mixed branches, switch to branches shared by selected repositories, and optionally show branches that exist in only some of them.',
    screenshot: 'branches.png',
    related: [
      {
        id: 'bulk-branch-creation',
        title: 'Create branches across repositories',
        description:
          'Create the same branch in multiple selected repositories, choose whether to switch to it, and review preflight checks and per-repository results.',
      },
    ],
  },
  {
    id: 'custom-themes',
    title: 'Custom themes',
    description:
      'Import VS Code JSON/JSONC or Base16 YAML themes to customize the application, diff, and syntax colors.',
    screenshot: 'theme.png',
    related: [
      {
        id: 'theme-library',
        title: 'Theme library and live previews',
        description:
          'Search, preview, rename, and delete imported themes in Appearance settings. Save your choice or reset to the default without losing your library.',
      },
    ],
  },
  {
    id: 'stash-management',
    title: 'Multiple named stashes',
    description:
      'See all saved stashes in the Changes sidebar, name new stashes, and preview each stash without applying it.',
    screenshot: 'stash.png',
    related: [
      {
        id: 'stash-selected-files',
        title: 'Stash selected files',
        description:
          'Stash selected whole files from their context menu or use the stash panel to save included files, including untracked files.',
      },
    ],
  },
  {
    id: 'stash-apply-selected',
    title: 'Restore selected stashed files',
    description:
      'Apply only selected files from a stash, apply everything while keeping it, or pop the entire stash after successful application.',
    screenshot: 'apply.png',
    related: [
      {
        id: 'stash-safety',
        title: 'Keep previous stashes',
        description:
          'Automatic stashing during branch switches keeps previous saves. Stash deletion requires confirmation and a failed pop does not remove the stash.',
      },
    ],
  },
  {
    id: 'personal-commit-highlight',
    title: 'Personal commit highlighting',
    description:
      'Commits matching your configured Git author email or signed-in account show a theme-colored accent on the left of the commit row.',
    screenshot: 'history.png',
    related: [
      {
        id: 'commit-search',
        title: 'Commit history search',
        description:
          'Find commits by SHA, message, author name, or email in the History tab.',
      },
      {
        id: 'branch-history',
        title: 'Browse and compare branch history',
        description:
          'Browse commits on another local or remote branch without switching your working directory, or compare it with the current branch.',
      },
      {
        id: 'direct-cherry-pick',
        title: 'Cherry-pick into the current branch',
        description:
          'While browsing another branch’s history, use the context menu to cherry-pick one or more commits directly into your checked-out branch.',
      },
    ],
  },
  {
    id: 'global-diff-search',
    title: 'Global search across changed files',
    description:
      'Use Ctrl or Command+Shift+F to find text across your working changes or the selected commit. See match counts per file and jump straight to a match.',
    screenshot: 'global.png',
  },
  {
    id: 'local-diff-search',
    title: 'Local diff search',
    description:
      'Use Ctrl or Command+F in the open diff with case, whole-word, and regex options. Navigate to the previous or next match as results update.',
    screenshot: 'local.png',
    related: [
      {
        id: 'diff-search-context',
        title: 'Search expanded diff context',
        description:
          'Find matching text in expanded context lines too, with match navigation that updates as the diff expands or collapses.',
      },
    ],
  },
]
