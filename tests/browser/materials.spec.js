import {test, expect} from '@playwright/test'
import {epubFixture} from '../fixtures.mjs'

test.use({baseURL: 'http://127.0.0.1:4200/lean-web/'})

test.beforeEach(async ({page}) => {
  await page.goto('./')
  await expect(page.locator('#open-file')).toBeEnabled()
})

test('the mock streams partial answers before enabling manual apply', async ({page}) => {
  await expect(page.locator('#status')).toHaveText('成功')
  const source = 'example : 1 = 1 := by skip'
  const workspace = page.locator('.workspace')
  const width = await workspace.evaluate(el => el.clientWidth)
  await page.locator('#close-tutor').click()
  expect(await workspace.evaluate(el => el.clientWidth)).toBeGreaterThan(width)
  await page.locator('#toggle-tutor').click()
  await page.evaluate(code => {
    const {editor} = window.leanApp
    editor.setValue(code)
    editor.setSelection({startLineNumber: 1, startColumn: 23, endLineNumber: 1, endColumn: 27})
    window.partialAnswers = []
    const log = document.querySelector('#messages')
    new MutationObserver(() => {
      const answer = log.querySelector(':scope > div:nth-of-type(2) span')?.textContent
      if (answer && document.querySelector('#apply').hidden) window.partialAnswers.push(answer)
    }).observe(log, {subtree: true, childList: true, characterData: true})
  }, source)
  await page.locator('#backend').selectOption('agy')
  await page.locator('#hint-level').selectOption('L3')
  await page.locator('#question').fill('一手のコードを見せて')
  const request = page.waitForRequest('**/lean-web/tutor')
  await page.locator('#send').click()
  expect((await request).postDataJSON()).toMatchObject({stream: true, backend: 'agy', selection: 'skip'})
  await expect(page.locator('#messages pre')).toHaveText('rfl', {timeout: 5000})
  const partial = await page.evaluate(() => window.partialAnswers)
  expect(new Set(partial).size, JSON.stringify(partial)).toBeGreaterThan(1)
  expect(partial[0]).toContain('等式')
  expect(partial[0]).not.toContain('rfl')
  expect(await page.evaluate(() => window.leanApp.editor.getValue())).toBe(source)
  await page.locator('#apply').click()
  expect(await page.evaluate(() => window.leanApp.editor.getValue())).toBe(source.replace('skip', 'rfl'))
  await expect(page.locator('#status')).toHaveText('成功')
})

test('consult, edit and save a draft, open it and study its Lean starter', async ({page}) => {
  await page.locator('#toggle-materials').click()
  await page.locator('#consult-question').fill('等式を証明する教材を作ってください')
  const consult = page.waitForRequest('**/lean-web/tutor')
  await page.locator('#consult-send').click()
  expect((await consult).postDataJSON()).toMatchObject({mode: 'consult', stream: true})
  const draft = page.locator('#draft')
  await expect(page.locator('#reflect')).toBeVisible({timeout: 5000})
  await expect(draft).toHaveValue('')
  await page.locator('#reflect').click()
  await expect(draft).toHaveValue(/```lean[\s\S]*```[\s\S]*## 課題/)
  const markdown = (await draft.inputValue()).replace('反射律の練習', '初めての証明') +
    '\n\n<img src=x onerror=alert(1)>\n\n' + '例'.repeat(4000)
  await draft.fill(markdown)
  await page.locator('#save-material').click()
  const list = page.locator('#material-list')
  await expect(list).toContainText('初めての証明', {timeout: 5000})
  await list.selectOption({label: '初めての証明'})
  const view = page.locator('#material-view')
  await expect(view.getByRole('heading', {name: '初めての証明'})).toBeVisible()
  await expect(view.locator('strong')).toHaveText('反射律')
  await expect(view.locator('li code')).toHaveText('skip')
  await expect(view).toContainText('<img src=x onerror=alert(1)>')
  await expect(view.locator('img')).toHaveCount(0)
  await view.getByRole('button', {name: 'エディタに読み込む'}).click()
  expect(await page.evaluate(() => window.leanApp.editor.getValue())).toBe('example : 1 = 1 := by\n  skip')
  await expect(page.locator('#output')).toContainText('⊢ 1 = 1')
  const request = page.waitForRequest('**/lean-web/tutor')
  await page.locator('#question').fill('何を証明するの？')
  await page.locator('#send').click()
  expect((await request).postDataJSON().material).toBe(markdown.slice(0, 4000))
})

test('upload an EPUB and send only the selected excerpt from the mobile material pane', async ({page}) => {
  await page.setViewportSize({width: 375, height: 800})
  await page.locator('#toggle-materials').click()
  await page.locator('#source-file').setInputFiles({
    name: 'sample.epub', mimeType: 'application/epub+zip', buffer: epubFixture('数字 &amp; ' + 'a'.repeat(13000)),
  })
  const preview = page.locator('#source-preview')
  await expect(preview).toContainText(/sample.epub.*文字[\s\S]*数字 & a/, {timeout: 5000})
  expect((await preview.textContent()).length).toBeLessThan(400)
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(375)
  await page.locator('#draft').fill('# 下書き')
  const request = page.waitForRequest('**/lean-web/tutor')
  await page.locator('#consult-send').click()
  const packet = (await request).postDataJSON()
  expect(packet).toMatchObject({question: 'この資料をもとに教材を作る', draft: '# 下書き', mode: 'consult'})
  expect(packet.source).toHaveLength(12000)
  expect(packet.source).toMatch(/^数字 & a/)
  await expect(page.locator('#reflect')).toBeVisible({timeout: 5000})
  await page.locator('#clear-source').click()
  await expect(preview).toBeEmpty()
  await page.locator('#consult-question').fill('さらに簡単に')
  const followUp = page.waitForRequest('**/lean-web/tutor')
  await page.locator('#consult-send').click()
  const next = (await followUp).postDataJSON()
  expect(next.source).toBeUndefined()
  expect(next.history[0].question).toBe(packet.question)
})

test('saving a loaded material updates its revision and reports a later conflict', async ({page}) => {
  await page.locator('#toggle-materials').click()
  const draft = page.locator('#draft')
  const save = page.locator('#save-material')
  const list = page.locator('#material-list')
  const status = page.locator('#material-status')
  await draft.fill('# 初版')
  await save.click()
  await expect(list).toContainText('初版', {timeout: 5000})
  await draft.fill('# 別の下書き')
  await list.selectOption({label: '初版'})
  await expect(page.locator('#material-view')).toContainText('初版')
  await page.locator('#create-material summary').click()
  await expect(draft).toHaveValue('# 初版', {timeout: 2000})
  await draft.fill('# 改訂版')
  const update = page.waitForResponse(r => r.url().endsWith('/materials') && r.request().method() === 'POST')
  await save.click()
  const saved = await (await update).json()
  expect(saved.id).toBe(await list.inputValue())
  await expect(page.locator('#material-view')).toContainText('改訂版', {timeout: 5000})
  const token = await page.locator('meta[name="lean-web-tutor-token"]').getAttribute('content')
  const other = await page.request.post('./materials', {
    headers: {'X-Lean-Web-Tutor-Token': token}, data: {...saved, markdown: '# 別のタブ'},
  })
  expect(other.status()).toBe(200)
  await draft.fill('# 編集中')
  await save.click()
  await expect(status).toContainText('再読み込み', {timeout: 5000})
  await expect(draft).toHaveValue('# 編集中')
})

test('reselecting a material ignores a late response and preserves both drafts', async ({page}) => {
  const material = {id: 'one', title: '教材'}
  const first = Promise.withResolvers()
  const second = Promise.withResolvers()
  const pending = [first, second]
  await page.context().route('**/lean-web/materials', route => route.fulfill({json: {materials: [material]}}))
  await page.context().route('**/lean-web/materials/one', route => pending.shift().resolve(route))
  await page.locator('#toggle-materials').click()
  const list = page.locator('#material-list')
  const draft = page.locator('#draft')
  await expect(list.locator('option[value="one"]')).toHaveCount(1, {timeout: 5000})
  await draft.fill('# 新規の下書き')
  // Await the first change handler after releasing its response, even when it does nothing.
  const firstLoad = list.evaluate(select => {
    select.value = 'one'
    return select.onchange()
  })
  const stale = await first.promise
  await list.selectOption('')
  await list.selectOption('one')
  await (await second.promise).fulfill({json: {...material, markdown: '# 新版'}})
  await expect(draft).toHaveValue('# 新版', {timeout: 5000})
  await page.locator('#create-material summary').click()
  await draft.fill('# 編集中')
  await stale.fulfill({json: {...material, markdown: '# 旧版'}})
  await firstLoad
  await expect(draft).toHaveValue('# 編集中', {timeout: 2000})
  await expect(page.locator('#material-view')).toContainText('新版', {timeout: 2000})
  await list.selectOption('')
  await expect(draft).toHaveValue('# 新規の下書き', {timeout: 2000})
})

test('refresh keeps a pending selection and clears a deleted one', async ({page}) => {
  const detail = Promise.withResolvers()
  let materials = [{id: 'one', title: '教材'}]
  await page.context().route('**/lean-web/materials', route => route.fulfill({json: {materials}}))
  await page.context().route('**/lean-web/materials/one', route => detail.resolve(route))
  const toggle = page.locator('#toggle-materials')
  const list = page.locator('#material-list')
  await toggle.click()
  await list.selectOption('one', {timeout: 5000})
  const route = await detail.promise
  materials = [{id: 'one', title: '更新後'}]
  await toggle.click()
  await toggle.click()
  await expect(list).toContainText('更新後', {timeout: 5000})
  await route.fulfill({json: {...materials[0], markdown: '# 本文'}})
  await expect(list).toHaveValue('one', {timeout: 2000})
  await expect(page.locator('#material-view')).toContainText('本文', {timeout: 5000})
  materials = []
  await toggle.click()
  await toggle.click()
  await expect(list.locator('option')).toHaveCount(1, {timeout: 5000})
  await expect(list.locator('option:checked')).toHaveText('教材を選択', {timeout: 2000})
})

test('a corrected stream supplies the displayed answer, draft and consultation history', async ({page}) => {
  const answer = '最終回答\n```markdown\n# 新しい教材\n```'
  const events = [{type: 'delta', text: '前置き'}, {type: 'replace', text: answer}, {type: 'done'}]
  await page.context().route('**/lean-web/tutor', route => route.fulfill({
    contentType: 'application/x-ndjson',
    body: events.map(event => JSON.stringify(event) + '\n').join(''),
  }))
  await page.locator('#toggle-materials').click()
  await page.locator('#consult-question').fill('教材を作って')
  await page.locator('#consult-send').click()
  await expect(page.locator('#consult-send')).toBeEnabled({timeout: 5000})
  await expect(page.locator('#consult-messages span')).toHaveText(['教材を作って', answer], {timeout: 2000})
  await page.locator('#reflect').click()
  await expect(page.locator('#draft')).toHaveValue('# 新しい教材', {timeout: 2000})
  await page.locator('#consult-question').fill('続きをお願い')
  const followUp = page.waitForRequest('**/lean-web/tutor')
  await page.locator('#consult-send').click()
  expect((await followUp).postDataJSON().history).toEqual([{question: '教材を作って', answer}])
})

test('an unclosed Markdown draft does not block consultation or offer a partial draft', async ({page}) => {
  const answer = '```markdown\n# 前回\n```\n```markdown\n' + '本文\n'.repeat(100_000)
  await page.context().route('**/lean-web/tutor', route => route.fulfill({json: {answer}}))
  await page.locator('#toggle-materials').click()
  await page.locator('#consult-question').fill('下書きを作って')
  await page.locator('#consult-send').click()
  await expect(page.locator('#consult-messages')).toContainText('前回', {timeout: 5000})
  await expect(page.locator('#consult-send')).toBeEnabled({timeout: 5000})
  await expect(page.locator('#reflect')).toBeHidden({timeout: 2000})
})

test('a nested Lean fence cannot close an unfinished Markdown draft', async ({page}) => {
  const markdown = '# 練習\n```lean\n#eval 1\n```'
  let answer = '```markdown\n' + markdown
  await page.context().route('**/lean-web/tutor', route => route.fulfill({json: {answer}}))
  await page.locator('#toggle-materials').click()
  const send = page.locator('#consult-send')
  const reflect = page.locator('#reflect')
  const ask = async () => {
    await page.locator('#consult-question').fill('下書きを作って')
    await send.click()
    await expect(send).toBeEnabled({timeout: 5000})
  }
  await ask()
  await expect(page.locator('#consult-messages')).toContainText('#eval 1')
  await expect(reflect).toBeHidden({timeout: 2000})
  answer += '\n```\n補足\n```lean\n#eval 2\n```'
  await ask()
  await reflect.click({timeout: 5000})
  await expect(page.locator('#draft')).toHaveValue(markdown, {timeout: 2000})
})

async function selectLesson(page) {
  const materials = [
    {id: 'a', title: 'A', markdown: '# A\n```lean\n#eval 1\n```'},
    {id: 'b', title: 'B', markdown: '# B'},
  ]
  await page.context().route('**/lean-web/materials', route => route.fulfill({json: {materials}}))
  for (const material of materials) {
    await page.context().route('**/lean-web/materials/' + material.id, route => route.fulfill({json: material}))
  }
  await page.locator('#toggle-materials').click()
  const list = page.locator('#material-list')
  await list.selectOption('a', {timeout: 5000})
  await expect(page.locator('#draft')).toHaveValue(materials[0].markdown, {timeout: 5000})
  return list
}

test('a late consultation cannot replace the draft of another lesson', async ({page}) => {
  const pending = Promise.withResolvers()
  await page.context().route('**/lean-web/tutor', route => pending.resolve(route))
  const list = await selectLesson(page)
  await page.locator('#create-material summary').click()
  await page.locator('#consult-question').fill('A を改訂')
  await page.locator('#consult-send').click()
  const route = await pending.promise
  expect(route.request().postDataJSON().draft).toContain('# A')
  await list.selectOption('b')
  const draft = page.locator('#draft')
  await expect(draft).toHaveValue('# B', {timeout: 5000})
  await page.locator('#create-material summary').click()
  await draft.fill('# B 編集中')
  await route.fulfill({json: {answer: '```markdown\n# A の改訂案\n```'}})
  await expect(page.locator('#consult-send')).toBeEnabled({timeout: 5000})
  const reflect = page.locator('#reflect')
  await reflect.evaluate(button => button.click())
  await expect(draft).toHaveValue('# B 編集中', {timeout: 2000})
  await expect(reflect).toBeHidden()
})

test('reselecting the same lesson invalidates an already received suggestion', async ({page}) => {
  await page.context().route('**/lean-web/tutor', route =>
    route.fulfill({json: {answer: '```markdown\n# 改訂案\n```'}}))
  const list = await selectLesson(page)
  await page.locator('#create-material summary').click()
  await page.locator('#consult-question').fill('改訂')
  await page.locator('#consult-send').click()
  const reflect = page.locator('#reflect')
  await expect(reflect).toBeVisible({timeout: 5000})
  await list.selectOption('')
  await list.selectOption('a')
  await expect(page.locator('#draft')).toHaveValue(/^# A/, {timeout: 5000})
  await page.locator('#create-material summary').click()
  await expect(reflect).toBeHidden({timeout: 2000})
  await reflect.evaluate(button => button.click())
  await expect(page.locator('#draft')).toHaveValue(/^# A/, {timeout: 2000})
})

async function startSlowFile(page) {
  await page.evaluate(() => {
    const read = File.prototype.text
    File.prototype.text = function () {
      if (this.name !== 'Slow.lean') return read.call(this)
      return new Promise(resolve => { window.finishFile = () => resolve('#eval 0') })
    }
  })
  await page.locator('#open-file').setInputFiles({
    name: 'Slow.lean', mimeType: 'text/plain', buffer: Buffer.from('#eval 0'),
  })
  await page.waitForFunction(() => Boolean(window.finishFile))
}

test('a late file read cannot replace a Lean starter or its edits', async ({page}) => {
  await selectLesson(page)
  await startSlowFile(page)
  await page.getByRole('button', {name: 'エディタに読み込む'}).click()
  await expect(page.locator('#filename')).toHaveText('A.lean', {timeout: 2000})
  await page.keyboard.press('End')
  await page.keyboard.type(' + 2')
  await page.evaluate(() => window.finishFile())
  expect(await page.evaluate(() => window.leanApp.editor.getValue())).toBe('#eval 1 + 2')
  await expect(page.locator('#filename')).toHaveText('A.lean', {timeout: 2000})
})

test('the latest file selection wins when reads finish in reverse order', async ({page}) => {
  await startSlowFile(page)
  await page.locator('#open-file').setInputFiles({
    name: 'Fast.lean', mimeType: 'text/plain', buffer: Buffer.from('#eval 2'),
  })
  await expect(page.locator('#filename')).toHaveText('Fast.lean', {timeout: 2000})
  await page.evaluate(() => window.finishFile())
  expect(await page.evaluate(() => window.leanApp.editor.getValue())).toBe('#eval 2')
  await expect(page.locator('#filename')).toHaveText('Fast.lean', {timeout: 2000})
})
