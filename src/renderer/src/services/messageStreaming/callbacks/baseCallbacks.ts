import { loggerService } from '@logger'
import { autoRenameTopic } from '@renderer/hooks/useTopic'
import i18n from '@renderer/i18n'
import { EVENT_NAMES, EventEmitter } from '@renderer/services/EventService'
import { NotificationService } from '@renderer/services/NotificationService'
import { estimateMessagesUsage } from '@renderer/services/TokenService'
import { updateOneBlock } from '@renderer/store/messageBlock'
import { selectMessagesForTopic } from '@renderer/store/newMessage'
import { newMessagesActions } from '@renderer/store/newMessage'
import type { Assistant } from '@renderer/types'
import { ERROR_I18N_KEY_REQUEST_TIMEOUT, ERROR_I18N_KEY_STREAM_PAUSED } from '@renderer/types/error'
import type {
  MessageBlock,
  PlaceholderMessageBlock,
  Response,
  ThinkingMessageBlock,
  ToolMessageBlock
} from '@renderer/types/newMessage'
import { AssistantMessageStatus, MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { uuid } from '@renderer/utils'
import { isAbortError, isTimeoutError, serializeError } from '@renderer/utils/error'
import { createBaseMessageBlock, createErrorBlock } from '@renderer/utils/messageUtils/create'
import { findAllBlocks, getMainTextContent } from '@renderer/utils/messageUtils/find'
import { isFocused } from '@renderer/utils/window'
import type { AISDKError } from 'ai'

import type { BlockManager } from '../BlockManager'

const logger = loggerService.withContext('BaseCallbacks')
interface BaseCallbacksDependencies {
  blockManager: BlockManager
  dispatch: any
  getState: any
  topicId: string
  assistantMsgId: string
  saveUpdatesToDB: any
  assistant: Assistant
  getCurrentThinkingInfo?: () => { blockId: string | null; millsec: number }
  isStreamActive?: () => boolean
}

export const createBaseCallbacks = (deps: BaseCallbacksDependencies) => {
  const {
    blockManager,
    dispatch,
    getState,
    topicId,
    assistantMsgId,
    saveUpdatesToDB,
    assistant,
    getCurrentThinkingInfo,
    isStreamActive
  } = deps

  const isStaleStream = () => Boolean(isStreamActive && !isStreamActive())

  const notificationService = NotificationService.getInstance()

  const shouldNotifyAssistantCompletion = () => {
    const state = getState()
    const currentTopicId = state.messages.currentTopicId
    return !isFocused() || (!!currentTopicId && currentTopicId !== topicId)
  }

  // 通用的 block 查找函数
  const findBlockIdForCompletion = (message?: any) => {
    // 优先使用 BlockManager 中的 activeBlockInfo
    const activeBlockInfo = blockManager.activeBlockInfo

    if (activeBlockInfo) {
      return activeBlockInfo.id
    }

    // 如果没有活跃的block，从message中查找最新的block作为备选
    const targetMessage = message || getState().messages.entities[assistantMsgId]
    if (targetMessage) {
      const allBlocks = findAllBlocks(targetMessage)
      if (allBlocks.length > 0) {
        return allBlocks[allBlocks.length - 1].id // 返回最新的block
      }
    }

    // 最后的备选方案：从 blockManager 获取占位符块ID
    return blockManager.initialPlaceholderBlockId
  }

  const finalizeDanglingThinkingBlocks = (): string[] => {
    const currentMessage = getState().messages.entities[assistantMsgId]
    if (!currentMessage) return []

    const allBlockRefs = findAllBlocks(currentMessage)
    const blockState = getState().messageBlocks
    const thinkingInfo = getCurrentThinkingInfo?.()
    const finalizedBlockIds: string[] = []

    for (const blockRef of allBlockRefs) {
      const block = blockState.entities[blockRef.id]
      if (
        !block ||
        block.type !== MessageBlockType.THINKING ||
        (block.status !== MessageBlockStatus.PROCESSING &&
          block.status !== MessageBlockStatus.STREAMING &&
          block.status !== MessageBlockStatus.PENDING)
      ) {
        continue
      }

      const changes: Partial<ThinkingMessageBlock> = {
        status: MessageBlockStatus.SUCCESS
      }

      const thinkingMillis = thinkingInfo && thinkingInfo.blockId === block.id ? thinkingInfo.millsec : 0
      if (thinkingMillis > 0) {
        changes.thinking_millsec = thinkingMillis
      }

      dispatch(updateOneBlock({ id: block.id, changes }))
      finalizedBlockIds.push(block.id)
    }

    return finalizedBlockIds
  }

  return {
    onLLMResponseCreated: async () => {
      const baseBlock = createBaseMessageBlock(assistantMsgId, MessageBlockType.UNKNOWN, {
        status: MessageBlockStatus.PROCESSING
      })
      await blockManager.handleBlockTransition(baseBlock as PlaceholderMessageBlock, MessageBlockType.UNKNOWN)
    },

    onError: async (error: AISDKError) => {
      logger.debug('onError', error)
      const isErrorTypeAbort = isAbortError(error)
      const isErrorTypeTimeout = isTimeoutError(error)
      const serializableError = serializeError(error)
      if (isErrorTypeAbort) {
        serializableError.i18nKey = ERROR_I18N_KEY_STREAM_PAUSED
      } else if (isErrorTypeTimeout) {
        serializableError.i18nKey = ERROR_I18N_KEY_REQUEST_TIMEOUT
      }

      // 发送错误通知（除了中止错误）
      if (!isErrorTypeAbort && shouldNotifyAssistantCompletion()) {
        await notificationService.send({
          id: uuid(),
          type: 'error',
          title: i18n.t('notification.assistant'),
          message: serializableError.message ?? '',
          silent: false,
          timestamp: Date.now(),
          source: 'assistant',
          channel: 'system'
        })
      }
      if (isStaleStream()) return

      const possibleBlockId = findBlockIdForCompletion()

      if (possibleBlockId) {
        // 更改上一个block的状态为ERROR/PAUSED
        const changes: Partial<ThinkingMessageBlock> = {
          status: isErrorTypeAbort ? MessageBlockStatus.PAUSED : MessageBlockStatus.ERROR
        }
        // 如果是 thinking block，保留实际思考时间
        if (blockManager.lastBlockType === MessageBlockType.THINKING) {
          const thinkingInfo = getCurrentThinkingInfo?.()
          if (thinkingInfo?.blockId === possibleBlockId && thinkingInfo?.millsec && thinkingInfo.millsec > 0) {
            changes.thinking_millsec = thinkingInfo.millsec
          }
        }
        blockManager.smartBlockUpdate(possibleBlockId, changes, blockManager.lastBlockType!, true)
      }

      // Fix: 更新所有仍处于 STREAMING 状态的 blocks 为 PAUSED/ERROR
      // 这修复了停止回复时思考计时器继续运行的问题
      const currentMessage = getState().messages.entities[assistantMsgId]
      const updatedBlockIds: string[] = []
      if (currentMessage) {
        const allBlockRefs = findAllBlocks(currentMessage)
        const blockState = getState().messageBlocks
        // 获取当前思考信息（如果有），用于保留实际思考时间
        const thinkingInfo = getCurrentThinkingInfo?.()
        for (const blockRef of allBlockRefs) {
          const block = blockState.entities[blockRef.id]
          if (!block) continue

          // 更新非 possibleBlockId 的 STREAMING blocks（possibleBlockId 已在上面处理）
          // 跳过 TOOL 类型 blocks，它们在下面的 tool block 分支中统一处理
          if (
            block.id !== possibleBlockId &&
            block.status === MessageBlockStatus.STREAMING &&
            block.type !== MessageBlockType.TOOL
          ) {
            const changes: Partial<ThinkingMessageBlock> = {
              status: isErrorTypeAbort ? MessageBlockStatus.PAUSED : MessageBlockStatus.ERROR
            }
            if (
              block.type === MessageBlockType.THINKING &&
              thinkingInfo?.blockId === block.id &&
              thinkingInfo?.millsec &&
              thinkingInfo.millsec > 0
            ) {
              changes.thinking_millsec = thinkingInfo.millsec
            }
            dispatch(updateOneBlock({ id: block.id, changes }))
            updatedBlockIds.push(block.id)
          }

          // Fix: 更新所有仍处于非完成状态的 tool blocks 的 rawMcpToolResponse.status
          // 当用户点击停止时，tool blocks 的 UI 状态依赖 rawMcpToolResponse.status，
          // 而不是 MessageBlockStatus，所以需要单独更新
          if (block.type === MessageBlockType.TOOL) {
            const toolBlock = block as ToolMessageBlock
            const toolResponse = toolBlock.metadata?.rawMcpToolResponse
            const toolStatus = toolResponse?.status
            if (
              toolResponse &&
              toolStatus &&
              toolStatus !== 'done' &&
              toolStatus !== 'error' &&
              toolStatus !== 'cancelled'
            ) {
              dispatch(
                updateOneBlock({
                  id: block.id,
                  changes: {
                    status: isErrorTypeAbort ? MessageBlockStatus.PAUSED : MessageBlockStatus.ERROR,
                    metadata: {
                      ...toolBlock.metadata,
                      rawMcpToolResponse: {
                        ...toolResponse,
                        status: isErrorTypeAbort ? 'cancelled' : 'error'
                      }
                    }
                  }
                })
              )
              updatedBlockIds.push(block.id)
            }
          }
        }
      }

      const errorBlock = createErrorBlock(assistantMsgId, serializableError, { status: MessageBlockStatus.SUCCESS })
      await blockManager.handleBlockTransition(errorBlock, MessageBlockType.ERROR)
      if (isStaleStream()) return
      const messageErrorUpdate = {
        status: isErrorTypeAbort ? AssistantMessageStatus.PAUSED : AssistantMessageStatus.ERROR
      }
      dispatch(
        newMessagesActions.updateMessage({
          topicId,
          messageId: assistantMsgId,
          updates: messageErrorUpdate
        })
      )

      // 从更新后的 state 中获取需要持久化的 blocks
      const blocksToSave = updatedBlockIds
        .map((id) => getState().messageBlocks.entities[id])
        .filter(Boolean) as MessageBlock[]
      await saveUpdatesToDB(assistantMsgId, topicId, messageErrorUpdate, blocksToSave)

      void EventEmitter.emit(EVENT_NAMES.MESSAGE_COMPLETE, {
        id: assistantMsgId,
        topicId,
        status: isErrorTypeAbort ? 'pause' : 'error',
        error: error.message
      })
    },

    onComplete: async (status: AssistantMessageStatus, response?: Response) => {
      const finalStateOnComplete = getState()
      const finalAssistantMsg = finalStateOnComplete.messages.entities[assistantMsgId]

      if (status === AssistantMessageStatus.SUCCESS && finalAssistantMsg?.status === AssistantMessageStatus.PAUSED) {
        logger.debug('Skip success completion because assistant message is already paused', {
          topicId,
          assistantMsgId
        })
        void EventEmitter.emit(EVENT_NAMES.MESSAGE_COMPLETE, {
          id: assistantMsgId,
          topicId,
          status: AssistantMessageStatus.PAUSED
        })
        return
      }

      if (status === 'success' && finalAssistantMsg) {
        const userMsgId = finalAssistantMsg.askId
        const orderedMsgs = selectMessagesForTopic(finalStateOnComplete, topicId)
        const userMsgIndex = orderedMsgs.findIndex((m) => m.id === userMsgId)
        const contextForUsage = userMsgIndex !== -1 ? orderedMsgs.slice(0, userMsgIndex + 1) : []
        const finalContextWithAssistant = [...contextForUsage, finalAssistantMsg]

        const possibleBlockId = findBlockIdForCompletion(finalAssistantMsg)

        if (possibleBlockId) {
          const changes = {
            status: MessageBlockStatus.SUCCESS
          }
          blockManager.smartBlockUpdate(possibleBlockId, changes, blockManager.lastBlockType!, true)
        }

        const content = getMainTextContent(finalAssistantMsg)

        if (shouldNotifyAssistantCompletion()) {
          await notificationService.send({
            id: uuid(),
            type: 'success',
            title: i18n.t('notification.assistant'),
            message: content.length > 50 ? content.slice(0, 47) + '...' : content,
            silent: false,
            timestamp: Date.now(),
            source: 'assistant',
            channel: 'system'
          })
          if (isStaleStream()) return
        }

        // 更新topic的name
        void autoRenameTopic(assistant, topicId)

        // 处理usage估算
        // For OpenRouter, always use the accurate usage data from API, don't estimate
        const isOpenRouter = assistant.model?.provider === 'openrouter'
        if (!isOpenRouter && response) {
          const reported = response.usage
          const hasPrompt =
            typeof reported?.prompt_tokens === 'number' &&
            Number.isFinite(reported.prompt_tokens) &&
            reported.prompt_tokens >= 0
          const hasCompletion =
            typeof reported?.completion_tokens === 'number' &&
            Number.isFinite(reported.completion_tokens) &&
            reported.completion_tokens >= 0
          const hasTotal =
            typeof reported?.total_tokens === 'number' &&
            Number.isFinite(reported.total_tokens) &&
            reported.total_tokens >= 0

          if (!reported || (!hasPrompt && !hasCompletion && !hasTotal)) {
            const estimated = await estimateMessagesUsage({ assistant, messages: finalContextWithAssistant })
            response = {
              ...response,
              usage: estimated
            }
          } else if (!hasPrompt || !hasCompletion || !hasTotal) {
            if (hasPrompt && hasCompletion && !hasTotal) {
              response = {
                ...response,
                usage: {
                  ...reported,
                  total_tokens: reported.prompt_tokens + reported.completion_tokens
                }
              }
            } else if (hasTotal && hasPrompt && !hasCompletion) {
              response = {
                ...response,
                usage: {
                  ...reported,
                  completion_tokens: Math.max(0, reported.total_tokens - reported.prompt_tokens)
                }
              }
            } else if (hasTotal && hasCompletion && !hasPrompt) {
              response = {
                ...response,
                usage: {
                  ...reported,
                  prompt_tokens: Math.max(0, reported.total_tokens - reported.completion_tokens)
                }
              }
            } else {
              const estimated = await estimateMessagesUsage({ assistant, messages: finalContextWithAssistant })
              const prompt_tokens = hasPrompt ? reported.prompt_tokens : estimated.prompt_tokens
              const completion_tokens = hasCompletion ? reported.completion_tokens : estimated.completion_tokens
              const total_tokens = hasTotal ? reported.total_tokens : prompt_tokens + completion_tokens
              response = {
                ...response,
                usage: {
                  ...reported,
                  prompt_tokens,
                  completion_tokens,
                  total_tokens
                }
              }
            }
          }
        }
      }

      if (isStaleStream()) return

      if (response && response.metrics) {
        if (response.metrics.completion_tokens === 0 && response.usage?.completion_tokens) {
          response = {
            ...response,
            metrics: {
              ...response.metrics,
              completion_tokens: response.usage.completion_tokens
            }
          }
        }
      }

      const finalizedThinkingBlockIds = status === 'success' ? finalizeDanglingThinkingBlocks() : []
      const finalizedBlocksToSave = finalizedThinkingBlockIds
        .map((id) => getState().messageBlocks.entities[id])
        .filter(Boolean) as MessageBlock[]

      const messageUpdates = { status, metrics: response?.metrics, usage: response?.usage }
      dispatch(
        newMessagesActions.updateMessage({
          topicId,
          messageId: assistantMsgId,
          updates: messageUpdates
        })
      )
      await saveUpdatesToDB(assistantMsgId, topicId, messageUpdates, finalizedBlocksToSave)

      void EventEmitter.emit(EVENT_NAMES.MESSAGE_COMPLETE, { id: assistantMsgId, topicId, status })
      logger.debug('onComplete finished')
    }
  }
}
