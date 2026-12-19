import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {copyFileSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {check} from '../checker.mjs'

const ROOT = join(import.meta.dirname, '..')

test('the sample evaluates to 21', async () => {
  const result = await check(readFileSync(join(ROOT, 'Scratch.lean'), 'utf8'), ROOT)
  assert.ok(result.ok, JSON.stringify(result))
  assert.ok(result.messages.some(message => message.text === '21'))
})

test('type mismatch points to the string and disappears after correction', async () => {
  const {ok, messages} = await check('example : Nat := "x"', ROOT)
  assert.equal(ok, false)
  assert.equal(messages.length, 1)
  const [{severity, line, column, text}] = messages
  assert.deepEqual([severity, line, column], ['error', 1, 18])
  assert.match(text, /Type mismatch/)
  assert.deepEqual(await check('example : Nat := 1', ROOT), {ok: true, messages: []})
})

test('unsolved goals are reported', async () => {
  const result = await check('example (n : Nat) : n = n := by\n  skip', ROOT)
  assert.equal(result.ok, false)
  assert.match(result.messages[0].text, /⊢ n = n/)
})

test('imports a Lake library from a project subdirectory', async t => {
  const tmp = mkdtempDisposableSync(join(tmpdir(), 'lean-web-'))
  t.after(() => tmp.remove())
  const root = tmp.path
  copyFileSync(join(ROOT, 'lean-toolchain'), join(root, 'lean-toolchain'))
  writeFileSync(join(root, 'lakefile.toml'), 'name = "sample"\n[[lean_lib]]\nname = "MyLib"\n')
  writeFileSync(join(root, 'MyLib.lean'), 'def myValue : Nat := 42\n')
  const editor = join(root, 'examples')
  mkdirSync(editor)
  execFileSync('lake', ['build', 'MyLib'], {cwd: root})
  const result = await check('import MyLib\n#eval myValue', editor)
  assert.ok(result.ok, JSON.stringify(result))
  assert.equal(result.messages[0].text, '42')
})

test('keeps plain output, skips silent diagnostics and accounts for stderr and exit status', async t => {
  const tmp = mkdtempDisposableSync(join(tmpdir(), 'lean-web-'))
  const path = process.env.PATH
  t.after(() => {
    process.env.PATH = path
    tmp.remove()
  })
  process.env.PATH = tmp.path + ':' + path
  writeFileSync(join(tmp.path, 'lean'), `#!/usr/bin/env node
    if (process.argv.slice(2).join(' ') !== '--json --stdin') process.exit(1)
    const mode = require('node:fs').readFileSync(0, 'utf8')
    console.log(JSON.stringify({severity: 'error', data: 'hidden', isSilent: true}))
    if (mode === 'silent') process.exit(7)
    console.log('plain')
    console.log('{"data":"no severity"}')
    console.log(JSON.stringify({severity: 'warning', data: 'check', pos: {line: 2, column: 0}}))
    console.error('  extra  ')
    process.exitCode = mode === 'fail' ? 2 : 0
  `, {mode: 0o755})
  const plain = (text, severity = 'information') => ({severity, line: null, column: null, text})
  for (const ok of [true, false]) {
    assert.deepEqual(await check(ok ? 'pass' : 'fail', tmp.path), {ok, messages: [
      plain('plain'), plain('{"data":"no severity"}'),
      {severity: 'warning', line: 2, column: 1, text: 'check'},
      plain('extra', ok ? 'information' : 'error'),
    ]})
  }
  assert.deepEqual(await check('silent', tmp.path), {
    ok: false, messages: [plain('Lean exited with status 7', 'error')],
  })
})
