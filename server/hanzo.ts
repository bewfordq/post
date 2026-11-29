// The Hanzo Cloud social API, as this compatibility layer calls it.
//
// A Postiz client sends its API key as `Authorization` (bare, or Bearer).
// Hanzo wants the same key as `Authorization: Bearer`. One translation, so
// every tool and every public route speaks to the same org.

const HANZO_API = (process.env.HANZO_API || 'https://api.hanzo.ai').replace(/\/+$/, '')

export function hanzoBase(): string {
  return HANZO_API
}

/** Pull the caller's key out of the header Postiz uses, or the /mcp/<key> path. */
export function apiKeyFrom(authorization: string | string[] | undefined, pathname: string): string {
  const header = typeof authorization === 'string' ? authorization.trim() : ''
  if (header) {
    const bearer = header.match(/^Bearer\s+(.+)$/i)
    return (bearer ? bearer[1] : header).trim()
  }
  const embedded = pathname.match(/\/mcp\/([^/]+)\/?$/)
  return embedded ? decodeURIComponent(embedded[1]) : ''
}

export class HanzoError extends Error {
  status: number
  body: unknown

  constructor(status: number, detail: string, body: unknown) {
    super(detail || `Hanzo answered ${status}`)
    this.status = status
    this.body = body
  }
}

export type FetchLike = typeof fetch

export interface HanzoClient {
  probe(): Promise<any>
  accounts(): Promise<any>
  account(id: string): Promise<any>
  createAccount(body: unknown): Promise<any>
  setAccount(id: string, body: unknown): Promise<any>
  deleteAccount(id: string): Promise<any>
  credentials(): Promise<any>
  providers(): Promise<any>
  posts(): Promise<any>
  getPost(id: string): Promise<any>
  createPost(body: unknown): Promise<any>
  setPost(id: string, body: unknown): Promise<any>
  publish(id: string): Promise<any>
  deletePost(id: string): Promise<any>
  whoami(): Promise<any>
  generateImage(body: unknown): Promise<any>
  startVideo(body: unknown): Promise<any>
  video(id: string): Promise<any>
  videoContent(id: string): Promise<{ body: Buffer; type: string }>
  models(): Promise<any>
  provider(id: string): Promise<any>
  runProvider(id: string, action: string, input: unknown): Promise<any>
  settings(product: string): Promise<any>
  saveSettings(product: string, body: unknown): Promise<any>
  library(query?: URLSearchParams): Promise<any>
  libraryItem(id: string): Promise<any>
  libraryKeep(body: unknown): Promise<any>
  studioRun(body: unknown): Promise<any>
  studioRunGet(id: string): Promise<any>
  chat(body: unknown): Promise<any>
  cmsPublish(docType: string, body: unknown): Promise<any>
  cmsList(docType: string): Promise<any>
}

/**
 * One authenticated Hanzo client.
 *
 * `fetchImpl` is injectable so a test can stand in for api.hanzo.ai without
 * touching the network.
 */
export function hanzoClient(
  token: string,
  fetchImpl: FetchLike = fetch,
  base: string = hanzoBase(),
): HanzoClient {
  const root = base.replace(/\/+$/, '')

  async function call(method: string, path: string, body?: unknown): Promise<any> {
    const response = await fetchImpl(`${root}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await response.text()
    let json: Record<string, unknown> | null = null
    if (text) {
      try {
        json = JSON.parse(text) as Record<string, unknown>
      } catch {
        json = { detail: text }
      }
    }
    if (!response.ok) {
      const detail =
        (json && typeof json.detail === 'string' && json.detail) ||
        (json && typeof json.title === 'string' && json.title) ||
        `Hanzo answered ${response.status}`
      throw new HanzoError(response.status, detail, json)
    }
    return json
  }

  async function bytes(path: string): Promise<{ body: Buffer; type: string }> {
    const response = await fetchImpl(`${root}${path}`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}`, accept: '*/*' },
    })
    const body = Buffer.from(await response.arrayBuffer())
    if (!response.ok) {
      let detail = `Hanzo answered ${response.status}`
      try {
        const parsed = JSON.parse(body.toString('utf8')) as { detail?: unknown }
        if (typeof parsed.detail === 'string' && parsed.detail) detail = parsed.detail
      } catch {
        if (body.length && body.length < 500) detail = body.toString('utf8')
      }
      throw new HanzoError(response.status, detail, null)
    }
    const type = response.headers?.get?.('content-type') || 'application/octet-stream'
    return { body, type }
  }

  return {
    /** The key is real when the org's social summary answers. */
    probe() {
      return call('GET', '/v1/social/summary')
    },
    accounts() {
      return call('GET', '/v1/social/accounts?limit=1000')
    },
    account(id: string) {
      return call('GET', `/v1/social/accounts/${encodeURIComponent(id)}`)
    },
    createAccount(body: unknown) {
      return call('POST', '/v1/social/accounts', body)
    },
    setAccount(id: string, body: unknown) {
      return call('PUT', `/v1/social/accounts/${encodeURIComponent(id)}`, body)
    },
    deleteAccount(id: string) {
      return call('DELETE', `/v1/social/accounts/${encodeURIComponent(id)}`)
    },
    /** Apps this org has sealed. The secret is not in the response. */
    credentials() {
      return call('GET', '/v1/social/credentials')
    },
    providers() {
      return call('GET', '/v1/social/providers')
    },
    posts() {
      return call('GET', '/v1/social/posts?limit=1000')
    },
    getPost(id: string) {
      return call('GET', `/v1/social/posts/${encodeURIComponent(id)}`)
    },
    createPost(body: unknown) {
      return call('POST', '/v1/social/posts', body)
    },
    setPost(id: string, body: unknown) {
      return call('PUT', `/v1/social/posts/${encodeURIComponent(id)}`, body)
    },
    publish(id: string) {
      return call('POST', `/v1/social/posts/${encodeURIComponent(id)}/publish`)
    },
    deletePost(id: string) {
      return call('DELETE', `/v1/social/posts/${encodeURIComponent(id)}`)
    },
    whoami() {
      return call('GET', '/v1/iam/whoami')
    },
    /** OpenAI-compatible image generation. zen3-image is the native route. */
    generateImage(body: unknown) {
      return call('POST', '/v1/images/generations', body)
    },
    /** Async video job. Poll video(), then videoContent() for the MP4. */
    startVideo(body: unknown) {
      return call('POST', '/v1/videos/generations', body)
    },
    video(id: string) {
      return call('GET', `/v1/videos/${encodeURIComponent(id)}`)
    },
    videoContent(id: string) {
      return bytes(`/v1/videos/${encodeURIComponent(id)}/content`)
    },
    models() {
      return call('GET', '/v1/models')
    },
    provider(id: string) {
      return call('GET', `/v1/provider/${encodeURIComponent(id)}`)
    },
    runProvider(id: string, action: string, input: unknown) {
      return call('POST', `/v1/provider/${encodeURIComponent(id)}/run`, { action, input })
    },
    settings(product: string) {
      return call('GET', `/v1/settings/${encodeURIComponent(product)}`)
    },
    saveSettings(product: string, body: unknown) {
      return call('PUT', `/v1/settings/${encodeURIComponent(product)}`, body)
    },
    library(query?: URLSearchParams) {
      const suffix = query && [...query].length ? `?${query}` : ''
      return call('GET', `/v1/library${suffix}`)
    },
    libraryItem(id: string) {
      return call('GET', `/v1/library/${encodeURIComponent(id)}`)
    },
    libraryKeep(body: unknown) {
      return call('POST', '/v1/library', body)
    },
    studioRun(body: unknown) {
      return call('POST', '/v1/studio/runs', body)
    },
    studioRunGet(id: string) {
      return call('GET', `/v1/studio/runs/${encodeURIComponent(id)}`)
    },
    chat(body: unknown) {
      return call('POST', '/v1/chat/completions', body)
    },
    cmsPublish(docType: string, body: unknown) {
      return call('POST', `/v1/framework/cms/${encodeURIComponent(docType)}`, body)
    },
    cmsList(docType: string) {
      return call('GET', `/v1/framework/cms/${encodeURIComponent(docType)}`)
    },
  }
}
