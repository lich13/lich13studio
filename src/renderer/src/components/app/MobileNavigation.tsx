import { TopView } from '@renderer/components/TopView'
import { handleMobileBack, handleMobileBackForScope, popActiveHistoryRoute } from '@renderer/services/mobile/back'
import { mobileCommand } from '@renderer/services/mobile/runtime'
import { useAppSelector } from '@renderer/store'
import { onBackButtonPress } from '@tauri-apps/api/app'
import { listen } from '@tauri-apps/api/event'
import { History, MessageSquare, Settings } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'

const isVisibleElement = (element: HTMLElement): boolean =>
  Boolean(
    element.getClientRects().length &&
      getComputedStyle(element).visibility !== 'hidden' &&
      getComputedStyle(element).display !== 'none'
  )

const BACK_DEDUP_WINDOW_MS = 80

export function MobileBackHandler() {
  const { pathname, state } = useLocation()
  const navigate = useNavigate()
  const routeRef = useRef({ pathname, state, navigate })
  routeRef.current = { pathname, state, navigate }

  useEffect(() => {
    let disposed = false
    let lastSource: 'app' | 'mobile-event' | null = null
    let lastHandledAt = 0

    const dispatchBack = (source: 'app' | 'mobile-event') => {
      if (disposed) return
      const now = Date.now()
      // Suppress a single duplicate firing when both Tauri's onBackButtonPress and native mobile-back-pressed
      // emit for the same hardware back press, consuming the pair so the next distinct press is never swallowed.
      if (lastSource && lastSource !== source && now - lastHandledAt < BACK_DEDUP_WINDOW_MS) {
        lastSource = null
        return
      }
      lastSource = source
      lastHandledAt = now

      const popups = document.querySelectorAll<HTMLElement>('.ant-select-dropdown, .ant-dropdown, .ant-popover')
      if ([...popups].some(isVisibleElement)) {
        document.activeElement?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true })
        )
        document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
        return
      }
      if (document.querySelector('[data-confirm-dialog="true"]') && handleMobileBackForScope('confirm-dialog')) return
      const confirmCancels = [
        ...document.querySelectorAll<HTMLElement>('.ant-modal-confirm-btns .ant-btn:not(.ant-btn-primary)')
      ].filter(isVisibleElement)
      if (confirmCancels.length) {
        confirmCancels.at(-1)?.click()
        return
      }

      const topPopupId = TopView.peekId()
      if (topPopupId) {
        if (handleMobileBackForScope(topPopupId)) return
        if (topPopupId === 'SearchPopup' && popActiveHistoryRoute()) return
        if (TopView.back()) return
      }

      if (handleMobileBackForScope('mobile-sheet')) return
      if (popActiveHistoryRoute()) return
      const closes = [...document.querySelectorAll<HTMLElement>('.ant-modal-close, .ant-drawer-close')].filter(
        isVisibleElement
      )
      if (closes.length) {
        closes.at(-1)?.click()
        return
      }
      if (handleMobileBack()) return

      const currentPath = routeRef.current.pathname
      const routeState = routeRef.current.state as { fromSettingsIndex?: boolean } | null
      if (currentPath.startsWith('/settings/') && routeState?.fromSettingsIndex) {
        routeRef.current.navigate('/settings')
        return
      }
      if (currentPath !== '/') {
        routeRef.current.navigate('/')
      } else {
        void mobileCommand('background')
      }
    }

    const appBackListener = onBackButtonPress(() => dispatchBack('app')).catch(() => undefined)
    const mobileBackListener = listen('mobile-back-pressed', () => dispatchBack('mobile-event')).catch(() => undefined)
    return () => {
      disposed = true
      void appBackListener.then((value) => value?.unregister()).catch(() => {})
      void mobileBackListener.then((unlisten) => unlisten?.()).catch(() => {})
    }
  }, [])
  return null
}

export default function MobileNavigation() {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const isMultiSelectMode = useAppSelector((state) => state.runtime.chat.isMultiSelectMode)
  const isSettingsSubRoute = pathname.startsWith('/settings/') && pathname !== '/settings/'
  const hidden = isMultiSelectMode || isSettingsSubRoute

  useEffect(() => {
    if (typeof document === 'undefined') return
    if (hidden) {
      document.documentElement.dataset.bottomNav = 'hidden'
    } else {
      delete document.documentElement.dataset.bottomNav
    }
    return () => {
      delete document.documentElement.dataset.bottomNav
    }
  }, [hidden])

  if (hidden) {
    return null
  }

  const tabs = [
    { path: '/', label: t('mobile.chat'), icon: MessageSquare },
    { path: '/history', label: t('mobile.history'), icon: History },
    { path: '/settings', label: t('mobile.settings'), icon: Settings }
  ]

  return (
    <nav className="mobile-navigation" aria-label={t('mobile.navigation')}>
      {tabs.map(({ path, label, icon: Icon }) => {
        const isCurrent =
          path === '/settings' ? pathname === '/settings' || pathname.startsWith('/settings/') : pathname === path
        return (
          <button key={path} type="button" aria-current={isCurrent ? 'page' : undefined} onClick={() => navigate(path)}>
            <Icon size={20} />
            <span>{label}</span>
          </button>
        )
      })}
    </nav>
  )
}
