import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { useDatabase } from '../../server/db'
import { budgetShare, currency, entry, month, plan, user } from '../../server/db/schema'
import { changeMainCurrency } from '../../server/services/budget/currency'
import { createMonth, deleteMonth, loadMonths } from '../../server/services/budget/months'
import { getUserPlans, upsertPlan } from '../../server/services/budget/plans'
import { findReadableImage } from '../../server/services/docs/access'
import { createDocument, deleteDocument, updateDocument } from '../../server/services/docs/documents'
import { createFolder, deleteFolder, getFolderDetails, listFolders, updateFolder } from '../../server/services/docs/folders'
import { addImage, deleteImage, reorderImages } from '../../server/services/docs/images'
import { createLovedItem, deleteLovedItem, listLovedItems, updateLovedShares } from '../../server/services/loved'
import { countOverdueTodos, createTodo, deleteTodo, listTodos, setTodoCompletion, updateTodo } from '../../server/services/todo'
import { listDigestTodos } from '../../server/services/todo-digest'
import { eraseExpiredTrash } from '../../server/services/trash/erasure'
import { eraseFromTrash, listTrash, restoreFromTrash } from '../../server/services/trash/trash'
import { DOC_MAX_DOCUMENTS, DOC_MAX_IMAGES } from '../../shared/schemas/docs'
import type { User } from '../../shared/types'
import type { UploadDocImageQuery } from '../../shared/types/docs'
import type { NotificationEvent } from '../../shared/types/i18n'
import type { TrashItem, TrashItemReference } from '../../shared/types/trash'
import { ERROR_KEYS, type ErrorKey } from '../../shared/utils/shared/error-keys'
import { listenToNotifications } from './helpers/notifications'
import { createTestDatabase, type TestDatabase } from './helpers/test-database'

const NOW = new Date('2026-12-23T12:00:00Z')

const MS_PER_HOUR = 60 * 60 * 1000

const MS_PER_DAY = 24 * MS_PER_HOUR

const toUser = (id: string): User => ({ id, username: `${id}@example.com`, mainCurrency: 'USD', isAdmin: false })

const owner = toUser('owner')
const friend = toUser('friend')
const reader = toUser('reader')
const stranger = toUser('stranger')

const createDatabaseWithPeople = async (): Promise<TestDatabase> => {
  const database = createTestDatabase()
  const db = useDatabase(database.event)
  await db.insert(user).values([owner, friend, reader, stranger].map(({ id, username }) => ({
    id,
    username,
    passwordHash: 'hash',
    mainCurrency: 'USD',
    createdAt: NOW,
  })))
  await db.insert(budgetShare).values([
    { id: 'friend-shares', ownerId: friend.id, sharedWithId: owner.id, access: 'read' as const, createdAt: NOW },
    { id: 'reader-shares', ownerId: reader.id, sharedWithId: owner.id, access: 'read' as const, createdAt: NOW },
    { id: 'friend-writes', ownerId: owner.id, sharedWithId: friend.id, access: 'write' as const, createdAt: NOW },
    { id: 'reader-reads', ownerId: owner.id, sharedWithId: reader.id, access: 'read' as const, createdAt: NOW },
  ])
  return database
}

const pinClock = (context: TestContext): void => {
  context.mock.timers.enable({ apis: ['Date'], now: NOW })
}

const refusal = (statusCode: number, message: ErrorKey) => ({ statusCode, message })

const NOT_IN_TRASH = refusal(404, ERROR_KEYS.TRASH_ITEM_NOT_FOUND)

const countRows = (database: TestDatabase, table: string): number =>
  Number(database.sqlite.prepare(`SELECT count(*) AS total FROM ${table}`).get()?.total)

const readTypes = (readNotifications: () => NotificationEvent[]): string[] => readNotifications().map(({ type }) => type)

const readTrashIds = async (viewer: User, database: TestDatabase): Promise<string[]> =>
  (await listTrash(viewer.id, database.event)).map(({ id }) => id)

const JPEG_BYTES = Uint8Array.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10])

const uploadPhoto = async (documentId: string, fileName: string, database: TestDatabase): Promise<string> => {
  const query: UploadDocImageQuery = {
    fileName,
    originalSize: JPEG_BYTES.byteLength,
    previewSize: JPEG_BYTES.byteLength,
    thumbnailSize: JPEG_BYTES.byteLength,
    width: 1200,
    height: 800,
  }
  const body = Uint8Array.from([...JPEG_BYTES, ...JPEG_BYTES, ...JPEG_BYTES])
  return (await addImage(owner, documentId, query, body, database.event)).imageId
}

const createSharedDocument = async (database: TestDatabase) => {
  const folder = await createFolder(owner, { name: 'Andrew', sharedWithUserIds: [friend.id] }, database.event)
  const { id } = await createDocument(owner, folder.id, { title: 'Passport', fields: [{ name: 'Number', value: '4510' }] }, database.event)
  const document = await updateDocument(owner, id, { expiresOn: '2030-01-01' }, database.event)
  return { folder, document }
}

const readFileNames = async (folderId: string, database: TestDatabase): Promise<string[]> =>
  (await getFolderDetails(owner, folderId, database.event)).documents.flatMap(({ images }) => images.map(({ fileName }) => fileName))

const findMonth = async (monthId: string, database: TestDatabase) => {
  const [monthRow] = await useDatabase(database.event).query.month.findMany({ where: (table, { eq }) => eq(table.id, monthId) })
  assert.ok(monthRow)
  return monthRow
}

const createBudget = async (database: TestDatabase): Promise<void> => {
  const db = useDatabase(database.event)
  await db.insert(currency).values([
    { date: '2026-11-01', rates: { USD: 1, EUR: 0.8 } },
    { date: '2026-12-01', rates: { USD: 1, EUR: 0.5 } },
  ])
  await db.insert(month).values([
    { id: 'november', userId: owner.id, year: 2026, month: 10 },
    { id: 'december', userId: owner.id, year: 2026, month: 11 },
  ])
  await db.insert(entry).values([
    { id: 'z-bank', monthId: 'december', kind: 'balance', description: 'Bank', amount: 1000.1, currency: 'USD' },
    { id: 'm-crypto', monthId: 'december', kind: 'balance', description: 'Crypto', amount: 0.00012345, currency: 'BTC' },
    { id: 'a-salary', monthId: 'december', kind: 'income', description: 'Salary', amount: 0.1 + 0.2, currency: 'EUR', date: '2026-12-05' },
    { id: 'c-rent', monthId: 'december', kind: 'expense', description: 'Rent', amount: 1200, currency: 'USD', date: '2026-12-01', isOptional: false },
    { id: 'b-cinema', monthId: 'december', kind: 'expense', description: 'Cinema', amount: 50, currency: 'USD', date: null, isOptional: true },
    { id: 'november-bank', monthId: 'november', kind: 'balance', description: 'Bank', amount: 900, currency: 'USD' },
  ])
  await db.insert(plan).values([
    { id: 'plan-november', userId: owner.id, year: 2026, month: 10, plannedBalanceChange: 100, comment: null },
    { id: 'plan-december', userId: owner.id, year: 2026, month: 11, plannedBalanceChange: -700, comment: 'Gifts' },
  ])
}

test('a deleted task leaves every list and comes back exactly as it was', async (context) => {
  pinClock(context)
  const database = await createDatabaseWithPeople()
  const milk = await createTodo(owner, {
    content: 'Buy milk',
    plannedDate: '2026-12-22T00:00',
    recurrence: { type: 'interval', value: 2, unit: 'day' },
    sharedWithUserIds: [friend.id],
  }, database.event)
  const bread = await createTodo(owner, { content: 'Buy bread' }, database.event)
  const tasksBefore = await listTodos(friend.id, database.event)
  context.mock.timers.tick(MS_PER_HOUR)

  await deleteTodo(friend, milk.id, database.event)

  assert.deepEqual((await listTodos(owner.id, database.event)).map(({ id }) => id), [bread.id])
  assert.deepEqual(await listTodos(friend.id, database.event), [])
  assert.equal(await countOverdueTodos(owner.id, '2026-12-23', database.event), 0)
  assert.deepEqual((await listDigestTodos(owner.id, '2026-12-23', useDatabase(database.event))).map(({ content }) => content), ['Buy bread'])
  await assert.rejects(updateTodo(owner, milk.id, { content: 'Mine' }, database.event), refusal(404, ERROR_KEYS.TODO_NOT_FOUND))
  await assert.rejects(setTodoCompletion(owner, milk.id, { isCompleted: true, plannedDate: '2026-12-22' }, database.event), refusal(404, ERROR_KEYS.TODO_NOT_FOUND))
  await assert.rejects(deleteTodo(owner, milk.id, database.event), refusal(404, ERROR_KEYS.TODO_NOT_FOUND))

  const origin = { id: milk.id, ownerUsername: owner.username, deletedAt: '2026-12-23T13:00:00.000Z', deletedByUsername: friend.username }
  assert.deepEqual(await listTrash(owner.id, database.event), [{ ...origin, isOwner: true, isDeletedByViewer: false, kind: 'todo', content: 'Buy milk' }])
  assert.deepEqual(await listTrash(friend.id, database.event), [{ ...origin, isOwner: false, isDeletedByViewer: true, kind: 'todo', content: 'Buy milk' }])
  assert.deepEqual(await listTrash(stranger.id, database.event), [])

  const ownerNotifications = listenToNotifications(context, owner.id)
  const friendNotifications = listenToNotifications(context, friend.id)
  await assert.rejects(restoreFromTrash(stranger, { kind: 'todo', id: milk.id }, database.event), NOT_IN_TRASH)
  await restoreFromTrash(friend, { kind: 'todo', id: milk.id }, database.event)

  assert.deepEqual(await listTodos(friend.id, database.event), tasksBefore)
  assert.deepEqual(await listTrash(owner.id, database.event), [])
  assert.deepEqual(ownerNotifications().map(({ type, params }) => ({ type, params })), [
    { type: 'todo_restored', params: { username: friend.username, todoContent: 'Buy milk' } },
  ])
  assert.deepEqual(friendNotifications(), [])
  await assert.rejects(restoreFromTrash(friend, { kind: 'todo', id: milk.id }, database.event), NOT_IN_TRASH)
})

test('a deleted loved thing comes back exactly as it was for everyone who saw it', async (context) => {
  pinClock(context)
  const database = await createDatabaseWithPeople()
  const pizza = await createLovedItem(owner, { title: 'Pizza', url: 'https://example.com/', note: 'Thin', tags: ['recipe'], sharedWithUserIds: [friend.id] }, database.event)
  await updateLovedShares(owner, [reader.id], database.event)
  const itemsBefore = await listLovedItems(friend.id, database.event)

  await deleteLovedItem(reader, pizza.id, database.event)

  assert.deepEqual(await Promise.all([owner, friend, reader].map(async ({ id }) => (await listLovedItems(id, database.event)).length)), [0, 0, 0])
  await assert.rejects(deleteLovedItem(owner, pizza.id, database.event), refusal(404, ERROR_KEYS.LOVED_ITEM_NOT_FOUND))
  assert.deepEqual(await listTrash(friend.id, database.event), [{
    id: pizza.id,
    isOwner: false,
    ownerUsername: owner.username,
    deletedAt: NOW.toISOString(),
    isDeletedByViewer: false,
    deletedByUsername: reader.username,
    kind: 'loved',
    title: 'Pizza',
  }])
  assert.deepEqual(await readTrashIds(reader, database), [pizza.id])
  assert.deepEqual(await readTrashIds(stranger, database), [])

  const ownerNotifications = listenToNotifications(context, owner.id)
  const readerNotifications = listenToNotifications(context, reader.id)
  await restoreFromTrash(friend, { kind: 'loved', id: pizza.id }, database.event)

  assert.deepEqual(await listLovedItems(friend.id, database.event), itemsBefore)
  assert.deepEqual(readTypes(ownerNotifications), ['loved_restored'])
  assert.deepEqual(readTypes(readerNotifications), ['loved_restored'])
})

test('a deleted folder comes back with its documents, photos and participants', async (context) => {
  pinClock(context)
  const database = await createDatabaseWithPeople()
  const { folder, document } = await createSharedDocument(database)
  const imageId = await uploadPhoto(document.id, 'page.jpg', database)
  const foldersBefore = await listFolders(friend.id, database.event)
  const detailsBefore = await getFolderDetails(friend, folder.id, database.event)
  const filesBefore = database.docsBucket.getKeys()

  await deleteFolder(friend, folder.id, database.event)

  assert.deepEqual(await listFolders(owner.id, database.event), [])
  await assert.rejects(getFolderDetails(owner, folder.id, database.event), refusal(404, ERROR_KEYS.DOCS_FOLDER_NOT_FOUND))
  await assert.rejects(updateFolder(owner, folder.id, { name: 'Mine' }, database.event), refusal(404, ERROR_KEYS.DOCS_FOLDER_NOT_FOUND))
  await assert.rejects(createDocument(owner, folder.id, { title: 'Late' }, database.event), refusal(404, ERROR_KEYS.DOCS_FOLDER_NOT_FOUND))
  await assert.rejects(deleteDocument(owner, document.id, database.event), refusal(404, ERROR_KEYS.DOCS_DOCUMENT_NOT_FOUND))
  await assert.rejects(deleteImage(owner, imageId, database.event), refusal(404, ERROR_KEYS.DOCS_IMAGE_NOT_FOUND))
  assert.deepEqual(database.docsBucket.getKeys(), filesBefore)
  assert.deepEqual(await listTrash(owner.id, database.event), [{
    id: folder.id,
    isOwner: true,
    ownerUsername: owner.username,
    deletedAt: NOW.toISOString(),
    isDeletedByViewer: false,
    deletedByUsername: friend.username,
    kind: 'docs_folder',
    name: 'Andrew',
    documentCount: 1,
  }])

  const friendNotifications = listenToNotifications(context, friend.id)
  await restoreFromTrash(owner, { kind: 'docs_folder', id: folder.id }, database.event)

  assert.deepEqual(await listFolders(friend.id, database.event), foldersBefore)
  assert.deepEqual(await getFolderDetails(friend, folder.id, database.event), detailsBefore)
  assert.deepEqual(readTypes(friendNotifications), ['docs_folder_restored'])
})

test('a deleted document leaves the folder and comes back with its fields, date and photos', async (context) => {
  pinClock(context)
  const database = await createDatabaseWithPeople()
  const { folder, document } = await createSharedDocument(database)
  await uploadPhoto(document.id, 'page.jpg', database)
  const detailsBefore = await getFolderDetails(owner, folder.id, database.event)

  await deleteDocument(owner, document.id, database.event)

  const [folderSummary] = await listFolders(friend.id, database.event)
  assert.deepEqual([folderSummary?.documentTitles, folderSummary?.documentExpiryDates], [[], []])
  assert.deepEqual(detailsBefore.documents.map(({ expiresOn }) => expiresOn), ['2030-01-01'])
  assert.deepEqual((await getFolderDetails(owner, folder.id, database.event)).documents, [])
  assert.deepEqual(await listTrash(friend.id, database.event), [{
    id: document.id,
    isOwner: false,
    ownerUsername: owner.username,
    deletedAt: NOW.toISOString(),
    isDeletedByViewer: false,
    deletedByUsername: owner.username,
    kind: 'docs_document',
    title: 'Passport',
    folderName: 'Andrew',
  }])

  const ownerNotifications = listenToNotifications(context, owner.id)
  await restoreFromTrash(friend, { kind: 'docs_document', id: document.id }, database.event)

  assert.deepEqual(await getFolderDetails(owner, folder.id, database.event), detailsBefore)
  assert.deepEqual(ownerNotifications().map(({ type, params }) => ({ type, params })), [
    { type: 'docs_document_restored', params: { username: friend.username, folderName: 'Andrew', documentTitle: 'Passport' } },
  ])
})

test('a deleted photo comes back to its place and can be seen while it is in the trash', async (context) => {
  pinClock(context)
  const database = await createDatabaseWithPeople()
  const { folder, document } = await createSharedDocument(database)
  await uploadPhoto(document.id, 'page-1.jpg', database)
  const secondId = await uploadPhoto(document.id, 'page-2.jpg', database)
  await uploadPhoto(document.id, 'page-3.jpg', database)

  const updated = await deleteImage(friend, secondId, database.event)
  await uploadPhoto(document.id, 'page-4.jpg', database)

  assert.deepEqual(updated.images.map(({ fileName }) => fileName), ['page-1.jpg', 'page-3.jpg'])
  assert.deepEqual(await listTrash(owner.id, database.event), [{
    id: secondId,
    isOwner: true,
    ownerUsername: owner.username,
    deletedAt: NOW.toISOString(),
    isDeletedByViewer: false,
    deletedByUsername: friend.username,
    kind: 'docs_image',
    documentTitle: 'Passport',
    folderName: 'Andrew',
  }])
  assert.equal((await findReadableImage(secondId, friend.id, database.event)).imageRow.fileName, 'page-2.jpg')
  await assert.rejects(findReadableImage(secondId, stranger.id, database.event), refusal(404, ERROR_KEYS.DOCS_IMAGE_NOT_FOUND))

  const friendNotifications = listenToNotifications(context, friend.id)
  await restoreFromTrash(owner, { kind: 'docs_image', id: secondId }, database.event)

  assert.deepEqual(await readFileNames(folder.id, database), ['page-1.jpg', 'page-2.jpg', 'page-3.jpg', 'page-4.jpg'])
  assert.deepEqual(readTypes(friendNotifications), ['docs_images_changed'])
})

test('photos are sorted without the deleted ones', async () => {
  const database = await createDatabaseWithPeople()
  const { document } = await createSharedDocument(database)
  const firstId = await uploadPhoto(document.id, 'page-1.jpg', database)
  const secondId = await uploadPhoto(document.id, 'page-2.jpg', database)
  const thirdId = await uploadPhoto(document.id, 'page-3.jpg', database)
  await deleteImage(owner, firstId, database.event)

  const reordered = await reorderImages(owner, document.id, [thirdId, secondId], database.event)

  assert.deepEqual(reordered.images.map(({ id }) => id), [thirdId, secondId])
})

test('documents and photos wait for the folder and the document they were in', async (context) => {
  pinClock(context)
  const database = await createDatabaseWithPeople()
  const { folder, document } = await createSharedDocument(database)
  const imageId = await uploadPhoto(document.id, 'page.jpg', database)
  const folderReference: TrashItemReference = { kind: 'docs_folder', id: folder.id }
  const documentReference: TrashItemReference = { kind: 'docs_document', id: document.id }
  const imageReference: TrashItemReference = { kind: 'docs_image', id: imageId }
  await deleteImage(owner, imageId, database.event)
  await deleteDocument(owner, document.id, database.event)
  assert.deepEqual(await readTrashIds(owner, database), [document.id])
  await assert.rejects(restoreFromTrash(owner, imageReference, database.event), refusal(409, ERROR_KEYS.TRASH_DOCUMENT_DELETED))

  await deleteFolder(owner, folder.id, database.event)
  assert.deepEqual((await listTrash(owner.id, database.event)).map(item => [item.id, item.kind === 'docs_folder' && item.documentCount]), [[folder.id, 0]])
  await assert.rejects(restoreFromTrash(owner, documentReference, database.event), refusal(409, ERROR_KEYS.TRASH_FOLDER_DELETED))
  await assert.rejects(restoreFromTrash(owner, imageReference, database.event), refusal(409, ERROR_KEYS.TRASH_FOLDER_DELETED))

  await restoreFromTrash(owner, folderReference, database.event)
  assert.deepEqual(await readTrashIds(owner, database), [document.id])
  await restoreFromTrash(owner, documentReference, database.event)
  assert.deepEqual(await readTrashIds(owner, database), [imageId])
  assert.deepEqual(await readFileNames(folder.id, database), [])
  await restoreFromTrash(owner, imageReference, database.event)
  assert.deepEqual(await readTrashIds(owner, database), [])
  assert.deepEqual(await readFileNames(folder.id, database), ['page.jpg'])
})

test('documents and photos come back only while there is room, and deleted ones take no room', async () => {
  const database = await createDatabaseWithPeople()
  const { folder, document } = await createSharedDocument(database)
  const deletedDocument = await createDocument(owner, folder.id, { title: 'Old' }, database.event)
  const deletedImageId = await uploadPhoto(document.id, 'old.jpg', database)
  await deleteDocument(owner, deletedDocument.id, database.event)
  await deleteImage(owner, deletedImageId, database.event)
  const insertDocument = database.sqlite.prepare('INSERT INTO doc_document (id, folder_id, title, fields, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
  const insertImage = database.sqlite.prepare('INSERT INTO doc_image (id, document_id, position, file_name, content_type, size, stored_size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  Array.from({ length: DOC_MAX_DOCUMENTS - 2 }, (_, index) => insertDocument.run(`document-${index}`, folder.id, 'Page', '[]', index, index))
  Array.from({ length: DOC_MAX_IMAGES - 1 }, (_, index) => insertImage.run(`image-${index}`, document.id, index, 'page.jpg', 'image/jpeg', 1, 3, index))

  const lastDocument = await createDocument(owner, folder.id, { title: 'Last' }, database.event)
  const lastImageId = await uploadPhoto(document.id, 'last.jpg', database)

  await assert.rejects(restoreFromTrash(owner, { kind: 'docs_document', id: deletedDocument.id }, database.event), refusal(400, ERROR_KEYS.DOCS_TOO_MANY_DOCUMENTS))
  await assert.rejects(restoreFromTrash(owner, { kind: 'docs_image', id: deletedImageId }, database.event), refusal(400, ERROR_KEYS.DOCS_TOO_MANY_IMAGES))
  await deleteDocument(owner, lastDocument.id, database.event)
  await deleteImage(owner, lastImageId, database.event)
  await restoreFromTrash(owner, { kind: 'docs_document', id: deletedDocument.id }, database.event)
  await restoreFromTrash(owner, { kind: 'docs_image', id: deletedImageId }, database.event)
  assert.deepEqual((await readTrashIds(owner, database)).toSorted(), [lastDocument.id, lastImageId].toSorted())
})

test('a deleted month comes back with the same entries, their order and the plan', async (context) => {
  pinClock(context)
  const database = await createDatabaseWithPeople()
  await createBudget(database)
  const monthsBefore = await loadMonths(owner.id, 'all', database.event)
  const plansBefore = await getUserPlans(owner.id, database.event)

  await deleteMonth(friend.id, await findMonth('december', database), database.event)

  assert.deepEqual((await loadMonths(owner.id, 'all', database.event)).map(({ id }) => id), ['november'])
  assert.deepEqual((await getUserPlans(owner.id, database.event)).map(({ id }) => id), ['plan-november'])
  assert.deepEqual(await listTrash(owner.id, database.event), [{
    id: 'december',
    isOwner: true,
    ownerUsername: owner.username,
    deletedAt: NOW.toISOString(),
    isDeletedByViewer: false,
    deletedByUsername: friend.username,
    kind: 'budget_month',
    year: 2026,
    month: 11,
    entryCount: 5,
  }])

  await restoreFromTrash(owner, { kind: 'budget_month', id: 'december' }, database.event)

  assert.deepEqual(await loadMonths(owner.id, 'all', database.event), monthsBefore)
  assert.deepEqual(await getUserPlans(owner.id, database.event), plansBefore)
  assert.deepEqual([countRows(database, 'deleted_month'), countRows(database, 'deleted_entry')], [0, 0])
  await assert.rejects(restoreFromTrash(owner, { kind: 'budget_month', id: 'december' }, database.event), NOT_IN_TRASH)
})

test('only people who may change the budget see its deleted months and bring them back', async (context) => {
  pinClock(context)
  const database = await createDatabaseWithPeople()
  await createBudget(database)
  await deleteMonth(owner.id, await findMonth('december', database), database.event)
  const reference: TrashItemReference = { kind: 'budget_month', id: 'december' }

  assert.deepEqual(await readTrashIds(friend, database), ['december'])
  assert.deepEqual(await readTrashIds(reader, database), [])
  await assert.rejects(restoreFromTrash(reader, reference, database.event), NOT_IN_TRASH)
  await assert.rejects(eraseFromTrash(friend, reference, database.event), refusal(403, ERROR_KEYS.TRASH_OWNER_ONLY))

  await restoreFromTrash(friend, reference, database.event)
  assert.deepEqual((await loadMonths(owner.id, 'all', database.event)).map(({ id }) => id), ['december', 'november'])
})

test('a month created again keeps the deleted one in the trash', async () => {
  const database = await createDatabaseWithPeople()
  await createBudget(database)
  await deleteMonth(owner.id, await findMonth('december', database), database.event)
  const newMonth = await createMonth({ year: 2026, month: 11, targetUserId: owner.id }, database.event)
  const reference: TrashItemReference = { kind: 'budget_month', id: 'december' }

  await assert.rejects(restoreFromTrash(owner, reference, database.event), refusal(409, ERROR_KEYS.TRASH_MONTH_EXISTS))
  assert.deepEqual([countRows(database, 'deleted_month'), countRows(database, 'deleted_entry')], [1, 5])

  await deleteMonth(owner.id, await findMonth(newMonth.id, database), database.event)
  await restoreFromTrash(owner, reference, database.event)
  assert.deepEqual((await loadMonths(owner.id, 'all', database.event)).map(({ id }) => id), ['december', 'november'])
  assert.deepEqual(await readTrashIds(owner, database), [newMonth.id])
})

test('the plan of a returned month follows the main currency and gives way to a newer plan', async () => {
  const database = await createDatabaseWithPeople()
  await createBudget(database)
  await deleteMonth(owner.id, await findMonth('december', database), database.event)
  await deleteMonth(owner.id, await findMonth('november', database), database.event)
  await changeMainCurrency(owner.id, 'EUR', database.event)
  await upsertPlan(owner.id, 2026, 10, 5, 'Newer', database.event)

  await restoreFromTrash(owner, { kind: 'budget_month', id: 'december' }, database.event)
  await restoreFromTrash(owner, { kind: 'budget_month', id: 'november' }, database.event)

  assert.deepEqual((await getUserPlans(owner.id, database.event)).map(({ month: planMonth, plannedBalanceChange, comment }) => [planMonth, plannedBalanceChange, comment]), [
    [10, 5, 'Newer'],
    [11, -350, 'Gifts'],
  ])
})

test('a month without entries and a plan goes to the trash and back too', async () => {
  const database = await createDatabaseWithPeople()
  await useDatabase(database.event).insert(currency).values({ date: '2027-01-01', rates: { USD: 1 } })
  const emptyMonth = await createMonth({ year: 2027, month: 0, targetUserId: owner.id }, database.event)

  await deleteMonth(owner.id, await findMonth(emptyMonth.id, database), database.event)
  const [item] = await listTrash(owner.id, database.event)
  await restoreFromTrash(owner, { kind: 'budget_month', id: emptyMonth.id }, database.event)

  assert.equal(item?.kind === 'budget_month' && item.entryCount, 0)
  assert.deepEqual((await loadMonths(owner.id, 'all', database.event)).map(({ id }) => id), [emptyMonth.id])
  assert.deepEqual(await getUserPlans(owner.id, database.event), [])
})

const fillTrash = async (database: TestDatabase) => {
  const task = await createTodo(owner, { content: 'Buy milk', sharedWithUserIds: [friend.id] }, database.event)
  const item = await createLovedItem(owner, { title: 'Pizza', sharedWithUserIds: [friend.id] }, database.event)
  const { folder } = await createSharedDocument(database)
  const { folder: keptFolder, document: keptDocument } = await createSharedDocument(database)
  const folderDocument = await createDocument(owner, folder.id, { title: 'In the folder' }, database.event)
  const document = await createDocument(owner, keptFolder.id, { title: 'Insurance' }, database.event)
  await uploadPhoto(folderDocument.id, 'folder.jpg', database)
  await uploadPhoto(document.id, 'document.jpg', database)
  await uploadPhoto(keptDocument.id, 'kept.jpg', database)
  const imageId = await uploadPhoto(keptDocument.id, 'photo.jpg', database)
  await createBudget(database)

  await deleteTodo(owner, task.id, database.event)
  await deleteLovedItem(owner, item.id, database.event)
  await deleteFolder(owner, folder.id, database.event)
  await deleteDocument(owner, document.id, database.event)
  await deleteImage(owner, imageId, database.event)
  await deleteMonth(owner.id, await findMonth('december', database), database.event)

  const references: TrashItemReference[] = [
    { kind: 'todo', id: task.id },
    { kind: 'loved', id: item.id },
    { kind: 'docs_folder', id: folder.id },
    { kind: 'docs_document', id: document.id },
    { kind: 'docs_image', id: imageId },
    { kind: 'budget_month', id: 'december' },
  ]
  return { references, keptFolder, keptDocument }
}

const CONTENT_TABLES = ['todo', 'todo_share', 'loved_item', 'loved_item_share', 'doc_folder', 'doc_document', 'doc_image', 'month', 'deleted_month', 'deleted_entry']

const readRowCounts = (database: TestDatabase): number[] => CONTENT_TABLES.map(table => countRows(database, table))

const ROW_COUNTS_WITH_TRASH = [1, 1, 1, 1, 2, 4, 4, 1, 1, 5]

const ROW_COUNTS_AFTER_ERASURE = [0, 0, 0, 0, 1, 1, 1, 1, 0, 0]

const toReference = ({ kind, id }: TrashItem): TrashItemReference => ({ kind, id })

const sortReferences = (references: readonly TrashItemReference[]): TrashItemReference[] =>
  references.toSorted((first, second) => first.kind.localeCompare(second.kind))

test('only the owner erases a thing for good, and its files go with it', async () => {
  const database = await createDatabaseWithPeople()
  const { references, keptFolder, keptDocument } = await fillTrash(database)
  assert.deepEqual(sortReferences((await listTrash(owner.id, database.event)).map(toReference)), sortReferences(references))
  assert.deepEqual(readRowCounts(database), ROW_COUNTS_WITH_TRASH)

  for (const reference of references) {
    await assert.rejects(eraseFromTrash(stranger, reference, database.event), NOT_IN_TRASH, reference.kind)
    await assert.rejects(eraseFromTrash(friend, reference, database.event), refusal(403, ERROR_KEYS.TRASH_OWNER_ONLY), reference.kind)
    await eraseFromTrash(owner, reference, database.event)
    await assert.rejects(eraseFromTrash(owner, reference, database.event), NOT_IN_TRASH, reference.kind)
    await assert.rejects(restoreFromTrash(owner, reference, database.event), NOT_IN_TRASH, reference.kind)
  }

  assert.deepEqual(await listTrash(owner.id, database.event), [])
  assert.deepEqual(readRowCounts(database), ROW_COUNTS_AFTER_ERASURE)
  assert.equal(database.docsBucket.getKeys().length, 3)
  assert.ok(database.docsBucket.getKeys().every(key => key.startsWith(`docs/${keptFolder.id}/${keptDocument.id}/`)))
})

test('things that are not deleted cannot be erased or restored through the trash', async () => {
  const database = await createDatabaseWithPeople()
  const task = await createTodo(owner, { content: 'Buy milk' }, database.event)
  const item = await createLovedItem(owner, { title: 'Pizza' }, database.event)
  const { folder, document } = await createSharedDocument(database)
  const imageId = await uploadPhoto(document.id, 'page.jpg', database)
  await createBudget(database)
  const countsBefore = readRowCounts(database)
  const references: TrashItemReference[] = [
    { kind: 'todo', id: task.id },
    { kind: 'loved', id: item.id },
    { kind: 'docs_folder', id: folder.id },
    { kind: 'docs_document', id: document.id },
    { kind: 'docs_image', id: imageId },
    { kind: 'budget_month', id: 'december' },
  ]

  for (const reference of references) {
    await assert.rejects(eraseFromTrash(owner, reference, database.event), NOT_IN_TRASH, reference.kind)
    await assert.rejects(restoreFromTrash(owner, reference, database.event), NOT_IN_TRASH, reference.kind)
  }

  assert.deepEqual(readRowCounts(database), countsBefore)
  assert.equal(database.docsBucket.getKeys().length, 3)
})

test('the trash keeps things for 30 days, then hides them and the scheduled job erases them', async (context) => {
  pinClock(context)
  const database = await createDatabaseWithPeople()
  const { references, keptFolder, keptDocument } = await fillTrash(database)
  const db = useDatabase(database.event)
  const { bucket } = database.docsBucket
  const nothingErased = { todoCount: 0, lovedItemCount: 0, monthCount: 0, folderCount: 0, documentCount: 0, imageCount: 0 }

  context.mock.timers.setTime(NOW.getTime() + 30 * MS_PER_DAY)
  assert.equal((await listTrash(owner.id, database.event)).length, references.length)
  assert.deepEqual(await eraseExpiredTrash(db, bucket, new Date()), nothingErased)

  context.mock.timers.tick(1)
  assert.deepEqual(await listTrash(owner.id, database.event), [])
  await Promise.all(references.map(reference =>
    assert.rejects(restoreFromTrash(owner, reference, database.event), NOT_IN_TRASH, reference.kind)))
  assert.deepEqual(await eraseExpiredTrash(db, bucket, new Date()), nothingErased)
  assert.deepEqual(readRowCounts(database), ROW_COUNTS_WITH_TRASH)

  context.mock.timers.tick(MS_PER_HOUR)
  assert.deepEqual(await eraseExpiredTrash(db, undefined, new Date()), { ...nothingErased, todoCount: 1, lovedItemCount: 1, monthCount: 1 })
  assert.equal(countRows(database, 'doc_folder'), 2)
  assert.deepEqual(await eraseExpiredTrash(db, bucket, new Date()), { ...nothingErased, folderCount: 1, documentCount: 1, imageCount: 1 })
  assert.deepEqual(readRowCounts(database), ROW_COUNTS_AFTER_ERASURE)
  assert.equal(database.docsBucket.getKeys().length, 3)
  assert.ok(database.docsBucket.getKeys().every(key => key.startsWith(`docs/${keptFolder.id}/${keptDocument.id}/`)))
  assert.deepEqual(await eraseExpiredTrash(db, bucket, new Date()), nothingErased)
})

test('the scheduled job finds old things through indexes instead of reading every row', async () => {
  const database = await createDatabaseWithPeople()
  const queryCount = database.getQueries().length

  await eraseExpiredTrash(useDatabase(database.event), database.docsBucket.bucket, NOW)

  const plans = database.getQueries().slice(queryCount).map(query =>
    database.sqlite.prepare(`EXPLAIN QUERY PLAN ${query}`).all().map(row => String(row.detail)))
  assert.deepEqual(
    plans.map(steps => steps.find(step => step.includes('deleted_at<?'))?.match(/idx_\w+/)?.[0]),
    ['idx_todo_deleted', 'idx_loved_item_deleted', 'idx_deleted_month_deleted', 'idx_doc_folder_deleted', 'idx_doc_document_deleted', 'idx_doc_image_deleted'],
  )
  assert.equal(plans.flat().some(step => step.startsWith('SCAN')), false, plans.flat().join('\n'))
})

test('files that could not be erased stay hidden until the scheduled job erases them', async (context) => {
  const database = await createDatabaseWithPeople()
  const { folder, document } = await createSharedDocument(database)
  const imageId = await uploadPhoto(document.id, 'page.jpg', database)
  await deleteImage(owner, imageId, database.event)
  const { bucket } = database.docsBucket
  const failingDelete = context.mock.method(bucket, 'delete', () => Promise.reject(new Error('R2 is down')))
  context.mock.method(console, 'error', () => {})

  await eraseFromTrash(owner, { kind: 'docs_image', id: imageId }, database.event)

  assert.equal(database.docsBucket.getKeys().length, 3)
  assert.deepEqual(await readTrashIds(owner, database), [])
  await assert.rejects(findReadableImage(imageId, owner.id, database.event), refusal(404, ERROR_KEYS.DOCS_IMAGE_NOT_FOUND))
  await assert.rejects(restoreFromTrash(owner, { kind: 'docs_image', id: imageId }, database.event), NOT_IN_TRASH)

  failingDelete.mock.restore()
  await eraseExpiredTrash(useDatabase(database.event), bucket, new Date())
  assert.deepEqual(database.docsBucket.getKeys(), [])
  assert.deepEqual([countRows(database, 'doc_image'), (await readFileNames(folder.id, database)).length], [0, 0])
})

test('the trash lists the latest deletion first and forgets the name of a deleted user', async (context) => {
  pinClock(context)
  const database = await createDatabaseWithPeople()
  const first = await createTodo(owner, { content: 'First', sharedWithUserIds: [friend.id] }, database.event)
  const second = await createLovedItem(owner, { title: 'Second' }, database.event)
  const third = await createTodo(owner, { content: 'Third' }, database.event)
  await deleteTodo(friend, first.id, database.event)
  context.mock.timers.tick(1)
  await deleteLovedItem(owner, second.id, database.event)
  context.mock.timers.tick(1)
  await deleteTodo(owner, third.id, database.event)
  database.sqlite.prepare('DELETE FROM user WHERE id = ?').run(friend.id)

  const items = await listTrash(owner.id, database.event)

  assert.deepEqual(items.map(({ id }) => id), [third.id, second.id, first.id])
  assert.deepEqual(items.map(({ isDeletedByViewer, deletedByUsername }) => [isDeletedByViewer, deletedByUsername]), [
    [true, owner.username],
    [true, owner.username],
    [false, null],
  ])
})
