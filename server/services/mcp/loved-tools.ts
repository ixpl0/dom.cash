import { z } from 'zod'
import { listConnections } from '~~/server/services/connections'
import { createLovedItem, deleteLovedItem, listLovedItems, listLovedShares, updateLovedItem, updateLovedShares } from '~~/server/services/loved'
import { createDeletedIdSchema, describeTrash, ERASE_ON_SITE_TEXT, RESTORE_ANNOTATIONS, toDeletionLine } from '~~/server/services/mcp/deletion'
import { createShareWithSchema, findUserIds, listContactNames, refuseUnknownPeople, toUsernames } from '~~/server/services/mcp/sharing'
import { ADD_ANNOTATIONS, CHANGE_ANNOTATIONS, defineMcpTool, toolError, toolResult } from '~~/server/services/mcp/tool-definition'
import { listDeletedLovedItems, restoreLovedItem } from '~~/server/services/trash/loved'
import {
  LOVED_MAX_SHARED_USERS,
  LOVED_TAG_MAX_LENGTH,
  LOVED_URL_MAX_LENGTH,
  lovedNoteSchema,
  lovedTagsSchema,
  lovedTitleSchema,
  lovedUrlSchema,
} from '~~/shared/schemas/loved'
import type { LovedItem } from '~~/shared/types/loved'
import { countLovedTags, filterLovedItems, normalizeLovedTag, normalizeLovedUrl } from '~~/shared/utils/loved'
import { getPlainDate } from '~~/shared/utils/shared/dates'

const MAX_ITEMS = 200

const ITEM_ID_MAX_LENGTH = 100

const CONTACTS_TOOL_NAME = 'list_loved_contacts'

const DELETED_TOOL_NAME = 'list_deleted_loved_items'

const RESTORE_TOOL_NAME = 'restore_loved_item'

const itemIdSchema = z.string().trim().min(1).max(ITEM_ID_MAX_LENGTH).describe('The id of the thing from list_loved_items')

const linkSchema = z.string().max(LOVED_URL_MAX_LENGTH)
  .transform(normalizeLovedUrl)
  .pipe(lovedUrlSchema.nullable())
  .nullable()
  .describe('A link to the thing, http or https. A link without a scheme gets https://, null or an empty string removes the link')

const shareWithSchema = createShareWithSchema(LOVED_MAX_SHARED_USERS)

const toItemLine = ({ id, title, url, note, tags, createdAt, isOwner, ownerUsername, sharedWith }: LovedItem, withId: boolean) => ({
  ...(withId ? { id } : {}),
  title,
  ...(url ? { url } : {}),
  ...(note ? { note } : {}),
  ...(tags.length > 0 ? { tags } : {}),
  savedOn: getPlainDate(createdAt),
  ...(isOwner ? {} : { owner: ownerUsername }),
  ...(sharedWith.length > 0 ? { sharedWith: toUsernames(sharedWith) } : {}),
})

export const listLovedItemsTool = defineMcpTool({
  name: 'list_loved_items',
  title: 'Loved things',
  description: 'Things the dom.cash user saved because they loved them and do not want to forget: products, recipes, places, '
    + 'books and anything else, including the ones shared with them. Each has a title and may have a link, a note and tags. '
    + 'Newest first. `tags` counts every tag in use, so a later call can filter by one. '
    + 'The query matches inside words, so short stems find every form. '
    + '`sharedAllWith` names the people who see all of the user\'s Loved. '
    + 'When the user allowed changes to Loved, every thing has the `id` that the tools changing it take.',
  scope: 'loved',
  input: z.object({
    query: z.string().trim().min(1).max(200).optional().describe('Words that must all occur in the title, note, link or tags'),
    tag: z.string().trim().min(1).max(LOVED_TAG_MAX_LENGTH).optional().describe('Only the things with this tag'),
  }),
  run: async ({ query, tag }, { event, user, scopes }) => {
    const [allItems, sharedAllWith] = await Promise.all([listLovedItems(user.id, event), listLovedShares(user.id, event)])
    const items = filterLovedItems(allItems, { query: query ?? '', tag: tag ? normalizeLovedTag(tag) : null })
    const tagCounts = countLovedTags(allItems)
    const withIds = scopes.includes('loved_write')

    return toolResult({
      count: items.length,
      ...(tagCounts.length > 0 ? { tags: Object.fromEntries(tagCounts.map(({ tag: name, count }) => [name, count])) } : {}),
      ...(sharedAllWith.length > 0 ? { sharedAllWith: toUsernames(sharedAllWith) } : {}),
      items: items.slice(0, MAX_ITEMS).map(item => toItemLine(item, withIds)),
      ...(items.length > MAX_ITEMS ? { truncated: true } : {}),
    })
  },
})

export const listLovedContactsTool = defineMcpTool({
  name: CONTACTS_TOOL_NAME,
  title: 'People to share Loved with',
  description: 'The people the dom.cash user can share Loved things with: their connections, who shared a budget with them. '
    + 'The tools that share things take these usernames.',
  scope: 'loved_write',
  input: z.object({}),
  run: async (_input, { event, user }) => toolResult({ contacts: await listContactNames(user.id, event) }),
})

export const addLovedItemTool = defineMcpTool({
  name: 'add_loved_item',
  title: 'Save a loved thing',
  description: 'Saves a new thing to the user\'s Loved: a recipe, a product, a place or anything else worth remembering. '
    + 'Tags are kept in lower case without "#"; prefer the tags already in use that list_loved_items counts. '
    + 'Everyone who sees all of the user\'s Loved sees the new thing too.',
  scope: 'loved_write',
  annotations: ADD_ANNOTATIONS,
  input: z.object({
    title: lovedTitleSchema.describe('What the thing is'),
    url: linkSchema.optional(),
    note: lovedNoteSchema.optional().describe('Anything worth remembering: ingredients, where to buy it, why it is good'),
    tags: lovedTagsSchema.optional().describe('Tags that group things, for example "recipe"'),
    shareWith: shareWithSchema.optional().describe('Usernames from list_loved_contacts who will see the thing and may change it'),
  }),
  run: async ({ shareWith, ...fields }, { event, user }) => {
    const { userIds, unknownUsernames } = findUserIds(shareWith ?? [], shareWith ? await listConnections(user.id, event) : [])

    if (unknownUsernames.length > 0) {
      return refuseUnknownPeople(unknownUsernames, CONTACTS_TOOL_NAME)
    }

    return toolResult(toItemLine(await createLovedItem(user, { ...fields, sharedWithUserIds: userIds }, event), true))
  },
})

export const updateLovedItemTool = defineMcpTool({
  name: 'update_loved_item',
  title: 'Change a loved thing',
  description: 'Changes a thing in Loved: only the given fields change, while `tags` and `shareWith` replace the whole list. '
    + 'Everyone the thing is shared with may change it, but only its owner changes who it is shared with.',
  scope: 'loved_write',
  annotations: CHANGE_ANNOTATIONS,
  input: z.object({
    id: itemIdSchema,
    title: lovedTitleSchema.optional(),
    url: linkSchema.optional(),
    note: lovedNoteSchema.optional(),
    tags: lovedTagsSchema.optional(),
    shareWith: shareWithSchema.optional().describe('Usernames who should see the thing besides its owner. An empty list stops sharing it'),
  }),
  run: async ({ id, shareWith, ...changes }, { event, user }) => {
    if (shareWith === undefined && Object.values(changes).every(value => value === undefined)) {
      return toolError('Nothing to change: give a field to change besides the id')
    }

    if (shareWith === undefined) {
      return toolResult(toItemLine(await updateLovedItem(user, id, changes, event), true))
    }

    const [connections, items] = await Promise.all([listConnections(user.id, event), listLovedItems(user.id, event)])
    const item = items.find(visibleItem => visibleItem.id === id)
    const { userIds, unknownUsernames } = findUserIds(shareWith, [...connections, ...(item?.sharedWith ?? [])])

    if (item?.isOwner && unknownUsernames.length > 0) {
      return refuseUnknownPeople(unknownUsernames, CONTACTS_TOOL_NAME)
    }

    return toolResult(toItemLine(await updateLovedItem(user, id, { ...changes, sharedWithUserIds: userIds }, event), true))
  },
})

export const deleteLovedItemTool = defineMcpTool({
  name: 'delete_loved_item',
  title: 'Delete a loved thing',
  description: `Deletes a thing from Loved for its owner and everyone it is shared with. ${describeTrash(RESTORE_TOOL_NAME)}.`,
  scope: 'loved_write',
  annotations: CHANGE_ANNOTATIONS,
  input: z.object({
    id: itemIdSchema,
  }),
  run: async ({ id }, { event, user }) => {
    await deleteLovedItem(user, id, event)

    return toolResult({ deleted: true })
  },
})

export const listDeletedLovedItemsTool = defineMcpTool({
  name: DELETED_TOOL_NAME,
  title: 'Deleted loved things',
  description: `The things deleted from Loved that ${RESTORE_TOOL_NAME} can bring back, including the ones shared with the user. `
    + `The latest deletion comes first. ${ERASE_ON_SITE_TEXT}`,
  scope: 'loved_write',
  input: z.object({}),
  run: async (_input, { event, user }) => {
    const items = await listDeletedLovedItems(user.id, event)

    return toolResult({
      count: items.length,
      items: items.slice(0, MAX_ITEMS).map(item => ({ id: item.id, title: item.title, ...toDeletionLine(item) })),
      ...(items.length > MAX_ITEMS ? { truncated: true } : {}),
    })
  },
})

export const restoreLovedItemTool = defineMcpTool({
  name: RESTORE_TOOL_NAME,
  title: 'Restore a deleted loved thing',
  description: 'Brings a thing deleted from Loved back as it was, for everyone who had it.',
  scope: 'loved_write',
  annotations: RESTORE_ANNOTATIONS,
  input: z.object({
    id: createDeletedIdSchema(DELETED_TOOL_NAME),
  }),
  run: async ({ id }, { event, user }) => {
    await restoreLovedItem(user, id, event)

    return toolResult({ restored: true })
  },
})

export const shareAllLovedTool = defineMcpTool({
  name: 'share_all_loved',
  title: 'Share all of Loved',
  description: 'Sets who sees all of the user\'s Loved, new things too; they may change and delete every thing in it. '
    + 'The list replaces the current one, so keep the people who should stay. An empty list stops sharing.',
  scope: 'loved_write',
  annotations: CHANGE_ANNOTATIONS,
  input: z.object({
    shareWith: shareWithSchema.describe('Usernames from list_loved_contacts'),
  }),
  run: async ({ shareWith }, { event, user }) => {
    const [connections, currentSharedWith] = await Promise.all([listConnections(user.id, event), listLovedShares(user.id, event)])
    const { userIds, unknownUsernames } = findUserIds(shareWith, [...connections, ...currentSharedWith])

    if (unknownUsernames.length > 0) {
      return refuseUnknownPeople(unknownUsernames, CONTACTS_TOOL_NAME)
    }

    return toolResult({ sharedAllWith: toUsernames(await updateLovedShares(user, userIds, event)) })
  },
})
