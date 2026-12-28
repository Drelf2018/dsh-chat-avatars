import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const compact = text => text.replace(/\s+/g, ' ')

test('symmetric gutter CSS also insets the assistant action flow item on the right', () => {
  const css = read('../src/avatar.css')
  assert.match(css, /\[data-av-symmetric\]\s+\[data-chat-flow-kind="turn-tail"\]\s*\{\s*padding-inline-end:\s*var\(--av-gutter\)/)
})

test('single-row user and assistant avatars pin with native sticky inside their row', () => {
  const css = compact(read('../src/avatar.css'))
  for (const role of ['assistant', 'user']) {
    const rule = css.match(new RegExp(`\\[data-av-sticky\\] \\[data-av-role="${role}"\\] > button\\.av-face\\[data-av-native-stick\\] \\{([^}]*)\\}`))
    assert.ok(rule, role)
    assert.match(rule[1], /position: sticky/)
    assert.match(rule[1], /inset: 8px auto auto auto/)
    assert.match(rule[1], new RegExp(`float: ${role === 'assistant' ? 'left' : 'right'}`))
  }
  assert.doesNotMatch(css, /@keyframes av-sticky-follow/)
})

test('multi-row assistant turns use a native sticky rail instead of scroll-driven keyframes', () => {
  const css = compact(read('../src/avatar.css'))
  assert.match(css, /\.av-rails \{[^}]*position: absolute;[^}]*inset: 0;[^}]*margin: 0 !important;[^}]*pointer-events: none;/)
  assert.match(css, /\.av-rail \{[^}]*position: absolute;[^}]*padding-bottom: 2px;[^}]*--av-side:/)
  assert.match(css, /\[data-av-child\] \.av-rail \{ --av-side: var\(--av-agent\); \}/)
  const rule = css.match(/\[data-av-sticky\] \.av-rail > button\.av-face\[data-who="assistant"\] \{([^}]*)\}/)
  assert.ok(rule)
  assert.match(rule[1], /position: sticky/)
  assert.match(rule[1], /inset: 8px auto auto 0/)
  assert.match(rule[1], /pointer-events: auto/)
  assert.doesNotMatch(css, /will-change: translate/)
  const js = read('../src/layout.js')
  assert.match(js, /className = 'av-rails'/)
  assert.match(js, /className = 'av-rail'/)
  assert.match(js, /el\.dataset\.chatTurn = String\(p\.turn\)/)
  assert.match(js, /entry\.el\.append\(p\.button\)/)
  assert.match(js, /p\.host\.prepend\(p\.button\)/)
  assert.doesNotMatch(js, /ScrollTimeline|\.animate\(|stickyKeyframes|resolveStickyTop|turn-spacer/)
})

test('rail bounds only use rows with client rects so folded process groups cannot corrupt them', () => {
  const js = read('../src/layout.js')
  assert.match(js, /getClientRects\(\)\.length === 0\) return false/)
  assert.match(js, /linesForSegment\(segment, host\)/)
  assert.match(js, /if \(lines\.length > 1 \|\| groups\.length \|\| tails\.length\)/)
})

test('visible process group roots at the start of a turn extend its rail bounds', () => {
  const js = read('../src/layout.js')
  assert.match(js, /root\.querySelectorAll\('\[data-chat-group-key\]'\)/)
  assert.match(js, /groupsBySegment\.get\(segment\) \|\| \[\]/)
  assert.match(js, /const tailsBySegment = new Map\(\)/)
  assert.match(js, /root\.querySelectorAll\('\[data-chat-flow-kind="turn-tail"\]'\)/)
  assert.match(js, /for \(const el of \[\.\.\.lines, \.\.\.groups, \.\.\.tails\]\)/)
})

test('process-only turns can show an assistant avatar without taking over normal rows', () => {
  const js = read('../src/layout.js')
  assert.match(js, /processFaces/)
  assert.match(js, /flags\.processAvatar/)
  assert.match(js, /host\.dataset\.avRole = 'assistant'/)
  assert.match(js, /host\.prepend\(button\)/)
  assert.match(js, /const workingTurn = root\.querySelector\('\.av-working'\)/)
  assert.match(js, /if \(!flags\.processAvatar\)/)
})

test('steering user rows split avatar rails into independent exchange segments', () => {
  const rows = read('../src/rows.js')
  assert.match(rows, /function segmentOf\(element\)/)
  assert.match(rows, /data-chat-flow-kind="steering"/)
  assert.match(rows, /turns, segmentOf/)
  assert.match(rows, /element\.dataset\.avSegment = binding\.segment/)
  const layout = read('../src/layout.js')
  assert.match(layout, /function linesForSegment\(segment, host\)/)
  assert.match(layout, /const groupsBySegment = new Map\(\)/)
  assert.match(layout, /el\.dataset\.avSegment = p\.segment/)
  const motion = read('../src/motion.js')
  assert.match(motion, /origin\.closest\('\[data-av-segment\]'\)\?\.dataset\.avSegment/)
  assert.match(motion, /\[data-av-segment="' \+ CSS\.escape\(segment\)/)
})

test('process group hints reuse symmetric gutters and action alignment without a new switch', () => {
  const css = compact(read('../src/avatar.css'))
  assert.match(css, /\[data-av-symmetric\] \[data-chat-group-key\] \{ padding-inline: var\(--av-gutter\); \}/)
  assert.match(css, /\[data-av-align\] \[data-chat-group-key\]\[data-av-align-group\] \{ padding-inline-start: calc\(var\(--av-diameter\) \+ 8px\); \}/)
  assert.match(css, /\[data-av-align\]\[data-av-symmetric\] \[data-chat-group-key\]\[data-av-align-group\] \{ padding-inline-start: var\(--av-gutter\); \}/)
  const js = read('../src/layout.js')
  assert.match(js, /root\.querySelectorAll\('\[data-chat-group-key\]'\)/)
  assert.match(js, /group\.setAttribute\('data-av-align-group', ''\)/)
})

test('sticky geometry watcher observes root and the flow column', () => {
  const js = read('../src/layout.js')
  assert.match(js, /root\.querySelector\('\[data-chat-flow\]'\)/)
  assert.match(js, /for \(const el of \[root, column\]\)/)
  assert.match(js, /resizeObserver\.observe\(el\)/)
})

test('settings editor folds the scroll column bottom padding into a flush sticky footer and restores it', () => {
  const css = compact(read('../src/editor.css'))
  assert.match(css, /footer\{position:\s*sticky;\s*bottom:\s*0;[^}]*border-radius:\s*0 0 22px 22px\}/)
  assert.match(css, /:host\(\[data-av-footer-flush\]\) footer\{border-radius:\s*0\}/)
  assert.doesNotMatch(css, /--av-footer-bleed|footer::after/)
  const js = read('../src/editor.js')
  assert.match(js, /el\.style\.paddingBottom = '0px'/)
  assert.match(js, /host\.setAttribute\('data-av-footer-flush', ''\)/)
  assert.match(js, /restoreScrollPadding\?\.\(\)/)
})

test('quick editor keeps its rounded dialog as a clip and scrolls the inner host', () => {
  const avatarCss = compact(read('../src/avatar.css'))
  const editorCss = compact(read('../src/editor.css'))
  const panelJs = read('../src/panel.js')
  assert.match(avatarCss, /dialog\.av-dialog \{[^}]*overflow:\s*hidden/)
  assert.match(editorCss, /:host\(\.av-dialog-host\) \{[^}]*overflow:\s*hidden auto/)
  assert.match(panelJs, /container\.className = 'av-dialog-host'/)
  assert.match(panelJs, /session, true\)/)
})
