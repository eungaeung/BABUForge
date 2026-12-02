import { useCallback, useEffect, useState } from 'react'
import type { TreeData, TreeKind } from '@shared/tree'
import { api, onCoreEvent } from '../../api'

/** Live tree data for one kind. Refetches whenever the core reports a change. */
export function useTree(kind: TreeKind): {
  data: TreeData
  setData: React.Dispatch<React.SetStateAction<TreeData>>
  reload: () => void
} {
  const [data, setData] = useState<TreeData>({ folders: [], items: [] })
  const reload = useCallback(() => {
    void api.tree(kind).then(setData)
  }, [kind])
  useEffect(() => {
    reload()
    return onCoreEvent((e) => {
      if (e.type === 'tree' && e.kind === kind) reload()
    })
  }, [kind, reload])
  return { data, setData, reload }
}
