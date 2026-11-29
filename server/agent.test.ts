import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'

import { handleAgent, OPERATIONS } from './agent.ts'
import type { FetchLike } from './hanzo.ts'

const KEY = 'hanzo-test-key'

interface MockResponse {
  statusCode: number
  headers: Record<string, unknown>
  body: string
  writeHead(status: number, headers?: Record<string, unknown>): void
  end(text?: string): void
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const fetchImpl: FetchLike = async (url, init) => {
  const path = new URL(typeof url === 'string' || url instanceof URL ? url : url.url).pathname
  const method = init?.method || 'GET'
  const headers = (init?.headers || {}) as Record<string, string>
  if (headers.authorization !== `Bearer ${KEY}`) return json(401, { detail: 'a validated principal is required' })
  if (path === '/v1/social/summary') return json(200, { accounts: 1, posts: 0, published: 0, scheduled: 0 })
  if (path === '/v1/social/accounts' && method === 'GET') {
    return json(200, {
      data: [{ id: 'acct_x', provider: 'x', handle: '@hanzo', status: 'connected', createdAt: 1, updatedAt: 1 }],
    })
  }
  if (path === '/v1/social/credentials') {
    return json(200, { apps: [{ provider: 'x', clientId: 'app', secretSet: true }] })
  }
  if (path === '/v1/social/posts' && method === 'POST') {
    return json(201, { id: 'post_1', ...JSON.parse(String(init?.body || '{}')) })
  }
  return json(404, { detail: path })
}

function invoke(body: unknown, authorization?: string): Promise<MockResponse> {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(body))
    const res: MockResponse = {
      statusCode: 0,
      headers: {},
      body: '',
      writeHead(status: number, headers?: Record<string, unknown>) {
        this.statusCode = status
        this.headers = headers || {}
      },
      end(text?: string) {
        this.body = text || ''
        resolve(this)
      },
    }
    const req = {
      method: 'POST',
      url: '/v1/social/mcp',
      headers: { authorization: authorization || '' },
      on(event: string, fn: (...args: any[]) => void) {
        if (event === 'data') fn(payload)
        if (event === 'end') fn()
        return this
      },
      destroy() {},
    }
    handleAgent(req as unknown as IncomingMessage, res as unknown as ServerResponse, {
      fetchImpl,
      base: 'https://api.hanzo.ai',
    }).catch(reject)
  })
}

test('the native tool lists the agent operations with no key', async () => {
  const res = await invoke({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
  assert.equal(res.statusCode, 200)
  const body = JSON.parse(res.body)
  const names = body.result.tools.find((tool: { name: string }) => tool.name === 'social').inputSchema.properties.op.enum
  for (const op of ['list_social_accounts', 'list_social_credentials', 'schedule_social_post', 'generate_social_image', 'generate_social_video', 'clip_social_video', 'run_social_provider']) {
    assert.ok(names.includes(op), op)
  }
  assert.equal(names.length, OPERATIONS.length)
  assert.equal(names.includes('put_social_credentials'), false)
})

test('tools/call without a key is the Hanzo credential refusal', async () => {
  const res = await invoke({
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/call',
    params: { name: 'social', arguments: { op: 'list_social_accounts' } },
  })
  assert.equal(res.statusCode, 401)
  const body = JSON.parse(res.body)
  assert.equal(body.id, 7)
  assert.equal(body.error.code, -32001)
  assert.match(body.error.message, /bearer credential/)
})

test('a key reads credentials without the secret and can draft a post', async () => {
  const listed = await invoke(
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'social', arguments: { op: 'list_social_credentials' } },
    },
    `Bearer ${KEY}`,
  )
  assert.equal(listed.statusCode, 200)
  const apps = JSON.parse(listed.body).result.structuredContent
  assert.equal(apps.apps[0].secretSet, true)
  assert.equal(apps.apps[0].clientSecret, undefined)

  const drafted = await invoke(
    {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'social',
        arguments: {
          op: 'schedule_social_post',
          input: {
            socialPost: [
              {
                integrationId: 'acct_x',
                type: 'draft',
                postsAndComments: [{ content: 'Native agent draft' }],
              },
            ],
          },
        },
      },
    },
    `Bearer ${KEY}`,
  )
  assert.equal(drafted.statusCode, 200)
  const result = JSON.parse(drafted.body).result
  assert.equal(result.isError, false)
  assert.equal(result.structuredContent[0].postId, 'post_1')
  assert.equal(result.structuredContent[0].integration, 'acct_x')
})

test('setting an audience keeps the rest of the settings document', async () => {
  let saved: { config: { note: string; accounts: Record<string, string> } } | null = null
  const store: { config: { note: string; accounts: Record<string, string> } } = {
    config: { note: 'keep', accounts: { acct_x: 'personal', acct_old: 'business' } },
  }
  const impl: FetchLike = async (url, init) => {
    const path = new URL(typeof url === 'string' || url instanceof URL ? url : url.url).pathname
    const method = init?.method || 'GET'
    const headers = (init?.headers || {}) as Record<string, string>
    if (headers.authorization !== `Bearer ${KEY}`) return json(401, { detail: 'no' })
    if (path === '/v1/social/summary') return json(200, { accounts: 1, posts: 0, published: 0, scheduled: 0 })
    if (path === '/v1/settings/social-audiences' && method === 'GET') return json(200, store)
    if (path === '/v1/settings/social-audiences' && method === 'PUT') {
      saved = JSON.parse(String(init?.body || '{}'))
      store.config = saved!.config
      return json(200, saved)
    }
    return json(404, { detail: path })
  }
  const res = await new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
    const payload = Buffer.from(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'social',
          arguments: { op: 'set_social_audience', input: { id: 'acct_li', audience: 'business' } },
        },
      }),
    )
    const response = {
      statusCode: 0,
      body: '',
      writeHead(status: number) {
        this.statusCode = status
      },
      end(text?: string) {
        this.body = text || ''
        resolve(this)
      },
    }
    handleAgent(
      {
        method: 'POST',
        url: '/v1/social/mcp',
        headers: { authorization: `Bearer ${KEY}` },
        on(event: string, fn: (...args: any[]) => void) {
          if (event === 'data') fn(payload)
          if (event === 'end') fn()
          return this
        },
        destroy() {},
      } as unknown as IncomingMessage,
      response as unknown as ServerResponse,
      { fetchImpl: impl, base: 'https://api.hanzo.ai' },
    ).catch(reject)
  })
  assert.equal(res.statusCode, 200)
  assert.ok(saved)
  assert.equal((saved as { config: { note: string; accounts: Record<string, string> } }).config.note, 'keep')
  assert.deepEqual((saved as { config: { note: string; accounts: Record<string, string> } }).config.accounts, {
    acct_x: 'personal',
    acct_old: 'business',
    acct_li: 'business',
  })
})

test('describe returns one operation schema', async () => {
  const server = createServer((req, res) => {
    handleAgent(req, res, { fetchImpl, base: 'https://api.hanzo.ai' })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const port = (server.address() as AddressInfo).port
  try {
    const response = await fetch(`http://127.0.0.1:${port}/v1/social/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'describe', arguments: { op: 'schedule_social_post' } },
      }),
    })
    assert.equal(response.status, 200)
    const body = (await response.json()) as any
    assert.equal(body.result.structuredContent.name, 'schedule_social_post')
    assert.equal(body.result.isError, false)
    assert.ok(body.result.structuredContent.inputSchema.required.includes('socialPost'))
  } finally {
    server.close()
  }
})
