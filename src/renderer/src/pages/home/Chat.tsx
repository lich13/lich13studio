import { loggerService } from '@logger'
import type { ContentSearchRef } from '@renderer/components/ContentSearch'
import { ContentSearch } from '@renderer/components/ContentSearch'
import { HStack } from '@renderer/components/Layout'
import { useHorizontalSwipeGesture } from '@renderer/components/mobile'
import MultiSelectActionPopup from '@renderer/components/Popups/MultiSelectionPopup'
import PromptPopup from '@renderer/components/Popups/PromptPopup'
import { QuickPanelProvider } from '@renderer/components/QuickPanel'
import { TopView } from '@renderer/components/TopView'
import { isEmbeddingModel, isRerankModel } from '@renderer/config/models'
import { useAssistant } from '@renderer/hooks/useAssistant'
import { useIsMultiSelectMode, useMultiSelectActions } from '@renderer/hooks/useChatContext'
import { useNavbarPosition, useSetting } from '@renderer/hooks/useSettings'
import { useShortcut } from '@renderer/hooks/useShortcuts'
import { useShowTopics } from '@renderer/hooks/useStore'
import { useTimer } from '@renderer/hooks/useTimer'
import { EVENT_NAMES, EventEmitter } from '@renderer/services/EventService'
import { useMobileBack } from '@renderer/services/mobile/back'
import { runtimeCapabilities } from '@renderer/services/mobile/runtime'
import type { Assistant, Model, Topic } from '@renderer/types'
import { classNames } from '@renderer/utils'
import { Flex } from 'antd'
import debounce from 'lodash/debounce'
import type { FC } from 'react'
import React, { useState } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import AssistantsDrawer from './components/AssistantsDrawer'
import ChatNavbar from './components/ChatNavBar'
import Inputbar from './Inputbar/Inputbar'
import ChatNavigation from './Messages/ChatNavigation'
import Messages from './Messages/Messages'
import Prompt from './Messages/Prompt'
import Tabs from './Tabs'

const logger = loggerService.withContext('Chat')

interface Props {
  assistant: Assistant
  activeTopic: Topic
  setActiveTopic: (topic: Topic) => void
  setActiveAssistant: (assistant: Assistant) => void
}

const Chat: FC<Props> = (props) => {
  const { assistant, updateAssistant, updateTopic } = useAssistant(props.assistant.id)
  const { t } = useTranslation()
  const topicPosition = useSetting('topicPosition')
  const messageStyle = useSetting('messageStyle')
  const messageNavigation = useSetting('messageNavigation')
  const showPrompt = useSetting('showPrompt')
  const { showTopics } = useShowTopics()
  const isMultiSelectMode = useIsMultiSelectMode()
  const { toggleMultiSelectMode } = useMultiSelectActions()
  const { isTopNavbar } = useNavbarPosition()

  const mainRef = React.useRef<HTMLDivElement>(null)
  const contentSearchRef = React.useRef<ContentSearchRef>(null)
  const [filterIncludeUser, setFilterIncludeUser] = useState(false)

  const { setTimeoutTimer } = useTimer()

  useMobileBack(runtimeCapabilities.android && isMultiSelectMode, () => toggleMultiSelectMode(false))

  useHorizontalSwipeGesture(mainRef, {
    enabled: runtimeCapabilities.android && !isMultiSelectMode,
    direction: 'right',
    respectSystemEdges: true,
    maxDistance: 260,
    thresholdRatio: 0.3,
    onComplete: () => {
      if (TopView.hasOpenOverlay() || document.querySelector('[data-mobile-sheet="true"]')) return
      void AssistantsDrawer.show({
        activeAssistant: props.assistant,
        setActiveAssistant: props.setActiveAssistant,
        activeTopic: props.activeTopic,
        setActiveTopic: props.setActiveTopic
      })
    }
  })

  const handleOpenSearchInChat = React.useCallback(() => {
    try {
      const selectedText = window.getSelection()?.toString().trim()
      contentSearchRef.current?.enable(selectedText)
    } catch (error) {
      logger.error('Error enabling content search:', error as Error)
    }
  }, [])

  useHotkeys('esc', (event) => {
    if (!TopView.hasOpenOverlay() && contentSearchRef.current?.disable()) {
      event.preventDefault()
    }
  })

  useShortcut('search_message_in_chat', () => {
    try {
      const selectedText = window.getSelection()?.toString().trim()
      contentSearchRef.current?.enable(selectedText)
    } catch (error) {
      logger.error('Error enabling content search:', error as Error)
    }
  })

  useShortcut('rename_topic', async () => {
    const topic = props.activeTopic
    if (!topic) return

    void EventEmitter.emit(EVENT_NAMES.SHOW_TOPIC_SIDEBAR)

    const name = await PromptPopup.show({
      title: t('chat.topics.edit.title'),
      message: '',
      defaultValue: topic.name || '',
      extraNode: <div style={{ color: 'var(--color-text-3)', marginTop: 8 }}>{t('chat.topics.edit.title_tip')}</div>
    })
    if (name && topic.name !== name) {
      const updatedTopic = { ...topic, name, isNameManuallyEdited: true }
      updateTopic(updatedTopic as Topic)
    }
  })

  useShortcut('select_model', async () => {
    const modelFilter = (m: Model) => !isEmbeddingModel(m) && !isRerankModel(m)
    const { SelectChatModelPopup } = await import('@renderer/components/Popups/SelectModelPopup')
    const selectedModel = await SelectChatModelPopup.show({
      model: assistant?.model,
      filter: modelFilter
    })
    if (selectedModel) {
      updateAssistant({ model: selectedModel })
    }
  })

  const contentSearchFilter = React.useMemo<NodeFilter>(
    () => ({
      acceptNode(node) {
        const container = node.parentElement?.closest('.message-content-container')
        if (!container) return NodeFilter.FILTER_REJECT

        const message = container.closest('.message')
        if (!message) return NodeFilter.FILTER_REJECT

        if (filterIncludeUser) {
          return NodeFilter.FILTER_ACCEPT
        }
        if (message.classList.contains('message-assistant')) {
          return NodeFilter.FILTER_ACCEPT
        }
        return NodeFilter.FILTER_REJECT
      }
    }),
    [filterIncludeUser]
  )

  const userOutlinedItemClickHandler = () => {
    setFilterIncludeUser(!filterIncludeUser)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setTimeoutTimer(
          'userOutlinedItemClickHandler',
          () => {
            contentSearchRef.current?.search()
            contentSearchRef.current?.focus()
          },
          0
        )
      })
    })
  }

  const firstUpdateCompletedRef = React.useRef(false)
  const prevTopicIdRef = React.useRef(props.activeTopic.id)
  if (prevTopicIdRef.current !== props.activeTopic.id) {
    prevTopicIdRef.current = props.activeTopic.id
    firstUpdateCompletedRef.current = false
  }

  const firstUpdateOrNoFirstUpdateHandler = React.useMemo(
    () =>
      debounce(() => {
        contentSearchRef.current?.silentSearch()
      }, 250),
    []
  )

  React.useEffect(() => {
    return () => {
      firstUpdateOrNoFirstUpdateHandler.cancel()
    }
  }, [firstUpdateOrNoFirstUpdateHandler])

  const messagesComponentUpdateHandler = React.useCallback(() => {
    if (firstUpdateCompletedRef.current) {
      firstUpdateOrNoFirstUpdateHandler()
    }
  }, [firstUpdateOrNoFirstUpdateHandler])

  const messagesComponentFirstUpdateHandler = React.useCallback(() => {
    setTimeoutTimer(
      'messagesComponentFirstUpdateHandler',
      () => {
        firstUpdateCompletedRef.current = true
      },
      300
    )
    firstUpdateOrNoFirstUpdateHandler()
  }, [firstUpdateOrNoFirstUpdateHandler, setTimeoutTimer])

  const mainHeight = isTopNavbar
    ? 'calc(var(--app-viewport-height) - 6px)'
    : 'calc(var(--app-viewport-height) - var(--navbar-height))'

  return (
    <Container id="chat" className={classNames([messageStyle, { 'multi-select-mode': isMultiSelectMode }])}>
      <HStack>
        <div style={{ flex: 1, display: 'flex', minWidth: 0, overflow: 'hidden' }}>
          <Main
            ref={mainRef}
            id="chat-main"
            vertical
            flex={1}
            justify="flex-start"
            style={{ height: mainHeight, width: '100%' }}>
            <QuickPanelProvider>
              <ChatNavbar
                activeAssistant={props.assistant}
                activeTopic={props.activeTopic}
                setActiveTopic={props.setActiveTopic}
                setActiveAssistant={props.setActiveAssistant}
                onSearchInChat={handleOpenSearchInChat}
                position="left"
              />
              <div
                className="flex flex-1 flex-col"
                style={{
                  flex: 1,
                  minHeight: 0
                }}>
                {showPrompt && <Prompt assistant={assistant} topic={props.activeTopic} />}
                <Messages
                  key={props.activeTopic.id}
                  assistant={assistant}
                  topic={props.activeTopic}
                  setActiveTopic={props.setActiveTopic}
                  onComponentUpdate={messagesComponentUpdateHandler}
                  onFirstUpdate={messagesComponentFirstUpdateHandler}
                />
                <ContentSearch
                  ref={contentSearchRef}
                  searchTarget={mainRef as React.RefObject<HTMLElement>}
                  filter={contentSearchFilter}
                  includeUser={filterIncludeUser}
                  onIncludeUserChange={userOutlinedItemClickHandler}
                />
                {!runtimeCapabilities.android && messageNavigation === 'buttons' && (
                  <ChatNavigation containerId="messages" />
                )}
                <Inputbar
                  key={props.activeTopic.id}
                  assistant={assistant}
                  setActiveTopic={props.setActiveTopic}
                  topic={props.activeTopic}
                />
                {isMultiSelectMode && <MultiSelectActionPopup topic={props.activeTopic} />}
              </div>
            </QuickPanelProvider>
          </Main>
        </div>
        {!runtimeCapabilities.android && topicPosition === 'right' && showTopics && (
          <RightTabsContainer>
            <Tabs
              activeAssistant={assistant}
              activeTopic={props.activeTopic}
              setActiveAssistant={props.setActiveAssistant}
              setActiveTopic={props.setActiveTopic}
              position="right"
            />
          </RightTabsContainer>
        )}
      </HStack>
    </Container>
  )
}

const RightTabsContainer = styled.div`
  width: var(--assistants-width);
  flex-shrink: 0;
  overflow: hidden;
`

const Container = styled.div`
  display: flex;
  flex-direction: column;
  height: calc(var(--app-viewport-height) - var(--navbar-height));
  flex: 1;
  overflow: hidden;
  [navbar-position='top'] & {
    height: calc(var(--app-viewport-height) - 6px);
    background-color: var(--color-background);
    border-top-left-radius: 10px;
    border-bottom-left-radius: 10px;
  }
`

const Main = styled(Flex)`
  [navbar-position='left'] & {
    height: calc(var(--app-viewport-height) - var(--navbar-height));
  }
  position: relative;
`

export default Chat
