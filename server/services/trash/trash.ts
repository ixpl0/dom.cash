import type { H3Event } from 'h3'
import {
  eraseDocument,
  eraseFolder,
  eraseImage,
  listDeletedDocuments,
  listDeletedFolders,
  listDeletedImages,
  restoreDocument,
  restoreFolder,
  restoreImage,
} from '~~/server/services/trash/docs'
import { eraseLovedItem, listDeletedLovedItems, restoreLovedItem } from '~~/server/services/trash/loved'
import { eraseMonth, listDeletedMonths, restoreMonth } from '~~/server/services/trash/months'
import { eraseTodo, listDeletedTodos, restoreTodo } from '~~/server/services/trash/todos'
import type { User } from '~~/shared/types'
import type { TrashItem, TrashItemReference, TrashKind } from '~~/shared/types/trash'

interface TrashSection {
  list: (viewerId: string, event: H3Event) => Promise<TrashItem[]>
  restore: (actor: User, id: string, event: H3Event) => Promise<void>
  erase: (actor: User, id: string, event: H3Event) => Promise<void>
}

const TRASH_SECTIONS: Record<TrashKind, TrashSection> = {
  todo: { list: listDeletedTodos, restore: restoreTodo, erase: eraseTodo },
  loved: { list: listDeletedLovedItems, restore: restoreLovedItem, erase: eraseLovedItem },
  docs_folder: { list: listDeletedFolders, restore: restoreFolder, erase: eraseFolder },
  docs_document: { list: listDeletedDocuments, restore: restoreDocument, erase: eraseDocument },
  docs_image: { list: listDeletedImages, restore: restoreImage, erase: eraseImage },
  budget_month: { list: listDeletedMonths, restore: restoreMonth, erase: eraseMonth },
}

export const listTrash = async (viewerId: string, event: H3Event): Promise<TrashItem[]> => {
  const items = await Promise.all(Object.values(TRASH_SECTIONS).map(({ list }) => list(viewerId, event)))
  return items.flat().sort((first, second) => second.deletedAt.localeCompare(first.deletedAt))
}

export const restoreFromTrash = (actor: User, { kind, id }: TrashItemReference, event: H3Event): Promise<void> =>
  TRASH_SECTIONS[kind].restore(actor, id, event)

export const eraseFromTrash = (actor: User, { kind, id }: TrashItemReference, event: H3Event): Promise<void> =>
  TRASH_SECTIONS[kind].erase(actor, id, event)
