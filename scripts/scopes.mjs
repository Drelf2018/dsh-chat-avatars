// Offline preview checks for the global/workspace scope selector and the
// display preferences grouped inside Playground. The real host path is
// exercised by scripts/smoke.mjs.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function checkScopes(browser) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 760 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const status = text => page.locator('#status').filter({ hasText: text }).waitFor({ timeout: 20000 })
  await page.goto(pathToFileURL(resolve('dist/avatar-studio.html')).href)
  await status('当前工作区')

  const options = await page.locator('#workspace option').evaluateAll(list => list.map(option => ({ value: option.value, text: option.text })))
  assert.equal(options[0].value, '__global__')
  assert.equal(options[0].text, '全局')
  assert.equal(await page.locator('#sections button').count(), 3)
  assert.equal(await page.locator('#display').count(), 0)
  // A concrete workspace is selected by default, so Restore defaults is
  // present but disabled until that workspace has overrides or a dirty draft.
  assert.equal(await page.locator('#reset-scope').isVisible(), true)
  assert.equal(await page.locator('#reset-scope').isDisabled(), true)
  assert.equal(await page.locator('header #reset-scope').count(), 0)
  assert.equal(await page.locator('footer .footer-status #reset-scope').count(), 1)

  await page.locator('#pages').click()
  assert.equal(await page.locator('#play-view').isVisible(), true)
  assert.equal(await page.locator('#personal').getAttribute('aria-pressed'), 'false')
  assert.equal(await page.locator('#pages').getAttribute('aria-pressed'), 'true')
  // The four display preferences live under their matching subsections.
  const sectionOf = async selector => page.locator('#play-view section').filter({ has: page.locator(selector) })
  assert.equal(await (await sectionOf('#actions-on')).locator('#layout-sticky').count(), 1)
  assert.equal(await (await sectionOf('#actions-on')).locator('#layout-process').count(), 1)
  assert.equal(await (await sectionOf('#status-on')).locator('#layout-working').count(), 1)
  assert.equal(await (await sectionOf('#status-on')).locator('#layout-process').count(), 0)
  const messageSection = await sectionOf('#layout-align')
  assert.equal(await messageSection.locator('label.switch strong').innerText(), '消息显示')
  assert.equal(await messageSection.locator('label.switch #message-display').count(), 1)
  assert.equal(await messageSection.locator('#layout-symmetric').count(), 1)
  assert.equal(await messageSection.locator('#layout-sticky').count(), 0)
  assert.equal(await messageSection.locator('#layout-working').count(), 0)
  // Display preferences use the same .option checkboxes as the other
  // preferences on this page, directly inside their section (no wrapper row),
  // never .switch toggles. Their old source labels and reset buttons are gone.
  for (const id of ['layout-sticky', 'layout-working', 'layout-process', 'layout-align', 'layout-symmetric']) {
    assert.equal(await page.locator(`#play-view label.option:has(> #${id})`).count(), 1, id)
    assert.equal(await page.locator(`#play-view .switch #${id}`).count(), 0, id)
    assert.equal(await page.locator(`#${id}`).getAttribute('role'), null, id)
    assert.equal(await page.locator(`#${id}`).evaluate(el => el.parentElement.matches('label.option') && el.parentElement.parentElement.matches('section')), true, id)
  }
  assert.equal(await page.locator('#play-view .layout-row, #play-view .layout-source, #play-view .layout-reset').count(), 0)
  assert.equal(await page.locator('#play-view').getByText('恢复跟随全局').count(), 0)
  assert.equal(await page.locator('#play-view').getByText('本工作区已覆盖').count(), 0)
  assert.equal(await page.locator('#layout-sticky-hint').innerText(), '长回复滚动时，头像先随首行移动。首行滚出后吸附在对话顶部，直到消息末尾滚出后随最后一行离开。')
  assert.equal(await page.locator('#layout-working-hint').innerText(), '开启头像占位后，当主 AI 尚未给出回复时，临时显示其头像。')
  assert.equal(await page.locator('#layout-process-hint').innerText(), '当主 AI 这一轮只有工作步骤、没有正文回复时，仍在过程分组旁显示头像。')
  assert.equal(await page.locator('#layout-sticky').isChecked(), false)
  assert.equal(await page.locator('#layout-working').isChecked(), true)
  assert.equal(await page.locator('#layout-process').isChecked(), true)

  // Global defaults: turn on sticky + symmetric.
  await page.selectOption('#workspace', '__global__')
  await status('全局默认')
  assert.equal(await page.locator('#reset-scope').isVisible(), false)
  // The Message display header switch controls both options together; it
  // reads as on while either individual option is selected.
  assert.equal(await page.locator('#message-display').isChecked(), false)
  await page.locator('#message-display').check()
  assert.equal(await page.locator('#layout-align').isChecked(), true)
  assert.equal(await page.locator('#layout-symmetric').isChecked(), true)
  await page.locator('#layout-symmetric').uncheck()
  assert.equal(await page.locator('#message-display').isChecked(), true)
  await page.locator('#layout-align').uncheck()
  assert.equal(await page.locator('#message-display').isChecked(), false)
  await page.locator('#message-display').check()
  assert.equal(await page.locator('#layout-align').isChecked(), true)
  assert.equal(await page.locator('#layout-symmetric').isChecked(), true)
  await page.locator('#layout-align').uncheck()
  assert.equal(await page.locator('#message-display').isChecked(), true)
  await page.locator('#layout-sticky').check()
  await page.locator('#save').click()
  await status('已保存到全局默认')

  // A workspace inherits both switches without an override.
  await page.selectOption('#workspace', 'preview-personal')
  await status('当前工作区')
  assert.equal(await page.locator('#layout-sticky').isChecked(), true)
  assert.equal(await page.locator('#layout-symmetric').isChecked(), true)

  // Explicit workspace overrides, including an explicit false.
  await page.locator('#layout-align').check()
  await page.locator('#layout-sticky').uncheck()
  await page.locator('#save').click()
  await status('已保存到当前工作区')

  await page.reload()
  await status('当前工作区')
  await page.locator('#pages').click()
  assert.equal(await page.locator('#layout-align').isChecked(), true)
  assert.equal(await page.locator('#layout-sticky').isChecked(), false)
  assert.equal(await page.locator('#message-display').isChecked(), true)

  // Global values were not rewritten by the workspace save.
  await page.selectOption('#workspace', '__global__')
  await status('全局默认')
  assert.equal(await page.locator('#layout-sticky').isChecked(), true)
  assert.equal(await page.locator('#layout-align').isChecked(), false)
  assert.equal(await page.locator('#layout-symmetric').isChecked(), true)

  // Changing global again reaches inherited fields while the workspace keeps
  // its explicit align and sticky overrides.
  await page.selectOption('#workspace', '__global__')
  await status('全局默认')
  await page.locator('#layout-sticky').uncheck()
  await page.locator('#layout-symmetric').uncheck()
  await page.locator('#save').click()
  await status('已保存到全局默认')
  await page.selectOption('#workspace', 'preview-personal')
  await status('当前工作区')
  assert.equal(await page.locator('#layout-sticky').isChecked(), false)
  assert.equal(await page.locator('#layout-symmetric').isChecked(), false)
  assert.equal(await page.locator('#layout-align').isChecked(), true)
  assert.equal(await page.locator('#message-display').isChecked(), true)

  // New workspace option inherits the current global, not the old one.
  await page.selectOption('#workspace', 'preview-project')
  await status('当前工作区')
  assert.equal(await page.locator('#layout-sticky').isChecked(), false)
  assert.equal(await page.locator('#layout-align').isChecked(), false)
  assert.equal(await page.locator('#layout-symmetric').isChecked(), false)
  assert.equal(await page.locator('#message-display').isChecked(), false)

  // A legacy setting also inherits: global team "forest" reaches the workspace.
  await page.selectOption('#workspace', '__global__')
  await status('全局默认')
  await page.locator('#teams').click()
  await page.locator('[data-set=forest]').click()
  await page.locator('#save').click()
  await status('已保存到全局默认')
  await page.selectOption('#workspace', 'preview-project')
  await status('当前工作区')
  await page.locator('#teams').click()
  assert.equal(await page.locator('[data-set=forest]').getAttribute('aria-pressed'), 'true')

  // Workspace-level "Restore defaults": clears every override, not just one
  // field. It also drops the workspace's old avatar override and history.
  await page.locator('#pages').click()
  await page.locator('#layout-align').check()
  await page.locator('#save').click()
  await status('已保存到当前工作区')
  assert.equal(await page.locator('#reset-scope').isVisible(), true)
  assert.equal(await page.locator('#reset-scope').isEnabled(), true)
  await page.locator('#reset-scope').click()
  await status('已恢复全局默认')
  assert.equal(await page.locator('#layout-align').isChecked(), false)
  assert.equal(await page.locator('#layout-sticky').isChecked(), false)
  assert.equal(await page.locator('#message-display').isChecked(), false)
  await page.locator('#save').click()
  await status('已保存到当前工作区')
  assert.equal(await page.locator('#reset-scope').isDisabled(), true)
  await page.selectOption('#workspace', '__global__')
  await status('全局默认')
  assert.equal(await page.locator('#layout-align').isChecked(), false)
  await page.selectOption('#workspace', 'preview-project')
  await status('当前工作区')
  assert.equal(await page.locator('#layout-align').isChecked(), false)
  assert.equal(await page.locator('#reset-scope').isVisible(), true)
  assert.equal(await page.locator('#reset-scope').isDisabled(), true)

  // English text exists for the grouped display labels.
  assert.deepEqual(errors, [])
  await context.close()
}
