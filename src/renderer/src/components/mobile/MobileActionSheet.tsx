import { TopView } from '@renderer/components/TopView'
import { Check } from 'lucide-react'
import type { FC, ReactNode } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import MobileBottomSheet from './MobileBottomSheet'

export interface MobileActionSheetItem {
  key: string
  label: ReactNode
  description?: ReactNode
  icon?: ReactNode
  danger?: boolean
  disabled?: boolean
  checked?: boolean
  onClick: () => void | Promise<void>
}

interface MobileActionSheetProps {
  open: boolean
  title?: ReactNode
  items: MobileActionSheetItem[]
  onClose: () => void
  backScope?: string
  testId?: string
}

export const MobileActionSheetView: FC<MobileActionSheetProps> = ({
  open,
  title,
  items,
  onClose,
  backScope,
  testId
}) => {
  const { t } = useTranslation()

  return (
    <MobileBottomSheet
      open={open}
      title={title}
      onClose={onClose}
      backScope={backScope}
      testId={testId ?? 'mobile-action-sheet'}
      footer={
        <CancelButton type="button" onClick={onClose}>
          {t('common.cancel')}
        </CancelButton>
      }>
      <ActionList>
        {items.map((item) => (
          <ActionRow
            key={item.key}
            type="button"
            disabled={item.disabled}
            $danger={item.danger}
            onClick={() => {
              if (item.disabled) return
              onClose()
              void item.onClick()
            }}>
            {item.icon && <IconSlot>{item.icon}</IconSlot>}
            <LabelSlot>
              <LabelText>{item.label}</LabelText>
              {item.description && <DescriptionText>{item.description}</DescriptionText>}
            </LabelSlot>
            {item.checked && (
              <CheckSlot>
                <Check size={18} />
              </CheckSlot>
            )}
          </ActionRow>
        ))}
      </ActionList>
    </MobileBottomSheet>
  )
}

interface ShowParams {
  title?: ReactNode
  items: MobileActionSheetItem[]
  testId?: string
}

const ActionSheetPopupContainer: FC<ShowParams & { resolve: () => void; scopeKey: string }> = ({
  title,
  items,
  testId,
  resolve,
  scopeKey
}) => {
  const [open, setOpen] = useState(true)
  const handleClose = () => {
    setOpen(false)
    resolve()
  }
  return (
    <MobileActionSheetView
      open={open}
      title={title}
      items={items}
      onClose={handleClose}
      backScope={scopeKey}
      testId={testId}
    />
  )
}

let actionSheetCounter = 0

export default class MobileActionSheet {
  static show(params: ShowParams): Promise<void> {
    const scopeKey = `MobileActionSheet-${++actionSheetCounter}`
    return new Promise<void>((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        TopView.hide(scopeKey)
        resolve()
      }
      TopView.show(<ActionSheetPopupContainer {...params} resolve={finish} scopeKey={scopeKey} />, scopeKey, finish)
    })
  }
}

const ActionList = styled.div`
  display: flex;
  flex-direction: column;
  padding: 6px 8px;
`

const ActionRow = styled.button<{ $danger?: boolean }>`
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 48px;
  padding: 10px 12px;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: ${(props) => (props.$danger ? 'var(--color-error)' : 'var(--color-text)')};
  font: inherit;
  font-size: 15px;
  text-align: left;
  cursor: pointer;

  &:active:not(:disabled) {
    background: var(--color-background-soft);
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
`

const IconSlot = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  flex-shrink: 0;
`

const LabelSlot = styled.span`
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
`

const LabelText = styled.span`
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
`

const DescriptionText = styled.span`
  font-size: 12px;
  color: var(--color-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const CheckSlot = styled.span`
  display: inline-flex;
  align-items: center;
  color: var(--color-primary);
  flex-shrink: 0;
`

const CancelButton = styled.button`
  width: 100%;
  min-height: 48px;
  border: 0.5px solid var(--color-border);
  border-radius: 12px;
  background: var(--color-background-soft);
  color: var(--color-text);
  font: inherit;
  font-size: 15px;
  font-weight: 500;
  cursor: pointer;
`
