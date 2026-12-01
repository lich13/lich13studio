import type { FetchFunction } from '@ai-sdk/provider-utils'
import { loggerService } from '@logger'
import { backgroundTasks } from '@renderer/services/mobile/BackgroundTaskService'
import { runtimeCapabilities } from '@renderer/services/mobile/runtime'

const logger = loggerService.withContext('TauriNativeFetch')

type TauriListenEvent = {
  payload: NativeHttpChunkEvent
}

type NativeHttpHeader = {
  name: string
  value: string
}

type NativeHttpRequest = {
  requestId: string
  url: string
  method: string
  headers: NativeHttpHeader[]
  bodyBase64?: string
  bodyText?: string
  taskEpoch?: number
}

type TauriChannel<T = unknown> = {
  onmessage: (message: T) => void
}

type TauriChannelConstructor = new <T = unknown>(onmessage?: (message: T) => void) => TauriChannel<T>

const HTTP_CHANNEL_TAG_DATA = 0
const HTTP_CHANNEL_TAG_DONE = 1
const HTTP_CHANNEL_TAG_ERROR = 2

type NativeHttpResponseStart = {
  requestId: string
  status: number
  statusText: string
  headers: NativeHttpHeader[]
}

type NativeHttpChunkEvent = {
  sequence?: number
  requestId: string
  chunk: string | number[]
  done: boolean
  error?: string | null
}

const NATIVE_HTTP_CHUNK_EVENT = 'native_http_chunk'

type TauriListenOptions = {
  target?: { kind: 'WebviewWindow'; label: string }
}

type RawListenFn = (
  event: string,
  handler: (event: TauriListenEvent) => void,
  options?: TauriListenOptions
) => Promise<() => void>

type TauriApis = {
  invoke: (cmd: string, args?: Record<string, unknown>) => Promise<any>
  rawListen: RawListenFn
  listenChunkEvents: (handler: (event: TauriListenEvent) => void) => Promise<() => void>
  Channel?: TauriChannelConstructor
}

const activeChunkReceivers = new Map<string, (payload: NativeHttpChunkEvent) => void>()
let sharedListenFn: RawListenFn | null = null
let sharedUnlisten: (() => void) | null = null
let sharedListenPromise: Promise<void> | null = null

function resetSharedListener() {
  if (sharedUnlisten) {
    const unlisten = sharedUnlisten
    sharedUnlisten = null
    unlisten()
  }
  sharedListenPromise = null
  sharedListenFn = null
}

async function registerChunkReceiver(
  apis: TauriApis,
  requestId: string,
  receiver: (payload: NativeHttpChunkEvent) => void
): Promise<() => void> {
  if (sharedListenFn && sharedListenFn !== apis.rawListen) {
    resetSharedListener()
    activeChunkReceivers.clear()
  }

  activeChunkReceivers.set(requestId, receiver)

  try {
    if (!sharedUnlisten) {
      if (!sharedListenPromise) {
        const targetRawListen = apis.rawListen
        sharedListenFn = targetRawListen
        sharedListenPromise = apis
          .listenChunkEvents((event) => {
            const payload = event.payload
            const handler = payload?.requestId ? activeChunkReceivers.get(payload.requestId) : undefined
            handler?.(payload)
          })
          .then((unlisten) => {
            if (activeChunkReceivers.size === 0 || sharedListenFn !== targetRawListen) {
              unlisten()
              return
            }
            sharedUnlisten = unlisten
          })
          .finally(() => {
            sharedListenPromise = null
          })
      }
      await sharedListenPromise
    }
  } catch (error) {
    activeChunkReceivers.delete(requestId)
    if (activeChunkReceivers.size === 0) {
      resetSharedListener()
    }
    throw error
  }

  let removed = false
  return () => {
    if (removed) return
    removed = true
    activeChunkReceivers.delete(requestId)
    if (activeChunkReceivers.size === 0) {
      resetSharedListener()
    }
  }
}

function encodeBytesToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000
  const parts: string[] = []
  for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
    parts.push(String.fromCharCode(...bytes.subarray(offset, offset + CHUNK_SIZE)))
  }
  return btoa(parts.join(''))
}

function decodeChunkBytes(chunk: string | number[] | undefined): Uint8Array | null {
  if (!chunk || chunk.length === 0) {
    return null
  }
  if (typeof chunk === 'string') {
    const binary = atob(chunk)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i)
    }
    return bytes
  }
  return Uint8Array.from(chunk)
}

function getTauriApis(): TauriApis | null {
  const win = window as any
  const tauri = win.__TAURI__
  const invoke = tauri?.core?.invoke
  const rawListen = tauri?.event?.listen as RawListenFn | undefined

  if (typeof invoke !== 'function' || typeof rawListen !== 'function') {
    return null
  }

  const currentWebviewLabel: string | undefined = !runtimeCapabilities.android
    ? (win.__TAURI_INTERNALS__?.metadata?.currentWebview?.label ??
      win.__TAURI_INTERNALS__?.metadata?.currentWindow?.label)
    : undefined

  const getCurrentWebviewWindow = tauri?.webviewWindow?.getCurrentWebviewWindow
  const Channel =
    !runtimeCapabilities.android && typeof tauri?.core?.Channel === 'function'
      ? (tauri.core.Channel as TauriChannelConstructor)
      : undefined

  return {
    invoke: invoke as TauriApis['invoke'],
    rawListen,
    Channel,
    listenChunkEvents: (handler) => {
      if (currentWebviewLabel && typeof getCurrentWebviewWindow === 'function') {
        return getCurrentWebviewWindow().listen(NATIVE_HTTP_CHUNK_EVENT, handler)
      }
      if (currentWebviewLabel) {
        return rawListen(NATIVE_HTTP_CHUNK_EVENT, handler, {
          target: { kind: 'WebviewWindow', label: currentWebviewLabel }
        })
      }
      return rawListen(NATIVE_HTTP_CHUNK_EVENT, handler)
    }
  }
}

export function getTauriNativeFetch(): FetchFunction | undefined {
  return getTauriApis() ? tauriNativeFetch : undefined
}

async function tauriNativeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const apis = getTauriApis()
  if (!apis) {
    return fetch(input, init)
  }

  const request = new Request(input, init)
  const url = request.url

  if (!/^https?:\/\//i.test(url)) {
    return fetch(request)
  }

  if (request.signal.aborted) {
    throw new DOMException('Request was aborted', 'AbortError')
  }

  const requestId = globalThis.crypto?.randomUUID?.() ?? `native-http-${Date.now()}-${Math.random()}`

  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null
  let streamClosed = false
  let pendingChunks: Uint8Array[] = []
  let pendingError: Error | DOMException | null = null
  let pendingDone = false
  let unregisterReceiver: (() => void) | null = null
  let aborting = false
  let consumedSequence = 0
  let ackedSequence = -1
  let unackedChunks = 0
  let unackedBytes = 0
  let ackTimer: ReturnType<typeof setTimeout> | null = null
  let replaying = false
  const orderedChunks = new Map<number, NativeHttpChunkEvent>()
  const ACK_BATCH_CHUNKS = 8
  const ACK_BATCH_BYTES = 64 * 1024
  const ACK_FLUSH_DELAY_MS = 25

  const clearAckTimer = () => {
    if (ackTimer !== null) {
      clearTimeout(ackTimer)
      ackTimer = null
    }
  }

  const flushAck = (force = false) => {
    clearAckTimer()
    if (aborting) return
    if (!force && consumedSequence === ackedSequence) return
    ackedSequence = consumedSequence
    unackedChunks = 0
    unackedBytes = 0
    void apis.invoke('acknowledge_http_chunks', { requestId, sequence: consumedSequence }).catch(() => {})
  }

  const scheduleAck = (immediate: boolean) => {
    if (immediate || unackedChunks >= ACK_BATCH_CHUNKS || unackedBytes >= ACK_BATCH_BYTES) {
      flushAck(immediate)
      return
    }
    if (consumedSequence > ackedSequence && ackTimer === null) {
      ackTimer = setTimeout(() => {
        ackTimer = null
        flushAck()
      }, ACK_FLUSH_DELAY_MS)
    }
  }

  const flushPending = () => {
    if (!controllerRef || streamClosed) {
      return
    }

    for (const chunk of pendingChunks) {
      controllerRef.enqueue(chunk)
    }
    pendingChunks = []

    if (pendingError) {
      streamClosed = true
      controllerRef.error(pendingError)
      pendingError = null
    } else if (pendingDone) {
      streamClosed = true
      controllerRef.close()
    }
  }

  const useAndroidReplay = runtimeCapabilities.android

  const cleanup = () => {
    clearAckTimer()
    if (unregisterReceiver) {
      unregisterReceiver()
      unregisterReceiver = null
    }
    request.signal.removeEventListener('abort', onAbort)
    if (useAndroidReplay) {
      document.removeEventListener('visibilitychange', resumeDelivery)
    }
  }

  const onAbort = () => {
    if (aborting) {
      return
    }
    aborting = true
    const abortError = new DOMException('Request was aborted', 'AbortError')

    if (controllerRef && !streamClosed) {
      streamClosed = true
      controllerRef.error(abortError)
    } else {
      pendingError = abortError
    }

    cleanup()
    void apis.invoke('abort_http_request', { requestId }).catch((error) => {
      logger.warn('Failed to abort native HTTP request', error as Error)
    })
  }

  request.signal.addEventListener('abort', onAbort, { once: true })

  const consumeBytes = (
    bytes: Uint8Array | null,
    done: boolean,
    error?: string | null
  ): { byteLength: number; terminal: boolean } => {
    if (streamClosed || aborting) return { byteLength: 0, terminal: false }
    const byteLength = bytes?.byteLength ?? 0
    if (bytes && byteLength > 0) pendingChunks.push(bytes)
    if (error) pendingError = new Error(error)
    if (done) {
      pendingDone = true
      cleanup()
    }
    flushPending()
    return { byteLength, terminal: Boolean(done || error) }
  }

  const consume = (payload: NativeHttpChunkEvent): { byteLength: number; terminal: boolean } =>
    consumeBytes(decodeChunkBytes(payload.chunk), payload.done, payload.error)

  const receive = (payload: NativeHttpChunkEvent) => {
    if (payload.requestId !== requestId || aborting || streamClosed) return
    if (!payload.sequence) {
      consume(payload)
      return
    }
    if (payload.sequence <= consumedSequence) return
    orderedChunks.set(payload.sequence, payload)
    let sawTerminal = false
    while (orderedChunks.has(consumedSequence + 1)) {
      const next = orderedChunks.get(++consumedSequence)!
      orderedChunks.delete(consumedSequence)
      const { byteLength, terminal } = consume(next)
      unackedChunks += 1
      unackedBytes += byteLength
      if (terminal) sawTerminal = true
    }
    if (orderedChunks.size) {
      flushAck(true)
      void replay().catch(() => {})
    } else {
      scheduleAck(sawTerminal)
    }
  }

  const replay = async () => {
    if (replaying || aborting || streamClosed) return
    replaying = true
    try {
      for (const event of await apis.invoke('replay_http_chunks', { requestId })) receive(event)
    } finally {
      replaying = false
    }
  }

  const resumeDelivery = () => {
    if (!document.hidden) void replay().catch(() => {})
  }

  if (useAndroidReplay) {
    document.addEventListener('visibilitychange', resumeDelivery)
  }
  const useBinaryChannel = !useAndroidReplay && typeof apis.Channel === 'function'
  let onEventChannel: TauriChannel<ArrayBuffer | Uint8Array | number[]> | undefined
  let bodyBuffer: Uint8Array | undefined
  let bodyText: string | undefined
  try {
    if (useBinaryChannel && apis.Channel) {
      const errorDecoder = new TextDecoder()
      const channel = new apis.Channel<ArrayBuffer | Uint8Array | number[]>((raw) => {
        if (streamClosed || aborting) return
        let frame: Uint8Array
        if (raw instanceof Uint8Array) {
          frame = raw
        } else if (raw instanceof ArrayBuffer) {
          frame = new Uint8Array(raw)
        } else if (Array.isArray(raw)) {
          frame = Uint8Array.from(raw)
        } else {
          return
        }
        if (frame.byteLength === 0) return
        const tag = frame[0]
        if (tag === HTTP_CHANNEL_TAG_DATA) {
          if (frame.byteLength > 1) {
            consumeBytes(frame.subarray(1), false, null)
          }
        } else if (tag === HTTP_CHANNEL_TAG_DONE) {
          consumeBytes(null, true, null)
        } else if (tag === HTTP_CHANNEL_TAG_ERROR) {
          const message = frame.byteLength > 1 ? errorDecoder.decode(frame.subarray(1)) : 'Native HTTP stream error'
          consumeBytes(null, true, message)
        }
      })
      onEventChannel = channel
      unregisterReceiver = () => {
        channel.onmessage = () => {}
      }
    } else {
      unregisterReceiver = await registerChunkReceiver(apis, requestId, receive)
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      if (!(input instanceof Request) && typeof init?.body === 'string') {
        bodyText = init.body.length > 0 ? init.body : undefined
      } else {
        bodyBuffer = new Uint8Array(await request.arrayBuffer())
      }
    }
  } catch (error) {
    cleanup()
    throw error
  }

  if (request.signal.aborted) {
    cleanup()
    throw new DOMException('Request was aborted', 'AbortError')
  }

  const nativeRequest: NativeHttpRequest = {
    requestId,
    taskEpoch: backgroundTasks.getEpoch(),
    url,
    method: request.method,
    // Chromium's Request guard drops User-Agent (and some other headers).
    // This request is sent by Rust, so preserve the caller's explicit headers.
    headers: Array.from(
      (() => {
        const headers = new Headers(request.headers)
        if (init?.headers) new Headers(init.headers).forEach((value, name) => headers.set(name, value))
        return headers
      })().entries()
    ).map(([name, value]) => ({ name, value })),
    bodyBase64: bodyBuffer && bodyBuffer.length > 0 ? encodeBytesToBase64(bodyBuffer) : undefined,
    bodyText
  }

  let responseStart: NativeHttpResponseStart

  try {
    responseStart = await apis.invoke(
      'start_http_request',
      onEventChannel ? { request: nativeRequest, onEvent: onEventChannel } : { request: nativeRequest }
    )
  } catch (error) {
    cleanup()

    if (request.signal.aborted) {
      throw new DOMException('Request was aborted', 'AbortError')
    }

    throw error
  }

  const responseHeaders = new Headers()
  for (const header of responseStart.headers || []) {
    responseHeaders.append(header.name, header.value)
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller
      flushPending()
    },
    cancel() {
      onAbort()
    }
  })

  return new Response(stream, {
    status: responseStart.status,
    statusText: responseStart.statusText || '',
    headers: responseHeaders
  })
}
