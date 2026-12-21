export type RepositoryId = number
export type OperationScope = 'current' | 'selected' | 'all'
export type SelectionStorage = Pick<Storage, 'getItem' | 'setItem'>
