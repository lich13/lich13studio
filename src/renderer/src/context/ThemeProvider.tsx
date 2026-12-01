import { isMac, isWin } from '@renderer/config/constant'
import { useNavbarPosition, useSetting } from '@renderer/hooks/useSettings'
import useUserTheme from '@renderer/hooks/useUserTheme'
import { mobileCommand, runtimeCapabilities } from '@renderer/services/mobile/runtime'
import { useAppDispatch } from '@renderer/store'
import { setTheme as setThemeAction } from '@renderer/store/settings'
import { ThemeMode } from '@renderer/types'
import type { PropsWithChildren } from 'react'
import React, { createContext, use, useCallback, useEffect, useMemo, useState } from 'react'

interface ThemeContextType {
  theme: ThemeMode
  settedTheme: ThemeMode
  toggleTheme: () => void
  setTheme: (theme: ThemeMode) => void
}

const ThemeContext = createContext<ThemeContextType>({
  theme: ThemeMode.system,
  settedTheme: ThemeMode.dark,
  toggleTheme: () => {},
  setTheme: () => {}
})

interface ThemeProviderProps extends PropsWithChildren {
  defaultTheme?: ThemeMode
}

const tailwindThemeChange = (theme: ThemeMode) => {
  const root = window.document.documentElement
  root.classList.remove('light', 'dark')
  root.classList.add(theme)
}

const getSystemTheme = () =>
  window.matchMedia('(prefers-color-scheme: dark)').matches ? ThemeMode.dark : ThemeMode.light

export const ThemeProvider: React.FC<ThemeProviderProps> = ({ children }) => {
  const dispatch = useAppDispatch()
  const rawSettedTheme = useSetting('theme')
  const settedTheme =
    rawSettedTheme === ThemeMode.dark || rawSettedTheme === ThemeMode.light || rawSettedTheme === ThemeMode.system
      ? rawSettedTheme
      : ThemeMode.system
  const [systemTheme, setSystemTheme] = useState<ThemeMode>(getSystemTheme)
  const [nativeThemeOverride, setNativeThemeOverride] = useState<ThemeMode | null>(null)
  const { initUserTheme } = useUserTheme()
  const { navbarPosition } = useNavbarPosition()

  const actualTheme = settedTheme === ThemeMode.system ? (nativeThemeOverride ?? systemTheme) : settedTheme

  const setSettedTheme = useCallback(
    (next: ThemeMode) => {
      setNativeThemeOverride(null)
      dispatch(setThemeAction(next))
    },
    [dispatch]
  )

  const toggleTheme = useCallback(() => {
    const nextTheme = {
      [ThemeMode.light]: ThemeMode.dark,
      [ThemeMode.dark]: ThemeMode.system,
      [ThemeMode.system]: ThemeMode.light
    }[settedTheme]
    setSettedTheme(nextTheme || ThemeMode.system)
  }, [setSettedTheme, settedTheme])

  useEffect(() => {
    if (rawSettedTheme !== settedTheme) {
      dispatch(setThemeAction(ThemeMode.system))
    }
  }, [dispatch, rawSettedTheme, settedTheme])

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
    const handleSystemThemeChange = () => {
      setNativeThemeOverride(null)
      setSystemTheme(getSystemTheme())
    }

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleSystemThemeChange)
      return () => mediaQuery.removeEventListener('change', handleSystemThemeChange)
    }

    mediaQuery.addListener(handleSystemThemeChange)
    return () => mediaQuery.removeListener(handleSystemThemeChange)
  }, [])

  useEffect(() => {
    document.body.setAttribute('os', isMac ? 'mac' : isWin ? 'windows' : 'linux')
    document.body.setAttribute('theme-mode', actualTheme)
    document.body.classList.toggle('dark', actualTheme === ThemeMode.dark)
    document.body.classList.toggle('light', actualTheme !== ThemeMode.dark)
    document.body.setAttribute('navbar-position', navbarPosition)
    document.documentElement.lang = 'zh-CN'
    tailwindThemeChange(actualTheme)
    initUserTheme()

    if (runtimeCapabilities.android) {
      const isDark = actualTheme === ThemeMode.dark
      void mobileCommand('setSystemBars', {
        dark: isDark,
        backgroundColor: isDark ? '#181818' : '#ffffff'
      }).catch(() => {})
    }
  }, [actualTheme, initUserTheme, navbarPosition])

  useEffect(() => {
    return window.api.onThemeUpdated((theme: ThemeMode) => {
      if (theme === ThemeMode.dark || theme === ThemeMode.light) {
        setNativeThemeOverride(theme)
      }
    })
  }, [])

  useEffect(() => {
    void window.api.setTheme(settedTheme)
  }, [settedTheme])

  const contextValue = useMemo(
    () => ({ theme: actualTheme, settedTheme, toggleTheme, setTheme: setSettedTheme }),
    [actualTheme, settedTheme, toggleTheme, setSettedTheme]
  )

  return <ThemeContext value={contextValue}>{children}</ThemeContext>
}

export const useTheme = () => use(ThemeContext)
