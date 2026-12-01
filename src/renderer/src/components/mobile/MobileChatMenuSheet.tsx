import { useMultiSelectActions } from '@renderer/hooks/useChatContext'
import { EVENT_NAMES, EventEmitter } from '@renderer/services/EventService'
import type { Assistant, Topic } from '@renderer/types'
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Bot,
  BrushCleaning,
  ListChecks,
  Search,
  SlidersHorizontal,
  Split
} from 'lucide-react'
import type { FC } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import type { MobileActionSheetItem } from './MobileActionSheet'
import { MobileActionSheetView } from './MobileActionSheet'

export interface MobileChatMenuSheetProps {
  open: boolean
  onClose: () => void
  assistant: Assistant
  topic: Topic
  onSearchInChat?: () => void
  tokenSummary?: string
}

const MobileChatMenuSheet: FC<MobileChatMenuSheetProps> = ({
  open,
  onClose,
  assistant,
  topic,
  onSearchInChat,
  tokenSummary
}) => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { toggleMultiSelectMode } = useMultiSelectActions()

  const scrollMessages = (position: 'top' | 'bottom') => {
    const container = document.getElementById('messages')
    if (!container) return
    container.scrollTo({
      top: position === 'top' ? 0 : container.scrollHeight,
      behavior: 'smooth'
    })
  }

  const items: MobileActionSheetItem[] = [
    {
      key: 'assistant-config',
      label: t('mobile.chatMenu.assistantConfig'),
      icon: <Bot size={18} />,
      onClick: async () => {
        const { default: AssistantSettingsPopup } = await import('@renderer/pages/settings/AssistantSettings')
        await AssistantSettingsPopup.show({ assistant })
      }
    },
    ...(onSearchInChat
      ? [
          {
            key: 'search-in-chat',
            label: t('mobile.chatMenu.searchInChat'),
            icon: <Search size={18} />,
            onClick: onSearchInChat
          }
        ]
      : []),
    {
      key: 'new-context',
      label: t('mobile.chatMenu.newContext'),
      description: tokenSummary,
      icon: <Split size={18} />,
      onClick: () => {
        void EventEmitter.emit(EVENT_NAMES.NEW_CONTEXT)
      }
    },
    {
      key: 'multi-select',
      label: t('mobile.chatMenu.multiSelect'),
      icon: <ListChecks size={18} />,
      onClick: () => {
        toggleMultiSelectMode(true)
      }
    },
    {
      key: 'scroll-top',
      label: t('mobile.chatMenu.scrollTop'),
      icon: <ArrowUpToLine size={18} />,
      onClick: () => scrollMessages('top')
    },
    {
      key: 'scroll-bottom',
      label: t('mobile.chatMenu.scrollBottom'),
      icon: <ArrowDownToLine size={18} />,
      onClick: () => scrollMessages('bottom')
    },
    {
      key: 'reading-display',
      label: t('mobile.chatMenu.readingDisplay'),
      icon: <SlidersHorizontal size={18} />,
      onClick: () => {
        navigate('/settings/reading', { state: { assistantId: assistant.id } })
      }
    },
    {
      key: 'clear-messages',
      label: t('mobile.chatMenu.clearMessages'),
      icon: <BrushCleaning size={18} />,
      danger: true,
      onClick: () => {
        window.modal.confirm({
          title: t('chat.input.clear.title'),
          content: t('chat.input.clear.content'),
          centered: true,
          okButtonProps: { danger: true },
          onOk: () => {
            void EventEmitter.emit(EVENT_NAMES.CLEAR_MESSAGES, topic)
          }
        })
      }
    }
  ]

  return (
    <MobileActionSheetView
      open={open}
      title={t('mobile.chatMenu.title')}
      items={items}
      onClose={onClose}
      testId="mobile-chat-menu-sheet"
    />
  )
}

export default MobileChatMenuSheet
