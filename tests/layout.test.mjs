import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolveStickyTop, stickyKeyframes } from '../src/layout.js'

test('sticky avatar follows the first line, sticks at the top, then leaves with the last line', () => {
  const sticky = 84
  const avatar = 28
  const gap = 2
  const rowTop0 = 92 // first line in view
  const rowHeight = 3504
  const seen = { follow: 0, stick: 0, push: 0 }
  for (let scroll = 0; scroll <= rowHeight + 200; scroll++) {
    const rowTop = rowTop0 - scroll
    const natural = rowTop + 1
    const bottomLimit = rowTop + rowHeight - avatar - gap
    const top = resolveStickyTop({ natural, sticky, bottomLimit })
    if (natural >= sticky) {
      assert.equal(top, natural, 'follow at ' + scroll)
      seen.follow++
    } else if (bottomLimit >= sticky) {
      assert.equal(top, sticky, 'stick at ' + scroll)
      seen.stick++
    } else {
      assert.equal(top, bottomLimit, 'push at ' + scroll)
      seen.push++
    }
    assert.ok(top >= natural, 'never above its own first line at ' + scroll)
  }
  assert.ok(seen.follow > 0 && seen.stick > 0 && seen.push > 0)
})

test('short message is never pulled up across its own text', () => {
  const sticky = 84
  for (const height of [24, 70, 76]) {
    for (let top = -200; top <= 400; top++) {
      const natural = top + 1
      const bottomLimit = top + height - 30
      const result = resolveStickyTop({ natural, sticky, bottomLimit })
      assert.ok(result >= natural, `height ${height} top ${top}`)
      // While the first line is still visible below the sticky line the avatar
      // stays on it; above that it may stick only while the message can hold it.
      if (natural >= sticky) assert.equal(result, natural)
      else if (height <= 30) assert.equal(result, natural)
    }
  }
})

test('a message fully above the viewport leaves with its bottom edge', () => {
  // The message bottom is near the viewport top, so the avatar is pushed up.
  const top = -700
  const natural = top + 1
  const bottomLimit = top + 800 - 28 - 2 // 70
  assert.equal(resolveStickyTop({ natural, sticky: 84, bottomLimit }), 70)
  // Once the whole message is above the viewport the avatar follows its bottom.
  assert.equal(resolveStickyTop({ natural: -900, sticky: 84, bottomLimit: -130 }), -130)
})

test('symmetric gutter CSS also insets the assistant action flow item on the right', () => {
  const css = readFileSync(new URL('../src/avatar.css', import.meta.url), 'utf8')
  assert.match(css, /\[data-av-symmetric\]\s+\[data-chat-flow-kind="turn-tail"\]\s*\{\s*padding-inline-end:\s*var\(--av-gutter\)/)
})

test('single-row user and assistant avatars pin with native sticky, not a scroll animation', () => {
  const css = readFileSync(new URL('../src/avatar.css', import.meta.url), 'utf8').replace(/\s+/g, ' ')
  for (const role of ['assistant', 'user']) {
    const rule = css.match(new RegExp(`\\[data-av-sticky\\] \\[data-av-role="${role}"\\] > button\\.av-face\\[data-av-native-stick\\] \\{([^}]*)\\}`))
    assert.ok(rule, role)
    assert.match(rule[1], /position: sticky/)
    assert.match(rule[1], /inset: 8px auto auto auto/)
    assert.match(rule[1], new RegExp(`float: ${role === 'assistant' ? 'left' : 'right'}`))
  }
  assert.doesNotMatch(css, /@keyframes av-sticky-follow/)
})

test('settings editor folds the scroll column bottom padding into a flush sticky footer and restores it', () => {
  const css = readFileSync(new URL('../src/editor.css', import.meta.url), 'utf8').replace(/\s+/g, ' ')
  assert.match(css, /footer\{position:\s*sticky;\s*bottom:\s*0;[^}]*border-radius:\s*0 0 22px 22px\}/)
  assert.match(css, /:host\(\[data-av-footer-flush\]\) footer\{border-radius:\s*0\}/)
  assert.doesNotMatch(css, /--av-footer-bleed|footer::after/)
  const js = readFileSync(new URL('../src/editor.js', import.meta.url), 'utf8')
  assert.match(js, /el\.style\.paddingBottom = '0px'/)
  assert.match(js, /host\.setAttribute\('data-av-footer-flush', ''\)/)
  assert.match(js, /restoreScrollPadding\?\.\(\)/)
})

test('quick editor keeps its rounded dialog as a clip and scrolls the inner host', () => {
  const avatarCss = readFileSync(new URL('../src/avatar.css', import.meta.url), 'utf8').replace(/\s+/g, ' ')
  const editorCss = readFileSync(new URL('../src/editor.css', import.meta.url), 'utf8').replace(/\s+/g, ' ')
  const panelJs = readFileSync(new URL('../src/panel.js', import.meta.url), 'utf8')
  assert.match(avatarCss, /dialog\.av-dialog \{[^}]*overflow:\s*hidden/)
  assert.match(editorCss, /:host\(\.av-dialog-host\) \{[^}]*overflow:\s*hidden auto/)
  assert.match(panelJs, /container\.className = 'av-dialog-host'/)
  assert.match(panelJs, /session, true\)/)
})

function valueAt(frames, offset) {
  for (let i = 1; i < frames.length; i++) {
    if (offset <= frames[i].offset) {
      const a = frames[i - 1], b = frames[i]
      const t = b.offset === a.offset ? 0 : (offset - a.offset) / (b.offset - a.offset)
      const av = parseFloat(a.translate.split(' ')[1]), bv = parseFloat(b.translate.split(' ')[1])
      return av + (bv - av) * t
    }
  }
  return parseFloat(frames.at(-1).translate.split(' ')[1])
}

test('sticky keyframes are always active over the whole scroll range and reproduce clamp(scroll-start,0,distance)', () => {
  for (const [start, distance, scrollMax] of [[146, 2153, 3000], [0, 400, 1000], [-100, 200, 1000], [1200, 300, 1000], [0, 0.5, 500]]) {
    const frames = stickyKeyframes({ start, distance, scrollMax })
    assert.equal(frames[0].offset, 0)
    assert.equal(frames.at(-1).offset, 1)
    for (let i = 1; i < frames.length; i++) assert.ok(frames[i].offset > frames[i - 1].offset)
    for (const scroll of [0, 50, start, start + distance / 2, start + distance, scrollMax].filter(v => v >= 0 && v <= scrollMax)) {
      const expected = Math.max(0, Math.min(distance, scroll - start))
      assert.ok(Math.abs(valueAt(frames, scroll / scrollMax) - expected) < 0.02, `${start}/${distance}/${scrollMax} at ${scroll}`)
    }
  }
})
