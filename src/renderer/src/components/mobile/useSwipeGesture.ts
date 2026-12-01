import { useEffect, useRef } from 'react'

export const SYSTEM_BACK_EDGE_INSET_PX = 36

export function isInSystemEdgeZone(
  clientX: number,
  viewportWidth: number,
  edgeInset: number = SYSTEM_BACK_EDGE_INSET_PX
): boolean {
  if (viewportWidth <= 0) return true
  return clientX <= edgeInset || clientX >= viewportWidth - edgeInset
}

export function hasActiveTextSelection(): boolean {
  if (typeof window === 'undefined' || typeof window.getSelection !== 'function') {
    return false
  }
  const selection = window.getSelection()
  return Boolean(selection && !selection.isCollapsed && selection.toString().trim().length > 0)
}

export function hasGestureConflictAncestor(target: EventTarget | null, direction: 'horizontal' | 'vertical'): boolean {
  if (hasActiveTextSelection()) return true
  if (!(target instanceof Element)) return false

  let node: Element | null = target
  while (node && node !== document.body && node !== document.documentElement) {
    const tag = node.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      return true
    }
    if (
      node.getAttribute('contenteditable') === 'true' ||
      node.getAttribute('role') === 'slider' ||
      node.getAttribute('data-swipe-ignore') === 'true' ||
      node.classList.contains('ant-slider')
    ) {
      return true
    }

    const htmlNode = node as HTMLElement
    if (direction === 'horizontal') {
      if (node.getAttribute('data-mobile-sheet') === 'true') {
        return true
      }
      if (htmlNode.scrollWidth > htmlNode.clientWidth + 2) {
        const overflowX = typeof getComputedStyle === 'function' ? getComputedStyle(htmlNode).overflowX : ''
        if (overflowX === 'auto' || overflowX === 'scroll') {
          return true
        }
      }
    } else if (htmlNode.scrollTop > 0) {
      const overflowY = typeof getComputedStyle === 'function' ? getComputedStyle(htmlNode).overflowY : ''
      if (overflowY === 'auto' || overflowY === 'scroll') {
        return true
      }
    }

    node = node.parentElement
  }

  return false
}

export function shouldCompleteSwipe(
  delta: number,
  velocity: number,
  threshold: number,
  velocityThreshold = 0.45
): boolean {
  // Reverse flick cancels completion even if the user briefly crossed the distance threshold.
  if (velocity <= -velocityThreshold) {
    return false
  }
  return delta >= threshold || velocity >= velocityThreshold
}

export interface HorizontalSwipeOptions {
  enabled: boolean
  /** Positive = right swipe (e.g. open left drawer), Negative = left swipe (e.g. close left drawer) */
  direction: 'right' | 'left'
  /** Enforce mid-screen start zone (skipping left/right 36px system gesture edges) */
  respectSystemEdges?: boolean
  maxDistance: number
  thresholdRatio?: number
  onProgress?: (progress: number) => void
  onComplete: () => void
  onCancel?: () => void
}

export function useHorizontalSwipeGesture(
  targetRef: React.RefObject<HTMLElement | null>,
  options: HorizontalSwipeOptions
) {
  const optionsRef = useRef(options)
  optionsRef.current = options

  useEffect(() => {
    const element = targetRef.current
    if (!element || !options.enabled) {
      return
    }

    let activePointerId: number | null = null
    let startX = 0
    let startY = 0
    let lastX = 0
    let lastTime = 0
    let velocity = 0
    let tracking = false
    let locked = false
    let rafId: number | null = null
    let pendingProgress: number | null = null

    const flushProgress = () => {
      rafId = null
      if (pendingProgress !== null) {
        optionsRef.current.onProgress?.(pendingProgress)
        pendingProgress = null
      }
    }

    const scheduleProgress = (progress: number) => {
      pendingProgress = Math.max(0, Math.min(1, progress))
      if (rafId === null) {
        rafId = requestAnimationFrame(flushProgress)
      }
    }

    const resetState = (notifyCancel: boolean) => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
        rafId = null
      }
      pendingProgress = null
      const wasLocked = locked
      activePointerId = null
      tracking = false
      locked = false
      velocity = 0
      if (notifyCancel && wasLocked) {
        optionsRef.current.onCancel?.()
      }
    }

    const onPointerDown = (event: PointerEvent) => {
      if (!optionsRef.current.enabled) return
      if (event.pointerType === 'mouse' && event.button !== 0) return
      if (!event.isPrimary) return

      const viewportWidth = window.innerWidth || document.documentElement.clientWidth
      if (optionsRef.current.respectSystemEdges && isInSystemEdgeZone(event.clientX, viewportWidth)) {
        return
      }
      if (hasGestureConflictAncestor(event.target, 'horizontal')) {
        return
      }

      activePointerId = event.pointerId
      startX = event.clientX
      startY = event.clientY
      lastX = event.clientX
      lastTime = event.timeStamp || performance.now()
      velocity = 0
      tracking = true
      locked = false
    }

    const onPointerMove = (event: PointerEvent) => {
      if (!tracking || event.pointerId !== activePointerId) return

      const dx = event.clientX - startX
      const dy = event.clientY - startY
      const signedDelta = optionsRef.current.direction === 'right' ? dx : -dx

      if (!locked) {
        const absDx = Math.abs(dx)
        const absDy = Math.abs(dy)
        if (absDx < 10 && absDy < 10) return
        if (absDy > absDx * 0.85 || signedDelta <= 0) {
          resetState(false)
          return
        }
        locked = true
      }

      const now = event.timeStamp || performance.now()
      const dt = Math.max(1, now - lastTime)
      const stepSigned = optionsRef.current.direction === 'right' ? event.clientX - lastX : lastX - event.clientX
      velocity = stepSigned / dt
      lastX = event.clientX
      lastTime = now

      const maxDist = Math.max(1, optionsRef.current.maxDistance)
      scheduleProgress(signedDelta / maxDist)
    }

    const onPointerUp = (event: PointerEvent) => {
      if (!tracking || event.pointerId !== activePointerId) return
      if (!locked) {
        resetState(false)
        return
      }

      if (rafId !== null) {
        cancelAnimationFrame(rafId)
        rafId = null
      }
      pendingProgress = null

      const dx = event.clientX - startX
      const signedDelta = optionsRef.current.direction === 'right' ? dx : -dx
      const maxDist = Math.max(1, optionsRef.current.maxDistance)
      const threshold = maxDist * (optionsRef.current.thresholdRatio ?? 0.35)
      const completed = shouldCompleteSwipe(signedDelta, velocity, threshold)

      activePointerId = null
      tracking = false
      locked = false
      velocity = 0

      if (completed) {
        optionsRef.current.onComplete()
      } else {
        optionsRef.current.onCancel?.()
      }
    }

    const onPointerCancel = (event: PointerEvent) => {
      if (event.pointerId !== activePointerId) return
      resetState(true)
    }

    element.addEventListener('pointerdown', onPointerDown, { passive: true })
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerup', onPointerUp, { passive: true })
    window.addEventListener('pointercancel', onPointerCancel, { passive: true })

    return () => {
      resetState(false)
      element.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerCancel)
    }
  }, [targetRef, options.enabled])
}

export interface VerticalDismissSwipeOptions {
  enabled: boolean
  maxDistance: number
  thresholdRatio?: number
  onProgress?: (offsetPx: number) => void
  onDismiss: () => void
  onCancel?: () => void
}

export function useVerticalDismissGesture(
  targetRef: React.RefObject<HTMLElement | null>,
  options: VerticalDismissSwipeOptions
) {
  const optionsRef = useRef(options)
  optionsRef.current = options

  useEffect(() => {
    const element = targetRef.current
    if (!element || !options.enabled) return

    let activePointerId: number | null = null
    let startX = 0
    let startY = 0
    let lastY = 0
    let lastTime = 0
    let velocity = 0
    let tracking = false
    let locked = false
    let rafId: number | null = null
    let pendingOffset: number | null = null

    const flush = () => {
      rafId = null
      if (pendingOffset !== null) {
        optionsRef.current.onProgress?.(pendingOffset)
        pendingOffset = null
      }
    }

    const resetState = (notifyCancel: boolean) => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
        rafId = null
      }
      pendingOffset = null
      const wasLocked = locked
      activePointerId = null
      tracking = false
      locked = false
      velocity = 0
      if (notifyCancel && wasLocked) {
        optionsRef.current.onCancel?.()
      }
    }

    const onPointerDown = (event: PointerEvent) => {
      if (!optionsRef.current.enabled) return
      if (event.pointerType === 'mouse' && event.button !== 0) return
      if (!event.isPrimary) return
      if (hasGestureConflictAncestor(event.target, 'vertical')) return

      activePointerId = event.pointerId
      startX = event.clientX
      startY = event.clientY
      lastY = event.clientY
      lastTime = event.timeStamp || performance.now()
      velocity = 0
      tracking = true
      locked = false
    }

    const onPointerMove = (event: PointerEvent) => {
      if (!tracking || event.pointerId !== activePointerId) return
      const dx = event.clientX - startX
      const dy = event.clientY - startY

      if (!locked) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return
        if (Math.abs(dx) > Math.abs(dy) || dy <= 0) {
          resetState(false)
          return
        }
        locked = true
      }

      const now = event.timeStamp || performance.now()
      const dt = Math.max(1, now - lastTime)
      velocity = (event.clientY - lastY) / dt
      lastY = event.clientY
      lastTime = now

      pendingOffset = Math.max(0, dy)
      if (rafId === null) {
        rafId = requestAnimationFrame(flush)
      }
    }

    const onPointerUp = (event: PointerEvent) => {
      if (!tracking || event.pointerId !== activePointerId) return
      if (!locked) {
        resetState(false)
        return
      }
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
        rafId = null
      }
      pendingOffset = null

      const dy = event.clientY - startY
      const threshold = Math.max(64, optionsRef.current.maxDistance * (optionsRef.current.thresholdRatio ?? 0.3))
      const dismissed = shouldCompleteSwipe(dy, velocity, threshold)

      activePointerId = null
      tracking = false
      locked = false
      velocity = 0

      if (dismissed) {
        optionsRef.current.onDismiss()
      } else {
        optionsRef.current.onCancel?.()
      }
    }

    const onPointerCancel = (event: PointerEvent) => {
      if (event.pointerId !== activePointerId) return
      resetState(true)
    }

    element.addEventListener('pointerdown', onPointerDown, { passive: true })
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerup', onPointerUp, { passive: true })
    window.addEventListener('pointercancel', onPointerCancel, { passive: true })

    return () => {
      resetState(false)
      element.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerCancel)
    }
  }, [targetRef, options.enabled])
}
