// Assemble the GitHub Pages project directory and its matching Lean runtime.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {
  closeSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync,
  readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import {basename, join} from 'node:path'
import {parseArgs} from 'node:util'
import {gunzipSync, gzipSync} from 'node:zlib'
import {resolvePaths} from '../paths.mjs'

const ROOT = join(import.meta.dirname, '..')
const CACHE = join(ROOT, '.cache')
// just tutor builds before starting the server. Reject an unsafe store before swapping sites.
const {dist: DIST} = resolvePaths()
const SITE = join(DIST, 'lean-web')
const LEAN = '62b6a2291302d4bbeace37642a066b7510d0145c'
const MIRROR = 'a8aed095534e67061e2626b94e8e69193099091d'
const RECIPE = 'fb896a60f96a452cbf477aef31dcfbbff3c78f8b'
const SNAPSHOT_SHA = 'd91cda15128ac8df3611bd43fa36ff0bd866924c3522521a80d43fc19d1ff7c9'
const WASM_SHA = '08d3ae8ee5dec8bae165ad5102e604eca016d74d2303e0b5748690df679a764e'
const GLUE_SHA = '63aa7b004435f3d90cf19d7c3b3e3284726701ea06da8bc70b015125e1a38b24'
const LINKKIT_SHA = '1d8345533bd03b8cb72fee36d4ca2c084315414e9561a1d055680af6dc1d2c90'
const MiB = 1024 * 1024

function run(command, ...args) {
  execFileSync(command, args, {cwd: ROOT, stdio: 'inherit'})
}

function removeTempDir(tmp) {
  // A freshly renamed tree can still report ENOTEMPTY. Retry the whole walk.
  const retryDelay = 50
  let cause
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, retryDelay)
    try {
      rmSync(tmp, {recursive: true, force: true, maxRetries: 3, retryDelay})
    } catch (error) {
      cause = error
    }
    if (!existsSync(tmp)) return
  }
  throw new Error(`Failed to clean up temporary directory ${tmp}`, {cause})
}

function withTempDir(parent, action) {
  const tmp = mkdtempSync(join(parent, '.build-'))
  try {
    action(tmp)
  } finally {
    removeTempDir(tmp)
  }
}

function checkout(repo, revision, paths) {
  const target = join(CACHE, revision)
  const git = (...args) => run('git', '-C', target, ...args)
  if (!existsSync(join(target, '.git'))) run('git', 'init', '-q', target)
  // The relink recipe requires a clean working tree.
  const marker = join(target, '.git', 'lean-web-ready')
  if (!existsSync(marker)) {
    git('sparse-checkout', 'set', '--skip-checks', ...paths)
    git('fetch', '--quiet', '--depth=1', '--filter=blob:none', `https://github.com/${repo}.git`, revision)
    git('checkout', '--quiet', '--detach', revision)
    writeFileSync(marker, '')
  }
  return target
}

// Consumers finish with each chunk before the next read reuses the buffer.
function* chunks(path, size) {
  const buffer = Buffer.allocUnsafe(size)
  const fd = openSync(path, 'r')
  try {
    while (true) {
      let length = 0
      while (length < size) {
        const count = readSync(fd, buffer, length, size - length)
        if (!count) break
        length += count
      }
      if (!length) return
      yield buffer.subarray(0, length)
    }
  } finally {
    closeSync(fd)
  }
}

function verified(path, digest) {
  const hash = createHash('sha256')
  for (const chunk of chunks(path, MiB)) hash.update(chunk)
  if (hash.digest('hex') !== digest) throw new Error(`Unexpected SHA-256 for ${basename(path)}`)
  return path
}

function download(name, url, digest) {
  const target = join(CACHE, name)
  if (existsSync(target)) return verified(target, digest)
  withTempDir(CACHE, tmp => {
    const partial = join(tmp, name)
    run('curl', '-fLsS', '--retry', '3', '-o', partial, url)
    renameSync(verified(partial, digest), target)
  })
  return target
}

function relink(recipe) {
  const archive = download('linkkit.tar.gz',
    'https://github.com/cauli/lean4/releases/download/browser-62b6a22-compact1/linkkit-62b6a22.tar.gz',
    LINKKIT_SHA)
  withTempDir(CACHE, tmp => {
    run('tar', 'xzf', archive, '-C', tmp)
    const out = join(tmp, 'linked')
    run('python3', join(recipe, 'docker-wasm/relink-desktop-release.py'), join(tmp, 'linkkit'), out)
    const target = join(CACHE, 'linked')
    mkdirSync(target, {recursive: true})
    for (const name of ['lean.js', 'lean.wasm']) copyFileSync(join(out, name), join(target, name))
  })
}

function writeGzip(path, data, level) {
  const gzip = gzipSync(data, {level})
  // zlib writes mtime=0. Keep the OS byte platform-independent too.
  gzip[9] = 255
  writeFileSync(path, gzip)
}

// Sort by path component so Foo/Bar precedes Foo.olean in the library index.
function* extraLibraries(base, prefix = '') {
  for (const entry of readdirSync(join(base, prefix)).sort()) {
    const name = prefix + entry
    const path = join(base, name)
    if (entry.endsWith('.gz')) {
      if (/\.(olean|ir|ir\.sig)\.gz$/.test(entry)) yield [name.slice(0, -3), gunzipSync(readFileSync(path))]
    } else if (statSync(path).isDirectory()) {
      yield* extraLibraries(base, name + '/')
    }
  }
}

function* libraryFiles(mirror) {
  const core = join(mirror, 'lean-wasm')
  const manifest = JSON.parse(readFileSync(join(core, 'core-layer.json'), 'utf8'))
  if (manifest.leanCommit !== LEAN) throw new Error('Core libraries do not match the Lean runtime')
  for (const pack of manifest.packs) {
    const data = gunzipSync(readFileSync(join(core, 'core-lib', pack.file)))
    for (const {path, offset, bytes} of pack.entries) {
      yield [path, data.subarray(offset, offset + bytes)]
    }
  }
  yield* extraLibraries(join(mirror, 'lean-lib'))
}

function packLibraries(mirror, destination) {
  /** @type {Record<string, [pack: number, offset: number, bytes: number]>} */
  const index = {}
  const buffers = []
  let size = 0
  let number = 0
  function flush() {
    writeGzip(join(destination, `lib-${number}.gz.bin`), Buffer.concat(buffers, size), 1)
    number++
    buffers.length = 0
    size = 0
  }
  for (const [name, data] of libraryFiles(mirror)) {
    if (size && size + data.length > 8 * MiB) flush()
    index[name] = [number, size, data.length]
    buffers.push(data)
    size += data.length
  }
  if (size) flush()
  writeFileSync(join(destination, 'library.json'), JSON.stringify(index))
}

function writeRuntime(mirror, runtime) {
  const linked = join(CACHE, 'linked')
  const hasLinked = existsSync(join(linked, 'lean.wasm'))
  const source = hasLinked ? linked : join(mirror, 'lean-wasm')
  copyFileSync(verified(join(source, 'lean.js'), GLUE_SHA), join(runtime, 'lean.js'))
  const binary = join(runtime, 'lean.wasm.gz.bin')
  if (hasLinked) {
    writeGzip(binary, readFileSync(verified(join(linked, 'lean.wasm'), WASM_SHA)), 6)
  } else {
    const wasm = join(source, 'lean.wasm.gz')
    const digest = createHash('sha256').update(gunzipSync(readFileSync(wasm))).digest('hex')
    if (digest !== WASM_SHA) throw new Error('WASM does not match the release')
    copyFileSync(wasm, binary)
  }

  const snapshot = download('init.snap',
    `https://lean.cau.li/lean-wasm/snapshots/init.snap?v=${LEAN}-dlsym1-compact1`, SNAPSHOT_SHA)
  const parts = []
  let offset = 0
  for (const data of chunks(snapshot, 16 * MiB)) {
    const name = `init-${parts.length}.gz.bin`
    writeGzip(join(runtime, name), data, 6)
    parts.push({name, offset, size: data.length})
    offset += data.length
  }
  // Preserve the original snapshot manifest's separator spacing.
  const manifest = JSON.stringify({bytes: offset, parts}).replace(/[:,]/g, '$& ')
  writeFileSync(join(runtime, 'snapshot.json'), manifest)
  packLibraries(mirror, runtime)
}

function assemble(site, doLink) {
  mkdirSync(CACHE, {recursive: true})
  const mirror = checkout('live-codes/browser-lean', MIRROR, ['public/lean-wasm', 'public/lean-lib'])
  const recipe = checkout('cauli/lean4', RECIPE, ['docker-wasm', 'src/emscripten-exports.txt', 'src/wasm-dlsym.js'])
  if (doLink) relink(recipe)
  const runtime = join(site, 'runtime')
  mkdirSync(runtime, {recursive: true})
  writeRuntime(join(mirror, 'public'), runtime)

  const modules = join(ROOT, 'node_modules')
  cpSync(join(ROOT, 'web'), site, {recursive: true})
  copyFileSync(join(ROOT, 'Scratch.lean'), join(site, 'Scratch.lean'))
  copyFileSync(join(modules, 'coi-serviceworker/coi-serviceworker.min.js'), join(site, 'coi.js'))
  copyFileSync(join(modules, 'fflate/umd/index.js'), join(runtime, 'fflate.js'))
  const notices = join(site, 'licenses')
  mkdirSync(notices, {recursive: true})
  run('node', 'scripts/bundle-editor.mjs', site)
  for (const [src, name] of [
    [join(recipe, 'LICENSE'), 'Lean.txt'], [join(recipe, 'LICENSES'), 'Lean-third-party.txt'],
    [join(modules, 'fflate/LICENSE'), 'fflate.txt'], [join(modules, 'coi-serviceworker/LICENSE'), 'coi.txt'],
  ]) copyFileSync(src, join(notices, name))
  writeFileSync(join(site, '.nojekyll'), '')
}

const {values} = parseArgs({options: {relink: {type: 'boolean'}}})
mkdirSync(DIST, {recursive: true})
withTempDir(DIST, tmp => {
  const stage = join(tmp, 'next')
  const previous = join(tmp, 'previous')
  assemble(stage, values.relink)
  if (existsSync(SITE)) renameSync(SITE, previous)
  try {
    renameSync(stage, SITE)
  } catch (error) {
    if (existsSync(previous)) renameSync(previous, SITE)
    throw error
  }
})
console.log(`Built ${SITE}`)
