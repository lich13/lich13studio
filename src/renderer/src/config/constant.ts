export const DEFAULT_TEMPERATURE = 1.0
export const DEFAULT_CONTEXTCOUNT = 5
export const DEFAULT_MAX_TOKENS = 4096
export const DEFAULT_STREAM_OPTIONS_INCLUDE_USAGE = true

// Max tool calls validation constants
export const MIN_TOOL_CALLS = 1
export const MAX_TOOL_CALLS = 100

const userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent.toLowerCase()

export const isAndroid = userAgent.includes('android')
export const isMac = userAgent.includes('mac os') || userAgent.includes('macintosh')
export const isWin = userAgent.includes('windows')
const isLinux = userAgent.includes('linux') && !isAndroid
export const platform = isMac ? 'darwin' : isWin ? 'win32' : isLinux ? 'linux' : undefined
export const isProd = import.meta.env.PROD

// Messages loading configuration
export const LOAD_MORE_COUNT = 20

const DEFAULT_COLOR_PRIMARY = '#00b96b'
export const THEME_COLOR_PRESETS = [
  DEFAULT_COLOR_PRIMARY,
  '#FF5470', // Coral Pink
  '#14B8A6', // Teal
  '#6366F1', // Indigo
  '#8B5CF6', // Purple
  '#EC4899', // Pink
  '#3B82F6', // Blue
  '#F59E0B', // Amber
  '#6D28D9', // Violet
  '#0EA5E9', // Sky Blue
  '#0284C7' // Light Blue
]

export const MAX_CONTEXT_COUNT = 100
export const UNLIMITED_CONTEXT_COUNT = 100000

export const MAX_COLLAPSED_CODE_HEIGHT = 350
