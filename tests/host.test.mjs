import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { access, mkdtemp, readFile, rm, writeFile, mkdir, symlink, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Config, apply, stateOf } from '../index.js'
import { collectAssets, emptyState } from '../shared/model.js'
import { ASSET_PATH, detectImage, externalId } from '../lib/assets.js'

const webp = n => Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.from(`fake-${n}`)])

function createHarness() {
  const row = {
    options: {
      id: 'avatar-studio', name: 'dsh-chat-avatars',
      config: {
        version: 1,
        global: { layout: { stickyAvatar: false, alignActionBar: false, symmetricGutter: false } },
        workspaces: {},
        revisions: { global: 0, workspaces: {} },
        previous: { workspaces: {} },
        migration: { legacyImported: false },
      },
    },
    fiber: {},
  }
  const config = {}
  for (const key of ['version', 'global', 'workspaces', 'revisions', 'previous', 'migration']) {
    config[key] = { get: () => row.options.config[key] }
  }
  let tail = Promise.resolve()
  const editor = {
    edit(entry, change) {
      const run = tail.then(() => {
        const before = structuredClone(entry.options.config)
        const next = change(structuredClone(before))
        Config(next) // validate the same way the real config editor's plugin config does
        entry.options.config = structuredClone(next)
      })
      tail = run.catch(() => {})
      return run
    },
  }
  const routes = []
  const ctx = {
    fiber: { entry: row },
    webServer: { register(route) { routes.push(route); return () => {} } },
    effect(fn) { fn(); return () => {} },
    get(name) { return name === 'configEditor' ? editor : undefined },
    logger: { warn() {} },
  }
  apply(ctx, config)
  return { row, routes, ctx, config }
}

async function listen(routes) {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    const route = routes.find(route => route.kind === 'exact'
      ? route.path === url.pathname
      : url.pathname === route.path || url.pathname.startsWith(route.path + '/'))
    if (!route) { res.statusCode = 404; res.end('no route'); return }
    Promise.resolve(route.handler(req, res, { principal: { kind: 'owner' } })).catch(error => {
      res.statusCode = 500
      res.end(String(error))
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return { base: `http://127.0.0.1:${port}`, server, close: () => new Promise(resolve => server.close(resolve)) }
}

async function json(response) {
  const body = await response.json()
  return { status: response.status, body }
}

async function setup(t) {
  const home = await mkdtemp(join(tmpdir(), 'avatar-studio-host-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const harness = createHarness()
  const server = await listen(harness.routes)
  t.after(async () => {
    await server.close()
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true })
  })
  return { ...harness, ...server, home, root: join(home, 'avatar-studio') }
}

test('host schema declares every config field volatile', () => {
  const config = Config({})
  for (const key of ['version', 'global', 'workspaces', 'revisions', 'previous', 'migration']) {
    assert.equal(typeof config[key].get, 'function', key)
  }
  assert.deepEqual(config.migration.get(), { legacyImported: false })
  assert.equal(config.global.get().layout.stickyAvatar, false)
})

test('state route starts empty and save persists paths, not bytes, through configEditor', async t => {
  const env = await setup(t)
  let response = await fetch(env.base + '/avatar-studio/api/state?scope=__global__')
  let { status, body } = await json(response)
  assert.equal(status, 200)
  assert.equal(body.host, 'avatar-studio')
  assert.equal(body.migrated, false)
  assert.equal(body.revision, 0)
assert.deepEqual(body.current.layout, { stickyAvatar: false, alignActionBar: false, symmetricGutter: false, workingAvatar: true, processAvatar: true })

  response = await fetch(env.base + '/avatar-studio/api/asset?kind=user', {
    method: 'POST', headers: { 'content-type': 'image/webp' }, body: webp(1),
  })
  const upload = await json(response)
  assert.equal(upload.status, 200)
  assert.equal(upload.body.mime, 'image/webp')
  assert.match(upload.body.asset, /^assets\/user\/[a-f0-9]{64}\.webp$/)
  assert.deepEqual(await readFile(join(env.root, upload.body.asset)), webp(1))
  const same = await json(await fetch(env.base + '/avatar-studio/api/asset?kind=user', {
    method: 'POST', headers: { 'content-type': 'image/webp' }, body: webp(1),
  }))
  assert.equal(same.body.asset, upload.body.asset)

  const current = {
    team: 'whale', status: true, liveBar: false,
    user: { asset: upload.body.asset, x: 12, y: 34, zoom: 1.5, ratio: 1 },
    layout: { stickyAvatar: true, alignActionBar: false, symmetricGutter: true },
    appearance: { diameter: 36, radius: 20 },
  }
  response = await fetch(env.base + '/avatar-studio/api/save', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ scope: '__global__', revision: 0, current }),
  })
  const saved = await json(response)
  assert.equal(saved.status, 200)
  assert.equal(saved.body.revision, 1)
  assert.equal(saved.body.current.user.asset, upload.body.asset)
  assert.equal(saved.body.current.layout.symmetricGutter, true)
  // The raw official Config contains only paths and small metadata.
  const raw = env.row.options.config
  assert.equal(raw.global.user.asset, upload.body.asset)
  assert.equal(JSON.stringify(raw).includes('base64'), false)
  assert.equal(JSON.stringify(raw).includes('data:image'), false)
  assert.equal(raw.revisions.global, 1)
  assert.equal(typeof raw.global.user.blob, 'undefined')
  // A full read now sees the saved value; this is the path the chat uses.
  const after = await json(await fetch(env.base + '/avatar-studio/api/state?scope=__global__'))
  assert.equal(after.body.current.team, 'whale')
  assert.equal(after.body.current.layout.stickyAvatar, true)
  // Asset route: GET and HEAD with an immutable image response.
  response = await fetch(env.base + '/avatar-studio/asset/' + upload.body.asset)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'image/webp')
  assert.match(response.headers.get('cache-control'), /immutable/)
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), webp(1))
  response = await fetch(env.base + '/avatar-studio/asset/' + upload.body.asset, { method: 'HEAD' })
  assert.equal(response.status, 200)
  assert.equal((await response.arrayBuffer()).byteLength, 0)
})

test('workspace overrides inherit, explicit false survives, revisions conflict and undo works', async t => {
  const env = await setup(t)
  const save = (payload) => fetch(env.base + '/avatar-studio/api/save', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
  })
  let result = await json(await save({ scope: '__global__', revision: 0, current: {
    team: 'whale', status: true, layout: { stickyAvatar: true, alignActionBar: true, symmetricGutter: true },
  } }))
  assert.equal(result.status, 200)
  assert.equal(result.body.revision, 1)
  result = await json(await save({ scope: 'ws-a', revision: 0, overrides: {
    status: false, layout: { stickyAvatar: false, alignActionBar: true },
  } }))
  assert.equal(result.status, 200)
  assert.equal(result.body.isGlobal, false)
  assert.equal(result.body.current.status, false)
assert.deepEqual(result.body.current.layout, { stickyAvatar: false, alignActionBar: true, symmetricGutter: true, workingAvatar: true, processAvatar: true })
  assert.deepEqual(result.body.overrides, { status: false, layout: { stickyAvatar: false, alignActionBar: true } })
  assert.equal(result.body.revision, 1)
  // Other workspaces inherit the global values untouched.
  let other = await json(await fetch(env.base + '/avatar-studio/api/state?scope=ws-b'))
  assert.equal(other.body.current.status, true)
  assert.equal(other.body.current.layout.stickyAvatar, true)
  assert.deepEqual(other.body.overrides, {})
  // Stale revision is rejected without changing anything.
  const conflict = await json(await save({ scope: 'ws-a', revision: 0, overrides: { status: true } }))
  assert.equal(conflict.status, 409)
  assert.equal(conflict.body.error.code, 'conflict')
  assert.equal((await json(await fetch(env.base + '/avatar-studio/api/state?scope=ws-a'))).body.current.status, false)
  // Changing global does not wipe explicit workspace overrides.
  result = await json(await save({ scope: '__global__', revision: 1, current: {
    team: 'forest', status: false, layout: { stickyAvatar: false, alignActionBar: false, symmetricGutter: true },
  } }))
  assert.equal(result.status, 200)
  const a = await json(await fetch(env.base + '/avatar-studio/api/state?scope=ws-a'))
  // ws-a never overrode team, so it follows the new global value.
  assert.equal(a.body.current.team, 'forest')
  assert.equal(a.body.revision, 1)
  assert.equal(a.body.current.status, false)
  assert.equal(a.body.current.layout.stickyAvatar, false)
  assert.equal(a.body.current.layout.alignActionBar, true)
  const b = await json(await fetch(env.base + '/avatar-studio/api/state?scope=ws-b'))
  assert.equal(b.body.current.layout.alignActionBar, false)
  assert.equal(b.body.current.status, false)
  // Undo workspace restores its previous overrides and increments only its revision.
  result = await json(await save({ scope: 'ws-a', revision: 1, undo: true }))
  assert.equal(result.status, 200)
  // Undo removed ws-a's only override, so it now inherits the *current* global.
assert.deepEqual(result.body.current.layout, { stickyAvatar: false, alignActionBar: false, symmetricGutter: true, workingAvatar: true, processAvatar: true })
  assert.equal(result.body.current.status, false)
  assert.deepEqual(result.body.overrides, {})
  assert.equal(result.body.revision, 2)
  assert.equal(result.body.canUndo, false)
  const nothing = await json(await save({ scope: 'ws-a', revision: 2, undo: true }))
  assert.equal(nothing.status, 409)
  assert.equal(nothing.body.error.code, 'nothing-to-undo')
  // Global revision is untouched by workspace operations.
  assert.equal((await json(await fetch(env.base + '/avatar-studio/api/state?scope=__global__'))).body.revision, 2)
})

test('asset uploads reject traversal, non-images, wrong types and oversized bodies; symlinks cannot escape', async t => {
  const env = await setup(t)
  let response = await fetch(env.base + '/avatar-studio/api/asset?kind=user', {
    method: 'POST', headers: { 'content-type': 'image/webp' }, body: Buffer.from('not an image'),
  })
  assert.equal(response.status, 415)
  response = await fetch(env.base + '/avatar-studio/api/asset?kind=user', {
    method: 'POST', headers: { 'content-type': 'text/html' }, body: '<script>',
  })
  assert.equal(response.status, 415)
  response = await fetch(env.base + '/avatar-studio/api/asset?kind=../../evil', {
    method: 'POST', headers: { 'content-type': 'image/webp' }, body: webp(9),
  })
  const uploaded = await json(response)
  assert.equal(uploaded.status, 200)
  assert.match(uploaded.body.asset, /^assets\/library\//)
  for (const bad of ['assets/user/../../../etc/passwd', 'assets/user/%2e%2e%2fsecret.webp', 'assets/user/abc.webp', 'assets/user/' + 'A'.repeat(64) + '.webp']) {
    response = await fetch(env.base + '/avatar-studio/asset/' + bad)
    assert.ok([400, 404].includes(response.status), bad)
  }
  response = await fetch(env.base + '/avatar-studio/api/asset?kind=user', {
    method: 'POST', headers: { 'content-type': 'image/webp' }, body: Buffer.alloc(21 * 1024 * 1024),
  })
  assert.equal(response.status, 413)
  // A symlink placed inside the managed directory must not be served.
  const target = join(env.home, 'outside.webp')
  await writeFile(target, webp(77))
  const dir = join(env.root, 'assets', 'user')
  await mkdir(dir, { recursive: true })
  const link = join(dir, 'f'.repeat(64) + '.webp')
  let linked = true
  try { await symlink(target, link) } catch { linked = false }
  if (linked) {
    response = await fetch(env.base + '/avatar-studio/asset/' + 'assets/user/' + 'f'.repeat(64) + '.webp')
    assert.equal(response.status, 400)
  }
  assert.equal(ASSET_PATH.test('assets/user/' + 'a'.repeat(64) + '.webp'), true)
  assert.equal(detectImage(webp(1))?.ext, 'webp')
  assert.equal(detectImage(Buffer.from('plain')), null)
})

test('migration repairs nothing twice, writes a backup and uses the most common record as global', async t => {
  const env = await setup(t)
  const upload = async n => (await json(await fetch(env.base + '/avatar-studio/api/asset?kind=user', {
    method: 'POST', headers: { 'content-type': 'image/webp' }, body: webp(n),
  }))).body.asset
  const user = await upload(1)
  const base = { team: 'whale', status: true, liveBar: false, user: { asset: user, x: 50, y: 50, zoom: 1, ratio: 1 } }
  const records = [
    { id: 'w1', revision: 3, current: base },
    { id: 'w2', revision: 2, current: { ...base } },
    { id: 'w3', revision: 5, current: { ...base, status: false, team: 'forest' } },
  ]
  let result = await json(await fetch(env.base + '/avatar-studio/api/migrate', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ records }),
  }))
  assert.equal(result.status, 200)
  assert.equal(result.body.migrated, true)
  assert.equal(result.body.current.team, 'whale')
  assert.equal(result.body.current.user.asset, user)
  const raw = env.row.options.config
  assert.equal(raw.migration.legacyImported, true)
  assert.equal(raw.migration.legacyFound, 3)
  assert.equal(raw.migration.templateId, 'w1')
  assert.equal(raw.workspaces.w1, undefined)
  assert.equal(raw.workspaces.w2, undefined)
  assert.deepEqual(raw.workspaces.w3, { status: false, team: 'forest' })
  assert.match(raw.migration.backup, /^backups\/legacy-indexeddb-.*\.json$/)
  const backup = JSON.parse(await readFile(join(env.root, raw.migration.backup), 'utf8'))
  assert.equal(backup.workspaces.length, 3)
  assert.equal(backup.workspaces[2].id, 'w3')
  const w3 = await json(await fetch(env.base + '/avatar-studio/api/state?scope=w3'))
  assert.equal(w3.body.current.status, false)
  assert.equal(w3.body.current.liveBar, false)
  assert.equal(w3.body.revision, 5)
  // A second migration request with different data is a no-op.
  result = await json(await fetch(env.base + '/avatar-studio/api/migrate', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ records: [{ id: 'evil', revision: 1, current: { team: 'radio' } }] }),
  }))
  assert.equal(result.status, 200)
  assert.equal(env.row.options.config.global.team, 'whale')
  assert.equal(env.row.options.config.workspaces.evil, undefined)
})

test('unreferenced managed files are cleaned only after undo snapshots stop referencing them', async t => {
  const env = await setup(t)
  const upload = async n => (await json(await fetch(env.base + '/avatar-studio/api/asset?kind=user', {
    method: 'POST', headers: { 'content-type': 'image/webp' }, body: webp(n),
  }))).body.asset
  const saveGlobal = async (revision, asset) => {
    const response = await fetch(env.base + '/avatar-studio/api/save', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scope: '__global__', revision, current: {
        user: { asset, x: 50, y: 50, zoom: 1, ratio: 1 },
        layout: { stickyAvatar: false, alignActionBar: false, symmetricGutter: false },
      } }),
    })
    assert.equal(response.status, 200)
    return (await response.json()).body
  }
  const first = await upload(1)
  const second = await upload(2)
  const third = await upload(3)
  await saveGlobal(0, first)
  await saveGlobal(1, second)
  // `first` is still held by the previous snapshot so undo can restore it.
  await access(join(env.root, first))
  // Pretend the first upload is old enough for the concurrent-process grace period.
  const old = new Date(Date.now() - 120_000)
  await utimes(join(env.root, first), old, old)
  await saveGlobal(2, third)
  // The snapshot now holds `second`; first is no longer referenced anywhere.
  await assert.rejects(access(join(env.root, first)))
  await access(join(env.root, second))
  await access(join(env.root, third))
  const keep = collectAssets(env.row.options.config)
  assert.equal(keep.has(first), false)
  assert.equal(keep.has(second), true)
  assert.equal(keep.has(third), true)
})

test('external path references are served only when recorded in Config and report missing files', async t => {
  const env = await setup(t)
  const file = join(env.home, 'external.webp')
  await writeFile(file, webp(44))
  const response = await fetch(env.base + '/avatar-studio/api/save', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ scope: '__global__', revision: 0, current: {
      user: { externalPath: file, x: 50, y: 50, zoom: 1, ratio: 1 },
      layout: { stickyAvatar: false, alignActionBar: false, symmetricGutter: false },
    } }),
  })
  assert.equal(response.status, 200)
  let state = (await json(await fetch(env.base + '/avatar-studio/api/state?scope=__global__'))).body
  const href = state.externals[file]
  assert.equal(href, '/avatar-studio/external/' + externalId(file))
  assert.deepEqual(state.missing, [])
  let asset = await fetch(env.base + href)
  assert.equal(asset.status, 200)
  assert.deepEqual(Buffer.from(await asset.arrayBuffer()), webp(44))
  // An unrecorded path's id is not served.
  const unrecorded = await fetch(env.base + '/avatar-studio/external/' + externalId('C:\\Windows\\win.ini'))
  assert.equal(unrecorded.status, 404)
  await rm(file)
  state = (await json(await fetch(env.base + '/avatar-studio/api/state?scope=__global__'))).body
  assert.equal(state.externals[file], null)
  assert.ok(state.missing.includes(file))
  asset = await fetch(env.base + href)
  assert.equal(asset.status, 404)
})

test('cross-site markers and non-owner peers are rejected', async t => {
  const env = await setup(t)
  // Directly invoke a registered handler with a cross-site fetch marker.
  const route = env.routes.find(route => route.path === '/avatar-studio/api/state')
  let status
  const res = {
    headersSent: false, destroyed: false, headers: {},
    setHeader(key, value) { this.headers[key.toLowerCase()] = value },
    end() { this.ended = true },
  }
  const req = { method: 'GET', url: '/avatar-studio/api/state?scope=__global__', headers: { 'sec-fetch-site': 'cross-site', host: '127.0.0.1:1' } }
  await route.handler(req, res, { principal: { kind: 'owner' } })
  status = res.statusCode
  assert.equal(status, 403)
  const res2 = {
    headersSent: false, destroyed: false, headers: {},
    setHeader(key, value) { this.headers[key.toLowerCase()] = value },
    end() { this.ended = true },
  }
  await route.handler({ method: 'GET', url: '/avatar-studio/api/state?scope=__global__', headers: { host: '127.0.0.1:1' } }, res2, { principal: { kind: 'guest' } })
  assert.equal(res2.statusCode, 403)
})

test('stateOf reads volatile getters and ignores absent fields safely', () => {
  const state = emptyState()
  const wrapped = {}
  for (const [key, value] of Object.entries(state)) wrapped[key] = { get: () => value }
  const read = stateOf(wrapped)
assert.deepEqual(read.global.layout, { stickyAvatar: false, alignActionBar: false, symmetricGutter: false, workingAvatar: true, processAvatar: true })
  assert.equal(read.migration.legacyImported, false)
  assert.equal(stateOf(undefined).revisions.global, 0)
})
