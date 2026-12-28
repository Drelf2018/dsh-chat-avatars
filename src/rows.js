import { t } from './locale.js'
import { directory, memberStyle } from './team.js'
import { face, memberFace } from './motion.js'
import { reports } from './identity.js'
import { sender } from './contract.js'

const session = '[data-conversation-session]'
const row = '[data-chat-node-key]'
const attributes = ['data-chat-node-key', 'data-chat-flow-kind', 'data-chat-group-part', 'data-chat-turn', 'data-turn-process-hidden', 'hidden']

// Only add/remove our own controls. Never wrap or move host content.
export function attach(root, nodes, interactive) {
  let pair = {}, styles = {}, members = directory(null, pair)
  let showWorking = true
  // Relays can arrive before the catalog, or outlive it in inherited history.
  // Retain IDs only for this mount, so scrolling away cannot renumber a tie.
  const senders = new Set()
  const backgrounds = new Map()
  function decorate({ button, id }) {
    if (!id || !button) return
    if (!backgrounds.has(id)) backgrounds.set(id, memberStyle(pair, styles, id))
    button.firstElementChild.style.background = backgrounds.get(id)
    members.decorate(button,id)
    button.title = members.label(id)
    button.setAttribute('aria-label', t('头像操作') + ' · ' + button.title)
  }
  const rows = new Map()
  // One portrait per mounted exchange segment. A steering/user message inside
  // the same DSH turn starts a new segment, so each answer gets its own avatar.
  const turns = new Map()
  const boundaryIds = new WeakMap()
  let nextBoundary = 0
  const boundarySelector = '[data-chat-flow-kind="user"], [data-chat-flow-kind="steering"], [data-av-role="user"]'
  // Exchange segment key: DSH turn plus the last user/steering row before this
  // node in document order. The key is stable while that boundary node lives.
  function segmentOf(element) {
    if (!element) return ''
    const turn = element.dataset.chatTurn
    if (turn == null) return ''
    let boundary = null
    for (const user of root.querySelectorAll(boundarySelector)) {
      if (user.dataset.chatTurn !== turn) continue
      if (user === element) { boundary = user; break }
      if (user.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) boundary = user
    }
    if (!boundary) return 't' + turn + ':0'
    let id = boundaryIds.get(boundary)
    if (id == null) {
      id = ++nextBoundary
      boundaryIds.set(boundary, id)
    }
    return 't' + turn + ':u' + id
  }
  // A live turn may spend minutes on tools before its first text block.
  // Keep the interactive portrait next to its own prompt until that reply
  // takes over. Do not assign a sender to context, reasoning or tool rows.
  const working = document.createElement('div')
  working.className = 'av-working'
  working.append(face('assistant'))
  let activeTurn, workPending = false
  function syncWork() {
    workPending = false
    if (!activeTurn || !showWorking) return working.remove()
    for (const [key, replies] of turns) {
      if (!key.startsWith('t' + activeTurn + ':')) continue
      for (const el of replies) {
        if (el.dataset.avRole === 'assistant') return working.remove()
      }
    }
    const selector = '[data-chat-turn="' + CSS.escape(activeTurn) + '"][data-av-role="user"]:not([hidden]):not([data-turn-process-hidden])'
    const prompt = Array.from(root.querySelectorAll(selector)).find(el => el.closest(session) === root)
    if (!prompt) working.remove()
    else if (working.parentNode !== prompt) prompt.append(working)
  }
  function scheduleWork(binding) {
    if (!activeTurn || binding.turn !== activeTurn || workPending) return
    workPending = true
    queueMicrotask(syncWork)
  }
  function group(element, turn) {
    const previous = element.dataset.avRole === 'assistant' || element.dataset.avRole === 'continuation'
    if (!turn && !previous) return
    const key = rows.get(element)?.segment
    if (!key) return
    const items = turns.get(key) || new Set()
    if (turn) items.add(element)
    else items.delete(element)
    if (items.size) turns.set(key, items)
    else turns.delete(key)
    let first
    for (const el of items) {
      if (el.hidden || el.hasAttribute('data-turn-process-hidden')) continue
      if (!first || el.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) first = el
    }
    for (const el of items) {
      const binding = rows.get(el)
      el.dataset.avRole = el === first ? 'assistant' : 'continuation'
      if (el !== first) {
        binding.button?.remove()
        binding.button = null
      } else if (binding.unsubscribe && !binding.button) {
        binding.button = face('assistant')
        el.prepend(binding.button)
      }
    }
  }
  // Reserve the gutter from the snapshot. Only mount interactive controls near
  // the viewport, so scrolling never changes line wrapping for stable messages.
  const pending = new Set()
  let frame
  function reserve() {
    frame = null
    let remaining = 240
    for (const binding of pending) {
      pending.delete(binding)
      binding.paint()
      if (!--remaining) break
    }
    if (pending.size) frame = requestAnimationFrame(reserve)
  }
  const nearby = new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      const binding = rows.get(target)
      if (!binding) continue
      binding.near = isIntersecting
      if (isIntersecting) {
        pending.delete(binding)
        binding.start()
        // A continuation row can be in view while its exchange segment's
        // first assistant row (which owns the only avatar button) is still far
        // above it. Start that representative too so sticky positioning can
        // keep the avatar beside the continuation rows.
        const representative = segmentRepresentative(binding.segment)
        if (representative && representative !== binding && !representative.unsubscribe) representative.start()
      } else if (binding.element?.dataset.avRole === 'assistant' && segmentNear(binding.segment, binding.element)) {
        // Keep the representative mounted while another row of the same
        // exchange segment is near the viewport; pausing here would remove a
        // sticky avatar from the middle of the reply.
      } else {
        pause(binding)
        if (binding.element?.dataset.avRole === 'continuation') {
          const representative = segmentRepresentative(binding.segment)
          if (representative && !segmentNear(binding.segment)) pause(representative)
        }
      }
    }
  }, { rootMargin: '1200px 0px', scrollMargin: '1200px 0px' })
  function pause(binding) {
    binding.near = false
    binding.button?.remove()
    binding.button = null
    try { binding.unsubscribe?.() } catch { /* Already released by host. */ }
    binding.unsubscribe = null
  }
  function segmentNear(segment, except) {
    if (!segment) return false
    for (const el of turns.get(segment) || []) {
      if (el === except) continue
      if (rows.get(el)?.near) return true
    }
    return false
  }
  function segmentRepresentative(segment) {
    if (!segment) return null
    for (const el of turns.get(segment) || []) {
      const binding = rows.get(el)
      if (binding && el.dataset.avRole === 'assistant') return binding
    }
    return null
  }
  function drop(element) {
    const binding = rows.get(element)
    if (!binding) return
    scheduleWork(binding)
    pending.delete(binding)
    nearby.unobserve(element)
    pause(binding)
    group(element, false)
    rows.delete(element)
    reports.delete(element)
    element.classList.remove('av-related')
    element.removeAttribute('data-av-role')
    element.removeAttribute('data-av-segment')
  }
  function bind(element) {
    if (element.closest(session) !== root) return
    drop(element)
    const { chatNodeKey: key, chatFlowKind: kind, chatGroupPart: part } = element.dataset
    if (!key || !kind || !root.contains(element)) return
    if (kind === 'assistant-step' && part === 'reasoning') return
    const source = nodes.source(key)
    const binding = { turn: element.dataset.chatTurn, segment: segmentOf(element), element, near: false }
    element.dataset.avSegment = binding.segment
    function paint() {
      let role, id
      try {
        const identity = sender(source.getSnapshot(), kind, part)
        role = identity?.role
        id = identity?.id
      } catch {
        // A host schema mismatch must never interrupt another subscriber.
        role = null
      }
      if (binding.id !== id) {
        element.classList.remove('av-related')
        if (id) reports.set(element,id)
        else reports.delete(element)
      }
      if (element.dataset.avRole !== role && (role === 'user' || role === 'assistant' || element.dataset.avRole)) {
        scheduleWork(binding)
      }
      if (role === 'assistant' && binding.turn) {
        if (element.dataset.avRole === 'continuation') return
        if (element.dataset.avRole === 'assistant' && binding.button?.parentNode === element) return
        if (element.dataset.avRole !== 'assistant') {
          binding.button?.remove()
          binding.button = null
          binding.id = null
        }
        return group(element, true)
      }
      group(element, false)
      if (element.dataset.avRole === role && binding.id === id && binding.button?.parentNode === element) return
      binding.button?.remove()
      binding.button = null
      binding.id = id
      if (!role) return element.removeAttribute('data-av-role')
      element.dataset.avRole = role
      if (!binding.unsubscribe) return
      if (role !== 'agent') {
        binding.button = face(role)
      } else if (id) {
        senders.add(id)
        if (members.register(id)) rows.forEach(decorate)
        const button = binding.button = memberFace(id)
        button.classList.add('av-member')
        button.disabled = !interactive
        decorate(binding)
      }
      if (binding.button) {
        // The avatar button must be the first in-flow child so the sticky
        // display effect can float it into the gutter without wrapping host
        // content. Its default absolute positioning is unaffected by order.
        if (role === 'user') element.prepend(binding.button)
        else element.append(binding.button)
      }
    }
    binding.start = () => {
      if (binding.unsubscribe) return
      pending.delete(binding)
      binding.unsubscribe = source.subscribe(paint)
      paint()
    }
    rows.set(element, binding)
    if (rows.size <= 32) binding.start()
    else {
      binding.paint = paint
      pending.add(binding)
      if (frame == null) frame = requestAnimationFrame(reserve)
      nearby.observe(element)
    }
  }
  function visit(tree, fn) {
    if (tree.nodeType !== 1) return
    if (tree.matches(row)) fn(tree)
    tree.querySelectorAll(row).forEach(fn)
  }
  function update(records) {
    const changed = new Set()
    for (const record of records) {
      if (record.type === 'attributes' && (rows.has(record.target) || record.target.matches(row))) changed.add(record.target)
      for (const tree of record.removedNodes) visit(tree, el => changed.add(el))
      for (const tree of record.addedNodes) visit(tree, el => changed.add(el))
    }
    for (const el of changed) {
      drop(el)
      if (root.contains(el) && el.matches(row)) bind(el)
    }
  }
  const observer = new MutationObserver(records => {
    try { update(records) } catch {
      dispose()
      console.warn('[Avatar Studio] Chat node contract changed')
    }
  })
  function dispose() {
    activeTurn = undefined
    working.remove()
    observer.disconnect()
    nearby.disconnect()
    cancelAnimationFrame(frame)
    rows.forEach((_, el) => drop(el))
  }
  try {
    root.querySelectorAll(row).forEach(bind)
    observer.observe(root, { subtree: true, childList: true, attributeFilter: attributes })
    return {
      dispose, senders, turns, segmentOf,
      work(turn) {
        activeTurn = Number.isSafeInteger(turn) ? String(turn) : undefined
        syncWork()
      },
      update(nextSpace, nextPair = pair, nextStyles = styles) {
        members = directory({ ...nextSpace, senders }, nextPair)
        if (styles !== nextStyles) backgrounds.clear()
        pair = nextPair
        styles = nextStyles
        const nextWorking = nextPair?.layout?.workingAvatar !== false
        if (showWorking !== nextWorking) {
          showWorking = nextWorking
          syncWork()
        }
        rows.forEach(decorate)
      },
    }
  } catch (error) {
    dispose()
    throw error
  }
}
