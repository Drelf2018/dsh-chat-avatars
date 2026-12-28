import test from 'node:test'
import assert from 'node:assert/strict'
import {
  GLOBAL_SCOPE, buildOverrides, coerceState, collectAssets, emptyState, mergeEffective,
  migrateState, readScope, saveGlobal, saveWorkspace, sanitizeGlobal, sanitizeOverrides,
  undoScope, StateConflict, NothingToUndo, deepEqual,
} from '../shared/model.js'

const asset = n => `assets/user/${String(n).repeat(64)}.webp`
const item = (n, x = 50) => ({ asset: asset(n), x, y: 50, zoom: 1, ratio: 1 })

test('global defaults keep the three layout switches off and both avatar helpers on', () => {
  const state = emptyState()
  const read = readScope(state)
assert.deepEqual(read.current.layout, { stickyAvatar: false, alignActionBar: false, symmetricGutter: false, workingAvatar: true, processAvatar: true })
  assert.equal(read.revision, 0)
  assert.equal(read.canUndo, false)
})

test('working avatar switch defaults on and can be explicitly turned off', () => {
  let state = emptyState()
  assert.equal(readScope(state).current.layout.workingAvatar, true)
  state = saveWorkspace(state, 'a', 0, { layout: { workingAvatar: false } })
  assert.equal(readScope(state, 'a').current.layout.workingAvatar, false)
  assert.equal(readScope(state, 'b').current.layout.workingAvatar, true)
  assert.deepEqual(readScope(state, 'a').overrides, { layout: { workingAvatar: false } })
  // Turning it off globally does not disturb the other layout defaults.
  state = saveGlobal(state, 0, { team: 'whale', layout: { stickyAvatar: true, alignActionBar: true, symmetricGutter: true, workingAvatar: false } })
  assert.equal(readScope(state).current.layout.workingAvatar, false)
  assert.equal(readScope(state, 'b').current.layout.workingAvatar, false)
  assert.equal(readScope(state, 'a').current.layout.workingAvatar, false)
  assert.equal(readScope(state, 'a').current.layout.stickyAvatar, true)
})

test('process group avatar defaults on and can be explicitly turned off', () => {
  let state = emptyState()
  assert.equal(readScope(state).current.layout.processAvatar, true)
  state = saveWorkspace(state, 'a', 0, { layout: { processAvatar: false } })
  assert.equal(readScope(state, 'a').current.layout.processAvatar, false)
  assert.equal(readScope(state, 'b').current.layout.processAvatar, true)
  assert.deepEqual(readScope(state, 'a').overrides, { layout: { processAvatar: false } })
  state = saveGlobal(state, 0, { layout: { processAvatar: false } })
  assert.equal(readScope(state).current.layout.processAvatar, false)
  assert.equal(readScope(state, 'b').current.layout.processAvatar, false)
  assert.equal(readScope(state, 'a').current.layout.processAvatar, false)
})

test('workspace overrides merge by leaf and replace avatars and arrays whole', () => {
  const global = {
    team: 'whale', status: true, layout: { stickyAvatar: false, alignActionBar: false, symmetricGutter: false },
    appearance: { diameter: 28, radius: 50 },
    user: item(1), assistant: item(3), history: [item(4), item(5)], favorites: [],
    'member:a': item(6),
  }
  const state = { ...emptyState(), global, workspaces: {
    a: {
      status: false, layout: { stickyAvatar: true }, appearance: { diameter: 48 },
      user: item(2, 10), history: [item(7)],
    },
  } }
  const read = readScope(state, 'a')
  assert.equal(read.current.status, false)
  assert.equal(read.current.team, 'whale')
assert.deepEqual(read.current.layout, { stickyAvatar: true, alignActionBar: false, symmetricGutter: false, workingAvatar: true, processAvatar: true })
  assert.deepEqual(read.current.appearance, { diameter: 48, radius: 50 })
  assert.deepEqual(read.current.user, item(2, 10))
  assert.deepEqual(read.current.assistant, global.assistant)
  assert.deepEqual(read.current.history, [item(7)])
  assert.deepEqual(read.current['member:a'], item(6))
  // The global object is untouched and missing workspaces inherit everything.
  assert.equal(global.status, true)
  assert.deepEqual(readScope(state, 'b').current.status, true)
  assert.deepEqual(readScope(state, 'b').overrides, {})
})

test('explicit false overrides inherit true and survives global changes', () => {
  let state = {
    ...emptyState(),
    global: sanitizeGlobal({ status: true, layout: { stickyAvatar: true, alignActionBar: true, symmetricGutter: true } }),
  }
  state = saveWorkspace(state, 'a', 0, { status: false, layout: { stickyAvatar: false } })
  assert.equal(readScope(state, 'a').current.status, false)
  assert.equal(readScope(state, 'a').current.layout.stickyAvatar, false)
  assert.equal(readScope(state, 'a').current.layout.alignActionBar, true)
  // Explicit false equal to global is retained.
  state = saveWorkspace(state, 'a', 1, { status: false, layout: { stickyAvatar: false, alignActionBar: true } })
  assert.equal(readScope(state, 'a').overrides.layout.alignActionBar, true)
  // Changing global boolean only affects inherited workspaces.
  state = saveGlobal(state, 0, { status: false, layout: { stickyAvatar: false, alignActionBar: false, symmetricGutter: true } })
  assert.equal(readScope(state, 'b').current.status, false)
  assert.equal(readScope(state, 'b').current.layout.alignActionBar, false)
  assert.equal(readScope(state, 'a').current.layout.alignActionBar, true)
  assert.equal(readScope(state, 'a').current.layout.stickyAvatar, false)
  assert.equal(readScope(state, 'a').overrides.layout.stickyAvatar, false)
})

test('revisions are independent per scope and conflicts reject without writing', () => {
  let state = saveGlobal(emptyState(), 0, { team: 'whale' })
  state = saveWorkspace(state, 'a', 0, { status: false })
  assert.equal(readScope(state).revision, 1)
  assert.equal(readScope(state, 'a').revision, 1)
  assert.equal(readScope(state, 'b').revision, 0)
  assert.throws(() => saveGlobal(state, 0, { team: 'forest' }), StateConflict)
  assert.throws(() => saveWorkspace(state, 'a', 0, { status: true }), StateConflict)
  state = saveWorkspace(state, 'a', 1, { status: true })
  assert.equal(readScope(state, 'a').revision, 2)
  assert.equal(readScope(state).revision, 1)
})

test('undo restores the previous snapshot once per scope', () => {
  let state = saveGlobal(emptyState(), 0, { team: 'whale', status: true })
  state = saveWorkspace(state, 'a', 0, { status: false })
  state = saveWorkspace(state, 'a', 1, { status: true, layout: { stickyAvatar: true } })
  state = undoScope(state, 'a', 2)
  assert.equal(readScope(state, 'a').current.status, false)
  assert.equal(readScope(state, 'a').current.layout.stickyAvatar, false)
  assert.equal(readScope(state, 'a').revision, 3)
  assert.throws(() => undoScope(state, 'a', 3), NothingToUndo)
  state = undoScope(state, GLOBAL_SCOPE, 1)
  assert.equal(readScope(state).current.team, undefined)
  assert.equal(readScope(state, 'a').current.status, false)
  assert.throws(() => undoScope(state, GLOBAL_SCOPE, 2), NothingToUndo)
})

test('workspace undo back to no override removes the workspace record', () => {
  let state = saveWorkspace(emptyState(), 'a', 0, { status: false })
  state = undoScope(state, 'a', 1)
  assert.equal(Object.hasOwn(state.workspaces, 'a'), false)
  assert.equal(readScope(state, 'a').revision, 2)
  assert.equal(readScope(state, 'a').current.status, undefined)
})

test('diff only records what deviates, keeps whole avatars and explicit layout', () => {
  const global = sanitizeGlobal({
    team: 'whale', status: true, user: item(1), appearance: { diameter: 28, radius: 50 },
    history: [item(4)], layout: { stickyAvatar: false, alignActionBar: false, symmetricGutter: false },
  })
  const draft = {
    ...structuredClone(global),
    user: item(2, 20), appearance: { diameter: 40, radius: 50 }, history: [item(4), item(5)],
    layout: { stickyAvatar: true, alignActionBar: false, symmetricGutter: false },
  }
  const overrides = buildOverrides(global, draft, ['alignActionBar'])
  assert.deepEqual(overrides, {
    user: item(2, 20),
    appearance: { diameter: 40 },
    history: [item(4), item(5)],
    layout: { stickyAvatar: true, alignActionBar: false },
  })
  assert.equal(overrides.user.asset, asset(2))
  assert.equal(buildOverrides(global, { ...global }, []).layout, undefined)
  // Toggling a layout switch back to the global value stays explicit when named.
  assert.deepEqual(buildOverrides(global, { ...global, layout: { ...global.layout, symmetricGutter: false } }, ['symmetricGutter']),
    { layout: { symmetricGutter: false } })
})

test('sanitizers drop binary fields, unknown keys, invalid paths and prototype tricks', () => {
  const input = JSON.parse(`{
    "team": "whale", "status": true, "interesting": "file:///secret",
    "user": { "x": 999, "y": -5, "zoom": 9, "ratio": 2, "asset": "../../etc/passwd" },
    "assistant": { "asset": "${asset(3)}", "blob": "data:image/png;base64,AAAA", "x": 10, "y": 20, "zoom": 1.5, "ratio": 1 },
    "favorites": [{ "preset": "日落", "x": 50, "y": 50, "zoom": 1, "ratio": 1, "blob": "data:" }, { "bad": true }],
    "layout": { "stickyAvatar": true, "unknown": true },
    "appearance": { "diameter": 99, "radius": 10, "extra": 1 },
    "__proto__": { "polluted": true }
  }`)
  input.user.blob = new Blob(['x'])
  const clean = sanitizeGlobal(input)
  assert.equal(clean.status, true)
  assert.equal(JSON.stringify(clean).includes('data:'), false)
  assert.equal(JSON.stringify(clean).includes('blob'), false)
  assert.equal(Object.hasOwn(clean, 'interesting'), false)
  assert.equal(Object.hasOwn(clean, 'user'), false)
  assert.deepEqual(clean.assistant, { asset: asset(3), x: 10, y: 20, zoom: 1.5, ratio: 1 })
  assert.equal(clean.favorites.length, 1)
  assert.equal(clean.favorites[0].preset, '日落')
assert.deepEqual(clean.layout, { stickyAvatar: true, alignActionBar: false, symmetricGutter: false, workingAvatar: true, processAvatar: true })
  assert.deepEqual(clean.appearance, { radius: 10 })
  assert.equal({}.polluted, undefined)
  assert.deepEqual(sanitizeOverrides({ layout: { alignActionBar: false } }), { layout: { alignActionBar: false } })
  assert.deepEqual(sanitizeOverrides({ appearance: { diameter: 40 } }), { appearance: { diameter: 40 } })
  // Only the offline preview opts into keeping Blob media; its items still
  // drop unknown fields and crop metadata is normalised.
  const offline = sanitizeGlobal({ user: { blob: new Blob(['x']), x: 999, y: -5, zoom: 9, ratio: 2, mystery: true } }, true)
  assert.equal(offline.user.blob instanceof Blob, true)
  assert.equal(offline.user.x, 100)
  assert.equal(offline.user.y, 0)
  assert.equal(offline.user.zoom, 4)
  assert.equal(offline.user.mystery, undefined)
  assert.equal(sanitizeOverrides({ user: { blob: new Blob(['x']), x: 50, y: 50, zoom: 1, ratio: 1 } }, true).user.blob instanceof Blob, true)
  assert.equal(JSON.stringify(sanitizeGlobal({ user: { blob: new Blob(['x']), x: 50, y: 50, zoom: 1, ratio: 1 } })).includes('blob'), false)
})

test('external paths are accepted only as absolute paths', () => {
  const clean = sanitizeGlobal({
    user: { externalPath: 'C:\\Users\\demo\\face.webp', x: 50, y: 50, zoom: 1, ratio: 1 },
    assistant: { externalPath: 'relative/face.png', x: 50, y: 50, zoom: 1, ratio: 1 },
  })
  assert.equal(clean.user.externalPath, 'C:\\Users\\demo\\face.webp')
  assert.equal(clean.assistant, undefined)
  assert.deepEqual([...collectAssets({ user: item(1), list: [item(2)] })], [asset(1), asset(2)])
})

test('migration chooses the most common record as global and diffs other workspaces', () => {
  const base = { team: 'whale', status: true, liveBar: false, user: item(1), assistant: item(2),
    layout: { stickyAvatar: true, alignActionBar: false, symmetricGutter: false } }
  const records = [
    { id: 'w1', title: '虚环(2002829)', revision: 3, current: base },
    { id: 'w2', title: 'exp', revision: 2, current: { ...base } },
    { id: 'w3', title: 'req', revision: 5, current: { ...base, status: false, team: 'forest' } },
  ]
  let state = migrateState(emptyState(), records, { at: '2026-01-01T00:00:00.000Z', backup: 'backups/x.json' })
  assert.equal(state.migration.legacyImported, true)
  assert.equal(state.migration.templateId, 'w1')
  assert.equal(state.migration.legacyFound, 3)
  assert.equal(state.global.team, 'whale')
  assert.equal(state.global.user.asset, asset(1))
  assert.equal(Object.hasOwn(state.workspaces, 'w1'), false)
  assert.equal(Object.hasOwn(state.workspaces, 'w2'), false)
  assert.deepEqual(state.workspaces.w3, { status: false, team: 'forest' })
  const w3 = readScope(state, 'w3')
  assert.equal(w3.current.status, false)
  assert.equal(w3.current.user.asset, asset(1))
  assert.equal(w3.revision, 5)
  assert.equal(readScope(state, 'w2').revision, 2)
  // Migration is idempotent and never overwrites later edits.
  const again = migrateState({ ...state, global: { ...state.global, team: 'forest' } }, records)
  assert.equal(again.global.team, 'forest')
  // Empty legacy database still marks migration done.
  const empty = migrateState(emptyState(), [])
  assert.equal(empty.migration.legacyImported, true)
  assert.equal(empty.migration.legacyFound, 0)
})

test('coerceState survives empty or partial config and keeps plain JSON', () => {
  const state = coerceState({ global: { team: 'whale' }, revisions: { global: 4 }, previous: { global: { team: 'forest' }, workspaces: { a: null } } })
  assert.equal(state.revisions.global, 4)
  assert.equal(state.previous.global.team, 'forest')
  assert.equal(Object.hasOwn(state.previous.workspaces, 'a'), true)
assert.deepEqual(readScope(state).current.layout, { stickyAvatar: false, alignActionBar: false, symmetricGutter: false, workingAvatar: true, processAvatar: true })
  assert.equal(deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }), true)
  assert.equal(deepEqual({ a: 1 }, { a: 2 }), false)
})
