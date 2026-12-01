import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import { getDefaultTopic } from '@renderer/services/AssistantService'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import {
  addAssistant,
  addTopic,
  insertAssistant,
  removeAllTopics,
  removeAssistant,
  removeTopic,
  setModel,
  updateAssistant,
  updateAssistants,
  updateAssistantSettings as _updateAssistantSettings,
  updateDefaultAssistant,
  updateTopic,
  updateTopics
} from '@renderer/store/assistants'
import { setDefaultModel, setQuickModel } from '@renderer/store/llm'
import type { Assistant, AssistantSettings, Model, Topic } from '@renderer/types'
import { uuid } from '@renderer/utils'
import { assistantModelSelection, selectionModelReference } from '@shared/modelProviderSelection'
import { useCallback, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { TopicManager } from './useTopic'

export function useAssistants() {
  const { t } = useTranslation()
  const { assistants } = useAppSelector((state) => state.assistants)
  const dispatch = useAppDispatch()
  const logger = loggerService.withContext('useAssistants')

  return {
    assistants,
    updateAssistants: (assistants: Assistant[]) => dispatch(updateAssistants(assistants)),
    addAssistant: (assistant: Assistant) => dispatch(addAssistant(assistant)),
    insertAssistant: (index: number, assistant: Assistant) => dispatch(insertAssistant({ index, assistant })),
    copyAssistant: (assistant: Assistant): Assistant | undefined => {
      if (!assistant) {
        logger.error("assistant doesn't exists.")
        return
      }
      const index = assistants.findIndex((_assistant) => _assistant.id === assistant.id)
      const _assistant: Assistant = { ...assistant, id: uuid(), topics: [getDefaultTopic(assistant.id)] }
      if (index === -1) {
        logger.warn("Origin assistant's id not found. Fallback to addAssistant.")
        dispatch(addAssistant(_assistant))
      } else {
        // 插入到后面
        try {
          dispatch(insertAssistant({ index: index + 1, assistant: _assistant }))
        } catch (e) {
          logger.error('Failed to insert assistant', e as Error)
          window.toast.error(t('message.error.copy'))
        }
      }
      return _assistant
    },
    removeAssistant: async (id: string) => {
      const assistant = assistants.find((a) => a.id === id)
      const topics = Array.isArray(assistant?.topics) ? assistant.topics : []
      const results = await Promise.allSettled(topics.map(({ id: topicId }) => TopicManager.removeTopic(topicId)))
      let firstError: unknown = null
      let failedCount = 0
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          dispatch(removeTopic({ assistantId: id, topic: topics[index] }))
        } else {
          failedCount += 1
          firstError ??= result.reason
        }
      })
      if (failedCount > 0) {
        const err = firstError instanceof Error ? firstError : new Error(String(firstError ?? 'Failed to delete topic'))
        logger.error('Failed to remove all topics before deleting assistant', err)
        window.toast?.error(t('common.delete_failed'))
        throw err
      }
      dispatch(removeAssistant({ id }))
    }
  }
}

export function useAssistant(id: string) {
  const { t } = useTranslation()
  const logger = useMemo(() => loggerService.withContext('useAssistant'), [])
  const assistant = useAppSelector((state) => state.assistants.assistants.find((a) => a.id === id) as Assistant)
  const dispatch = useAppDispatch()
  const providers = useAppSelector((state) => state.llm.providers)
  const defaultModel = useAppSelector((state) => state.llm.defaultModel)
  const platformModels = useAppSelector((state) => state.llm.platformModels)
  const model = useMemo(() => {
    const llmSlice = { providers, defaultModel, platformModels }
    return selectionModelReference(assistantModelSelection(assistant ?? {}, llmSlice), llmSlice)
  }, [assistant, providers, defaultModel, platformModels])

  const normalizedTopics = useMemo(
    () => (Array.isArray(assistant?.topics) ? assistant.topics : []),
    [assistant?.topics]
  )
  const assistantWithModel = useMemo(
    () => ({ ...assistant, model, topics: normalizedTopics }),
    [assistant, model, normalizedTopics]
  )

  const assistantId = assistant?.id
  const normalizedTopicsRef = useRef(normalizedTopics)
  normalizedTopicsRef.current = normalizedTopics

  const updateAssistantSettings = useCallback(
    (settings: Partial<AssistantSettings>) => {
      assistantId && dispatch(_updateAssistantSettings({ assistantId, settings }))
    },
    [assistantId, dispatch]
  )

  const addTopicCb = useCallback(
    (topic: Topic) => {
      if (assistantId) dispatch(addTopic({ assistantId, topic }))
    },
    [assistantId, dispatch]
  )

  const removeTopicCb = useCallback(
    async (topic: Topic) => {
      await TopicManager.removeTopic(topic.id)
      if (assistantId) dispatch(removeTopic({ assistantId, topic }))
    },
    [assistantId, dispatch]
  )

  const moveTopicCb = useCallback(
    (topic: Topic, toAssistant: Assistant) => {
      if (!assistantId) return
      dispatch(addTopic({ assistantId: toAssistant.id, topic: { ...topic, assistantId: toAssistant.id } }))
      dispatch(removeTopic({ assistantId, topic }))
      void db.topics
        .where('id')
        .equals(topic.id)
        .modify((dbTopic) => {
          if (dbTopic.messages) {
            dbTopic.messages = dbTopic.messages.map((message) => ({
              ...message,
              assistantId: toAssistant.id
            }))
          }
        })
    },
    [assistantId, dispatch]
  )

  const updateTopicCb = useCallback(
    (topic: Topic) => {
      if (assistantId) dispatch(updateTopic({ assistantId, topic }))
    },
    [assistantId, dispatch]
  )

  const updateTopicsCb = useCallback(
    (topics: Topic[]) => {
      if (assistantId) dispatch(updateTopics({ assistantId, topics }))
    },
    [assistantId, dispatch]
  )

  const removeAllTopicsCb = useCallback(async () => {
    if (!assistantId) return
    const topics = normalizedTopicsRef.current
    const results = await Promise.allSettled(topics.map((topic) => TopicManager.removeTopic(topic.id)))
    let failedCount = 0
    let firstError: unknown = null
    results.forEach((result) => {
      if (result.status === 'rejected') {
        failedCount += 1
        firstError ??= result.reason
      }
    })
    if (failedCount > 0) {
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          dispatch(removeTopic({ assistantId, topic: topics[index] }))
        }
      })
      const err = firstError instanceof Error ? firstError : new Error(String(firstError ?? 'Failed to delete topic'))
      logger.error('Failed to remove all topics', err)
      window.toast?.error(t('common.delete_failed'))
      throw err
    }
    const defaultTopic = getDefaultTopic(assistantId)
    dispatch(removeAllTopics({ assistantId, defaultTopic }))
  }, [assistantId, dispatch, logger, t])

  const setModelCb = useCallback(
    (nextModel: Model) => {
      if (assistantId) dispatch(setModel({ assistantId, model: nextModel }))
    },
    [assistantId, dispatch]
  )

  const updateAssistantCb = useCallback(
    (update: Partial<Omit<Assistant, 'id'>>) => dispatch(updateAssistant({ id, ...update })),
    [dispatch, id]
  )

  return {
    assistant: assistantWithModel,
    model,
    addTopic: addTopicCb,
    removeTopic: removeTopicCb,
    moveTopic: moveTopicCb,
    updateTopic: updateTopicCb,
    updateTopics: updateTopicsCb,
    removeAllTopics: removeAllTopicsCb,
    setModel: setModelCb,
    updateAssistant: updateAssistantCb,
    updateAssistantSettings
  }
}

export function useDefaultAssistant() {
  const defaultAssistant = useAppSelector((state) => state.assistants.defaultAssistant)
  const dispatch = useAppDispatch()
  const memoizedTopics = useMemo(() => [getDefaultTopic(defaultAssistant.id)], [defaultAssistant.id])

  return {
    defaultAssistant: {
      ...defaultAssistant,
      topics: memoizedTopics
    },
    updateDefaultAssistant: (assistant: Assistant) => dispatch(updateDefaultAssistant({ assistant }))
  }
}

export function useDefaultModel() {
  const defaultModel = useAppSelector((state) => state.llm.defaultModel)
  const quickModel = useAppSelector((state) => state.llm.quickModel)
  const dispatch = useAppDispatch()

  return {
    defaultModel,
    quickModel,
    setDefaultModel: (model: Model) => dispatch(setDefaultModel({ model })),
    setQuickModel: (model: Model) => dispatch(setQuickModel({ model }))
  }
}
