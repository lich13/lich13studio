// @vitest-environment jsdom
import type * as InputbarTypes from '@renderer/pages/home/Inputbar/types'
import type { Assistant, Model } from '@renderer/types'
import { TopicType } from '@renderer/types'
import type { InputBarToolType } from '@renderer/types/chat'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  toolOrder: {
    visible: ['new_topic', 'thinking'] as InputBarToolType[],
    hidden: ['attachment', 'quick_phrases'] as InputBarToolType[]
  },
  onVisibleButtonClick: vi.fn(),
  onVisibleRoleButtonClick: vi.fn(),
  onHiddenButtonClick: vi.fn(),
  onHiddenRoleButtonClick: vi.fn()
}))

vi.mock('@renderer/pages/home/Inputbar/tools', () => ({}))

vi.mock('@renderer/pages/home/Inputbar/types', async (importOriginal) => {
  const actual = await importOriginal<typeof InputbarTypes>()
  return {
    ...actual,
    getToolsForScope: () => [
      {
        key: 'new_topic',
        label: 'New Topic',
        visibleInScopes: [TopicType.Chat],
        render: () => createElement('button', { type: 'button', onClick: mocks.onVisibleButtonClick }, 'Visible Button')
      },
      {
        key: 'thinking',
        label: 'Thinking Role',
        visibleInScopes: [TopicType.Chat],
        render: () =>
          createElement(
            'div',
            { role: 'button', tabIndex: 0, onClick: mocks.onVisibleRoleButtonClick },
            'Visible Role Button'
          )
      },
      {
        key: 'attachment',
        label: 'Hidden Attachment',
        visibleInScopes: [TopicType.Chat],
        render: () => createElement('button', { type: 'button', onClick: mocks.onHiddenButtonClick }, 'Hidden Button')
      },
      {
        key: 'quick_phrases',
        label: 'Hidden Role Tool',
        visibleInScopes: [TopicType.Chat],
        render: () =>
          createElement(
            'span',
            { role: 'button', tabIndex: 0, onClick: mocks.onHiddenRoleButtonClick },
            'Hidden Role Button'
          )
      }
    ]
  }
})

vi.mock('@renderer/services/mobile/runtime', () => ({
  runtimeCapabilities: {
    android: true,
    desktop: false,
    tray: false,
    screenCapture: false
  }
}))

vi.mock('@renderer/components/DraggableList/useLazyDnd', () => ({
  useLazyDnd: () => null
}))

vi.mock('@renderer/components/QuickPanel', () => ({
  useQuickPanel: () => ({
    isVisible: false,
    symbol: '',
    open: vi.fn(),
    close: vi.fn()
  })
}))

vi.mock('@renderer/pages/home/Inputbar/context/InputbarToolsProvider', () => ({
  useInputbarTools: () => ({
    files: [],
    mentionedModels: [],
    isExpanded: false,
    couldAddImageFile: true,
    couldMentionNotVisionModel: true,
    extensions: [],
    setFiles: vi.fn(),
    setMentionedModels: vi.fn(),
    setIsExpanded: vi.fn(),
    resizeTextArea: vi.fn(),
    addNewTopic: vi.fn(),
    clearTopic: vi.fn(),
    onNewContext: vi.fn(),
    toggleExpanded: vi.fn(),
    onTextChange: vi.fn(),
    toolsRegistry: {
      registerRootMenu: vi.fn(() => () => {}),
      registerTrigger: vi.fn(() => () => {})
    },
    triggers: {
      emit: vi.fn(),
      getRootMenu: vi.fn(() => [])
    }
  })
}))

vi.mock('@renderer/store', () => ({
  useAppDispatch: () => mocks.dispatch,
  useAppSelector: (selector: (state: any) => unknown) =>
    selector({
      inputTools: {
        toolOrder: mocks.toolOrder,
        isCollapsed: true
      }
    })
}))

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({
    t: (key: string) => key
  })
}))

vi.mock('antd', () => ({
  Dropdown: ({ children }: { children: unknown }) => children,
  Switch: ({
    checked,
    onChange,
    'aria-label': ariaLabel
  }: {
    checked?: boolean
    onChange?: () => void
    'aria-label'?: string
  }) =>
    createElement('input', {
      type: 'checkbox',
      checked: Boolean(checked),
      'aria-label': ariaLabel,
      onChange: () => onChange?.()
    })
}))

import InputbarTools from './InputbarTools'

const assistant = {
  id: 'assistant-1',
  name: 'Assistant',
  prompt: '',
  topics: [],
  type: 'assistant'
} as Assistant

const model = {
  id: 'gpt-5',
  name: 'GPT-5',
  provider: 'openai',
  group: 'openai'
} as Model

describe('InputbarTools mobile sheet activation', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    mocks.dispatch.mockClear()
    mocks.onVisibleButtonClick.mockClear()
    mocks.onVisibleRoleButtonClick.mockClear()
    mocks.onHiddenButtonClick.mockClear()
    mocks.onHiddenRoleButtonClick.mockClear()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  async function renderTools() {
    await act(async () => {
      root.render(
        createElement(InputbarTools, {
          scope: TopicType.Chat,
          assistant,
          model
        })
      )
    })
  }

  async function openMobileSheet() {
    const trigger = container.querySelector<HTMLButtonElement>('[data-testid="mobile-composer-tools-trigger"]')
    expect(trigger).not.toBeNull()
    await act(async () => {
      trigger?.click()
    })
    const sheet = document.body.querySelector('[data-testid="mobile-composer-tools-sheet"]')
    expect(sheet).not.toBeNull()
    expect(sheet?.parentElement).toBe(document.body)
    expect(container.querySelector('[data-testid="mobile-composer-tools-sheet"]')).toBeNull()
    return sheet as HTMLElement
  }

  it('activates visible and hidden tools rendered as either <button> or [role="button"] from MobileComposerToolsSheet', async () => {
    await renderTools()

    const cases: Array<{ label: string; spy: ReturnType<typeof vi.fn> }> = [
      { label: 'New Topic', spy: mocks.onVisibleButtonClick },
      { label: 'Thinking Role', spy: mocks.onVisibleRoleButtonClick },
      { label: 'Hidden Attachment', spy: mocks.onHiddenButtonClick },
      { label: 'Hidden Role Tool', spy: mocks.onHiddenRoleButtonClick }
    ]

    for (const { label, spy } of cases) {
      const sheet = await openMobileSheet()
      const card = sheet.querySelector<HTMLElement>(`[role="button"][aria-label="${label}"]`)
      expect(card, `card for ${label}`).not.toBeNull()
      await act(async () => {
        card?.click()
      })
      expect(spy).toHaveBeenCalledTimes(1)
      expect(document.body.querySelector('[data-testid="mobile-composer-tools-sheet"]')).toBeNull()
    }
  })

  it('dispatches updated toolOrder when toggling visibility in MobileComposerToolsSheet', async () => {
    await renderTools()
    const sheet = await openMobileSheet()
    const toggle = sheet.querySelector<HTMLInputElement>('input[type="checkbox"][aria-label="Hidden Role Tool"]')
    expect(toggle).not.toBeNull()

    await act(async () => {
      toggle?.click()
    })

    expect(mocks.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'inputTools/setToolOrder',
        payload: {
          scope: TopicType.Chat,
          toolOrder: {
            visible: ['new_topic', 'thinking', 'quick_phrases'],
            hidden: ['attachment']
          }
        }
      })
    )
  })
})
