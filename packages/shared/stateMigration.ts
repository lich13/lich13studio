import { stripIdentityHeaders } from './cliIdentity'
import { emptyCatalogExclusions, mergeCatalogModels } from './modelCatalog/merge'
import { bundledModelCatalogs } from './modelCatalog/runtime'
import { assistantModelSelection } from './modelProviderSelection'
import {
  catalogModel,
  createPlatformModels,
  inferProviderPlatform,
  LEGACY_SEED_IDS,
  PROVIDER_PLATFORMS,
  storedProvider
} from './platforms'
import { normalizeProviderEndpoint } from './providerEndpoint'
import { normalizeReasoningEffort } from './reasoning'

export const PROVIDER_RESET_VERSION = 216
export const PLATFORM_MIGRATION_VERSION = 217
export const SEARCH_REMOVAL_VERSION = 218
export const ASSISTANT_SELECTION_VERSION = 220
export const MODEL_CATALOG_VERSION = 222
export const CHAT_REQUEST_MODE_VERSION = 223

type State = Record<string, any>

const RETIRED_STATE_SLICES = [
  'mcp',
  'websearch',
  'ocr',
  'copilot',
  'openclaw',
  'codeTools',
  'minapps',
  'paintings',
  'preprocess',
  'selectionStore',
  'note',
  'tabs',
  'toolPermissions',
  'nutstore',
  'knowledge',
  'translate',
  'docprocess'
] as const

const RETIRED_SETTINGS_KEYS = [
  'targetLanguage',
  'proxyMode',
  'proxyUrl',
  'proxyBypassRules',
  'showMessageDivider',
  'testPlan',
  'testChannel',
  'codeExecution',
  'codePreview',
  'translateModelPrompt',
  'autoTranslateWithSpace',
  'showTranslateConfirm',
  'enableQuickAssistant',
  'clickTrayToShowQuickAssistant',
  'markdownExportPath',
  'defaultAgent',
  'agentssubscribeUrl',
  'maxKeepAliveMinapps',
  'showOpenedMinappsInSidebar',
  'minappsOpenLinkExternal',
  'minAppRegion',
  'spellCheckLanguages',
  'disableHardwareAcceleration',
  'useSystemTitleBar',
  'defaultPaintingProvider',
  'enableDeveloperMode',
  'apiServer'
] as const

const RETIRED_SHORTCUT_KEYS = new Set(['selection_assistant_toggle', 'selection_assistant_select_text'])

/** Runs at both rehydration and backup restore boundaries. Never traverses chat messages. */
export function sanitizeState<T extends State>(state: T, resetProviders = false): T {
  for (const slice of RETIRED_STATE_SLICES) {
    delete state[slice]
  }
  if (state.settings && typeof state.settings === 'object') {
    for (const key of RETIRED_SETTINGS_KEYS) {
      delete state.settings[key]
    }
    if (state.settings.mathEngine === 'MathJax') {
      state.settings.mathEngine = 'KaTeX'
    }
    if (typeof state.settings.language === 'string' && state.settings.language !== 'zh-CN') {
      state.settings.language = 'zh-CN'
    }
  }
  if (state.llm) {
    delete state.llm.settings
    delete state.llm.modelTestSelection
    delete state.llm.modelTestConcurrency
    delete state.llm.translateModel
  }
  if (resetProviders && state.llm) {
    state.llm.providers = []
    for (const key of ['defaultModel', 'topicNamingModel', 'quickModel']) delete state.llm[key]
  }
  const providers = state.llm?.providers
  if (Array.isArray(providers)) {
    state.llm.providers = providers.filter((p) => p && ['openai-response', 'anthropic'].includes(p.type))
    for (const key of ['defaultModel', 'topicNamingModel', 'quickModel']) {
      const model = state.llm[key]
      if (model && !state.llm.providers.some((p) => p.id === model.provider)) delete state.llm[key]
    }
  }
  if (Array.isArray(state.shortcuts?.shortcuts)) {
    state.shortcuts.shortcuts = state.shortcuts.shortcuts.filter(
      (shortcut: any) => !shortcut || !RETIRED_SHORTCUT_KEYS.has(shortcut.key)
    )
  }
  if (state.inputTools && typeof state.inputTools === 'object') {
    delete state.inputTools.sessionToolOrder
  }
  const assistants = state.assistants
  const entries = [assistants?.defaultAssistant, ...(assistants?.assistants ?? []), ...(assistants?.presets ?? [])]
  for (const assistant of entries) {
    if (!assistant || typeof assistant !== 'object') continue
    if (resetProviders) delete assistant.modelSelection
    delete assistant.enableWebSearch
    delete assistant.webSearchProviderId
    delete assistant.mcpMode
    delete assistant.mcpServers
    for (const key of ['model', 'defaultModel']) {
      if (resetProviders || (assistant[key] && !state.llm?.providers?.some((p) => p.id === assistant[key].provider)))
        delete assistant[key]
    }
    assistant.settings ??= {}
    if (
      resetProviders ||
      (assistant.settings.defaultModel &&
        !state.llm?.providers?.some((p) => p.id === assistant.settings.defaultModel.provider))
    )
      delete assistant.settings.defaultModel
    if (assistant.settings.reasoning_effort_cache !== undefined)
      assistant.settings.reasoning_effort_cache = normalizeReasoningEffort(assistant.settings.reasoning_effort_cache)
    assistant.settings.reasoning_effort = normalizeReasoningEffort(assistant.settings.reasoning_effort)
  }
  for (const order of Object.values(state.inputTools ?? {}) as any[]) {
    if (!order || typeof order !== 'object') continue
    for (const key of ['visible', 'hidden']) {
      if (Array.isArray(order[key])) order[key] = order[key].filter((id) => id !== 'mcp_tools' && id !== 'web_search')
    }
  }
  return state
}

/** Redux Persist stores each slice as a JSON string. Keep its version for older migrations. */
export function sanitizePersistedState(raw: string): string {
  const persisted = JSON.parse(raw)
  const decoded: State = {}
  for (const [key, value] of Object.entries(persisted)) {
    decoded[key] = typeof value === 'string' ? JSON.parse(value) : value
  }
  sanitizeState(decoded, (decoded._persist?.version ?? -1) < PROVIDER_RESET_VERSION)
  migratePlatformState(decoded)
  migrateAssistantSelectionState(decoded)
  migrateModelCatalogState(decoded)
  migrateChatRequestModeState(decoded)
  return JSON.stringify(Object.fromEntries(Object.entries(decoded).map(([key, value]) => [key, JSON.stringify(value)])))
}

/** Move the former assistant-local streaming flag to one global request mode. */
export function migrateChatRequestModeState<T extends State>(state: T): T {
  const settings = state.settings
  if (settings && settings.chatRequestMode !== 'stream' && settings.chatRequestMode !== 'non-stream') {
    const candidates = [state.assistants?.defaultAssistant, ...(state.assistants?.assistants ?? [])]
    const legacy = candidates.find((assistant: any) => typeof assistant?.settings?.streamOutput === 'boolean')
    settings.chatRequestMode = legacy?.settings?.streamOutput === false ? 'non-stream' : 'stream'
  }
  if (settings) delete settings.enableDataCollection
  const entries = [
    state.assistants?.defaultAssistant,
    ...(state.assistants?.assistants ?? []),
    ...(state.assistants?.presets ?? [])
  ]
  for (const assistant of entries) {
    if (assistant?.settings && typeof assistant.settings === 'object') delete assistant.settings.streamOutput
  }
  return state
}

/** Never rewrites chat messages or a user's explicitly saved invalid selection. */
export function migrateAssistantSelectionState<T extends State>(state: T): T {
  if (!state.llm) return state
  const assistants = state.assistants
  const savedAssistants = Array.isArray(assistants?.assistants) ? assistants.assistants : []
  const savedById = new Map(savedAssistants.map((assistant: any) => [assistant?.id, assistant]))
  for (const assistant of [assistants?.defaultAssistant, ...savedAssistants, ...(assistants?.presets ?? [])]) {
    if (assistant && assistant.modelSelection === undefined) {
      const source =
        assistant === assistants.defaultAssistant && !assistant.model && !assistant.defaultModel
          ? savedById.get(assistant.id) || assistant
          : assistant
      assistant.modelSelection = assistantModelSelection(source, state.llm)
    }
  }
  return state
}

/** Idempotent across Redux upgrades and backup restore. Chat records are never traversed. */
export function migratePlatformState<T extends State>(state: T): T {
  const llm = state.llm
  if (!llm) return state
  const seeds = createPlatformModels()
  if (!llm.platformModels) {
    llm.platformModels = Object.fromEntries(PROVIDER_PLATFORMS.map((platform) => [platform, []]))
    for (const provider of llm.providers ?? []) {
      const models = llm.platformModels[inferProviderPlatform(provider)]
      for (const model of provider.models ?? [])
        if (model?.id && !models.some((m) => m.id === model.id)) models.push(catalogModel(model))
    }
    for (const platform of PROVIDER_PLATFORMS) {
      for (const model of seeds[platform])
        if (!llm.platformModels[platform].some((m) => m.id === model.id)) llm.platformModels[platform].push(model)
    }
  }
  for (const platform of PROVIDER_PLATFORMS) llm.platformModels[platform] ??= seeds[platform]
  llm.cliVersions ??= {}
  llm.providers = (llm.providers ?? []).map((provider) => {
    const result = storedProvider(provider)
    try {
      result.apiHost = normalizeProviderEndpoint(result.apiHost)
    } catch {
      /* Keep invalid old addresses editable. */
    }
    // Remove stored identity headers; platform identity is generated only at request time.
    result.extra_headers = stripIdentityHeaders(result.extra_headers)
    for (const key of ['healthCheck', 'healthStatus', 'modelStatuses', 'apiKeyConnectivity', 'latency'])
      delete (result as any)[key]
    return result
  })
  return state
}

/** Migration and restore share this marker; never infer deletion of newly shipped models. */
export function migrateModelCatalogState<T extends State>(state: T): T {
  const llm = state.llm
  if (!llm) return state
  llm.cliVersions ??= {}
  const existing = llm.modelCatalogExclusions
  llm.modelCatalogExclusions = emptyCatalogExclusions()
  for (const platform of PROVIDER_PLATFORMS) {
    const current = llm.platformModels?.[platform]
    llm.modelCatalogExclusions[platform] = Array.isArray(existing?.[platform])
      ? [...new Set(existing[platform].filter((id: unknown) => typeof id === 'string'))]
      : Array.isArray(current)
        ? LEGACY_SEED_IDS[platform].filter((id) => !current.some((model) => model.id === id))
        : []
    llm.platformModels ??= createPlatformModels()
    llm.platformModels[platform] = mergeCatalogModels(
      current ?? [],
      bundledModelCatalogs[platform].models,
      llm.modelCatalogExclusions[platform],
      platform
    )
  }
  return state
}
