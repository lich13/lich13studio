import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn()
    })
  }
}))

import { shikiStreamService } from './ShikiStreamService'

describe('ShikiStreamService streaming serialization', () => {
  afterEach(() => {
    shikiStreamService.dispose()
    vi.restoreAllMocks()
  })

  it('serializes overlapping highlightStreamingCode calls per callerId so appends never duplicate prior chunks', async () => {
    const receivedChunks: Array<{ chunk: string; expectExisting: boolean }> = []
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })

    vi.spyOn(shikiStreamService, 'highlightCodeChunk').mockImplementation(
      async (chunk, _language, _theme, _callerId, expectExisting = false) => {
        receivedChunks.push({ chunk, expectExisting })
        if (receivedChunks.length === 1) {
          await firstGate
        }
        return {
          lines: [[{ content: chunk, offset: 0 }]],
          recall: expectExisting ? 1 : -1
        }
      }
    )

    const first = shikiStreamService.highlightStreamingCode('const a = 1', 'ts', 'github-dark', 'block-1')
    const second = shikiStreamService.highlightStreamingCode('const a = 1\nconst b = 2', 'ts', 'github-dark', 'block-1')

    releaseFirst()
    const [r1, r2] = await Promise.all([first, second])

    expect(receivedChunks).toEqual([
      { chunk: 'const a = 1', expectExisting: false },
      { chunk: '\nconst b = 2', expectExisting: true }
    ])
    expect(r1.recall).toBe(-1)
    expect(r2.recall).toBe(1)
  })

  it('invalidates worker tokenizer and codeCache on degradation so post-degradation highlights rebuild from full code', async () => {
    const postedMessages: Array<{ type: string; callerId?: string; chunk?: string; expectExisting?: boolean }> = []
    let failNextHighlight = false

    class FakeWorker {
      onmessage: ((event: MessageEvent) => void) | null = null
      onerror: ((event: ErrorEvent) => void) | null = null
      postMessage(msg: any) {
        postedMessages.push({
          type: msg.type,
          callerId: msg.callerId,
          chunk: msg.chunk,
          expectExisting: msg.expectExisting
        })
        queueMicrotask(() => {
          if (msg.type === 'init') {
            this.onmessage?.({ data: { id: msg.id, type: 'init-result', result: { success: true } } } as MessageEvent)
          } else if (msg.type === 'cleanup' || msg.type === 'dispose') {
            this.onmessage?.({ data: { id: msg.id, type: 'result', result: true } } as MessageEvent)
          } else if (msg.type === 'highlight') {
            if (failNextHighlight) {
              failNextHighlight = false
              this.onmessage?.({
                data: { id: msg.id, type: 'error', error: 'simulated transient worker failure' }
              } as MessageEvent)
              return
            }
            const lines = String(msg.chunk || '')
              .split('\n')
              .map((line) => [{ content: line, offset: 0 }])
            this.onmessage?.({
              data: { id: msg.id, type: 'result', result: { lines, recall: msg.expectExisting ? 1 : 0 } }
            } as MessageEvent)
          }
        })
      }
      terminate() {}
    }

    const fakeWorker = new FakeWorker()
    const serviceAny = shikiStreamService as any
    serviceAny.worker = fakeWorker
    serviceAny.workerInitPromise = null
    fakeWorker.onmessage = (event: MessageEvent) => {
      const { id, type, result, error } = event.data
      const pending = serviceAny.pendingRequests.get(id)
      if (!pending) return
      serviceAny.pendingRequests.delete(id)
      if (type === 'error') {
        pending.reject(new Error(error))
      } else {
        pending.resolve(result)
      }
    }

    // 1. Initial full highlight populates worker tokenizer & codeCache
    const r1 = await shikiStreamService.highlightStreamingCode('const a = 1', 'ts', 'github-dark', 'block-degrade')
    expect(r1.recall).toBe(-1)

    // 2. Append triggers worker error -> degrades caller, cleans up stale worker tokenizer, returns full plain-text lines
    failNextHighlight = true
    const r2 = await shikiStreamService.highlightStreamingCode(
      'const a = 1\nconst b = 2',
      'ts',
      'github-dark',
      'block-degrade'
    )
    expect(r2.recall).toBe(-1)
    expect(r2.lines.map((l) => l.map((t) => t.content).join(''))).toEqual(['const a = 1', 'const b = 2'])
    expect(postedMessages.some((m) => m.type === 'cleanup' && m.callerId === 'block-degrade')).toBe(true)

    // 3. While still degraded, subsequent chunks stay on full plain-text fallback without touching worker
    const msgCountWhileDegraded = postedMessages.length
    const r3 = await shikiStreamService.highlightStreamingCode(
      'const a = 1\nconst b = 2\nconst c = 3',
      'ts',
      'github-dark',
      'block-degrade'
    )
    expect(r3.recall).toBe(-1)
    expect(r3.lines.map((l) => l.map((t) => t.content).join(''))).toEqual(['const a = 1', 'const b = 2', 'const c = 3'])
    expect(postedMessages.length).toBe(msgCountWhileDegraded)

    // 4. Expire degradation entry -> next highlight MUST rebuild from full 4-line code (expectExisting: false), NOT send only '\nconst d = 4'
    serviceAny.workerDegradationCache.delete('block-degrade')
    const fullCodeAfterRecovery = 'const a = 1\nconst b = 2\nconst c = 3\nconst d = 4'
    const r4 = await shikiStreamService.highlightStreamingCode(
      fullCodeAfterRecovery,
      'ts',
      'github-dark',
      'block-degrade'
    )
    const lastHighlightAfterRecovery = [...postedMessages].reverse().find((m) => m.type === 'highlight')
    expect(lastHighlightAfterRecovery).toEqual({
      type: 'highlight',
      callerId: 'block-degrade',
      chunk: fullCodeAfterRecovery,
      expectExisting: false
    })
    expect(r4.recall).toBe(-1)

    // 5. Following append after recovery resumes clean incremental deltas
    const r5 = await shikiStreamService.highlightStreamingCode(
      `${fullCodeAfterRecovery}\nconst e = 5`,
      'ts',
      'github-dark',
      'block-degrade'
    )
    const lastIncremental = [...postedMessages].reverse().find((m) => m.type === 'highlight')
    expect(lastIncremental).toEqual({
      type: 'highlight',
      callerId: 'block-degrade',
      chunk: '\nconst e = 5',
      expectExisting: true
    })
    expect(r5.recall).toBe(1)
  })

  it('cleans up worker tokenizer and rebuilds cleanly after a real worker highlight timeout', async () => {
    vi.useFakeTimers()
    const postedMessages: Array<{ type: string; callerId?: string; chunk?: string; expectExisting?: boolean }> = []
    let stallNextHighlight = false

    class TimeoutFakeWorker {
      onmessage: ((event: MessageEvent) => void) | null = null
      onerror: ((event: ErrorEvent) => void) | null = null
      postMessage(msg: any) {
        postedMessages.push({
          type: msg.type,
          callerId: msg.callerId,
          chunk: msg.chunk,
          expectExisting: msg.expectExisting
        })
        if (msg.type === 'highlight' && stallNextHighlight) {
          stallNextHighlight = false
          return // Never respond -> triggers 30s highlight request timeout
        }
        queueMicrotask(() => {
          if (msg.type === 'cleanup' || msg.type === 'dispose') {
            this.onmessage?.({ data: { id: msg.id, type: 'result', result: true } } as MessageEvent)
          } else if (msg.type === 'highlight') {
            const lines = String(msg.chunk || '')
              .split('\n')
              .map((line) => [{ content: line, offset: 0 }])
            this.onmessage?.({
              data: { id: msg.id, type: 'result', result: { lines, recall: msg.expectExisting ? 1 : 0 } }
            } as MessageEvent)
          }
        })
      }
      terminate() {}
    }

    const fakeWorker = new TimeoutFakeWorker()
    const serviceAny = shikiStreamService as any
    serviceAny.worker = fakeWorker
    serviceAny.workerInitPromise = null
    fakeWorker.onmessage = (event: MessageEvent) => {
      const { id, type, result, error } = event.data
      const pending = serviceAny.pendingRequests.get(id)
      if (!pending) return
      serviceAny.pendingRequests.delete(id)
      if (type === 'error') pending.reject(new Error(error))
      else pending.resolve(result)
    }

    try {
      await shikiStreamService.highlightStreamingCode('line1', 'ts', 'github-dark', 'block-timeout')
      stallNextHighlight = true
      const timedOutPromise = shikiStreamService.highlightStreamingCode(
        'line1\nline2',
        'ts',
        'github-dark',
        'block-timeout'
      )
      await vi.advanceTimersByTimeAsync(30_000)
      const timedOut = await timedOutPromise
      expect(timedOut.recall).toBe(-1)
      expect(timedOut.lines.map((l) => l.map((t) => t.content).join(''))).toEqual(['line1', 'line2'])
      expect(
        postedMessages.filter((m) => m.type === 'cleanup' && m.callerId === 'block-timeout').length
      ).toBeGreaterThanOrEqual(2)

      // After degradation clears, rebuilds full source with expectExisting: false
      serviceAny.workerDegradationCache.delete('block-timeout')
      await shikiStreamService.highlightStreamingCode('line1\nline2\nline3', 'ts', 'github-dark', 'block-timeout')
      const rebuildMsg = [...postedMessages].reverse().find((m) => m.type === 'highlight')
      expect(rebuildMsg).toEqual({
        type: 'highlight',
        callerId: 'block-timeout',
        chunk: 'line1\nline2\nline3',
        expectExisting: false
      })
    } finally {
      vi.useRealTimers()
    }
  })
})
