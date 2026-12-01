import { useMobileBack, useMobileOverlayEscape } from '@renderer/services/mobile/back'
import { X } from 'lucide-react'
import type { FC, ReactNode } from 'react'
import { useCallback, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { useHorizontalSwipeGesture } from './useSwipeGesture'

interface MobileDrawerProps {
  open: boolean
  title?: ReactNode
  headerExtra?: ReactNode
  onClose: () => void
  children: ReactNode
  backScope?: string
  disableBackHandler?: boolean
  testId?: string
}

const MobileDrawer: FC<MobileDrawerProps> = ({
  open,
  title,
  headerExtra,
  onClose,
  children,
  backScope,
  disableBackHandler = false,
  testId
}) => {
  const { t } = useTranslation()
  const panelRef = useRef<HTMLDivElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)

  useMobileBack(open && !disableBackHandler, onClose, backScope, { lowPriority: true })
  useMobileOverlayEscape(open, onClose, 'drawer', backScope)

  const resetTransform = useCallback(() => {
    const panel = panelRef.current
    const backdrop = backdropRef.current
    if (panel) {
      panel.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)'
      panel.style.transform = ''
    }
    if (backdrop) {
      backdrop.style.transition = 'opacity 220ms ease'
      backdrop.style.opacity = ''
    }
  }, [])

  useHorizontalSwipeGesture(panelRef, {
    enabled: open,
    direction: 'left',
    respectSystemEdges: false,
    maxDistance: Math.min(320, Math.round((typeof window !== 'undefined' ? window.innerWidth : 360) * 0.86)),
    thresholdRatio: 0.3,
    onProgress: (progress) => {
      const panel = panelRef.current
      const backdrop = backdropRef.current
      if (panel) {
        panel.style.transition = 'none'
        panel.style.transform = `translate3d(${-progress * 100}%, 0, 0)`
      }
      if (backdrop) {
        backdrop.style.transition = 'none'
        backdrop.style.opacity = String(Math.max(0, 1 - progress))
      }
    },
    onComplete: () => {
      resetTransform()
      onClose()
    },
    onCancel: resetTransform
  })

  if (!open) return null

  const overlay = (
    <OverlayRoot data-testid={testId ?? 'mobile-drawer'} role="dialog" aria-modal="true">
      <Backdrop ref={backdropRef} onClick={onClose} />
      <DrawerPanel ref={panelRef} className="mobile-drawer-panel">
        {title !== undefined && (
          <DrawerHeader>
            <DrawerTitle>{title}</DrawerTitle>
            <DrawerHeaderActions>
              {headerExtra}
              <CloseButton type="button" aria-label={t('common.close')} onClick={onClose}>
                <X size={20} />
              </CloseButton>
            </DrawerHeaderActions>
          </DrawerHeader>
        )}
        <DrawerBody>{children}</DrawerBody>
      </DrawerPanel>
    </OverlayRoot>
  )

  return typeof document !== 'undefined' && document.body ? createPortal(overlay, document.body) : overlay
}

const OverlayRoot = styled.div`
  position: fixed;
  inset: 0;
  z-index: 1050;
  display: flex;
  align-items: stretch;
  height: var(--mobile-viewport-height, 100vh);
  width: 100vw;
  overflow: hidden;
`

const Backdrop = styled.div`
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  transition: opacity 220ms ease;
`

const DrawerPanel = styled.div`
  position: relative;
  z-index: 1;
  width: var(--assistants-width, min(320px, 86vw));
  max-width: 86vw;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--color-background);
  border-right: 0.5px solid var(--color-border);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.22);
  touch-action: pan-y;
  will-change: transform;
  transform: translate3d(0, 0, 0);
  transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
`

const DrawerHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 52px;
  padding: 6px 8px 6px 14px;
  border-bottom: 0.5px solid var(--color-border);
  flex-shrink: 0;
`

const DrawerTitle = styled.div`
  flex: 1;
  min-width: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--color-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const DrawerHeaderActions = styled.div`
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

const DrawerBody = styled.div`
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
`

export default MobileDrawer
