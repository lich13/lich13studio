import { loggerService } from '@logger'

export type StreamLifecycle = 'queued' | 'connecting' | 'streaming' | 'completed' | 'paused' | 'error' | 'aborted'

export type StreamTerminalReason = 'completed' | 'paused' | 'error' | 'aborted' | 'timeout'

export interface ActiveStreamEntry {
  topicId: string
  assistantMsgId: string
  askId?: string
  generation: number
  phase: StreamLifecycle
  hasContent: boolean
  startedAt: number
  abort?: () => void
}

const logger = loggerService.withContext('StreamRegistry')
const activeStreamsByMessage = new Map<string, ActiveStreamEntry>()
const topicStreamIndex = new Map<string, Set<string>>()
const latestGenerationByMessage = new Map<string, number>()
const MAX_TRACKED_GENERATIONS = 1024
let nextGeneration = 0

const recordLatestGeneration = (assistantMsgId: string, generation: number): void => {
  latestGenerationByMessage.delete(assistantMsgId)
  latestGenerationByMessage.set(assistantMsgId, generation)
  if (latestGenerationByMessage.size > MAX_TRACKED_GENERATIONS) {
    for (const msgId of latestGenerationByMessage.keys()) {
      if (!activeStreamsByMessage.has(msgId)) {
        latestGenerationByMessage.delete(msgId)
        if (latestGenerationByMessage.size <= MAX_TRACKED_GENERATIONS) break
      }
    }
  }
}

const detachStreamEntry = (entry: ActiveStreamEntry): void => {
  activeStreamsByMessage.delete(entry.assistantMsgId)
  const topicSet = topicStreamIndex.get(entry.topicId)
  if (topicSet) {
    topicSet.delete(entry.assistantMsgId)
    if (topicSet.size === 0) {
      topicStreamIndex.delete(entry.topicId)
    }
  }
}

export const beginStream = (topicId: string, assistantMsgId: string, askId?: string): ActiveStreamEntry | undefined => {
  const existing = activeStreamsByMessage.get(assistantMsgId)
  if (existing) {
    logger.warn('Refusing to start a duplicate stream for the same assistant message', {
      topicId,
      assistantMsgId,
      activeTopicId: existing.topicId
    })
    return undefined
  }

  const entry: ActiveStreamEntry = {
    topicId,
    assistantMsgId,
    askId,
    generation: ++nextGeneration,
    phase: 'queued',
    hasContent: false,
    startedAt: Date.now()
  }
  recordLatestGeneration(assistantMsgId, entry.generation)
  activeStreamsByMessage.set(assistantMsgId, entry)
  let topicSet = topicStreamIndex.get(topicId)
  if (!topicSet) {
    topicSet = new Set<string>()
    topicStreamIndex.set(topicId, topicSet)
  }
  topicSet.add(assistantMsgId)
  return entry
}

export const isCurrentStream = (entry: ActiveStreamEntry): boolean => {
  const current = activeStreamsByMessage.get(entry.assistantMsgId)
  return current?.generation === entry.generation
}

export const isLatestStreamForMessage = (entry: ActiveStreamEntry): boolean =>
  latestGenerationByMessage.get(entry.assistantMsgId) === entry.generation

export const invalidateMessageStreams = (assistantMsgId: string): void => {
  recordLatestGeneration(assistantMsgId, ++nextGeneration)
}

export const isStreamAcceptingChunks = (entry: ActiveStreamEntry): boolean => {
  if (!isCurrentStream(entry)) return false
  return entry.phase === 'queued' || entry.phase === 'connecting' || entry.phase === 'streaming'
}

export const setStreamPhase = (entry: ActiveStreamEntry, phase: StreamLifecycle): void => {
  if (isCurrentStream(entry)) {
    entry.phase = phase
  }
}

export const markStreamContent = (entry: ActiveStreamEntry): void => {
  if (isCurrentStream(entry)) {
    entry.hasContent = true
    entry.phase = 'streaming'
  }
}

export const setStreamAbort = (entry: ActiveStreamEntry, abort: () => void): void => {
  if (isCurrentStream(entry)) {
    entry.abort = abort
  }
}

export const finishStream = (entry: ActiveStreamEntry, reason: StreamTerminalReason): void => {
  if (!isCurrentStream(entry)) return
  entry.phase =
    reason === 'completed' ? 'completed' : reason === 'paused' ? 'paused' : reason === 'aborted' ? 'aborted' : 'error'
  detachStreamEntry(entry)
}

export const abortStream = (entry: ActiveStreamEntry): void => {
  if (!isCurrentStream(entry)) return
  entry.phase = 'aborted'
  detachStreamEntry(entry)
  entry.abort?.()
}

export const abortMessageStream = (assistantMsgId: string): boolean => {
  const entry = activeStreamsByMessage.get(assistantMsgId)
  if (!entry) return false
  abortStream(entry)
  return true
}

export const abortAskStreams = (topicId: string, askId: string): number => {
  const topicSet = topicStreamIndex.get(topicId)
  if (!topicSet) return 0
  const matchingEntries: ActiveStreamEntry[] = []
  for (const msgId of topicSet) {
    const entry = activeStreamsByMessage.get(msgId)
    if (entry && entry.askId === askId) {
      matchingEntries.push(entry)
    }
  }
  for (const entry of matchingEntries) {
    abortStream(entry)
  }
  return matchingEntries.length
}

export const abortTopicStream = (topicId: string): void => {
  const topicSet = topicStreamIndex.get(topicId)
  if (!topicSet) return
  const entries: ActiveStreamEntry[] = []
  for (const msgId of topicSet) {
    const entry = activeStreamsByMessage.get(msgId)
    if (entry) entries.push(entry)
  }
  for (const entry of entries) {
    abortStream(entry)
  }
}

export const getActiveStreamByMessageId = (assistantMsgId: string): ActiveStreamEntry | undefined =>
  activeStreamsByMessage.get(assistantMsgId)

export const getActiveStreams = (topicId: string): ActiveStreamEntry[] => {
  const topicSet = topicStreamIndex.get(topicId)
  if (!topicSet) return []
  const entries: ActiveStreamEntry[] = []
  for (const msgId of topicSet) {
    const entry = activeStreamsByMessage.get(msgId)
    if (entry) entries.push(entry)
  }
  return entries
}

export const getActiveStream = (topicId: string): ActiveStreamEntry | undefined => {
  const topicSet = topicStreamIndex.get(topicId)
  if (!topicSet) return undefined
  for (const msgId of topicSet) {
    const entry = activeStreamsByMessage.get(msgId)
    if (entry) return entry
  }
  return undefined
}

export const hasActiveStream = (topicId: string): boolean => (topicStreamIndex.get(topicId)?.size ?? 0) > 0

export const clearStreamRegistry = (): void => {
  const entries = Array.from(activeStreamsByMessage.values())
  activeStreamsByMessage.clear()
  topicStreamIndex.clear()
  latestGenerationByMessage.clear()
  for (const entry of entries) {
    entry.phase = 'aborted'
    entry.abort?.()
  }
}

export interface StreamTerminalGuard {
  isTerminal: () => boolean
  acceptComplete: () => boolean
  acceptError: () => boolean
}

export const createStreamTerminalGuard = (): StreamTerminalGuard => {
  let terminal = false
  return {
    isTerminal: () => terminal,
    acceptComplete: () => {
      if (terminal) return false
      terminal = true
      return true
    },
    acceptError: () => {
      if (terminal) return false
      terminal = true
      return true
    }
  }
}
