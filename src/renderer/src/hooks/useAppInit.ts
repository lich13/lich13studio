import { loggerService } from '@logger'
import { isMac } from '@renderer/config/constant'
import { useTheme } from '@renderer/context/ThemeProvider'
import db from '@renderer/databases'
import i18n, { setDayjsLocale } from '@renderer/i18n'
import { notifyLatestReleaseIfAvailable } from '@renderer/services/appUpdateNotification'
import { handleSaveData, useAppDispatch } from '@renderer/store'
import { setAvatar, setFilesPath } from '@renderer/store/runtime'
import { runAsyncFunction } from '@renderer/utils'
import { checkDataLimit } from '@renderer/utils/dataLimit'
import { useEffect } from 'react'

import { getMainProcessSettingUpdates } from './settingsSync'
import useFullScreenNotice from './useFullScreenNotice'
import { useSettings } from './useSettings'

const logger = loggerService.withContext('useAppInit')

export function useAppInit() {
  const dispatch = useAppDispatch()
  const { language, windowStyle, autoCheckUpdate, launchToTray, tray, trayOnClose } = useSettings()
  const { theme } = useTheme()

  useEffect(() => {
    void import('@renderer/init')
  }, [])

  useEffect(() => {
    return window.api.onSaveData(async () => {
      await handleSaveData()
    })
  }, [])

  useFullScreenNotice()

  useEffect(() => {
    if (!window.__LICH13_TAURI_SHIM__) {
      return
    }

    void runAsyncFunction(async () => {
      for (const [key, value] of getMainProcessSettingUpdates({ launchToTray, tray, trayOnClose })) {
        await window.api.config.set(key, value, true)
      }
    }).catch((error) => {
      logger.warn('Failed to sync Tauri background settings', error as Error)
    })
  }, [launchToTray, tray, trayOnClose])

  useEffect(() => {
    let cancelled = false
    void db.settings
      .get('image://avatar')
      .then((avatar) => {
        if (!cancelled && avatar?.value) {
          dispatch(setAvatar(avatar.value))
        }
      })
      .catch((error) => {
        logger.warn('Failed to load avatar from db.settings', error as Error)
      })
    return () => {
      cancelled = true
    }
  }, [dispatch])

  useEffect(() => {
    if (!autoCheckUpdate || !window.__LICH13_TAURI_SHIM__) {
      return
    }

    const timer = window.setTimeout(() => {
      void runAsyncFunction(async () => {
        const appInfo = await window.api.getAppInfo()
        await notifyLatestReleaseIfAvailable(appInfo.version, appInfo.platform)
      })
    }, 2000)

    return () => window.clearTimeout(timer)
  }, [autoCheckUpdate])

  useEffect(() => {
    const currentLanguage = 'zh-CN'
    void i18n.changeLanguage(currentLanguage)
    setDayjsLocale()
  }, [language])

  useEffect(() => {
    const isMacTransparentWindow = windowStyle === 'transparent' && isMac
    window.root.style.background = isMacTransparentWindow ? 'var(--navbar-background-mac)' : 'var(--navbar-background)'
  }, [windowStyle, theme])

  useEffect(() => {
    // set files path
    void window.api.getAppInfo().then((info) => {
      dispatch(setFilesPath(info.filesPath))
    })
  }, [dispatch])

  useEffect(() => {
    void checkDataLimit()
  }, [])
}
