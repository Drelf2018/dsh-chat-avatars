// Display effects for chat messages. Kept separate from row binding: rows own
// which avatar belongs to which message, this module only measures and marks.
//
// - data-av-symmetric: CSS reserves the same gutter on both sides
// - data-av-align-actions markers: CSS moves the assistant action row to the
//   current message column edge (the user row already contains its action row)
// - data-av-sticky: the SAME avatar button moves inside its own message bounds.
//   User messages, and AI replies that are a single row with no visible
//   process group or turn-tail, use native `position: sticky` on the button
//   inside that row. An AI reply spanning multiple rows or carrying process
//   groups / a visible turn-tail moves its button into an exchange-segment
//   rail (inside our own absolute layer in DSH's already-relative column). The
//   rail spans that segment's visible rows, groups and turn-tail, and the
//   button sticks natively inside it: no keyframes and no per-frame script.
import { normalizeLayout } from '../shared/model.js'
import { t } from './locale.js'

const BOTTOM_GAP = 2

function visible(el) {
  if (!el || !el.isConnected) return false
  if (el.hidden || el.hasAttribute('hidden') || el.hasAttribute('data-turn-process-hidden')) return false
  if (el.dataset.chatGroupPart === 'reasoning') return false
  // A row under a folded process group has no client rects even though it is
  // connected and carries no own hidden attribute. Never let its zero rect
  // become part of a turn's sticky bounds.
  if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) return false
  return true
}

function assistantFace() {
  const button = document.createElement('button')
  button.className = 'av-face'
  button.type = 'button'
  button.dataset.who = 'assistant'
  button.setAttribute('aria-label', t('AI 头像操作'))
  const image = document.createElement('span')
  image.className = 'av-image'
  image.setAttribute('aria-hidden', 'true')
  button.append(image)
  return button
}

export function layoutEngine(root, tracks) {
  let flags = normalizeLayout(undefined)
  let frame = 0
  let resizeObserver
  let resized = new WeakSet()
  let mutationObserver
  let listeningResize = false
  let listeningMutations = false
  let layer = null
  const rails = new Map()
  // Process-only turns (visible work steps, no visible assistant text) get a
  // portrait on their first visible group root. This map owns those buttons;
  // normal chat rows continue to be owned by rows.js.
  const processFaces = new Map()

  const ROW_BUTTONS = '[data-av-role="user"] > button.av-face[data-who="user"], [data-av-role="assistant"] > button.av-face[data-who="assistant"]'

  const schedule = () => {
    if (!flags.stickyAvatar || frame) return
    if (typeof requestAnimationFrame !== 'function') return
    frame = requestAnimationFrame(measure)
  }

  function syncActions() {
    const turns = new Set()
    if (flags.alignActionBar) {
      for (const el of root.querySelectorAll('[data-av-role="assistant"]')) {
        if (visible(el) && el.dataset.chatTurn != null) turns.add(el.dataset.chatTurn)
      }
    }
    for (const tail of root.querySelectorAll('[data-chat-flow-kind="turn-tail"]')) {
      if (turns.has(tail.dataset.chatTurn)) tail.setAttribute('data-av-align-actions', '')
      else tail.removeAttribute('data-av-align-actions')
    }
    for (const group of root.querySelectorAll('[data-chat-group-key]')) {
      if (turns.has(group.dataset.chatTurn)) group.setAttribute('data-av-align-group', '')
      else group.removeAttribute('data-av-align-group')
    }
  }

  function rowForSegment(segment) {
    if (!segment) return null
    const set = tracks.turns?.get(segment)
    if (!set) return null
    let fallback = null
    for (const el of set) {
      if (el.dataset.avRole !== 'assistant') continue
      if (!fallback && el.isConnected) fallback = el
      if (visible(el)) return el
    }
    return fallback
  }

  function linesForSegment(segment, host) {
    const set = tracks.turns?.get(segment)
    const lines = []
    if (set) for (const el of set) if (visible(el)) lines.push(el)
    if (host && !lines.includes(host) && visible(host)) lines.push(host)
    return lines
  }

  function landingHost(segment) {
    return rowForSegment(segment) || processFaces.get(segment)?.host || null
  }

  function hasVisibleReply(segment) {
    const set = tracks.turns?.get(segment)
    if (!set) return false
    for (const el of set) {
      if ((el.dataset.avRole === 'assistant' || el.dataset.avRole === 'continuation') && visible(el)) return true
    }
    return false
  }

  function groupSegment(group) {
    return tracks.segmentOf?.(group) || 't' + String(group.dataset.chatTurn) + ':0'
  }

  function dropProcessFace(segment) {
    const key = String(segment)
    const entry = processFaces.get(key)
    if (!entry) return
    entry.button?.remove()
    if (entry.host?.isConnected && entry.host.dataset.avRole === 'assistant') {
      entry.host.removeAttribute('data-av-role')
      entry.host.removeAttribute('data-av-segment')
    }
    processFaces.delete(key)
  }

  function clearProcessFaces() {
    for (const segment of [...processFaces.keys()]) dropProcessFace(segment)
  }

  function syncProcess() {
    if (!flags.processAvatar) {
      clearProcessFaces()
      return
    }
    const groupsBySegment = new Map()
    for (const group of root.querySelectorAll('[data-chat-group-key]')) {
      if (!visible(group) || group.dataset.chatTurn == null) continue
      const segment = groupSegment(group)
      const list = groupsBySegment.get(segment)
      if (list) list.push(group)
      else groupsBySegment.set(segment, [group])
    }
    const workingTurn = root.querySelector('.av-working')?.closest('[data-chat-turn]')?.dataset.chatTurn
    for (const [segment, entry] of [...processFaces]) {
      const first = groupsBySegment.get(segment)?.[0]
      if (!first || first !== entry.host || !entry.button.isConnected || hasVisibleReply(segment) || first.dataset.chatTurn === workingTurn) {
        dropProcessFace(segment)
        continue
      }
      const parent = entry.button?.parentElement
      // A re-render or overlapping client update can leave a second copy in
      // the same rail/host. Keep the button this engine owns and remove extras.
      if (parent && (parent === entry.host || parent.classList.contains('av-rail'))) {
        for (const other of parent.querySelectorAll(':scope > button.av-face[data-who="assistant"]')) {
          if (other !== entry.button) other.remove()
        }
      }
    }
    let created = false
    for (const [segment, groups] of groupsBySegment) {
      const host = groups[0]
      if (host.dataset.chatTurn === workingTurn || hasVisibleReply(segment) || processFaces.has(segment)) continue
      const existing = [...host.querySelectorAll(':scope > button.av-face[data-who="assistant"]')]
      for (const rail of root.querySelectorAll('.av-rail')) {
        if (rail.dataset.avSegment !== segment) continue
        existing.push(...rail.querySelectorAll(':scope > button.av-face[data-who="assistant"]'))
      }
      host.dataset.avSegment = segment
      if (existing.length) {
        for (const extra of existing.slice(1)) extra.remove()
        host.dataset.avRole = 'assistant'
        processFaces.set(segment, { host, button: existing[0] })
        created = true
        continue
      }
      const button = assistantFace()
      host.dataset.avRole = 'assistant'
      host.prepend(button)
      processFaces.set(segment, { host, button })
      created = true
    }
    if (created && flags.stickyAvatar) schedule()
  }

  function clearVars(button) {
    button.removeAttribute('data-av-native-stick')
  }

  function observeGeometry() {
    if (!resizeObserver) return
    const column = root.querySelector('[data-chat-flow]')
    for (const el of [root, column]) {
      if (!el || resized.has(el)) continue
      resized.add(el)
      resizeObserver.observe(el)
    }
  }

  function restoreRailButtons() {
    for (const entry of rails.values()) {
      const button = entry.el.querySelector(':scope > button.av-face')
      if (!button) continue
      const host = landingHost(entry.segment)
      if (host) host.prepend(button)
      clearVars(button)
    }
  }

  function ensureLayer(column) {
    if (layer && layer.isConnected && layer.parentElement === column) return layer
    restoreRailButtons()
    rails.clear()
    layer?.remove()
    layer = document.createElement('div')
    layer.className = 'av-rails'
    column.appendChild(layer)
    return layer
  }

  function cleanupRails(used) {
    for (const [segment, entry] of rails) {
      if (used.has(segment)) continue
      const button = entry.el.querySelector(':scope > button.av-face')
      if (button) {
        const host = landingHost(segment)
        if (host) {
          host.prepend(button)
          clearVars(button)
        }
      }
      entry.el.remove()
      rails.delete(segment)
    }
    if (layer && rails.size === 0) {
      layer.remove()
      layer = null
    }
  }

  function measure() {
    frame = 0
    if (!flags.stickyAvatar) return
    observeGeometry()
    syncProcess()
    const column = root.querySelector('[data-chat-flow]')
    const colRect = column?.getBoundingClientRect()
    const rowButtons = [...root.querySelectorAll(ROW_BUTTONS)]
    const railButtons = layer
      ? [...layer.querySelectorAll(':scope > .av-rail > button.av-face[data-who="assistant"]')]
      : []
    const buttons = [...new Set([...rowButtons, ...railButtons])]
    if (!buttons.length) {
      cleanupRails(new Set())
      return
    }
    // Read phase: collect every rectangle first, then write only our own DOM
    // and inline styles.
    const pending = []
    const usedSegments = new Set()
    // Expanded process-group hints ("已完成分析", "已读取文件", ...) can lead
    // an exchange segment before its first assistant flowItem. Include their
    // visible roots in the same segment's rail bounds so the avatar starts
    // beside them too.
    const groupsBySegment = new Map()
    for (const group of root.querySelectorAll('[data-chat-group-key]')) {
      if (!visible(group) || group.dataset.chatTurn == null) continue
      const segment = groupSegment(group)
      const list = groupsBySegment.get(segment)
      if (list) list.push(group)
      else groupsBySegment.set(segment, [group])
    }
    // The turn tail holds the assistant actions, usage and feature panels such
    // as edited files. It belongs to the last exchange segment, so the avatar
    // stays beside that area instead of leaving at the end of the text row.
    const tailsBySegment = new Map()
    for (const tail of root.querySelectorAll('[data-chat-flow-kind="turn-tail"]')) {
      if (!visible(tail)) continue
      const segment = groupSegment(tail)
      const list = tailsBySegment.get(segment)
      if (list) list.push(tail)
      else tailsBySegment.set(segment, [tail])
    }
    for (const button of buttons) {
      const rail = button.parentElement?.classList?.contains('av-rail') ? button.parentElement : null
      const segment = rail ? rail.dataset.avSegment : (() => {
        const el = button.parentElement?.closest('[data-av-role]')
        return el?.dataset.avRole === 'assistant' ? groupSegment(el) : ''
      })()
      let host = rail
        ? (processFaces.get(segment)?.host || null)
        : button.parentElement?.closest('[data-av-role]')
      const role = rail ? 'assistant' : host?.dataset.avRole
      if (role !== 'user' && role !== 'assistant') continue
      const turn = rail ? rail.dataset.chatTurn : host.dataset.chatTurn
      if (role === 'assistant') {
        const lines = linesForSegment(segment, host)
        if (!lines.length) {
          // Keep the rail and its button while the turn is temporarily without
          // visible rows (for example during a fold batch).
          if (rail) usedSegments.add(segment)
          continue
        }
        const groups = groupsBySegment.get(segment) || []
        const tails = tailsBySegment.get(segment) || []
        if (lines.length > 1 || groups.length || tails.length) {
          if (!column || !colRect) continue
          let top = Infinity
          let bottom = -Infinity
          for (const el of [...lines, ...groups, ...tails]) {
            const r = el.getBoundingClientRect()
            if (r.top < top) top = r.top
            if (r.bottom > bottom) bottom = r.bottom
          }
          if (!(bottom - top > 0.01)) continue
          pending.push({ mode: 'rail', button, turn, segment, top: top - colRect.top, height: bottom - top })
          usedSegments.add(segment)
          continue
        }
        // A single visible row gets the normal in-row native sticky treatment.
        if (!host) host = rowForSegment(segment)
        if (!host) {
          if (rail) usedSegments.add(segment)
          continue
        }
      }
      if (!host) continue
      const hr = host.getBoundingClientRect()
      const height = button.getBoundingClientRect().height || 28
      const distance = hr.bottom - (hr.top + 1) - height - BOTTOM_GAP
      pending.push({ mode: 'row', button, host, native: distance > 0.01 })
    }
    // Write phase.
    if (pending.some(p => p.mode === 'rail') && column) ensureLayer(column)
    for (const p of pending) {
      if (p.mode === 'rail') {
        let entry = rails.get(p.segment)
        if (!entry) {
          const el = document.createElement('div')
          el.className = 'av-rail'
          el.dataset.chatTurn = String(p.turn)
          el.dataset.avSegment = p.segment
          layer.appendChild(el)
          entry = { el, turn: p.turn, segment: p.segment }
          rails.set(p.segment, entry)
        }
        if (p.button.parentElement !== entry.el) entry.el.append(p.button)
        entry.el.style.top = p.top.toFixed(2) + 'px'
        entry.el.style.height = p.height.toFixed(2) + 'px'
        clearVars(p.button)
      } else {
        if (p.button.parentElement !== p.host) p.host.prepend(p.button)
        if (p.native) {
          if (!p.button.hasAttribute('data-av-native-stick')) p.button.setAttribute('data-av-native-stick', '')
        } else {
          clearVars(p.button)
        }
      }
    }
    cleanupRails(usedSegments)
  }

  const clearSticky = () => {
    if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
    frame = 0
    restoreRailButtons()
    rails.clear()
    layer?.remove()
    layer = null
    for (const button of root.querySelectorAll('.av-face')) clearVars(button)
  }

  const onResize = () => schedule()
  const onMutation = () => {
    syncProcess()
    syncActions()
    schedule()
  }

  function syncWatchers() {
    const wantLayout = flags.stickyAvatar
    if (wantLayout && !listeningResize) {
      listeningResize = true
      window.addEventListener('resize', onResize, { passive: true })
      if (typeof ResizeObserver === 'function') {
        resizeObserver = new ResizeObserver(() => schedule())
        resized = new WeakSet()
        observeGeometry()
      }
    } else if (!wantLayout && listeningResize) {
      listeningResize = false
      window.removeEventListener('resize', onResize)
      resizeObserver?.disconnect()
      resizeObserver = undefined
      resized = new WeakSet()
    }
    const wantMutations = flags.stickyAvatar || flags.alignActionBar || flags.processAvatar
    if (wantMutations && !listeningMutations) {
      listeningMutations = true
      if (typeof MutationObserver === 'function') {
        mutationObserver = new MutationObserver(onMutation)
        mutationObserver.observe(root, {
          childList: true, subtree: true, attributes: true,
          attributeFilter: ['hidden', 'data-turn-process-hidden', 'data-chat-group-part',
            'data-av-role', 'data-chat-turn', 'data-chat-flow-kind', 'data-chat-flow-key'],
        })
      }
    } else if (!wantMutations && listeningMutations) {
      listeningMutations = false
      mutationObserver?.disconnect()
      mutationObserver = undefined
    }
  }

  function configure(next) {
    const previous = flags
    flags = normalizeLayout(next)
    root.toggleAttribute('data-av-sticky', flags.stickyAvatar)
    root.toggleAttribute('data-av-align', flags.alignActionBar)
    root.toggleAttribute('data-av-symmetric', flags.symmetricGutter)
    root.toggleAttribute('data-av-process', flags.processAvatar)
    syncWatchers()
    syncProcess()
    syncActions()
    if (flags.stickyAvatar) schedule()
    else if (previous.stickyAvatar || frame) clearSticky()
  }

  function dispose() {
    flags = normalizeLayout(undefined)
    syncWatchers()
    clearProcessFaces()
    clearSticky()
    syncActions()
    root.removeAttribute('data-av-sticky')
    root.removeAttribute('data-av-align')
    root.removeAttribute('data-av-symmetric')
    root.removeAttribute('data-av-process')
    for (const el of root.querySelectorAll('[data-av-align-actions]')) el.removeAttribute('data-av-align-actions')
    for (const el of root.querySelectorAll('[data-av-align-group]')) el.removeAttribute('data-av-align-group')
  }

  return { configure, dispose }
}
