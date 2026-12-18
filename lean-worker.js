// Each revision gets a fresh Lean CLI, sharing the WASM binary and Init image.
importScripts('./runtime/fflate.js')

function mountLibrary(fs, index) {
  const packs = new Map()
  const dirs = new Set(['/lib/lean'])
  function pack(number) {
    if (!packs.has(number)) {
      // Lean reads its virtual filesystem synchronously. This only blocks its worker.
      const xhr = new XMLHttpRequest()
      xhr.open('GET', new URL('./runtime/lib-' + number + '.gz.bin', self.location.href), false)
      xhr.responseType = 'arraybuffer'
      xhr.send()
      if (xhr.status !== 200) throw new Error('ライブラリの読み込みに失敗しました: ' + xhr.status)
      packs.set(number, fflate.gunzipSync(new Uint8Array(xhr.response)))
    }
    return packs.get(number)
  }
  for (const [name, [number, offset, size]] of Object.entries(index)) {
    const parts = name.split('/')
    const file = parts.pop()
    let dir = '/lib/lean'
    for (const part of parts) {
      dir += '/' + part
      if (!dirs.has(dir)) {
        fs.mkdir(dir)
        dirs.add(dir)
      }
    }
    const node = fs.create(dir + '/' + file, 0o444)
    node.usedBytes = size
    Object.defineProperty(node, 'contents', {get: () => pack(number).subarray(offset, offset + size)})
  }
}

self.onmessage = ({data: {wasmUrl, snapshot, library, source}}) => {
  const messages = []
  function record(line, severity) {
    if (!line || /^\s*\[(?:DEBUG(?:\]|:)|WASM DEBUG\]|PROFILE\])/.test(line)) return
    let diagnostic
    try { diagnostic = JSON.parse(line) } catch { /* Lean can also print plain text. */ }
    if (diagnostic && diagnostic.severity && typeof diagnostic.data === 'string') {
      if (!diagnostic.isSilent) messages.push({
        text: diagnostic.data, severity: diagnostic.severity,
        line: diagnostic.pos?.line, column: diagnostic.pos ? diagnostic.pos.column + 1 : null,
      })
    } else {
      messages.push({text: line, severity})
    }
  }
  const glue = new URL('./runtime/lean.js', self.location.href).href
  self.Module = {
    arguments: ['--json', '--incr-load=/init.snap', '/Scratch.lean'],
    mainScriptUrlOrBlob: glue,
    locateFile: name => name.endsWith('.wasm') ? wasmUrl : new URL(name, glue).href,
    print: line => record(line, 'information'),
    printErr: line => record(line, 'error'),
    preRun: [() => {
      const fs = Module.FS
      fs.mkdir('/lib')
      fs.mkdir('/lib/lean')
      Module.ENV.LEAN_PATH = '/lib/lean'
      mountLibrary(fs, library)
      fs.writeFile('/init.snap', snapshot, {canOwn: true})
      fs.writeFile('/init.snap.deps', '[]')
      fs.writeFile('/Scratch.lean', source)
    }],
    onExit(code) { self.postMessage({ok: code === 0, messages}) },
    onAbort(reason) { self.postMessage({ok: false, messages: [{severity: 'error', text: String(reason)}]}) },
  }
  importScripts(glue)
}
