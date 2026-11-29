import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'

const { outputFiles } = await build({
  entryPoints: ['src/error-reporter.ts'],
  bundle: true,
  write: false,
  format: 'esm',
})
const modUrl = `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`
const { installPostErrorReporter, reportPostError, resetPostErrorReporterForTest } = (await import(modUrl)) as {
  installPostErrorReporter: () => void
  reportPostError: (input: { type: string; message: string; stack?: string }) => Promise<void>
  resetPostErrorReporterForTest: () => void
}

test('reportPostError sends scrubbed error events with publishable key when signed out and deduplicates', async () => {
  resetPostErrorReporterForTest()
  const g = globalThis as unknown as {
    fetch: typeof fetch
    window?: unknown
  }
  const origFetch = g.fetch
  const origWindow = g.window
  const store = new Map<string, string>()
  g.window = {
    location: { hostname: 'post.hanzo.ai', origin: 'https://post.hanzo.ai', pathname: '/compose' },
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    addEventListener: () => {},
  }
  const calls: Array<{ url: string; body: string }> = []
  g.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), body: String(init?.body ?? '') })
    return new Response('{}', { status: 200 })
  }) as typeof fetch

  try {
    await reportPostError({
      type: 'TypeError',
      message: 'Failed for alice@hanzo.ai with Bearer secret_token_123456',
      stack: 'TypeError: boom\n    at Compose (https://post.hanzo.ai/assets/main.js:1:1)',
    })
    await reportPostError({
      type: 'TypeError',
      message: 'Failed for alice@hanzo.ai with Bearer secret_token_123456',
    })
    assert.equal(calls.length, 1)
    assert.ok(calls[0].url.startsWith('https://api.hanzo.ai/v1/event?ingest_key=pk-'))
    const ev = JSON.parse(calls[0].body).batch[0]
    assert.equal(ev.type, 'error')
    assert.equal(ev.product, 'post')
    assert.equal(ev.release, '0.1.3')
    assert.equal(ev.properties.release, '0.1.3')
    assert.equal(ev.site, 'post.hanzo.ai')
    assert.equal(ev.path, '/compose')
    assert.ok(!ev.error.message.includes('alice@hanzo.ai'))
    assert.ok(!ev.error.message.includes('secret_token_123456'))
  } finally {
    g.fetch = origFetch
    if (origWindow === undefined) delete g.window
    else g.window = origWindow
  }
})

test('reportPostError prefers hanzo-release meta tag when stamped by build', async () => {
  resetPostErrorReporterForTest()
  const g = globalThis as unknown as {
    fetch: typeof fetch
    window?: unknown
    document?: unknown
  }
  const origFetch = g.fetch
  const origWindow = g.window
  const origDocument = g.document
  g.window = {
    location: { hostname: 'hanzo.app', origin: 'https://hanzo.app', pathname: '/post/compose' },
    addEventListener: () => {},
  }
  g.document = {
    querySelector: (sel: string) =>
      sel === 'meta[name="hanzo-release"]'
        ? { getAttribute: (name: string) => (name === 'content' ? 'abcdef1234567890abcdef1234567890abcdef12' : null) }
        : null,
  }
  const calls: Array<{ url: string; body: string }> = []
  g.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), body: String(init?.body ?? '') })
    return new Response('{}', { status: 200 })
  }) as typeof fetch
  try {
    await reportPostError({ type: 'Error', message: 'boom' })
    assert.equal(calls.length, 1)
    const ev = JSON.parse(calls[0].body).batch[0]
    assert.equal(ev.release, 'abcdef1234567890abcdef1234567890abcdef12')
    assert.equal(ev.properties.release, 'abcdef1234567890abcdef1234567890abcdef12')
  } finally {
    g.fetch = origFetch
    if (origWindow === undefined) delete g.window
    else g.window = origWindow
    if (origDocument === undefined) delete g.document
    else g.document = origDocument
  }
})

test('installPostErrorReporter attaches global error and unhandledrejection listeners once', () => {
  resetPostErrorReporterForTest()
  const g = globalThis as unknown as { window?: unknown }
  const origWindow = g.window
  const added: string[] = []
  g.window = {
    addEventListener: (type: string) => added.push(type),
  }
  try {
    installPostErrorReporter()
    installPostErrorReporter()
    assert.deepEqual(added, ['error', 'unhandledrejection'])
  } finally {
    if (origWindow === undefined) delete g.window
    else g.window = origWindow
  }
})
