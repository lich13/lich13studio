import { HStack } from '@renderer/components/Layout'
import { TopView } from '@renderer/components/TopView'
import { useAssistant } from '@renderer/hooks/useAssistant'
import { useAssistantPreset } from '@renderer/hooks/useAssistantPresets'
import { runtimeCapabilities } from '@renderer/services/mobile/runtime'
import type { Assistant } from '@renderer/types'
import { Menu, Modal } from 'antd'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import AssistantModelSettings from './AssistantModelSettings'
import AssistantPromptSettings from './AssistantPromptSettings'
import AssistantRegularPromptsSettings from './AssistantRegularPromptsSettings'

interface AssistantSettingPopupShowParams {
  assistant: Assistant
  tab?: AssistantSettingPopupTab
}

type AssistantSettingPopupTab = 'prompt' | 'model' | 'messages' | 'regular_phrases'

interface Props extends AssistantSettingPopupShowParams {
  resolve: (assistant: Assistant) => void
}

const AssistantSettingPopupContainer: React.FC<Props> = ({ resolve, tab, ...props }) => {
  const [open, setOpen] = useState(true)
  const { t } = useTranslation()
  const [menu, setMenu] = useState<AssistantSettingPopupTab>(tab || 'model')

  const _useAssistant = useAssistant(props.assistant.id)
  const _useAgent = useAssistantPreset(props.assistant.id)
  const isAgent = props.assistant.type === 'agent'

  const assistant = isAgent ? (_useAgent.preset ?? props.assistant) : _useAssistant.assistant
  const updateAssistant = isAgent ? _useAgent.updateAssistantPreset : _useAssistant.updateAssistant
  const updateAssistantSettings = isAgent
    ? _useAgent.updateAssistantPresetSettings
    : _useAssistant.updateAssistantSettings

  const onOk = () => {
    setOpen(false)
  }

  const onCancel = () => {
    setOpen(false)
  }

  const afterClose = () => {
    resolve(assistant)
  }

  const items = [
    {
      key: 'model',
      label: t('assistants.settings.model')
    },
    {
      key: 'prompt',
      label: t('assistants.settings.prompt')
    },
    {
      key: 'regular_phrases',
      label: t('assistants.settings.regular_phrases.title', 'Regular Prompts')
    }
  ].filter(Boolean) as { key: string; label: string }[]

  const isMobile = runtimeCapabilities.android

  return (
    <StyledModal
      open={open}
      onOk={onOk}
      onCancel={onCancel}
      afterClose={afterClose}
      maskClosable={menu !== 'prompt'}
      footer={null}
      title={assistant.name}
      transitionName="animation-move-down"
      styles={{
        content: {
          padding: 0,
          overflow: 'hidden'
        },
        header: { padding: '10px 15px', borderBottom: '0.5px solid var(--color-border)', margin: 0, borderRadius: 0 },
        body: {
          padding: 0
        }
      }}
      width={isMobile ? '100vw' : 'min(900px, 70vw)'}
      height={isMobile ? undefined : '80vh'}
      centered={!isMobile}>
      {isMobile ? (
        <MobileBody>
          <MobileTabBar role="tablist">
            {items.map((item) => (
              <MobileTabButton
                key={item.key}
                type="button"
                role="tab"
                aria-selected={menu === item.key}
                $active={menu === item.key}
                onClick={() => setMenu(item.key as AssistantSettingPopupTab)}>
                {item.label}
              </MobileTabButton>
            ))}
          </MobileTabBar>
          <MobileSettingsContent>
            {menu === 'model' && (
              <AssistantModelSettings
                assistant={assistant}
                updateAssistant={updateAssistant}
                updateAssistantSettings={updateAssistantSettings}
              />
            )}
            {menu === 'prompt' && (
              <AssistantPromptSettings
                assistant={assistant}
                updateAssistant={updateAssistant}
                updateAssistantSettings={updateAssistantSettings}
              />
            )}
            {menu === 'regular_phrases' && (
              <AssistantRegularPromptsSettings assistant={assistant} updateAssistant={updateAssistant} />
            )}
          </MobileSettingsContent>
        </MobileBody>
      ) : (
        <HStack>
          <LeftMenu>
            <StyledMenu
              defaultSelectedKeys={[tab || 'model']}
              mode="vertical"
              items={items}
              onSelect={({ key }) => setMenu(key as AssistantSettingPopupTab)}
            />
          </LeftMenu>
          <Settings>
            {menu === 'model' && (
              <AssistantModelSettings
                assistant={assistant}
                updateAssistant={updateAssistant}
                updateAssistantSettings={updateAssistantSettings}
              />
            )}
            {menu === 'prompt' && (
              <AssistantPromptSettings
                assistant={assistant}
                updateAssistant={updateAssistant}
                updateAssistantSettings={updateAssistantSettings}
              />
            )}
            {menu === 'regular_phrases' && (
              <AssistantRegularPromptsSettings assistant={assistant} updateAssistant={updateAssistant} />
            )}
          </Settings>
        </HStack>
      )}
    </StyledModal>
  )
}

const MobileBody = styled.div`
  display: flex;
  flex-direction: column;
  height: calc(var(--mobile-viewport-height, 100vh) - 56px);
  min-height: 0;
`

const MobileTabBar = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 0.5px solid var(--color-border);
  overflow-x: auto;
  flex-shrink: 0;
`

const MobileTabButton = styled.button<{ $active: boolean }>`
  min-height: 38px;
  padding: 0 14px;
  border-radius: 18px;
  border: 1px solid ${(props) => (props.$active ? 'var(--color-primary)' : 'var(--color-border)')};
  background: ${(props) => (props.$active ? 'var(--color-primary)' : 'var(--color-background-soft)')};
  color: ${(props) => (props.$active ? '#ffffff' : 'var(--color-text-2)')};
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
`

const MobileSettingsContent = styled.div`
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  padding: 12px 14px 20px;
`

const LeftMenu = styled.div`
  height: calc(80vh - 20px);
  border-right: 0.5px solid var(--color-border);
`

const Settings = styled.div`
  flex: 1;
  padding: 16px 16px;
  height: calc(80vh - 16px);
  overflow-y: scroll;
`

const StyledModal = styled(Modal)`
  .ant-modal-title {
    font-size: 14px;
  }
  .ant-modal-close {
    top: 4px;
    right: 4px;
  }
  .ant-menu-item {
    height: 36px;
    color: var(--color-text-2);
    display: flex;
    align-items: center;
    border: 0.5px solid transparent;
    border-radius: 6px;
    .ant-menu-title-content {
      line-height: 36px;
    }
  }
  .ant-menu-item-active {
    background-color: var(--color-background-soft) !important;
    transition: none;
  }
  .ant-menu-item-selected {
    background-color: var(--color-background-soft);
    border: 0.5px solid var(--color-border);
    .ant-menu-title-content {
      color: var(--color-text-1);
      font-weight: 500;
    }
  }
`

const StyledMenu = styled(Menu)`
  width: 220px;
  padding: 5px;
  background: transparent;
  margin-top: 2px;
  .ant-menu-item {
    margin-bottom: 7px;
  }
`

export default class AssistantSettingsPopup {
  static show(props: AssistantSettingPopupShowParams) {
    return new Promise<Assistant>((resolve) => {
      const finish = (v: Assistant) => {
        resolve(v)
        TopView.hide('AssistantSettingsPopup')
      }
      TopView.show(<AssistantSettingPopupContainer {...props} resolve={finish} />, 'AssistantSettingsPopup', () =>
        finish(props.assistant)
      )
    })
  }
}
