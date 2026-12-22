import assert from 'node:assert/strict'
import { test } from 'node:test'
import { useDatabase } from '../../server/db'
import { budgetShare, lovedItem, lovedItemShare, lovedShare, user } from '../../server/db/schema'
import { createLovedItem, deleteLovedItem, listLovedItems, listLovedShares, updateLovedItem, updateLovedShares } from '../../server/services/loved'
import type { User } from '../../shared/types'
import type { NotificationEvent } from '../../shared/types/i18n'
import type { LovedItem } from '../../shared/types/loved'
import { ERROR_KEYS } from '../../shared/utils/shared/error-keys'
import { listenToNotifications } from './helpers/notifications'
import { createTestDatabase, type TestDatabase } from './helpers/test-database'

const toUser = (id: string): User => ({ id, username: `${id}@example.com`, mainCurrency: 'USD', isAdmin: false })

const owner = toUser('owner')
const friend = toUser('friend')
const neighbour = toUser('neighbour')
const stranger = toUser('stranger')

const createDatabaseWithFriends = async (): Promise<TestDatabase> => {
  const database = createTestDatabase()
  const db = useDatabase(database.event)
  await db.insert(user).values([owner, friend, neighbour, stranger].map(({ id, username }) => ({
    id,
    username,
    passwordHash: 'hash',
    mainCurrency: 'USD',
    createdAt: new Date(),
  })))
  await db.insert(budgetShare).values([friend, neighbour].map(({ id }) => ({
    id: `share-${id}`,
    ownerId: id,
    sharedWithId: owner.id,
    access: 'read' as const,
    createdAt: new Date(),
  })))
  return database
}

const readSharedWithIds = (database: TestDatabase, itemId: string): string[] =>
  database.sqlite.prepare('SELECT shared_with_id AS id FROM loved_item_share WHERE item_id = ? ORDER BY shared_with_id').all(itemId).map(row => String(row.id))

const pickContent = ({ title, url, note, tags }: LovedItem) => ({ title, url, note, tags })

test('createLovedItem keeps every tag once, in lower case and without the hash sign', async () => {
  const database = await createDatabaseWithFriends()

  const created = await createLovedItem(owner, { title: 'Pizza', tags: ['#Рецепт', 'рецепт ', '  Italian   food ', '#'] }, database.event)

  assert.deepEqual(pickContent(created), { title: 'Pizza', url: null, note: '', tags: ['рецепт', 'italian food'] })
  assert.equal(created.isOwner, true)
  assert.deepEqual((await listLovedItems(owner.id, database.event)).map(pickContent), [pickContent(created)])
})

test('createLovedItem shares a thing with connections once each and tells them about it', async (context) => {
  const database = await createDatabaseWithFriends()
  const friendNotifications = listenToNotifications(context, friend.id)

  const created = await createLovedItem(owner, { title: 'Chianti', sharedWithUserIds: [friend.id, friend.id] }, database.event)

  assert.deepEqual(created.sharedWith, [{ id: friend.id, username: friend.username }])
  assert.deepEqual(readSharedWithIds(database, created.id), [friend.id])
  assert.deepEqual(friendNotifications().map(({ type, params }) => [type, params.lovedTitle]), [['loved_created', 'Chianti']])
})

test('createLovedItem rejects a user who is not a connection and writes nothing', async () => {
  const database = await createDatabaseWithFriends()

  await assert.rejects(createLovedItem(owner, { title: 'Secret', sharedWithUserIds: [stranger.id] }, database.event), {
    statusCode: 400,
    message: ERROR_KEYS.INVALID_SHARED_USER,
  })
  assert.equal(await useDatabase(database.event).$count(lovedItem), 0)
})

test('updateLovedItem keeps the fields it was not given and removes the link with null', async () => {
  const database = await createDatabaseWithFriends()
  const created = await createLovedItem(owner, { title: 'Pizza', url: 'https://example.com/pizza', note: 'Dough overnight', tags: ['рецепт'] }, database.event)

  const renamed = await updateLovedItem(owner, created.id, { title: 'Margherita' }, database.event)
  assert.deepEqual(pickContent(renamed), { title: 'Margherita', url: 'https://example.com/pizza', note: 'Dough overnight', tags: ['рецепт'] })

  const unlinked = await updateLovedItem(owner, created.id, { url: null, tags: ['Итальянское', 'рецепт'] }, database.event)
  assert.deepEqual(pickContent(unlinked), { title: 'Margherita', url: null, note: 'Dough overnight', tags: ['итальянское', 'рецепт'] })
  assert.deepEqual((await listLovedItems(owner.id, database.event)).map(pickContent), [pickContent(unlinked)])
})

test('updateLovedItem lets a participant edit the thing but not its participants', async () => {
  const database = await createDatabaseWithFriends()
  const created = await createLovedItem(owner, { title: 'Chianti', sharedWithUserIds: [friend.id] }, database.event)

  const updated = await updateLovedItem(friend, created.id, { title: 'Chianti Classico', note: 'From Tuscany' }, database.event)
  assert.deepEqual(
    { ...pickContent(updated), isOwner: updated.isOwner, ownerUsername: updated.ownerUsername, sharedWith: updated.sharedWith },
    { title: 'Chianti Classico', url: null, note: 'From Tuscany', tags: [], isOwner: false, ownerUsername: owner.username, sharedWith: [] },
  )

  await assert.rejects(updateLovedItem(friend, created.id, { sharedWithUserIds: [] }, database.event), {
    statusCode: 403,
    message: ERROR_KEYS.CANNOT_MODIFY_SHARE_AS_NON_OWNER,
  })
  assert.deepEqual(readSharedWithIds(database, created.id), [friend.id])
})

test('updateLovedItem replaces the participants and tells a removed one about the title they knew', async (context) => {
  const database = await createDatabaseWithFriends()
  const created = await createLovedItem(owner, { title: 'Chianti', sharedWithUserIds: [friend.id, neighbour.id] }, database.event)
  const friendNotifications = listenToNotifications(context, friend.id)
  const neighbourNotifications = listenToNotifications(context, neighbour.id)

  const updated = await updateLovedItem(owner, created.id, { title: 'Chianti Classico', sharedWithUserIds: [neighbour.id] }, database.event)

  assert.deepEqual(updated.sharedWith.map(({ id }) => id), [neighbour.id])
  assert.deepEqual(readSharedWithIds(database, created.id), [neighbour.id])
  assert.deepEqual(friendNotifications().map(({ type, params }) => [type, params.lovedTitle]), [['loved_unshared', 'Chianti']])
  assert.deepEqual(neighbourNotifications().map(({ type, params }) => [type, params.lovedTitle]), [['loved_updated', 'Chianti Classico']])
})

test('updateLovedItem tells a participant added later that the thing is shared with them', async (context) => {
  const database = await createDatabaseWithFriends()
  const created = await createLovedItem(owner, { title: 'Chianti', sharedWithUserIds: [friend.id] }, database.event)
  const friendNotifications = listenToNotifications(context, friend.id)
  const neighbourNotifications = listenToNotifications(context, neighbour.id)

  await updateLovedItem(owner, created.id, { title: 'Chianti Classico', sharedWithUserIds: [friend.id, neighbour.id] }, database.event)

  assert.deepEqual(readSharedWithIds(database, created.id), [friend.id, neighbour.id])
  assert.deepEqual(friendNotifications().map(({ type, params }) => [type, params.lovedTitle]), [['loved_updated', 'Chianti Classico']])
  assert.deepEqual(neighbourNotifications().map(({ type, params }) => [type, params.lovedTitle]), [['loved_created', 'Chianti Classico']])
})

test('updateLovedItem keeps the participants and the fields when the new participants are invalid', async () => {
  const database = await createDatabaseWithFriends()
  const created = await createLovedItem(owner, { title: 'Chianti', sharedWithUserIds: [friend.id] }, database.event)

  await assert.rejects(updateLovedItem(owner, created.id, { title: 'Changed', sharedWithUserIds: [stranger.id] }, database.event), {
    statusCode: 400,
    message: ERROR_KEYS.INVALID_SHARED_USER,
  })
  assert.deepEqual(readSharedWithIds(database, created.id), [friend.id])
  assert.equal((await listLovedItems(owner.id, database.event))[0]?.title, 'Chianti')
})

test('a stranger can neither change nor delete a thing, and a missing one is not found', async () => {
  const database = await createDatabaseWithFriends()
  const created = await createLovedItem(owner, { title: 'Pizza' }, database.event)

  await assert.rejects(updateLovedItem(stranger, created.id, { title: 'Mine' }, database.event), {
    statusCode: 403,
    message: ERROR_KEYS.INSUFFICIENT_PERMISSIONS_UPDATE,
  })
  await assert.rejects(deleteLovedItem(stranger, created.id, database.event), {
    statusCode: 403,
    message: ERROR_KEYS.INSUFFICIENT_PERMISSIONS_DELETE,
  })
  await assert.rejects(updateLovedItem(owner, 'missing', { title: 'Pizza' }, database.event), {
    statusCode: 404,
    message: ERROR_KEYS.LOVED_ITEM_NOT_FOUND,
  })
})

test('deleteLovedItem lets a participant delete the thing, keeps its shares for the trash and tells the owner', async (context) => {
  const database = await createDatabaseWithFriends()
  const created = await createLovedItem(owner, { title: 'Chianti', sharedWithUserIds: [friend.id] }, database.event)
  const ownerNotifications = listenToNotifications(context, owner.id)

  await deleteLovedItem(friend, created.id, database.event)

  assert.deepEqual([await listLovedItems(owner.id, database.event), await listLovedItems(friend.id, database.event)], [[], []])
  assert.deepEqual(readSharedWithIds(database, created.id), [friend.id])
  assert.deepEqual(ownerNotifications().map(({ type, params }) => [type, params.lovedTitle]), [['loved_deleted', 'Chianti']])
})

test('listLovedItems shows own and shared things newest first without the viewer among participants', async () => {
  const database = await createDatabaseWithFriends()
  const db = useDatabase(database.event)
  const toRow = (id: string, userId: string, createdAt: string) => ({
    id,
    userId,
    title: id,
    note: '',
    tags: [],
    createdAt: new Date(createdAt),
    updatedAt: new Date(createdAt),
  })
  await db.insert(lovedItem).values([
    toRow('old', owner.id, '2026-01-01T00:00:00Z'),
    toRow('shared', friend.id, '2026-02-01T00:00:00Z'),
    toRow('new', owner.id, '2026-03-01T00:00:00Z'),
    toRow('hidden', stranger.id, '2026-04-01T00:00:00Z'),
  ])
  await db.insert(lovedItemShare).values({ id: 'shared-owner', itemId: 'shared', sharedWithId: owner.id, createdAt: new Date() })

  const items = await listLovedItems(owner.id, database.event)

  assert.deepEqual(items.map(({ id, isOwner, ownerUsername, sharedWith }) => ({ id, isOwner, ownerUsername, sharedWith })), [
    { id: 'new', isOwner: true, ownerUsername: owner.username, sharedWith: [] },
    { id: 'shared', isOwner: false, ownerUsername: friend.username, sharedWith: [] },
    { id: 'old', isOwner: true, ownerUsername: owner.username, sharedWith: [] },
  ])
  assert.deepEqual((await listLovedItems(friend.id, database.event))[0]?.sharedWith, [{ id: owner.id, username: owner.username }])
})

const readNotifications = (notifications: () => NotificationEvent[]) =>
  notifications().map(({ type, params }) => [type, params.lovedTitle])

const readVisibleTitles = async (database: TestDatabase, viewerId: string): Promise<string[]> =>
  (await listLovedItems(viewerId, database.event)).map(({ title }) => title).sort()

test('updateLovedShares shows every thing to a connection, new ones too, and tells them about it', async (context) => {
  const database = await createDatabaseWithFriends()
  await createLovedItem(owner, { title: 'Pizza' }, database.event)
  const friendNotifications = listenToNotifications(context, friend.id)

  const sharedWith = await updateLovedShares(owner, [friend.id, friend.id], database.event)
  await createLovedItem(owner, { title: 'Chianti' }, database.event)

  assert.deepEqual(sharedWith, [{ id: friend.id, username: friend.username }])
  assert.deepEqual(await listLovedShares(owner.id, database.event), [{ id: friend.id, username: friend.username }])
  assert.deepEqual(await readVisibleTitles(database, friend.id), ['Chianti', 'Pizza'])
  assert.deepEqual(
    (await listLovedItems(friend.id, database.event)).map(({ isOwner, ownerUsername, sharedWith: participants }) => ({ isOwner, ownerUsername, participants })),
    [false, false].map(isOwner => ({ isOwner, ownerUsername: owner.username, participants: [] })),
  )
  assert.deepEqual(await readVisibleTitles(database, neighbour.id), [])
  assert.deepEqual(readNotifications(friendNotifications), [['loved_section_shared', undefined], ['loved_created', 'Chianti']])
})

test('updateLovedShares refuses a user who is not a connection and keeps the people already chosen', async () => {
  const database = await createDatabaseWithFriends()
  await updateLovedShares(owner, [friend.id], database.event)

  await assert.rejects(updateLovedShares(owner, [friend.id, stranger.id], database.event), {
    statusCode: 400,
    message: ERROR_KEYS.INVALID_SHARED_USER,
  })
  assert.deepEqual((await listLovedShares(owner.id, database.event)).map(({ id }) => id), [friend.id])
})

test('a person who sees all of Loved changes and deletes things but not who sees them', async (context) => {
  const database = await createDatabaseWithFriends()
  const pizza = await createLovedItem(owner, { title: 'Pizza' }, database.event)
  const chianti = await createLovedItem(owner, { title: 'Chianti' }, database.event)
  await updateLovedShares(owner, [friend.id], database.event)
  const ownerNotifications = listenToNotifications(context, owner.id)

  const updated = await updateLovedItem(friend, pizza.id, { title: 'Pizza Margherita' }, database.event)
  await assert.rejects(updateLovedItem(friend, pizza.id, { sharedWithUserIds: [neighbour.id] }, database.event), {
    statusCode: 403,
    message: ERROR_KEYS.CANNOT_MODIFY_SHARE_AS_NON_OWNER,
  })
  await deleteLovedItem(friend, chianti.id, database.event)
  await assert.rejects(updateLovedItem(neighbour, pizza.id, { title: 'Mine' }, database.event), {
    statusCode: 403,
    message: ERROR_KEYS.INSUFFICIENT_PERMISSIONS_UPDATE,
  })

  assert.deepEqual({ title: updated.title, isOwner: updated.isOwner }, { title: 'Pizza Margherita', isOwner: false })
  assert.deepEqual(await readVisibleTitles(database, owner.id), ['Pizza Margherita'])
  assert.deepEqual(readNotifications(ownerNotifications), [['loved_updated', 'Pizza Margherita'], ['loved_deleted', 'Chianti']])
})

test('updateLovedShares stops showing all of Loved, keeps things shared one by one and tells the person', async (context) => {
  const database = await createDatabaseWithFriends()
  await createLovedItem(owner, { title: 'Pizza' }, database.event)
  await createLovedItem(owner, { title: 'Chianti', sharedWithUserIds: [friend.id] }, database.event)
  await updateLovedShares(owner, [friend.id, neighbour.id], database.event)
  assert.deepEqual(await readVisibleTitles(database, friend.id), ['Chianti', 'Pizza'])
  const friendNotifications = listenToNotifications(context, friend.id)
  const neighbourNotifications = listenToNotifications(context, neighbour.id)

  const sharedWith = await updateLovedShares(owner, [neighbour.id], database.event)

  assert.deepEqual(sharedWith.map(({ id }) => id), [neighbour.id])
  assert.deepEqual(await readVisibleTitles(database, friend.id), ['Chianti'])
  assert.deepEqual(await readVisibleTitles(database, neighbour.id), ['Chianti', 'Pizza'])
  assert.deepEqual(readNotifications(friendNotifications), [['loved_section_unshared', undefined]])
  assert.deepEqual(readNotifications(neighbourNotifications), [])
  assert.equal(await useDatabase(database.event).$count(lovedShare), 1)
})

test('a person removed from a thing they still see through all of Loved hears about the change, not about lost access', async (context) => {
  const database = await createDatabaseWithFriends()
  const chianti = await createLovedItem(owner, { title: 'Chianti', sharedWithUserIds: [friend.id] }, database.event)
  await updateLovedShares(owner, [friend.id], database.event)
  const friendNotifications = listenToNotifications(context, friend.id)

  await updateLovedItem(owner, chianti.id, { sharedWithUserIds: [] }, database.event)
  await deleteLovedItem(owner, chianti.id, database.event)

  assert.deepEqual(readNotifications(friendNotifications), [['loved_updated', 'Chianti'], ['loved_deleted', 'Chianti']])
})
