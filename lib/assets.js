// DSH host-side media store for Avatar Studio.
// Config never contains image bytes: uploads are copied here and referenced by
// content-addressed relative paths under the plugin's own DSH home directory.
import { createHash, randomBytes } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export const DATA_DIR_NAME = 'avatar-studio'
export const MAX_ASSET_BYTES = 20 * 1024 * 1024
export const ASSET_KINDS = new Set(['user', 'assistant', 'member', 'library'])
export const ASSET_PATH = /^assets\/(user|assistant|member|library)\/[a-f0-9]{64}\.(webp|png|gif|jpg)$/
export const MIME = { webp: 'image/webp', png: 'image/png', gif: 'image/gif', jpg: 'image/jpeg' }
export const EXT = { 'image/webp': 'webp', 'image/png': 'png', 'image/gif': 'gif', 'image/jpeg': 'jpg' }

export function dshHome(env = process.env) {
  return env.DSH_HOME && env.DSH_HOME.trim() ? env.DSH_HOME : join(homedir(), '.dsh')
}

export function dataRoot(home = dshHome()) {
  return join(home, DATA_DIR_NAME)
}

export function nowStamp(date = new Date()) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
}

export function extensionOf(file) {
  return String(file || '').toLowerCase().replace(/^.*\./, '')
}

// Identify supported images from their bytes. Extensions and browser MIME
// headers are never trusted on their own.
export function detectImage(bytes) {
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    return { ext: 'webp', mime: 'image/webp' }
  }
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
    && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) {
    return { ext: 'png', mime: 'image/png' }
  }
  if (b.length >= 6 && (b.toString('latin1', 0, 6) === 'GIF87a' || b.toString('latin1', 0, 6) === 'GIF89a')) {
    return { ext: 'gif', mime: 'image/gif' }
  }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' }
  }
  return null
}

export function sha256(data) {
  return createHash('sha256').update(data).digest('hex')
}

export function isAssetPath(asset) {
  return typeof asset === 'string' && asset.length <= 200 && ASSET_PATH.test(asset) && !asset.includes('..')
}

function inside(root, target) {
  const rel = relative(resolve(root), resolve(target))
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

export async function writeAsset(root, kind, bytes) {
  const bucket = ASSET_KINDS.has(kind) ? kind : 'library'
  if (!bytes?.length) throw Object.assign(new Error('empty asset'), { code: 'invalid' })
  if (bytes.length > MAX_ASSET_BYTES) throw Object.assign(new Error('asset too large'), { code: 'too-large' })
  const info = detectImage(bytes)
  if (!info) throw Object.assign(new Error('unsupported image'), { code: 'invalid' })
  const hash = sha256(bytes)
  const asset = `assets/${bucket}/${hash}.${info.ext}`
  const file = join(root, asset)
  await mkdir(dirname(file), { recursive: true })
  try {
    const existing = await stat(file)
    if (existing.isFile() && existing.size === bytes.length) return { asset, mime: info.mime, size: bytes.length, hash, existed: true }
  } catch { /* New content. */ }
  const temp = `${file}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`
  try {
    await writeFile(temp, bytes)
    await rename(temp, file)
  } finally {
    await rm(temp, { force: true }).catch(() => {})
  }
  return { asset, mime: info.mime, size: bytes.length, hash, existed: false }
}

export async function readAsset(root, asset) {
  if (!isAssetPath(asset)) throw Object.assign(new Error('invalid asset path'), { code: 'invalid' })
  const file = resolve(root, asset)
  if (!inside(join(root, 'assets'), file)) throw Object.assign(new Error('outside asset root'), { code: 'invalid' })
  let info
  try {
    info = await lstat(file)
    if (!info.isFile() || info.isSymbolicLink()) throw Object.assign(new Error('not a managed file'), { code: 'invalid' })
    const realRoot = await realpath(join(root, 'assets'))
    const realFile = await realpath(file)
    if (!inside(realRoot, realFile)) throw Object.assign(new Error('symlink escape'), { code: 'invalid' })
    if (info.size > MAX_ASSET_BYTES) throw Object.assign(new Error('asset too large'), { code: 'too-large' })
    const body = await readFile(file)
    const detected = detectImage(body)
    if (!detected) throw Object.assign(new Error('not an image'), { code: 'invalid' })
    return { body, mime: detected.mime, size: body.length }
  } catch (error) {
    if (error.code === 'invalid' || error.code === 'too-large') throw error
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw Object.assign(new Error('asset missing'), { code: 'missing' })
    throw error
  }
}

// External references are only served when the path is recorded in Config.
// Callers compute the allowed map from the current configuration first.
export function externalId(file) {
  return sha256(Buffer.from(String(file), 'utf8'))
}

export async function readExternal(file) {
  if (typeof file !== 'string' || !file || file.includes('\0') || !isAbsolute(file)) {
    throw Object.assign(new Error('not an absolute path'), { code: 'invalid' })
  }
  let info
  try { info = await stat(file) } catch { throw Object.assign(new Error('external file missing'), { code: 'missing' }) }
  if (!info.isFile()) throw Object.assign(new Error('external path is not a file'), { code: 'invalid' })
  if (info.size > MAX_ASSET_BYTES) throw Object.assign(new Error('external file too large'), { code: 'too-large' })
  const body = await readFile(file)
  const detected = detectImage(body)
  if (!detected) throw Object.assign(new Error('external file is not a supported image'), { code: 'invalid' })
  return { body, mime: detected.mime, size: body.length }
}

export async function assetExists(root, asset) {
  try { await readAsset(root, asset); return true } catch { return false }
}

export async function externalExists(file) {
  try { await readExternal(file); return true } catch { return false }
}

// Remove managed files no longer referenced by any live value, undo snapshot or
// history entry. Only files inside our own assets directory are touched.
// Files younger than `minAgeMs` are left alone: another DSH host process may
// have just uploaded an asset and not saved the Config that references it yet.
export async function cleanupAssets(root, keep, { minAgeMs = 60_000 } = {}) {
  const base = join(root, 'assets')
  let removed = 0
  const cutoff = Date.now() - Math.max(0, minAgeMs)
  async function visit(dir) {
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) { await visit(full); continue }
      if (!entry.isFile()) continue
      const rel = relative(root, full).split(sep).join('/')
      let info
      try { info = await stat(full) } catch { continue }
      const recent = info.mtimeMs > cutoff
      if (entry.name.includes('.tmp-')) {
        if (recent) continue
        await rm(full, { force: true })
        continue
      }
      if (ASSET_PATH.test(rel) && !keep.has(rel) && !recent) {
        await rm(full, { force: true })
        removed++
      }
    }
  }
  await visit(base)
  return removed
}

export async function writeLegacyBackup(root, records, at = new Date()) {
  const dir = join(root, 'backups')
  await mkdir(dir, { recursive: true })
  const name = `legacy-indexeddb-${nowStamp(at)}.json`
  const file = join(dir, name)
  const payload = {
    format: 'avatar-studio/legacy-indexeddb-backup/1',
    createdAt: at.toISOString(),
    source: 'IndexedDB avatar-studio-v1 / pairs (read-only)',
    workspaces: records,
  }
  await writeFile(file, JSON.stringify(payload, null, 2), 'utf8')
  return `backups/${name}`
}
