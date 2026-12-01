// @vitest-environment jsdom
import { act, createElement, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  hasGestureConflictAncestor,
  isInSystemEdgeZone,
  shouldCompleteSwipe,
  useHorizontalSwipeGesture
} from './useSwipeGesture'

function createPointerEvent(type: string, init: Partial<PointerEventInit> & { clientX: number; clientY: number }) {
  const event = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent
  Object.defineProperties(event, {
    pointerId: { value: init.pointerId ?? 1 },
    pointerType: { value: init.pointerType ?? 'touch' },
    isPrimary: { value: init.isPrimary ?? true },
    button: { value: init.button ?? 0 },
    clientX: { value: init.clientX },
    clientY: { value: init.clientY }
  })
  return event
}

describe('useSwipeGesture helpers', () => {
  it('excludes left and right 36px system gesture edge zones', () => {
    expect(isInSystemEdgeZone(0, 360)).toBe(true)
    expect(isInSystemEdgeZone(36, 360)).toBe(true)
    expect(isInSystemEdgeZone(37, 360)).toBe(false)
    expect(isInSystemEdgeZone(180, 360)).toBe(false)
    expect(isInSystemEdgeZone(323, 360)).toBe(false)
    expect(isInSystemEdgeZone(324, 360)).toBe(true)
    expect(isInSystemEdgeZone(360, 360)).toBe(true)
    expect(isInSystemEdgeZone(100, 0)).toBe(true)
  })

  it('detects form controls, sliders, swipe-ignore, and horizontally scrollable ancestors', () => {
    const wrapper = document.createElement('div')
    const input = document.createElement('input')
    const slider = document.createElement('div')
    slider.className = 'ant-slider'
    const sliderChild = document.createElement('span')
    slider.appendChild(sliderChild)

    const ignoreBox = document.createElement('div')
    ignoreBox.setAttribute('data-swipe-ignore', 'true')
    const ignoreChild = document.createElement('button')
    ignoreBox.appendChild(ignoreChild)

    const scroller = document.createElement('div')
    scroller.style.overflowX = 'auto'
    Object.defineProperty(scroller, 'scrollWidth', { value: 600, configurable: true })
    Object.defineProperty(scroller, 'clientWidth', { value: 300, configurable: true })
    const scrollerChild = document.createElement('code')
    scroller.appendChild(scrollerChild)

    const plain = document.createElement('p')
    const sheet = document.createElement('div')
    sheet.setAttribute('data-mobile-sheet', 'true')
    const sheetChild = document.createElement('div')
    sheet.appendChild(sheetChild)
    wrapper.append(input, slider, ignoreBox, scroller, sheet, plain)
    document.body.appendChild(wrapper)

    try {
      expect(hasGestureConflictAncestor(input, 'horizontal')).toBe(true)
      expect(hasGestureConflictAncestor(sliderChild, 'horizontal')).toBe(true)
      expect(hasGestureConflictAncestor(ignoreChild, 'horizontal')).toBe(true)
      expect(hasGestureConflictAncestor(scrollerChild, 'horizontal')).toBe(true)
      expect(hasGestureConflictAncestor(sheetChild, 'horizontal')).toBe(true)
      expect(hasGestureConflictAncestor(sheetChild, 'vertical')).toBe(false)
      expect(hasGestureConflictAncestor(plain, 'horizontal')).toBe(false)
    } finally {
      wrapper.remove()
    }
  })

  it('cancels completion on strong reverse flick even past distance threshold', () => {
    expect(shouldCompleteSwipe(120, 0.1, 90)).toBe(true)
    expect(shouldCompleteSwipe(30, 0.7, 90)).toBe(true)
    expect(shouldCompleteSwipe(30, 0.1, 90)).toBe(false)
    // User dragged past threshold then flicked sharply back toward origin
    expect(shouldCompleteSwipe(120, -0.6, 90)).toBe(false)
  })
})

describe('useHorizontalSwipeGesture hook', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    Object.defineProperty(window, 'innerWidth', { value: 360, configurable: true })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
    vi.unstubAllGlobals()
  })

  it('ignores system-edge starts, completes mid-screen right swipes, and handles pointercancel & vertical scroll', async () => {
    const onComplete = vi.fn()
    const onCancel = vi.fn()
    const onProgress = vi.fn()

    function Harness() {
      const ref = useRef<HTMLDivElement>(null)
      useHorizontalSwipeGesture(ref, {
        enabled: true,
        direction: 'right',
        respectSystemEdges: true,
        maxDistance: 240,
        thresholdRatio: 0.35,
        onProgress,
        onComplete,
        onCancel
      })
      return createElement('div', { ref, 'data-testid': 'swipe-surface' })
    }

    await act(async () => {
      root.render(createElement(Harness))
    })

    const surface = container.querySelector('[data-testid="swipe-surface"]') as HTMLDivElement

    // 1. Edge start (x=12) must be ignored to avoid conflicting with Android back gesture
    act(() => {
      surface.dispatchEvent(createPointerEvent('pointerdown', { clientX: 12, clientY: 200 }))
      window.dispatchEvent(createPointerEvent('pointermove', { clientX: 160, clientY: 200 }))
      window.dispatchEvent(createPointerEvent('pointerup', { clientX: 160, clientY: 200 }))
    })
    expect(onComplete).not.toHaveBeenCalled()

    // 2. Vertical scroll must not hijack into horizontal drawer open
    act(() => {
      surface.dispatchEvent(createPointerEvent('pointerdown', { clientX: 120, clientY: 200 }))
      window.dispatchEvent(createPointerEvent('pointermove', { clientX: 132, clientY: 260 }))
      window.dispatchEvent(createPointerEvent('pointerup', { clientX: 140, clientY: 320 }))
    })
    expect(onComplete).not.toHaveBeenCalled()

    // 3. pointercancel resets state cleanly via onCancel
    act(() => {
      surface.dispatchEvent(createPointerEvent('pointerdown', { clientX: 100, clientY: 200 }))
      window.dispatchEvent(createPointerEvent('pointermove', { clientX: 180, clientY: 202 }))
      window.dispatchEvent(createPointerEvent('pointercancel', { clientX: 180, clientY: 202 }))
    })
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onComplete).not.toHaveBeenCalled()

    // 4. Mid-screen right swipe past threshold completes cleanly
    act(() => {
      surface.dispatchEvent(createPointerEvent('pointerdown', { clientX: 100, clientY: 200 }))
      window.dispatchEvent(createPointerEvent('pointermove', { clientX: 210, clientY: 204 }))
      window.dispatchEvent(createPointerEvent('pointerup', { clientX: 220, clientY: 204 }))
    })
    expect(onComplete).toHaveBeenCalledTimes(1)
  })
})
