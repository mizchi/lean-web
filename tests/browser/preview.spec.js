import { test, expect } from '@playwright/test'

const edit = (page, source) => page.evaluate(code => window.leanApp.editor.setValue(code), source)

test('static hosting disables tutor and material submissions and sends no POSTs', async ({page}) => {
  const posts = []
  page.context().on('request', request => {
    if (request.method() === 'POST') posts.push(request.url())
  })
  await page.goto('./')
  await expect(page.locator('#open-file')).toBeEnabled()
  await expect(page.locator('meta[name="lean-web-tutor-token"]')).toHaveCount(0)
  await expect(page.locator('#messages')).toContainText('just tutor', {timeout: 5000})
  await page.locator('#toggle-materials').click()
  await expect(page.locator('#materials')).toContainText('just tutor')
  for (const id of ['send', 'question', 'mic', 'consult-send', 'consult-question', 'save-material', 'source-file']) {
    await expect(page.locator('#' + id)).toBeDisabled()
  }
  await page.evaluate(() => {
    for (const id of ['send', 'consult-send', 'save-material']) document.getElementById(id).click()
  })
  await expect(page.locator('#output')).toContainText('21')
  expect(posts).toEqual([])
})

test('Lean tokens are colored inside the editable source', async ({page}) => {
  await page.goto('./')
  const editor = page.locator('#source .view-lines')
  await expect(page.locator('#open-file')).toBeEnabled()
  const token = text => editor.getByText(text, {exact: true}).first()
  await expect(token('def')).toBeVisible({timeout: 10000})
  await edit(page, '#eval "theorem"\n/- outer /- inner -/ still a comment -/\n#eval 27')
  const colors = []
  for (const text of ['#eval', '"theorem"', '/- outer /- inner -/ still a comment -/', '27']) {
    await expect(token(text)).toBeVisible()
    colors.push(await token(text).evaluate(node => getComputedStyle(node).color))
  }
  expect(new Set(colors).size).toBe(4)
  await expect(page.locator('#output')).toContainText('27')
  await expect(page.locator('#source .squiggly-info').first()).toBeVisible({timeout: 5000})
})

test('a static project page diagnoses the latest buffer in the browser', async ({page}) => {
  const requests = []
  page.context().on('request', req => requests.push(req))
  await page.goto('./')
  const status = page.locator('#status')
  const output = page.locator('#output')
  await expect(output).toContainText('21')
  await expect(status).toHaveText('成功')
  await edit(page, 'example : Nat := "bad"')
  await expect(output).toContainText('Type mismatch', {ignoreCase: true})
  await expect(status).toHaveText('失敗')
  await edit(page, 'example : Nat :=')
  await expect(status).toHaveText('失敗')
  await expect(output).toContainText(/unexpected|expected|syntax error/i)
  await edit(page, '#eval 101')
  await edit(page, '#eval 202')
  await expect(status).toHaveText('成功')
  await expect(output.locator('pre')).toHaveText('202')
  await page.locator('#open-file').setInputFiles({
    name: 'Map.lean', mimeType: 'text/plain',
    buffer: Buffer.from('import Std.Data.HashMap\n#eval (Std.HashMap.emptyWithCapacity.insert 2 42).getD 2 0'),
  })
  await expect(page.getByRole('textbox', {name: 'Map.lean'})).toBeAttached()
  await expect(page.locator('#filename')).toHaveText('Map.lean')
  await expect(page.locator('#source .view-lines')).toBeVisible()
  await expect(output.locator('pre')).toHaveText('42')
  await expect(status).toHaveText('成功')
  await edit(page, 'import Std.Data.HashMap\n#eval 7 * 7')
  await expect(output.locator('pre')).toHaveText('49')
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true)
  expect(requests.filter(r => /^https?:/.test(r.url())).every(r =>
    r.method() === 'GET' && r.url().startsWith('http://127.0.0.1:4199/lean-web/')
  )).toBe(true)
})

test('diagnostic jumps to the marked code, with hover and fixed result height', async ({page}) => {
  await page.goto('./')
  await expect(page.locator('#open-file')).toBeEnabled()
  const panel = page.locator('.result-pane')
  const height = await panel.evaluate(el => el.offsetHeight)
  expect(height).toBeGreaterThanOrEqual(160)
  expect(height).toBeLessThanOrEqual(200)
  await edit(page, '\n'.repeat(50) + 'example : Nat := "bad"\n' + '#eval 1\n'.repeat(20))
  const error = page.locator('#output button.error').first()
  await expect(error).toContainText(/type mismatch/i)
  expect(await panel.evaluate(el => el.offsetHeight)).toBe(height)
  expect(await page.locator('#output').evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true)
  await error.click()
  expect(await page.evaluate(() => window.leanApp.editor.getPosition())).toMatchObject({lineNumber: 51, column: 18})
  expect(await page.evaluate(() => window.leanApp.editor.hasTextFocus())).toBe(true)
  const marker = page.locator('#source .squiggly-error').first()
  await expect(marker).toBeVisible()
  // Monaco draws the wave behind the text, which receives the pointer events.
  const {x, y, height: lineHeight} = await marker.boundingBox()
  await page.mouse.move(x + 2, y + lineHeight / 2)
  await expect(page.locator('.monaco-hover:visible').first()).toContainText(/type mismatch/i, {timeout: 5000})
  await page.keyboard.press('Control+Enter')
  await expect(error).toBeHidden()
  await expect(error).toBeVisible()
})
