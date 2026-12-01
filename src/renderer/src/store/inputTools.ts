import type { PayloadAction } from '@reduxjs/toolkit'
import { createSlice } from '@reduxjs/toolkit'
import type { InputbarScope } from '@renderer/pages/home/Inputbar/types'
import { TopicType } from '@renderer/types'
import type { InputBarToolType } from '@renderer/types/chat'

type ToolOrder = {
  visible: InputBarToolType[]
  hidden: InputBarToolType[]
}

export const DEFAULT_TOOL_ORDER: ToolOrder = {
  visible: ['new_topic', 'attachment', 'window_capture', 'quick_phrases', 'thinking', 'url_context'],
  hidden: []
}

// Default tool order per scope (TopicType.Session retained only as a constant for <216 migrateLegacy.ts)
export const DEFAULT_TOOL_ORDER_BY_SCOPE: Record<InputbarScope, ToolOrder> = {
  [TopicType.Chat]: DEFAULT_TOOL_ORDER,
  [TopicType.Session]: {
    visible: ['create_session', 'permission_mode', 'slash_commands', 'attachment', 'window_capture'],
    hidden: []
  },
  'mini-window': {
    visible: ['attachment', 'window_capture', 'quick_phrases'],
    hidden: []
  }
}

type InputToolsState = {
  toolOrder: ToolOrder
  isCollapsed: boolean
}

const initialState: InputToolsState = {
  toolOrder: DEFAULT_TOOL_ORDER,
  isCollapsed: true
}

const inputToolsSlice = createSlice({
  name: 'inputTools',
  initialState,
  reducers: {
    setToolOrder: (state, action: PayloadAction<{ scope?: InputbarScope; toolOrder: ToolOrder }>) => {
      state.toolOrder = action.payload.toolOrder
    },
    setIsCollapsed: (state, action: PayloadAction<boolean>) => {
      state.isCollapsed = action.payload
    }
  }
})

export const { setToolOrder, setIsCollapsed } = inputToolsSlice.actions

// Selector to get tool order for a specific scope
export const selectToolOrderForScope = (state: { inputTools: InputToolsState }): ToolOrder => {
  return state.inputTools.toolOrder
}

export default inputToolsSlice.reducer
