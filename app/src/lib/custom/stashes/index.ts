export type { IStashListEntry, IStashOptions } from './models/stash-types'
export { getEligibleStashFiles, stashPaths } from './selection'
export {
  DesktopStashEntryMarker,
  getStashes,
  createManualStash,
  resolveStash,
  dropDesktopStashEntry,
  applyStashFiles,
  applyStashEntry,
  popStashEntry,
  getStashedFiles,
} from './services/stash-service'
