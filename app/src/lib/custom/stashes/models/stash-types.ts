import type { IStashEntry } from '../../../../models/stash-entry'
export interface IStashListEntry extends IStashEntry {
  readonly description: string
  readonly createdAt?: number
}

export interface IStashOptions {
  readonly message: string
  readonly includeUntracked: boolean
  /** Undefined means all files. Never treat an empty selection as all files. */
  readonly paths?: ReadonlyArray<string>
}
