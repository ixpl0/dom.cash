import { and, desc, eq } from 'drizzle-orm'
import type { H3Event } from 'h3'
import { useDatabase } from '~~/server/db'
import { todo, user } from '~~/server/db/schema'
import { canAccessTodo, listTodoParticipantIds, notifyTodoParticipants } from '~~/server/services/todo'
import { assertTrashItemOwner, createNotInTrashError, deletingUser, hasDeletionDate, isInTrash, NOT_DELETED, toTrashItemOrigin } from '~~/server/services/trash/common'
import type { User } from '~~/shared/types'
import type { DeletedTodo } from '~~/shared/types/trash'

export const listDeletedTodos = async (viewerId: string, event: H3Event): Promise<DeletedTodo[]> => {
  const db = useDatabase(event)
  const todoRows = await db
    .select({
      id: todo.id,
      content: todo.content,
      ownerId: todo.userId,
      ownerUsername: user.username,
      deletedAt: todo.deletedAt,
      deletedById: todo.deletedById,
      deletedByUsername: deletingUser.username,
    })
    .from(todo)
    .innerJoin(user, eq(todo.userId, user.id))
    .leftJoin(deletingUser, eq(todo.deletedById, deletingUser.id))
    .where(and(isInTrash(todo.deletedAt), canAccessTodo(db, viewerId)))
    .orderBy(desc(todo.deletedAt), todo.id)

  return todoRows.filter(hasDeletionDate).map(todoRow => ({
    ...toTrashItemOrigin(todoRow, viewerId),
    kind: 'todo',
    content: todoRow.content,
  }))
}

export const restoreTodo = async (actor: User, todoId: string, event: H3Event): Promise<void> => {
  const db = useDatabase(event)
  const [todoRow] = await db
    .update(todo)
    .set(NOT_DELETED)
    .where(and(eq(todo.id, todoId), isInTrash(todo.deletedAt), canAccessTodo(db, actor.id)))
    .returning()

  if (!todoRow) {
    throw createNotInTrashError()
  }

  await notifyTodoParticipants(event, actor, todoRow, await listTodoParticipantIds(todoRow, event), 'todo_restored')
}

export const eraseTodo = async (actor: User, todoId: string, event: H3Event): Promise<void> => {
  const db = useDatabase(event)
  const [todoRow] = await db
    .select({ ownerId: todo.userId })
    .from(todo)
    .where(and(eq(todo.id, todoId), isInTrash(todo.deletedAt), canAccessTodo(db, actor.id)))
    .limit(1)

  if (!todoRow) {
    throw createNotInTrashError()
  }

  assertTrashItemOwner(todoRow.ownerId, actor.id)

  await db.delete(todo).where(and(eq(todo.id, todoId), isInTrash(todo.deletedAt)))
}
