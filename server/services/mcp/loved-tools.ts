import { z } from 'zod'
import { listLovedItems } from '~~/server/services/loved'
import { defineMcpTool, toolResult } from '~~/server/services/mcp/tool-definition'
import { LOVED_TAG_MAX_LENGTH } from '~~/shared/schemas/loved'
import type { LovedItem } from '~~/shared/types/loved'
import { countLovedTags, filterLovedItems, normalizeLovedTag } from '~~/shared/utils/loved'
import { getPlainDate } from '~~/shared/utils/shared/dates'

const MAX_ITEMS = 200

const toItemLine = ({ title, url, note, tags, createdAt, isOwner, ownerUsername, sharedWith }: LovedItem) => ({
  title,
  ...(url ? { url } : {}),
  ...(note ? { note } : {}),
  ...(tags.length > 0 ? { tags } : {}),
  savedOn: getPlainDate(createdAt),
  ...(isOwner ? {} : { owner: ownerUsername }),
  ...(sharedWith.length > 0 ? { sharedWith: sharedWith.map(({ username }) => username) } : {}),
})

export const listLovedItemsTool = defineMcpTool({
  name: 'list_loved_items',
  title: 'Loved things',
  description: 'Things the dom.cash user saved because they loved them and do not want to forget: products, recipes, places, '
    + 'books and anything else, including the ones shared with them. Each has a title and may have a link, a note and tags. '
    + 'Newest first. `tags` counts every tag in use, so a later call can filter by one. '
    + 'The query matches inside words, so short stems find every form.',
  scope: 'loved',
  input: z.object({
    query: z.string().trim().min(1).max(200).optional().describe('Words that must all occur in the title, note, link or tags'),
    tag: z.string().trim().min(1).max(LOVED_TAG_MAX_LENGTH).optional().describe('Only the things with this tag'),
  }),
  run: async ({ query, tag }, { event, user }) => {
    const allItems = await listLovedItems(user.id, event)
    const items = filterLovedItems(allItems, { query: query ?? '', tag: tag ? normalizeLovedTag(tag) : null })
    const tagCounts = countLovedTags(allItems)

    return toolResult({
      count: items.length,
      ...(tagCounts.length > 0 ? { tags: Object.fromEntries(tagCounts.map(({ tag: name, count }) => [name, count])) } : {}),
      items: items.slice(0, MAX_ITEMS).map(toItemLine),
      ...(items.length > MAX_ITEMS ? { truncated: true } : {}),
    })
  },
})
