import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, symlinkSync, utimesSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join, relative} from 'node:path'
import {test} from 'node:test'
import {strToU8, zipSync} from 'fflate'
import {createTutorServer} from '../tutor.mjs'
import {epubFixture, pdfFixture, tutorHeaders, web} from './fixtures.mjs'

function setDirectory(t, dir) {
  const previous = process.env.LEAN_WEB_MATERIALS_DIR
  if (dir === undefined) delete process.env.LEAN_WEB_MATERIALS_DIR
  else process.env.LEAN_WEB_MATERIALS_DIR = dir
  t.after(() => {
    if (previous === undefined) delete process.env.LEAN_WEB_MATERIALS_DIR
    else process.env.LEAN_WEB_MATERIALS_DIR = previous
  })
}

test('the tutor refuses materials under dist even with a separate static root', t => {
  const dist = join(import.meta.dirname, '..', 'dist')
  setDirectory(t, relative(process.cwd(), dist) + '/lean-web/../lean-web/private')
  assert.throws(() => createTutorServer(), /LEAN_WEB_MATERIALS_DIR/)
  assert.throws(() => createTutorServer(web), /LEAN_WEB_MATERIALS_DIR/)
  process.env.LEAN_WEB_MATERIALS_DIR = dist
  assert.throws(() => createTutorServer(), /LEAN_WEB_MATERIALS_DIR/)
})

test('the tutor refuses static directories through aliases, including missing descendants', t => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'lean-web-'))
  const root = join(tmp.path, 'public')
  const alias = join(tmp.path, 'alias')
  mkdirSync(root)
  symlinkSync(root, alias)
  setDirectory(t, join(alias, 'new', 'materials'))
  assert.throws(() => createTutorServer(root), /LEAN_WEB_MATERIALS_DIR/)
  assert.equal(existsSync(join(root, 'new')), false)
  process.env.LEAN_WEB_MATERIALS_DIR = root
  assert.throws(() => createTutorServer(alias), /LEAN_WEB_MATERIALS_DIR/)
  mkdirSync(join(root, 'sub'))
  symlinkSync(join(root, 'sub'), join(tmp.path, 'link'))
  process.env.LEAN_WEB_MATERIALS_DIR = join(tmp.path, 'link') + '/../private'
  assert.throws(() => createTutorServer(root), /LEAN_WEB_MATERIALS_DIR/)
})

test('the default store and a sibling of the static root are allowed', t => {
  setDirectory(t, undefined)
  assert.doesNotThrow(() => createTutorServer())
  process.env.LEAN_WEB_MATERIALS_DIR = web + '-private'
  assert.doesNotThrow(() => createTutorServer(web))
})

async function setup(t) {
  const tmp = mkdtempDisposableSync(join(tmpdir(), 'lean-web-'))
  const dir = join(tmp.path, 'materials')
  setDirectory(t, dir)
  const server = createTutorServer(web)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    tmp.remove()
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  const session = await tutorHeaders(origin)
  const request = (path, body, headers = session, signal) => fetch(origin + path,
    !body ? {headers} : Buffer.isBuffer(body) ? {method: 'POST', body, headers, signal} :
      {method: 'POST', headers: {...headers, 'Content-Type': 'application/json'}, body: JSON.stringify(body)})
  return {dir, request}
}

test('unauthorized reads, uploads and saves never create the materials directory', async t => {
  const {dir, request} = await setup(t)
  for (const headers of [{}, {'X-Lean-Web-Tutor-Token': '0'.repeat(64)}]) {
    for (const [path, body] of [
      ['/materials'], ['/lean-web/materials/id'], ['/materials', {markdown: '# Test'}],
      ['/lean-web/extract?name=x.epub', epubFixture()],
    ]) {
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
  for (const [material, time] of [[first, new Date('2026-01-01')], [second, new Date('2026-01-02')]]) {
    utimesSync(join(dir, material.id + '.md'), time, time)
    material.updatedAt = time.toISOString()
  }
  assert.deepEqual(await (await request('/lean-web/materials')).json(), {materials: [second, first]})
  assert.deepEqual(await (await request('/materials/' + first.id)).json(), {...first, markdown: 'はじめに'})
  assert.deepEqual(await (await request('/lean-web/materials/A_1-b')).json(), {...second, markdown})
  const update = {id: second.id, updatedAt: second.updatedAt, markdown: '# 変更'}
  const saved = await (await request('/materials', update)).json()
  assert.equal(saved.title, '変更')
  assert.deepEqual(await (await request('/materials/A_1-b')).json(), {...saved, markdown: update.markdown})
  assert.equal((await request('/materials/missing')).status, 404)
})

test('material titles ignore headings inside fences and retain the supplied fallback', async t => {
  const {request} = await setup(t)
  for (const heading of ['# 本物', '']) {
    const markdown = '```sh\n# Example output\n```\n' + heading
    const saved = await (await request('/materials', {title: '代替', markdown})).json()
    assert.equal(saved.title, heading ? '本物' : '代替')
    assert.deepEqual(await (await request('/materials/' + saved.id)).json(), {...saved, markdown})
  }
})

test('missing, stale and concurrent revisions cannot overwrite a material', async t => {
  const {request} = await setup(t)
  const {id, updatedAt} = await (await request('/materials', {markdown: '# 初版'})).json()
  const update = {id, markdown: '# 競合'}
  assert.equal((await request('/materials', update)).status, 409)
  const saves = await Promise.all(['# A', '# B'].map(markdown => request('/materials', {id, updatedAt, markdown})))
  assert.deepEqual(saves.map(r => r.status).sort(), [200, 409])
  const saved = await saves.find(r => r.ok).json()
  assert.notEqual(saved.updatedAt, updatedAt)
  const stale = await request('/materials', {...update, updatedAt})
  assert.equal(stale.status, 409)
  assert.match((await stale.json()).error, /再読み込み/)
  assert.deepEqual(await (await request('/materials/' + id)).json(), {...saved, markdown: '# ' + saved.title})
})

async function pauseWriter(t, dir, base) {
  // Pause the other process at rename so the server races a fully prepared save.
  const writer = spawn(process.execPath, ['--input-type=module', '-e', `
    import {once} from 'node:events'
    import fs from 'node:fs/promises'
    import {syncBuiltinESMExports} from 'node:module'
    import {saveMaterial} from './materials.mjs'
    const rename = fs.rename
    fs.rename = async (...args) => {
      if (!args[1].endsWith('.md')) return rename(...args)
      process.send('ready')
      await once(process, 'message')
      return rename(...args)
    }
    syncBuiltinESMExports()
    await saveMaterial(process.argv[1], JSON.parse(process.argv[2]))
  `, dir, JSON.stringify({...base, markdown: '# A'})], {
    cwd: join(import.meta.dirname, '..'), stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  })
  t.after(() => writer.kill())
  await once(writer, 'message')
  return writer
}

test('a second process cannot publish the same material revision', {timeout: 5000}, async t => {
  const {dir, request} = await setup(t)
  const base = await (await request('/materials', {markdown: '# 初版'})).json()
  const writer = await pauseWriter(t, dir, base)
  const other = await request('/materials', {...base, markdown: '# B'})
  const closed = once(writer, 'close')
  writer.send('continue')
  assert.deepEqual(await closed, [0, null])
  assert.equal(other.status, 409)
  const saved = await (await request('/materials/' + base.id)).json()
  assert.equal(saved.markdown, '# A')
  assert.notEqual(saved.updatedAt, base.updatedAt)
})

test('a killed writer releases its reservation for exactly one retry', {timeout: 5000}, async t => {
  const {dir, request} = await setup(t)
  const base = await (await request('/materials', {markdown: '# 初版'})).json()
  const writer = await pauseWriter(t, dir, base)
  const closed = once(writer, 'close')
  writer.kill('SIGKILL')
  assert.deepEqual(await closed, [null, 'SIGKILL'])
  const saves = await Promise.all(['# B', '# C'].map(markdown => request('/materials', {...base, markdown})))
  assert.deepEqual(saves.map(r => r.status).sort(), [200, 409])
  const saved = await saves.find(r => r.ok).json()
  assert.equal(readFileSync(join(dir, base.id + '.md'), 'utf8'), '# ' + saved.title)
  assert.notEqual(saved.updatedAt, base.updatedAt)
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

test('EPUB handles repeated unclosed tags, comments and script/style in bounded time', {timeout: 4000}, async t => {
  const {request} = await setup(t)
  const html = '<!--hidden--><STYLE>hidden</STYLE><script>hidden</script><p>Hello  &amp; &#x2200;</p>' +
    '<script>'.repeat(50_000) + '<style>'.repeat(50_000) + '<!--'.repeat(50_000) + '<p '.repeat(50_000)
  const book = Buffer.from(zipSync({'chapter.html': strToU8(html)}))
  const result = await (await request('/extract?name=test.epub', book)).json()
  assert.ok(result.text.startsWith('Hello & ∀\n<!--'))
  assert.equal(result.chars, 'Hello & ∀\n'.length + 50_000 * 7 - 1)
})

test('EPUB follows the spine and falls back to filename order without a readable package', async t => {
  const {request} = await setup(t)
  const upload = spine => request('/extract?name=test.epub', epubFixture('先頭', spine))
  for (const [spine, expected] of [[['two', 'ten'], '先頭\n\n続き'], [['ten'], '続き'], [null, '続き\n\n先頭']]) {
    assert.equal((await (await upload(spine)).json()).text, expected)
  }
  assert.equal((await upload(Array(4097).fill('ten'))).status, 413)
})

test('EPUB fallback counts only body documents toward the 4096 limit', async t => {
  const {request} = await setup(t)
  const files = {'book.opf': strToU8('<package>metadata</package>')}
  // Reach the text limit in the first chapter to avoid starting unzip 4096 times.
  files['chapter0.xhtml'] = strToU8('本文' + 'a'.repeat(2_000_000))
  for (let i = 1; i < 4096; i++) files['chapter' + i + '.xhtml'] = strToU8('x')
  const upload = () => request('/extract?name=test.epub', Buffer.from(zipSync(files, {level: 0})))
  const response = await upload()
  assert.equal(response.status, 200)
  assert.match((await response.json()).text, /^本文/)
  files['extra.xhtml'] = strToU8('x')
  assert.equal((await upload()).status, 413)
})

test('two extracts occupy both slots until disconnect terminates their tools', {timeout: 8000}, async t => {
  const {request, dir} = await setup(t)
  const monitor = createServer()
  monitor.listen(0, '127.0.0.1')
  await once(monitor, 'listening')
  const path = process.env.PATH
  const controller = new AbortController()
  t.after(() => {
    controller.abort()
    monitor.close()
    process.env.PATH = path
  })
  writeFileSync(join(dir, '..', 'pdftotext'), `#!/usr/bin/env node
    if (require('node:fs').readFileSync('book.pdf', 'utf8') === 'quick') console.log('ok')
    else {
      require('node:net').connect(${monitor.address().port}, '127.0.0.1')
      setTimeout(() => process.exit(1), 10000)
    }
  `, {mode: 0o755})
  process.env.PATH = join(dir, '..') + ':' + path
  const extract = name => request('/extract?name=x.pdf', Buffer.from(name), undefined, controller.signal)
  const pending = []
  for (let i = 0; i < 2; i++) {
    const connected = once(monitor, 'connection')
    pending.push(assert.rejects(extract('slow'), {name: 'AbortError'}))
    const [socket] = await connected
    pending.push(once(socket, 'close'))
  }
  const excess = await request('/extract?name=x.pdf', Buffer.from('quick'))
  controller.abort()
  assert.equal(excess.status, 429)
  assert.match((await excess.json()).error, /同時.*2/)
  await Promise.all(pending)
  // The subprocess can exit before the server finishes removing its workspace.
  await t.waitFor(async () => {
    const response = await request('/extract?name=x.pdf', Buffer.from('quick'))
    assert.equal(response.status, 200)
  }, {timeout: 3000})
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
