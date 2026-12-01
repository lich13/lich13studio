import { createContext, use, useEffect, useRef } from 'react'

export const MobileBackScopeContext = createContext<string | undefined>(undefined)

type BackEntry = {
  callback: () => boolean | void
  scope?: string
  lowPriority?: boolean
}

const actions: BackEntry[] = []
let activeHistoryBackHandler: (() => boolean) | null = null

export function registerActiveHistoryBackHandler(handler: () => boolean): () => void {
  activeHistoryBackHandler = handler
  return () => {
    if (activeHistoryBackHandler === handler) {
      activeHistoryBackHandler = null
    }
  }
}

export function popActiveHistoryRoute(): boolean {
  return activeHistoryBackHandler ? activeHistoryBackHandler() : false
}

export function useMobileBack(
  active: boolean,
  action: () => boolean | void,
  scope?: string,
  options?: { lowPriority?: boolean }
) {
  const inheritedScope = use(MobileBackScopeContext)
  const resolvedScope = scope ?? inheritedScope
  const lowPriority = Boolean(options?.lowPriority)
  const current = useRef(action)
  current.current = action
  useEffect(() => {
    if (!active) return
    const entry: BackEntry = {
      callback: () => current.current(),
      scope: resolvedScope,
      lowPriority
    }
    actions.push(entry)
    return () => {
      const index = actions.indexOf(entry)
      if (index >= 0) actions.splice(index, 1)
    }
  }, [active, resolvedScope, lowPriority])
}

export function handleMobileBackForScope(scope: string, options?: { skipLowPriority?: boolean }): boolean {
  for (let i = actions.length - 1; i >= 0; i -= 1) {
    const entry = actions[i]
    if (entry.scope !== scope || entry.lowPriority) continue
    const result = entry.callback()
    if (result !== false) {
      return true
    }
  }
  if (options?.skipLowPriority) {
    return false
  }
  for (let i = actions.length - 1; i >= 0; i -= 1) {
    const entry = actions[i]
    if (entry.scope !== scope || !entry.lowPriority) continue
    const result = entry.callback()
    if (result !== false) {
      return true
    }
  }
  return false
}

export function handleMobileBack(): boolean {
  for (let i = actions.length - 1; i >= 0; i -= 1) {
    const entry = actions[i]
    if (entry.lowPriority) continue
    const result = entry.callback()
    if (result !== false) {
      return true
    }
  }
  for (let i = actions.length - 1; i >= 0; i -= 1) {
    const entry = actions[i]
    if (!entry.lowPriority) continue
    const result = entry.callback()
    if (result !== false) {
      return true
    }
  }
  return false
}

export type MobileOverlayLayer = 'drawer' | 'sheet'

type OverlayEscapeEntry = {
  callback: () => void
  layer: MobileOverlayLayer
  scope?: string
}

const overlayEscapeEntries: OverlayEscapeEntry[] = []
let overlayEscapeListenerAttached = false

const SHEET_BLOCKING_POPUP_SELECTOR =
  '[data-confirm-dialog="true"], .ant-modal-confirm, .ant-select-dropdown, .ant-dropdown, .ant-popover, .ant-image-preview-wrap, dialog[open]'
const DRAWER_BLOCKING_POPUP_SELECTOR = `${SHEET_BLOCKING_POPUP_SELECTOR}, .ant-modal, .ant-drawer`
const HIDDEN_POPUP_CLASS_RE = /(?:^|\s)ant-[\w-]+-hidden(?:\s|$)/

const isVisiblePopupElement = (element: HTMLElement): boolean => {
  const target = element.classList.contains('ant-drawer')
    ? (element.querySelector<HTMLElement>('.ant-drawer-content-wrapper') ?? element)
    : element
  if (target instanceof HTMLDialogElement && !target.open) return false
  for (let current: HTMLElement | null = target; current; current = current.parentElement) {
    if (current.hidden || current.getAttribute('aria-hidden') === 'true') return false
    if (HIDDEN_POPUP_CLASS_RE.test(current.className)) return false
    const style = getComputedStyle(current)
    if (style.display === 'none' || style.visibility === 'hidden') return false
  }
  if (document.documentElement.getClientRects().length > 0) {
    return target.getClientRects().length > 0
  }
  return true
}

const hasVisibleBlockingPopup = (layer: MobileOverlayLayer): boolean => {
  if (typeof document === 'undefined') return false
  const selector = layer === 'sheet' ? SHEET_BLOCKING_POPUP_SELECTOR : DRAWER_BLOCKING_POPUP_SELECTOR
  return Array.from(document.querySelectorAll<HTMLElement>(selector), isVisiblePopupElement).some(Boolean)
}

const isDrawerBuriedUnderTopView = (drawerScope?: string): boolean => {
  if (typeof document === 'undefined') return false
  const containers = document.querySelectorAll<HTMLElement>('.topview-fullscreen-container[data-topview-id]')
  if (containers.length === 0) return false
  const topViewId = containers[containers.length - 1]?.getAttribute('data-topview-id')
  return Boolean(topViewId && topViewId !== drawerScope)
}

const handleOverlayEscapeKeyDown = (event: KeyboardEvent) => {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
  if (event.key !== 'Escape' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (overlayEscapeEntries.length === 0) return

  // Always dismiss topmost sheet layer (z-index 1060) before any drawer beneath it (z-index 1050)
  for (let i = overlayEscapeEntries.length - 1; i >= 0; i -= 1) {
    const entry = overlayEscapeEntries[i]
    if (entry.layer === 'sheet') {
      if (hasVisibleBlockingPopup('sheet')) return
      event.preventDefault()
      event.stopPropagation()
      entry.callback()
      return
    }
  }

  const topDrawer = overlayEscapeEntries.at(-1)
  if (topDrawer) {
    if (hasVisibleBlockingPopup('drawer') || isDrawerBuriedUnderTopView(topDrawer.scope)) return
    event.preventDefault()
    event.stopPropagation()
    if (topDrawer.scope && handleMobileBackForScope(topDrawer.scope, { skipLowPriority: true })) {
      return
    }
    topDrawer.callback()
  }
}

export function useMobileOverlayEscape(
  active: boolean,
  onClose: () => void,
  layer: MobileOverlayLayer,
  scope?: string
) {
  const inheritedScope = use(MobileBackScopeContext)
  const resolvedScope = scope ?? inheritedScope
  const current = useRef(onClose)
  current.current = onClose

  useEffect(() => {
    if (!active || typeof window === 'undefined') return
    const entry: OverlayEscapeEntry = {
      callback: () => current.current(),
      layer,
      scope: resolvedScope
    }
    overlayEscapeEntries.push(entry)
    if (!overlayEscapeListenerAttached) {
      window.addEventListener('keydown', handleOverlayEscapeKeyDown)
      overlayEscapeListenerAttached = true
    }
    return () => {
      const index = overlayEscapeEntries.indexOf(entry)
      if (index >= 0) overlayEscapeEntries.splice(index, 1)
      if (overlayEscapeEntries.length === 0 && overlayEscapeListenerAttached) {
        window.removeEventListener('keydown', handleOverlayEscapeKeyDown)
        overlayEscapeListenerAttached = false
      }
    }
  }, [active, layer, resolvedScope])
}
