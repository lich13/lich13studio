import { dbService } from '@renderer/services/db'
import {
  applyFileCountDeltasInTx,
  collectBlockFileDecrements,
  purgeDetachedAttachments
} from '@renderer/services/db/DexieMessageDataSource'
import { BlockManager } from '@renderer/services/messageStreaming/BlockManager'
import messageBlocksReducer, { upsertManyBlocks, upsertOneBlock } from '@renderer/store/messageBlock'
import messagesReducer, { newMessagesActions } from '@renderer/store/newMessage'
import {
  buildPausedBlockChanges,
  cleanupMultipleBlocks,
  clearTopicMessagesThunk,
  collectTopicBlockIdsToEvict,
  deleteMessageGroupThunk,
  deleteSingleMessageThunk,
  evictInactiveTopicsFromRedux,
  loadTopicMessagesThunk,
  regenerateAssistantResponseThunk,
  resendMessageThunk,
  sendMessage,
  shouldMarkTopicFulfilled
} from '@renderer/store/thunk/messageThunk'
import { AssistantMessageStatus, MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import { describe, expect, it, vi } from 'vitest'

const apiServiceMocks = vi.hoisted(() => ({
  transformMessagesAndFetch: vi.fn<(...args: any[]) => Promise<void>>(async () => {})
}))

vi.mock('@renderer/services/ApiService', () => ({
  transformMessagesAndFetch: apiServiceMocks.transformMessagesAndFetch
}))

describe('message thunk topic fulfilled state & streaming block flush invariants', () => {
  it('does not show an unread marker when the active topic finishes', () => {
    expect(shouldMarkTopicFulfilled('topic-1', 'topic-1')).toBe(false)
  })

  it('shows an unread marker when a background topic finishes', () => {
    expect(shouldMarkTopicFulfilled('topic-2', 'topic-1')).toBe(true)
  })

  it('shows an unread marker when no active topic is known', () => {
    expect(shouldMarkTopicFulfilled('topic-2', null)).toBe(true)
  })

  it('flushes deferred rAF Redux updates before block completion or block-type transition so fields and DB writes are never lost', () => {
    let messageBlocksState = messageBlocksReducer(
      undefined,
      upsertOneBlock({
        id: 'blk-think',
        messageId: 'msg-1',
        type: MessageBlockType.THINKING,
        content: '',
        createdAt: '2026-01-01T00:00:00.000Z',
        status: MessageBlockStatus.STREAMING
      } as any)
    )
    messageBlocksState = messageBlocksReducer(
      messageBlocksState,
      upsertOneBlock({
        id: 'blk-text',
        messageId: 'msg-1',
        type: MessageBlockType.MAIN_TEXT,
        content: '',
        createdAt: '2026-01-01T00:00:01.000Z',
        status: MessageBlockStatus.STREAMING
      } as any)
    )

    const dispatch = vi.fn((action: any) => {
      if (typeof action?.type === 'string' && action.type.startsWith('messageBlocks/')) {
        messageBlocksState = messageBlocksReducer(messageBlocksState, action)
      }
      return action
    })
    const getState = () => ({ messageBlocks: messageBlocksState }) as any
    const savedSnapshots: Array<{ blockId: string | null; content: string; citations?: any }> = []
    const saveUpdatedBlockToDB = vi.fn(async (blockId: string | null, _m: string, _t: string, gs: () => any) => {
      const entity = blockId ? gs().messageBlocks.entities[blockId] : null
      savedSnapshots.push({
        blockId,
        content: entity?.content ?? '',
        citations: entity?.citationReferences
      })
    })

    // Simulate messageThunk's deferred rAF queue + synchronous flush inside cancelThrottledBlockUpdate
    const pendingRedux = new Map<string, Record<string, any>>()
    const throttledBlockUpdate = (id: string, changes: Record<string, any>) => {
      const prev = pendingRedux.get(id)
      pendingRedux.set(id, prev ? { ...prev, ...changes } : { ...changes })
    }
    const cancelThrottledBlockUpdate = (id: string) => {
      const pending = pendingRedux.get(id)
      if (pending) {
        pendingRedux.delete(id)
        dispatch({ type: 'messageBlocks/updateOneBlock', payload: { id, changes: pending } })
      }
    }

    const manager = new BlockManager({
      dispatch: dispatch as any,
      getState,
      saveUpdatedBlockToDB,
      saveUpdatesToDB: vi.fn(async () => {}),
      assistantMsgId: 'msg-1',
      topicId: 'topic-1',
      throttledBlockUpdate,
      cancelThrottledBlockUpdate
    })

    // 1. Stream thinking chunks (queued in pendingRedux, rAF has NOT fired yet)
    manager.smartBlockUpdate('blk-think', { content: 'step 1 reasoning' }, MessageBlockType.THINKING, false)
    expect(messageBlocksState.entities['blk-think']?.content).toBe('')

    // 2. Switch to MAIN_TEXT block without prior onThinkingComplete -> previous block must be flushed AND saved to DB!
    manager.smartBlockUpdate(
      'blk-text',
      { content: 'hello ', citationReferences: [{ citationBlockId: 'cit-1' }] } as any,
      MessageBlockType.MAIN_TEXT,
      false
    )
    expect(messageBlocksState.entities['blk-think']?.content).toBe('step 1 reasoning')
    expect(savedSnapshots[0]).toMatchObject({ blockId: 'blk-think', content: 'step 1 reasoning' })

    // 3. Stream another MAIN_TEXT chunk with citationReferences, then complete in the same frame before rAF
    manager.smartBlockUpdate(
      'blk-text',
      { content: 'hello world', citationReferences: [{ citationBlockId: 'cit-1' }] } as any,
      MessageBlockType.MAIN_TEXT,
      false
    )
    manager.smartBlockUpdate(
      'blk-text',
      { content: 'hello world!', status: MessageBlockStatus.SUCCESS },
      MessageBlockType.MAIN_TEXT,
      true
    )

    expect(messageBlocksState.entities['blk-text']).toMatchObject({
      content: 'hello world!',
      status: MessageBlockStatus.SUCCESS,
      citationReferences: [{ citationBlockId: 'cit-1' }]
    })
    expect(savedSnapshots.at(-1)).toMatchObject({
      blockId: 'blk-text',
      content: 'hello world!',
      citations: [{ citationBlockId: 'cit-1' }]
    })
  })

  it('isolates currentTopicId during background/preview loads unless activate: true is specified', async () => {
    const fetchSpy = vi.spyOn(dbService, 'fetchMessages').mockResolvedValue({
      messages: [
        {
          id: 'msg-preview',
          role: 'assistant',
          assistantId: 'ast-1',
          topicId: 'topic-preview',
          createdAt: '2026-01-01T00:00:00.000Z',
          status: AssistantMessageStatus.SUCCESS,
          blocks: ['blk-preview']
        } as any
      ],
      blocks: [
        {
          id: 'blk-preview',
          messageId: 'msg-preview',
          type: MessageBlockType.MAIN_TEXT,
          content: 'preview text',
          createdAt: '2026-01-01T00:00:00.000Z',
          status: MessageBlockStatus.SUCCESS
        } as any
      ]
    })

    let messagesState = messagesReducer(undefined, newMessagesActions.setCurrentTopicId('topic-active'))
    let messageBlocksState = messageBlocksReducer(undefined, { type: '@@INIT' })
    const getState = () => ({ messages: messagesState, messageBlocks: messageBlocksState }) as any
    const dispatch = vi.fn((action: any) => {
      if (typeof action === 'function') {
        return action(dispatch, getState)
      }
      if (typeof action?.type === 'string') {
        if (action.type.startsWith('newMessages/')) {
          messagesState = messagesReducer(messagesState, action)
        } else if (action.type.startsWith('messageBlocks/')) {
          messageBlocksState = messageBlocksReducer(messageBlocksState, action)
        }
      }
      return action
    })

    await loadTopicMessagesThunk('topic-preview', true)(dispatch as any, getState)
    expect(messagesState.currentTopicId).toBe('topic-active')
    expect(messagesState.messageIdsByTopic['topic-preview']).toEqual(['msg-preview'])

    await loadTopicMessagesThunk('topic-preview', false, { activate: true })(dispatch as any, getState)
    expect(messagesState.currentTopicId).toBe('topic-preview')

    fetchSpy.mockRestore()
  })

  it('evicts oldest inactive topics and their blocks while protecting current, preview, and streaming topics', () => {
    let messagesState = messagesReducer(undefined, newMessagesActions.setCurrentTopicId('topic-current'))
    messagesState = messagesReducer(messagesState, newMessagesActions.setPreviewTopicId('topic-preview'))
    let messageBlocksState = messageBlocksReducer(undefined, { type: '@@INIT' })

    const seedTopic = (topicId: string, status: AssistantMessageStatus = AssistantMessageStatus.SUCCESS) => {
      const msgId = `msg-${topicId}`
      const blkId = `blk-${topicId}`
      messageBlocksState = messageBlocksReducer(
        messageBlocksState,
        upsertManyBlocks([
          {
            id: blkId,
            messageId: msgId,
            type: MessageBlockType.MAIN_TEXT,
            content: topicId,
            createdAt: '2026-01-01T00:00:00.000Z',
            status: MessageBlockStatus.SUCCESS
          } as any
        ])
      )
      messagesState = messagesReducer(
        messagesState,
        newMessagesActions.messagesReceived({
          topicId,
          messages: [
            {
              id: msgId,
              role: 'assistant',
              assistantId: 'ast-1',
              topicId,
              createdAt: '2026-01-01T00:00:00.000Z',
              status,
              blocks: [blkId]
            } as any
          ]
        })
      )
    }

    seedTopic('topic-oldest-1')
    seedTopic('topic-streaming', AssistantMessageStatus.PROCESSING)
    seedTopic('topic-oldest-2')
    seedTopic('topic-current')
    seedTopic('topic-preview')
    seedTopic('topic-recent')

    const getState = () => ({ messages: messagesState, messageBlocks: messageBlocksState }) as any
    const dispatch = vi.fn((action: any) => {
      if (typeof action?.type === 'string') {
        if (action.type.startsWith('newMessages/')) {
          messagesState = messagesReducer(messagesState, action)
        } else if (action.type.startsWith('messageBlocks/')) {
          messageBlocksState = messageBlocksReducer(messageBlocksState, action)
        }
      }
      return action
    })

    const evicted = evictInactiveTopicsFromRedux(dispatch as any, getState, 4)
    expect(evicted).toEqual(['topic-oldest-1', 'topic-oldest-2'])
    expect(messagesState.messageIdsByTopic['topic-oldest-1']).toBeUndefined()
    expect(messageBlocksState.entities['blk-topic-oldest-1']).toBeUndefined()
    expect(messagesState.messageIdsByTopic['topic-streaming']).toEqual(['msg-topic-streaming'])
    expect(messagesState.messageIdsByTopic['topic-current']).toEqual(['msg-topic-current'])
    expect(messagesState.messageIdsByTopic['topic-preview']).toEqual(['msg-topic-preview'])
    expect(messagesState.messageIdsByTopic['topic-recent']).toEqual(['msg-topic-recent'])
  })

  it('aggregates duplicate file block decrements atomically before deleting detached files after tx commit', async () => {
    const blocks = [
      { id: 'b1', type: 'image', file: { id: 'f-dup' } },
      { id: 'b2', type: 'file', file: { id: 'f-dup' } },
      { id: 'b3', type: 'file', file: { id: 'f-keep' } }
    ] as any
    const deltas = collectBlockFileDecrements(blocks)
    expect(deltas.get('f-dup')).toEqual({ delta: -2, deleteIfZero: true })
    expect(deltas.get('f-keep')).toEqual({ delta: -1, deleteIfZero: true })

    const records = new Map<string, any>([
      ['f-dup', { id: 'f-dup', ext: '.png', count: 2 }],
      ['f-keep', { id: 'f-keep', ext: '.pdf', count: 3 }]
    ])
    const fakeFilesTable = {
      bulkGet: vi.fn(async (ids: string[]) => ids.map((id) => records.get(id))),
      update: vi.fn(async (id: string, changes: { count: number }) => {
        const rec = records.get(id)
        if (rec) rec.count = changes.count
        return 1
      }),
      bulkDelete: vi.fn(async (ids: string[]) => {
        ids.forEach((id) => records.delete(id))
      })
    } as any

    const detached = await applyFileCountDeltasInTx(fakeFilesTable, deltas)
    expect(detached).toEqual(['f-dup.png'])
    expect(records.has('f-dup')).toBe(false)
    expect(records.get('f-keep')?.count).toBe(2)

    const deleteFileMock = vi.fn(async () => true)
    const prevWindow = (globalThis as any).window
    ;(globalThis as any).window = { api: { file: { delete: deleteFileMock } } }
    try {
      await purgeDetachedAttachments(detached)
      expect(deleteFileMock).toHaveBeenCalledTimes(1)
      expect(deleteFileMock).toHaveBeenCalledWith('f-dup.png')
    } finally {
      ;(globalThis as any).window = prevWindow
    }
  })

  it('self-heals legacy under-counted db.files.count instead of deleting attachments still referenced by surviving blocks', async () => {
    // Legacy <= v0.1.42 state: 3 blocks reference f-legacy, but db.files.count is only 1
    const allBlocks = new Map<string, any>([
      ['b-del', { id: 'b-del', type: 'file', file: { id: 'f-legacy' } }],
      ['b-survive-1', { id: 'b-survive-1', type: 'file', file: { id: 'f-legacy' } }],
      ['b-survive-2', { id: 'b-survive-2', type: 'image', file: { id: 'f-legacy' } }],
      ['b-survive-video', { id: 'b-survive-video', type: 'video', file: { id: 'f-legacy' } }]
    ])
    const records = new Map<string, any>([['f-legacy', { id: 'f-legacy', ext: '.pdf', count: 1 }]])
    const fakeFilesTable = {
      bulkGet: vi.fn(async (ids: string[]) => ids.map((id) => records.get(id))),
      update: vi.fn(async (id: string, changes: { count: number }) => {
        const rec = records.get(id)
        if (rec) rec.count = changes.count
        return 1
      }),
      bulkDelete: vi.fn(async (ids: string[]) => {
        ids.forEach((id) => records.delete(id))
      })
    } as any
    const fakeMessageBlocksTable = {
      where: vi.fn((indexName: string) => {
        expect(indexName).toBe('file.id')
        return {
          anyOf: (targetFileIds: string[]) => ({
            toArray: async () => Array.from(allBlocks.values()).filter((blk) => targetFileIds.includes(blk.file?.id))
          })
        }
      })
    } as any

    // Step 1: Delete b-del -> nextCount hits 0, but 3 surviving blocks (including video) remain -> self-heal count to 3!
    const firstDeltas = collectBlockFileDecrements([allBlocks.get('b-del')])
    const detached1 = await applyFileCountDeltasInTx(fakeFilesTable, firstDeltas, {
      messageBlocksTable: fakeMessageBlocksTable,
      excludingBlockIds: ['b-del']
    })
    allBlocks.delete('b-del')

    expect(detached1).toEqual([])
    expect(fakeFilesTable.bulkDelete).not.toHaveBeenCalled()
    expect(records.get('f-legacy')?.count).toBe(3)

    // Step 2: Delete b-survive-1 and b-survive-2 while b-survive-video still exists -> self-heal to 1, still no deletion!
    records.get('f-legacy')!.count = 2
    const secondDeltas = collectBlockFileDecrements([allBlocks.get('b-survive-1'), allBlocks.get('b-survive-2')])
    const detachedMid = await applyFileCountDeltasInTx(fakeFilesTable, secondDeltas, {
      messageBlocksTable: fakeMessageBlocksTable,
      excludingBlockIds: ['b-survive-1', 'b-survive-2']
    })
    allBlocks.delete('b-survive-1')
    allBlocks.delete('b-survive-2')
    expect(detachedMid).toEqual([])
    expect(records.get('f-legacy')?.count).toBe(1)

    // Step 3: Once b-survive-video is also removed, decrementing to 0 deletes record & purges!
    allBlocks.clear()
    const detached2 = await applyFileCountDeltasInTx(
      fakeFilesTable,
      new Map([['f-legacy', { delta: -1, deleteIfZero: true }]]),
      {
        messageBlocksTable: fakeMessageBlocksTable
      }
    )

    expect(detached2).toEqual(['f-legacy.pdf'])
    expect(records.has('f-legacy')).toBe(false)
  })

  it('keeps cleanupMultipleBlocks pure to Redux without double-decrementing DB files, and evicts orphan blocks matching messageId', () => {
    const dispatched: any[] = []
    cleanupMultipleBlocks((action: any) => dispatched.push(action), ['b1', 'b2'])
    expect(dispatched).toEqual([{ type: 'messageBlocks/removeManyBlocks', payload: ['b1', 'b2'] }])

    const state = {
      messages: {
        entities: {
          'msg-1': { id: 'msg-1', blocks: ['blk-listed'] }
        }
      },
      messageBlocks: {
        entities: {
          'blk-listed': { id: 'blk-listed', messageId: 'msg-1' },
          'blk-orphan': { id: 'blk-orphan', messageId: 'msg-1' },
          'blk-other': { id: 'blk-other', messageId: 'msg-2' }
        }
      }
    } as any
    expect(collectTopicBlockIdsToEvict(state, ['msg-1']).sort()).toEqual(['blk-listed', 'blk-orphan'])
  })

  it('propagates user-message appendMessage errors in sendMessage before adding to Redux or starting assistant generation', async () => {
    const appendSpy = vi.spyOn(dbService, 'appendMessage').mockRejectedValueOnce(new Error('QuotaExceededError'))

    let messagesState = messagesReducer(undefined, { type: '@@INIT' })
    let messageBlocksState = messageBlocksReducer(undefined, { type: '@@INIT' })
    const getState = () => ({ messages: messagesState, messageBlocks: messageBlocksState }) as any
    const dispatch = vi.fn((action: any) => {
      if (typeof action === 'function') return action(dispatch, getState)
      if (typeof action?.type === 'string') {
        if (action.type.startsWith('newMessages/')) messagesState = messagesReducer(messagesState, action)
        if (action.type.startsWith('messageBlocks/'))
          messageBlocksState = messageBlocksReducer(messageBlocksState, action)
      }
      return action
    })

    const userMsg = {
      id: 'user-msg-fail',
      role: 'user',
      assistantId: 'ast-1',
      topicId: 'topic-send',
      createdAt: '2026-01-01T00:00:00.000Z',
      blocks: ['blk-user-1']
    } as any
    const userBlocks = [
      {
        id: 'blk-user-1',
        messageId: 'user-msg-fail',
        type: MessageBlockType.MAIN_TEXT,
        content: 'important draft',
        createdAt: '2026-01-01T00:00:00.000Z',
        status: MessageBlockStatus.SUCCESS
      } as any
    ]

    await expect(
      sendMessage(userMsg, userBlocks, { id: 'ast-1', topics: [] } as any, 'topic-send')(dispatch as any, getState)
    ).rejects.toThrow('QuotaExceededError')

    expect(appendSpy).toHaveBeenCalledTimes(1)
    expect(messagesState.entities['user-msg-fail']).toBeUndefined()
    expect(messageBlocksState.entities['blk-user-1']).toBeUndefined()
    appendSpy.mockRestore()
  })

  it('keeps blocks and messages in Redux when Dexie delete/clear fails, and removes both once Dexie succeeds', async () => {
    let messagesState = messagesReducer(
      undefined,
      newMessagesActions.messagesReceived({
        topicId: 'topic-del',
        messages: [
          {
            id: 'u1',
            askId: 'u1',
            role: 'user',
            assistantId: 'ast-1',
            topicId: 'topic-del',
            createdAt: '2026-01-01T00:00:00.000Z',
            blocks: ['b-u1']
          } as any,
          {
            id: 'a1',
            askId: 'u1',
            role: 'assistant',
            assistantId: 'ast-1',
            topicId: 'topic-del',
            createdAt: '2026-01-01T00:00:01.000Z',
            status: AssistantMessageStatus.SUCCESS,
            blocks: ['b-a1']
          } as any
        ]
      })
    )
    let messageBlocksState = messageBlocksReducer(
      undefined,
      upsertManyBlocks([
        {
          id: 'b-u1',
          messageId: 'u1',
          type: MessageBlockType.MAIN_TEXT,
          content: 'question',
          createdAt: '2026-01-01T00:00:00.000Z',
          status: MessageBlockStatus.SUCCESS
        } as any,
        {
          id: 'b-a1',
          messageId: 'a1',
          type: MessageBlockType.MAIN_TEXT,
          content: 'answer',
          createdAt: '2026-01-01T00:00:01.000Z',
          status: MessageBlockStatus.SUCCESS
        } as any
      ])
    )
    const getState = () => ({ messages: messagesState, messageBlocks: messageBlocksState }) as any
    const dispatch = vi.fn((action: any) => {
      if (typeof action === 'function') return action(dispatch, getState)
      if (typeof action?.type === 'string') {
        if (action.type.startsWith('newMessages/')) messagesState = messagesReducer(messagesState, action)
        if (action.type.startsWith('messageBlocks/'))
          messageBlocksState = messageBlocksReducer(messageBlocksState, action)
      }
      return action
    })

    const delSingleSpy = vi.spyOn(dbService, 'deleteMessage').mockRejectedValueOnce(new Error('DexieReadOnlyError'))
    const delGroupSpy = vi.spyOn(dbService, 'deleteMessages').mockRejectedValueOnce(new Error('DexieTxAborted'))
    const clearSpy = vi.spyOn(dbService, 'clearMessages').mockRejectedValueOnce(new Error('DexieClearFailed'))

    await deleteSingleMessageThunk('topic-del', 'a1')(dispatch as any, getState)
    expect(messageBlocksState.entities['b-a1']).toBeDefined()
    expect(messagesState.entities.a1).toBeDefined()

    await deleteMessageGroupThunk('topic-del', 'u1')(dispatch as any, getState)
    expect(messageBlocksState.entities['b-u1']).toBeDefined()
    expect(messageBlocksState.entities['b-a1']).toBeDefined()
    expect(messagesState.messageIdsByTopic['topic-del']).toEqual(['u1', 'a1'])

    await clearTopicMessagesThunk('topic-del')(dispatch as any, getState)
    expect(messageBlocksState.entities['b-u1']).toBeDefined()
    expect(messageBlocksState.entities['b-a1']).toBeDefined()
    expect(messagesState.messageIdsByTopic['topic-del']).toEqual(['u1', 'a1'])

    // Now succeed on deleteSingleMessageThunk (even if stream abort upserted an error block while Dexie awaited)
    delSingleSpy.mockImplementationOnce(async () => {
      dispatch(
        upsertOneBlock({
          id: 'b-a1-abort-err',
          messageId: 'a1',
          type: MessageBlockType.ERROR,
          content: 'aborted',
          createdAt: '2026-01-01T00:00:02.000Z',
          status: MessageBlockStatus.SUCCESS
        } as any)
      )
    })
    await deleteSingleMessageThunk('topic-del', 'a1')(dispatch as any, getState)
    expect(messageBlocksState.entities['b-a1']).toBeUndefined()
    expect(messageBlocksState.entities['b-a1-abort-err']).toBeUndefined()
    expect(messagesState.entities.a1).toBeUndefined()
    expect(messageBlocksState.entities['b-u1']).toBeDefined()

    clearSpy.mockResolvedValueOnce(undefined)
    await clearTopicMessagesThunk('topic-del')(dispatch as any, getState)
    expect(messageBlocksState.entities['b-u1']).toBeUndefined()
    expect(messagesState.messageIdsByTopic['topic-del']).toBeUndefined()

    delSingleSpy.mockRestore()
    delGroupSpy.mockRestore()
    clearSpy.mockRestore()
  })

  it('marks non-terminal ToolMessageBlock rawMcpToolResponse.status as cancelled when pausing or recovering stale streams', async () => {
    const invokingToolBlock = {
      id: 'blk-tool-invoking',
      messageId: 'msg-stale',
      type: MessageBlockType.TOOL,
      toolId: 'call-1',
      status: MessageBlockStatus.PENDING,
      createdAt: '2026-01-01T00:00:00.000Z',
      metadata: {
        rawMcpToolResponse: {
          id: 'call-1',
          toolUseId: 'call-1',
          tool: { id: 'search', name: 'search', type: 'builtin' },
          arguments: { q: 'test' },
          status: 'invoking'
        }
      }
    } as any
    const doneToolBlock = {
      ...invokingToolBlock,
      id: 'blk-tool-done',
      status: MessageBlockStatus.SUCCESS,
      metadata: {
        rawMcpToolResponse: {
          ...invokingToolBlock.metadata.rawMcpToolResponse,
          id: 'call-2',
          status: 'done'
        }
      }
    }

    expect(buildPausedBlockChanges(invokingToolBlock)).toEqual({
      status: MessageBlockStatus.PAUSED,
      metadata: {
        rawMcpToolResponse: expect.objectContaining({ status: 'cancelled' })
      }
    })
    // Also cancels tool blocks whose rawMcpToolResponse.status is still undefined
    expect(
      buildPausedBlockChanges({
        ...invokingToolBlock,
        status: MessageBlockStatus.SUCCESS,
        metadata: {
          rawMcpToolResponse: {
            ...invokingToolBlock.metadata.rawMcpToolResponse,
            status: undefined
          }
        }
      })
    ).toEqual({
      status: MessageBlockStatus.SUCCESS,
      metadata: {
        rawMcpToolResponse: expect.objectContaining({ status: 'cancelled' })
      }
    })
    expect(buildPausedBlockChanges(doneToolBlock)).toBeNull()

    const fetchSpy = vi.spyOn(dbService, 'fetchMessages').mockResolvedValueOnce({
      messages: [
        {
          id: 'msg-stale',
          role: 'assistant',
          assistantId: 'ast-1',
          topicId: 'topic-stale',
          createdAt: '2026-01-01T00:00:00.000Z',
          status: AssistantMessageStatus.PROCESSING,
          blocks: ['blk-tool-invoking', 'blk-tool-done']
        } as any
      ],
      blocks: [invokingToolBlock, doneToolBlock]
    })
    const updateBlocksSpy = vi.spyOn(dbService, 'updateBlocks').mockResolvedValueOnce(undefined)
    const updateMsgSpy = vi.spyOn(dbService, 'updateMessage').mockResolvedValueOnce(undefined)

    let messagesState = messagesReducer(undefined, { type: '@@INIT' })
    let messageBlocksState = messageBlocksReducer(undefined, { type: '@@INIT' })
    const getState = () => ({ messages: messagesState, messageBlocks: messageBlocksState }) as any
    const dispatch = vi.fn((action: any) => {
      if (typeof action === 'function') return action(dispatch, getState)
      if (typeof action?.type === 'string') {
        if (action.type.startsWith('newMessages/')) messagesState = messagesReducer(messagesState, action)
        if (action.type.startsWith('messageBlocks/'))
          messageBlocksState = messageBlocksReducer(messageBlocksState, action)
      }
      return action
    })

    await loadTopicMessagesThunk('topic-stale', true)(dispatch as any, getState)
    expect(messageBlocksState.entities['blk-tool-invoking']).toMatchObject({
      status: MessageBlockStatus.PAUSED,
      metadata: { rawMcpToolResponse: expect.objectContaining({ status: 'cancelled' }) }
    })
    expect(updateBlocksSpy).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'blk-tool-invoking',
        status: MessageBlockStatus.PAUSED,
        metadata: { rawMcpToolResponse: expect.objectContaining({ status: 'cancelled' }) }
      })
    ])

    fetchSpy.mockRestore()
    updateBlocksSpy.mockRestore()
    updateMsgSpy.mockRestore()
  })

  it('keeps topic queue active in sendMessage when a prior request finishes while assistantMessage DB persistence is awaiting', async () => {
    vi.stubGlobal('window', { api: { notification: { onClick: vi.fn(), send: vi.fn() } } })
    vi.stubGlobal('document', { hasFocus: () => true })
    const { abortTopicStream } = await import('@renderer/services/StreamRegistry')
    const { getTopicQueue, hasTopicPendingRequests, waitForTopicQueue } = await import('@renderer/utils/queue')

    const topicId = 'topic-send-idle-race'
    let finishPrior!: () => void
    const priorPromise = new Promise<void>((resolve) => {
      finishPrior = resolve
    })
    const priorTask = getTopicQueue(topicId).add(() => priorPromise)
    expect(hasTopicPendingRequests(topicId)).toBe(true)

    let releaseAssistantDbAppend!: () => void
    const assistantDbAppendGate = new Promise<void>((resolve) => {
      releaseAssistantDbAppend = resolve
    })
    let appendCall = 0
    const appendSpy = vi.spyOn(dbService, 'appendMessage').mockImplementation(async () => {
      appendCall += 1
      if (appendCall === 2) {
        // Prior request finishes while sendMessage is awaiting assistantMessage persistence!
        finishPrior()
        await priorTask
        await waitForTopicQueue(topicId)
        await assistantDbAppendGate
      }
    })
    const updateMsgSpy = vi.spyOn(dbService, 'updateMessage').mockResolvedValue(undefined)

    let releaseSecondStream!: () => void
    let secondStreamEntered!: () => void
    const secondStreamEnteredPromise = new Promise<void>((resolve) => {
      secondStreamEntered = resolve
    })
    const secondStreamGate = new Promise<void>((resolve) => {
      releaseSecondStream = resolve
    })
    apiServiceMocks.transformMessagesAndFetch.mockImplementationOnce(async () => {
      secondStreamEntered()
      await secondStreamGate
    })

    let messagesState = messagesReducer(undefined, newMessagesActions.setCurrentTopicId(topicId))
    let messageBlocksState = messageBlocksReducer(undefined, { type: '@@INIT' })
    const getState = () => ({ messages: messagesState, messageBlocks: messageBlocksState }) as any
    const dispatch = vi.fn((action: any) => {
      if (typeof action === 'function') return action(dispatch, getState)
      if (typeof action?.type === 'string') {
        if (action.type.startsWith('newMessages/')) messagesState = messagesReducer(messagesState, action)
        if (action.type.startsWith('messageBlocks/'))
          messageBlocksState = messageBlocksReducer(messageBlocksState, action)
      }
      return action
    })

    const userMsg = {
      id: 'user-race-1',
      role: 'user',
      assistantId: 'ast-1',
      topicId,
      createdAt: '2026-01-01T00:00:00.000Z',
      status: 'success',
      blocks: ['blk-user-race-1']
    } as any
    const userBlock = {
      id: 'blk-user-race-1',
      messageId: 'user-race-1',
      type: MessageBlockType.MAIN_TEXT,
      content: 'hello',
      createdAt: '2026-01-01T00:00:00.000Z',
      status: MessageBlockStatus.SUCCESS
    } as any
    const assistant = {
      id: 'ast-1',
      name: 'Assistant',
      prompt: '',
      topics: [{ id: topicId, assistantId: 'ast-1', name: 'Topic', createdAt: '', updatedAt: '', messages: [] }],
      type: 'assistant'
    } as any

    try {
      const sendPromise = sendMessage(userMsg, [userBlock], assistant, topicId)(dispatch as any, getState)
      while (appendCall < 2) {
        await Promise.resolve()
      }
      await priorTask

      releaseAssistantDbAppend()
      await sendPromise
      await secondStreamEnteredPromise

      // Even though priorTask went idle during await dbService.appendMessage, the active stream MUST be tracked!
      expect(apiServiceMocks.transformMessagesAndFetch).toHaveBeenCalledTimes(1)
      expect(hasTopicPendingRequests(topicId)).toBe(true)

      abortTopicStream(topicId)
      releaseSecondStream()
      await waitForTopicQueue(topicId)
      expect(hasTopicPendingRequests(topicId)).toBe(false)
    } finally {
      appendSpy.mockRestore()
      updateMsgSpy.mockRestore()
      apiServiceMocks.transformMessagesAndFetch.mockReset()
      vi.unstubAllGlobals()
    }
  })

  it('runs concurrent multi-model @mention streams, allows deleting one sibling mid-stream, and deduplicates resend models by provider:id', async () => {
    vi.stubGlobal('window', {
      api: { notification: { onClick: vi.fn(), send: vi.fn() } },
      keyv: { remove: vi.fn() }
    })
    vi.stubGlobal('document', { hasFocus: () => true })
    const dbModule = await import('@renderer/databases')
    const { ChunkType } = await import('@renderer/types/chunk')
    const { waitForTopicQueue } = await import('@renderer/utils/queue')

    const topicId = 'topic-multi-model'
    const modelA = { id: 'model-a', provider: 'prov-1', name: 'Model A', group: 'G' } as any
    const modelB = { id: 'model-b', provider: 'prov-2', name: 'Model B', group: 'G' } as any

    const appendSpy = vi.spyOn(dbService, 'appendMessage').mockResolvedValue(undefined)
    const updateMsgAndBlocksSpy = vi.spyOn(dbService, 'updateMessageAndBlocks').mockResolvedValue(true)
    const updateSingleBlockSpy = vi.spyOn(dbService, 'updateSingleBlock').mockResolvedValue(undefined)
    const delMsgSpy = vi.spyOn(dbService, 'deleteMessage').mockResolvedValue(undefined)
    const updateBlocksSpy = vi.spyOn(dbService, 'updateBlocks').mockResolvedValue(undefined)
    const topicGetSpy = vi.spyOn(dbModule.default.topics, 'get').mockResolvedValue({ id: topicId, messages: [] } as any)
    const topicUpdateSpy = vi.spyOn(dbModule.default.topics, 'update').mockResolvedValue(1 as any)
    const txSpy = vi.spyOn(dbModule.default, 'transaction').mockImplementation((async (...args: any[]) => {
      const callback = args.at(-1)
      if (typeof callback === 'function') return await callback()
      return undefined
    }) as any)
    const blocksWhereSpy = vi.spyOn(dbModule.default.message_blocks, 'where').mockReturnValue({
      anyOf: () => ({ toArray: async () => [] })
    } as any)
    const blocksBulkDeleteSpy = vi.spyOn(dbModule.default.message_blocks, 'bulkDelete').mockResolvedValue(undefined)

    let messagesState = messagesReducer(undefined, newMessagesActions.setCurrentTopicId(topicId))
    let messageBlocksState = messageBlocksReducer(undefined, { type: '@@INIT' })
    const getState = () => ({ messages: messagesState, messageBlocks: messageBlocksState }) as any
    const dispatch = vi.fn((action: any) => {
      if (typeof action === 'function') return action(dispatch, getState)
      if (typeof action?.type === 'string') {
        if (action.type.startsWith('newMessages/')) messagesState = messagesReducer(messagesState, action)
        if (action.type.startsWith('messageBlocks/'))
          messageBlocksState = messageBlocksReducer(messageBlocksState, action)
      }
      return action
    })

    const gates = new Map<string, { resolve: () => void; entered: Promise<void>; signal: AbortSignal }>()
    let startedCount = 0
    let bothStarted!: () => void
    const bothStartedPromise = new Promise<void>((resolve) => {
      bothStarted = resolve
    })

    apiServiceMocks.transformMessagesAndFetch.mockImplementation(async (params: any, onChunk: any) => {
      const msgId: string = params.assistantMsgId
      const modelId: string = params.assistant?.model?.id
      const signal: AbortSignal = params.options.signal
      let resolveGate!: () => void
      const gatePromise = new Promise<void>((resolve) => {
        resolveGate = resolve
      })
      gates.set(msgId, { resolve: resolveGate, entered: Promise.resolve(), signal })
      startedCount += 1
      if (startedCount === 2) bothStarted()

      await onChunk({ type: ChunkType.TEXT_START })
      await onChunk({ type: ChunkType.TEXT_DELTA, text: `reply-from-${modelId}` })
      await gatePromise
      if (!signal.aborted) {
        await onChunk({ type: ChunkType.TEXT_COMPLETE, text: `reply-from-${modelId}` })
        await onChunk({
          type: ChunkType.BLOCK_COMPLETE,
          response: {
            text: `reply-from-${modelId}`,
            usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 }
          }
        })
        await onChunk({
          type: ChunkType.LLM_RESPONSE_COMPLETE,
          response: {
            text: `reply-from-${modelId}`,
            usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 }
          }
        })
      }
    })

    const userMsg = {
      id: 'user-multi-1',
      role: 'user',
      assistantId: 'ast-1',
      topicId,
      createdAt: '2026-01-01T00:00:00.000Z',
      status: 'success',
      blocks: ['blk-user-multi-1'],
      mentions: [modelA, modelB]
    } as any
    const userBlock = {
      id: 'blk-user-multi-1',
      messageId: 'user-multi-1',
      type: MessageBlockType.MAIN_TEXT,
      content: 'compare two models',
      createdAt: '2026-01-01T00:00:00.000Z',
      status: MessageBlockStatus.SUCCESS
    } as any
    const assistant = {
      id: 'ast-1',
      name: 'Assistant',
      prompt: '',
      model: modelA,
      topics: [{ id: topicId, assistantId: 'ast-1', name: 'Topic', createdAt: '', updatedAt: '', messages: [] }],
      type: 'assistant'
    } as any

    const withTimeout = async <T>(label: string, promise: Promise<T>, ms = 1500): Promise<T> =>
      await Promise.race([
        promise,
        new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`Timed out at: ${label}`)), ms))
      ])

    try {
      // 1. Both @mention models run concurrently (neither silently dropped)
      await withTimeout('sendMessage', sendMessage(userMsg, [userBlock], assistant, topicId)(dispatch as any, getState))
      await withTimeout('bothStartedPromise', bothStartedPromise)
      expect(apiServiceMocks.transformMessagesAndFetch).toHaveBeenCalledTimes(2)

      const assistantIds = (messagesState.messageIdsByTopic[topicId] || []).filter((id) => id !== 'user-multi-1')
      expect(assistantIds).toHaveLength(2)
      const [firstAstId, secondAstId] = assistantIds

      // 2. Delete ONLY first sibling mid-stream -> first is aborted, second stays un-aborted and finishes cleanly
      await withTimeout(
        'deleteSingleMessageThunk',
        deleteSingleMessageThunk(topicId, firstAstId)(dispatch as any, getState)
      )
      expect(gates.get(firstAstId)?.signal.aborted).toBe(true)
      expect(gates.get(secondAstId)?.signal.aborted).toBe(false)
      expect(messagesState.loadingByTopic[topicId]).toBe(true)

      gates.get(firstAstId)?.resolve()
      gates.get(secondAstId)?.resolve()
      await withTimeout('waitForTopicQueue#1', waitForTopicQueue(topicId))

      expect(messagesState.entities[firstAstId]).toBeUndefined()
      expect(messagesState.entities[secondAstId]?.status).toBe(AssistantMessageStatus.SUCCESS)
      expect(messagesState.loadingByTopic[topicId]).toBe(false)

      // 3. Resend with cloned mention objects (different object identity, same provider:id) -> only missing modelA is created, modelB is NOT duplicated
      apiServiceMocks.transformMessagesAndFetch.mockReset()
      apiServiceMocks.transformMessagesAndFetch.mockResolvedValue(undefined)
      const userMsgWithClonedMentions = {
        ...userMsg,
        mentions: [{ ...modelA }, { ...modelB }]
      }
      await withTimeout(
        'resendMessageThunk',
        resendMessageThunk(topicId, userMsgWithClonedMentions, assistant)(dispatch as any, getState)
      )
      await withTimeout('waitForTopicQueue#2', waitForTopicQueue(topicId))

      const afterResendAssistantMsgs = (messagesState.messageIdsByTopic[topicId] || [])
        .map((id) => messagesState.entities[id])
        .filter((m) => m?.role === 'assistant')
      expect(afterResendAssistantMsgs.map((m) => `${m?.model?.provider}:${m?.model?.id}`).sort()).toEqual([
        'prov-1:model-a',
        'prov-2:model-b'
      ])
    } finally {
      appendSpy.mockRestore()
      updateMsgAndBlocksSpy.mockRestore()
      updateSingleBlockSpy.mockRestore()
      delMsgSpy.mockRestore()
      updateBlocksSpy.mockRestore()
      topicGetSpy.mockRestore()
      topicUpdateSpy.mockRestore()
      txSpy.mockRestore()
      blocksWhereSpy.mockRestore()
      blocksBulkDeleteSpy.mockRestore()
      apiServiceMocks.transformMessagesAndFetch.mockReset()
      vi.unstubAllGlobals()
    }
  })

  it('prevents a stale cancelled stream finally block from pausing or overwriting blocks of a regenerated attempt on the same assistantMsgId', async () => {
    vi.stubGlobal('window', {
      api: { notification: { onClick: vi.fn(), send: vi.fn() } },
      keyv: { remove: vi.fn() },
      toast: { error: vi.fn() }
    })
    vi.stubGlobal('document', { hasFocus: () => true })
    const dbModule = await import('@renderer/databases')
    const { abortMessageStream } = await import('@renderer/services/StreamRegistry')
    const { ChunkType } = await import('@renderer/types/chunk')
    const { waitForTopicQueue } = await import('@renderer/utils/queue')

    const topicId = 'topic-cancel-regen-race'
    const appendSpy = vi.spyOn(dbService, 'appendMessage').mockResolvedValue(undefined)
    const updateMsgSpy = vi.spyOn(dbService, 'updateMessage').mockResolvedValue(undefined)
    const updateMsgAndBlocksSpy = vi.spyOn(dbService, 'updateMessageAndBlocks').mockResolvedValue(true)
    const updateSingleBlockSpy = vi.spyOn(dbService, 'updateSingleBlock').mockResolvedValue(undefined)
    const updateBlocksSpy = vi.spyOn(dbService, 'updateBlocks').mockResolvedValue(undefined)
    const topicGetSpy = vi.spyOn(dbModule.default.topics, 'get').mockResolvedValue({ id: topicId, messages: [] } as any)
    const topicUpdateSpy = vi.spyOn(dbModule.default.topics, 'update').mockResolvedValue(1 as any)
    const txSpy = vi.spyOn(dbModule.default, 'transaction').mockImplementation((async (...args: any[]) => {
      const callback = args.at(-1)
      if (typeof callback === 'function') return await callback()
      return undefined
    }) as any)
    const blocksWhereSpy = vi.spyOn(dbModule.default.message_blocks, 'where').mockReturnValue({
      anyOf: () => ({ toArray: async () => [] })
    } as any)
    const blocksBulkDeleteSpy = vi.spyOn(dbModule.default.message_blocks, 'bulkDelete').mockResolvedValue(undefined)

    let releaseFirstAttempt!: () => void
    let firstAttemptStarted!: () => void
    const firstAttemptStartedPromise = new Promise<void>((resolve) => {
      firstAttemptStarted = resolve
    })
    const firstAttemptGate = new Promise<void>((resolve) => {
      releaseFirstAttempt = resolve
    })

    let releaseSecondAttempt!: () => void
    let secondAttemptStreaming!: () => void
    const secondAttemptStreamingPromise = new Promise<void>((resolve) => {
      secondAttemptStreaming = resolve
    })
    const secondAttemptGate = new Promise<void>((resolve) => {
      releaseSecondAttempt = resolve
    })

    let callIndex = 0
    apiServiceMocks.transformMessagesAndFetch.mockImplementation(async (_params: any, onChunk: any) => {
      callIndex += 1
      if (callIndex === 1) {
        await onChunk({ type: ChunkType.LLM_RESPONSE_CREATED })
        await onChunk({ type: ChunkType.TEXT_START })
        await onChunk({ type: ChunkType.TEXT_DELTA, text: 'stale-attempt-text' })
        firstAttemptStarted()
        await firstAttemptGate
        return
      }

      // Regenerated attempt on the SAME assistantMsgId creates a live streaming text block + invoking tool block
      await onChunk({ type: ChunkType.LLM_RESPONSE_CREATED })
      await onChunk({ type: ChunkType.TEXT_START })
      await onChunk({ type: ChunkType.TEXT_DELTA, text: 'fresh-regenerated-text' })
      await onChunk({
        type: ChunkType.TOOL_STREAMING,
        responses: [
          {
            id: 'regen-tool-1',
            toolUseId: 'regen-tool-1',
            tool: { id: 'search', name: 'search', type: 'builtin' },
            arguments: { q: 'fresh' },
            status: 'invoking'
          }
        ]
      })
      secondAttemptStreaming()
      await secondAttemptGate
      await onChunk({ type: ChunkType.TEXT_COMPLETE, text: 'fresh-regenerated-text' })
      await onChunk({
        type: ChunkType.BLOCK_COMPLETE,
        response: {
          text: 'fresh-regenerated-text',
          usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 }
        }
      })
      await onChunk({
        type: ChunkType.LLM_RESPONSE_COMPLETE,
        response: {
          text: 'fresh-regenerated-text',
          usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 }
        }
      })
    })

    let messagesState = messagesReducer(undefined, newMessagesActions.setCurrentTopicId(topicId))
    let messageBlocksState = messageBlocksReducer(undefined, { type: '@@INIT' })
    const getState = () => ({ messages: messagesState, messageBlocks: messageBlocksState }) as any
    const dispatch = vi.fn((action: any) => {
      if (typeof action === 'function') return action(dispatch, getState)
      if (typeof action?.type === 'string') {
        if (action.type.startsWith('newMessages/')) messagesState = messagesReducer(messagesState, action)
        if (action.type.startsWith('messageBlocks/'))
          messageBlocksState = messageBlocksReducer(messageBlocksState, action)
      }
      return action
    })

    const userMsg = {
      id: 'user-regen-race',
      role: 'user',
      assistantId: 'ast-1',
      topicId,
      createdAt: '2026-01-01T00:00:00.000Z',
      status: 'success',
      blocks: ['blk-user-regen-race']
    } as any
    const userBlock = {
      id: 'blk-user-regen-race',
      messageId: 'user-regen-race',
      type: MessageBlockType.MAIN_TEXT,
      content: 'question',
      createdAt: '2026-01-01T00:00:00.000Z',
      status: MessageBlockStatus.SUCCESS
    } as any
    const assistant = {
      id: 'ast-1',
      name: 'Assistant',
      prompt: '',
      model: { id: 'model-a', provider: 'prov-1', name: 'Model A', group: 'G' },
      topics: [{ id: topicId, assistantId: 'ast-1', name: 'Topic', createdAt: '', updatedAt: '', messages: [] }],
      type: 'assistant'
    } as any

    try {
      await sendMessage(userMsg, [userBlock], assistant, topicId)(dispatch as any, getState)
      await firstAttemptStartedPromise

      const assistantMsgId = (messagesState.messageIdsByTopic[topicId] || []).find((id) => id !== userMsg.id)!
      expect(assistantMsgId).toBeTruthy()

      // Cancel attempt #1 (frees assistantMsgId in StreamRegistry, while attempt #1 has NOT yet reached finally)
      expect(abortMessageStream(assistantMsgId)).toBe(true)

      // Immediately regenerate the SAME assistantMsgId before attempt #1 unwinds
      await regenerateAssistantResponseThunk(
        topicId,
        messagesState.entities[assistantMsgId],
        assistant
      )(dispatch as any, getState)
      await secondAttemptStreamingPromise

      const regenBlocksBefore = (messagesState.entities[assistantMsgId]?.blocks || [])
        .map((id) => messageBlocksState.entities[id])
        .filter(Boolean)
      const regenToolBlockBefore = regenBlocksBefore.find((b) => b?.type === MessageBlockType.TOOL) as any
      expect(regenToolBlockBefore).toBeDefined()
      expect(regenToolBlockBefore.metadata?.rawMcpToolResponse?.status).toBe('invoking')

      // Now let stale attempt #1 unwind through its finally block while attempt #2 is actively streaming!
      updateBlocksSpy.mockClear()
      releaseFirstAttempt()
      await new Promise((resolve) => setTimeout(resolve, 20))

      // Stale attempt #1's finally MUST NOT pause or cancel attempt #2's live blocks or overwrite DB
      const regenBlocksAfterStaleFinally = (messagesState.entities[assistantMsgId]?.blocks || [])
        .map((id) => messageBlocksState.entities[id])
        .filter(Boolean)
      const regenToolBlockAfter = regenBlocksAfterStaleFinally.find((b) => b?.id === regenToolBlockBefore.id) as any
      expect(regenToolBlockAfter.status).not.toBe(MessageBlockStatus.PAUSED)
      expect(regenToolBlockAfter.metadata?.rawMcpToolResponse?.status).toBe('invoking')
      expect(updateBlocksSpy).not.toHaveBeenCalled()

      // Finish attempt #2 cleanly
      releaseSecondAttempt()
      await waitForTopicQueue(topicId)
      expect(messagesState.entities[assistantMsgId]?.status).toBe(AssistantMessageStatus.SUCCESS)

      // Sanity check: a normal non-regenerated cancel DOES still pause & persist its own invoking tool block
      callIndex = 0
      let releaseCancelOnly!: () => void
      let cancelOnlyReady!: () => void
      const cancelOnlyReadyPromise = new Promise<void>((resolve) => {
        cancelOnlyReady = resolve
      })
      const cancelOnlyGate = new Promise<void>((resolve) => {
        releaseCancelOnly = resolve
      })
      apiServiceMocks.transformMessagesAndFetch.mockImplementationOnce(async (_params: any, onChunk: any) => {
        await onChunk({ type: ChunkType.LLM_RESPONSE_CREATED })
        await onChunk({
          type: ChunkType.TOOL_STREAMING,
          responses: [
            {
              id: 'stop-only-tool',
              toolUseId: 'stop-only-tool',
              tool: { id: 'search', name: 'search', type: 'builtin' },
              arguments: { q: 'stop' },
              status: 'invoking'
            }
          ]
        })
        cancelOnlyReady()
        await cancelOnlyGate
      })

      updateBlocksSpy.mockClear()
      await regenerateAssistantResponseThunk(
        topicId,
        messagesState.entities[assistantMsgId],
        assistant
      )(dispatch as any, getState)
      await cancelOnlyReadyPromise
      expect(abortMessageStream(assistantMsgId)).toBe(true)
      releaseCancelOnly()
      await waitForTopicQueue(topicId)

      const stoppedToolBlock = (messagesState.entities[assistantMsgId]?.blocks || [])
        .map((id) => messageBlocksState.entities[id])
        .find((b) => b?.type === MessageBlockType.TOOL) as any
      expect(stoppedToolBlock).toBeDefined()
      expect(stoppedToolBlock.status).toBe(MessageBlockStatus.PAUSED)
      expect(stoppedToolBlock.metadata?.rawMcpToolResponse?.status).toBe('cancelled')
      expect(updateBlocksSpy).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            id: stoppedToolBlock.id,
            status: MessageBlockStatus.PAUSED
          })
        ])
      )

      // Deleting a streaming message invalidates its stream so finally never resurrects blocks via updateBlocks during pending Dexie delete
      let releaseDeleteStream!: () => void
      let deleteStreamReady!: () => void
      const deleteStreamReadyPromise = new Promise<void>((resolve) => {
        deleteStreamReady = resolve
      })
      const deleteStreamGate = new Promise<void>((resolve) => {
        releaseDeleteStream = resolve
      })
      let releaseDeleteDb!: () => void
      const deleteDbGate = new Promise<void>((resolve) => {
        releaseDeleteDb = resolve
      })
      const delMsgSpy = vi.spyOn(dbService, 'deleteMessage').mockImplementationOnce(async () => {
        await deleteDbGate
      })
      apiServiceMocks.transformMessagesAndFetch.mockImplementationOnce(async (_params: any, onChunk: any) => {
        await onChunk({ type: ChunkType.LLM_RESPONSE_CREATED })
        await onChunk({
          type: ChunkType.TOOL_STREAMING,
          responses: [
            {
              id: 'delete-race-tool',
              toolUseId: 'delete-race-tool',
              tool: { id: 'search', name: 'search', type: 'builtin' },
              arguments: { q: 'del' },
              status: 'invoking'
            }
          ]
        })
        deleteStreamReady()
        await deleteStreamGate
      })

      try {
        updateBlocksSpy.mockClear()
        await regenerateAssistantResponseThunk(
          topicId,
          messagesState.entities[assistantMsgId],
          assistant
        )(dispatch as any, getState)
        await deleteStreamReadyPromise

        const deletePromise = deleteSingleMessageThunk(topicId, assistantMsgId)(dispatch as any, getState)
        // Release the aborted stream while dbService.deleteMessage is still awaiting (message is still in Redux)
        releaseDeleteStream()
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(updateBlocksSpy).not.toHaveBeenCalled()

        releaseDeleteDb()
        await deletePromise
        await waitForTopicQueue(topicId)
        expect(messagesState.entities[assistantMsgId]).toBeUndefined()
      } finally {
        delMsgSpy.mockRestore()
      }
    } finally {
      appendSpy.mockRestore()
      updateMsgSpy.mockRestore()
      updateMsgAndBlocksSpy.mockRestore()
      updateSingleBlockSpy.mockRestore()
      updateBlocksSpy.mockRestore()
      topicGetSpy.mockRestore()
      topicUpdateSpy.mockRestore()
      txSpy.mockRestore()
      blocksWhereSpy.mockRestore()
      blocksBulkDeleteSpy.mockRestore()
      apiServiceMocks.transformMessagesAndFetch.mockReset()
      vi.unstubAllGlobals()
    }
  })
})
