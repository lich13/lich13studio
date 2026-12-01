import { createStreamProcessor } from '@renderer/services/StreamProcessingService'
import {
  abortAskStreams,
  abortMessageStream,
  abortTopicStream,
  beginStream,
  clearStreamRegistry,
  createStreamTerminalGuard,
  finishStream,
  getActiveStream,
  getActiveStreamByMessageId,
  getActiveStreams,
  hasActiveStream,
  isStreamAcceptingChunks,
  markStreamContent,
  setStreamAbort,
  setStreamPhase
} from '@renderer/services/StreamRegistry'
import { ChunkType } from '@renderer/types/chunk'
import { AssistantMessageStatus } from '@renderer/types/newMessage'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({
      warn: vi.fn(),
      debug: vi.fn(),
      error: vi.fn()
    })
  }
}))

describe('StreamRegistry', () => {
  beforeEach(() => clearStreamRegistry())

  it('allows multiple concurrent streams per topic while refusing duplicate streams for the same assistant message', () => {
    const first = beginStream('topic-1', 'assistant-1', 'ask-1')
    const second = beginStream('topic-1', 'assistant-2', 'ask-1')
    expect(first).toBeDefined()
    expect(second).toBeDefined()
    expect(beginStream('topic-1', 'assistant-1', 'ask-1')).toBeUndefined()
    expect(getActiveStreams('topic-1')).toHaveLength(2)
    expect(hasActiveStream('topic-1')).toBe(true)

    if (!first || !second) return
    markStreamContent(first)
    expect(getActiveStreamByMessageId('assistant-1')?.hasContent).toBe(true)
    expect(getActiveStreamByMessageId('assistant-2')?.hasContent).toBe(false)

    finishStream(first, 'completed')
    expect(getActiveStreamByMessageId('assistant-1')).toBeUndefined()
    expect(hasActiveStream('topic-1')).toBe(true)
    expect(getActiveStream('topic-1')?.assistantMsgId).toBe('assistant-2')

    finishStream(second, 'completed')
    expect(getActiveStream('topic-1')).toBeUndefined()
    expect(hasActiveStream('topic-1')).toBe(false)
  })

  it('aborts by message, ask group, or topic with precise granularity', () => {
    const abortA1 = vi.fn()
    const abortA2 = vi.fn()
    const abortB1 = vi.fn()

    const a1 = beginStream('topic-gran', 'ast-a1', 'ask-a')!
    const a2 = beginStream('topic-gran', 'ast-a2', 'ask-a')!
    const b1 = beginStream('topic-gran', 'ast-b1', 'ask-b')!
    setStreamAbort(a1, abortA1)
    setStreamAbort(a2, abortA2)
    setStreamAbort(b1, abortB1)

    // Single message cancel does NOT cancel sibling sharing askId
    expect(abortMessageStream('ast-a1')).toBe(true)
    expect(abortA1).toHaveBeenCalledOnce()
    expect(abortA2).not.toHaveBeenCalled()
    expect(abortB1).not.toHaveBeenCalled()
    expect(getActiveStreams('topic-gran').map((s) => s.assistantMsgId)).toEqual(['ast-a2', 'ast-b1'])

    // Ask-group cancel aborts remaining ask-a streams without touching ask-b
    expect(abortAskStreams('topic-gran', 'ask-a')).toBe(1)
    expect(abortA2).toHaveBeenCalledOnce()
    expect(abortB1).not.toHaveBeenCalled()
    expect(getActiveStreams('topic-gran').map((s) => s.assistantMsgId)).toEqual(['ast-b1'])

    // Topic cancel aborts everything remaining in topic
    abortTopicStream('topic-gran')
    expect(abortB1).toHaveBeenCalledOnce()
    expect(hasActiveStream('topic-gran')).toBe(false)
  })

  it('aborts and removes the active stream when a topic queue is cleared', () => {
    const abort = vi.fn()
    const entry = beginStream('topic-2', 'assistant-2')!
    expect(isStreamAcceptingChunks(entry)).toBe(true)
    setStreamPhase(entry, 'connecting')
    expect(isStreamAcceptingChunks(entry)).toBe(true)
    setStreamAbort(entry, abort)
    abortTopicStream('topic-2')
    expect(abort).toHaveBeenCalledOnce()
    expect(entry.phase).toBe('aborted')
    expect(getActiveStream('topic-2')).toBeUndefined()
    expect(isStreamAcceptingChunks(entry)).toBe(false)
    expect(beginStream('topic-2', 'assistant-3')).toBeDefined()
  })

  it('deduplicates terminal callbacks', () => {
    const guard = createStreamTerminalGuard()
    expect(guard.acceptError()).toBe(true)
    expect(guard.acceptComplete()).toBe(false)
    expect(guard.acceptError()).toBe(false)
    expect(guard.isTerminal()).toBe(true)
  })

  it('delivers LLM_RESPONSE_COMPLETE immediately after BLOCK_COMPLETE while dropping late deltas and duplicate terminals', async () => {
    const events: string[] = []
    const processor = createStreamProcessor({
      onTextChunk: (text) => {
        events.push(`text:${text}`)
      },
      onComplete: (status) => {
        events.push(`complete:${status}`)
      },
      onLLMResponseComplete: () => {
        events.push('llm_complete')
      },
      onError: () => {
        events.push('error')
      }
    })

    await processor({ type: ChunkType.TEXT_DELTA, text: 'hello' } as any)
    await processor({ type: ChunkType.BLOCK_COMPLETE, response: { text: 'hello' } } as any)
    await processor({ type: ChunkType.LLM_RESPONSE_COMPLETE, response: { text: 'hello' } } as any)
    await processor({ type: ChunkType.LLM_RESPONSE_COMPLETE, response: { text: 'hello' } } as any)
    await processor({ type: ChunkType.TEXT_DELTA, text: 'late' } as any)
    await processor({ type: ChunkType.ERROR, error: new Error('late error') } as any)

    expect(events).toEqual(['text:hello', `complete:${AssistantMessageStatus.SUCCESS}`, 'llm_complete'])
  })

  it('marks stream processor errored and drops subsequent chunks when a callback throws', async () => {
    const events: string[] = []
    const processor = createStreamProcessor({
      onTextChunk: (text) => {
        events.push(`text:${text}`)
        if (text === 'boom') {
          throw new Error('callback exploded')
        }
      },
      onError: () => {
        events.push('error')
      },
      onComplete: () => {
        events.push('complete')
      }
    })

    await processor({ type: ChunkType.TEXT_DELTA, text: 'boom' } as any)
    await processor({ type: ChunkType.TEXT_DELTA, text: 'after-boom' } as any)
    await processor({ type: ChunkType.BLOCK_COMPLETE, response: { text: 'after-boom' } } as any)

    expect(events).toEqual(['text:boom', 'error'])
  })
})
