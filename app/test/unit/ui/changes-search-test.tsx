import assert from 'node:assert/strict'
import { it, TestContext } from 'node:test'
import { join } from 'path'
import { writeFile } from 'fs/promises'
import { setupEmptyRepository } from '../../helpers/repositories'
import { getChangedFiles } from '../../../src/lib/git/log'
import {
  getCommitDiff,
  getWorkingDirectoryDiff,
} from '../../../src/lib/git/diff'
import { rawGit } from '../../helpers/assisted-commit'
import { getStatusOrThrow } from '../../helpers/status'
import { SearchDiff } from '../../../src/ui/changes/search-diff'
import { getFileContents } from '../../../src/ui/diff/syntax-highlighting'
import * as React from 'react'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '../../helpers/ui/render'
import { Repository } from '../../../src/models/repository'
import {
  WorkingDirectoryFileChange,
  WorkingDirectoryStatus,
  AppFileStatusKind,
} from '../../../src/models/status'
import { getTextDiffWithBottomDummyHunk } from '../../../src/ui/diff/text-diff-expansion'
import {
  DiffType,
  DiffSelection,
  DiffSelectionType,
  ImageDiffType,
} from '../../../src/models/diff'
import {
  ChangesSearch,
  SearchFilter,
  SearchProvider,
} from '../../../src/ui/changes/advanced-search'
import {
  ISearchInput,
  ISearchOptions,
  searchFile,
} from '../../../src/ui/changes/search-matches'

function Filter() {
  const search = React.useContext(ChangesSearch)
  return search ? <SearchFilter search={search} /> : <span>Normal filter</span>
}

function installWorker(t: TestContext) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
  const queries: string[] = []
  class TestWorker {
    public onmessage?: (event: { data: unknown }) => void
    public postMessage({
      inputs,
      options,
    }: {
      inputs: ISearchInput[]
      options: ISearchOptions
    }) {
      if (!inputs) {
        queueMicrotask(() => this.onmessage?.({ data: {} }))
        return
      }
      queries.push(options.query)
      if (options.query !== 'pending') {
        this.onmessage?.({
          data: inputs.map(input => searchFile(input, options)),
        })
      }
    }
    public terminate() {}
  }
  Object.defineProperty(globalThis, 'Worker', {
    configurable: true,
    value: TestWorker,
  })
  t.after(() => {
    if (original) {
      Object.defineProperty(globalThis, 'Worker', original)
    } else {
      Reflect.deleteProperty(globalThis, 'Worker')
    }
  })
  return queries
}

it('isolates tab queries, ignores obsolete searches and keeps navigation through selection changes', async t => {
  const queries = installWorker(t)
  const files = ['one.txt', 'two.txt'].map(
    path =>
      new WorkingDirectoryFileChange(
        path,
        { kind: AppFileStatusKind.Untracked },
        DiffSelection.fromInitialSelection(DiffSelectionType.All)
      )
  )
  const selected: number[] = []
  const select = (index: number) => selected.push(index)
  function tab(id: number, list = files) {
    return (
      <SearchProvider
        key={id}
        repository={new Repository('repo' + id, id, null, false)}
        status={WorkingDirectoryStatus.fromFiles(list)}
        enabled={true}
        blocked={false}
        select={select}
      >
        <Filter />
      </SearchProvider>
    )
  }
  const view = render(tab(1))
  const activate = () =>
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true, shiftKey: true })
  activate()
  const field = screen.getByRole('textbox')
  await waitFor(() => assert.ok(document.activeElement === field))
  fireEvent.click(screen.getByRole('button', { name: 'Filename and path' }))
  const type = (value: string) => fireEvent.change(field, { target: { value } })
  type('pending')
  await waitFor(() => assert.deepEqual(queries, ['pending']))
  type('ignored')
  type('.txt')
  await screen.findByText('2 matches')
  fireEvent.keyDown(field, { key: 'Enter' })
  view.rerender(
    tab(
      1,
      files.map(f => f.withIncludeAll(false))
    )
  )
  fireEvent.keyDown(field, { key: 'Enter' })
  fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })
  assert.deepEqual(selected, [0, 1, 0])
  assert.deepEqual(queries, ['pending', '.txt'])
  view.rerender(tab(2))
  screen.getByText('Normal filter')
  activate()
  screen.getByDisplayValue('')
  fireEvent.keyDown(window, { key: 'Escape' })
  view.rerender(tab(1))
  screen.getByDisplayValue('.txt')
  assert.equal(
    screen
      .getByRole('button', { name: 'Filename and path' })
      .getAttribute('aria-pressed'),
    'true'
  )
  fireEvent.click(screen.getByRole('button', { name: 'Regular expression' }))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '[' } })
  await screen.findByText('Invalid regular expression')
  fireEvent.keyDown(window, { key: 'Escape' })
  screen.getByText('Normal filter')
})

it('searches live, wraps locally and keeps the repository query independent', async t => {
  installWorker(t)
  const repo = await setupEmptyRepository(t)
  await writeFile(join(repo.path, 'needle.txt'), 'needle Needle needles needle')
  await writeFile(join(repo.path, 'two.txt'), 'needle')
  const { workingDirectory } = await getStatusOrThrow(repo)
  const select = t.mock.fn()
  const files = await Promise.all(
    workingDirectory.files.map(async file => ({
      file,
      diff: await getWorkingDirectoryDiff(repo, file),
      fileContents: await getFileContents(repo, file),
    }))
  )
  const noop = () => {}
  const tab = (index: number) => (
    <SearchProvider
      repository={repo}
      status={workingDirectory}
      enabled={true}
      blocked={false}
      select={select}
    >
      <Filter />
      <SearchDiff
        {...files[index]}
        repository={repo}
        readOnly={false}
        isLoadingDiff={false}
        imageDiffType={ImageDiffType.TwoUp}
        hideWhitespaceInDiff={false}
        showSideBySideDiff={false}
        showDiffCheckMarks={true}
        onChangeImageDiffType={noop}
        onHideWhitespaceInDiffChanged={noop}
      />
    </SearchProvider>
  )
  const view = render(tab(0))
  fireEvent.keyDown(window, { key: 'f', ctrlKey: true, metaKey: __DARWIN__ })
  const field = screen.getByRole('textbox', { name: 'Find in file' })
  await waitFor(() => assert.ok(document.activeElement === field))
  const button = (name: string) =>
    within(screen.getByRole('search')).getByRole('button', { name })
  fireEvent.change(field, { target: { value: 'needle' } })
  await screen.findByText('1 of 4')
  fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })
  screen.getByText('4 of 4')
  fireEvent.keyDown(field, { key: 'Enter' })
  screen.getByText('1 of 4')
  fireEvent.click(button('Next match'))
  screen.getByText('2 of 4')
  fireEvent.click(button('Previous match'))
  screen.getByText('1 of 4')
  fireEvent.click(button('Match case'))
  await screen.findByText('1 of 3')
  fireEvent.click(button('Match whole word'))
  await screen.findByText('1 of 2')
  fireEvent.click(button('Regular expression'))
  fireEvent.change(field, { target: { value: '[' } })
  await screen.findByText('Invalid regular expression')
  fireEvent.keyDown(field, { key: 'Escape' })
  assert.ok(!screen.queryByRole('search'))
  fireEvent.keyDown(window, { key: 'f', ctrlKey: true, shiftKey: true })
  const advanced = screen.getByRole('textbox', { name: 'Search changes' })
  const toggle = (name: string) =>
    fireEvent.click(screen.getByRole('button', { name }))
  toggle('Path and content')
  fireEvent.change(advanced, { target: { value: 'needle' } })
  await screen.findByText('5 matches')
  within(screen.getByRole('search')).getByText('1 of 4')
  toggle('Filename and path')
  fireEvent.change(advanced, { target: { value: '.txt' } })
  await screen.findByText('2 matches')
  assert.ok(!screen.queryByRole('search'))
  toggle('File content')
  toggle('Match case')
  toggle('Match whole word')
  toggle('Regular expression')
  fireEvent.change(advanced, { target: { value: 'need.e' } })
  await screen.findByText('3 matches')
  const local = screen.getByRole('textbox', { name: 'Find in file' })
  assert.ok(document.activeElement === advanced)
  for (const name of ['Match case', 'Match whole word', 'Regular expression']) {
    assert.equal(button(name).getAttribute('aria-pressed'), 'true')
  }
  fireEvent.keyDown(advanced, { key: 'Enter' })
  fireEvent.keyDown(advanced, { key: 'Enter' })
  within(screen.getByRole('search')).getByText('2 of 2')
  fireEvent.change(local, { target: { value: 'needles' } })
  await screen.findByText('1 of 1')
  screen.getByDisplayValue('need.e')
  view.rerender(tab(1))
  assert.equal(screen.getAllByDisplayValue('need.e').length, 2)
  screen.getByText('1 of 1')
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Find in file' }), {
    key: 'Escape',
  })
  assert.ok(!screen.queryByRole('search'))
  screen.getByDisplayValue('need.e')
  fireEvent(document, new CustomEvent('find-text'))
  fireEvent.click(button('Close search'))
  assert.ok(!screen.queryByRole('search'))
  assert.equal(select.mock.callCount(), 2)
  fireEvent.keyDown(advanced, { key: 'Escape' })
})

it('counts expanded matches and updates the total when navigation reveals more', async t => {
  installWorker(t)
  // Give react-virtualized real viewport dimensions in JSDOM.
  for (const name of ['offsetHeight', 'offsetWidth'] as const) {
    const original = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      name
    )
    assert.ok(original)
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get(this: HTMLElement) {
        if (name === 'offsetWidth') {
          return 900
        }
        return this.classList.contains('side-by-side-diff') ? 1200 : 20
      },
    })
    t.after(() => {
      Object.defineProperty(HTMLElement.prototype, name, original)
    })
  }
  const repo = await setupEmptyRepository(t)
  const path = join(repo.path, 'expand.txt')
  const lines = Array.from({ length: 40 }, (_, i) => String(i))
  lines[1] = 'needle hidden above'
  lines[19] = 'needle middle needle'
  lines[39] = 'needle end'
  await writeFile(path, lines.join('\n'))
  await rawGit(repo, ['add', '--', 'expand.txt'])
  await rawGit(repo, ['commit', '-m', 'base'])
  lines[9] = 'needle visible'
  await writeFile(path, lines.join('\n'))
  const { workingDirectory } = await getStatusOrThrow(repo)
  const file = workingDirectory.files[0]
  const fileContents = await getFileContents(repo, file)
  const raw = await getWorkingDirectoryDiff(repo, file)
  assert.ok(raw.kind === DiffType.Text)
  const diff = getTextDiffWithBottomDummyHunk(raw, raw.hunks, 40, 40) ?? raw
  const noop = () => {}
  const tab = (selected: boolean) => (
    <SearchProvider
      repository={repo}
      status={workingDirectory}
      enabled={true}
      blocked={false}
      select={() => assert.fail('Cannot navigate to a hidden file')}
    >
      <Filter />
      <ChangesSearch.Consumer>
        {search =>
          search?.includesFile(file.id) && (
            <span>File hits {search.matchCount(file.id)}</span>
          )
        }
      </ChangesSearch.Consumer>
      {selected && (
        <SearchDiff
          repository={repo}
          file={file}
          diff={diff}
          fileContents={fileContents}
          readOnly={false}
          isLoadingDiff={false}
          imageDiffType={ImageDiffType.TwoUp}
          hideWhitespaceInDiff={false}
          showSideBySideDiff={false}
          showDiffCheckMarks={true}
          onChangeImageDiffType={noop}
          onHideWhitespaceInDiffChanged={noop}
        />
      )}
    </SearchProvider>
  )
  const view = render(tab(false))
  fireEvent.keyDown(window, { key: 'f', ctrlKey: true, shiftKey: true })
  const field = screen.getByRole('textbox', { name: 'Search changes' })
  fireEvent.change(field, { target: { value: 'hidden above' } })
  await screen.findByText('No matches')
  assert.ok(!screen.queryByText('File hits 0'))
  fireEvent.keyDown(field, { key: 'Enter' })
  view.rerender(tab(true))
  await screen.findByText('0 visible matches')
  assert.ok(!screen.queryByText('File hits 0'))
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Find in file' }), {
    key: 'Enter',
  })
  await screen.findByText('File hits 1')
  view.rerender(tab(false))
  fireEvent.change(field, { target: { value: 'needle' } })
  await screen.findByText('File hits 1')
  screen.getByText('1 match')
  view.rerender(tab(true))
  await screen.findByText('1 of 1')
  screen.getByText('File hits 1')
  const input = screen.getByRole('textbox', { name: 'Find in file' })
  const count = () =>
    view.container.querySelectorAll('.cm-search-result').length
  assert.equal(count(), 1)
  fireEvent.click(screen.getByRole('button', { name: 'Expand Down' }))
  await waitFor(() => assert.equal(count(), 3))
  screen.getByText('1 of 3')
  screen.getByText('File hits 3')
  screen.getByText('3 matches')
  fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
  await waitFor(() => assert.equal(count(), 4))
  screen.getByText('1 of 4')
  screen.getByText('File hits 4')
  screen.getByText('4 matches')
  fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
  await waitFor(() => assert.equal(count(), 5))
  screen.getByText('5 of 5')
  screen.getByText('File hits 5')
  screen.getByText('5 matches')
  assert.ok(
    view.container
      .querySelector('.cm-selected')
      ?.parentElement?.textContent?.includes('end')
  )
})

it('searches only the selected commit and its parent, independent of HEAD and disk', async t => {
  installWorker(t)
  const repo = await setupEmptyRepository(t)
  const path = join(repo.path, 'selected.txt')
  await writeFile(path, 'needle removed\ncommon\n')
  await writeFile(join(repo.path, 'unrelated.txt'), 'needle')
  await rawGit(repo, ['add', '--', '.'])
  await rawGit(repo, ['commit', '-m', 'base'])
  await writeFile(path, 'needle added\ncommon\n')
  await rawGit(repo, ['commit', '-am', 'selected'])
  const sha = await rawGit(repo, ['rev-parse', 'HEAD'])
  await writeFile(path, 'latest')
  await rawGit(repo, ['commit', '-am', 'later'])
  await writeFile(path, 'disk')
  const status = await getChangedFiles(repo, sha)
  const file = status.files[0]
  const diff = await getCommitDiff(repo, file, sha)
  const fileContents = await getFileContents(repo, file)
  const select = t.mock.fn()
  const noop = () => {}
  render(
    <SearchProvider
      repository={repo}
      status={status}
      enabled={true}
      blocked={false}
      select={select}
    >
      <Filter />
      <SearchDiff
        repository={repo}
        file={file}
        diff={diff}
        fileContents={fileContents}
        readOnly={true}
        isLoadingDiff={false}
        imageDiffType={ImageDiffType.TwoUp}
        hideWhitespaceInDiff={false}
        showSideBySideDiff={true}
        showDiffCheckMarks={false}
        onChangeImageDiffType={noop}
        onHideWhitespaceInDiffChanged={noop}
      />
    </SearchProvider>
  )
  fireEvent(window, new Event('search-changes', { cancelable: true }))
  const field = screen.getByRole('textbox', { name: 'Search commit files' })
  fireEvent.change(field, { target: { value: 'needle' } })
  await screen.findByText('2 matches', {}, { timeout: 4000 })
  screen.getByText('1 of 2')
  fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })
  assert.equal(select.mock.calls[0].arguments[0], 0)
  within(screen.getByRole('search')).getByText('2 of 2')
  fireEvent.change(field, { target: { value: 'disk' } })
  await screen.findByText('No matches')
  assert.ok(!screen.queryByRole('search'))
  fireEvent.click(screen.getByRole('button', { name: 'Close search' }))
  screen.getByText('Normal filter')
})
