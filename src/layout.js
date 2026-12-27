// Display effects for chat messages. Kept separate from row binding: rows own
// which avatar belongs to which message, this module only measures and marks.
//
// - data-av-symmetric: CSS reserves the same gutter on both sides
// - data-av-align-actions markers: CSS moves the assistant action row to the
//   current message column edge (the user row already contains its action row)
// - data-av-sticky: the SAME avatar button moves inside its own message bounds.
//   A one-row message uses pure CSS `position: sticky` on the avatar button
//   (in-flow, pulled into the gutter with a negative float margin): the browser
//   pins it on the compositor with no script or animation, so it cannot lag
//   behind fast scrolling. A multi-row assistant turn keeps its first-row
//   button and moves it with a ScrollTimeline animation spanning the whole
//   scroll range, because CSS sticky is bounded by a single row. Older engines
//   without ScrollTimeline fall back to a passive scroll listener + rAF.
import { normalizeLayout } from '../shared/model.js'

const TOP_GAP = 8
const BOTTOM_GAP = 2
const NATIVE_SCROLL_TIMELINE = typeof ScrollTimeline === 'function'
const NATIVE_POSITION_STICKY = typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
  && CSS.supports('position', 'sticky')
// Only used to clean up the old CSS-driven implementation during HMR.
const STICK_VARS = ['--av-stick-start', '--av-stick-end', '--av-stick-from', '--av-stick-to']

// The whole sticky rule in JS fallback form. `natural` is the avatar's normal
// position (first line plus offset), `sticky` the scrollport top plus gap,
// `bottomLimit` the last line bottom minus avatar height and gap. A short
// message whose bottom guard sits above its normal position never gets pulled
// upward across its text.
export function resolveStickyTop({ natural, sticky, bottomLimit }) {
  if (natural >= sticky) return natural
  return Math.max(natural, Math.min(sticky, bottomLimit))
}

// Bake delta(scroll) = clamp(scroll - start, 0, distance) into keyframes that
// span the whole scroll range. Keeping the animation in its active phase for
// every scroll offset lets Chromium keep it on the compositor; an
// animation-range limited to the sticky phase falls back to the main thread in
// the "before" phase and visibly lags behind fast scrolling.
export function stickyKeyframes({ start, distance, scrollMax }) {
  const max = Math.max(1, scrollMax)
  const points = new Set([0, max])
  for (const point of [start, start + distance]) {
    if (point > 0 && point < max) points.add(Math.round(point * 100) / 100)
  }
  return [...points].sort((a, b) => a - b).map(point => ({
    offset: Math.min(1, Math.max(0, point / max)),
    translate: `0 ${Math.max(0, Math.min(distance, point - start)).toFixed(2)}px`,
  }))
}

function visible(el) {
  if (!el || !el.isConnected) return false
  if (el.hidden || el.hasAttribute('hidden') || el.hasAttribute('data-turn-process-hidden')) return false
  if (el.dataset.chatGroupPart === 'reasoning') return false
  return true
}

export function layoutEngine(root, tracks) {
  let flags = normalizeLayout(undefined)
  let frame = 0
  let column
  let resizeObserver
  let mutationObserver
  let listeningScroll = false
  let listeningResize = false
  let listeningMutations = false
  const animations = new WeakMap()
  let scrollTimeline
  let timelineSource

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
  }

  // The chat flow lives inside the Conversation scrollport in DSH 0.3. Fall
  // back to the nearest real scroller so the same code works in embedded views.
  function findScrollport() {
    const marked = root.querySelector('[data-conversation-scroll]')
    if (marked) return marked
    for (const host of root.querySelectorAll('[data-av-role="user"], [data-av-role="assistant"]')) {
      for (let el = host.parentElement; el && el !== document.documentElement; el = el.parentElement) {
        const overflow = getComputedStyle(el).overflowY
        if ((overflow === 'auto' || overflow === 'scroll' || overflow === 'overlay')
          && el.scrollHeight > el.clientHeight + 1) return el
      }
    }
    return null
  }

  function linesOf(host, role) {
    if (role === 'user') return [host]
    const turn = host.dataset.chatTurn
    const set = tracks.turns?.get(turn)
    const lines = []
    if (set) for (const el of set) if (visible(el)) lines.push(el)
    if (!lines.includes(host) && visible(host)) lines.push(host)
    return lines.length ? lines : [host]
  }

  function clearVars(button) {
    button.removeAttribute('data-av-stick')
    button.removeAttribute('data-av-native-stick')
    for (const key of STICK_VARS) button.style.removeProperty(key)
    button.style.removeProperty('--av-sticky-top')
  }

  function stopAnimation(button) {
    const entry = animations.get(button)
    if (entry === undefined) return
    entry.animation.cancel()
    animations.delete(button)
  }

  function timelineFor(port) {
    if (timelineSource !== port) {
      timelineSource = port
      scrollTimeline = new ScrollTimeline({ source: port, axis: 'block' })
    }
    return scrollTimeline
  }

  function measure() {
    frame = 0
    if (!flags.stickyAvatar) return
    if (resizeObserver && !column) {
      column = root.querySelector('[data-chat-flow]')
      if (column) resizeObserver.observe(column)
    }
    const buttons = root.querySelectorAll(
      '[data-av-role="user"] > button.av-face[data-who="user"], [data-av-role="assistant"] > button.av-face[data-who="assistant"]')
    if (!buttons.length) return
    const port = findScrollport()
    if (!port) return
    const portRect = port.getBoundingClientRect()
    const stickyTop = portRect.top + TOP_GAP
    const scrollTop = port.scrollTop
    const scrollMax = Math.max(1, port.scrollHeight - port.clientHeight)
    // Read phase: collect every rectangle first, then write only our styles.
    const pending = []
    for (const button of buttons) {
      const host = button.parentElement?.closest('[data-av-role]')
      if (!host) continue
      const role = host.dataset.avRole
      if (role !== 'user' && role !== 'assistant') continue
      const hostRect = host.getBoundingClientRect()
      const lines = linesOf(host, role)
      let top = Infinity
      let bottom = -Infinity
      for (const line of lines) {
        const rect = line.getBoundingClientRect()
        if (rect.top < top) top = rect.top
        if (rect.bottom > bottom) bottom = rect.bottom
      }
      const firstTop = Math.min(top, hostRect.top) + 1
      const height = button.getBoundingClientRect().height || 28
      const distance = bottom - firstTop - height - BOTTOM_GAP
      if (distance <= 0.01) {
        pending.push([button, null])
        continue
      }
      // Assistant turns can span continuation rows, so CSS sticky (bounded by
      // one containing block) only suffices for a single-row reply. User rows
      // and single-row replies pin natively; the browser owns every scroll
      // frame and there is no keyframe animation to lag behind.
      if (NATIVE_POSITION_STICKY && (role === 'user' || lines.length === 1)) {
        pending.push([button, { native: true }])
        continue
      }
      if (NATIVE_SCROLL_TIMELINE) {
        const start = firstTop + scrollTop - stickyTop
        pending.push([button, { frames: stickyKeyframes({ start, distance, scrollMax }), port }])
      } else {
        const target = resolveStickyTop({ natural: firstTop, sticky: stickyTop, bottomLimit: bottom - height - BOTTOM_GAP })
        const delta = Math.round((target - firstTop) * 100) / 100
        pending.push([button, Math.abs(delta) < 0.01 ? '' : delta + 'px'])
      }
    }
    // Write phase.
    if (NATIVE_SCROLL_TIMELINE) {
      for (const [button, data] of pending) {
        if (data === null) {
          stopAnimation(button)
          clearVars(button)
          continue
        }
        if (data.native) {
          stopAnimation(button)
          if (!button.hasAttribute('data-av-stick')) button.setAttribute('data-av-stick', '')
          if (!button.hasAttribute('data-av-native-stick')) button.setAttribute('data-av-native-stick', '')
          for (const name of STICK_VARS) button.style.removeProperty(name)
          button.style.removeProperty('--av-sticky-top')
          continue
        }
        if (button.hasAttribute('data-av-native-stick')) button.removeAttribute('data-av-native-stick')
        const key = data.frames.map(frame => `${frame.offset}:${frame.translate}`).join(';')
        const existing = animations.get(button)
        if (existing === undefined || existing.source !== data.port) {
          stopAnimation(button)
          const animation = button.animate(data.frames, {
            timeline: timelineFor(data.port), fill: 'both', easing: 'linear',
          })
          animations.set(button, { animation, key, source: data.port })
        } else if (existing.key !== key) {
          existing.animation.effect.setKeyframes(data.frames)
          existing.key = key
        }
        if (!button.hasAttribute('data-av-stick')) button.setAttribute('data-av-stick', '')
        for (const name of STICK_VARS) button.style.removeProperty(name)
        button.style.removeProperty('--av-sticky-top')
      }
    } else {
      for (const [button, value] of pending) {
        stopAnimation(button)
        button.removeAttribute('data-av-stick')
        button.removeAttribute('data-av-native-stick')
        for (const key of STICK_VARS) button.style.removeProperty(key)
        if (value && typeof value === 'object' && value.native) {
          button.setAttribute('data-av-stick', '')
          button.setAttribute('data-av-native-stick', '')
          button.style.removeProperty('--av-sticky-top')
          continue
        }
        if (button.style.getPropertyValue('--av-sticky-top') !== value) {
          if (value) button.style.setProperty('--av-sticky-top', value)
          else button.style.removeProperty('--av-sticky-top')
        }
      }
    }
  }

  const clearSticky = () => {
    if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
    frame = 0
    for (const button of root.querySelectorAll('.av-face')) {
      stopAnimation(button)
      clearVars(button)
    }
  }

  const onScroll = () => schedule()
  const onResize = () => schedule()
  const onMutation = () => {
    syncActions()
    schedule()
  }

  function syncWatchers() {
    // Native scroll timelines need no scroll listener. Both paths still watch
    // layout changes to refresh the static parameters. The fallback keeps the
    // per-scroll path only for engines without ScrollTimeline.
    const wantScroll = flags.stickyAvatar && !NATIVE_SCROLL_TIMELINE
    if (wantScroll && !listeningScroll) {
      listeningScroll = true
      root.addEventListener('scroll', onScroll, { capture: true, passive: true })
    } else if (!wantScroll && listeningScroll) {
      listeningScroll = false
      root.removeEventListener('scroll', onScroll, { capture: true })
    }
    const wantResize = flags.stickyAvatar
    if (wantResize && !listeningResize) {
      listeningResize = true
      window.addEventListener('resize', onResize, { passive: true })
      if (typeof ResizeObserver === 'function') {
        resizeObserver = new ResizeObserver(() => schedule())
        resizeObserver.observe(root)
        column = root.querySelector('[data-chat-flow]')
        if (column) resizeObserver.observe(column)
      }
    } else if (!wantResize && listeningResize) {
      listeningResize = false
      window.removeEventListener('resize', onResize)
      resizeObserver?.disconnect()
      resizeObserver = undefined
      column = undefined
    }
    const wantMutations = flags.stickyAvatar || flags.alignActionBar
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
    syncWatchers()
    syncActions()
    if (flags.stickyAvatar) schedule()
    else if (previous.stickyAvatar || frame) clearSticky()
  }

  function dispose() {
    // Ensure every observer, animation and inline offset is released on unmount.
    flags = normalizeLayout(undefined)
    syncWatchers()
    clearSticky()
    syncActions()
    root.removeAttribute('data-av-sticky')
    root.removeAttribute('data-av-align')
    root.removeAttribute('data-av-symmetric')
    for (const el of root.querySelectorAll('[data-av-align-actions]')) el.removeAttribute('data-av-align-actions')
    timelineSource = undefined
    scrollTimeline = undefined
  }

  return { configure, dispose }
}
