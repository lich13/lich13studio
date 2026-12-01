import { loggerService } from '@logger'
import ChatRequestModeToggle from '@renderer/components/ChatRequestModeToggle'
import {
  isAutoEnableImageGenerationModel,
  isEmbeddingModel,
  isGenerateImageModel,
  isGenerateImageModels,
  isRerankModel,
  isVisionModel,
  isVisionModels
} from '@renderer/config/models'
import db from '@renderer/databases'
import { useAssistant } from '@renderer/hooks/useAssistant'
import { useInputText } from '@renderer/hooks/useInputText'
import { useMessageOperations, useTopicResponding } from '@renderer/hooks/useMessageOperations'
import { useSetting } from '@renderer/hooks/useSettings'
import { useShortcut } from '@renderer/hooks/useShortcuts'
import { useTextareaResize } from '@renderer/hooks/useTextareaResize'
import { useTimer } from '@renderer/hooks/useTimer'
import {
  InputbarToolsProvider,
  useInputbarToolsDispatch,
  useInputbarToolsInternalDispatch,
  useInputbarToolsState
} from '@renderer/pages/home/Inputbar/context/InputbarToolsProvider'
import { getDefaultTopic, requireCurrentModel } from '@renderer/services/AssistantService'
import { CacheService } from '@renderer/services/CacheService'
import { EVENT_NAMES, EventEmitter } from '@renderer/services/EventService'
import FileManager from '@renderer/services/FileManager'
import { checkRateLimit, getUserMessage } from '@renderer/services/MessagesService'
import { runtimeCapabilities } from '@renderer/services/mobile/runtime'
import { estimateTextTokens as estimateTxtTokens, estimateUserPromptUsage } from '@renderer/services/TokenService'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import { sendMessage as _sendMessage } from '@renderer/store/thunk/messageThunk'
import { type Assistant, type FileMetadata, type Model, type Topic, TopicType } from '@renderer/types'
import type { MessageInputBaseParams } from '@renderer/types/newMessage'
import { delay } from '@renderer/utils'
import { getSendMessageShortcutLabel } from '@renderer/utils/input'
import { documentExts, imageExts, textExts } from '@shared/config/constant'
import debounce from 'lodash/debounce'
import type { FC } from 'react'
import React, { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { InputbarCore } from './components/InputbarCore'
import InputbarTools from './InputbarTools'
import MentionModelsInput from './MentionModelsInput'
import { getInputbarConfig } from './registry'
import TokenCount from './TokenCount'

const logger = loggerService.withContext('Inputbar')

const DRAFT_CACHE_TTL = 24 * 60 * 60 * 1000 // 24 hours

const getDraftCacheKey = (topicId: string) => `inputbar-draft-${topicId}`
const getMentionedModelsCacheKey = (assistantId: string) => `inputbar-mentioned-models-${assistantId}`

const getValidatedCachedModels = (assistantId: string): Model[] => {
  const cached = CacheService.get<Model[]>(getMentionedModelsCacheKey(assistantId))
  if (!Array.isArray(cached)) return []
  return cached.filter((model) => model?.id && model?.name)
}

interface Props {
  assistant: Assistant
  setActiveTopic: (topic: Topic) => void
  topic: Topic
}

type ProviderActionHandlers = {
  resizeTextArea: () => void
  addNewTopic: () => void
  clearTopic: () => void
  onNewContext: () => void
  onTextChange: (updater: string | ((prev: string) => string)) => void
  toggleExpanded: (nextState?: boolean) => void
}

interface InputbarInnerProps extends Props {
  actionsRef: React.RefObject<ProviderActionHandlers>
}

const Inputbar: FC<Props> = ({ assistant: initialAssistant, setActiveTopic, topic }) => {
  const actionsRef = useRef<ProviderActionHandlers>({
    resizeTextArea: () => {},
    addNewTopic: () => {},
    clearTopic: () => {},
    onNewContext: () => {},
    onTextChange: () => {},
    toggleExpanded: () => {}
  })

  const [initialMentionedModels] = useState(() => getValidatedCachedModels(initialAssistant.id))

  const initialState = useMemo(
    () => ({
      files: [] as FileMetadata[],
      mentionedModels: initialMentionedModels,
      isExpanded: false,
      couldAddImageFile: false,
      extensions: [] as string[]
    }),
    [initialMentionedModels]
  )

  return (
    <InputbarToolsProvider
      initialState={initialState}
      actions={{
        resizeTextArea: () => actionsRef.current.resizeTextArea(),
        addNewTopic: () => actionsRef.current.addNewTopic(),
        clearTopic: () => actionsRef.current.clearTopic(),
        onNewContext: () => actionsRef.current.onNewContext(),
        onTextChange: (updater) => actionsRef.current.onTextChange(updater),
        toggleExpanded: (next) => actionsRef.current.toggleExpanded(next)
      }}>
      <InputbarInner
        assistant={initialAssistant}
        setActiveTopic={setActiveTopic}
        topic={topic}
        actionsRef={actionsRef}
      />
    </InputbarToolsProvider>
  )
}

const InputbarInner: FC<InputbarInnerProps> = ({ assistant: initialAssistant, setActiveTopic, topic, actionsRef }) => {
  const scope = topic.type ?? TopicType.Chat
  const config = getInputbarConfig(scope)

  const { files, mentionedModels } = useInputbarToolsState()
  const { setFiles, setMentionedModels } = useInputbarToolsDispatch()
  const { setCouldAddImageFile } = useInputbarToolsInternalDispatch()

  const activeTopicIdRef = useRef(topic.id)
  activeTopicIdRef.current = topic.id
  const prevTopicIdRef = useRef(topic.id)
  const topicEditRevisionsRef = useRef(new Map<string, number>())
  const inFlightSendTopicsRef = useRef(new Set<string>())

  const { text, setText: setRawText } = useInputText({
    initialValue: CacheService.get<string>(getDraftCacheKey(topic.id)) ?? ''
  })

  const handleUserTextChange = useCallback(
    (updater: string | ((prev: string) => string)) => {
      setRawText((prev) => {
        const nextValue = typeof updater === 'function' ? updater(prev) : updater
        const currentTopicId = activeTopicIdRef.current
        topicEditRevisionsRef.current.set(currentTopicId, (topicEditRevisionsRef.current.get(currentTopicId) ?? 0) + 1)
        CacheService.set(getDraftCacheKey(currentTopicId), nextValue, DRAFT_CACHE_TTL)
        return nextValue
      })
    },
    [setRawText]
  )

  useEffect(() => {
    if (prevTopicIdRef.current === topic.id) {
      return
    }
    prevTopicIdRef.current = topic.id
    const nextDraft = CacheService.get<string>(getDraftCacheKey(topic.id)) ?? ''
    setRawText(nextDraft)
    setFiles([])
  }, [topic.id, setRawText, setFiles])
  const {
    textareaRef,
    resize: resizeTextArea,
    focus: focusTextarea,
    setExpanded,
    isExpanded: textareaIsExpanded,
    customHeight,
    setCustomHeight
  } = useTextareaResize({
    maxHeight: 500,
    minHeight: 30
  })

  const { assistant, addTopic, model, setModel, updateAssistant } = useAssistant(initialAssistant.id)
  const sendMessageShortcut = useSetting('sendMessageShortcut')
  const showInputEstimatedTokens = useSetting('showInputEstimatedTokens')
  const enableQuickPanelTriggers = useSetting('enableQuickPanelTriggers')
  const [historyTokenCount, setHistoryTokenCount] = useState(0)
  const [inputTokenCount, setInputTokenCount] = useState(0)
  const [contextCount, setContextCount] = useState({ current: 0, max: 0 })

  const { t } = useTranslation()
  const { pauseMessages } = useMessageOperations(topic)
  const loading = useTopicResponding(topic)
  const dispatch = useAppDispatch()
  const isVisionAssistant = useMemo(() => isVisionModel(model), [model])
  const isGenerateImageAssistant = useMemo(() => isGenerateImageModel(model), [model])
  const { setTimeoutTimer } = useTimer()
  const isMultiSelectMode = useAppSelector((state) => state.runtime.chat.isMultiSelectMode)

  const isVisionSupported = useMemo(
    () =>
      (mentionedModels.length > 0 && isVisionModels(mentionedModels)) ||
      (mentionedModels.length === 0 && isVisionAssistant),
    [mentionedModels, isVisionAssistant]
  )

  const isGenerateImageSupported = useMemo(
    () =>
      (mentionedModels.length > 0 && isGenerateImageModels(mentionedModels)) ||
      (mentionedModels.length === 0 && isGenerateImageAssistant),
    [mentionedModels, isGenerateImageAssistant]
  )

  const canAddImageFile = useMemo(() => {
    return isVisionSupported || isGenerateImageSupported
  }, [isGenerateImageSupported, isVisionSupported])

  const canAddTextFile = useMemo(() => {
    return isVisionSupported || (!isVisionSupported && !isGenerateImageSupported)
  }, [isGenerateImageSupported, isVisionSupported])

  const supportedExts = useMemo(() => {
    if (canAddImageFile && canAddTextFile) {
      return [...imageExts, ...documentExts, ...textExts]
    }

    if (canAddImageFile) {
      return [...imageExts]
    }

    if (canAddTextFile) {
      return [...documentExts, ...textExts]
    }

    return []
  }, [canAddImageFile, canAddTextFile])

  useEffect(() => {
    setCouldAddImageFile(canAddImageFile)
  }, [canAddImageFile, setCouldAddImageFile])

  const onUnmount = useEffectEvent((id: string) => {
    CacheService.set(getMentionedModelsCacheKey(id), mentionedModels, DRAFT_CACHE_TTL)
  })

  const prevAssistantIdRef = useRef(assistant.id)
  useEffect(() => {
    if (prevAssistantIdRef.current !== assistant.id) {
      onUnmount(prevAssistantIdRef.current)
      prevAssistantIdRef.current = assistant.id
      setMentionedModels(getValidatedCachedModels(assistant.id))
    }
    return () => onUnmount(assistant.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assistant.id])

  const placeholderText = enableQuickPanelTriggers
    ? t('chat.input.placeholder', { key: getSendMessageShortcutLabel(sendMessageShortcut) })
    : t('chat.input.placeholder_without_triggers', {
        key: getSendMessageShortcutLabel(sendMessageShortcut),
        defaultValue: t('chat.input.placeholder', {
          key: getSendMessageShortcutLabel(sendMessageShortcut)
        })
      })

  const sendMessage = useCallback(async () => {
    if (inFlightSendTopicsRef.current.has(topic.id)) {
      return
    }
    try {
      for (const target of mentionedModels.length ? mentionedModels : [assistant.model])
        requireCurrentModel(target, true)
    } catch {
      window.toast.warning(t('platform.select_model'))
      return
    }
    if (checkRateLimit(assistant, topic.id)) {
      return
    }

    logger.info('Starting to send message')

    const sendingTopic = topic
    const sendingTopicId = sendingTopic.id
    const sendingAssistant = assistant
    const sendingText = text
    const sendingFiles = files
    const sendingMentions = mentionedModels
    const sendingDraftRevision = topicEditRevisionsRef.current.get(sendingTopicId) ?? 0

    inFlightSendTopicsRef.current.add(sendingTopicId)
    void EventEmitter.emit(EVENT_NAMES.SEND_MESSAGE, { topicId: sendingTopicId })

    try {
      const uploadedFiles = await FileManager.uploadFiles(sendingFiles)

      const baseUserMessage: MessageInputBaseParams = {
        assistant: sendingAssistant,
        topic: sendingTopic,
        content: sendingText
      }
      if (uploadedFiles) {
        baseUserMessage.files = uploadedFiles
      }
      if (sendingMentions.length) {
        baseUserMessage.mentions = sendingMentions
      }

      baseUserMessage.usage = await estimateUserPromptUsage(baseUserMessage)

      const { message, blocks } = getUserMessage(baseUserMessage)

      await dispatch(_sendMessage(message, blocks, sendingAssistant, sendingTopicId))

      const sendingFileIds = new Set(sendingFiles.map((file) => file.id))
      const draftUnmodifiedSinceSend = (topicEditRevisionsRef.current.get(sendingTopicId) ?? 0) === sendingDraftRevision
      if (draftUnmodifiedSinceSend) {
        CacheService.remove(getDraftCacheKey(sendingTopicId))
      }
      if (activeTopicIdRef.current === sendingTopicId) {
        if (draftUnmodifiedSinceSend) {
          setRawText('')
          setTimeoutTimer('sendMessage_2', () => resizeTextArea(), 0)
        }
        setFiles((currentFiles) => currentFiles.filter((file) => !sendingFileIds.has(file.id)))
        // Restore focus to textarea after sending on desktop to maintain IME state (fcitx5 issue),
        // but avoid involuntarily reopening the Android soft keyboard.
        if (!runtimeCapabilities.android) {
          focusTextarea()
        }
      }
    } catch (error) {
      logger.warn('Failed to send message:', error as Error)
      window.toast?.error(t('common.errors.create_message'))
    } finally {
      inFlightSendTopicsRef.current.delete(sendingTopicId)
    }
  }, [
    assistant,
    topic,
    text,
    mentionedModels,
    files,
    dispatch,
    setRawText,
    setFiles,
    setTimeoutTimer,
    resizeTextArea,
    focusTextarea,
    t
  ])

  const tokenCountProps = useMemo(() => {
    if (!config.showTokenCount || !showInputEstimatedTokens) {
      return undefined
    }

    return {
      estimateTokenCount: historyTokenCount + inputTokenCount,
      inputTokenCount,
      contextCount
    }
  }, [config.showTokenCount, contextCount, historyTokenCount, inputTokenCount, showInputEstimatedTokens])

  const onPause = useCallback(async () => {
    await pauseMessages()
  }, [pauseMessages])

  const clearTopic = useCallback(async () => {
    if (loading) {
      await onPause()
      await delay(1)
    }

    void EventEmitter.emit(EVENT_NAMES.CLEAR_MESSAGES, topic)
    if (!runtimeCapabilities.android) {
      focusTextarea()
    }
  }, [focusTextarea, loading, onPause, topic])

  const onNewContext = useCallback(() => {
    if (loading) {
      void onPause()
      return
    }
    void EventEmitter.emit(EVENT_NAMES.NEW_CONTEXT)
  }, [loading, onPause])

  const addNewTopic = useCallback(async () => {
    const newTopic = getDefaultTopic(assistant.id)

    await db.topics.add({ id: newTopic.id, messages: [] })

    if (assistant.defaultModel) {
      setModel(assistant.defaultModel)
    }

    addTopic(newTopic)
    setActiveTopic(newTopic)

    setTimeoutTimer('addNewTopic', () => EventEmitter.emit(EVENT_NAMES.SHOW_TOPIC_SIDEBAR), 0)
  }, [addTopic, assistant.defaultModel, assistant.id, setActiveTopic, setModel, setTimeoutTimer])

  const handleRemoveModel = useCallback(
    (modelToRemove: Model) => {
      setMentionedModels(mentionedModels.filter((current) => current.id !== modelToRemove.id))
    },
    [mentionedModels, setMentionedModels]
  )

  const handleToggleExpanded = useCallback(
    (nextState?: boolean) => {
      const target = typeof nextState === 'boolean' ? nextState : !textareaIsExpanded
      setExpanded(target)
      focusTextarea()
    },
    [focusTextarea, setExpanded, textareaIsExpanded]
  )

  useEffect(() => {
    actionsRef.current = {
      resizeTextArea,
      addNewTopic,
      clearTopic,
      onNewContext,
      onTextChange: handleUserTextChange,
      toggleExpanded: handleToggleExpanded
    }
  }, [resizeTextArea, addNewTopic, clearTopic, onNewContext, handleUserTextChange, handleToggleExpanded, actionsRef])

  useShortcut(
    'new_topic',
    () => {
      void addNewTopic()
      void EventEmitter.emit(EVENT_NAMES.SHOW_TOPIC_SIDEBAR)
      focusTextarea()
    },
    { preventDefault: true, enableOnFormTags: true }
  )

  useShortcut('clear_topic', clearTopic, {
    preventDefault: true,
    enableOnFormTags: true
  })

  useEffect(() => {
    const _setHistoryTokenCount = debounce(setHistoryTokenCount, 100, { leading: false, trailing: true })
    const unsubscribes = [
      EventEmitter.on(EVENT_NAMES.FOCUS_CHAT_INPUT, focusTextarea),
      EventEmitter.on(EVENT_NAMES.ESTIMATED_TOKEN_COUNT, ({ tokensCount, contextCount }) => {
        _setHistoryTokenCount(tokensCount)
        setContextCount({ current: contextCount.current, max: contextCount.max })
      }),
      EventEmitter.on(EVENT_NAMES.ADD_NEW_TOPIC, addNewTopic)
    ]

    return () => {
      _setHistoryTokenCount.cancel()
      unsubscribes.forEach((unsubscribe) => unsubscribe())
    }
  }, [addNewTopic, focusTextarea])

  useEffect(() => {
    const listen = window.__TAURI__?.event?.listen
    if (!listen) {
      return
    }

    let disposed = false
    let unlisten: (() => void) | undefined

    void listen('focus_chat_input', () => {
      void EventEmitter.emit(EVENT_NAMES.FOCUS_CHAT_INPUT)
    }).then((cleanup) => {
      if (disposed) {
        cleanup()
      } else {
        unlisten = cleanup
      }
    })

    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  useEffect(() => {
    if (!showInputEstimatedTokens) {
      return
    }
    const debouncedEstimate = debounce((value: string) => {
      const count = estimateTxtTokens(value) || 0
      setInputTokenCount(count)
    }, 500)

    debouncedEstimate(text)
    return () => debouncedEstimate.cancel()
  }, [showInputEstimatedTokens, text])

  useEffect(() => {
    if (runtimeCapabilities.android) return
    if (!document.querySelector('.topview-fullscreen-container')) {
      focusTextarea()
    }
  }, [topic.id, mentionedModels, focusTextarea])

  useEffect(() => {
    // Auto-enable/disable image generation based on model capabilities
    if (isGenerateImageModel(model)) {
      if (isAutoEnableImageGenerationModel(model) && !assistant.enableGenerateImage) {
        updateAssistant({ ...assistant, enableGenerateImage: true })
      }
    } else if (assistant.enableGenerateImage) {
      updateAssistant({ ...assistant, enableGenerateImage: false })
    }
  }, [assistant, model, updateAssistant])

  if (isMultiSelectMode) {
    return null
  }

  // topContent: 所有顶部预览内容
  const topContent = (
    <>
      {mentionedModels.length > 0 && (
        <MentionModelsInput selectedModels={mentionedModels} onRemoveModel={handleRemoveModel} />
      )}
    </>
  )

  // leftToolbar: 左侧工具栏
  const leftToolbar = config.showTools ? (
    <>
      <InputbarTools scope={scope} assistant={assistant} model={model} />
      {String(scope) !== 'mini-window' && <ChatRequestModeToggle />}
    </>
  ) : null

  // rightToolbar: 右侧工具栏
  const rightToolbar = (
    <>
      {tokenCountProps && (
        <TokenCount
          estimateTokenCount={tokenCountProps.estimateTokenCount}
          inputTokenCount={tokenCountProps.inputTokenCount}
          contextCount={tokenCountProps.contextCount}
          onClick={onNewContext}
        />
      )}
    </>
  )

  return (
    <InputbarCore
      scope={scope}
      placeholder={placeholderText}
      text={text}
      onTextChange={handleUserTextChange}
      textareaRef={textareaRef}
      height={customHeight}
      onHeightChange={setCustomHeight}
      resizeTextArea={resizeTextArea}
      focusTextarea={focusTextarea}
      isLoading={loading}
      targetUnavailable={
        !mentionedModels.length && (!assistant.model?.provider || isEmbeddingModel(model) || isRerankModel(model))
      }
      supportedExts={supportedExts}
      onPause={onPause}
      handleSendMessage={sendMessage}
      leftToolbar={leftToolbar}
      rightToolbar={rightToolbar}
      topContent={topContent}
    />
  )
}

export default Inputbar
