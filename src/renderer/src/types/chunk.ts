import type { ExternalToolResult, HistoricalToolResponse, NormalToolResponse } from '.'
import type { Response, ResponseError } from './newMessage'

/**
 * Provider metadata type for passing provider-specific data through chunks
 * Currently used for passing thoughtSignature from Gemini through the chunk pipeline
 */
export interface ProviderMetadata {
  google?: {
    thoughtSignature?: string
    [key: string]: unknown
  }
  [provider: string]: unknown
}

// Define Enum for Chunk Types
// 目前用到的，并没有列出完整的生命周期
export enum ChunkType {
  EXTERNEL_TOOL_IN_PROGRESS = 'externel_tool_in_progress',
  TOOL_PENDING = 'tool_pending',
  TOOL_IN_PROGRESS = 'tool_in_progress',
  TOOL_COMPLETE = 'tool_complete',
  TOOL_STREAMING = 'tool_streaming', // Streaming tool arguments
  EXTERNEL_TOOL_COMPLETE = 'externel_tool_complete',
  LLM_RESPONSE_CREATED = 'llm_response_created',
  TEXT_START = 'text.start',
  TEXT_DELTA = 'text.delta',
  TEXT_COMPLETE = 'text.complete',
  IMAGE_CREATED = 'image.created',
  IMAGE_DELTA = 'image.delta',
  IMAGE_COMPLETE = 'image.complete',
  THINKING_START = 'thinking.start',
  THINKING_DELTA = 'thinking.delta',
  THINKING_COMPLETE = 'thinking.complete',
  LLM_RESPONSE_COMPLETE = 'llm_response_complete',
  BLOCK_COMPLETE = 'block_complete',
  ERROR = 'error'
}

export interface LLMResponseCreatedChunk {
  /**
   * The response
   */
  response?: Response

  /**
   * The type of the chunk
   */
  type: ChunkType.LLM_RESPONSE_CREATED
}

export interface TextStartChunk {
  /**
   * The type of the chunk
   */
  type: ChunkType.TEXT_START

  /**
   * The ID of the chunk
   */
  chunk_id?: number

  /**
   * Provider metadata for passing provider-specific data (e.g., thoughtSignature for Gemini)
   */
  providerMetadata?: ProviderMetadata
}
export interface TextDeltaChunk {
  /**
   * The text content of the chunk
   */
  text: string

  /**
   * The ID of the chunk
   */
  chunk_id?: number

  /**
   * The type of the chunk
   */
  type: ChunkType.TEXT_DELTA

  /** Internal stream contract; never sent to a provider. */
  textMode?: 'delta' | 'cumulative'

  /**
   * Provider metadata for passing provider-specific data (e.g., thoughtSignature for Gemini)
   */
  providerMetadata?: ProviderMetadata
}

export interface TextCompleteChunk {
  /**
   * The text content of the chunk
   */
  text: string

  /**
   * The ID of the chunk
   */
  chunk_id?: number

  /**
   * The type of the chunk
   */
  type: ChunkType.TEXT_COMPLETE

  /** Internal stream contract; complete chunks are snapshots. */
  textMode?: 'snapshot'

  /**
   * Provider metadata for passing provider-specific data (e.g., thoughtSignature for Gemini)
   */
  providerMetadata?: ProviderMetadata
}

export interface ImageCreatedChunk {
  /**
   * The type of the chunk
   */
  type: ChunkType.IMAGE_CREATED
}

export interface ImageDeltaChunk {
  /**
   * A chunk of Base64 encoded image data
   */
  image: { type: 'base64'; images: string[] }

  /**
   * The type of the chunk
   */
  type: ChunkType.IMAGE_DELTA
}

export interface ImageCompleteChunk {
  /**
   * The type of the chunk
   */
  type: ChunkType.IMAGE_COMPLETE

  /**
   * The image content of the chunk
   */
  image?: { type: 'url' | 'base64'; images: string[] }
}

export interface ThinkingStartChunk {
  /**
   * The type of the chunk
   */
  type: ChunkType.THINKING_START
}

export interface ThinkingDeltaChunk {
  /**
   * The text content of the chunk
   */
  text: string

  /**
   * The thinking time of the chunk
   */
  thinking_millsec?: number

  /**
   * The type of the chunk
   */
  type: ChunkType.THINKING_DELTA
}

export interface ThinkingCompleteChunk {
  /**
   * The text content of the chunk
   */
  text: string

  /**
   * The thinking time of the chunk
   */
  thinking_millsec?: number

  /**
   * The type of the chunk
   */
  type: ChunkType.THINKING_COMPLETE
}

export interface ExternalToolInProgressChunk {
  /**
   * The type of the chunk
   */
  type: ChunkType.EXTERNEL_TOOL_IN_PROGRESS
}

export interface ExternalToolCompleteChunk {
  /**
   * The external tool result of the chunk
   */
  external_tool: ExternalToolResult
  /**
   * The type of the chunk
   */
  type: ChunkType.EXTERNEL_TOOL_COMPLETE
}

export interface ToolPendingChunk {
  type: ChunkType.TOOL_PENDING
  responses: HistoricalToolResponse[] | NormalToolResponse[]
}

export interface ToolInProgressChunk {
  /**
   * The type of the chunk
   */
  type: ChunkType.TOOL_IN_PROGRESS
  /**
   * The tool responses of the chunk
   */
  responses: HistoricalToolResponse[] | NormalToolResponse[]
}

export interface ToolCompleteChunk {
  /**
   * The tool response of the chunk
   */
  responses: HistoricalToolResponse[] | NormalToolResponse[]

  /**
   * The type of the chunk
   */
  type: ChunkType.TOOL_COMPLETE
}

/**
 * Streaming tool arguments chunk - emitted during tool-input-delta events
 */
export interface ToolStreamingChunk {
  /**
   * The type of the chunk
   */
  type: ChunkType.TOOL_STREAMING
  /**
   * The tool responses with streaming arguments
   */
  responses: (HistoricalToolResponse | NormalToolResponse)[]
}

export interface LLMResponseCompleteChunk {
  finishReason?: string
  /**
   * The response
   */
  response?: Response

  /**
   * The type of the chunk
   */
  type: ChunkType.LLM_RESPONSE_COMPLETE
}
export interface ErrorChunk {
  error: ResponseError

  type: ChunkType.ERROR
}

export interface BlockCompleteChunk {
  /**
   * The full response
   */
  response?: Response

  /**
   * The type of the chunk
   */
  type: ChunkType.BLOCK_COMPLETE

  /**
   * The error
   */
  error?: ResponseError
}

export type Chunk =
  | ExternalToolInProgressChunk
  | ToolPendingChunk
  | ToolInProgressChunk
  | ToolCompleteChunk
  | ToolStreamingChunk
  | ExternalToolCompleteChunk
  | LLMResponseCreatedChunk
  | TextStartChunk
  | TextDeltaChunk
  | TextCompleteChunk
  | ImageCreatedChunk
  | ImageDeltaChunk
  | ImageCompleteChunk
  | ThinkingStartChunk
  | ThinkingDeltaChunk
  | ThinkingCompleteChunk
  | LLMResponseCompleteChunk
  | BlockCompleteChunk
  | ErrorChunk
