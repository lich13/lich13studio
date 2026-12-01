import { loggerService } from '@logger'
import db from '@renderer/databases'
import { upgradeToV7, upgradeToV8 } from '@renderer/databases/upgrades'
import i18n from '@renderer/i18n'
import store, { persistor } from '@renderer/store'
import { setLocalBackupSyncState, setWebDAVSyncState } from '@renderer/store/backup'
import type { WebDavConfig } from '@renderer/types'
import { uuid } from '@renderer/utils'
import { sanitizePersistedState } from '@shared/stateMigration'
import { invoke } from '@tauri-apps/api/core'
import dayjs from 'dayjs'
import { Dexie } from 'dexie'

import { buildDefaultBackupFileName, ensureBackupFileName, isBackupOwnedByDevice } from './BackupNaming'
import { credentialStorageEnabled, mobilePersistStorage } from './mobile/credentials'
import { runtimeCapabilities } from './mobile/runtime'
import { NotificationService } from './NotificationService'
import { type BackupOptions, exportPortableBackup } from './PortableBackupService'
import { isNativeTauriRuntime, RESTORE_COMMITTED_SETTING_ID } from './restoreReconciliation'

const logger = loggerService.withContext('BackupService')
const ZOTERO_8_USER_AGENT = 'Zotero/8.0'
const LEGACY_PERSIST_KEY = 'persist:cherry-studio'
const MAX_BACKUP_JSON_BYTES = 512 * 1024 * 1024

// 重试删除WebDAV文件的辅助函数
async function deleteWebdavFileWithRetry(fileName: string, webdavConfig: WebDavConfig, maxRetries = 3) {
  let lastError: Error | null = null

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      await window.api.backup.deleteWebdavFile(fileName, webdavConfig)
      logger.verbose(`Successfully deleted old backup file: ${fileName} (attempt ${attempt})`)
      return true
    } catch (error: any) {
      lastError = error
      logger.warn(`Delete attempt ${attempt}/${maxRetries} failed for ${fileName}:`, error.message)

      // 如果不是最后一次尝试，等待一段时间再重试
      if (attempt < maxRetries) {
        const delay = attempt * 1000 + Math.random() * 1000 // 1-2秒的随机延迟
        await new Promise((resolve) => setTimeout(resolve, delay))
      }
    }
  }

  logger.error(`Failed to delete old backup file after ${maxRetries} attempts: ${fileName}`, lastError)
  return false
}

const getWebdavUserAgent = () => (store.getState().settings.webdavUseZoteroAgent ? ZOTERO_8_USER_AGENT : undefined)

const toPortablePath = (value: string) => value.replace(/\\/g, '/')

const getBackupFilesRoot = async () => {
  const runtimeFilesPath = store.getState().runtime.filesPath
  if (runtimeFilesPath) {
    return toPortablePath(runtimeFilesPath).replace(/\/+$/, '')
  }

  const appInfo = await window.api.getAppInfo()
  return toPortablePath(appInfo.filesPath).replace(/\/+$/, '')
}

const normalizeBackupFilePath = (file: any, filesRoot: string) => {
  if (!file || typeof file !== 'object' || !file.path || typeof file.path !== 'string') {
    return file
  }

  if (file.path.startsWith('memory://')) {
    return file
  }

  const storedName =
    typeof file.id === 'string' && typeof file.ext === 'string' && file.id
      ? `${file.id}${file.ext}`
      : toPortablePath(file.path).split('/').pop() || file.name

  if (!storedName) {
    return file
  }

  return {
    ...file,
    path: `${filesRoot}/${storedName}`
  }
}

const normalizeBackupImagePath = (imagePath: string, filesRoot: string) => {
  if (!imagePath || imagePath.startsWith('memory://') || /^https?:\/\//i.test(imagePath)) {
    return imagePath
  }

  const normalized = imagePath.replace(/^file:\/\//i, '')
  const fileName = toPortablePath(normalized).split('/').pop()
  if (!fileName) {
    return imagePath
  }

  return `${filesRoot}/${fileName}`
}

const normalizeBackupTopic = (topic: any, filesRoot: string) => {
  if (!topic || !Array.isArray(topic.messages)) {
    return topic
  }

  return {
    ...topic,
    messages: topic.messages.map((message: any) => ({
      ...message,
      files: Array.isArray(message.files)
        ? message.files.map((file: any) => normalizeBackupFilePath(file, filesRoot))
        : message.files,
      images: Array.isArray(message.images)
        ? message.images.map((image: string) => normalizeBackupImagePath(image, filesRoot))
        : message.images
    }))
  }
}

const normalizeBackupMessageBlock = (block: any, filesRoot: string) => {
  if (!block || typeof block !== 'object') {
    return block
  }

  if (block.file) {
    return {
      ...block,
      file: normalizeBackupFilePath(block.file, filesRoot)
    }
  }

  return block
}

const normalizeBackupDatabase = async (backup: Record<string, any>) => {
  const filesRoot = await getBackupFilesRoot()
  const normalizedBackup = { ...backup }

  if (Array.isArray(normalizedBackup.files)) {
    normalizedBackup.files = normalizedBackup.files.map((file: any) => normalizeBackupFilePath(file, filesRoot))
  }

  if (Array.isArray(normalizedBackup.topics)) {
    normalizedBackup.topics = normalizedBackup.topics.map((topic: any) => normalizeBackupTopic(topic, filesRoot))
  }

  if (Array.isArray(normalizedBackup.message_blocks)) {
    normalizedBackup.message_blocks = normalizedBackup.message_blocks.map((block: any) =>
      normalizeBackupMessageBlock(block, filesRoot)
    )
  }

  if (Array.isArray(normalizedBackup.settings)) {
    normalizedBackup.settings = normalizedBackup.settings.filter(
      (entry: any) => entry?.id !== RESTORE_COMMITTED_SETTING_ID
    )
  }

  return normalizedBackup
}

export async function backup(skipBackupFile: boolean, options: BackupOptions = {}) {
  const filename = ensureBackupFileName(`lich13studio.${dayjs().format('YYYYMMDDHHmm')}`)
  if ((window as any).__TAURI__) {
    const saved = await exportPortableBackup(filename, skipBackupFile, options)
    if (saved) window.toast.success(i18n.t('message.backup.success'))
    return
  }
  const selectFolder = await window.api.file.selectFolder()
  if (selectFolder) {
    // Use direct backup method - copy IndexedDB/LocalStorage directories directly
    await window.api.backup.backup(filename, selectFolder, skipBackupFile)
    window.toast.success(i18n.t('message.backup.success'))
  }
}

function unwrapExtractedBackup(raw: unknown): { payload: string; restoreId: string | null } {
  if (typeof raw === 'string') {
    return { payload: raw, restoreId: null }
  }
  if (raw && typeof raw === 'object' && typeof (raw as { payload?: unknown }).payload === 'string') {
    const rawId = (raw as { restoreId?: unknown }).restoreId
    return {
      payload: (raw as { payload: string }).payload,
      restoreId: typeof rawId === 'string' && rawId.trim() ? rawId.trim() : null
    }
  }
  throw new Error('Invalid backup data')
}

export async function restore() {
  const notificationService = NotificationService.getInstance()

  if (
    isNativeTauriRuntime() &&
    !runtimeCapabilities.android &&
    typeof window.api?.backup?.pickBackupFile === 'function' &&
    typeof window.api?.backup?.restoreFromPath === 'function'
  ) {
    const pickedPath = await window.api.backup.pickBackupFile()
    if (!pickedPath) return
    let unpackedRestoreId: string | null = null
    let handedOffToHandleData = false
    try {
      const restoreData = await window.api.backup.restoreFromPath(pickedPath)
      if (restoreData !== undefined && restoreData !== null) {
        const unwrapped = unwrapExtractedBackup(restoreData)
        unpackedRestoreId = unwrapped.restoreId
        const data = JSON.parse(unwrapped.payload)
        handedOffToHandleData = true
        await handleData(data, { restoreId: unpackedRestoreId })
      } else {
        void notificationService.send({
          id: uuid(),
          type: 'success',
          title: i18n.t('common.success'),
          message: i18n.t('message.restore.success'),
          silent: false,
          timestamp: Date.now(),
          source: 'backup',
          channel: 'system'
        })
        return
      }

      void notificationService.send({
        id: uuid(),
        type: 'success',
        title: i18n.t('common.success'),
        message: i18n.t('message.restore.success'),
        silent: false,
        timestamp: Date.now(),
        source: 'backup',
        channel: 'system'
      })
    } catch (error) {
      if (!handedOffToHandleData && unpackedRestoreId && isNativeTauriRuntime()) {
        await invoke('finish_backup_restore', { commit: false, restoreId: unpackedRestoreId }).catch((rollbackErr) =>
          logger.warn('Failed to clean up staged restore after desktop picker error:', rollbackErr as Error)
        )
      }
      if (error instanceof Error && error.name === 'AbortError') return
      logger.error('restore: Error restoring backup file:', error as Error)
      window.modal.error({
        title: i18n.t('error.backup.file_format'),
        content: error instanceof Error ? error.message : String(error),
        centered: true
      })
    }
    return
  }

  let file: Awaited<ReturnType<typeof window.api.file.open>>
  try {
    file = await window.api.file.open({
      filters: [{ name: '备份文件', extensions: ['bak', 'zip', 'json', 'lich13backup'] }]
    })
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') return
    logger.error('restore: Error opening backup file:', error as Error)
    window.modal.error({
      title: i18n.t('error.backup.file_format'),
      content: error instanceof Error ? error.message : String(error),
      centered: true
    })
    return
  }

  if (file) {
    let unpackedRestoreId: string | null = null
    let handedOffToHandleData = false
    const pickedPath = file.filePath || file.path
    try {
      // zip backup file
      if (/\.(zip|lich13backup)$/i.test(file.fileName)) {
        const restoreData = await window.api.backup.restore(file.filePath)

        // Direct backup format returns void (app needs to relaunch)
        // Legacy format returns JSON string or { payload, restoreId } that needs to be processed
        if (restoreData !== undefined && restoreData !== null) {
          const unwrapped = unwrapExtractedBackup(restoreData)
          unpackedRestoreId = unwrapped.restoreId
          const data = JSON.parse(unwrapped.payload)
          handedOffToHandleData = true
          await handleData(data, { restoreId: unpackedRestoreId })
        } else {
          // Direct backup was restored, app will relaunch
          void notificationService.send({
            id: uuid(),
            type: 'success',
            title: i18n.t('common.success'),
            message: i18n.t('message.restore.success'),
            silent: false,
            timestamp: Date.now(),
            source: 'backup',
            channel: 'system'
          })
          // App will relaunch automatically
          return
        }
      } else {
        // Legacy .bak format
        if (typeof file.size === 'number' && file.size > MAX_BACKUP_JSON_BYTES) {
          throw new Error('Backup file exceeds maximum supported size (512 MiB)')
        }
        const data = JSON.parse(await window.api.zip.decompress(file.content))
        handedOffToHandleData = true
        await handleData(data)
      }

      void notificationService.send({
        id: uuid(),
        type: 'success',
        title: i18n.t('common.success'),
        message: i18n.t('message.restore.success'),
        silent: false,
        timestamp: Date.now(),
        source: 'backup',
        channel: 'system'
      })
    } catch (error) {
      if (!handedOffToHandleData && unpackedRestoreId && isNativeTauriRuntime()) {
        await invoke('finish_backup_restore', { commit: false, restoreId: unpackedRestoreId }).catch((rollbackErr) =>
          logger.warn('Failed to roll back staged backup restore:', rollbackErr as Error)
        )
      }
      if (error instanceof Error && error.name === 'AbortError') return
      logger.error('restore: Error restoring backup file:', error as Error)
      window.modal.error({
        title: i18n.t('error.backup.file_format'),
        content: error instanceof Error ? error.message : String(error),
        centered: true
      })
    } finally {
      if (typeof pickedPath === 'string' && pickedPath.startsWith('memory://')) {
        await window.api?.file
          ?.delete?.(pickedPath)
          .catch((cleanupErr) => logger.warn('Failed to clean up temporary memory backup file:', cleanupErr as Error))
      }
    }
  }
}

export async function reset() {
  window.modal.confirm({
    title: i18n.t('common.warning'),
    content: i18n.t('message.reset.confirm.content'),
    centered: true,
    okButtonProps: {
      danger: true
    },
    onOk: async () => {
      window.modal.confirm({
        title: i18n.t('message.reset.double.confirm.title'),
        content: i18n.t('message.reset.double.confirm.content'),
        centered: true,
        onOk: async () => {
          persistor.pause()
          await persistor.flush()
          localStorage.clear()
          await clearDatabase()
          await Dexie.delete('lich13studio-model-catalog-cache').catch(() => {})
          await window.api.resetData()
          window.toast.success(i18n.t('message.reset.success'))
          setTimeout(() => window.api.relaunchApp(), 1000)
        }
      })
    }
  })
}

// 备份到 webdav
/**
 * @param showMessage
 * @param customFileName
 * @param autoBackupProcess
 * if call in auto backup process, not show any message, any error will be thrown
 */
export async function backupToWebdav({
  showMessage = false,
  customFileName = '',
  autoBackupProcess = false,
  maxUploadAttempts
}: {
  showMessage?: boolean
  customFileName?: string
  autoBackupProcess?: boolean
  maxUploadAttempts?: number
} = {}): Promise<boolean> {
  const notificationService = NotificationService.getInstance()
  if (isManualBackupRunning) {
    logger.verbose('Manual backup already in progress')
    return false
  }
  // force set showMessage to false when auto backup process
  if (autoBackupProcess) {
    showMessage = false
  }

  isManualBackupRunning = true

  store.dispatch(setWebDAVSyncState({ syncing: true, lastSyncError: null }))

  const {
    webdavHost,
    webdavUser,
    webdavPass,
    webdavPath,
    webdavMaxBackups,
    webdavSkipBackupFile,
    webdavDisableStream
  } = store.getState().settings
  const userAgent = getWebdavUserAgent()
  let systemType = 'unknown'
  let deviceName = 'unknown'
  try {
    systemType = (await window.api.system.getDeviceType()) || 'unknown'
    deviceName = (await window.api.system.getHostname()) || 'unknown'
  } catch (error) {
    logger.error('Failed to get device name or system type:', error as Error)
  }
  const finalFileName = ensureBackupFileName(customFileName, buildDefaultBackupFileName(deviceName, systemType))
  const maxBackups = Number(webdavMaxBackups) || 0
  const webdavConfig: WebDavConfig & { maxUploadAttempts?: number } = {
    webdavHost,
    webdavUser,
    webdavPass,
    webdavPath,
    fileName: finalFileName,
    skipBackupFile: webdavSkipBackupFile,
    disableStream: webdavDisableStream,
    userAgent,
    ...(typeof maxUploadAttempts === 'number' ? { maxUploadAttempts } : {})
  }

  // 上传文件 - Use direct backup method (copy IndexedDB/LocalStorage directories)
  try {
    const success = await window.api.backup.backupToWebdav(webdavConfig)
    if (success) {
      store.dispatch(
        setWebDAVSyncState({
          lastSyncError: null
        })
      )
      void notificationService.send({
        id: uuid(),
        type: 'success',
        title: i18n.t('common.success'),
        message: i18n.t('message.backup.success'),
        silent: false,
        timestamp: Date.now(),
        source: 'backup',
        channel: 'system'
      })
      showMessage && window.toast.success(i18n.t('message.backup.success'))

      // 清理旧备份文件
      if (maxBackups > 0) {
        try {
          // 获取所有备份文件
          const files = await window.api.backup.listWebdavFiles({
            webdavHost,
            webdavUser,
            webdavPass,
            webdavPath,
            userAgent
          })

          // 筛选当前设备的备份文件
          const currentDeviceFiles = files
            .filter((file) => isBackupOwnedByDevice(file.fileName, deviceName, systemType))
            .sort((a, b) => dayjs(b.modifiedTime).valueOf() - dayjs(a.modifiedTime).valueOf())

          // 如果当前设备的备份文件数量超过最大保留数量，删除最旧的文件
          if (currentDeviceFiles.length > maxBackups) {
            // 文件已按修改时间降序排序，所以最旧的文件在末尾
            const filesToDelete = currentDeviceFiles.slice(maxBackups)

            logger.verbose(`Cleaning up ${filesToDelete.length} old backup files`)

            // 串行删除文件，避免并发请求导致的问题
            for (let i = 0; i < filesToDelete.length; i++) {
              const file = filesToDelete[i]
              await deleteWebdavFileWithRetry(file.fileName, {
                webdavHost,
                webdavUser,
                webdavPass,
                webdavPath,
                userAgent
              })

              // 在删除操作之间添加短暂延迟，避免请求过于频繁
              if (i < filesToDelete.length - 1) {
                await new Promise((resolve) => setTimeout(resolve, 500))
              }
            }
          }
        } catch (error) {
          logger.error('Failed to clean up old backup files:', error as Error)
        }
      }
      return true
    } else {
      // if auto backup process, throw error
      if (autoBackupProcess) {
        throw new Error(i18n.t('message.backup.failed'))
      }

      store.dispatch(setWebDAVSyncState({ lastSyncError: 'Backup failed' }))
      showMessage && window.toast.error(i18n.t('message.backup.failed'))
      return false
    }
  } catch (error: any) {
    // if auto backup process, throw error
    if (autoBackupProcess) {
      throw error
    }
    void notificationService.send({
      id: uuid(),
      type: 'error',
      title: i18n.t('message.backup.failed'),
      message: error.message,
      silent: false,
      timestamp: Date.now(),
      source: 'backup',
      channel: 'system'
    })
    store.dispatch(setWebDAVSyncState({ lastSyncError: error.message }))
    showMessage && window.toast.error(i18n.t('message.backup.failed'))
    logger.error('[Backup] backupToWebdav: Error uploading file to WebDAV:', error)
    throw error
  } finally {
    if (!autoBackupProcess) {
      store.dispatch(
        setWebDAVSyncState({
          lastSyncTime: Date.now(),
          syncing: false
        })
      )
    }
    isManualBackupRunning = false
  }
}

// 从 webdav 恢复
export async function restoreFromWebdav(fileName?: string) {
  const { webdavHost, webdavUser, webdavPass, webdavPath } = store.getState().settings
  const userAgent = getWebdavUserAgent()
  let restoreResult: unknown = ''

  try {
    restoreResult = await window.api.backup.restoreFromWebdav({
      webdavHost,
      webdavUser,
      webdavPass,
      webdavPath,
      fileName,
      userAgent
    })
  } catch (error: any) {
    logger.error('[Backup] restoreFromWebdav: Error downloading file from WebDAV:', error)
    window.modal.error({
      title: i18n.t('message.restore.failed'),
      content: error.message
    })
    return
  }

  // Direct backup format (version 6+) returns undefined - app needs to relaunch
  if (restoreResult === undefined || restoreResult === null) {
    logger.info('[WebDAVBackup] Direct backup restored, app will restart')
    return
  }

  // Legacy backup format (version <= 5) returns JSON string or { payload, restoreId }
  let unpackedRestoreId: string | null = null
  let handedOffToHandleData = false
  try {
    const unwrapped = unwrapExtractedBackup(restoreResult)
    unpackedRestoreId = unwrapped.restoreId
    const parsed = JSON.parse(unwrapped.payload)
    handedOffToHandleData = true
    await handleData(parsed, { restoreId: unpackedRestoreId })
  } catch (error) {
    if (!handedOffToHandleData && unpackedRestoreId && isNativeTauriRuntime()) {
      await invoke('finish_backup_restore', { commit: false, restoreId: unpackedRestoreId }).catch((rollbackErr) =>
        logger.warn('Failed to roll back staged WebDAV backup restore:', rollbackErr as Error)
      )
    }
    logger.error('[Backup] Error downloading file from WebDAV:', error as Error)
    window.toast.error(i18n.t('error.backup.file_format'))
  }
}

let isManualBackupRunning = false

// 为每种备份类型维护独立的状态
let webdavAutoSyncStarted = false
let webdavSyncTimeout: NodeJS.Timeout | null = null
let isWebdavAutoBackupRunning = false

let localAutoSyncStarted = false
let localSyncTimeout: NodeJS.Timeout | null = null
let isLocalAutoBackupRunning = false

type BackupType = 'webdav' | 'local'

export function startAutoSync(immediate = false, type?: BackupType) {
  if (runtimeCapabilities.android && type === 'local') return
  // 如果没有指定类型，启动所有配置的自动同步
  if (!type) {
    const settings = store.getState().settings
    const { webdavAutoSync, webdavHost, localBackupAutoSync } = settings

    if (webdavAutoSync && webdavHost) {
      startAutoSync(immediate, 'webdav')
    }
    if (localBackupAutoSync && !runtimeCapabilities.android) {
      startAutoSync(immediate, 'local')
    }
    return
  }

  // 根据类型启动特定的自动同步
  if (type === 'webdav') {
    if (webdavAutoSyncStarted) {
      return
    }

    const settings = store.getState().settings
    const { webdavAutoSync, webdavHost } = settings

    if (!webdavAutoSync || !webdavHost) {
      logger.info('[WebdavAutoSync] Invalid sync settings, auto sync disabled')
      return
    }

    stopAutoSync('webdav')
    webdavAutoSyncStarted = true
    scheduleNextBackup(immediate ? 'immediate' : 'fromLastSyncTime', 'webdav')
  } else if (type === 'local') {
    if (localAutoSyncStarted) {
      return
    }

    const settings = store.getState().settings
    const { localBackupAutoSync } = settings

    if (!localBackupAutoSync) {
      logger.verbose('Invalid sync settings, auto sync disabled')
      return
    }

    stopAutoSync('local')
    localAutoSyncStarted = true
    scheduleNextBackup(immediate ? 'immediate' : 'fromLastSyncTime', 'local')
  }

  function scheduleNextBackup(scheduleType: 'immediate' | 'fromLastSyncTime' | 'fromNow', backupType: BackupType) {
    let syncInterval: number
    let lastSyncTime: number | undefined
    let logPrefix: string

    // 根据备份类型获取相应的配置和状态
    const settings = store.getState().settings
    const backup = store.getState().backup

    if (backupType === 'webdav') {
      if (webdavSyncTimeout) {
        clearTimeout(webdavSyncTimeout)
        webdavSyncTimeout = null
      }
      syncInterval = settings.webdavSyncInterval
      lastSyncTime = backup.webdavSync?.lastSyncTime || undefined
      logPrefix = '[WebdavAutoSync]'
    } else if (backupType === 'local') {
      if (localSyncTimeout) {
        clearTimeout(localSyncTimeout)
        localSyncTimeout = null
      }
      syncInterval = settings.localBackupSyncInterval
      lastSyncTime = backup.localBackupSync?.lastSyncTime || undefined
      logPrefix = '[LocalAutoSync]'
    } else {
      return
    }

    if (!syncInterval || syncInterval <= 0) {
      logger.verbose(`${logPrefix} Invalid sync interval, auto sync disabled`)
      stopAutoSync(backupType)
      return
    }

    const requiredInterval = syncInterval * 60 * 1000
    let timeUntilNextSync = 1000

    switch (scheduleType) {
      case 'fromLastSyncTime':
        timeUntilNextSync = Math.max(1000, (lastSyncTime || 0) + requiredInterval - Date.now())
        break
      case 'fromNow':
        timeUntilNextSync = requiredInterval
        break
    }

    const timeout = setTimeout(() => performAutoBackup(backupType), timeUntilNextSync)

    // 保存对应类型的 timeout
    if (backupType === 'webdav') {
      webdavSyncTimeout = timeout
    } else if (backupType === 'local') {
      localSyncTimeout = timeout
    }

    logger.verbose(
      `${logPrefix} Next sync scheduled in ${Math.floor(timeUntilNextSync / 1000 / 60)} minutes ${Math.floor(
        (timeUntilNextSync / 1000) % 60
      )} seconds`
    )
  }

  async function performAutoBackup(backupType: BackupType) {
    let isRunning: boolean
    let logPrefix: string

    if (backupType === 'webdav') {
      isRunning = isWebdavAutoBackupRunning
      logPrefix = '[WebdavAutoSync]'
    } else if (backupType === 'local') {
      isRunning = isLocalAutoBackupRunning
      logPrefix = '[LocalAutoSync]'
    } else {
      return
    }

    if (isRunning || isManualBackupRunning) {
      logger.verbose(`${logPrefix} Backup already in progress, rescheduling`)
      scheduleNextBackup('fromNow', backupType)
      return
    }

    // Check if any topic is currently streaming/loading
    const state = store.getState()
    const anyTopicLoading = Object.values(state.messages.loadingByTopic).some((loading) => loading === true)

    if (anyTopicLoading) {
      logger.info(`${logPrefix} Streaming in progress, deferring backup`)
      scheduleNextBackup('fromNow', backupType)
      return
    }

    // 设置运行状态
    if (backupType === 'webdav') {
      isWebdavAutoBackupRunning = true
    } else if (backupType === 'local') {
      isLocalAutoBackupRunning = true
    }

    const nativeWebdavRetry = backupType === 'webdav' && isNativeTauriRuntime()
    const maxRetries = nativeWebdavRetry ? 1 : 4
    let retryCount = 0

    try {
      while (retryCount < maxRetries) {
        try {
          logger.verbose(`${logPrefix} Starting auto backup... (attempt ${retryCount + 1}/${maxRetries})`)

          if (backupType === 'webdav') {
            await backupToWebdav({
              autoBackupProcess: true,
              ...(nativeWebdavRetry ? { maxUploadAttempts: 4 } : {})
            })
            store.dispatch(
              setWebDAVSyncState({
                lastSyncError: null,
                lastSyncTime: Date.now(),
                syncing: false
              })
            )
          } else if (backupType === 'local') {
            await backupToLocal({ autoBackupProcess: true })
            store.dispatch(
              setLocalBackupSyncState({
                lastSyncError: null,
                lastSyncTime: Date.now(),
                syncing: false
              })
            )
          }

          const stillEnabled =
            backupType === 'webdav'
              ? webdavAutoSyncStarted && isWebdavAutoBackupRunning
              : localAutoSyncStarted && isLocalAutoBackupRunning

          // 重置运行状态
          if (backupType === 'webdav') {
            isWebdavAutoBackupRunning = false
          } else if (backupType === 'local') {
            isLocalAutoBackupRunning = false
          }

          if (stillEnabled) {
            scheduleNextBackup('fromNow', backupType)
          }
          break
        } catch (error: any) {
          const stillEnabled =
            backupType === 'webdav'
              ? webdavAutoSyncStarted && isWebdavAutoBackupRunning
              : localAutoSyncStarted && isLocalAutoBackupRunning
          if (!stillEnabled) {
            logger.info(`${logPrefix} auto backup cancelled by user, exit`)
            break
          }

          retryCount++
          if (retryCount === maxRetries) {
            logger.error(`${logPrefix} Auto backup failed after all retries:`, error)

            if (backupType === 'webdav') {
              store.dispatch(
                setWebDAVSyncState({
                  lastSyncError: 'Auto backup failed',
                  lastSyncTime: Date.now(),
                  syncing: false
                })
              )
            } else if (backupType === 'local') {
              store.dispatch(
                setLocalBackupSyncState({
                  lastSyncError: 'Auto backup failed',
                  lastSyncTime: Date.now(),
                  syncing: false
                })
              )
            }

            await window.modal.error({
              title: i18n.t('message.backup.failed'),
              content: `${logPrefix} ${new Date().toLocaleString()} ` + (error?.message ?? String(error))
            })

            const rescheduleEnabled = backupType === 'webdav' ? webdavAutoSyncStarted : localAutoSyncStarted
            if (rescheduleEnabled) {
              scheduleNextBackup('fromNow', backupType)
            }

            // 重置运行状态
            if (backupType === 'webdav') {
              isWebdavAutoBackupRunning = false
            } else if (backupType === 'local') {
              isLocalAutoBackupRunning = false
            }
          } else {
            const backoffDelay = Math.pow(2, retryCount - 1) * 10000 - 3000
            logger.warn(`${logPrefix} Failed, retry ${retryCount}/${maxRetries} after ${backoffDelay / 1000}s`)

            await new Promise((resolve) => setTimeout(resolve, backoffDelay))

            // 检查是否被用户停止
            const currentRunning = backupType === 'webdav' ? isWebdavAutoBackupRunning : isLocalAutoBackupRunning

            if (!currentRunning) {
              logger.info(`${logPrefix} retry cancelled by user, exit`)
              if (backupType === 'webdav') {
                store.dispatch(setWebDAVSyncState({ syncing: false }))
              } else {
                store.dispatch(setLocalBackupSyncState({ syncing: false }))
              }
              break
            }
          }
        }
      }
    } finally {
      if (backupType === 'webdav') {
        isWebdavAutoBackupRunning = false
        store.dispatch(setWebDAVSyncState({ syncing: false }))
      } else if (backupType === 'local') {
        isLocalAutoBackupRunning = false
        store.dispatch(setLocalBackupSyncState({ syncing: false }))
      }
    }
  }
}

export function stopAutoSync(type?: BackupType) {
  // 如果没有指定类型，停止所有自动同步
  if (!type) {
    stopAutoSync('webdav')
    stopAutoSync('local')
    return
  }

  if (type === 'webdav') {
    if (webdavSyncTimeout) {
      logger.info('[WebdavAutoSync] Stopping auto sync')
      clearTimeout(webdavSyncTimeout)
      webdavSyncTimeout = null
    }
    if (isWebdavAutoBackupRunning) {
      store.dispatch(setWebDAVSyncState({ syncing: false }))
    }
    isWebdavAutoBackupRunning = false
    webdavAutoSyncStarted = false
  } else if (type === 'local') {
    if (localSyncTimeout) {
      logger.info('[LocalAutoSync] Stopping auto sync')
      clearTimeout(localSyncTimeout)
      localSyncTimeout = null
    }
    if (isLocalAutoBackupRunning) {
      store.dispatch(setLocalBackupSyncState({ syncing: false }))
    }
    isLocalAutoBackupRunning = false
    localAutoSyncStarted = false
  }
}

/************************************* Backup Utils ************************************** */
export async function handleData(data: Record<string, any>, options?: { restoreId?: string | null }) {
  const native = isNativeTauriRuntime()
  const pendingRestoreId =
    native && typeof options?.restoreId === 'string' && options.restoreId.trim() ? options.restoreId.trim() : null
  const finishFiles = async (commit: boolean) => {
    if (native && pendingRestoreId) {
      await invoke('finish_backup_restore', { commit, restoreId: pendingRestoreId })
    }
  }
  let previousState: string | null = null
  let paused = false
  let stateWritten = false
  const writeState = async (value: string | null) => {
    if (value === null) {
      if (credentialStorageEnabled) await mobilePersistStorage.removeItem(LEGACY_PERSIST_KEY)
      else localStorage.removeItem(LEGACY_PERSIST_KEY)
    } else if (credentialStorageEnabled) await mobilePersistStorage.setItem(LEGACY_PERSIST_KEY, value)
    else localStorage.setItem(LEGACY_PERSIST_KEY, value)
  }
  try {
    const { validatePortableBackup } = await import('./portableBackupValidation')
    validatePortableBackup(
      data,
      db.tables.map((table) => table.name)
    )
    const restoredState = sanitizePersistedState(data.localStorage[LEGACY_PERSIST_KEY])
    const tables: Record<string, any[]> = data.version === 1 ? { topics: [], settings: [] } : { ...data.indexedDB }
    if (data.version === 1) {
      for (const { key, value } of data.indexedDB) {
        if (key.startsWith('topic:')) tables.topics.push({ id: value.id, messages: value.messages })
        if (key === 'image://avatar') tables.settings.push({ id: key, value })
      }
    }
    delete tables.notes_tree
    const normalized = await normalizeBackupDatabase(tables)
    persistor.pause()
    paused = true
    await persistor.flush()
    previousState = credentialStorageEnabled
      ? await mobilePersistStorage.getItem(LEGACY_PERSIST_KEY)
      : localStorage.getItem(LEGACY_PERSIST_KEY)
    await db.transaction('rw', db.tables, async (tx) => {
      for (const table of db.tables) await table.clear()
      for (const [name, rows] of Object.entries(normalized)) await db.table(name).bulkAdd(rows)
      if (data.version === 3) {
        await db.table('message_blocks').clear()
        await upgradeToV7(tx)
      }
      if (data.version === 4) await upgradeToV8(tx)
      if (pendingRestoreId) {
        await db.settings.put({ id: RESTORE_COMMITTED_SETTING_ID, value: pendingRestoreId })
      }
      // Keep the database transaction alive until Keystore/persistent state is committed.
      await Dexie.waitFor(writeState(restoredState))
      stateWritten = true
    })
    if (pendingRestoreId) {
      let stagingCleaned = false
      await finishFiles(true)
        .then(() => {
          stagingCleaned = true
        })
        .catch(() => logger.warn('Restored data is committed; staging cleanup remains pending'))
      if (stagingCleaned) {
        await db.settings.delete(RESTORE_COMMITTED_SETTING_ID).catch(() => {})
      }
    }
    window.toast.success(i18n.t('message.restore.success'))
    setTimeout(() => window.api.relaunchApp(), 1000)
  } catch (error) {
    if (stateWritten) await writeState(previousState)
    await finishFiles(false).catch((rollbackError) =>
      logger.error('Failed to roll back staged restore files:', rollbackError as Error)
    )
    if (paused) persistor.persist()
    throw error
  }
}

async function clearDatabase() {
  const storeNames = db.tables.map((table) => table.name)

  await db.transaction('rw', db.tables, async () => {
    for (const storeName of storeNames) {
      await db[storeName].clear()
    }
  })
}

/**
 * Backup to local directory
 */
export async function backupToLocal({
  showMessage = false,
  customFileName = '',
  autoBackupProcess = false
}: {
  showMessage?: boolean
  customFileName?: string
  autoBackupProcess?: boolean
} = {}) {
  const notificationService = NotificationService.getInstance()
  if (isManualBackupRunning) {
    logger.verbose('Manual backup already in progress')
    return
  }
  // force set showMessage to false when auto backup process
  if (autoBackupProcess) {
    showMessage = false
  }

  isManualBackupRunning = true

  store.dispatch(setLocalBackupSyncState({ syncing: true, lastSyncError: null }))

  const {
    localBackupDir: localBackupDirSetting,
    localBackupMaxBackups,
    localBackupSkipBackupFile
  } = store.getState().settings
  const localBackupDir = await window.api.resolvePath(localBackupDirSetting)
  let systemType = 'unknown'
  let deviceName = 'unknown'
  try {
    systemType = (await window.api.system.getDeviceType()) || 'unknown'
    deviceName = (await window.api.system.getHostname()) || 'unknown'
  } catch (error) {
    logger.error('Failed to get device name or system type:', error as Error)
  }
  const finalFileName = ensureBackupFileName(customFileName, buildDefaultBackupFileName(deviceName, systemType))
  const maxBackups = Number(localBackupMaxBackups) || 0

  try {
    // Use direct backup method (copy IndexedDB/LocalStorage directories)
    const result = await window.api.backup.backupToLocalDir(finalFileName, {
      localBackupDir,
      skipBackupFile: localBackupSkipBackupFile
    })

    if (result) {
      store.dispatch(
        setLocalBackupSyncState({
          lastSyncError: null
        })
      )

      if (showMessage) {
        void notificationService.send({
          id: uuid(),
          type: 'success',
          title: i18n.t('common.success'),
          message: i18n.t('message.backup.success'),
          silent: false,
          timestamp: Date.now(),
          source: 'backup',
          channel: 'system'
        })
      }

      // Clean up old backups if maxBackups is set
      if (maxBackups > 0) {
        try {
          // Get all backup files
          const files = await window.api.backup.listLocalBackupFiles(localBackupDir)

          // Filter backups for current device
          const currentDeviceFiles = files.filter((file) =>
            isBackupOwnedByDevice(file.fileName, deviceName, systemType)
          )

          if (currentDeviceFiles.length > maxBackups) {
            // Sort by modified time (oldest first)
            const filesToDelete = currentDeviceFiles
              .sort((a, b) => new Date(a.modifiedTime).getTime() - new Date(b.modifiedTime).getTime())
              .slice(0, currentDeviceFiles.length - maxBackups)

            // Delete older backups
            for (const file of filesToDelete) {
              logger.verbose(`[LocalBackup] Deleting old backup: ${file.fileName}`)
              await window.api.backup.deleteLocalBackupFile(file.fileName, localBackupDir)
            }
          }
        } catch (error) {
          logger.error('[LocalBackup] Failed to clean up old backups:', error as Error)
        }
      }
    } else {
      if (autoBackupProcess) {
        throw new Error(i18n.t('message.backup.failed'))
      }

      store.dispatch(
        setLocalBackupSyncState({
          lastSyncError: 'Backup failed'
        })
      )

      if (showMessage) {
        window.modal.error({
          title: i18n.t('message.backup.failed'),
          content: 'Backup failed'
        })
      }
    }

    return result
  } catch (error: any) {
    if (autoBackupProcess) {
      throw error
    }

    logger.error('[LocalBackup] Backup failed:', error)

    store.dispatch(
      setLocalBackupSyncState({
        lastSyncError: error.message || 'Unknown error'
      })
    )

    if (showMessage) {
      window.modal.error({
        title: i18n.t('message.backup.failed'),
        content: error.message || 'Unknown error'
      })
    }

    throw error
  } finally {
    if (!autoBackupProcess) {
      store.dispatch(
        setLocalBackupSyncState({
          lastSyncTime: Date.now(),
          syncing: false
        })
      )
    }
    isManualBackupRunning = false
  }
}

export async function restoreFromLocal(fileName: string) {
  let unpackedRestoreId: string | null = null
  let handedOffToHandleData = false
  try {
    const { localBackupDir: localBackupDirSetting } = store.getState().settings
    const localBackupDir = await window.api.resolvePath(localBackupDirSetting)
    const restoreData = await window.api.backup.restoreFromLocalBackup(fileName, localBackupDir)

    // Direct backup format (version 6+) returns undefined - app needs to relaunch
    if (restoreData === undefined || restoreData === null) {
      logger.info('[LocalBackup] Direct backup restored, app will restart')
      return true
    }

    // Legacy backup format (version <= 5) returns JSON string or { payload, restoreId }
    const unwrapped = unwrapExtractedBackup(restoreData)
    unpackedRestoreId = unwrapped.restoreId
    const data = JSON.parse(unwrapped.payload)
    handedOffToHandleData = true
    await handleData(data, { restoreId: unpackedRestoreId })

    return true
  } catch (error) {
    if (!handedOffToHandleData && unpackedRestoreId && isNativeTauriRuntime()) {
      await invoke('finish_backup_restore', { commit: false, restoreId: unpackedRestoreId }).catch((rollbackErr) =>
        logger.warn('Failed to roll back staged WebDAV backup restore:', rollbackErr as Error)
      )
    }
    if (error instanceof Error && error.name === 'AbortError') {
      return false
    }
    logger.error('[LocalBackup] Restore failed:', error as Error)
    window.toast.error(i18n.t('error.backup.file_format'))
    throw error
  }
}
