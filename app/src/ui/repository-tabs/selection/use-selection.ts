import * as React from 'react'
import { repositorySelection } from './selection-store'

export function useRepositorySelection() {
  const [ids, setIds] = React.useState(() => repositorySelection.snapshot())
  React.useEffect(() => {
    const unsubscribe = repositorySelection.subscribe(() =>
      setIds(repositorySelection.snapshot())
    )
    setIds(repositorySelection.snapshot())
    return unsubscribe
  }, [])
  return ids
}
