import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createLovedItemSchema, lovedUrlSchema } from '../../shared/schemas/loved'
import { countLovedTags, filterLovedItems, getLovedUrlHost, normalizeLovedTags, normalizeLovedUrl } from '../../shared/utils/loved'

test('normalizeLovedUrl adds https to an address without a scheme', () => {
  assert.equal(normalizeLovedUrl('  ozon.ru/product/1 '), 'https://ozon.ru/product/1')
  assert.equal(normalizeLovedUrl('www.example.com:8080/a'), 'https://www.example.com:8080/a')
  assert.equal(normalizeLovedUrl('localhost:3000'), 'https://localhost:3000')
  assert.equal(normalizeLovedUrl('http://example.com'), 'http://example.com')
  assert.equal(normalizeLovedUrl('javascript:alert(1)'), 'javascript:alert(1)')
  assert.equal(normalizeLovedUrl('   '), null)
})

test('lovedUrlSchema accepts only http and https links', () => {
  const acceptedUrls = ['https://ozon.ru/product/1', 'http://example.com', 'https://пример.рф/путь', ' https://example.com ']
  const refusedUrls = ['javascript:alert(1)', 'data:text/html,hi', 'ftp://example.com', 'https://', 'mailto:me@example.com', 'example.com', '']

  acceptedUrls.forEach(url => assert.equal(lovedUrlSchema.safeParse(url).success, true, url))
  refusedUrls.forEach(url => assert.equal(lovedUrlSchema.safeParse(url).success, false, url))
})

test('getLovedUrlHost shows the host without www, port and credentials', () => {
  assert.equal(getLovedUrlHost('https://www.ozon.ru/product/1?from=main'), 'ozon.ru')
  assert.equal(getLovedUrlHost('https://user:secret@shop.example.com:8080/a'), 'shop.example.com')
  assert.equal(getLovedUrlHost('https://пример.рф/путь'), 'пример.рф')
  assert.equal(getLovedUrlHost('HTTP://Example.com#top'), 'Example.com')
})

test('normalizeLovedTags lowercases the tags and drops the hash signs, empty tags and repeats', () => {
  assert.deepEqual(normalizeLovedTags(['#Рецепт', 'рецепт', '  Italian   food ', '#', '##Вино']), ['рецепт', 'italian food', 'вино'])
})

test('countLovedTags counts the tags of every item, the most used first', () => {
  assert.deepEqual(countLovedTags([{ tags: ['кино', 'вино'] }, { tags: ['книги', 'вино'] }, { tags: [] }]), [
    { tag: 'вино', count: 2 },
    { tag: 'кино', count: 1 },
    { tag: 'книги', count: 1 },
  ])
})

test('filterLovedItems keeps the items with the tag that contain every word', () => {
  const items = [
    { title: 'Пицца', url: null, note: 'Моцарелла и базилик', tags: ['рецепт'] },
    { title: 'Наушники', url: 'https://ozon.ru/1', note: '', tags: ['техника'] },
    { title: 'Ёлочные игрушки', url: null, note: '', tags: ['подарки'] },
  ]
  const readTitles = (tag: string | null, query: string): string[] =>
    filterLovedItems(items, { tag, query }).map(({ title }) => title)

  assert.deepEqual(readTitles(null, ''), ['Пицца', 'Наушники', 'Ёлочные игрушки'])
  assert.deepEqual(readTitles('рецепт', ''), ['Пицца'])
  assert.deepEqual(readTitles(null, '  МОЦАРЕЛ базил '), ['Пицца'])
  assert.deepEqual(readTitles(null, 'ozon'), ['Наушники'])
  assert.deepEqual(readTitles(null, 'елочн'), ['Ёлочные игрушки'])
  assert.deepEqual(readTitles(null, 'подарк'), ['Ёлочные игрушки'])
  assert.deepEqual(readTitles('техника', 'пицца'), [])
})

test('createLovedItemSchema trims the text and refuses an empty title and too many or too long tags', () => {
  assert.deepEqual(createLovedItemSchema.parse({ title: ' Pizza ', url: ' https://example.com ', note: ' dough \n' }), {
    title: 'Pizza',
    url: 'https://example.com',
    note: 'dough',
  })
  assert.equal(createLovedItemSchema.safeParse({ title: '   ' }).success, false)
  assert.equal(createLovedItemSchema.safeParse({ title: 'Pizza', tags: Array.from({ length: 11 }, (_, index) => `tag${index}`) }).success, false)
  assert.equal(createLovedItemSchema.safeParse({ title: 'Pizza', tags: ['a'.repeat(31)] }).success, false)
  assert.equal(createLovedItemSchema.safeParse({ title: 'Pizza', url: 'javascript:alert(1)' }).success, false)
})
