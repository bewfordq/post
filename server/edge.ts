// Cloudflare entry for the Postiz door on social.hanzo.ai.
//
// The hostname's DNS still points at the static origin. Routes send /mcp,
// /api/mcp, /public/v1, /api/public/v1, and /v1/social/mcp here. Everything
// else stays on that origin, including the app and the rest of /v1/social.

import { handleAgent, isAgentPath } from './agent.ts'
import { handlePostiz, isPostizPath } from './postiz.ts'

export interface EdgeNodeRequest {
  url: string
  method: string
  headers: Record<string, string>
  on(event: string, fn: (...args: any[]) => void): EdgeNodeRequest
  destroy(): void
}

export interface EdgeNodeResponse {
  statusCode: number
  headers: Record<string, string>
  headersSent: boolean
  body: string
  writeHead(status: number, headers?: Record<string, string | number | string[] | undefined>): void
  end(body?: unknown): void
}

export async function handleEdgeRequest(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const agent = isAgentPath(url.pathname)
  if (!agent && !isPostizPath(url.pathname)) return fetch(request)

  const payload = new Uint8Array(await request.arrayBuffer())
  const req = nodeRequest(request, url, payload)
  const res = nodeResponse()
  try {
    if (agent) await handleAgent(req as any, res as any)
    else await handlePostiz(req as any, res as any)
  } catch (error) {
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify({ message: error instanceof Error ? error.message : 'request failed' }))
    }
  }
  return new Response(res.body, { status: res.statusCode, headers: res.headers })
}

function nodeRequest(request: Request, url: URL, payload: Uint8Array): EdgeNodeRequest {
  const data: Array<(chunk: Uint8Array) => void> = []
  const end: Array<() => void> = []
  const error: Array<(err: unknown) => void> = []
  let opened = false
  function open() {
    if (opened) return
    opened = true
    queueMicrotask(() => {
      if (payload.byteLength) for (const fn of data) fn(payload)
      for (const fn of end) fn()
    })
  }
  return {
    url: url.href,
    method: request.method,
    headers: { authorization: request.headers.get('authorization') || '' },
    on(event: string, fn: (...args: any[]) => void) {
      if (event === 'data') data.push(fn)
      else if (event === 'end') end.push(fn)
      else if (event === 'error') error.push(fn)
      open()
      return this
    },
    destroy() {},
  }
}

function nodeResponse(): EdgeNodeResponse {
  return {
    statusCode: 200,
    headers: {},
    headersSent: false,
    body: '',
    writeHead(status: number, headers?: Record<string, string | number | string[] | undefined>) {
      this.statusCode = status
      this.headers = Object.fromEntries(
        Object.entries(headers || {}).map(([key, value]) => [key, String(value)]),
      )
      this.headersSent = true
    },
    end(body?: unknown) {
      this.body = body == null ? '' : String(body)
    },
  }
}

export default { fetch: handleEdgeRequest }
