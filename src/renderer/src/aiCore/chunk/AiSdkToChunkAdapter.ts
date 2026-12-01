/**
 * AI SDK 到 Cherry Studio Chunk 适配器
 * 用于将 AI SDK 的 fullStream 转换为 Cherry Studio 的 chunk 格式
 */

import { loggerService } from '@logger'
import type { Chunk, ProviderMetadata } from '@renderer/types/chunk'
import { ChunkType } from '@renderer/types/chunk'
import { ProviderSpecificError } from '@renderer/types/provider-specific-error'
import { formatErrorMessage, isAbortError } from '@renderer/utils/error'
import { AISDKError, type TextStreamPart, type ToolSet } from 'ai'

import { ToolCallChunkHandler } from './handleToolCallChunk'

const logger = loggerService.withContext('AiSdkToChunkAdapter')

export class AiSdkToChunkAdapter {
  toolCallHandler: ToolCallChunkHandler
  private accumulate: boolean | undefined
  private pendingCallbackTail: Promise<void> | null = null
  private callbackError: unknown = null
  private responseStartTimestamp: number | null = null
  private firstTokenTimestamp: number | null = null
  private hasTextContent = false
  private emittedTerminalEvent = false

  constructor(
    private onChunk: (chunk: Chunk) => void | Promise<void>,
    accumulate?: boolean
  ) {
    this.toolCallHandler = new ToolCallChunkHandler((chunk) => this.emitChunk(chunk))
    this.accumulate = accumulate
  }

  private emitChunk(chunk: Chunk) {
    const result = this.onChunk(chunk)
    if (result && typeof result.then === 'function') {
      const safeResult = Promise.resolve(result).catch((err) => {
        if (this.callbackError === null) {
          this.callbackError = err
        }
      })
      const next: Promise<void> = (
        this.pendingCallbackTail ? Promise.all([this.pendingCallbackTail, safeResult]) : safeResult
      ).then(() => {
        if (this.pendingCallbackTail === next) {
          this.pendingCallbackTail = null
        }
      })
      this.pendingCallbackTail = next
    }
  }

  private async flushChunkCallbacks() {
    while (this.pendingCallbackTail) {
      const tail = this.pendingCallbackTail
      this.pendingCallbackTail = null
      await tail
    }
    if (this.callbackError !== null) {
      const err = this.callbackError
      this.callbackError = null
      throw err
    }
  }

  private markFirstTokenIfNeeded() {
    if (this.firstTokenTimestamp === null && this.responseStartTimestamp !== null) {
      this.firstTokenTimestamp = Date.now()
    }
  }

  private resetTimingState() {
    this.responseStartTimestamp = null
    this.firstTokenTimestamp = null
  }

  /**
   * 处理 AI SDK 流结果
   * @param aiSdkResult AI SDK 的流结果对象
   * @returns 最终的文本内容
   */
  async processStream(aiSdkResult: any): Promise<string> {
    // The stream is the single source of truth for abort handling.
    // Both AI SDK (resilient stream) and the agent pipeline (withAbortStreamPart)
    // guarantee: abort → enqueue { type: 'abort' } → close gracefully.
    // convertAndEmitChunk processes the abort part and emits ChunkType.ERROR → onError.
    if (aiSdkResult.fullStream) {
      await this.readFullStream(aiSdkResult.fullStream)
    }

    try {
      return await aiSdkResult.text
    } catch (error: any) {
      // The text promise rejects when no steps completed (e.g. abort during thinking).
      // The abort was already handled via the 'abort' stream part above.
      if (isAbortError(error)) {
        return ''
      }
      throw error
    }
  }

  /**
   * 读取 fullStream 并转换为 Cherry Studio chunks
   * @param fullStream AI SDK 的 fullStream (ReadableStream)
   */
  private async readFullStream(fullStream: ReadableStream<TextStreamPart<ToolSet>>) {
    const reader = fullStream.getReader()
    const final = {
      text: '',
      responseText: '',
      reasoningContent: '',
      responseReasoningContent: '',
      reasoningId: '',
      providerMetadata: undefined as ProviderMetadata | undefined
    }
    this.resetTimingState()
    this.responseStartTimestamp = Date.now()
    // Reset state at the start of stream
    this.hasTextContent = false
    this.emittedTerminalEvent = false

    try {
      while (true) {
        const { done, value } = await reader.read()

        if (done) {
          // Some OpenAI-compatible gateways close the SSE stream after the
          // final text event without emitting the AI SDK `finish` part. The
          // content is still complete, so close the application stream here
          // instead of turning a successful response into a synthetic
          // "Stream ended without a terminal event" error.
          if (!this.emittedTerminalEvent && (this.hasTextContent || final.reasoningContent || final.responseText)) {
            this.emitThinkingCompleteIfNeeded(final)
            this.emittedTerminalEvent = true
            const response = {
              text: final.responseText || final.text || '',
              reasoning_content: final.responseReasoningContent || final.reasoningContent || ''
            }
            this.emitChunk({ type: ChunkType.BLOCK_COMPLETE, response })
            // Keep chat EOF recovery, but let strict consumers distinguish it
            // from a provider-confirmed finish (an EOF can also be truncation).
            this.emitChunk({ type: ChunkType.LLM_RESPONSE_COMPLETE, response, finishReason: 'unknown' })
          }
          break
        }

        // 转换并发送 chunk
        this.convertAndEmitChunk(value, final)
      }
    } finally {
      reader.releaseLock()
      await this.flushChunkCallbacks()
      this.resetTimingState()
    }
  }

  /**
   * 如果有累积的思考内容，发送 THINKING_COMPLETE chunk 并清空
   * @param final 包含 reasoningContent 的状态对象
   * @returns 是否发送了 THINKING_COMPLETE chunk
   */
  private emitThinkingCompleteIfNeeded(final: { reasoningContent: string; [key: string]: any }) {
    if (final.reasoningContent) {
      this.emitChunk({
        type: ChunkType.THINKING_COMPLETE,
        text: final.reasoningContent
      })
      final.reasoningContent = ''
    }
  }

  /**
   * 转换 AI SDK chunk 为 Cherry Studio chunk 并调用回调
   * @param chunk AI SDK 的 chunk 数据
   */
  private convertAndEmitChunk(
    chunk: TextStreamPart<any>,
    final: {
      text: string
      responseText: string
      reasoningContent: string
      responseReasoningContent: string
      reasoningId: string
      providerMetadata: ProviderMetadata | undefined
    }
  ) {
    logger.silly(`AI SDK chunk type: ${chunk.type}`, chunk)
    switch (chunk.type) {
      // === 文本相关事件 ===
      case 'text-start':
        // 如果有未完成的思考内容，先生成 THINKING_COMPLETE
        // 这处理了某些提供商不发送 reasoning-end 事件的情况
        this.emitThinkingCompleteIfNeeded(final)
        final.providerMetadata = chunk.providerMetadata
        this.emitChunk({
          type: ChunkType.TEXT_START,
          providerMetadata: final.providerMetadata
        })
        break
      case 'text-delta': {
        this.hasTextContent = true
        const processedText = chunk.text || ''
        const finalText = processedText

        final.responseText += finalText

        // Keep the complete block for text-end even when emitted deltas are incremental.
        final.text += finalText

        // Extract thoughtSignature from providerMetadata.google and preserve it
        const newSignature = chunk.providerMetadata?.google?.thoughtSignature as string | undefined
        if (newSignature) {
          final.providerMetadata = {
            ...final.providerMetadata,
            google: {
              ...final.providerMetadata?.google,
              thoughtSignature: newSignature
            }
          }
        }

        // Only emit chunk if there's text to send
        if (finalText) {
          this.markFirstTokenIfNeeded()
          this.emitChunk({
            type: ChunkType.TEXT_DELTA,
            text: this.accumulate ? final.text : finalText,
            textMode: this.accumulate ? 'cumulative' : 'delta',
            providerMetadata: final.providerMetadata
          })
        }
        break
      }
      case 'text-end':
        final.providerMetadata = { ...final.providerMetadata, ...chunk.providerMetadata }
        if (chunk.providerMetadata?.text?.value) {
          final.responseText = chunk.providerMetadata.text.value as string
        }
        this.emitChunk({
          type: ChunkType.TEXT_COMPLETE,
          text: (chunk.providerMetadata?.text?.value as string) ?? final.text ?? '',
          textMode: 'snapshot',
          providerMetadata: final.providerMetadata
        })
        final.text = ''
        // Clear providerMetadata for next text block
        final.providerMetadata = undefined
        break
      case 'reasoning-start':
        // if (final.reasoningId !== chunk.id) {
        final.reasoningId = chunk.id
        this.emitChunk({
          type: ChunkType.THINKING_START
        })
        // }
        break
      case 'reasoning-delta':
        final.reasoningContent += chunk.text || ''
        final.responseReasoningContent += chunk.text || ''
        if (chunk.text) {
          this.markFirstTokenIfNeeded()
        }
        this.emitChunk({
          type: ChunkType.THINKING_DELTA,
          text: final.reasoningContent || ''
        })
        break
      case 'reasoning-end':
        this.emitThinkingCompleteIfNeeded(final)
        break

      // === 工具调用相关事件（原始 AI SDK 事件，如果没有被中间件处理） ===

      case 'tool-input-start':
        this.toolCallHandler.handleToolInputStart(chunk)
        break
      case 'tool-input-delta':
        this.toolCallHandler.handleToolInputDelta(chunk)
        break
      case 'tool-input-end':
        this.toolCallHandler.handleToolInputEnd(chunk)
        break

      case 'tool-call':
        this.toolCallHandler.handleToolCall(chunk)
        break

      case 'tool-error':
        this.toolCallHandler.handleToolError(chunk)
        break

      case 'tool-result':
        this.toolCallHandler.handleToolResult(chunk)
        break

      case 'finish-step': {
        const { finishReason } = chunk
        if (finishReason === 'tool-calls') {
          this.emitChunk({ type: ChunkType.LLM_RESPONSE_CREATED })
        }

        // final.reasoningId = ''
        break
      }

      case 'finish': {
        this.emittedTerminalEvent = true
        const totalUsage = chunk.totalUsage
        const inputTokens =
          typeof totalUsage?.inputTokens === 'number' && Number.isFinite(totalUsage.inputTokens)
            ? totalUsage.inputTokens
            : undefined
        const outputTokens =
          typeof totalUsage?.outputTokens === 'number' && Number.isFinite(totalUsage.outputTokens)
            ? totalUsage.outputTokens
            : undefined
        const totalTokens =
          typeof totalUsage?.totalTokens === 'number' && Number.isFinite(totalUsage.totalTokens)
            ? totalUsage.totalTokens
            : undefined
        const usage =
          inputTokens !== undefined || outputTokens !== undefined || totalTokens !== undefined
            ? {
                ...(outputTokens !== undefined ? { completion_tokens: outputTokens } : {}),
                ...(inputTokens !== undefined ? { prompt_tokens: inputTokens } : {}),
                ...(totalTokens !== undefined
                  ? { total_tokens: totalTokens }
                  : inputTokens !== undefined && outputTokens !== undefined
                    ? { total_tokens: inputTokens + outputTokens }
                    : {})
              }
            : undefined
        const metrics = this.buildMetrics(chunk.totalUsage)
        const baseResponse = {
          text: final.responseText || final.text || '',
          reasoning_content: final.responseReasoningContent || final.reasoningContent || ''
        }

        this.emitChunk({
          type: ChunkType.BLOCK_COMPLETE,
          response: {
            ...baseResponse,
            usage: usage ? ({ ...usage } as any) : undefined,
            metrics: metrics ? { ...metrics } : undefined
          }
        })
        this.emitChunk({
          type: ChunkType.LLM_RESPONSE_COMPLETE,
          finishReason: chunk.finishReason,
          response: {
            ...baseResponse,
            usage: usage ? ({ ...usage } as any) : undefined,
            metrics: metrics ? { ...metrics } : undefined
          }
        })
        this.resetTimingState()
        break
      }

      // === 文件相关事件 ===
      case 'file':
        // 文件相关事件，可能是图片生成
        this.emitChunk({
          type: ChunkType.IMAGE_COMPLETE,
          image: {
            type: 'base64',
            images: [`data:${chunk.file.mediaType};base64,${chunk.file.base64}`]
          }
        })
        break
      case 'abort':
        this.emittedTerminalEvent = true
        this.emitChunk({
          type: ChunkType.ERROR,
          error: new DOMException('Request was aborted', 'AbortError')
        })
        break
      case 'error':
        this.emittedTerminalEvent = true
        this.emitChunk({
          type: ChunkType.ERROR,
          error: AISDKError.isInstance(chunk.error)
            ? chunk.error
            : new ProviderSpecificError({
                message: formatErrorMessage(chunk.error),
                provider: 'unknown',
                cause: chunk.error
              })
        })
        break

      default:
    }
  }

  private buildMetrics(totalUsage?: {
    inputTokens?: number | null
    outputTokens?: number | null
    totalTokens?: number | null
  }) {
    if (!totalUsage) {
      return undefined
    }

    const completionTokens = totalUsage.outputTokens ?? 0
    const now = Date.now()
    const start = this.responseStartTimestamp ?? now
    const firstToken = this.firstTokenTimestamp
    const timeFirstToken = Math.max(firstToken != null ? firstToken - start : 0, 0)
    const baseForCompletion = firstToken ?? start
    let timeCompletion = Math.max(now - baseForCompletion, 0)

    if (timeCompletion === 0 && completionTokens > 0) {
      timeCompletion = 1
    }

    return {
      completion_tokens: completionTokens,
      time_first_token_millsec: timeFirstToken,
      time_completion_millsec: timeCompletion
    }
  }
}

export default AiSdkToChunkAdapter
