import assert from 'node:assert'
import { describe, it } from 'node:test'
import { Repository } from '../../../src/models/repository'
import { RepositorySelectionStore } from '../../../src/ui/repository-tabs/selection/selection-store'
import {
  contextMenuTargets,
  reorderTabs,
  scopeRepositories,
} from '../../../src/ui/repository-tabs/selection/selection-utils'

function storage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
  }
}

describe('repository selection', () => {
  it('toggles, extends ranges in visual order and preserves legacy selection when changing active tab', () => {
    const store = new RepositorySelectionStore(storage())
    store.toggle(3)
    store.setAnchor(1)
    store.range(2, [1, 3, 2, 4])
    assert.deepEqual(store.snapshot(), [3, 1, 2])
    store.toggle(3)
    store.setAnchor(4)
    assert.deepEqual(store.snapshot(), [1, 2])
  })

  it('persists IDs across store instances, prunes closed tabs and handles menu actions', () => {
    const backing = storage()
    const store = new RepositorySelectionStore(backing)
    store.selectAll([1, 2, 3])
    store.invert([1, 2, 3, 4])
    assert.deepEqual(store.snapshot(), [4])
    const reloaded = new RepositorySelectionStore(backing)
    assert.deepEqual(reloaded.snapshot(), [4])
    reloaded.selectOnly(2)
    reloaded.remove(2)
    assert.deepEqual(reloaded.snapshot(), [])
    reloaded.selectAll([1, 2])
    reloaded.retain([1, 3])
    assert.deepEqual(reloaded.snapshot(), [1])
    reloaded.clear()
    assert.deepEqual(reloaded.snapshot(), [])
  })

  it('takes immutable selected-only snapshots and reorders without altering selection', () => {
    const store = new RepositorySelectionStore(storage())
    const repos = ['one', 'two', 'three'].map(
      (path, i) => new Repository(path, i + 1, null, false)
    )
    store.selectOnly(2)
    const snapshot = scopeRepositories('selected', repos, 1, store.snapshot())
    store.toggle(3)
    assert.deepEqual(
      snapshot.map(repo => repo.id),
      [2]
    )
    assert(Object.isFrozen(snapshot))
    assert.deepEqual(
      scopeRepositories('current', repos, 3, store.snapshot()).map(
        repo => repo.id
      ),
      [3]
    )
    assert.deepEqual(
      scopeRepositories('selected', repos, 1, []).map(repo => repo.id),
      []
    )
    assert.deepEqual(
      reorderTabs(['one', 'two', 'three'], 'three', 'one', false),
      ['three', 'one', 'two']
    )
    store.range(1, [3, 1, 2])
    assert.deepEqual(store.snapshot(), [2, 3, 1])
  })

  it('resolves context-menu targets from selection without active-tab fallbacks', () => {
    const repos = ['one', 'two', 'three'].map(
      (path, i) => new Repository(path, i + 1, null, false)
    )
    const [one, two, three] = repos
    const selected = contextMenuTargets(two, repos, [one.id, two.id])
    assert.deepEqual(
      selected.map(repo => repo.id),
      [one.id, two.id]
    )
    assert(Object.isFrozen(selected))
    assert.deepEqual(
      contextMenuTargets(three, repos, [one.id, two.id]).map(repo => repo.id),
      [three.id]
    )
    assert.deepEqual(
      contextMenuTargets(one, repos, [99]).map(repo => repo.id),
      [one.id]
    )
    assert.deepEqual(
      contextMenuTargets(two, repos, [two.id, 99]).map(repo => repo.id),
      [two.id]
    )
    assert.deepEqual(
      contextMenuTargets(one, repos, []).map(repo => repo.id),
      [one.id]
    )
  })
})
