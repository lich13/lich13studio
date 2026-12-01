export type KeywordMatchMode = 'whole-word' | 'substring'

export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function splitKeywordsToTerms(keywords: string): string[] {
  return (keywords || '')
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term.length > 0)
}

const WORD_EDGE_CHAR_REGEX = /[\p{Script=Latin}\p{Nd}_]/u

function buildWholeWordPattern(rawTerm: string, escapedTerm: string): string {
  // Apply whole-word boundary checks only on Latin/ASCII-alphanumeric edges so
  // CJK terms match naturally inside continuous sentences while avoiding false
  // positives inside Latin/numeric identifiers (e.g. "sms" in "mechanisms" or API keys).
  const chars = Array.from(rawTerm)
  const firstChar = chars[0] ?? ''
  const lastChar = chars[chars.length - 1] ?? ''
  const leftBoundary = WORD_EDGE_CHAR_REGEX.test(firstChar) ? '(?<![\\p{Script=Latin}\\p{Nd}_])' : ''
  const rightBoundary = WORD_EDGE_CHAR_REGEX.test(lastChar) ? '(?![\\p{Script=Latin}\\p{Nd}_])' : ''
  return `${leftBoundary}${escapedTerm}${rightBoundary}`
}

function addRegexFlag(flags: string, flag: string): string {
  return flags.includes(flag) ? flags : `${flags}${flag}`
}

export function buildKeywordPattern(term: string, matchMode: KeywordMatchMode): string {
  const escaped = escapeRegex(term)
  return matchMode === 'whole-word' ? buildWholeWordPattern(term, escaped) : escaped
}

export function buildKeywordRegex(term: string, options: { matchMode: KeywordMatchMode; flags?: string }): RegExp {
  const flags = options.flags ?? 'i'
  const normalizedFlags = options.matchMode === 'whole-word' ? addRegexFlag(flags, 'u') : flags
  return new RegExp(buildKeywordPattern(term, options.matchMode), normalizedFlags)
}

export function buildKeywordRegexes(
  terms: string[],
  options: { matchMode: KeywordMatchMode; flags?: string }
): RegExp[] {
  return terms.filter((term) => term.length > 0).map((term) => buildKeywordRegex(term, options))
}

export function buildKeywordUnionRegex(
  terms: string[],
  options: { matchMode: KeywordMatchMode; flags?: string }
): RegExp | null {
  const uniqueTerms = Array.from(new Set(terms.filter((term) => term.length > 0)))
  if (uniqueTerms.length === 0) return null

  const patterns = uniqueTerms
    .sort((a, b) => b.length - a.length)
    .map((term) => buildKeywordPattern(term, options.matchMode))

  const flags = options.flags ?? 'gi'
  const normalizedFlags = options.matchMode === 'whole-word' ? addRegexFlag(flags, 'u') : flags
  return new RegExp(patterns.join('|'), normalizedFlags)
}
