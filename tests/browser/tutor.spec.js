import { test, expect } from '@playwright/test'

test.use({baseURL: 'http://127.0.0.1:4200/lean-web/'})

async function stubTutor(page, answer) {
  const requests = []
  const respond = route => {
    requests.push(route.request())
    return route.fulfill({json: {answer}})
  }
  await page.route('**/lean-web/tutor', respond)
  // The COI service worker forwards requests. Only context routes see those.
  await page.context().route('**/lean-web/tutor', respond)
  await page.goto('./')
  await expect(page.locator('#open-file')).toBeEnabled()
  return requests
}

test('ask about the nearest Lean goal, apply the last suggestion and undo', async ({page}) => {
  const requests = await stubTutor(page, '反射律を使います。\n```lean\nskip\n```\n```lean\nrfl\n```')
  await page.locator('#open-file').setInputFiles({
    name: 'Goals.lean', mimeType: 'text/plain',
    buffer: Buffer.from('example (n : Nat) : n = n := by\n  skip\n\nexample : 1 = 1 := by\n  skip\n-- end'),
  })
  const output = page.locator('#output')
  await expect(output).toContainText('⊢ 1 = 1')
  const editor = page.locator('#source .view-lines')
  const line = editor.locator('.view-line').nth(4)
  await editor.getByText('skip', {exact: true}).last().dblclick({timeout: 5000})
  const mic = page.getByRole('button', {name: '音声入力'})
  const supported = await page.evaluate(() => Boolean(window.SpeechRecognition || window.webkitSpeechRecognition))
  await expect(mic).toBeEnabled({enabled: supported})
  if (!supported) await expect(mic).toHaveAttribute('title', /非対応|対応していません/)
  const level = page.getByLabel('ヒントの段階')
  await expect(level).toHaveValue('L1')
  await level.selectOption('L3')
  const question = '次の一手をコードで見せてください'
  await page.getByRole('textbox', {name: '質問'}).fill(question)
  const apply = page.getByRole('button', {name: 'エディタに適用'})
  await expect(apply).toBeHidden()
  expect(requests).toHaveLength(0)
  await page.getByRole('button', {name: '送信'}).click()
  await expect(page.getByRole('log')).toContainText('反射律を使います。', {timeout: 5000})
  expect(requests).toHaveLength(1)
  expect(requests[0].method()).toBe('POST')
  const token = await page.locator('meta[name="lean-web-tutor-token"]').getAttribute('content')
  expect(Boolean(token && requests[0].headers()['x-lean-web-tutor-token'] === token)).toBe(true)
  const packet = requests[0].postDataJSON()
  expect(packet).toMatchObject({
    filename: 'Goals.lean', cursor: {line: 5, column: 7}, selection: 'skip',
    excerpt: 'example : 1 = 1 := by\n  skip\n-- end',
    goal: expect.stringContaining('⊢ 1 = 1'), question, hintLevel: 'L3',
  })
  expect(packet.revision).toBeGreaterThan(0)
  expect(packet.diagnostics).toContainEqual({
    severity: 'error', line: 1, column: expect.any(Number), text: expect.stringContaining('⊢ n = n'),
  })
  await expect(line).toHaveText('skip')
  await page.evaluate(() => window.leanApp.editor.setPosition({lineNumber: 1, column: 1}))
  await apply.click()
  await expect(line).toHaveText('rfl')
  await expect(output).toContainText('⊢ n = n')
  await expect(output).not.toContainText('⊢ 1 = 1')
  await page.keyboard.press('Control+z')
  await expect(line).toHaveText('skip', {timeout: 5000})
  await expect(output).toContainText('⊢ 1 = 1')
  expect(requests).toHaveLength(1)
})

test('dictation edits the question only and a suggestion can be inserted at the cursor', async ({page}) => {
  await page.setViewportSize({width: 375, height: 800})
  await page.addInitScript(() => {
    window.SpeechRecognition = class {
      start() {
        if (this.lang === 'ja-JP' && this.interimResults) {
          this.onresult({results: [[{transcript: '次の一手'}]]})
          this.onresult({results: [[{transcript: '次の一手を見せて'}]]})
        }
        this.onend()
      }
    }
  })
  const requests = await stubTutor(page, '```lean\nrfl\n```')
  await page.evaluate(() => {
    const {editor} = window.leanApp
    editor.setValue('example : 1 = 1 := by ')
    editor.focus()
  })
  await page.keyboard.press('End')
  await page.locator('#toggle-tutor').click()
  const question = page.getByRole('textbox', {name: '質問'})
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(375)
  await question.fill('この等式の')
  await page.getByRole('button', {name: '音声入力'}).click()
  await expect(question).toHaveValue('この等式の次の一手を見せて', {timeout: 5000})
  expect(requests).toHaveLength(0)
  await page.getByLabel('ヒントの段階').selectOption('L3')
  await page.getByRole('button', {name: '送信'}).click()
  await expect(page.locator('#apply')).toBeVisible({timeout: 5000})
  await page.evaluate(() => window.leanApp.editor.setPosition({lineNumber: 1, column: 1}))
  await page.getByRole('button', {name: 'エディタに適用'}).click({timeout: 5000})
  expect(requests[0].postDataJSON().selection).toBe('')
  expect(await page.evaluate(() => window.leanApp.editor.getValue())).toBe('example : 1 = 1 := by rfl')
  await expect(page.locator('#status')).toHaveText('成功')
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(375)
})

test('editing clears stale diagnostics before asking, even during the debounce', async ({page}) => {
  const requests = await stubTutor(page, '```lean\nrfl\n```')
  await page.evaluate(() => window.leanApp.editor.setValue('example : 1 = 1 := by skip'))
  await expect(page.locator('#output')).toContainText('⊢ 1 = 1')
  await expect(page.locator('#source .squiggly-error').first()).toBeVisible()
  await page.locator('#question').fill('コードを見せて')
  await page.locator('#hint-level').selectOption('L4')
  const output = await page.evaluate(() => {
    const {editor} = window.leanApp
    editor.setValue('example : 2 = 2 := by   ')
    editor.setSelection({startLineNumber: 1, startColumn: 22, endLineNumber: 1, endColumn: 25})
    document.querySelector('#ask').requestSubmit()
    return document.querySelector('#output').textContent
  })
  expect(output).toBe('')
  await expect(page.locator('#source .squiggly-error')).toHaveCount(0)
  await expect(page.locator('#apply')).toBeVisible({timeout: 5000})
  expect(requests[0].postDataJSON()).toMatchObject({goal: null, diagnostics: [], selection: '   '})
  await page.locator('#apply').click()
  expect(await page.evaluate(() => window.leanApp.editor.getValue())).toBe('example : 2 = 2 := by   rfl')
})

test('applying an old answer cannot overwrite a changed document', async ({page}) => {
  await stubTutor(page, '```lean\nrfl\n```')
  await page.locator('#question').fill('コードを見せて')
  await page.locator('#send').click()
  await expect(page.locator('#apply')).toBeVisible({timeout: 5000})
  await page.evaluate(() => window.leanApp.editor.setValue('#eval 2'))
  await page.locator('#apply').click()
  await expect(page.locator('#messages')).toContainText('質問後にコードが変わりました')
  expect(await page.evaluate(() => window.leanApp.editor.getValue())).toBe('#eval 2')
})

test('a failing rfl tactic sends its goal without an unsolved goals message', async ({page}) => {
  const requests = await stubTutor(page, '確認しました')
  await page.evaluate(() => window.leanApp.openSource('Rfl.lean', 'example (n : Nat) : n + 1 = 1 + n := by rfl'))
  await expect(page.locator('#status')).toHaveText('失敗')
  await page.locator('#question').fill('なぜ失敗した？')
  await page.locator('#send').click()
  await expect(page.locator('#send')).toBeEnabled()
  const {diagnostics, goal} = requests[0].postDataJSON()
  expect(diagnostics).toContainEqual(expect.objectContaining({
    severity: 'error', text: expect.stringContaining('⊢ n + 1 = 1 + n'),
  }))
  expect(goal).toContain('⊢ n + 1 = 1 + n')
})

test('positioned #eval output stays in diagnostics and never becomes a goal', async ({page}) => {
  const requests = await stubTutor(page, '確認しました')
  for (const hasGoal of [true, false]) {
    const source = '#eval "⊢ output"' + (hasGoal ? '\nexample : 1 = 1 := by skip' : '')
    await page.evaluate(code => window.leanApp.openSource('Eval.lean', code), source)
    await expect(page.locator('#output')).toContainText('⊢ output')
    await page.locator('#question').fill('ゴールは？')
    await page.locator('#send').click()
    await expect(page.locator('#send')).toBeEnabled()
    const {diagnostics, goal} = requests.at(-1).postDataJSON()
    expect(diagnostics).toContainEqual(expect.objectContaining({
      severity: 'information', line: 1, text: expect.stringContaining('⊢ output'),
    }))
    expect(goal).toEqual(hasGoal ? expect.stringContaining('⊢ 1 = 1') : null)
  }
})

test('a rejected question shows only the question and the error', async ({page}) => {
  await page.context().route('**/lean-web/tutor', route =>
    route.fulfill({status: 429, json: {error: '混雑しています'}}))
  await page.goto('./')
  await expect(page.locator('#open-file')).toBeEnabled()
  await page.locator('#question').fill('教えて')
  await page.locator('#send').click()
  await expect(page.locator('#messages')).toContainText('混雑しています', {timeout: 5000})
  await expect(page.locator('#messages strong')).toHaveText(['あなた · L1', '送信エラー'], {timeout: 2000})
})

test('a failed stream preserves the question and never enables a partial suggestion', async ({page}) => {
  const events = [
    {type: 'delta', text: '```lean\nrfl\n```'},
    {type: 'error', error: 'ログインしてください'},
  ]
  const respond = route => route.fulfill({
    contentType: 'application/x-ndjson',
    body: events.map(event => JSON.stringify(event) + '\n').join(''),
  })
  await page.context().route('**/lean-web/tutor', respond)
  await page.goto('./')
  await expect(page.locator('#open-file')).toBeEnabled()
  await page.locator('#question').fill('教えて')
  await page.locator('#send').click()
  await expect(page.locator('#messages')).toContainText(/送信エラー.*ログインしてください/, {timeout: 5000})
  await expect(page.locator('#messages')).toContainText('rfl')
  await expect(page.locator('#question')).toHaveValue('教えて')
  await expect(page.locator('#apply')).toBeHidden()
})
