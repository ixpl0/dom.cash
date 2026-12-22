import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createError } from 'h3'
import { isRecognitionAvailable, recognizeDocumentImages, type RecognitionImageReader } from '../../server/services/docs/recognizer'
import { ERROR_KEYS } from '../../shared/utils/shared/error-keys'
import { API_KEY, errorResponse, messageResponse, readMessageRequest, recognizedReply, setApiKey, useFakeApi } from './helpers/anthropic'

const createImageReaders = (onRead: (index: number) => void = () => undefined): RecognitionImageReader[] =>
  [0, 1].map(index => async () => {
    onRead(index)
    return new Blob([Uint8Array.from([0xFF, 0xD8, 0xFF])], { type: 'image/jpeg' })
  })

test('recognizeDocumentImages uploads the photos, asks Claude Haiku 5.5 for the fields with the chosen effort and deletes the photos', async (context) => {
  const output = {
    title: 'Паспорт РФ',
    fields: [
      { existingNumber: null, name: 'Серия и номер', value: '45 12 345678' },
      { existingNumber: 1, name: '', value: '' },
    ],
    expiresOn: '2027-01-22',
  }
  const api = useFakeApi(context, recognizedReply(output))
  let uploadsBeforeEachRead: number[] = []
  const countUploads = (): number => api.getRequests().filter(request => request.path === '/v1/files').length

  const result = await recognizeDocumentImages({
    imageReaders: createImageReaders(() => {
      uploadsBeforeEachRead = [...uploadsBeforeEachRead, countUploads()]
    }),
    existingFields: [{ name: 'Фамилия', value: 'Иванов' }],
    language: 'ru',
    effort: 'xhigh',
  })

  assert.deepEqual(result, output)
  assert.deepEqual(uploadsBeforeEachRead, [0, 1])

  const requests = api.getRequests()
  assert.deepEqual(requests.map(({ method, path }) => `${method} ${path}`), [
    'POST /v1/files',
    'POST /v1/files',
    'POST /v1/messages',
    'DELETE /v1/files/file_1',
    'DELETE /v1/files/file_2',
  ])

  const uploads = requests.filter(request => request.path === '/v1/files')
  uploads.forEach((upload, index) => {
    const file = upload.form?.get('file')
    assert.ok(file instanceof File)
    assert.equal(file.name, `photo-${index + 1}.jpg`)
    assert.equal(file.type, 'image/jpeg')
    assert.equal(upload.form?.get('expires_in_seconds'), '3600')
    assert.equal(upload.headers.get('x-api-key'), API_KEY)
  })

  const messageRequest = readMessageRequest(api)
  const body = messageRequest.json
  assert.ok(body)
  assert.equal(messageRequest.search, '?beta=true')
  assert.doesNotMatch(messageRequest.headers.get('anthropic-beta') ?? '', /server-side-fallback/)
  assert.equal(body.model, 'claude-haiku-5-5')
  assert.equal(body.max_tokens, 16000)
  assert.equal(body.fallbacks, undefined)
  assert.equal(body.thinking, undefined)
  assert.equal(body.stream, undefined)

  const outputConfig = body.output_config as { effort: string, format: { type: string, schema: { properties: Record<string, unknown>, required: string[] } } }
  assert.equal(outputConfig.effort, 'xhigh')
  assert.equal(outputConfig.format.type, 'json_schema')
  assert.deepEqual(Object.keys(outputConfig.format.schema.properties), ['title', 'fields', 'expiresOn'])
  assert.deepEqual(outputConfig.format.schema.required, ['title', 'fields', 'expiresOn'])

  const messages = body.messages as Array<{ role: string, content: Array<Record<string, unknown>> }>
  assert.equal(messages.length, 1)
  assert.equal(messages[0]?.role, 'user')
  assert.deepEqual(messages[0]?.content.slice(0, 2), [
    { type: 'image', source: { type: 'file', file_id: 'file_1' } },
    { type: 'image', source: { type: 'file', file_id: 'file_2' } },
  ])
  assert.match(String(messages[0]?.content[2]?.text), /1\. Фамилия: Иванов/)
  assert.match(String(body.system), /Write field names in Russian/)
  assert.match(String(body.system), /In "expiresOn", give the last day the document is valid/)
})

test('recognizeDocumentImages says there are no fields yet when the document is empty', async (context) => {
  const api = useFakeApi(context, recognizedReply({ title: '', fields: [], expiresOn: null }))

  await recognizeDocumentImages({ imageReaders: createImageReaders().slice(0, 1), existingFields: [], language: 'en', effort: 'low' })

  const messages = readMessageRequest(api).json?.messages as Array<{ content: Array<Record<string, unknown>> }>
  assert.match(String(messages[0]?.content[1]?.text), /no fields for this document yet/)
  assert.match(String(readMessageRequest(api).json?.system), /Write field names in English/)
})

test('recognizeDocumentImages reports a refusal and still deletes the photos', async (context) => {
  const api = useFakeApi(context, () => messageResponse([], 'refusal'))

  await assert.rejects(recognizeDocumentImages({ imageReaders: createImageReaders(), existingFields: [], language: 'en', effort: 'low' }), {
    statusCode: 422,
    message: ERROR_KEYS.DOCS_RECOGNITION_REFUSED,
  })
  assert.equal(api.getRequests().filter(request => request.method === 'DELETE').length, 2)
})

test('recognizeDocumentImages reports an answer that does not match the schema as a failure', async (context) => {
  useFakeApi(context, recognizedReply({ title: 'Passport', fields: 'none', expiresOn: null }))

  await assert.rejects(recognizeDocumentImages({ imageReaders: createImageReaders(), existingFields: [], language: 'en', effort: 'low' }), {
    statusCode: 502,
    message: ERROR_KEYS.DOCS_RECOGNITION_FAILED,
  })
})

test('recognizeDocumentImages reports a cut off answer as a failure', async (context) => {
  useFakeApi(context, () => messageResponse([{ type: 'text', text: '{"title":"Pass' }], 'max_tokens'))

  await assert.rejects(recognizeDocumentImages({ imageReaders: createImageReaders(), existingFields: [], language: 'en', effort: 'low' }), {
    statusCode: 502,
    message: ERROR_KEYS.DOCS_RECOGNITION_FAILED,
  })
})

test('recognizeDocumentImages deletes the photos it uploaded when it cannot read the next one', async (context) => {
  const api = useFakeApi(context, recognizedReply({ title: '', fields: [], expiresOn: null }))
  const [firstReader] = createImageReaders()
  assert.ok(firstReader)
  const missingImageReader: RecognitionImageReader = async () => {
    throw createError({ statusCode: 404, message: ERROR_KEYS.DOCS_IMAGE_NOT_FOUND })
  }

  await assert.rejects(recognizeDocumentImages({ imageReaders: [firstReader, missingImageReader], existingFields: [], language: 'en', effort: 'low' }), {
    statusCode: 404,
    message: ERROR_KEYS.DOCS_IMAGE_NOT_FOUND,
  })
  assert.deepEqual(api.getRequests().map(({ method, path }) => `${method} ${path}`), [
    'POST /v1/files',
    'DELETE /v1/files/file_1',
  ])
})

const apiErrorCases = [
  { name: 'a rejected key', status: 401, type: 'authentication_error', expected: { statusCode: 503, message: ERROR_KEYS.DOCS_RECOGNITION_NOT_CONFIGURED } },
  { name: 'an overloaded API', status: 529, type: 'overloaded_error', expected: { statusCode: 503, message: ERROR_KEYS.DOCS_RECOGNITION_BUSY } },
  { name: 'a rate limit', status: 429, type: 'rate_limit_error', expected: { statusCode: 503, message: ERROR_KEYS.DOCS_RECOGNITION_BUSY } },
  { name: 'a bad request', status: 400, type: 'invalid_request_error', expected: { statusCode: 502, message: ERROR_KEYS.DOCS_RECOGNITION_FAILED } },
]

apiErrorCases.forEach(({ name, status, type, expected }) => {
  test(`recognizeDocumentImages turns ${name} into ${expected.message}`, async (context) => {
    const api = useFakeApi(context, () => errorResponse(type, status))

    await assert.rejects(recognizeDocumentImages({ imageReaders: createImageReaders(), existingFields: [], language: 'en', effort: 'low' }), expected)
    assert.equal(api.getRequests().filter(request => request.method === 'DELETE').length, 2)
  })
})

test('isRecognitionAvailable depends on the API key outside test mode', (context) => {
  setApiKey(context, ' ')
  assert.equal(isRecognitionAvailable(), false)
  setApiKey(context, API_KEY)
  assert.equal(isRecognitionAvailable(), true)
})
