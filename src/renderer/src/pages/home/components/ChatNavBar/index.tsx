import { NavbarHeader } from '@renderer/components/app/Navbar'
import EmojiIcon from '@renderer/components/EmojiIcon'
import { MobileChatMenuSheet, MobileModelPickerSheet } from '@renderer/components/mobile'
import SearchPopup from '@renderer/components/Popups/SearchPopup'
import { isEmbeddingModel, isRerankModel } from '@renderer/config/models'
import { useAssistant } from '@renderer/hooks/useAssistant'
import { useNavbarPosition } from '@renderer/hooks/useSettings'
import { useShortcut } from '@renderer/hooks/useShortcuts'
import { useShowAssistants } from '@renderer/hooks/useStore'
import { getDefaultTopic } from '@renderer/services/AssistantService'
import { runtimeCapabilities } from '@renderer/services/mobile/runtime'
import { useAppSelector } from '@renderer/store'
import type { Assistant, Topic } from '@renderer/types'
import { getLeadingEmoji } from '@renderer/utils'
import { getModelPresentation } from '@renderer/utils/modelPresentation'
import {
  assistantModelSelection,
  resolveModelProviderSelection,
  selectionModelReference
} from '@shared/modelProviderSelection'
import { Tooltip } from 'antd'
import {
  ChevronDown,
  CircleAlert,
  Ellipsis,
  Menu,
  MessageSquarePlus,
  PanelLeftClose,
  PanelRightClose
} from 'lucide-react'
import type { FC } from 'react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import NavbarIcon from '../../../../components/NavbarIcon'
import AssistantsDrawer from '../AssistantsDrawer'
import ChatNavbarContent from './ChatNavbarContent'

interface Props {
  activeAssistant: Assistant
  activeTopic: Topic
  setActiveTopic: (topic: Topic) => void
  setActiveAssistant: (assistant: Assistant) => void
  onSearchInChat?: () => void
  position: 'left' | 'right'
}

const HeaderNavbar: FC<Props> = ({
  activeAssistant,
  setActiveAssistant,
  activeTopic,
  setActiveTopic,
  onSearchInChat
}) => {
  const { t } = useTranslation()
  const { assistant, addTopic, updateAssistant, updateAssistantSettings } = useAssistant(activeAssistant.id)
  const { showAssistants, toggleShowAssistants } = useShowAssistants()
  const { isTopNavbar } = useNavbarPosition()
  const llm = useAppSelector((state) => state.llm)
  const [modelPickerOpen, setModelPickerOpen] = useState(false)
  const [chatMenuOpen, setChatMenuOpen] = useState(false)

  useShortcut('search_message', () => {
    void SearchPopup.show()
  })

  const onShowAssistantsDrawer = () => {
    void AssistantsDrawer.show({
      activeAssistant,
      setActiveAssistant,
      activeTopic,
      setActiveTopic
    })
  }

  const onCreateNewTopic = () => {
    const newTopic = getDefaultTopic(assistant.id)
    addTopic(newTopic)
    setActiveTopic(newTopic)
  }

  const selection = useMemo(() => assistantModelSelection(assistant, llm), [assistant, llm])
  const resolved = useMemo(() => resolveModelProviderSelection(selection, llm), [selection, llm])
  const hasSelectionIssue = Boolean(
    resolved.issue || (resolved.model && (isEmbeddingModel(resolved.model) || isRerankModel(resolved.model)))
  )
  const modelLabel = resolved.definition
    ? getModelPresentation(resolved.definition).primary
    : selection.modelId || t('button.select_model')

  if (runtimeCapabilities.android) {
    const assistantName = assistant.name || t('chat.default.name')
    return (
      <>
        <NavbarHeader className="home-navbar mobile-home-navbar">
          <div className="mobile-navbar-single-row">
            <NavbarIcon
              aria-label={t('assistants.abbr')}
              className="mobile-drawer-toggle"
              onClick={onShowAssistantsDrawer}>
              <Menu size={20} />
            </NavbarIcon>

            <button
              type="button"
              data-testid="mobile-model-trigger"
              className="mobile-header-center-pill"
              aria-label={t('mobile.modelPicker.title')}
              title={`${assistantName} · ${modelLabel}`}
              onClick={() => setModelPickerOpen(true)}>
              <EmojiIcon emoji={assistant.emoji || getLeadingEmoji(assistantName)} size={20} />
              <span className="mobile-header-pill-text">
                <span className="mobile-header-assistant">{assistantName}</span>
                <span className="mobile-header-model">
                  {hasSelectionIssue && <CircleAlert size={12} color="var(--color-error)" />}
                  <span>{modelLabel}</span>
                </span>
              </span>
              <ChevronDown size={15} className="mobile-header-chevron" />
            </button>

            <div className="mobile-navbar-actions">
              <NavbarIcon aria-label={t('chat.topics.new')} className="mobile-navbar-action" onClick={onCreateNewTopic}>
                <MessageSquarePlus size={19} />
              </NavbarIcon>
              <NavbarIcon
                aria-label={t('mobile.chatMenu.title')}
                className="mobile-navbar-action"
                data-testid="mobile-chat-menu-trigger"
                onClick={() => setChatMenuOpen(true)}>
                <Ellipsis size={19} />
              </NavbarIcon>
            </div>
          </div>
        </NavbarHeader>

        <MobileModelPickerSheet
          open={modelPickerOpen}
          onClose={() => setModelPickerOpen(false)}
          selection={selection}
          showEffort
          reasoningEffort={assistant.settings?.reasoning_effort}
          onReasoningEffortChange={(effort) =>
            updateAssistantSettings({ reasoning_effort: effort, reasoning_effort_cache: effort })
          }
          onChange={(modelSelection) => {
            updateAssistant({ modelSelection, model: selectionModelReference(modelSelection, llm) })
          }}
        />

        <MobileChatMenuSheet
          open={chatMenuOpen}
          onClose={() => setChatMenuOpen(false)}
          assistant={assistant}
          topic={activeTopic}
          onSearchInChat={onSearchInChat}
        />
      </>
    )
  }

  return (
    <NavbarHeader className="home-navbar" style={{ height: 'var(--navbar-height)' }}>
      <div className="flex h-full min-w-0 flex-1 shrink items-center overflow-auto">
        {isTopNavbar && showAssistants && (
          <Tooltip title={t('navbar.hide_sidebar')} mouseEnterDelay={0.8}>
            <NavbarIcon onClick={toggleShowAssistants}>
              <PanelLeftClose size={18} />
            </NavbarIcon>
          </Tooltip>
        )}
        {isTopNavbar && !showAssistants && (
          <Tooltip title={t('navbar.show_sidebar')} mouseEnterDelay={0.8} placement="right">
            <NavbarIcon onClick={() => toggleShowAssistants()} style={{ marginRight: 8 }}>
              <PanelRightClose size={18} />
            </NavbarIcon>
          </Tooltip>
        )}
        {!showAssistants && isTopNavbar && (
          <NavbarIcon
            role="button"
            aria-label={t('assistants.abbr')}
            className="mobile-drawer-toggle"
            onClick={onShowAssistantsDrawer}
            style={{ marginRight: 5 }}>
            <Menu size={18} />
          </NavbarIcon>
        )}
        <ChatNavbarContent assistant={assistant} />
      </div>
    </NavbarHeader>
  )
}

export default HeaderNavbar
