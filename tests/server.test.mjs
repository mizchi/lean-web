import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:net'
import {createInterface} from 'node:readline'
import {test} from 'node:test'

async function start(t, script, ...args) {
  const child = spawn(process.execPath, [script, ...args], {stdio: ['ignore', 'pipe', 'inherit']})
  t.after(() => child.kill())
  for await (const url of createInterface({input: child.stdout})) {
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/lean-web\/$/)
    const response = await fetch(url)
    assert.equal(response.status, 200)
    assert.match(await response.text(), /<title>Lean Playground<\/title>/)
    return Number(new URL(url).port)
  }
  assert.fail(`${script} exited without printing its URL`)
}

for (const script of ['tutor.mjs', 'serve.mjs']) {
  test(`${script} prints a working URL on a free port by default`, {timeout: 5000}, async t => {
    const port = await start(t, script)
    assert.notEqual(port, 8741)
    assert.notEqual(await start(t, script), port)
  })

  test(`${script} prints and serves on the requested port`, {timeout: 5000}, async t => {
    const probe = createServer()
    probe.listen(0, '127.0.0.1')
    await once(probe, 'listening')
    const {port} = probe.address()
    probe.close()
    assert.equal(await start(t, script, String(port)), port)
  })
}
