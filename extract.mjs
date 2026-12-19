import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {mkdtempDisposable, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {basename, extname, join, posix} from 'node:path'
import {promisify} from 'node:util'
import {ensureDirectory, RequestError} from './materials.mjs'

const run = promisify(execFile)
const MAX_CHARS = 2_000_000
const MAX_DOCUMENTS = 4096
const entities = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ',
  ndash: '–', mdash: '—', hellip: '…', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’',
  copy: '©', times: '×', le: '≤', ge: '≥', rarr: '→', forall: '∀', exist: '∃',
}

function stripBlocks(text, openings) {
  const endings = {comment: /-->/g, script: /<\/script>/gi, style: /<\/style>/gi}
  const parts = []
  let start = 0
  for (let match; (match = openings.exec(text));) {
    const kind = match[1]?.toLowerCase() ?? 'comment'
    const end = endings[kind]
    if (!end) continue
    end.lastIndex = openings.lastIndex
    if (!end.test(text)) {
      // No later opener of this kind can close either. Scan this suffix only once.
      endings[kind] = null
      continue
    }
    parts.push(text.slice(start, match.index))
    start = openings.lastIndex = end.lastIndex
  }
  return parts.join('') + text.slice(start)
}

function plainText(html) {
  return stripBlocks(html, /<!--|<(script|style)\b[^<>]*>/gi)
    .replace(/<\/?(?:p|div|br|li|h[1-6]|tr|section|body)\b[^<>]*>/gi, '\n')
    .replace(/<[^<>]*>/g, '')
    .replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (entity, key) => {
      if (key[0] !== '#') return Object.hasOwn(entities, key) ? entities[key] : entity
      const n = Number(key.slice(1).replace(/^x/i, '0x'))
      return n <= 0x10ffff ? String.fromCodePoint(n) : entity
    })
    .replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
}

async function extractOutput(command, args, {cwd, signal}, convert = text => text) {
  signal?.throwIfAborted()
  try {
    const {stdout} = await run(command, args, {cwd, signal, timeout: 30_000, maxBuffer: 32 * 1024 * 1024})
    return convert(stdout)
  } catch (error) {
    signal?.throwIfAborted()
    // Highly compressed books can exceed the child buffer before we truncate the text.
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' && args[0] !== '-Z1') {
      const partial = convert(error.stdout)
      if (partial.length > MAX_CHARS) return partial
    }
    if (error.code === 'ENOENT') throw new RequestError(command + ' が PATH に見つかりません。', 500)
    throw new RequestError(command + ' で資料を読み取れませんでした。' + (error.stderr || error.message))
  }
}

function* elements(xml, name) {
  const tags = new RegExp(`<(?:[\\w.-]+:)?${name}\\b([^<>]*)>`, 'g')
  for (const [, tag] of xml.matchAll(tags)) {
    const attributes = {}
    for (const [, key, , value] of tag.matchAll(/\s([\w:-]+)\s*=\s*(["'])(.*?)\2/gs)) {
      attributes[key] = value.replaceAll('&amp;', '&')
    }
    yield attributes
  }
}

async function spineOrder(files, read) {
  const xml = async file => stripBlocks(await read(file), /<!--/g)
  const container = await xml('META-INF/container.xml')
  const opf = elements(container, 'rootfile').next().value?.['full-path']
  if (!files.has(opf) || !/\.opf$/i.test(opf)) return
  const doc = await xml(opf)
  const items = /<(?:[\w.-]+:)?manifest\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?manifest>/.exec(doc)
  const spine = /<(?:[\w.-]+:)?spine\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?spine>/.exec(doc)
  if (!items || !spine) return
  const manifest = new Map()
  for (const {id, href} of elements(items[1], 'item')) {
    if (id && href) manifest.set(id, href)
  }
  const order = []
  for (const {idref} of elements(spine[1], 'itemref')) {
    const href = manifest.get(idref)
    if (!href) return
    const path = decodeURIComponent(href.split(/[?#]/, 1)[0])
    if (/^(?:\/|[a-z]+:)/i.test(path)) continue
    const file = posix.join(posix.dirname(opf), path)
    // Only pass names from the validated archive listing to unzip.
    if (files.has(file) && /\.x?html?$/i.test(file)) order.push(file)
    if (order.length > MAX_DOCUMENTS) break
  }
  if (order.length) return order
}

async function readEpub(options) {
  const listing = await extractOutput('unzip', ['-Z1', 'book.epub'], options)
  const members = listing.split(/\r?\n/)
  // Never unpack paths to disk or pass option names or wildcard patterns to unzip.
  const files = new Set(members.filter(name =>
    /\.(x?html?|opf)$/i.test(name) && !/^[-/]|[\\*?[\]]|(?:^|\/)\.\.(?:\/|$)/.test(name)))
  const read = (file, convert) => extractOutput('unzip', ['-p', 'book.epub', file], options, convert)
  let order
  if (members.includes('META-INF/container.xml')) {
    try {
      order = await spineOrder(files, read)
    } catch (error) {
      if (!(error instanceof URIError || error instanceof RequestError)) throw error
    }
  }
  const documents = order ?? [...files].filter(file => /\.x?html?$/i.test(file))
  if (documents.length > MAX_DOCUMENTS) {
    throw new RequestError(`EPUB の本文は ${MAX_DOCUMENTS} ファイル以内にしてください。`, 413)
  }
  if (!order) documents.sort()
  let text = ''
  for (const file of documents) {
    const body = await read(file, plainText)
    if (body) text += (text ? '\n\n' : '') + body
    if (text.length > MAX_CHARS) break
  }
  return text
}

export async function extract(dir, filename, data, signal) {
  const name = basename(filename.replaceAll('\\', '/')).replace(/[\x00-\x1f\x7f]/g, '')
  const ext = extname(name).toLowerCase()
  if (ext !== '.pdf' && ext !== '.epub') throw new RequestError('PDF または EPUB を指定してください。')
  await using tmp = await mkdtempDisposable(join(tmpdir(), 'lean-web-source-'))
  await writeFile(join(tmp.path, 'book' + ext), data, {signal})
  const options = {cwd: tmp.path, signal}
  const raw = ext === '.epub' ? await readEpub(options) :
    await extractOutput('pdftotext', ['book.pdf', '-'], options)
  signal?.throwIfAborted()
  const text = raw.slice(0, MAX_CHARS).toWellFormed()
  const id = randomUUID()
  await ensureDirectory(dir)
  const sources = join(dir, 'sources')
  await ensureDirectory(sources)
  await writeFile(join(sources, id + '.txt'), text, {flag: 'wx'})
  return {id, name, chars: text.length, truncated: raw.length > MAX_CHARS, text: text.slice(0, 60_000).toWellFormed()}
}
