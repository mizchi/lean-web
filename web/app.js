import {createEditor, marker, setMarkers} from './editor.js'
import {setupTutor} from './tutor.js'
import {setupMaterials} from './materials.js'
import {tutorAvailable, tutorRequired} from './session.js'

const editor = createEditor(document.querySelector('#source'))
const run = document.querySelector('#run')
const status = document.querySelector('#status')
const output = document.querySelector('#output')
const openFile = document.querySelector('#open-file')

let revision = 0
let sourceGeneration = 0
let diagnostics = []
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
  diagnostics = messages.map(({severity, line = null, column = null, text}) => ({severity, line, column, text}))
  output.replaceChildren()
  const markers = []
  for (const message of messages) {
    const range = marker(editor.getModel(), message)
    const entry = document.createElement(range ? 'button' : 'article')
    if (range) {
      markers.push(range)
      entry.onclick = () => {
        const lineNumber = range.startLineNumber
        editor.setPosition({lineNumber, column: range.startColumn})
        editor.revealLineInCenter(lineNumber)
        editor.focus()
      }
    }
    entry.className = message.severity
    const heading = document.createElement('small')
    heading.textContent = [message.severity, message.line && [message.line, message.column].join(':')].filter(Boolean).join('  ·  ')
    const text = document.createElement('pre')
    text.textContent = message.text
    entry.append(heading, text)
    output.append(entry)
  }
  setMarkers(editor.getModel(), markers)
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
  if (diagnostics.length) {
    diagnostics = []
    setMarkers(editor.getModel(), [])
    output.replaceChildren()
  }
  setStatus('入力待ち…')
  timer = setTimeout(() => check(id, editor.getValue()), delay)
}

/** @param {string | Promise<string>} source */
async function openSource(name, source) {
  const generation = ++sourceGeneration
  const doc = typeof source === 'string' ? source : await source
  if (generation !== sourceGeneration) return
  editor.setValue(doc)
  editor.updateOptions({ariaLabel: name})
  editor.setPosition({lineNumber: 1, column: 1})
  editor.setScrollPosition({scrollTop: 0, scrollLeft: 0})
  document.querySelector('#filename').textContent = name
  schedule(0)
}

function tutorContext() {
  const model = editor.getModel()
  const {lineNumber: line, column} = editor.getPosition()
  let first = line
  while (first > 0 && !/^\s*(theorem|lemma|def|example|instance|abbrev)\b/.test(model.getLineContent(first))) first--
  if (!first) first = Math.max(1, line - 5)
  const last = Math.min(model.getLineCount(), line + 3)
  let goal = null
  let distance = Infinity
  for (const message of diagnostics) {
    if (message.line == null || !['warning', 'error'].includes(message.severity) ||
        !/\bunsolved goals\b|⊢/i.test(message.text)) continue
    const delta = Math.abs(message.line - line)
    if (delta < distance) {
      distance = delta
      goal = message.text
    }
  }
  return {
    filename: document.querySelector('#filename').textContent, revision,
    cursor: {line, column: Array.from(model.getLineContent(line).slice(0, column - 1)).length + 1},
    selection: model.getValueInRange(editor.getSelection()),
    excerpt: model.getValueInRange({
      startLineNumber: first, startColumn: 1, endLineNumber: last, endColumn: model.getLineMaxColumn(last),
    }),
    diagnostics, goal,
  }
}

function setupPanes() {
  const compact = matchMedia('(max-width: 740px)')
  const single = matchMedia('(max-width: 1100px)')
  const tutor = document.querySelector('#tutor')
  const materials = document.querySelector('#materials')
  let stopMic, refresh
  if (tutorAvailable) {
    const study = setupMaterials((name, doc) => {
      openSource(name, doc)
      editor.focus()
    })
    refresh = study.refresh
    stopMic = setupTutor(editor, () => ({...tutorContext(), material: study.getMaterial()}))
  } else {
    for (const control of document.querySelectorAll('.pane :is(select, textarea, input, button:not(.close))')) {
      control.disabled = true
    }
    document.querySelector('#messages').textContent = tutorRequired
    document.querySelector('#create-material').open = false
    document.querySelector('#material-status').textContent = tutorRequired
  }

  function setOpen(pane, open) {
    pane.hidden = !open
    document.querySelector('#toggle-' + pane.id).setAttribute('aria-expanded', String(open))
    if (pane === tutor && !open) stopMic?.()
    if (pane === materials && open) refresh?.()
  }
  for (const pane of [tutor, materials]) {
    const toggle = document.querySelector('#toggle-' + pane.id)
    toggle.disabled = false
    toggle.onclick = () => {
      if (pane.hidden && single.matches) setOpen(pane === tutor ? materials : tutor, false)
      setOpen(pane, pane.hidden)
      if (pane.hidden) editor.focus()
      else if (!tutorAvailable) pane.querySelector('.close').focus()
      else pane.querySelector(pane === tutor ? 'textarea' : '#material-list').focus()
    }
    document.querySelector('#close-' + pane.id).onclick = toggle.onclick
  }
  single.onchange = () => {
    if (single.matches && !materials.hidden) setOpen(tutor, false)
  }
  if (!compact.matches) setOpen(tutor, true)
  editor.onDidFocusEditorText(() => {
    if (compact.matches) {
      setOpen(tutor, false)
      setOpen(materials, false)
    }
  })
}

editor.onDidChangeModelContent(() => schedule())
run.addEventListener('click', () => schedule(0))
window.addEventListener('keydown', event => {
  if (!run.disabled && (event.metaKey || event.ctrlKey) && event.key === 'Enter') {
    event.preventDefault()
    event.stopPropagation()
    schedule(0)
  }
}, true)
openFile.addEventListener('change', async () => {
  const file = openFile.files[0]
  if (!file) return
  openFile.value = ''
  await openSource(file.name, file.text())
})

if (!crossOriginIsolated) {
  setStatus('起動準備中')
  output.textContent = 'HTTPS または localhost で開き、Service Worker を許可してください。'
} else {
  try {
    await openSource('Scratch.lean', asset('./Scratch.lean').then(response => response.text()))
    run.disabled = openFile.disabled = false
    setupPanes()
    window.leanApp = {editor, openSource}
  } catch (error) {
    setStatus('読み込みエラー', 'error')
    output.textContent = String(error)
  }
}
