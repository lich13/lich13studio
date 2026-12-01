import { type Model, SystemProviderIds } from '@renderer/types'
import type { OpenAIVerbosity, ValidOpenAIVerbosity } from '@renderer/types/aiCoreTypes'
import { getLowerBaseModelName } from '@renderer/utils'

import {
  isGPT5FamilyModel,
  isGPT5SeriesModel,
  isGPT51SeriesModel,
  isGPT52SeriesModel,
  isOpenAIChatCompletionOnlyModel,
  isOpenAIOpenWeightModel,
  isOpenAIReasoningModel,
  isSupportVerbosityModel
} from './openai'
import { isQwenMTModel } from './qwen'
import { isClaude45ReasoningModel } from './reasoning'
import { isGenerateImageModel, isVisionModel } from './vision'

export const withModelIdAndNameAsId = <T>(model: Model, fn: (model: Model) => T): { idResult: T; nameResult: T } => {
  const modelWithNameAsId = { ...model, id: model.name }
  return {
    idResult: fn(model),
    nameResult: fn(modelWithNameAsId)
  }
}

export function isSupportFlexServiceTierModel(model: Model): boolean {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id)
  return (
    (modelId.includes('o3') && !modelId.includes('o3-mini')) || modelId.includes('o4-mini') || modelId.includes('gpt-5')
  )
}

export function isSupportedFlexServiceTier(model: Model): boolean {
  return isSupportFlexServiceTierModel(model)
}

/**
 * Check if the model supports temperature parameter
 * @param model - The model to check
 * @returns true if the model supports temperature parameter
 */
export function isSupportTemperatureModel(model: Model | undefined | null): boolean {
  if (!model) {
    return false
  }

  // OpenAI reasoning models (except open weight) don't support temperature
  if (isOpenAIReasoningModel(model) && !isOpenAIOpenWeightModel(model)) {
    return false
  }

  // OpenAI chat completion only models don't support temperature
  if (isOpenAIChatCompletionOnlyModel(model)) {
    return false
  }

  // Qwen MT models don't support temperature
  if (isQwenMTModel(model)) {
    return false
  }

  // Kimi K2.5 doesn't support custom temperature
  if (isKimi25Model(model)) {
    return false
  }

  return true
}

/**
 * Check if the model supports top_p parameter
 * @param model - The model to check
 * @returns true if the model supports top_p parameter
 */
export function isSupportTopPModel(model: Model | undefined | null): boolean {
  if (!model) {
    return false
  }

  // OpenAI reasoning models (except open weight) don't support top_p
  if (isOpenAIReasoningModel(model) && !isOpenAIOpenWeightModel(model)) {
    return false
  }

  // OpenAI chat completion only models don't support top_p
  if (isOpenAIChatCompletionOnlyModel(model)) {
    return false
  }

  // Qwen MT models don't support top_p
  if (isQwenMTModel(model)) {
    return false
  }

  // Kimi K2.5 only accepts top_p=0.95
  if (isKimi25Model(model)) {
    return false
  }

  return true
}

/**
 * Check if the model enforces mutual exclusivity between temperature and top_p parameters.
 * Currently only Claude 4.5 reasoning models require this constraint.
 * @param model - The model to check
 * @returns true if temperature and top_p are mutually exclusive for this model
 */
export function isTemperatureTopPMutuallyExclusiveModel(model: Model | undefined | null): boolean {
  if (!model) return false
  return isClaude45ReasoningModel(model)
}

function isZhipuModel(model: Model): boolean {
  const modelId = getLowerBaseModelName(model.id)
  return modelId.includes('glm') || model.provider === SystemProviderIds.zhipu
}

function isMoonshotModel(model: Model): boolean {
  const modelId = getLowerBaseModelName(model.id)
  return ['moonshot', 'kimi'].some((m) => modelId.includes(m))
}

function isKimi25Model(model: Model | undefined | null): boolean {
  if (!model) {
    return false
  }
  const modelId = getLowerBaseModelName(model.id)
  return modelId.includes('kimi-k2.5')
}

// 模型集合功能测试
export const isVisionModels = (models: Model[]) => {
  return models.every((model) => isVisionModel(model))
}

export const isGenerateImageModels = (models: Model[]) => {
  return models.every((model) => isGenerateImageModel(model))
}

export const isAnthropicModel = (model?: Model): boolean => {
  if (!model) {
    return false
  }

  const modelId = getLowerBaseModelName(model.id)
  return modelId.startsWith('claude')
}

const NOT_SUPPORT_TEXT_DELTA_MODEL_REGEX = new RegExp('qwen-mt-(?:turbo|plus)')

export const isNotSupportTextDeltaModel = (model: Model): boolean => {
  const modelId = getLowerBaseModelName(model.id)
  return NOT_SUPPORT_TEXT_DELTA_MODEL_REGEX.test(modelId)
}

// Verbosity settings is only supported by GPT-5 and newer models
const MODEL_SUPPORTED_VERBOSITY: readonly {
  readonly validator: (model: Model) => boolean
  readonly values: readonly ValidOpenAIVerbosity[]
}[] = [
  // Filter out models that do not support verbosity
  {
    validator: (model: Model) => !isSupportVerbosityModel(model),
    values: []
  },
  // Either only one value is supported(medium), or [low, medium, high]
  {
    validator: (model: Model) => {
      const modelId = getLowerBaseModelName(model.id)
      // chat variant: only medium is supported
      if (modelId.includes('chat')) {
        return false
      }
      // codex variant: only medium is supported before 5.3-codex
      // Since 5.3-codex, all levels are supported.
      if (modelId.includes('codex')) {
        if (isGPT5SeriesModel(model) || isGPT51SeriesModel(model) || isGPT52SeriesModel(model)) {
          return false
        }
        return true
      }
      // pro variant: all support
      return isGPT5FamilyModel(model)
    },
    values: ['low', 'medium', 'high']
  },
  // Fallback to medium
  {
    validator: isGPT5FamilyModel,
    values: ['medium']
  }
]

/**
 * Returns the list of supported verbosity levels for the given model.
 * If the model is not a GPT-5 family model, only `[undefined]` is returned.
 *
 * Verbosity levels are version-aware:
 * - GPT-5 pro: `[low, medium, high]`
 * - GPT-5 chat / old codex (5.1/5.2): `[medium]` only
 * - GPT-5.3+ codex: `[low, medium, high]`
 * - Other GPT-5 family models: `[low, medium, high]`
 *
 * @param model - The model to check
 * @returns An array of supported verbosity levels, always including `undefined` as the first element and `null` when applicable
 */
export const getModelSupportedVerbosity = (model: Model | undefined | null): OpenAIVerbosity[] => {
  if (!model || !isSupportVerbosityModel(model)) {
    return [undefined]
  }

  let supportedValues: ValidOpenAIVerbosity[] = []

  for (const { validator, values } of MODEL_SUPPORTED_VERBOSITY) {
    if (validator(model)) {
      supportedValues = [null, ...values]
      break
    }
  }

  return [undefined, ...supportedValues]
}

export const isGeminiModel = (model: Model) => {
  const modelId = getLowerBaseModelName(model.id)
  return modelId.includes('gemini')
}

export const isMaxTemperatureOneModel = (model: Model): boolean => {
  if (isZhipuModel(model) || isAnthropicModel(model) || isMoonshotModel(model)) {
    return true
  }
  return false
}

// major version, including 3.x
export const isGemini3Model = (model: Model) => {
  const modelId = getLowerBaseModelName(model.id)
  return modelId.includes('gemini-3')
}
