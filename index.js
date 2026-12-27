// Avatar Studio host half.
//
// Official DSH Config is the only settings store. Image bytes are written to
// $DSH_HOME/avatar-studio/assets and referenced from Config by relative path.
// The browser talks only to these owner-authenticated, same-origin routes.
import z from '@deepseek-ai/schemastery'
import { mkdir } from 'node:fs/promises'
import {
  GLOBAL_SCOPE, NothingToUndo, StateConflict, coerceState, collectAssets, collectExternalPaths,
  migrateState, readScope, saveGlobal, saveWorkspace, sanitizeOverrides, undoScope,
} from './shared/model.js'
import {
  ASSET_PATH, MAX_ASSET_BYTES, MIME, assetExists, cleanupAssets, dataRoot,
  externalExists, externalId, readAsset, readExternal, writeAsset, writeLegacyBackup,
} from './lib/assets.js'

export const inject = ['webServer']
export const name = 'avatar-studio'

// Every field is volatile: the editor saves through configEditor while the
// plugin stays active, and `config.field.get()` always sees the new value.
export const Config = z.object({
  version: z.number().default(1).volatile(),
  global: z.any().default({
    layout: { stickyAvatar: false, alignActionBar: false, symmetricGutter: false, workingAvatar: true },
  }).volatile(),
  workspaces: z.any().default({}).volatile(),
  revisions: z.any().default({ global: 0, workspaces: {} }).volatile(),
  previous: z.any().default({ workspaces: {} }).volatile(),
  migration: z.any().default({ legacyImported: false }).volatile(),
})

const PREFIX = '/avatar-studio'
const API = PREFIX + '/api'
const JSON_LIMIT = 4 * 1024 * 1024
const MIGRATE_LIMIT = 8 * 1024 * 1024

function field(config, name, fallback) {
  const value = config?.[name]
  if (value && typeof value === 'object' && typeof value.get === 'function') {
    try { return value.get() } catch { /* fall through */ }
  }
  return value === undefined ? fallback : value
}

export function stateOf(config) {
  return coerceState({
    global: field(config, 'global', {}),
    workspaces: field(config, 'workspaces', {}),
    revisions: field(config, 'revisions', { global: 0, workspaces: {} }),
    previous: field(config, 'previous', { workspaces: {} }),
    migration: field(config, 'migration', { legacyImported: false }),
  })
}

function configFields(state) {
  return {
    version: 1,
    global: state.global,
    workspaces: state.workspaces,
    revisions: state.revisions,
    previous: state.previous,
    migration: state.migration,
  }
}

// configEditor serializes edits. Reading the current raw config inside the
// change callback makes revision checks correct even for simultaneous requests.
async function editState(ctx, change) {
  const entry = ctx.fiber?.entry
  const editor = ctx.get('configEditor')
  if (!entry || !editor) {
    throw Object.assign(new Error('Official configuration cannot be saved in this profile.'), { status: 503, code: 'config-unavailable' })
  }
  let next
  await editor.edit(entry, current => {
    const raw = current && typeof current === 'object' ? current : {}
    const before = coerceState({
      global: raw.global, workspaces: raw.workspaces, revisions: raw.revisions,
      previous: raw.previous, migration: raw.migration,
    })
    next = coerceState(change(before))
    return { ...raw, ...configFields(next) }
  })
  return next
}

function validScope(scope) {
  if (scope === GLOBAL_SCOPE) return true
  return typeof scope === 'string' && scope.length > 0 && scope.length <= 512
    && !['__proto__', 'constructor', 'prototype'].includes(scope)
}

function sendJson(res, status, body) {
  if (res.headersSent || res.destroyed) return
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.end(JSON.stringify(body))
}

function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    const finish = (error, value) => {
      if (settled) return
      settled = true
      if (error) reject(error)
      else resolve(value)
    }
    req.on('data', chunk => {
      if (settled) return
      size += chunk.length
      if (size > limit) {
        finish(Object.assign(new Error('Request body is too large.'), { status: 413, code: 'too-large' }))
        req.resume()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => finish(null, Buffer.concat(chunks, size)))
    req.on('error', error => finish(error))
    req.on('aborted', () => finish(Object.assign(new Error('Request aborted.'), { status: 400, code: 'aborted' })))
  })
}

async function readJson(req, limit = JSON_LIMIT) {
  const type = String(req.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase()
  if (type !== 'application/json') throw Object.assign(new Error('Expected application/json.'), { status: 415, code: 'unsupported-media-type' })
  const raw = await readRaw(req, limit)
  try { return JSON.parse(raw.toString('utf8') || '{}') }
  catch { throw Object.assign(new Error('Invalid JSON body.'), { status: 400, code: 'bad-json' }) }
}

function trusted(req, peer) {
  if (peer?.principal?.kind !== 'owner') return false
  // WebServer authentication already enforces these for named routes; keep a
  // local fence so the handlers remain safe if mounted directly in a test.
  const site = String(req.headers['sec-fetch-site'] || '').toLowerCase()
  if (site && site !== 'same-origin' && site !== 'none') return false
  const origin = req.headers.origin
  if (origin) {
    try {
      const parsed = new URL(String(origin))
      if (parsed.host !== req.headers.host) return false
    } catch { return false }
  }
  return true
}

function methodNotAllowed(res, allow) {
  res.setHeader('allow', allow)
  sendJson(res, 405, { error: { code: 'method-not-allowed', message: `Use ${allow}.` } })
}

async function view(config, scope, root) {
  const state = stateOf(config)
  const base = readScope(state, scope)
  const missing = []
  for (const asset of collectAssets(base.current)) {
    if (!(await assetExists(root, asset))) missing.push(asset)
  }
  const externals = {}
  for (const file of collectExternalPaths(base.current)) {
    const ok = await externalExists(file)
    externals[file] = ok ? `${PREFIX}/external/${externalId(file)}` : null
    if (!ok) missing.push(file)
  }
  return {
    host: 'avatar-studio', ...base, missing, externals,
    migrated: state.migration?.legacyImported === true,
    migration: state.migration,
  }
}

function errorBody(error) {
  if (error instanceof StateConflict) return { status: 409, code: 'conflict', message: '其他窗口已更新。请刷新后再编辑。' }
  if (error instanceof NothingToUndo) return { status: 409, code: 'nothing-to-undo', message: '没有可撤销的更改。' }
  return {
    status: Number.isInteger(error?.status) ? error.status : 500,
    code: error?.code || 'internal',
    message: error?.status ? error.message : '宿主保存失败，请稍后重试。',
  }
}

async function handle(req, res, peer, ctx, config, root, pathname, url, pendingUploads) {
  if (!trusted(req, peer)) return sendJson(res, 403, { error: { code: 'forbidden', message: 'Owner access from the same origin is required.' } })

  if (pathname === `${API}/state`) {
    if (req.method !== 'GET') return methodNotAllowed(res, 'GET')
    const scope = url.searchParams.get('scope') || GLOBAL_SCOPE
    if (!validScope(scope)) return sendJson(res, 400, { error: { code: 'bad-scope', message: 'Invalid scope.' } })
    return sendJson(res, 200, await view(config, scope, root))
  }

  if (pathname === `${API}/save`) {
    if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
    const body = await readJson(req)
    if (!validScope(body?.scope) || !Number.isInteger(body?.revision) || body.revision < 0) {
      return sendJson(res, 400, { error: { code: 'bad-request', message: 'scope and revision are required.' } })
    }
    const scope = body.scope
    const revision = body.revision
    let next
    try {
      next = await editState(ctx, state => {
        if (body.undo === true || (body.current === null && body.overrides === undefined)) {
          return undoScope(state, scope, revision)
        }
        if (scope === GLOBAL_SCOPE) return saveGlobal(state, revision, body.current)
        const overrides = body.overrides !== undefined ? body.overrides : sanitizeOverrides(body.current || {})
        return saveWorkspace(state, scope, revision, overrides)
      })
    } catch (error) {
      const mapped = errorBody(error)
      return sendJson(res, mapped.status, { error: { code: mapped.code, message: mapped.message } })
    }
    try {
      const keep = collectAssets(next)
      const now = Date.now()
      for (const [asset, at] of pendingUploads) {
        if (now - at > 60 * 60 * 1000) pendingUploads.delete(asset)
        else if (!keep.has(asset)) keep.add(asset)
        else pendingUploads.delete(asset)
      }
      await cleanupAssets(root, keep)
    } catch { /* Cleanup must not fail a committed save. */ }
    return sendJson(res, 200, await view(config, scope, root))
  }

  if (pathname === `${API}/migrate`) {
    if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
    const body = await readJson(req, MIGRATE_LIMIT)
    if (!Array.isArray(body?.records)) return sendJson(res, 400, { error: { code: 'bad-request', message: 'records must be an array.' } })
    const currentState = stateOf(config)
    if (currentState.migration?.legacyImported === true) {
      return sendJson(res, 200, await view(config, GLOBAL_SCOPE, root))
    }
    await mkdir(root, { recursive: true })
    let backup
    try {
      backup = await writeLegacyBackup(root, body.records)
    } catch (error) {
      const mapped = errorBody(error)
      return sendJson(res, mapped.status, { error: { code: mapped.code, message: mapped.message } })
    }
    let next
    try {
      next = await editState(ctx, state => migrateState(state, body.records, { backup }))
    } catch (error) {
      const mapped = errorBody(error)
      return sendJson(res, mapped.status, { error: { code: mapped.code, message: mapped.message } })
    }
    try {
      const keep = collectAssets(next)
      for (const asset of [...pendingUploads.keys()]) {
        if (keep.has(asset)) pendingUploads.delete(asset)
        else keep.add(asset)
      }
      await cleanupAssets(root, keep)
    } catch { /* best effort */ }
    return sendJson(res, 200, await view(config, GLOBAL_SCOPE, root))
  }

  if (pathname === `${API}/asset`) {
    if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
    const kind = url.searchParams.get('kind') || 'library'
    const type = String(req.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase()
    if (!Object.values(MIME).includes(type)) {
      return sendJson(res, 415, { error: { code: 'unsupported-media-type', message: 'Upload a WebP, PNG, GIF or JPEG image.' } })
    }
    try {
      const bytes = await readRaw(req, MAX_ASSET_BYTES)
      const result = await writeAsset(root, kind, bytes)
      pendingUploads.set(result.asset, Date.now())
      return sendJson(res, 200, { asset: result.asset, mime: result.mime, size: result.size })
    } catch (error) {
      const status = error.code === 'too-large' ? 413 : error.code === 'invalid' ? 415 : 500
      return sendJson(res, status, { error: { code: error.code || 'upload-failed', message: status === 413 ? '图片过大。' : status === 415 ? '不支持的图片格式。' : '图片保存失败。' } })
    }
  }

  if (pathname.startsWith(`${PREFIX}/asset/`)) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD')
    let asset
    try { asset = decodeURIComponent(pathname.slice(`${PREFIX}/asset/`.length)) }
    catch { return sendJson(res, 400, { error: { code: 'bad-request', message: 'Invalid asset name.' } }) }
    if (!ASSET_PATH.test(asset) || asset.includes('..')) return sendJson(res, 400, { error: { code: 'bad-request', message: 'Invalid asset name.' } })
    try {
      const result = await readAsset(root, asset)
      res.writeHead(200, {
        'content-type': result.mime,
        'content-length': result.size,
        'cache-control': 'public, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; sandbox",
      })
      if (req.method === 'HEAD') res.end()
      else res.end(result.body)
    } catch (error) {
      const status = error.code === 'missing' ? 404 : error.code === 'too-large' ? 413 : 400
      sendJson(res, status, { error: { code: error.code || 'invalid', message: 'Asset unavailable.' } })
    }
    return
  }

  if (pathname.startsWith(`${PREFIX}/external/`)) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD')
    const id = pathname.slice(`${PREFIX}/external/`.length)
    if (!/^[a-f0-9]{64}$/.test(id)) return sendJson(res, 404, { error: { code: 'not-found', message: 'Asset unavailable.' } })
    const state = stateOf(config)
    let match
    for (const file of collectExternalPaths(state)) {
      if (externalId(file) === id) { match = file; break }
    }
    if (!match) return sendJson(res, 404, { error: { code: 'not-found', message: 'Asset unavailable.' } })
    try {
      const result = await readExternal(match)
      res.writeHead(200, {
        'content-type': result.mime,
        'content-length': result.size,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; sandbox",
      })
      if (req.method === 'HEAD') res.end()
      else res.end(result.body)
    } catch (error) {
      sendJson(res, error.code === 'missing' ? 404 : 400, { error: { code: error.code || 'invalid', message: 'Asset unavailable.' } })
    }
    return
  }

  sendJson(res, 404, { error: { code: 'not-found', message: 'Unknown Avatar Studio route.' } })
}

export function apply(ctx, config) {
  const root = dataRoot()
  const pendingUploads = new Map()
  void mkdir(root, { recursive: true }).catch(() => {})
  const register = route => {
    ctx.effect(() => ctx.webServer.register(route), `avatar-studio: ${route.kind} ${route.path}`)
  }
  const handler = (req, res, peer) => {
    let url
    try { url = new URL(String(req.url), 'http://localhost') }
    catch { return sendJson(res, 400, { error: { code: 'bad-request', message: 'Invalid URL.' } }) }
    Promise.resolve(handle(req, res, peer, ctx, config, root, url.pathname, url, pendingUploads)).catch(error => {
      try { ctx.logger?.warn?.(error) } catch { /* logging must not hide the response */ }
      if (!res.headersSent) {
        const mapped = errorBody(error)
        sendJson(res, mapped.status, { error: { code: mapped.code, message: mapped.message } })
      } else {
        try { res.end() } catch { /* already gone */ }
      }
    })
  }
  for (const path of [`${API}/state`, `${API}/save`, `${API}/migrate`, `${API}/asset`]) {
    register({ kind: 'exact', auth: 'required', path, handler })
  }
  register({ kind: 'prefix', auth: 'required', path: `${PREFIX}/asset`, handler })
  register({ kind: 'prefix', auth: 'required', path: `${PREFIX}/external`, handler })
}
