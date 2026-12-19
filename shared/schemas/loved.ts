import { z } from 'zod'

export const LOVED_TITLE_MAX_LENGTH = 200
export const LOVED_URL_MAX_LENGTH = 2000
export const LOVED_NOTE_MAX_LENGTH = 10000
export const LOVED_TAG_MAX_LENGTH = 30
export const LOVED_MAX_TAGS = 10
export const LOVED_MAX_SHARED_USERS = 50

export const lovedTitleSchema = z.string().trim().min(1).max(LOVED_TITLE_MAX_LENGTH)

export const lovedUrlSchema = z.string().trim().max(LOVED_URL_MAX_LENGTH).pipe(z.url({ protocol: /^https?$/ }))

export const lovedNoteSchema = z.string().trim().max(LOVED_NOTE_MAX_LENGTH)

export const lovedTagSchema = z.string().trim().min(1).max(LOVED_TAG_MAX_LENGTH)

export const lovedTagsSchema = z.array(lovedTagSchema).max(LOVED_MAX_TAGS)

const sharedWithUserIdsSchema = z.array(z.string()).max(LOVED_MAX_SHARED_USERS)

export const lovedItemFormSchema = z.object({
  title: lovedTitleSchema,
  url: lovedUrlSchema.nullable(),
  note: lovedNoteSchema,
  tags: lovedTagsSchema,
})

export const createLovedItemSchema = z.object({
  title: lovedTitleSchema,
  url: lovedUrlSchema.nullable().optional(),
  note: lovedNoteSchema.optional(),
  tags: lovedTagsSchema.optional(),
  sharedWithUserIds: sharedWithUserIdsSchema.optional(),
})

export const updateLovedItemSchema = z.object({
  title: lovedTitleSchema.optional(),
  url: lovedUrlSchema.nullable().optional(),
  note: lovedNoteSchema.optional(),
  tags: lovedTagsSchema.optional(),
  sharedWithUserIds: sharedWithUserIdsSchema.optional(),
})

export const updateLovedSharesSchema = z.object({
  sharedWithUserIds: sharedWithUserIdsSchema,
})
