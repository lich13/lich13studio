import { MobileBackScopeContext, useMobileBack, useMobileOverlayEscape } from '@renderer/services/mobile/back'
import { X } from 'lucide-react'
import type { FC, ReactNode } from 'react'
import { use, useCallback, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { useVerticalDismissGesture } from './useSwipeGesture'

interface MobileBottomSheetProps {
  open: boolean
  title?: ReactNode
  headerExtra?: ReactNode
  footer?: ReactNode
  onClose: () => void
  children: ReactNode
  backScope?: string
  testId?: string
  maxHeightRatio?: number
}

const MobileBottomSheet: FC<MobileBottomSheetProps> = ({
  open,
  title,
  headerExtra,
  footer,
  onClose,
  children,
  backScope,
  testId,
  maxHeightRatio = 0.85
}) => {
  const { t } = useTranslation()
  const inheritedBackScope = use(MobileBackScopeContext)
  const sheetRef = useRef<HTMLDivElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)

  const resolvedBackScope = backScope ?? inheritedBackScope ?? 'mobile-sheet'
  useMobileBack(open, onClose, resolvedBackScope)
  useMobileOverlayEscape(open, onClose, 'sheet', resolvedBackScope)

  const resetTransform = useCallback(() => {
    const sheet = sheetRef.current
    const backdrop = backdropRef.current
    if (sheet) {
      sheet.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)'
      sheet.style.transform = ''
    }
    if (backdrop) {
      backdrop.style.transition = 'opacity 220ms ease'
      backdrop.style.opacity = ''
    }
  }, [])

  useVerticalDismissGesture(sheetRef, {
    enabled: open,
    maxDistance: Math.round((typeof window !== 'undefined' ? window.innerHeight : 640) * 0.5),
    thresholdRatio: 0.28,
    onProgress: (offsetPx) => {
      const sheet = sheetRef.current
      const backdrop = backdropRef.current
      if (sheet) {
        sheet.style.transition = 'none'
        sheet.style.transform = `translate3d(0, ${offsetPx}px, 0)`
      }
      if (backdrop) {
        backdrop.style.transition = 'none'
        const ratio = Math.max(0, 1 - offsetPx / 320)
        backdrop.style.opacity = String(ratio)
      }
    },
    onDismiss: () => {
      resetTransform()
      onClose()
    },
    onCancel: resetTransform
  })

  if (!open) return null

  const maxHeightExpr = `calc(var(--mobile-viewport-height, 100vh) * ${maxHeightRatio})`

  const overlay = (
    <SheetOverlay
      data-testid={testId ?? 'mobile-bottom-sheet'}
      data-mobile-sheet="true"
      role="dialog"
      aria-modal="true">
      <SheetBackdrop ref={backdropRef} onClick={onClose} />
      <SheetPanel ref={sheetRef} style={{ maxHeight: maxHeightExpr }}>
        <HandleBar>
          <HandlePill />
        </HandleBar>
        {title !== undefined && (
          <SheetHeader>
            <SheetTitle>{title}</SheetTitle>
            <HeaderActions>
              {headerExtra}
              <CloseButton type="button" aria-label={t('common.close')} onClick={onClose}>
                <X size={20} />
              </CloseButton>
            </HeaderActions>
          </SheetHeader>
        )}
        <SheetBody>{children}</SheetBody>
        {footer && <SheetFooter>{footer}</SheetFooter>}
      </SheetPanel>
    </SheetOverlay>
  )

  return typeof document !== 'undefined' && document.body ? createPortal(overlay, document.body) : overlay
}

const SheetOverlay = styled.div`
  position: fixed;
  inset: 0;
  z-index: 1060;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  height: var(--mobile-viewport-height, 100vh);
  width: 100vw;
  overflow: hidden;
`

const SheetBackdrop = styled.div`
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  transition: opacity 220ms ease;
`

const SheetPanel = styled.div`
  position: relative;
  z-index: 1;
  width: 100%;
  display: flex;
  flex-direction: column;
  background: var(--color-background);
  border-top: 0.5px solid var(--color-border);
  border-radius: 16px 16px 0 0;
  box-shadow: 0 -8px 28px rgba(0, 0, 0, 0.22);
  padding-bottom: env(safe-area-inset-bottom, 0px);
  overflow: hidden;
  will-change: transform;
  transform: translate3d(0, 0, 0);
  transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
`

const HandleBar = styled.div`
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 8px 0 4px;
  flex-shrink: 0;
  touch-action: none;
`

const HandlePill = styled.div`
  width: 36px;
  height: 4px;
  border-radius: 99px;
  background: var(--color-border);
`

const SheetHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 44px;
  padding: 2px 8px 8px 16px;
  border-bottom: 0.5px solid var(--color-border);
  flex-shrink: 0;
  touch-action: none;
`

const SheetTitle = styled.div`
  flex: 1;
  min-width: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--color-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const HeaderActions = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
`

const CloseButton = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--color-text-2);
  cursor: pointer;
`

const SheetBody = styled.div`
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
`

const SheetFooter = styled.div`
  padding: 8px 14px 12px;
  border-top: 0.5px solid var(--color-border);
  flex-shrink: 0;
`

export default MobileBottomSheet
