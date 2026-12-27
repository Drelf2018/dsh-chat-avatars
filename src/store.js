import { appearance, applyAppearance, artwork, workspaceDefaults } from './art.js'
import { setExternalUrls } from './assets.js'
import { GLOBAL_SCOPE, mergeEffective } from '../shared/model.js'
import * as local from './local.js'

const channel = 'avatar-studio-v1'
const API = '/avatar-studio/api'
const LEGACY_DB = 'avatar-studio-v1'
const LEGACY_STORE = 'pairs'

export class RevisionConflict extends Error {
  constructor(message = '其他窗口已更新。请刷新后再编辑。') { super(message); this.name = 'RevisionConflict' }
}

// Cross-tab delivery is optional. A blocked channel cannot undo a committed write.
function connect() {
  try { return new BroadcastChannel(channel) }
  catch { return null }
}

function announce(scope) {
  window.dispatchEvent(new CustomEvent(channel, { detail: scope }))
  const bus = connect()
  try { bus?.postMessage(scope) }
  catch { /* Same-window listeners already received the update. */ }
  finally { bus?.close() }
}

let backend
async function detect() {
  if (backend) return backend
  let mode = 'local'
  if (globalThis.location && /^https?:$/.test(location.protocol)) {
    try {
      const response = await fetch(API + '/state?scope=' + encodeURIComponent(GLOBAL_SCOPE), {
        headers: { accept: 'application/json' }, credentials: 'same-origin',
      })
      if (response.ok && (response.headers.get('content-type') || '').includes('application/json')) {
        const data = await response.json()
        if (data?.host === 'avatar-studio') mode = 'remote'
      }
    } catch { /* Offline preview or a non-DSH static host. */ }
  }
  backend = mode
  return mode
}

async function json(path, options = {}) {
  let response
  try {
    response = await fetch(path, { credentials: 'same-origin', ...options })
  } catch {
    throw Error('无法连接宿主配置服务，请确认 DSH 正在运行。')
  }
  let data = null
  try { data = await response.json() } catch { /* non-JSON error page */ }
  if (!response.ok) {
    if (data?.error?.code === 'conflict') throw new RevisionConflict()
    if (data?.error?.code === 'nothing-to-undo') throw Error('没有可撤销的更改。')
    throw Error(data?.error?.message || '宿主配置服务暂时不可用，请稍后重试。')
  }
  return data
}

function decorate(data) {
  if (!data || typeof data !== 'object') throw Error('宿主配置响应无效。')
  setExternalUrls(data.externals)
  // Apply defaults once at the global layer, then let workspace overrides merge
  // over them. Defaults such as teamLead depend on other fields (assistant);
  // recomputing them after merging an override would silently flip inherited
  // values whenever a workspace sets only `assistant`.
  const global = workspaceDefaults(data.global || {})
  let current
  if (data.isGlobal === true) current = global
  else if (data.overrides && typeof data.overrides === 'object') current = workspaceDefaults(mergeEffective(global, data.overrides))
  else current = workspaceDefaults(data.current || {})
  return {
    ...data,
    current,
    global,
    missing: Array.isArray(data.missing) ? data.missing : [],
    canUndo: !!data.canUndo,
  }
}

// ---------------------------------------------------------------------------
// One-time migration from the old browser-only store.

async function legacyRecords() {
  if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') return []
  let listing
  try { listing = await indexedDB.databases() } catch { return [] }
  if (!listing.some(entry => entry.name === LEGACY_DB)) return []
  let db
  try {
    db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(LEGACY_DB)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    if (!db.objectStoreNames.contains(LEGACY_STORE)) return []
    const tx = db.transaction(LEGACY_STORE, 'readonly')
    const store = tx.objectStore(LEGACY_STORE)
    const keysRequest = store.getAllKeys()
    const valuesRequest = store.getAll()
    const [keys, values] = await Promise.all([
      new Promise((resolve, reject) => { keysRequest.onsuccess = () => resolve(keysRequest.result); keysRequest.onerror = () => reject(keysRequest.error) }),
      new Promise((resolve, reject) => { valuesRequest.onsuccess = () => resolve(valuesRequest.result); valuesRequest.onerror = () => reject(valuesRequest.error) }),
    ])
    return keys.map((key, index) => ({ id: String(key), ...(values[index] || {}) }))
  } catch {
    return []
  } finally { db?.close() }
}

async function uploadBlob(blob, kind) {
  const response = await fetch(API + '/asset?kind=' + encodeURIComponent(kind), {
    method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': blob.type || 'image/webp', accept: 'application/json' },
    body: blob,
  })
  let data = null
  try { data = await response.json() } catch { /* ignore */ }
  if (!response.ok || typeof data?.asset !== 'string') throw Error(data?.error?.message || '头像文件保存失败。')
  return data.asset
}

// Replace every media Blob with an uploaded host asset path. Shared blobs
// (history/favorites often reuse one) are uploaded once.
async function uploadItems(value, hint = 'library', cache = new Map(), top = false) {
  if (value === null || typeof value !== 'object') return value
  if (value instanceof Blob) return value
  if (Array.isArray(value)) return Promise.all(value.map(item => uploadItems(item, hint, cache)))
  const out = {}
  for (const [key, child] of Object.entries(value)) {
    if (key === 'blob' && child instanceof Blob) continue
    if (child instanceof Blob) continue
    let nextHint = hint
    if (top) {
      if (key === 'user' || key === 'assistant') nextHint = key
      else if (key.startsWith('member:')) nextHint = 'member'
      else if (key === 'history' || key === 'favorites') nextHint = 'library'
    }
    out[key] = await uploadItems(child, nextHint, cache)
  }
  if (value.blob instanceof Blob) {
    if (!cache.has(value.blob)) cache.set(value.blob, uploadBlob(value.blob, hint))
    out.asset = await cache.get(value.blob)
  }
  return out
}

let migration
function ensureMigrated() {
  if (migration) return migration
  migration = (async () => {
    const probe = await json(API + '/state?scope=' + encodeURIComponent(GLOBAL_SCOPE))
    if (probe.migrated === true || probe.migration?.legacyImported === true) return
    const legacy = await legacyRecords()
    const records = []
    for (const record of legacy) {
      if (!record.id || typeof record.current !== 'object' || record.current === null) continue
      const current = await uploadItems(record.current, 'library', new Map(), true)
      records.push({
        id: record.id, revision: Number.isInteger(record.revision) ? record.revision : 1, current,
      })
    }
    await json(API + '/migrate', {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ records }),
    })
    announce('*')
  })().catch(error => {
    migration = null // Retry on the next read, never marking a failed migration done.
    throw error
  })
  return migration
}

// ---------------------------------------------------------------------------
// Public API used by the editor and chat watchers.

export async function read(scope = GLOBAL_SCOPE) {
  const mode = await detect()
  if (mode === 'remote') {
    try { await ensureMigrated() } catch (error) { console.warn('[Avatar Studio] legacy migration deferred', error) }
    return decorate(await json(API + '/state?scope=' + encodeURIComponent(scope)))
  }
  return decorate(await local.readLocal(scope))
}

export async function save(scope, revision, value, options = {}) {
  const mode = await detect()
  if (mode === 'remote') {
    let request
    if (options.undo || value === null) request = { scope, revision, undo: true }
    else if (scope === GLOBAL_SCOPE) {
      request = { scope, revision, current: await uploadItems(value, 'library', new Map(), true) }
    } else {
      request = { scope, revision, overrides: await uploadItems(value, 'library', new Map(), true) }
    }
    const data = await json(API + '/save', {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(request),
    })
    announce(scope)
    return decorate(data)
  }
  let data
  try { data = await local.saveLocal(scope, revision, value, options) } catch (error) {
    if (error?.code === 'conflict') throw new RevisionConflict()
    if (error?.code === 'nothing-to-undo') throw Error('没有可撤销的更改。')
    throw error
  }
  announce(scope)
  return decorate(data)
}

export function watch(root, key, onPair) {
  applyAppearance(root)
  let generation = 0
  let applied = false
  const rendered = artwork()
  async function refresh() {
    const turn = ++generation
    let pair
    try { pair = key ? (await read(key)).current : {} } catch {
      if (applied) return
      pair = {}
    }
    if (turn !== generation) return
    pair = workspaceDefaults(pair)
    applyAppearance(root, pair.appearance)
    const styles = rendered.styles(pair)
    onPair(pair, styles)
    applied = true
    for (const role of ['user', 'assistant']) root.style.setProperty('--av-' + role, styles[role])
  }
  const bus = connect()
  const update = () => { refresh() }
  window.addEventListener(channel, update)
  bus?.addEventListener('message', update)
  refresh()
  return () => {
    generation++
    window.removeEventListener(channel, update)
    bus?.close()
    rendered.release()
    for (const name of Object.keys(appearance)) root.style.removeProperty('--av-' + name)
    root.style.removeProperty('--av-user')
    root.style.removeProperty('--av-assistant')
  }
}
