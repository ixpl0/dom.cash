import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'

interface RecordedRequest {
  method: string
  path: string
  search: string
  headers: Headers
  json?: Record<string, unknown>
  form?: FormData
}

export interface FakeApi {
  getRequests: () => RecordedRequest[]
}

type MessageReply = () => Response | Promise<Response>

export const API_KEY = 'test-api-key'

const jsonResponse = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

export const messageResponse = (content: unknown[], stopReason: string): Response => jsonResponse({
  id: 'msg_test',
  type: 'message',
  role: 'assistant',
  model: 'claude-haiku-5-5',
  content,
  stop_reason: stopReason,
  stop_sequence: null,
  usage: { input_tokens: 1200, output_tokens: 300 },
})

export const errorResponse = (type: string, status: number): Response => jsonResponse(
  { type: 'error', error: { type, message: 'Request failed' } },
  status,
  { 'x-should-retry': 'false' },
)

export const recognizedReply = (output: unknown): MessageReply => () =>
  messageResponse([{ type: 'text', text: JSON.stringify(output) }], 'end_turn')

export const setApiKey = (context: TestContext, apiKey: string): void => {
  const previousApiKey = process.env.ANTHROPIC_API_KEY
  process.env.ANTHROPIC_API_KEY = apiKey

  context.after(() => {
    if (previousApiKey === undefined) {
      delete process.env.ANTHROPIC_API_KEY
    }
    else {
      process.env.ANTHROPIC_API_KEY = previousApiKey
    }
  })
}

export const useFakeApi = (context: TestContext, reply: MessageReply): FakeApi => {
  const previousFetch = globalThis.fetch
  let requests: RecordedRequest[] = []
  let uploadedFileCount = 0

  const fakeFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init)
    const url = new URL(request.url)

    if (url.protocol === 'data:') {
      return new Response('')
    }

    const isUpload = request.method === 'POST' && url.pathname === '/v1/files'
    const isMessage = request.method === 'POST' && url.pathname === '/v1/messages'
    const recorded: RecordedRequest = {
      method: request.method,
      path: url.pathname,
      search: url.search,
      headers: request.headers,
      ...(isUpload ? { form: await request.formData() } : {}),
      ...(isMessage ? { json: await request.json() } : {}),
    }
    requests = [...requests, recorded]

    if (isUpload) {
      uploadedFileCount += 1
      return jsonResponse({
        id: `file_${uploadedFileCount}`,
        type: 'file',
        filename: `photo-${uploadedFileCount}.jpg`,
        mime_type: 'image/jpeg',
        size_bytes: 3,
        created_at: '2026-09-28T10:00:00Z',
        downloadable: false,
      })
    }

    if (request.method === 'DELETE') {
      return jsonResponse({ id: url.pathname.split('/').at(-1), type: 'file_deleted' })
    }

    return reply()
  }

  globalThis.fetch = fakeFetch as typeof fetch
  setApiKey(context, API_KEY)

  context.after(() => {
    globalThis.fetch = previousFetch
  })

  return { getRequests: () => requests }
}

export const readMessageRequest = (api: FakeApi): RecordedRequest => {
  const messageRequest = api.getRequests().find(request => request.path === '/v1/messages')
  assert.ok(messageRequest)
  return messageRequest
}
