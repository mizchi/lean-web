import { test, expect } from '@playwright/test'

test('a static project page diagnoses the latest buffer in the browser', async ({page}) => {
  const requests = []
  page.context().on('request', req => requests.push(req))
  await page.goto('./')
  const editor = page.getByRole('textbox')
  const status = page.getByRole('status')
  const output = page.locator('#output')
  await expect(output).toContainText('21')
  await expect(status).toHaveText('成功')
  await editor.fill('example : Nat := "bad"')
  await expect(output).toContainText('Type mismatch', {ignoreCase: true})
  await expect(status).toHaveText('失敗')
  await editor.fill('example : Nat :=')
  await expect(status).toHaveText('失敗')
  await expect(output).toContainText(/unexpected|expected|syntax error/i)
  await editor.fill('#eval 101')
  await editor.fill('#eval 202')
  await expect(status).toHaveText('成功')
  await expect(output.locator('pre')).toHaveText('202')
  await page.locator('input[type=file]').setInputFiles({
    name: 'Map.lean', mimeType: 'text/plain',
    buffer: Buffer.from('import Std.Data.HashMap\n#eval (Std.HashMap.emptyWithCapacity.insert 2 42).getD 2 0'),
  })
  await expect(page.getByLabel('Map.lean')).toBeVisible()
  await expect(output.locator('pre')).toHaveText('42')
  await expect(status).toHaveText('成功')
  await editor.fill('import Std.Data.HashMap\n#eval 7 * 7')
  await expect(output.locator('pre')).toHaveText('49')
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true)
  expect(requests.filter(r => /^https?:/.test(r.url())).every(r =>
    r.method() === 'GET' && r.url().startsWith('http://127.0.0.1:4199/lean-web/')
  )).toBe(true)
})
