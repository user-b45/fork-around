/** Prevent overlapping mutations originating in repository-tab features.
 * Desktop still owns Git's own locks and repository-operation safeguards.
 */
const pending = new Set<string>()
const scopes = new Set<string>()

export function acquireTabOperation(path: string): (() => void) | undefined {
  const key = __WIN32__ ? path.toLowerCase() : path
  if (pending.has(key)) {
    return undefined
  }
  pending.add(key)
  return () => {
    pending.delete(key)
  }
}

/** Prevent two bulk tab operations from overlapping even on disjoint tabs. */
export function acquireTabOperationScope(
  scope: string
): (() => void) | undefined {
  if (scopes.has(scope)) {
    return undefined
  }
  scopes.add(scope)
  return () => {
    scopes.delete(scope)
  }
}
