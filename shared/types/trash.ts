import type { z } from 'zod'
import type { trashItemReferenceSchema } from '~~/shared/schemas/trash'

export type TrashItemReference = z.infer<typeof trashItemReferenceSchema>

export type TrashKind = TrashItemReference['kind']

export interface TrashItemOrigin {
  id: string
  isOwner: boolean
  ownerUsername: string
  deletedAt: string
  isDeletedByViewer: boolean
  deletedByUsername: string | null
}

export interface DeletedTodo extends TrashItemOrigin {
  kind: 'todo'
  content: string
}

export interface DeletedLovedItem extends TrashItemOrigin {
  kind: 'loved'
  title: string
}

export interface DeletedDocFolder extends TrashItemOrigin {
  kind: 'docs_folder'
  name: string
  documentCount: number
}

export interface DeletedDocDocument extends TrashItemOrigin {
  kind: 'docs_document'
  title: string
  folderName: string
}

export interface DeletedDocImage extends TrashItemOrigin {
  kind: 'docs_image'
  documentTitle: string
  folderName: string
}

export interface DeletedMonth extends TrashItemOrigin {
  kind: 'budget_month'
  year: number
  month: number
  entryCount: number
}

export type TrashItem = DeletedTodo | DeletedLovedItem | DeletedDocFolder | DeletedDocDocument | DeletedDocImage | DeletedMonth

export interface TrashData {
  items: TrashItem[]
}
