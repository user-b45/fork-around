import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'path'
import { writeFile, unlink } from 'fs/promises'
import { setupEmptyRepository } from '../helpers/repositories'
import { getStatusOrThrow } from '../helpers/status'
import { rawGit } from '../helpers/assisted-commit'
import { createSearchSource } from '../../src/ui/changes/search-service'
import {
  searchFile,
  ISearchOptions,
  expression,
} from '../../src/ui/changes/search-matches'
import { getWorkingDirectoryDiff } from '../../src/lib/git/diff'
import { DiffType } from '../../src/models/diff'
import {
  indexMatches,
  revealMatch,
  lineHighlights,
} from '../../src/ui/diff/changes-search'
import { DiffRowType } from '../../src/ui/diff/diff-helpers'
import { expandTextDiffHunk } from '../../src/ui/diff/text-diff-expansion'

const options: ISearchOptions = {
  query: 'needle',
  mode: 'both',
  matchCase: false,
  word: false,
  regex: false,
}
describe('Changes search', () => {
  it('handles paths, binary content, regular expressions, word boundaries and case', () => {
    const input = {
      paths: ['NEEDLE/a.txt'],
      after: Buffer.from('Needle needles needle.'),
    }
    assert.equal(searchFile(input, options).length, 4)
    assert.equal(searchFile(input, { ...options, mode: 'path' }).length, 1)
    assert.equal(
      searchFile(input, {
        ...options,
        mode: 'content',
        word: true,
        matchCase: true,
      }).length,
      1
    )
    assert.equal(
      searchFile(input, { ...options, query: 'need.e[s]?', regex: true })
        .length,
      4
    )
    assert.equal(
      searchFile({ ...input, after: Buffer.from('\0needle') }, options).length,
      1
    )
    assert.throws(
      () => expression({ ...options, query: '[', regex: true }),
      SyntaxError
    )
  })
  it('matches across CRLF lines and counts shifted shared spans once', () => {
    const before = Buffer.from('x needle\r\nend\nneedle\nend')
    const after = Buffer.from('insert\nx needle\nend\nneedle\nend')
    const hits = searchFile(
      { paths: [], before, after },
      { ...options, query: 'needle\nend' }
    )
    assert.deepEqual(
      hits.map(h => [h.line, h.offset, h.endLine, h.endOffset]),
      [
        [2, 2, 3, 3],
        [4, 0, 5, 3],
      ]
    )
    assert.equal(
      searchFile(
        { paths: [], after: Buffer.from('x'.repeat(1100000) + 'needle') },
        options
      )[0].offset,
      1100000
    )
  })
  it('reads only changed versions and leaves the index and checkboxes intact', async t => {
    const repo = await setupEmptyRepository(t)
    const write = (name: string, text: string) =>
      writeFile(join(repo.path, name), text)
    for (const name of ['mixed', 'old', 'deleted', 'unchanged']) {
      await write(name, 'needle ' + name + '\n')
    }
    await rawGit(repo, ['add', '--', '.'])
    await rawGit(repo, ['commit', '-m', 'base'])
    await rawGit(repo, ['mv', '--', 'old', 'renamed'])
    await write('mixed', 'needle staged\n')
    await write('added', 'needle added\n')
    await rawGit(repo, ['add', '--', 'mixed', 'added'])
    await write('mixed', 'needle unstaged\n')
    await write('untracked', 'needle untracked\n')
    await unlink(join(repo.path, 'deleted'))
    const status = (await getStatusOrThrow(repo)).workingDirectory
    const tree = await rawGit(repo, ['write-tree'])
    const selected = status.files.map(f => f.selection)
    const source = createSearchSource(repo, status)
    const counts = new Map<string, number>()
    for (const file of status.files) {
      const input = await source.input(file, false)
      counts.set(file.path, searchFile(input, options).length)
      if (file.path === 'renamed') {
        assert.deepEqual(input.paths, ['renamed', 'old'])
      }
    }
    assert.deepEqual(Object.fromEntries(counts), {
      mixed: 3,
      added: 1,
      renamed: 1,
      deleted: 1,
      untracked: 1,
    })
    assert.equal(await rawGit(repo, ['write-tree']), tree)
    assert.deepEqual(
      status.files.map(f => f.selection),
      selected
    )
    await write('untracked', 'changed')
    const fresh = (await getStatusOrThrow(repo)).workingDirectory
    const file = fresh.files.find(f => f.path === 'untracked')
    assert.ok(file)
    assert.equal(
      searchFile(
        await createSearchSource(repo, fresh).input(file, false),
        options
      ).length,
      0
    )
  })
  it('reveals a hidden match and highlights the same line after manual expansion', async t => {
    const repo = await setupEmptyRepository(t)
    const lines = Array.from({ length: 90 }, (_, i) =>
      i === 9 ? 'a needle' : String(i)
    )
    const path = join(repo.path, 'context')
    await writeFile(path, lines.join('\n'))
    await rawGit(repo, ['add', '--', 'context'])
    await rawGit(repo, ['commit', '-m', 'base'])
    lines[60] = 'edited'
    await writeFile(path, lines.join('\n'))
    const status = (await getStatusOrThrow(repo)).workingDirectory
    const file = status.files[0]
    const input = await createSearchSource(repo, status).input(file, false)
    const hits = searchFile(input, options)
    assert.equal(hits.length, 1)
    const diff = await getWorkingDirectoryDiff(repo, file)
    assert.ok(diff.kind === DiffType.Text)
    assert.ok(!diff.hunks[0].lines.some(l => l.newLineNumber === 10))
    const spanning = searchFile(input, { ...options, query: '63\n64\n65' })[0]
    const below = revealMatch(diff, spanning, lines)
    assert.ok(below)
    assert.ok(below.hunks[0].lines.some(l => l.newLineNumber === 66))
    assert.equal(revealMatch(below, spanning, lines), undefined)
    for (const expanded of [
      revealMatch(diff, hits[0], lines),
      expandTextDiffHunk(diff, diff.hunks[0], 'up', lines, 60),
    ]) {
      const line = expanded?.hunks[0].lines.find(l => l.newLineNumber === 10)
      assert.ok(line)
      for (const before of [true, false]) {
        const tokens = lineHighlights(
          {
            type: DiffRowType.Context,
            content: line.content,
            beforeLineNumber: 10,
            afterLineNumber: 10,
            beforeTokens: [],
            afterTokens: [],
          },
          before,
          indexMatches(hits),
          hits[0]
        )
        assert.equal(tokens[0][2].length, 6)
        assert.equal(tokens[1][2].token, 'selected')
      }
    }
  })
})
