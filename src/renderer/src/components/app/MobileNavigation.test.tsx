// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  appBackHandlers: [] as Array<() => void>,
  appBackUnregister: vi.fn(),
  mobileBackHandlers: [] as Array<() => void>,
  mobileBackUnlisten: vi.fn(),
  rejectRegistrations: false,
  mobileCommand: vi.fn(async () => ({})),
  isMultiSelectMode: false
}))

vi.mock('@renderer/store', () => ({
  useAppSelector: (selector: (state: any) => unknown) =>
    selector({
      runtime: {
        chat: {
          isMultiSelectMode: mocks.isMultiSelectMode
        }
      }
    })
}))

vi.mock('@tauri-apps/api/app', () => ({
  onBackButtonPress: vi.fn(async (handler: () => void) => {
    if (mocks.rejectRegistrations) throw new Error('unavailable')
    mocks.appBackHandlers.push(handler)
    return { unregister: mocks.appBackUnregister }
  })
}))

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (event: string, handler: () => void) => {
    if (mocks.rejectRegistrations) throw new Error('unavailable')
    if (event === 'mobile-back-pressed') {
      mocks.mobileBackHandlers.push(handler)
    }
    return mocks.mobileBackUnlisten
  })
}))

vi.mock('@renderer/services/mobile/runtime', () => ({
  mobileCommand: (...args: any[]) => mocks.mobileCommand(...args)
}))

vi.mock('@renderer/hooks/useAppInit', () => ({ useAppInit: () => {} }))
vi.mock('@renderer/hooks/useShortcuts', () => ({ useShortcuts: () => ({ shortcuts: [] }) }))
vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({ t: (key: string) => key })
}))

import ConfirmDialog from '@renderer/components/ConfirmDialog'
import { MobileBottomSheet, MobileDrawer } from '@renderer/components/mobile'
import GeneralPopup from '@renderer/components/Popups/GeneralPopup'
import TopViewContainer, { TopView } from '@renderer/components/TopView'
import { useMobileBack } from '@renderer/services/mobile/back'

import MobileNavigation, { MobileBackHandler } from './MobileNavigation'

function RouteController({ onNavigateRef }: { onNavigateRef: (nav: ReturnType<typeof useNavigate>) => void }) {
  const navigate = useNavigate()
  onNavigateRef(navigate)
  return null
}

describe('MobileBackHandler', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
    mocks.appBackHandlers.length = 0
    mocks.mobileBackHandlers.length = 0
    mocks.appBackUnregister.mockClear()
    mocks.mobileBackUnlisten.mockClear()
    mocks.rejectRegistrations = false
    mocks.mobileCommand.mockClear()
    mocks.isMultiSelectMode = false
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => {
      TopView.clear()
      root.unmount()
    })
    container.remove()
  })

  it('handles native mobile-back-pressed on recreated activities without listener churn across routes', async () => {
    let navigateFn!: ReturnType<typeof useNavigate>

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/settings/provider']}>
          <TopViewContainer>
            <MobileBackHandler />
            <RouteController onNavigateRef={(nav) => (navigateFn = nav)} />
          </TopViewContainer>
        </MemoryRouter>
      )
    })

    expect(mocks.appBackHandlers).toHaveLength(1)
    expect(mocks.mobileBackHandlers).toHaveLength(1)

    const onCancel = vi.fn(() => TopView.hide('CCSImport-1'))
    act(() => {
      TopView.show(<div data-testid="import-modal">import</div>, 'CCSImport-1', onCancel)
    })
    expect(TopView.peekId()).toBe('CCSImport-1')

    act(() => {
      mocks.mobileBackHandlers[0]()
    })
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(TopView.peekId()).toBeUndefined()
    expect(mocks.mobileCommand).not.toHaveBeenCalled()

    // Second back press navigates from /settings/provider to / without re-subscribing listeners.
    act(() => {
      mocks.mobileBackHandlers[0]()
    })
    expect(mocks.appBackHandlers).toHaveLength(1)
    expect(mocks.mobileBackHandlers).toHaveLength(1)
    expect(mocks.appBackUnregister).not.toHaveBeenCalled()
    expect(mocks.mobileBackUnlisten).not.toHaveBeenCalled()
    expect(mocks.mobileCommand).not.toHaveBeenCalled()

    // Third back press at root backgrounds the task.
    act(() => {
      mocks.mobileBackHandlers[0]()
    })
    expect(mocks.mobileCommand).toHaveBeenCalledTimes(1)
    expect(mocks.mobileCommand).toHaveBeenCalledWith('background')

    // Navigating again keeps the single subscription active until unmount.
    act(() => {
      navigateFn('/settings/provider')
    })
    expect(mocks.appBackHandlers).toHaveLength(1)
    expect(mocks.mobileBackHandlers).toHaveLength(1)

    await act(async () => {
      root.unmount()
    })
    expect(mocks.appBackUnregister).toHaveBeenCalledTimes(1)
    expect(mocks.mobileBackUnlisten).toHaveBeenCalledTimes(1)

    // Late callback invocations after unmount are ignored.
    act(() => {
      mocks.mobileBackHandlers[0]()
    })
    expect(mocks.mobileCommand).toHaveBeenCalledTimes(1)
  })

  it('handles popup dismissal via onBackButtonPress and tolerates missing Tauri listeners', async () => {
    const dropdown = document.createElement('div')
    dropdown.className = 'ant-select-dropdown'
    vi.spyOn(dropdown, 'getClientRects').mockReturnValue([new DOMRect(0, 0, 100, 80)] as unknown as DOMRectList)
    document.body.appendChild(dropdown)

    const escapeSpy = vi.fn()
    document.body.addEventListener('keydown', escapeSpy)

    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/']}>
            <MobileBackHandler />
          </MemoryRouter>
        )
      })

      act(() => {
        mocks.appBackHandlers[0]()
      })
      expect(escapeSpy).toHaveBeenCalledTimes(1)
      expect(mocks.mobileCommand).not.toHaveBeenCalled()

      await act(async () => {
        root.unmount()
      })

      // Re-mount when Tauri bridge rejects listener registration: must not produce unhandled rejections.
      mocks.rejectRegistrations = true
      root = createRoot(container)
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/']}>
            <MobileBackHandler />
          </MemoryRouter>
        )
      })
    } finally {
      document.body.removeEventListener('keydown', escapeSpy)
      dropdown.remove()
    }
  })

  it('cancels ConfirmDialog and unwinds nested useMobileBack inside GeneralPopup-<n> before backgrounding', async () => {
    let confirmOpen = true
    const onConfirmCancel = vi.fn(() => {
      confirmOpen = false
    })
    const onInnerBack = vi.fn()

    function InnerPopupView({ detailOpen }: { detailOpen: boolean }) {
      useMobileBack(detailOpen, onInnerBack)
      return <div>inner</div>
    }

    function Harness({ showConfirm }: { showConfirm: boolean }) {
      return (
        <MemoryRouter initialEntries={['/']}>
          <TopViewContainer>
            <MobileBackHandler />
            {showConfirm && (
              <ConfirmDialog x={40} y={40} message="Delete file?" onConfirm={vi.fn()} onCancel={onConfirmCancel} />
            )}
          </TopViewContainer>
        </MemoryRouter>
      )
    }

    await act(async () => {
      root.render(<Harness showConfirm={confirmOpen} />)
    })

    // Pressing Android Back while ConfirmDialog is open cancels ConfirmDialog instead of backgrounding
    act(() => {
      mocks.mobileBackHandlers[0]()
    })
    expect(onConfirmCancel).toHaveBeenCalledTimes(1)
    expect(mocks.mobileCommand).not.toHaveBeenCalled()

    await act(async () => {
      root.render(<Harness showConfirm={false} />)
    })

    // Open GeneralPopup (now GeneralPopup-<n>) with an inner useMobileBack registration
    let popupResolved = false
    await act(async () => {
      void GeneralPopup.show({ content: <InnerPopupView detailOpen={true} /> }).then(() => {
        popupResolved = true
      })
    })
    expect(TopView.peekId()).toMatch(/^GeneralPopup-\d+$/)

    // First Back triggers inner useMobileBack without closing GeneralPopup
    act(() => {
      mocks.mobileBackHandlers[0]()
    })
    expect(onInnerBack).toHaveBeenCalledTimes(1)
    expect(popupResolved).toBe(false)
    expect(TopView.peekId()).toMatch(/^GeneralPopup-\d+$/)

    // When inner detail closes, next Back dismisses GeneralPopup and resolves its Promise
    TopView.clear()
    await act(async () => {
      void GeneralPopup.show({ content: <InnerPopupView detailOpen={false} /> }).then(() => {
        popupResolved = true
      })
    })
    await act(async () => {
      mocks.mobileBackHandlers[0]()
      await Promise.resolve()
    })
    expect(popupResolved).toBe(true)
    expect(TopView.peekId()).toBeUndefined()
    expect(mocks.mobileCommand).not.toHaveBeenCalled()
  })

  it('deduplicates cross-source hardware back double-fire, unwinds scoped drawer sub-views, and supports 3-tab bottom nav', async () => {
    const onExitManage = vi.fn()
    const onCloseDrawer = vi.fn(() => TopView.hide('AssistantsDrawer'))
    let currentNavigate!: ReturnType<typeof useNavigate>

    function ScopedDrawerContent({ manageMode }: { manageMode: boolean }) {
      useMobileBack(manageMode, onExitManage, 'AssistantsDrawer')
      return <div data-testid="drawer-inner">drawer</div>
    }

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/']}>
          <TopViewContainer>
            <MobileBackHandler />
            <RouteController onNavigateRef={(nav) => (currentNavigate = nav)} />
            <MobileNavigation />
          </TopViewContainer>
        </MemoryRouter>
      )
    })

    // 3-tab bottom navigation: Chat / History / Settings
    const navButtons = [...container.querySelectorAll('nav.mobile-navigation button')]
    expect(navButtons).toHaveLength(3)
    expect(navButtons.map((b) => b.textContent)).toEqual(['mobile.chat', 'mobile.history', 'mobile.settings'])

    // Open AssistantsDrawer with nested manage mode active
    await act(async () => {
      TopView.show(<ScopedDrawerContent manageMode={true} />, 'AssistantsDrawer', onCloseDrawer)
    })

    // Cross-source duplicate back within 80ms fires ONLY once -> exits manage mode without closing drawer
    act(() => {
      mocks.appBackHandlers[0]()
      mocks.mobileBackHandlers[0]()
    })
    expect(onExitManage).toHaveBeenCalledTimes(1)
    expect(onCloseDrawer).not.toHaveBeenCalled()
    expect(TopView.peekId()).toBe('AssistantsDrawer')

    // Re-render drawer without manage mode, then press Back -> closes AssistantsDrawer
    await act(async () => {
      TopView.hide('AssistantsDrawer')
      TopView.show(<ScopedDrawerContent manageMode={false} />, 'AssistantsDrawer', onCloseDrawer)
    })
    act(() => {
      mocks.mobileBackHandlers[0]()
    })
    expect(onCloseDrawer).toHaveBeenCalledTimes(1)
    expect(TopView.peekId()).toBeUndefined()

    // Entering /settings/provider from settings index hides bottom nav and unwinds to /settings first
    await act(async () => {
      currentNavigate('/settings/provider', { state: { fromSettingsIndex: true } })
    })
    expect(container.querySelector('nav.mobile-navigation')).toBeNull()

    act(() => {
      mocks.mobileBackHandlers[0]()
    })
    expect(container.querySelector('nav.mobile-navigation')).not.toBeNull()
    expect(mocks.mobileCommand).not.toHaveBeenCalled()
  })

  it('prevents background unscoped back handlers from hijacking GeneralPopup-<n> and unwinds mobile-sheet before ant-modal', async () => {
    vi.useFakeTimers()
    try {
      const onBackgroundBack = vi.fn()
      const onCloseSheet = vi.fn()

      function BackgroundPage({ active, sheetOpen }: { active: boolean; sheetOpen: boolean }) {
        useMobileBack(active, onBackgroundBack)
        useMobileBack(sheetOpen, onCloseSheet, 'mobile-sheet')
        return <div>bg</div>
      }

      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/']}>
            <TopViewContainer>
              <MobileBackHandler />
              <BackgroundPage active={true} sheetOpen={false} />
            </TopViewContainer>
          </MemoryRouter>
        )
      })

      // Open a GeneralPopup above a background view that holds an unscoped useMobileBack handler.
      let popupClosed = false
      await act(async () => {
        void GeneralPopup.show({ content: <div>modal body</div> }).then(() => {
          popupClosed = true
        })
      })

      vi.advanceTimersByTime(100)
      await act(async () => {
        mocks.mobileBackHandlers[0]()
        await Promise.resolve()
      })
      expect(popupClosed).toBe(true)
      expect(onBackgroundBack).not.toHaveBeenCalled()
      expect(TopView.peekId()).toBeUndefined()

      // When a React-state MobileBottomSheet ('mobile-sheet') is open over an AntD modal, Back closes the sheet first.
      const fakeModalClose = document.createElement('button')
      fakeModalClose.className = 'ant-modal-close'
      const onModalCloseClick = vi.fn()
      fakeModalClose.addEventListener('click', onModalCloseClick)
      vi.spyOn(fakeModalClose, 'getClientRects').mockReturnValue([new DOMRect(0, 0, 44, 44)] as unknown as DOMRectList)
      document.body.appendChild(fakeModalClose)

      try {
        await act(async () => {
          root.render(
            <MemoryRouter initialEntries={['/']}>
              <TopViewContainer>
                <MobileBackHandler />
                <BackgroundPage active={false} sheetOpen={true} />
              </TopViewContainer>
            </MemoryRouter>
          )
        })

        vi.advanceTimersByTime(100)
        act(() => {
          mocks.mobileBackHandlers[0]()
        })
        expect(onCloseSheet).toHaveBeenCalledTimes(1)
        expect(onModalCloseClick).not.toHaveBeenCalled()
      } finally {
        fakeModalClose.remove()
      }
    } finally {
      vi.useRealTimers()
    }
  })

  it('portals MobileBottomSheet and MobileDrawer to document.body while preserving MobileBackScopeContext and dismissal', async () => {
    const onCloseDrawer = vi.fn()
    const onCloseSheet = vi.fn()
    const onCancelPopup = vi.fn(() => TopView.hide('ScopedOverlay'))

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/']}>
          <TopViewContainer>
            <MobileBackHandler />
            <div style={{ position: 'relative', zIndex: 2 }}>
              <MobileDrawer open={true} title="Drawer" onClose={onCloseDrawer} testId="portaled-drawer">
                <div>drawer body</div>
              </MobileDrawer>
            </div>
          </TopViewContainer>
        </MemoryRouter>
      )
    })

    const drawer = document.body.querySelector('[data-testid="portaled-drawer"]')
    expect(drawer).not.toBeNull()
    expect(drawer?.parentElement).toBe(document.body)
    expect(container.querySelector('[data-testid="portaled-drawer"]')).toBeNull()

    await act(async () => {
      TopView.show(
        <MobileBottomSheet open={true} title="Scoped Sheet" onClose={onCloseSheet} testId="portaled-sheet">
          <div>sheet body</div>
        </MobileBottomSheet>,
        'ScopedOverlay',
        onCancelPopup
      )
    })

    const sheet = document.body.querySelector('[data-testid="portaled-sheet"]')
    expect(sheet).not.toBeNull()
    expect(sheet?.parentElement).toBe(document.body)
    expect(container.querySelector('[data-testid="portaled-sheet"]')).toBeNull()

    // Backdrop click on the portaled sheet triggers onClose
    act(() => {
      ;(sheet?.firstElementChild as HTMLElement | null)?.click()
    })
    expect(onCloseSheet).toHaveBeenCalledTimes(1)

    // Android Back unwinds the portaled MobileBottomSheet via inherited TopView MobileBackScopeContext first
    act(() => {
      mocks.mobileBackHandlers[0]()
    })
    expect(onCloseSheet).toHaveBeenCalledTimes(2)
    expect(onCancelPopup).not.toHaveBeenCalled()
    expect(onCloseDrawer).not.toHaveBeenCalled()

    // Dismissing TopView leaves the portaled MobileDrawer, which handles backdrop click and Back press
    act(() => {
      TopView.hide('ScopedOverlay')
    })
    act(() => {
      ;(drawer?.firstElementChild as HTMLElement | null)?.click()
    })
    expect(onCloseDrawer).toHaveBeenCalledTimes(1)
    act(() => {
      mocks.mobileBackHandlers[0]()
    })
    expect(onCloseDrawer).toHaveBeenCalledTimes(2)
    expect(mocks.mobileCommand).not.toHaveBeenCalled()
  })

  it('closes only the topmost overlay on Escape (sheet before drawer) and ignores IME Escape', async () => {
    const onCloseDrawer = vi.fn()
    const onCloseSheet = vi.fn()
    const onExitManage = vi.fn()

    function DrawerWithSheet({
      drawerOpen,
      sheetOpen,
      manageMode = false
    }: {
      drawerOpen: boolean
      sheetOpen: boolean
      manageMode?: boolean
    }) {
      useMobileBack(manageMode, onExitManage, 'AssistantsDrawer')
      return (
        <MobileDrawer open={drawerOpen} title="Drawer" onClose={onCloseDrawer} disableBackHandler testId="esc-drawer">
          <div>drawer body</div>
          <MobileBottomSheet open={sheetOpen} title="Action Sheet" onClose={onCloseSheet} testId="esc-sheet">
            <div>sheet actions</div>
          </MobileBottomSheet>
        </MobileDrawer>
      )
    }

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/']}>
          <TopViewContainer>
            <MobileBackHandler />
          </TopViewContainer>
        </MemoryRouter>
      )
    })

    await act(async () => {
      TopView.show(
        <DrawerWithSheet drawerOpen={true} sheetOpen={true} manageMode={true} />,
        'AssistantsDrawer',
        onCloseDrawer
      )
    })

    // IME composing Escape must not close sheet or drawer
    const composingEsc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    Object.defineProperty(composingEsc, 'isComposing', { value: true })
    act(() => {
      window.dispatchEvent(composingEsc)
    })
    expect(onCloseSheet).not.toHaveBeenCalled()
    expect(onExitManage).not.toHaveBeenCalled()
    expect(onCloseDrawer).not.toHaveBeenCalled()

    // First Escape closes ONLY the MobileBottomSheet (leaving MobileDrawer and manage mode intact)
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onCloseSheet).toHaveBeenCalledTimes(1)
    expect(onExitManage).not.toHaveBeenCalled()
    expect(onCloseDrawer).not.toHaveBeenCalled()

    // Once sheet closes, next Escape unwinds drawer's scoped back action (manage mode) before closing drawer
    await act(async () => {
      TopView.hide('AssistantsDrawer')
      TopView.show(
        <DrawerWithSheet drawerOpen={true} sheetOpen={false} manageMode={true} />,
        'AssistantsDrawer',
        onCloseDrawer
      )
    })
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onExitManage).toHaveBeenCalledTimes(1)
    expect(onCloseDrawer).not.toHaveBeenCalled()

    // Once manage mode exits, next Escape closes MobileDrawer itself
    await act(async () => {
      TopView.hide('AssistantsDrawer')
      TopView.show(
        <DrawerWithSheet drawerOpen={true} sheetOpen={false} manageMode={false} />,
        'AssistantsDrawer',
        onCloseDrawer
      )
    })
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onCloseDrawer).toHaveBeenCalledTimes(1)

    // Visible AntD Modal above MobileDrawer blocks Escape from dismissing MobileDrawer; hidden modal does not
    const antModalWrap = document.createElement('div')
    antModalWrap.className = 'ant-modal-wrap'
    const antModal = document.createElement('div')
    antModal.className = 'ant-modal'
    antModalWrap.appendChild(antModal)
    document.body.appendChild(antModalWrap)
    try {
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      })
      expect(onCloseDrawer).toHaveBeenCalledTimes(1)

      antModalWrap.style.display = 'none'
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      })
      expect(onCloseDrawer).toHaveBeenCalledTimes(2)
    } finally {
      antModalWrap.remove()
    }

    // A non-sheet TopView popup stacked above AssistantsDrawer blocks Escape from closing the buried drawer
    await act(async () => {
      TopView.show(<div data-testid="non-sheet-topview">modal</div>, 'GeneralPopup-99')
    })
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onCloseDrawer).toHaveBeenCalledTimes(2)
    await act(async () => {
      TopView.hide('GeneralPopup-99')
      TopView.hide('AssistantsDrawer')
    })

    // MobileDrawer with default disableBackHandler={false} + backScope unwinds child useMobileBack first (even mounted together)
    // and never double-invokes onClose on Escape
    const onCloseScopedDrawer = vi.fn(() => false as any)
    const onExitNestedSubView = vi.fn()
    function NestedChild({ active }: { active: boolean }) {
      useMobileBack(active, onExitNestedSubView, 'ScopedDrawer')
      return <div>nested</div>
    }
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/']}>
          <TopViewContainer>
            <MobileBackHandler />
            <MobileDrawer open={true} title="Scoped" onClose={onCloseScopedDrawer} backScope="ScopedDrawer">
              <NestedChild active={true} />
            </MobileDrawer>
          </TopViewContainer>
        </MemoryRouter>
      )
    })
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onExitNestedSubView).toHaveBeenCalledTimes(1)
    expect(onCloseScopedDrawer).not.toHaveBeenCalled()

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/']}>
          <TopViewContainer>
            <MobileBackHandler />
            <MobileDrawer open={true} title="Scoped" onClose={onCloseScopedDrawer} backScope="ScopedDrawer">
              <NestedChild active={false} />
            </MobileDrawer>
          </TopViewContainer>
        </MemoryRouter>
      )
    })
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onCloseScopedDrawer).toHaveBeenCalledTimes(1)
  })
})
