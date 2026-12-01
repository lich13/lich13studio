import type { InputBarToolType } from '@renderer/types/chat'
import { Switch } from 'antd'
import type { FC, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import MobileBottomSheet from './MobileBottomSheet'

export interface MobileComposerToolEntry {
  key: InputBarToolType
  label: string
  visible: boolean
  renderControl?: ReactNode
}

export interface MobileComposerToolsSheetProps {
  open: boolean
  onClose: () => void
  tools: MobileComposerToolEntry[]
  onActivate?: (toolKey: InputBarToolType) => void
  onToggleVisibility: (toolKey: InputBarToolType, currentlyVisible: boolean) => void
  extraActions?: ReactNode
}

const MobileComposerToolsSheet: FC<MobileComposerToolsSheetProps> = ({
  open,
  onClose,
  tools,
  onActivate,
  onToggleVisibility,
  extraActions
}) => {
  const { t } = useTranslation()

  const handleActivateTool = (toolKey: InputBarToolType) => {
    onClose()
    onActivate?.(toolKey)
  }

  return (
    <MobileBottomSheet
      open={open}
      onClose={onClose}
      title={t('mobile.composerTools.title')}
      testId="mobile-composer-tools-sheet"
      maxHeightRatio={0.78}>
      <SheetBody>
        {extraActions && <ExtraSection>{extraActions}</ExtraSection>}

        <ToolGrid>
          {tools.map((tool) => (
            <ToolCard
              key={`action-${tool.key}`}
              role="button"
              tabIndex={0}
              aria-label={tool.label}
              onClick={onActivate ? () => handleActivateTool(tool.key) : undefined}
              onKeyDown={
                onActivate
                  ? (event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        handleActivateTool(tool.key)
                      }
                    }
                  : undefined
              }>
              <ControlSlot
                $decorative={Boolean(onActivate)}
                aria-hidden={Boolean(onActivate) || undefined}
                onClick={onActivate ? undefined : onClose}>
                {tool.renderControl}
              </ControlSlot>
              <ToolName>{tool.label}</ToolName>
            </ToolCard>
          ))}
        </ToolGrid>

        <SectionDivider />
        <SectionTitle>{t('mobile.composerTools.visibilityTitle')}</SectionTitle>
        <VisibilityList>
          {tools.map((tool) => (
            <VisibilityRow key={`toggle-${tool.key}`}>
              <VisibilityLabel>{tool.label}</VisibilityLabel>
              <Switch
                checked={tool.visible}
                onChange={() => onToggleVisibility(tool.key, tool.visible)}
                aria-label={tool.label}
              />
            </VisibilityRow>
          ))}
        </VisibilityList>
      </SheetBody>
    </MobileBottomSheet>
  )
}

const SheetBody = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px 14px 18px;
`

const ExtraSection = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 12px;
  border-radius: 10px;
  background: var(--color-background-soft);
`

const ToolGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
`

const ToolCard = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 76px;
  padding: 10px 6px;
  border-radius: 12px;
  border: 0.5px solid var(--color-border);
  background: var(--color-background-soft);
  cursor: pointer;

  &:active {
    background: var(--color-background-mute);
  }
`

const ControlSlot = styled.div<{ $decorative?: boolean }>`
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 40px;
  min-height: 40px;
  pointer-events: ${(props) => (props.$decorative ? 'none' : 'auto')};
`

const ToolName = styled.div`
  font-size: 12px;
  color: var(--color-text-2);
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
`

const SectionDivider = styled.div`
  height: 0.5px;
  background: var(--color-border);
  margin: 4px 0;
`

const SectionTitle = styled.div`
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text-2);
`

const VisibilityList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 4px;
`

const VisibilityRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 48px;
  padding: 6px 10px;
  border-radius: 10px;
  background: var(--color-background-soft);
`

const VisibilityLabel = styled.span`
  font-size: 14px;
  color: var(--color-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

export default MobileComposerToolsSheet
