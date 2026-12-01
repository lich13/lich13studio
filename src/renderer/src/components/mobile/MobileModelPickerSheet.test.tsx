// @vitest-environment jsdom
import type { ModelProviderSelection } from '@shared/modelProviderSelection'
import { resolveModelProviderSelection } from '@shared/modelProviderSelection'
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({
  catalog: {
    providers: [
      { id: 'one', name: 'OpenAI Primary', platform: 'openai', enabled: true },
      { id: 'claude', name: 'Claude Main', platform: 'anthropic', enabled: true },
      { id: 'off', name: 'Disabled OpenAI', platform: 'openai', enabled: false }
    ],
    platformModels: {
      openai: [{ id: 'gpt-6-sol', name: 'Sol', group: '' }],
      grok: [],
      anthropic: [{ id: 'claude-opus-4-7', name: 'Opus', group: '' }]
    }
  }
}))

vi.mock('@renderer/store', () => ({ useAppSelector: (fn: any) => fn({ llm: fixture.catalog }) }))
vi.mock('@renderer/components/Avatar/ModelAvatar', () => ({ default: () => null }))
vi.mock('@renderer/components/ModelTagsWithLabel', () => ({ default: () => null }))
vi.mock('@renderer/config/models', () => ({ isEmbeddingModel: () => false, isRerankModel: () => false }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

import MobileModelPickerSheet from './MobileModelPickerSheet'

describe('MobileModelPickerSheet', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
    vi.unstubAllGlobals()
  })

  it('preserves invalid-provider display/commit contract, supports search filtering, and updates reasoning effort', async () => {
    let currentSelection: ModelProviderSelection = { platform: 'openai', modelId: 'gpt-6-sol', providerId: 'one' }
    const onEffortChange = vi.fn()
    const onClose = vi.fn()

    function Harness() {
      const [selection, setSelection] = useState(currentSelection)
      currentSelection = selection
      return createElement(MobileModelPickerSheet, {
        open: true,
        onClose,
        selection,
        onChange: setSelection,
        showEffort: true,
        reasoningEffort: 'medium',
        onReasoningEffortChange: onEffortChange
      })
    }

    await act(async () => {
      root.render(createElement(Harness))
    })

    const sheet = document.body.querySelector('[data-testid="mobile-model-picker-sheet"]') as HTMLElement
    expect(sheet).not.toBeNull()
    expect(sheet.parentElement).toBe(document.body)
    expect(container.querySelector('[data-testid="mobile-model-picker-sheet"]')).toBeNull()

    // Switching model to Anthropic must keep existing OpenAI providerId and surface unavailable alert
    const opusButton = sheet.querySelector(
      `button[data-model-key='${JSON.stringify(['anthropic', 'claude-opus-4-7'])}']`
    ) as HTMLButtonElement
    expect(opusButton).not.toBeNull()

    await act(async () => {
      opusButton.click()
    })

    expect(currentSelection).toEqual({
      platform: 'anthropic',
      modelId: 'claude-opus-4-7',
      providerId: 'one'
    })
    expect(resolveModelProviderSelection(currentSelection, fixture.catalog as any).model).toBeUndefined()
    expect(sheet.querySelector('[data-testid="mobile-model-picker-issue"]')?.textContent).toContain(
      'settings.modelSelection.providerUnavailable'
    )

    // Invalid provider chip is rendered disabled with unavailable marker and ignores clicks
    const invalidProviderChip = sheet.querySelector('button[data-provider-id="one"]') as HTMLButtonElement
    expect(invalidProviderChip).not.toBeNull()
    expect(invalidProviderChip.disabled).toBe(true)
    expect(invalidProviderChip.textContent).toContain('settings.modelSelection.unavailable')

    await act(async () => {
      invalidProviderChip.click()
    })
    expect(currentSelection.providerId).toBe('one')

    // Explicitly clicking a valid Anthropic provider commits providerId and clears the issue
    const claudeChip = sheet.querySelector('button[data-provider-id="claude"]') as HTMLButtonElement
    expect(claudeChip).not.toBeNull()
    expect(claudeChip.disabled).toBe(false)

    await act(async () => {
      claudeChip.click()
    })
    expect(currentSelection).toEqual({
      platform: 'anthropic',
      modelId: 'claude-opus-4-7',
      providerId: 'claude'
    })
    expect(sheet.querySelector('[data-testid="mobile-model-picker-issue"]')).toBeNull()

    // Search filters models live
    const searchInput = sheet.querySelector('[data-testid="mobile-model-search"]') as HTMLInputElement
    expect(searchInput).not.toBeNull()
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(searchInput, 'gpt-6-sol')
      searchInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(sheet.querySelector(`button[data-model-key='${JSON.stringify(['openai', 'gpt-6-sol'])}']`)).not.toBeNull()
    expect(
      sheet.querySelector(`button[data-model-key='${JSON.stringify(['anthropic', 'claude-opus-4-7'])}']`)
    ).toBeNull()

    // Reasoning effort chip triggers callback
    const highEffortBtn = Array.from(sheet.querySelectorAll('button')).find((b) => b.textContent === 'high')
    expect(highEffortBtn).toBeDefined()
    await act(async () => {
      highEffortBtn!.click()
    })
    expect(onEffortChange).toHaveBeenCalledWith('high')
  })
})
