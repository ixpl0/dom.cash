import type { LovedItem, LovedItemFilter, LovedTagCount } from '~~/shared/types/loved'
import { matchesAllWords, toSearchWords } from '~~/shared/utils/shared/text-search'

type SearchableLovedItem = Pick<LovedItem, 'title' | 'url' | 'note' | 'tags'>

const URL_SCHEME_PATTERN = /^[a-z][a-z\d+.-]*:(?!\d)/i

const HTTP_PREFIX_PATTERN = /^https?:\/\//i

export const normalizeLovedTag = (tag: string): string =>
  tag.replace(/^[\s#]+/, '').replace(/\s+/g, ' ').trim().toLowerCase()

export const normalizeLovedTags = (tags: readonly string[]): string[] =>
  [...new Set(tags.map(normalizeLovedTag).filter(tag => tag.length > 0))]

export const normalizeLovedUrl = (input: string): string | null => {
  const url = input.trim()

  if (url === '') {
    return null
  }

  return URL_SCHEME_PATTERN.test(url) ? url : `https://${url}`
}

export const getLovedUrlHost = (url: string): string => {
  const authority = url.replace(HTTP_PREFIX_PATTERN, '').split(/[/?#]/)[0] ?? ''
  const host = authority.replace(/^.*@/, '').replace(/:\d*$/, '').replace(/^www\./i, '')

  return host || url
}

export const countLovedTags = (items: readonly Pick<LovedItem, 'tags'>[]): LovedTagCount[] => {
  const counts = items
    .flatMap(({ tags }) => tags)
    .reduce((tagCounts, tag) => tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1), new Map<string, number>())

  return [...counts]
    .map(([tag, count]) => ({ tag, count }))
    .sort((first, second) => second.count - first.count || first.tag.localeCompare(second.tag))
}

export const filterLovedItems = <T extends SearchableLovedItem>(items: readonly T[], { tag, query }: LovedItemFilter): T[] => {
  const words = toSearchWords(query)

  return items.filter(item =>
    (tag === null || item.tags.includes(tag))
    && matchesAllWords([item.title, item.note, item.url ?? '', ...item.tags], words))
}
