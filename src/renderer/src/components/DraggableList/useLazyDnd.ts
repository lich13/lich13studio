import type * as DndModuleNamespace from '@hello-pangea/dnd'
import { runtimeCapabilities } from '@renderer/services/mobile/runtime'
import { useEffect, useState } from 'react'

type DndModule = typeof DndModuleNamespace

let cachedDnd: DndModule | null = null
let loadPromise: Promise<DndModule> | null = null

export function loadDndModule(): Promise<DndModule> {
  if (cachedDnd) {
    return Promise.resolve(cachedDnd)
  }
  if (!loadPromise) {
    loadPromise = import('@hello-pangea/dnd')
      .then((mod) => {
        cachedDnd = mod
        return mod
      })
      .catch((error) => {
        loadPromise = null
        throw error
      })
  }
  return loadPromise
}

export function useLazyDnd(enabled = !runtimeCapabilities.android): DndModule | null {
  const [dnd, setDnd] = useState<DndModule | null>(() => (enabled ? cachedDnd : null))

  useEffect(() => {
    if (!enabled || dnd) {
      return
    }
    let cancelled = false
    void loadDndModule()
      .then((mod) => {
        if (!cancelled) {
          setDnd(mod)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [enabled, dnd])

  return enabled ? dnd : null
}
