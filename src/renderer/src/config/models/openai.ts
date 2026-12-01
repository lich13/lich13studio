import type { Model } from '@renderer/types'
import { getLowerBaseModelName } from '@renderer/utils/naming'

// TODO: only covers GPT and reasoning (o-series) models.
// Non-chat models (dall-e, whisper, tts, text-embedding-*) are not detected.
export function isOpenAIModel(model: Model): boolean {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id)

  return /\bgpt\b/.test(modelId) || isOpenAIReasoningModel(model)
}

export const isOpenAIOpenWeightModel = (model: Model) => {
  const modelId = getLowerBaseModelName(model.id)
  return modelId.includes('gpt-oss')
}

/**
 * Checks if a model belongs to the GPT-5 base series (e.g. gpt-5, gpt-5-pro).
 * Uses negative lookahead to exclude sub-versions like gpt-5.1, gpt-5.2, etc.
 */
export const isGPT5SeriesModel = (model: Model) => {
  const modelId = getLowerBaseModelName(model.id)
  return /gpt-5(?!\.\d)/.test(modelId)
}

/**
 * Checks if a model belongs to the GPT-5 family (gpt-5, gpt-5.1, gpt-5.2, etc.).
 */
export const isGPT5FamilyModel = (model: Model) => {
  const modelId = getLowerBaseModelName(model.id)
  return /gpt-[5-9]/.test(modelId)
}

export const isGPT51SeriesModel = (model: Model) => {
  const modelId = getLowerBaseModelName(model.id)
  return modelId.includes('gpt-5.1')
}

export const isGPT52SeriesModel = (model: Model) => {
  const modelId = getLowerBaseModelName(model.id)
  return modelId.includes('gpt-5.2')
}

export const isSupportVerbosityModel = isGPT5FamilyModel

export function isOpenAIChatCompletionOnlyModel(model?: Model): boolean {
  if (!model) {
    return false
  }

  const modelId = getLowerBaseModelName(model.id)
  return (
    modelId.includes('gpt-4o-search-preview') ||
    modelId.includes('gpt-4o-mini-search-preview') ||
    modelId.includes('o1-mini') ||
    modelId.includes('o1-preview')
  )
}

export function isOpenAIReasoningModel(model: Model): boolean {
  const modelId = getLowerBaseModelName(model.id, '/')
  return isSupportedReasoningEffortOpenAIModel(model) || modelId.includes('o1')
}

export function isSupportedReasoningEffortOpenAIModel(model: Model): boolean {
  const modelId = getLowerBaseModelName(model.id)
  return (
    (modelId.includes('o1') && !(modelId.includes('o1-preview') || modelId.includes('o1-mini'))) ||
    modelId.includes('o3') ||
    modelId.includes('o4') ||
    modelId.includes('gpt-oss') ||
    (isGPT5FamilyModel(model) && !modelId.includes('chat'))
  )
}
