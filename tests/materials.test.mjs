import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {existsSync, mkdtempDisposableSync, readFileSync, symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {createTutorServer} from '../tutor.mjs'
import {epubFixture, pdfFixture, tutorHeaders, web} from './fixtures.mjs'

async function setup(t) {
  const tmp = mkdtempDisposableSync(join(tmpdir(), 'lean-web-'))
  const dir = join(tmp.path, 'materials')
  const previous = process.env.LEAN_WEB_MATERIALS_DIR
  process.env.LEAN_WEB_MATERIALS_DIR = dir
  const server = createTutorServer(web)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    if (previous === undefined) delete process.env.LEAN_WEB_MATERIALS_DIR
    else process.env.LEAN_WEB_MATERIALS_DIR = previous
    tmp.remove()
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  const session = await tutorHeaders(origin)
  const request = (path, body, headers = session) => fetch(origin + path,
    !body ? {} : Buffer.isBuffer(body) ? {method: 'POST', body, headers} :
      {method: 'POST', headers: {...headers, 'Content-Type': 'application/json'}, body: JSON.stringify(body)})
  return {dir, request}
}

test('unauthorized uploads and saves never create the materials directory', async t => {
  const {dir, request} = await setup(t)
  for (const headers of [{}, {'X-Lean-Web-Tutor-Token': '0'.repeat(64)}]) {
    for (const [path, body] of [['/materials', {markdown: '# Test'}], ['/lean-web/extract?name=x.epub', epubFixture()]]) {
      const response = await request(path, body, headers)
      assert.equal(response.status, 401)
      assert.ok((await response.json()).error)
    }
  }
  assert.equal(existsSync(dir), false)
})

test('save, list newest first, open and update Markdown on disk', async t => {
  const {dir, request} = await setup(t)
  assert.deepEqual(await (await request('/materials')).json(), {materials: []})
  const first = await (await request('/materials', {title: '入門', markdown: 'はじめに'})).json()
  assert.match(first.id, /^[a-zA-Z0-9_-]+$/)
  assert.equal(first.title, '入門')
  const markdown = '# 反射律\n\n```lean\nexample : 1 = 1 := by rfl\n```'
  const second = await (await request('/lean-web/materials', {id: 'A_1-b', markdown})).json()
  assert.equal(second.title, '反射律')
  assert.ok(Date.parse(second.updatedAt))
  assert.equal(readFileSync(join(dir, 'A_1-b.md'), 'utf8'), markdown)
  assert.deepEqual(await (await request('/lean-web/materials')).json(), {materials: [second, first]})
  assert.deepEqual(await (await request('/materials/' + first.id)).json(), {...first, markdown: 'はじめに'})
  assert.deepEqual(await (await request('/lean-web/materials/A_1-b')).json(), {...second, markdown})
  const update = {id: second.id, markdown: '# 変更'}
  await request('/materials', update)
  assert.equal((await (await request('/materials/A_1-b')).json()).title, '変更')
  assert.equal((await request('/materials/missing')).status, 404)
})

test('materials reject invalid ids, traversal, symlinks and oversized bodies', async t => {
  const {dir, request} = await setup(t)
  for (const id of ['../x', '', 1, 'a/b', 'a.b', 'a\\b', null]) {
    assert.equal((await request('/materials', {id, markdown: '# test'})).status, 400)
  }
  assert.equal((await request('/materials/..%2Fx')).status, 400)
  assert.equal((await request('/materials', {markdown: 'a'.repeat(1024 * 1024)})).status, 413)
  await request('/materials', {markdown: '# Safe'})
  const outside = join(dir, '..', 'outside')
  writeFileSync(outside, 'private')
  symlinkSync(outside, join(dir, 'escape.md'))
  assert.equal((await request('/materials/escape')).status, 404)
  assert.equal((await request('/materials')).status, 200)
  await request('/materials', {id: 'escape', markdown: '# changed'})
  assert.equal(readFileSync(outside, 'utf8'), 'private')
  symlinkSync(join(dir, '..'), join(dir, 'sources'))
  assert.ok((await request('/extract?name=x.epub', epubFixture())).status >= 400)
})

test('EPUB extracts ordered text, decodes entities and saves a bounded preview', async t => {
  const {dir, request} = await setup(t)
  const result = await (await request('/lean-web/extract?name=..%2Fbook.epub', epubFixture())).json()
  assert.equal(result.name, 'book.epub')
  assert.match(result.text, /第一章 & 二 <Lean>[\s\S]*続き/)
  assert.doesNotMatch(result.text, /hidden|<h1>/)
  assert.equal(result.truncated, false)
  assert.equal(result.chars, result.text.length)
  assert.equal(readFileSync(join(dir, 'sources', result.id + '.txt'), 'utf8'), result.text)
  const long = await (await request('/extract?name=book.epub', epubFixture('a'.repeat(2_100_000)))).json()
  assert.equal(long.truncated, true)
  assert.equal(long.chars, 2_000_000)
  assert.equal(long.text.length, 60_000)
  assert.equal(readFileSync(join(dir, 'sources', long.id + '.txt'), 'utf8').length, long.chars)
  assert.equal((await request('/extract?name=x.zip', epubFixture())).status, 400)
  assert.equal((await request('/extract?name=x.pdf', Buffer.alloc(20 * 1024 * 1024 + 1))).status, 413)
})

test('PDF is extracted with pdftotext', {skip: spawnSync('pdftotext', ['-v']).error?.code === 'ENOENT'}, async t => {
  const {request} = await setup(t)
  const result = await (await request('/extract?name=sample.pdf', pdfFixture())).json()
  assert.match(result.text, /Lean PDF/)
})

test('missing extraction tools are reported by name', async t => {
  const {request} = await setup(t)
  const path = process.env.PATH
  t.after(() => { process.env.PATH = path })
  process.env.PATH = ''
  for (const [ext, command] of [['pdf', 'pdftotext'], ['epub', 'unzip']]) {
    const response = await request('/extract?name=book.' + ext, Buffer.from('input'))
    assert.equal(response.status, 500)
    const {error} = await response.json()
    assert.ok(error.includes(command) && error.includes('PATH'))
  }
})
