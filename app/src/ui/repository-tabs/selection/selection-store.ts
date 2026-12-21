import type { RepositoryId, SelectionStorage } from './selection-types'

const storageKey = 'forkaround-repository-selection-v1'

/** Repository IDs, never transient tab positions or active repository state. */
export class RepositorySelectionStore {
  private ids: ReadonlyArray<RepositoryId> = Object.freeze([])
  private anchor: RepositoryId | undefined
  private readonly listeners = new Set<() => void>()

  public constructor(private readonly storage: SelectionStorage | null) {
    try {
      const raw: unknown = JSON.parse(storage?.getItem(storageKey) ?? '[]')
      if (Array.isArray(raw)) {
        this.ids = Object.freeze(
          Array.from(
            new Set(
              raw.filter(
                (id): id is RepositoryId =>
                  typeof id === 'number' && Number.isSafeInteger(id) && id >= 0
              )
            )
          )
        )
      }
    } catch {
      // Corrupt/unavailable storage does not prevent the workspace from opening.
    }
  }

  public snapshot() {
    return this.ids
  }

  public subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private update(ids: ReadonlyArray<RepositoryId>) {
    const next = Array.from(new Set(ids))
    if (
      next.length === this.ids.length &&
      next.every(id => this.ids.includes(id))
    ) {
      return
    }
    this.ids = Object.freeze(next)
    try {
      this.storage?.setItem(storageKey, JSON.stringify(next))
    } catch {
      // The current session remains usable.
    }
    this.listeners.forEach(listener => listener())
  }

  public setAnchor(id: RepositoryId) {
    this.anchor = id
  }

  public toggle(id: RepositoryId) {
    this.anchor = id
    this.update(
      this.ids.includes(id)
        ? this.ids.filter(item => item !== id)
        : [...this.ids, id]
    )
  }

  public selectOnly(id: RepositoryId) {
    this.anchor = id
    this.update([id])
  }

  public selectAll(open: ReadonlyArray<RepositoryId>) {
    this.update(open)
  }

  public clear() {
    this.anchor = undefined
    this.update([])
  }

  public invert(open: ReadonlyArray<RepositoryId>) {
    this.update(open.filter(id => !this.ids.includes(id)))
  }

  public range(id: RepositoryId, order: ReadonlyArray<RepositoryId>) {
    const end = order.indexOf(id)
    if (end < 0) {
      return
    }
    const start = this.anchor === undefined ? -1 : order.indexOf(this.anchor)
    if (start < 0) {
      this.anchor = id
      this.update([...this.ids, id])
      return
    }
    this.update([
      ...this.ids,
      ...order.slice(Math.min(start, end), Math.max(start, end) + 1),
    ])
  }

  public remove(id: RepositoryId) {
    if (this.anchor === id) {
      this.anchor = undefined
    }
    this.update(this.ids.filter(item => item !== id))
  }

  public retain(open: ReadonlyArray<RepositoryId>) {
    if (this.anchor !== undefined && !open.includes(this.anchor)) {
      this.anchor = undefined
    }
    this.update(this.ids.filter(id => open.includes(id)))
  }
}

function getStorage() {
  try {
    return localStorage
  } catch {
    return null
  }
}

export const repositorySelection = new RepositorySelectionStore(getStorage())
