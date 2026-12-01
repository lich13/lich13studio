import { TopicType } from '@renderer/types'

export type MessageMenubarScope = TopicType

export type MessageMenubarButtonId =
  | 'user-regenerate'
  | 'user-edit'
  | 'copy'
  | 'assistant-regenerate'
  | 'assistant-mention-model'
  | 'useful'
  | 'delete'
  | 'more-menu'

export type MessageMenubarScopeConfig = {
  buttonIds: MessageMenubarButtonId[]
  dropdownRootAllowKeys?: string[]
}

export const DEFAULT_MESSAGE_MENUBAR_SCOPE: MessageMenubarScope = TopicType.Chat

export const DEFAULT_MESSAGE_MENUBAR_BUTTON_IDS: MessageMenubarButtonId[] = [
  'user-regenerate',
  'user-edit',
  'copy',
  'assistant-regenerate',
  'assistant-mention-model',
  'useful',
  'delete',
  'more-menu'
]

const DEFAULT_CONFIG: MessageMenubarScopeConfig = {
  buttonIds: DEFAULT_MESSAGE_MENUBAR_BUTTON_IDS
}

export const getMessageMenubarConfig = (): MessageMenubarScopeConfig => {
  return DEFAULT_CONFIG
}
