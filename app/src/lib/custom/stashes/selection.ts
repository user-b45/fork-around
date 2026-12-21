import { DiffSelectionType } from '../../../models/diff'
import {
  AppFileStatusKind,
  WorkingDirectoryFileChange,
} from '../../../models/status'

/** Select whole files eligible for a manual stash. */
export function getEligibleStashFiles(
  files: ReadonlyArray<WorkingDirectoryFileChange>,
  includeUntracked: boolean,
  selectedOnly: boolean
): ReadonlyArray<WorkingDirectoryFileChange> {
  return files.filter(
    file =>
      (includeUntracked || !file.isUntracked()) &&
      (!selectedOnly ||
        file.selection.getSelectionType() === DiffSelectionType.All)
  )
}

/** Include both sides of a rename when creating a literal pathspec. */
export function stashPaths(files: ReadonlyArray<WorkingDirectoryFileChange>) {
  return files.flatMap(file =>
    file.status.kind === AppFileStatusKind.Renamed
      ? [file.status.oldPath, file.path]
      : [file.path]
  )
}
