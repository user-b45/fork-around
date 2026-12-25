let revision = 0
const listeners = new Set<() => void>()

/** Notify visible branch labels that Git branch state may have changed. */
export function notifyBranchStateChanged() {
  revision++
  listeners.forEach(listener => listener())
}

export function getBranchStateRevision() {
  return revision
}

export function subscribeBranchState(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
