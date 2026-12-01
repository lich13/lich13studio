import { loggerService } from '@logger'
import db from '@renderer/databases'
import type { QuickPhrase } from '@renderer/types'

const logger = loggerService.withContext('QuickPhraseService')

export class QuickPhraseService {
  private static _isInitialized: boolean = false

  static async init() {
    if (QuickPhraseService._isInitialized) {
      return
    }

    try {
      await db.open()
      QuickPhraseService._isInitialized = true
    } catch (error) {
      logger.error('Failed to open Dexie database:', error as Error)
    }
  }

  static async getAll(): Promise<QuickPhrase[]> {
    // Ensure database is initialized before
    await QuickPhraseService.init()
    const phrases = await db.quick_phrases.toArray()
    return phrases.sort((a, b) => (b.order ?? 0) - (a.order ?? 0))
  }

  static async add(data: Pick<QuickPhrase, 'title' | 'content'>): Promise<QuickPhrase> {
    await QuickPhraseService.init()
    const now = Date.now()
    const phrase: QuickPhrase = {
      id: crypto.randomUUID(),
      title: data.title,
      content: data.content,
      createdAt: now,
      updatedAt: now,
      order: 0
    }

    await db.transaction('rw', db.quick_phrases, async () => {
      const existing = await db.quick_phrases.toArray()
      const shifted = existing.map((item) => ({
        ...item,
        order: (item.order ?? 0) + 1
      }))
      await db.quick_phrases.bulkPut([...shifted, phrase])
    })

    return phrase
  }

  static async update(id: string, data: Pick<QuickPhrase, 'title' | 'content'>): Promise<void> {
    await QuickPhraseService.init()
    await db.quick_phrases.update(id, {
      ...data,
      updatedAt: Date.now()
    })
  }

  static async delete(id: string): Promise<void> {
    await QuickPhraseService.init()
    await db.transaction('rw', db.quick_phrases, async () => {
      await db.quick_phrases.delete(id)
      const remaining = (await db.quick_phrases.toArray()).sort((a, b) => (b.order ?? 0) - (a.order ?? 0))
      if (remaining.length > 0) {
        const reordered = remaining.map((phrase, index) => ({
          ...phrase,
          order: remaining.length - 1 - index
        }))
        await db.quick_phrases.bulkPut(reordered)
      }
    })
  }

  static async updateOrder(phrases: QuickPhrase[]): Promise<void> {
    if (phrases.length === 0) return
    const now = Date.now()
    await QuickPhraseService.init()
    await db.transaction('rw', db.quick_phrases, async () => {
      const reordered = phrases.map((phrase, index) => ({
        ...phrase,
        order: phrases.length - 1 - index,
        updatedAt: now
      }))
      await db.quick_phrases.bulkPut(reordered)
    })
  }
}

export default QuickPhraseService
