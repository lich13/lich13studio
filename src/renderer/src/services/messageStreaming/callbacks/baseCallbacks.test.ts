import { createBaseCallbacks } from '@renderer/services/messageStreaming/callbacks/baseCallbacks'
import { AssistantMessageStatus } from '@renderer/types/newMessage'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({
      debug: vi.fn(),
      error: vi.fn(),
      warn: vi.fn()
    })
  }
}))

vi.mock('@renderer/hooks/useTopic', () => ({
  autoRenameTopic: vi.fn()
}))

vi.mock('@renderer/i18n', () => ({
  default: {
    t: (key: string) => key
  }
}))

vi.mock('@renderer/services/EventService', () => ({
  EVENT_NAMES: {
    MESSAGE_COMPLETE: 'message_complete'
  },
  EventEmitter: {
    emit: vi.fn()
  }
}))

vi.mock('@renderer/services/NotificationService', () => ({
  NotificationService: {
    getInstance: () => ({
      send: vi.fn()
    })
  }
}))

vi.mock('@renderer/services/TokenService', () => ({
  estimateMessagesUsage: vi.fn()
}))

vi.mock('@renderer/store/messageBlock', () => ({
  updateOneBlock: (payload: unknown) => ({ type: 'messageBlock/updateOneBlock', payload })
}))

vi.mock('@renderer/store/newMessage', () => ({
  newMessagesActions: {
    updateMessage: (payload: unknown) => ({ type: 'messages/updateMessage', payload })
  },
  selectMessagesForTopic: vi.fn(() => [])
}))

vi.mock('@renderer/utils/messageUtils/find', () => ({
  findAllBlocks: () => [],
  getMainTextContent: () => ''
}))

vi.mock('@renderer/utils/window', () => ({
  isFocused: () => true
}))

vi.mock('@renderer/utils', () => ({
  uuid: () => 'notification-id'
}))

describe('base message streaming callbacks', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('does not overwrite a paused assistant message when completion arrives later', async () => {
    const dispatch = vi.fn()
    const saveUpdatesToDB = vi.fn()
    const getState = vi.fn(() => ({
      messages: {
        currentTopicId: 'topic-1',
        entities: {
          'assistant-1': {
            id: 'assistant-1',
            role: 'assistant',
            topicId: 'topic-1',
            assistantId: 'assistant-a',
            status: AssistantMessageStatus.PAUSED,
            blocks: []
          }
        }
      },
      messageBlocks: {
        entities: {}
      }
    }))

    const callbacks = createBaseCallbacks({
      blockManager: {
        activeBlockInfo: null,
        lastBlockType: null,
        smartBlockUpdate: vi.fn()
      },
      dispatch,
      getState,
      topicId: 'topic-1',
      assistantMsgId: 'assistant-1',
      saveUpdatesToDB,
      assistant: { id: 'assistant-a' } as any
    })

    await callbacks.onComplete(AssistantMessageStatus.SUCCESS, {
      metrics: undefined,
      usage: undefined
    } as any)

    expect(dispatch).not.toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'messages/updateMessage'
      })
    )
    expect(saveUpdatesToDB).not.toHaveBeenCalled()
  })

  it('preserves explicit zero token usage values and only estimates missing usage fields', async () => {
    const { estimateMessagesUsage } = await import('@renderer/services/TokenService')
    vi.mocked(estimateMessagesUsage).mockResolvedValue({
      prompt_tokens: 99,
      completion_tokens: 44,
      total_tokens: 143
    })

    const makeCallbacks = () => {
      const dispatch = vi.fn()
      const saveUpdatesToDB = vi.fn()
      const getState = vi.fn(() => ({
        messages: {
          currentTopicId: 'topic-1',
          entities: {
            'assistant-1': {
              id: 'assistant-1',
              role: 'assistant',
              topicId: 'topic-1',
              assistantId: 'assistant-a',
              status: AssistantMessageStatus.PROCESSING,
              blocks: []
            }
          }
        },
        messageBlocks: { entities: {} }
      }))
      return {
        dispatch,
        saveUpdatesToDB,
        callbacks: createBaseCallbacks({
          blockManager: {
            activeBlockInfo: null,
            lastBlockType: null,
            smartBlockUpdate: vi.fn()
          },
          dispatch,
          getState,
          topicId: 'topic-1',
          assistantMsgId: 'assistant-1',
          saveUpdatesToDB,
          assistant: { id: 'assistant-a', model: { provider: 'openai', id: 'gpt-5' } } as any
        })
      }
    }

    // 1. Explicit 0 completion_tokens must NOT trigger estimation
    const caseZero = makeCallbacks()
    await caseZero.callbacks.onComplete(AssistantMessageStatus.SUCCESS, {
      usage: { prompt_tokens: 25, completion_tokens: 0, total_tokens: 25 }
    } as any)
    expect(estimateMessagesUsage).not.toHaveBeenCalled()
    expect(caseZero.saveUpdatesToDB).toHaveBeenCalledWith(
      'assistant-1',
      'topic-1',
      expect.objectContaining({
        usage: { prompt_tokens: 25, completion_tokens: 0, total_tokens: 25 }
      }),
      []
    )

    // 2. Missing usage falls back to estimation
    const caseMissing = makeCallbacks()
    await caseMissing.callbacks.onComplete(AssistantMessageStatus.SUCCESS, {
      usage: undefined
    } as any)
    expect(estimateMessagesUsage).toHaveBeenCalledTimes(1)
    expect(caseMissing.saveUpdatesToDB).toHaveBeenCalledWith(
      'assistant-1',
      'topic-1',
      expect.objectContaining({
        usage: { prompt_tokens: 99, completion_tokens: 44, total_tokens: 143 }
      }),
      []
    )
  })

  it('derives missing prompt_tokens or completion_tokens from total_tokens before estimating', async () => {
    const { estimateMessagesUsage } = await import('@renderer/services/TokenService')
    vi.mocked(estimateMessagesUsage).mockResolvedValue({
      prompt_tokens: 999,
      completion_tokens: 555,
      total_tokens: 1554
    })

    const makeCallbacks = () => {
      const dispatch = vi.fn()
      const saveUpdatesToDB = vi.fn()
      const getState = vi.fn(() => ({
        messages: {
          currentTopicId: 'topic-1',
          entities: {
            'assistant-1': {
              id: 'assistant-1',
              role: 'assistant',
              topicId: 'topic-1',
              assistantId: 'assistant-a',
              status: AssistantMessageStatus.PROCESSING,
              blocks: []
            }
          }
        },
        messageBlocks: { entities: {} }
      }))
      return {
        saveUpdatesToDB,
        callbacks: createBaseCallbacks({
          blockManager: {
            activeBlockInfo: null,
            lastBlockType: null,
            smartBlockUpdate: vi.fn()
          },
          dispatch,
          getState,
          topicId: 'topic-1',
          assistantMsgId: 'assistant-1',
          saveUpdatesToDB,
          assistant: { id: 'assistant-a', model: { provider: 'openai', id: 'gpt-5' } } as any
        })
      }
    }

    // 1. total_tokens + prompt_tokens -> derive completion_tokens = total - prompt (and sync metrics.completion_tokens)
    const deriveCompletion = makeCallbacks()
    await deriveCompletion.callbacks.onComplete(AssistantMessageStatus.SUCCESS, {
      usage: { prompt_tokens: 80, total_tokens: 120 },
      metrics: { completion_tokens: 0, time_completion_millsec: 100 }
    } as any)
    expect(estimateMessagesUsage).not.toHaveBeenCalled()
    expect(deriveCompletion.saveUpdatesToDB).toHaveBeenCalledWith(
      'assistant-1',
      'topic-1',
      expect.objectContaining({
        usage: { prompt_tokens: 80, completion_tokens: 40, total_tokens: 120 },
        metrics: { completion_tokens: 40, time_completion_millsec: 100 }
      }),
      []
    )

    // 2. total_tokens + completion_tokens -> derive prompt_tokens = total - completion
    const derivePrompt = makeCallbacks()
    await derivePrompt.callbacks.onComplete(AssistantMessageStatus.SUCCESS, {
      usage: { completion_tokens: 35, total_tokens: 120 }
    } as any)
    expect(estimateMessagesUsage).not.toHaveBeenCalled()
    expect(derivePrompt.saveUpdatesToDB).toHaveBeenCalledWith(
      'assistant-1',
      'topic-1',
      expect.objectContaining({
        usage: { prompt_tokens: 85, completion_tokens: 35, total_tokens: 120 }
      }),
      []
    )

    // 3. Explicit 0 component + total_tokens -> preserves 0 and derives exact counterpart without estimation
    const deriveZeroPrompt = makeCallbacks()
    await deriveZeroPrompt.callbacks.onComplete(AssistantMessageStatus.SUCCESS, {
      usage: { prompt_tokens: 0, total_tokens: 18 }
    } as any)
    expect(estimateMessagesUsage).not.toHaveBeenCalled()
    expect(deriveZeroPrompt.saveUpdatesToDB).toHaveBeenCalledWith(
      'assistant-1',
      'topic-1',
      expect.objectContaining({
        usage: { prompt_tokens: 0, completion_tokens: 18, total_tokens: 18 }
      }),
      []
    )

    // 4. Known component exceeding total_tokens clamps derived value at 0
    const clamped = makeCallbacks()
    await clamped.callbacks.onComplete(AssistantMessageStatus.SUCCESS, {
      usage: { prompt_tokens: 50, total_tokens: 30 }
    } as any)
    expect(estimateMessagesUsage).not.toHaveBeenCalled()
    expect(clamped.saveUpdatesToDB).toHaveBeenCalledWith(
      'assistant-1',
      'topic-1',
      expect.objectContaining({
        usage: { prompt_tokens: 50, completion_tokens: 0, total_tokens: 30 }
      }),
      []
    )

    // 5. Insufficient reported fields (only prompt_tokens) still falls back to estimation
    const onlyPrompt = makeCallbacks()
    await onlyPrompt.callbacks.onComplete(AssistantMessageStatus.SUCCESS, {
      usage: { prompt_tokens: 25 }
    } as any)
    expect(estimateMessagesUsage).toHaveBeenCalledTimes(1)
    expect(onlyPrompt.saveUpdatesToDB).toHaveBeenCalledWith(
      'assistant-1',
      'topic-1',
      expect.objectContaining({
        usage: { prompt_tokens: 25, completion_tokens: 555, total_tokens: 580 }
      }),
      []
    )

    // 6. Negative sentinel values are treated as unreported instead of inflating derived components
    const negativePrompt = makeCallbacks()
    await negativePrompt.callbacks.onComplete(AssistantMessageStatus.SUCCESS, {
      usage: { prompt_tokens: -1, total_tokens: 100 }
    } as any)
    expect(estimateMessagesUsage).toHaveBeenCalledTimes(2)
    expect(negativePrompt.saveUpdatesToDB).toHaveBeenCalledWith(
      'assistant-1',
      'topic-1',
      expect.objectContaining({
        usage: { prompt_tokens: 999, completion_tokens: 555, total_tokens: 100 }
      }),
      []
    )
  })

  it('aborts onComplete without overwriting Redux or DB when stream becomes stale during async usage estimation', async () => {
    const { estimateMessagesUsage } = await import('@renderer/services/TokenService')
    let releaseEstimate!: () => void
    vi.mocked(estimateMessagesUsage).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseEstimate = () => resolve({ prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 })
        })
    )

    let active = true
    const dispatch = vi.fn()
    const saveUpdatesToDB = vi.fn()
    const getState = vi.fn(() => ({
      messages: {
        currentTopicId: 'topic-1',
        entities: {
          'assistant-1': {
            id: 'assistant-1',
            role: 'assistant',
            topicId: 'topic-1',
            assistantId: 'assistant-a',
            status: AssistantMessageStatus.PROCESSING,
            blocks: []
          }
        }
      },
      messageBlocks: { entities: {} }
    }))

    const callbacks = createBaseCallbacks({
      blockManager: {
        activeBlockInfo: null,
        lastBlockType: null,
        smartBlockUpdate: vi.fn()
      } as any,
      dispatch,
      getState,
      topicId: 'topic-1',
      assistantMsgId: 'assistant-1',
      saveUpdatesToDB,
      assistant: { id: 'assistant-a', model: { provider: 'openai', id: 'gpt-5' } } as any,
      isStreamActive: () => active
    })

    const pendingComplete = callbacks.onComplete(AssistantMessageStatus.SUCCESS, { usage: undefined } as any)
    // Simulate abort + regeneration before estimateMessagesUsage resolves
    active = false
    releaseEstimate()
    await pendingComplete

    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'messages/updateMessage' }))
    expect(saveUpdatesToDB).not.toHaveBeenCalled()
  })
})
