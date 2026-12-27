// Offline-preview storage only (dist/avatar-studio.html, file://).
// Real DSH runs never touch IndexedDB for settings: store.js uses the host API
// there. The legacy avatar-studio-v1 database is read once for migration.
import {
  GLOBAL_SCOPE, coerceState, emptyState, readScope, saveGlobal, saveWorkspace, undoScope,
} from '../shared/model.js'

const DB = 'avatar-studio-local-v2'
const STORE = 'state'
const KEY = 'state'

function open() {
  return new Promise((resolve, reject) => {
    let request
    try { request = indexedDB.open(DB, 1) } catch (error) { reject(error); return }
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(Object.assign(new Error('Offline preview storage is blocked.'), { name: 'BlockedError' }))
  })
}

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function load() {
  const db = await open()
  try {
    const tx = db.transaction(STORE, 'readonly')
    const value = await result(tx.objectStore(STORE).get(KEY))
    return coerceState(value ?? emptyState())
  } finally { db.close() }
}

async function store(state) {
  const db = await open()
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put(state, KEY)
      tx.oncomplete = resolve
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error || new Error('Offline preview save aborted.'))
    })
  } finally { db.close() }
}

export async function readLocal(scope) {
  return readScope(await load(), scope)
}

export async function saveLocal(scope, revision, value, options = {}) {
  const state = await load()
  let next
  if (options.undo || value === null) next = undoScope(state, scope, revision)
  else if (scope === GLOBAL_SCOPE) next = saveGlobal(state, revision, value, { keepBlobs: true })
  else next = saveWorkspace(state, scope, revision, value, { keepBlobs: true })
  await store(next)
  return readScope(next, scope)
}
