const source = document.querySelector('#source')
const run = document.querySelector('#run')
const status = document.querySelector('#status')
const output = document.querySelector('#output')
const numbers = document.querySelector('#numbers')
const openFile = document.querySelector('#open-file')

let revision = 0
let timer
let activeWorker
let watchdog
let runtime

document.querySelector('#shortcut').textContent = /Mac/.test(navigator.platform) ? '⌘↵' : 'Ctrl+↵'

async function asset(name) {
  const response = await fetch(new URL(name, import.meta.url))
  if (!response.ok) throw new Error(name + ' (HTTP ' + response.status + ')')
  return response
}

async function loadSnapshot() {
  const {bytes, parts} = await (await asset('./runtime/snapshot.json')).json()
  const snapshot = new Uint8Array(new SharedArrayBuffer(bytes))
  let loaded = 0
  await Promise.all(parts.map(async ({name, offset, size}) => {
    const response = await asset('./runtime/' + name)
    const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
    const chunk = new Uint8Array(await new Response(stream).arrayBuffer())
    if (chunk.length !== size) throw new Error('Init データのサイズが一致しません')
    snapshot.set(chunk, offset)
    setStatus('Init を読み込み中 · ' + ++loaded + '/' + parts.length)
  }))
  return snapshot
}

async function loadRuntime() {
  const [wasmUrl, snapshot, library] = await Promise.all([
    asset('./runtime/lean.wasm.gz.bin').then(async res => {
      const binary = await new Response(res.body.pipeThrough(new DecompressionStream('gzip')),
        {headers: {'Content-Type': 'application/wasm'}}).blob()
      return URL.createObjectURL(binary)
    }),
    loadSnapshot(),
    asset('./runtime/library.json').then(res => res.json()),
  ])
  return {wasmUrl, snapshot, library}
}

function setStatus(text, state = '') {
  status.textContent = text
  status.dataset.state = state
}

function render(messages) {
  output.replaceChildren()
  for (const message of messages) {
    const entry = document.createElement('article')
    entry.className = message.severity
    const heading = document.createElement('small')
    heading.textContent = [message.severity, message.line && [message.line, message.column].join(':')].filter(Boolean).join('  ·  ')
    const text = document.createElement('pre')
    text.textContent = message.text
    entry.append(heading, text)
    output.append(entry)
  }
  if (!messages.length) output.textContent = '診断はありません。'
}

function stopWorker() {
  activeWorker?.terminate()
  activeWorker = null
  clearTimeout(watchdog)
}

async function check(id, code) {
  try {
    if (!runtime) {
      setStatus('WASM を読み込み中…')
      runtime = loadRuntime().catch(error => { runtime = null; throw error })
    }
    const assets = await runtime
    if (id !== revision) return
    setStatus('検査中…')
    const worker = new Worker(new URL('./lean-worker.js', import.meta.url))
    activeWorker = worker
    function finish(ok, messages) {
      if (id !== revision) return
      stopWorker()
      render(messages)
      setStatus(ok ? '成功' : '失敗', ok ? 'ok' : 'error')
    }
    worker.onmessage = ({data}) => finish(data.ok, data.messages)
    worker.onerror = event => finish(false, [{text: event.message, severity: 'error'}])
    watchdog = setTimeout(() => finish(false, [{severity: 'error', text: '検査が 120 秒でタイムアウトしました。'}]), 120000)
    worker.postMessage({...assets, source: code})
  } catch (error) {
    if (id !== revision) return
    stopWorker()
    setStatus('起動エラー', 'error')
    output.textContent = String(error)
  }
}

function schedule(delay = 350) {
  const id = ++revision
  clearTimeout(timer)
  stopWorker()
  setStatus('入力待ち…')
  timer = setTimeout(() => check(id, source.value), delay)
}

function updateLines() {
  numbers.textContent = source.value.split('\n').map((_, index) => index + 1).join('\n')
  numbers.scrollTop = source.scrollTop
}

run.addEventListener('click', () => schedule(0))
source.addEventListener('input', () => { updateLines(); schedule() })
source.addEventListener('scroll', () => { numbers.scrollTop = source.scrollTop })
window.addEventListener('keydown', event => {
  if (!run.disabled && (event.metaKey || event.ctrlKey) && event.key === 'Enter') {
    event.preventDefault()
    schedule(0)
  }
})
openFile.addEventListener('change', async () => {
  const file = openFile.files[0]
  if (!file) return
  source.value = await file.text()
  document.querySelector('#filename').textContent = file.name
  openFile.value = ''
  updateLines()
  schedule(0)
})

if (!crossOriginIsolated) {
  setStatus('起動準備中')
  output.textContent = 'HTTPS または localhost で開き、Service Worker を許可してください。'
} else {
  try {
    source.value = await (await asset('./Scratch.lean')).text()
    updateLines()
    source.disabled = run.disabled = openFile.disabled = false
    schedule(0)
  } catch (error) {
    setStatus('読み込みエラー', 'error')
    output.textContent = String(error)
  }
}
