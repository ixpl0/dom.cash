import { z } from 'zod'

export const TRASH_KEEP_DAYS = 30

export const TRASH_KINDS = ['todo', 'loved', 'docs_folder', 'docs_document', 'docs_image', 'budget_month'] as const

export const trashItemReferenceSchema = z.object({
  kind: z.enum(TRASH_KINDS),
  id: z.string().min(1).max(100),
})
