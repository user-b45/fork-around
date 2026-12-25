export enum UncommittedChangesStrategy {
  AskForConfirmation = 'AskForConfirmation',
  StashOnCurrentBranch = 'StashOnCurrentBranch',
  MoveToNewBranch = 'MoveToNewBranch',
}

export const defaultUncommittedChangesStrategy: UncommittedChangesStrategy =
  UncommittedChangesStrategy.AskForConfirmation

export type BranchCheckoutStrategy =
  | UncommittedChangesStrategy
  | 'require-clean-working-tree'
  | {
      readonly changes: 'leave' | 'bring'
      readonly source: string
      readonly tip: string
    }
