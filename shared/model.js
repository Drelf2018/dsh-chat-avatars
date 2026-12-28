// Pure configuration model shared by the DSH host, the browser client and tests.
// No imports: this file runs in Node and in the bundled browser client.
//
// The official plugin Config stores only JSON values. Images live on disk and
// are referenced by a relative `asset` path; nothing here reads or writes files.

export const GLOBAL_SCOPE = '__global__'
export const LAYOUT_KEYS = ['stickyAvatar', 'alignActionBar', 'symmetricGutter', 'workingAvatar', 'processAvatar']
export const DEFAULT_LAYOUT = Object.freeze({
  stickyAvatar: false,
  alignActionBar: false,
  symmetricGutter: false,
  // Keep the upstream provisional avatar under the prompt while the AI has
  // no reply yet; the new switch lets users hide it.
  workingAvatar: true,
  // A completed turn may contain only visible process steps and no assistant
  // reply row. Show the main AI portrait beside its leading process group.
  processAvatar: true,
})
export const APPEARANCE_KEYS = {
  diameter: [24, 80],
  agent: [20, 44],
  radius: [0, 50],
}
export const HISTORY_LIMIT = 12
const FLAGS = ['teamLead', 'status', 'liveBar', 'interact', 'pat', 'patSound', 'actionSound',
  'handoffSound', 'pairPat', 'sound', 'autoRelay']
const TEAM = /^[a-z0-9][a-z0-9_-]{0,63}$/
const ASSET = /^assets\/[a-z0-9][a-z0-9_-]{0,31}\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const MEMBER = /^member:.{1,512}$/
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype'])

export class StateConflict extends Error {
  constructor() { super('conflict'); this.name = 'StateConflict'; this.code = 'conflict' }
}
export class NothingToUndo extends Error {
  constructor() { super('nothing-to-undo'); this.name = 'NothingToUndo'; this.code = 'nothing-to-undo' }
}

export function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

// structuredClone keeps Blob references usable by the offline preview store.
export function clone(value) {
  if (value === undefined) return undefined
  if (typeof structuredClone === 'function') {
    try { return structuredClone(value) } catch { /* Config data is JSON, fall through. */ }
  }
  return JSON.parse(JSON.stringify(value))
}

// Blobs are compared by identity: an unchanged draft shares the source object,
// a newly imported media file is a different object even if bytes match.
export function deepEqual(a, b) {
  if (a === b) return true
  if (typeof Blob !== 'undefined' && (a instanceof Blob || b instanceof Blob)) return false
  if (Number.isNaN(a) && Number.isNaN(b)) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((item, i) => deepEqual(item, b[i]))
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    for (const key of keys) {
      if (!deepEqual(a[key], b[key])) return false
    }
    return true
  }
  return false
}

export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']'
  const keys = Object.keys(value).filter(key => value[key] !== undefined).sort()
  return '{' + keys.map(key => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}'
}

function clampNumber(value, min, max, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
}

function cleanItem(item, keepBlobs = false) {
  if (!isPlainObject(item)) return undefined
  const out = {}
  if (typeof item.asset === 'string' && item.asset.length <= 200 && ASSET.test(item.asset) && !item.asset.includes('..')) {
    out.asset = item.asset
  } else if (isExternalPath(item.externalPath)) {
    out.externalPath = item.externalPath
  }
  if (typeof item.preset === 'string' && item.preset.length > 0 && item.preset.length <= 64) out.preset = item.preset
  if (isPlainObject(item.design)
    && typeof item.design.theme === 'string' && item.design.theme.length <= 64
    && Number.isInteger(item.design.seed) && item.design.seed >= 0 && item.design.seed <= 0xffffffff) {
    out.design = { theme: item.design.theme, seed: item.design.seed }
  }
  // Only the standalone offline preview opts into keeping Blobs in its local
  // IndexedDB. Host saves upload Blobs first, so official Config never has one.
  const blob = keepBlobs && typeof Blob !== 'undefined' && item.blob instanceof Blob
  if (!out.asset && !out.externalPath && !out.preset && !out.design && !blob) return undefined
  if (blob) out.blob = item.blob
  out.x = clampNumber(item.x, 0, 100, 50)
  out.y = clampNumber(item.y, 0, 100, 50)
  out.zoom = clampNumber(item.zoom, 1, 4, 1)
  out.ratio = clampNumber(item.ratio, 0.01, 100, 1)
  return out
}

// An external reference is an absolute local path stored explicitly in Config.
// The host only serves paths that are present in this configuration.
export function isExternalPath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096 || value.includes('\0')) return false
  return /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('/') || /^\\\\[^\\]+\\[^\\]+/.test(value)
}

export function normalizeLayout(layout) {
  const out = { ...DEFAULT_LAYOUT }
  if (isPlainObject(layout)) {
    for (const key of LAYOUT_KEYS) if (typeof layout[key] === 'boolean') out[key] = layout[key]
  }
  return out
}

// Only new top-level objects are created: nested media items keep their identity
// for the offline store's diffing, and remote config data stays plain JSON.
export function normalizeGlobal(global) {
  const out = { ...(isPlainObject(global) ? global : {}) }
  out.layout = normalizeLayout(out.layout)
  if (!isPlainObject(out.appearance)) delete out.appearance
  return out
}

export function emptyState() {
  return {
    version: 1,
    global: normalizeGlobal({}),
    workspaces: {},
    revisions: { global: 0, workspaces: {} },
    previous: { workspaces: {} },
    migration: { legacyImported: false },
  }
}

export function coerceState(raw) {
  const source = isPlainObject(raw) ? raw : {}
  const previous = isPlainObject(source.previous) ? source.previous : {}
  const out = {
    version: 1,
    global: normalizeGlobal(source.global),
    workspaces: isPlainObject(source.workspaces) ? clone(source.workspaces) : {},
    revisions: {
      global: Number.isInteger(source.revisions?.global) && source.revisions.global >= 0 ? source.revisions.global : 0,
      workspaces: isPlainObject(source.revisions?.workspaces) ? { ...source.revisions.workspaces } : {},
    },
    previous: {
      workspaces: isPlainObject(previous.workspaces) ? clone(previous.workspaces) : {},
    },
    migration: isPlainObject(source.migration) ? clone(source.migration) : { legacyImported: false },
  }
  if (Object.hasOwn(previous, 'global')) out.previous.global = clone(previous.global)
  return out
}

export function mergeEffective(global, override) {
  const base = normalizeGlobal(global)
  const extra = isPlainObject(override) ? override : {}
  const out = { ...base, ...extra }
  out.layout = { ...base.layout }
  if (isPlainObject(extra.layout)) {
    for (const key of LAYOUT_KEYS) if (typeof extra.layout[key] === 'boolean') out.layout[key] = extra.layout[key]
  }
  if (isPlainObject(base.appearance) || isPlainObject(extra.appearance)) {
    out.appearance = { ...(base.appearance || {}), ...(extra.appearance || {}) }
  }
  return out
}

function cleanAppearance(value) {
  if (!isPlainObject(value)) return undefined
  const out = {}
  for (const [key, [min, max]] of Object.entries(APPEARANCE_KEYS)) {
    const n = value[key]
    if (Number.isInteger(n) && n >= min && n <= max) out[key] = n
  }
  return out
}

function cleanItems(value, limit, keepBlobs = false) {
  if (!Array.isArray(value)) return undefined
  return value.slice(0, limit).map(item => cleanItem(item, keepBlobs)).filter(Boolean)
}

// Shared by global settings and workspace overrides. Missing fields stay missing
// so an override only carries the fields the user actually chose.
export function sanitizeSettings(value, keepBlobs = false) {
  if (!isPlainObject(value)) return {}
  const out = {}
  if (typeof value.team === 'string' && TEAM.test(value.team)) out.team = value.team
  for (const key of FLAGS) if (typeof value[key] === 'boolean') out[key] = value[key]
  if (isPlainObject(value.appearance)) {
    const appearance = cleanAppearance(value.appearance)
    if (Object.keys(appearance).length) out.appearance = appearance
  }
  for (const key of ['user', 'assistant']) {
    const item = cleanItem(value[key], keepBlobs)
    if (item) out[key] = item
  }
  for (const key of ['favorites', 'history']) {
    const list = cleanItems(value[key], HISTORY_LIMIT, keepBlobs)
    if (list) out[key] = list
  }
  if (isPlainObject(value.layout)) {
    const layout = {}
    for (const key of LAYOUT_KEYS) if (typeof value.layout[key] === 'boolean') layout[key] = value.layout[key]
    out.layout = { ...DEFAULT_LAYOUT, ...layout }
  }
  for (const [key, item] of Object.entries(value)) {
    if (FORBIDDEN.has(key) || !MEMBER.test(key)) continue
    const clean = cleanItem(item, keepBlobs)
    if (clean) out[key] = clean
  }
  return out
}

export function sanitizeGlobal(value, keepBlobs = false) {
  const out = sanitizeSettings(value, keepBlobs)
  out.layout = normalizeLayout(out.layout)
  return out
}

// Workspace overrides keep only fields that are present. For a layout switch an
// explicit boolean is meaningful even when it equals the current global value.
export function sanitizeOverrides(value, keepBlobs = false) {
  if (!isPlainObject(value)) return {}
  const out = {}
  if (typeof value.team === 'string' && TEAM.test(value.team)) out.team = value.team
  for (const key of FLAGS) if (typeof value[key] === 'boolean') out[key] = value[key]
  if (isPlainObject(value.appearance)) {
    const appearance = cleanAppearance(value.appearance)
    if (Object.keys(appearance).length) out.appearance = appearance
  }
  for (const key of ['user', 'assistant']) {
    if (Object.hasOwn(value, key)) {
      const item = cleanItem(value[key], keepBlobs)
      if (item) out[key] = item
    }
  }
  for (const key of ['favorites', 'history']) {
    if (Array.isArray(value[key])) {
      const list = cleanItems(value[key], HISTORY_LIMIT, keepBlobs)
      if (list) out[key] = list
    }
  }
  if (isPlainObject(value.layout)) {
    const layout = {}
    for (const key of LAYOUT_KEYS) if (typeof value.layout[key] === 'boolean') layout[key] = value.layout[key]
    if (Object.keys(layout).length) out.layout = layout
  }
  for (const [key, item] of Object.entries(value)) {
    if (FORBIDDEN.has(key) || !MEMBER.test(key)) continue
    const clean = cleanItem(item, keepBlobs)
    if (clean) out[key] = clean
  }
  return out
}

// Compare an effective draft against the current effective global value.
// `explicitLayout` keeps layout decisions explicit even when their value matches
// the global one (toggling a switch twice must not silently start inheriting).
export function buildOverrides(global, draft, explicitLayout = []) {
  const base = normalizeGlobal(global)
  const next = normalizeGlobal(draft)
  const explicit = new Set(explicitLayout)
  const out = {}
  const keys = new Set([...Object.keys(base), ...Object.keys(next)])
  for (const key of keys) {
    if (key === 'layout' || key === 'appearance' || FORBIDDEN.has(key) || key === 'version' || key === 'migration') continue
    if (!Object.hasOwn(next, key) || next[key] === undefined) continue
    if (!deepEqual(next[key], base[key])) out[key] = next[key]
  }
  if (isPlainObject(next.appearance) || isPlainObject(base.appearance)) {
    const a = isPlainObject(next.appearance) ? next.appearance : {}
    const b = isPlainObject(base.appearance) ? base.appearance : {}
    const appearance = {}
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (a[key] !== undefined && !deepEqual(a[key], b[key])) appearance[key] = a[key]
    }
    if (Object.keys(appearance).length) out.appearance = appearance
  }
  const layout = {}
  for (const key of LAYOUT_KEYS) {
    if (explicit.has(key) || next.layout[key] !== base.layout[key]) layout[key] = next.layout[key]
  }
  if (Object.keys(layout).length) out.layout = layout
  return out
}

export function scopeRevision(state, scope) {
  return scope === GLOBAL_SCOPE
    ? state.revisions?.global ?? 0
    : state.revisions?.workspaces?.[scope] ?? 0
}

export function readScope(state, scope = GLOBAL_SCOPE) {
  const base = normalizeGlobal(state.global)
  if (scope === GLOBAL_SCOPE) {
    return {
      scope: GLOBAL_SCOPE, isGlobal: true, revision: scopeRevision(state, scope),
      current: base, overrides: null, global: base,
      canUndo: Object.hasOwn(state.previous || {}, 'global'),
    }
  }
  const id = String(scope)
  const overrides = isPlainObject(state.workspaces?.[id]) ? state.workspaces[id] : {}
  return {
    scope: id, isGlobal: false, revision: scopeRevision(state, id),
    current: mergeEffective(base, overrides), overrides: clone(overrides), global: base,
    canUndo: Object.hasOwn(state.previous?.workspaces || {}, id),
  }
}

export function saveGlobal(state, revision, value, options = {}) {
  if (scopeRevision(state, GLOBAL_SCOPE) !== revision) throw new StateConflict()
  const previous = { ...(state.previous || {}), global: normalizeGlobal(state.global) }
  return {
    ...state,
    global: sanitizeGlobal(value, options.keepBlobs === true),
    revisions: { ...state.revisions, global: revision + 1 },
    previous: { ...previous, workspaces: { ...(state.previous?.workspaces || {}) } },
  }
}

export function saveWorkspace(state, scope, revision, overrides, options = {}) {
  if (scope === GLOBAL_SCOPE || typeof scope !== 'string' || !scope || scope.length > 512) throw new StateConflict()
  if (scopeRevision(state, scope) !== revision) throw new StateConflict()
  const clean = sanitizeOverrides(overrides, options.keepBlobs === true)
  const workspaces = { ...state.workspaces }
  if (Object.keys(clean).length) workspaces[scope] = clean
  else delete workspaces[scope]
  const previousWorkspaces = { ...(state.previous?.workspaces || {}) }
  const old = state.workspaces?.[scope]
  previousWorkspaces[scope] = old === undefined ? null : clone(old)
  return {
    ...state,
    workspaces,
    revisions: {
      ...state.revisions,
      workspaces: { ...(state.revisions?.workspaces || {}), [scope]: revision + 1 },
    },
    previous: { ...(state.previous || {}), workspaces: previousWorkspaces },
  }
}

export function undoScope(state, scope, revision) {
  if (scope === GLOBAL_SCOPE) {
    if (!Object.hasOwn(state.previous || {}, 'global')) throw new NothingToUndo()
    if (scopeRevision(state, scope) !== revision) throw new StateConflict()
    const previous = { ...state.previous }
    const restored = normalizeGlobal(previous.global)
    delete previous.global
    previous.workspaces = { ...(previous.workspaces || {}) }
    return {
      ...state, global: restored,
      revisions: { ...state.revisions, global: revision + 1 },
      previous,
    }
  }
  const id = String(scope)
  if (!Object.hasOwn(state.previous?.workspaces || {}, id)) throw new NothingToUndo()
  if (scopeRevision(state, id) !== revision) throw new StateConflict()
  const prior = state.previous.workspaces[id]
  const workspaces = { ...state.workspaces }
  if (prior == null) delete workspaces[id]
  else workspaces[id] = clone(prior)
  const previousWorkspaces = { ...state.previous.workspaces }
  delete previousWorkspaces[id]
  return {
    ...state, workspaces,
    revisions: {
      ...state.revisions,
      workspaces: { ...(state.revisions?.workspaces || {}), [id]: revision + 1 },
    },
    previous: { ...state.previous, workspaces: previousWorkspaces },
  }
}

// One-time migration from the old IndexedDB records. The client has already
// uploaded media blobs and replaced them with `asset` paths. The most common
// record becomes global; every workspace whose content differs stores overrides.
// When no record exists the marker is still written so migration happens once.
export function migrateState(state, records, meta = {}) {
  if (state.migration?.legacyImported === true) return state
  const at = meta.at || new Date().toISOString()
  const clean = []
  for (const record of Array.isArray(records) ? records : []) {
    if (!isPlainObject(record)) continue
    const id = typeof record.id === 'string' ? record.id : ''
    if (!id || id.length > 512 || FORBIDDEN.has(id) || !isPlainObject(record.current)) continue
    clean.push({
      id,
      title: typeof record.title === 'string' ? record.title.slice(0, 256) : undefined,
      revision: Number.isInteger(record.revision) && record.revision >= 0 ? record.revision : 1,
      current: sanitizeGlobal(record.current),
    })
  }
  if (!clean.length) {
    return {
      ...state,
      global: normalizeGlobal(state.global),
      migration: { ...(state.migration || {}), legacyImported: true, at, legacyFound: 0 },
    }
  }
  const tally = new Map()
  for (const record of clean) {
    const key = stableStringify(record.current)
    const entry = tally.get(key)
    if (entry) entry.count++
    else tally.set(key, { count: 1, record })
  }
  let best
  for (const entry of tally.values()) {
    if (!best || entry.count > best.count
      || (entry.count === best.count && /虚环/.test(entry.record.title || '') && !/虚环/.test(best.record.title || ''))) {
      best = entry
    }
  }
  const template = best.record
  const base = normalizeGlobal(template.current)
  const workspaces = {}
  const revisions = { ...(state.revisions?.workspaces || {}) }
  for (const record of clean) {
    const overrides = sanitizeOverrides(buildOverrides(base, normalizeGlobal(record.current)))
    if (Object.keys(overrides).length) workspaces[record.id] = overrides
    revisions[record.id] = record.revision
  }
  return {
    ...state,
    global: sanitizeGlobal(base),
    workspaces,
    revisions: { ...state.revisions, global: 1, workspaces: revisions },
    previous: { workspaces: {} },
    migration: {
      ...(state.migration || {}),
      legacyImported: true, at, legacyFound: clean.length,
      templateId: template.id,
      ...(template.title ? { templateTitle: template.title } : {}),
      ...(meta.backup ? { backup: meta.backup } : {}),
    },
  }
}

export function collectAssets(value, into = new Set()) {
  if (Array.isArray(value)) {
    for (const item of value) collectAssets(item, into)
  } else if (isPlainObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (key === 'asset' && typeof child === 'string') into.add(child)
      else collectAssets(child, into)
    }
  }
  return into
}

export function collectExternalPaths(value, into = new Set()) {
  if (Array.isArray(value)) {
    for (const item of value) collectExternalPaths(item, into)
  } else if (isPlainObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (key === 'externalPath' && typeof child === 'string') into.add(child)
      else collectExternalPaths(child, into)
    }
  }
  return into
}

export function layoutOf(pair) {
  return normalizeLayout(pair?.layout)
}

export function publicState(state) {
  return {
    version: 1,
    global: state.global,
    workspaces: state.workspaces,
    revisions: state.revisions,
    previous: state.previous,
    migration: state.migration,
  }
}
