// Mount the built bundle under /post.
//
// `hanzo serve build --base /post` emits assets directly under /post/assets/;
// this helper also supports remounting an existing /assets/ build idempotently
// so dist/post/assets/<name> is the object key and /post/ answers with index.html.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const FROM = '/assets/'
export const TO = '/post/assets/'
const kinds = new Set(['.html', '.js', '.ts', '.css', '.map'])

/** Rewrite one file's text; a file already mounted is left as it is. */
export function mount(text: string): string {
  return text.split(TO).join(FROM).split(FROM).join(TO)
}

/** Stamp the build release onto index.html so browser error events match uploaded sourcemaps. */
export function stampRelease(html: string, release: string): string {
  const clean = String(release || '').trim()
  if (!clean || !/^[A-Za-z0-9._-]+$/.test(clean)) return html
  const tag = `<meta name="hanzo-release" content="${clean}">`
  if (/<meta\s+name="hanzo-release"[^>]*>/i.test(html)) {
    return html.replace(/<meta\s+name="hanzo-release"[^>]*>/i, tag)
  }
  return html.includes('</head>') ? html.replace('</head>', `  ${tag}\n</head>`) : html
}

export function mountDir(dir: string): number {
  let changed = 0
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      changed += mountDir(path)
    } else if (kinds.has(extname(name))) {
      const before = readFileSync(path, 'utf8')
      const after = mount(before)
      if (after !== before) {
        writeFileSync(path, after)
        changed++
      }
    }
  }
  return changed
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = process.argv[2] || 'dist'
  const postAssets = join(dir, 'post', 'assets')
  const rootAssets = join(dir, 'assets')
  const release = process.env.HANZO_RELEASE || process.env.VITE_HANZO_RELEASE || process.env.GITHUB_SHA || ''
  if (statSync(postAssets, { throwIfNoEntry: false })?.isDirectory()) {
    if (release) {
      const indexPath = join(dir, 'index.html')
      writeFileSync(indexPath, stampRelease(readFileSync(indexPath, 'utf8'), release))
    }
    copyFileSync(join(dir, 'index.html'), join(dir, 'post', 'index.html'))
    console.log(`already mounted under /post (${postAssets})`)
  } else {
    const changed = mountDir(dir)
    if (!changed) throw new Error(`no file under ${dir} named ${FROM}: nothing was mounted`)
    if (release) {
      const indexPath = join(dir, 'index.html')
      writeFileSync(indexPath, stampRelease(readFileSync(indexPath, 'utf8'), release))
    }
    mkdirSync(join(dir, 'post'), { recursive: true })
    renameSync(rootAssets, postAssets)
    copyFileSync(join(dir, 'index.html'), join(dir, 'post', 'index.html'))
    console.log(`mounted ${changed} files under /post`)
  }
}
